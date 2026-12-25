import type { Transport } from "../../../dashboard/src/live/contracts/service.js";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

// What a request stands for once it presented the proof. The proof itself is
// handed out once and never kept, only its digest. The id is no secret and
// says nothing about the proof. Receipts name the session by it. A session
// counts only on the transport that it began on.
export type Session = { readonly id: string; readonly transport: Transport; readonly expires: number };
// Without a key no proof finds the session.
type Held = { session: Session; key: Buffer | null };

// 256 bits from the system generator, safe in a URL, a header and a
// WebSocket subprotocol.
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
  // For each transport, so that no other one can sign out the local operator.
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

  function begin(transport: Transport, key: Buffer | null): Session {
    const near = held.filter(item => item.session.transport === transport);
    // The oldest session makes room. Its tabs are signed out.
    if (near.length >= options.limit) drop(near.slice(0, near.length - options.limit + 1));
    const session = { id: randomUUID(), transport, expires: clock() + options.sessionMs };
    held.push({ session, key });
    return session;
  }

  return {
    // For a browser that another transport has recognised in its own way. No
    // such transport exists yet, so only tests call it.
    begin: (transport: Exclude<Transport, "local">) => begin(transport, null),
    // Replaces any unused token, so only the newest link works.
    mint(): string {
      const token = secret();
      launch = { key: digest(token), expires: clock() + options.launchMs };
      return token;
    },
    // Single use. The right token is spent even when it arrives too late.
    exchange(token: string): { proof: string; session: Session } | null {
      const offered = launch;
      if (!offered || !matches(offered.key, token)) return null;
      launch = null;
      if (offered.expires <= clock()) return null;
      const proof = secret();
      return { proof, session: begin("local", digest(proof)) };
    },
    find(proof: string): Session | null {
      let found: Session | null = null;
      // Compare against every session. No early exit.
      for (const item of held) if (item.key && matches(item.key, proof)) found = item.session;
      return found && found.expires > clock() ? found : null;
    },
    // For work that waited after the gate let it in.
    holds(session: Session): boolean {
      return session.expires > clock() && held.some(item => item.session === session);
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
