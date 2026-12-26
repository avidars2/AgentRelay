import type { Transport } from "../../../dashboard/src/live/contracts/service.js";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

// What a request stands for once it presented the proof. The proof itself is
// handed out once and never kept, only its digest. The id is no secret and
// says nothing about the proof. Receipts name the session by it. A session
// counts only on the transport that it began on. Its end can move, see renew().
export type Session = { readonly id: string; readonly transport: Transport; readonly expires: number };
// Without a key no proof finds the session. ends is its end by the steady clock.
type Held = { session: { -readonly [K in keyof Session]: Session[K] }; key: Buffer | null; ends: number };
// What another transport asks for. The id names the session in receipts.
export type Wanted = { id: string; expires: number };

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
  // Milliseconds since some moment. Nobody can set it, but it may stand still while the computer sleeps.
  steady: () => number;
  launchMs: number;
  sessionMs: number;
  // Of the local page. Those of the relay are counted apart, so none of them can sign it out.
  limit: number;
  relayLimit: number;
  // The longest that a session of the relay may last from now.
  relayMs: number;
  // Called once for every session that stops being valid while the host runs.
  onEnd: (session: Session) => void;
}) {
  const { clock, steady, onEnd } = options;
  let launch: { key: Buffer; expires: number; ends: number } | null = null;
  let held: Held[] = [];

  function drop(gone: Held[]) {
    held = held.filter(item => !gone.includes(item));
    for (const item of gone) onEnd(item.session);
  }

  // The time that is left, by the clock that leaves less, so a clock that is set back adds
  // none. Whatever asks if a session is over asks here.
  const left = ({ expires, ends }: { expires: number; ends: number }) => Math.min(expires - clock(), ends - steady());
  const leftOf = ({ session, ends }: Held) => left({ expires: session.expires, ends });
  const on = (transport: Transport) => held.filter(item => item.session.transport === transport);

  function hold(session: Session, key: Buffer | null): Session {
    held.push({ session, key, ends: steady() + session.expires - clock() });
    return session;
  }
  function expire() {
    drop(held.filter(item => leftOf(item) <= 0));
  }
  const sensible = (expires: number) =>
    Number.isFinite(expires) && expires > clock() && expires - clock() <= options.relayMs;

  return {
    // For a browser that another transport has recognised in its own way. Null when all
    // places are taken, when the id names a session already and when the end is not sensible.
    begin(transport: Exclude<Transport, "local">, { id, expires }: Wanted): Session | null {
      expire();
      // A pattern alone would take a number as its text.
      if (typeof id !== "string" || !/^[\w-]{1,100}$/.test(id) || !sensible(expires) || held.some(item => item.session.id === id)) return null;
      return on(transport).length >= options.relayLimit ? null : hold({ id, transport, expires }, null);
    },
    // Moves the end of a session that is not over, in the object that its channels hold.
    renew(session: Session, expires: number): boolean {
      const item = held.find(item => item.session === session);
      if (!item || leftOf(item) <= 0 || !sensible(expires)) return false;
      item.session.expires = expires;
      item.ends = steady() + expires - clock();
      return true;
    },
    // Replaces any unused token, so only the newest link works.
    mint(): string {
      const token = secret();
      launch = { key: digest(token), expires: clock() + options.launchMs, ends: steady() + options.launchMs };
      return token;
    },
    // Single use. The right token is spent even when it arrives too late.
    exchange(token: string): { proof: string; session: Session } | null {
      const offered = launch;
      if (!offered || !matches(offered.key, token)) return null;
      launch = null;
      if (left(offered) <= 0) return null;
      const proof = secret();
      // The oldest session makes room. Its tabs are signed out.
      const near = on("local");
      if (near.length >= options.limit) drop(near.slice(0, near.length - options.limit + 1));
      return { proof, session: hold({ id: randomUUID(), transport: "local", expires: clock() + options.sessionMs }, digest(proof)) };
    },
    find(proof: string): Session | null {
      let found: Held | null = null;
      // Compare against every session. No early exit.
      for (const item of held) if (item.key && matches(item.key, proof)) found = item;
      return found && leftOf(found) > 0 ? found.session : null;
    },
    // For work that waited after the gate let it in.
    holds(session: Session): boolean {
      return held.some(item => item.session === session && leftOf(item) > 0);
    },
    // Whether this browser is signed in, whichever of its sign-ins it is.
    isIn(transport: Transport, id: string): boolean {
      return on(transport).some(item => item.session.id === id && leftOf(item) > 0);
    },
    end(session: Session) {
      drop(held.filter(item => item.session === session));
    },
    expire,
    // How long until the next session ends. Null when nobody is signed in.
    nextEnd(): number | null {
      return held.length ? Math.min(...held.map(leftOf)) : null;
    },
    // Shutdown. Forgets everything without calling onEnd.
    clear() {
      launch = null;
      held = [];
    }
  };
}
