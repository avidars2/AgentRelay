import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

// What a request proves by presenting the cookie. The cookie value itself
// is never kept, only its digest.
export type Session = { readonly csrf: string; readonly expires: number };
type Held = { session: Session; key: Buffer; csrfKey: Buffer };

// 256 bits from the system generator, safe in a URL, a cookie and a header.
const secret = () => randomBytes(32).toString("base64url");
const digest = (value: string) => createHash("sha256").update(value).digest();
// Digests have one length, so timing never depends on what was presented.
const matches = (key: Buffer, value: string) => timingSafeEqual(key, digest(value));

export type Sessions = ReturnType<typeof createSessions>;

// Lives in memory only. A restart signs every operator out.
export function createSessions(options: {
  clock: () => number;
  launchMs: number;
  sessionMs: number;
  limit: number;
  // Called once for every session that stops being valid while the host runs.
  onEnd: (session: Session) => void;
}) {
  const { clock, onEnd } = options;
  let launch: { key: Buffer; expires: number } | null = null;
  let held: Held[] = [];

  function drop(gone: Held[]) {
    held = held.filter(item => !gone.includes(item));
    for (const item of gone) onEnd(item.session);
  }

  return {
    // Replaces any unused token, so only the newest link works.
    mint(): string {
      const token = secret();
      launch = { key: digest(token), expires: clock() + options.launchMs };
      return token;
    },
    // Single use. The right token is spent even when it arrives too late.
    exchange(token: string): { id: string; session: Session } | null {
      const offered = launch;
      if (!offered || !matches(offered.key, token)) return null;
      launch = null;
      if (offered.expires <= clock()) return null;
      // The oldest session makes room. Its tabs are signed out.
      if (held.length >= options.limit) drop(held.slice(0, held.length - options.limit + 1));
      const id = secret();
      const csrf = secret();
      const session = { csrf, expires: clock() + options.sessionMs };
      held.push({ session, key: digest(id), csrfKey: digest(csrf) });
      return { id, session };
    },
    find(id: string): Session | null {
      let found: Session | null = null;
      // Compare against every session. No early exit.
      for (const item of held) if (matches(item.key, id)) found = item.session;
      return found && found.expires > clock() ? found : null;
    },
    checkCsrf(session: Session, value: string): boolean {
      const item = held.find(candidate => candidate.session === session);
      return !!item && matches(item.csrfKey, value);
    },
    end(session: Session) {
      drop(held.filter(item => item.session === session));
    },
    expire() {
      const now = clock();
      drop(held.filter(item => item.session.expires <= now));
    },
    // When the next session ends. Null when nobody is signed in.
    nextExpiry(): number | null {
      return held.length ? Math.min(...held.map(item => item.session.expires)) : null;
    },
    // Shutdown. Forgets everything without calling onEnd.
    clear() {
      launch = null;
      held = [];
    }
  };
}
