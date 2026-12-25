import type { IncomingMessage } from "node:http";
import { eventsProtocol, proofHeader } from "../../../dashboard/src/live/contracts/wire.js";
import type { Session, Sessions } from "./sessions.js";

export type Refusal = { status: 401 | 403 | 421; error: "host" | "origin" | "session" };
export type Gate = ReturnType<typeof createGate>;

// Far more than a proof with its protocol name. A longer list is not read.
const longestProof = 128;

// A header sent twice is ambiguous. Null never equals an allowed value.
function single(req: IncomingMessage, name: string): string | null | undefined {
  const values = req.headersDistinct[name];
  return values === undefined ? undefined : values.length === 1 ? values[0]! : null;
}

// Decides which requests may reach the service. origin is this host's own,
// for example http://127.0.0.1:4180. Nothing else is ever allowed.
export function createGate(origin: string, sessions: Pick<Sessions, "find">) {
  const authority = new URL(origin).host;

  // Exact match. A rebound DNS name arrives with its own Host and stops here.
  const host = (req: IncomingMessage) => single(req, "host") === authority;

  // Origin decides whenever it is sent. Browsers send it on every write and
  // upgrade, and a page cannot forge it. They leave it off a same-origin
  // read, which must then carry the browser's own same-origin mark.
  function sameOrigin(req: IncomingMessage, write: boolean) {
    const from = single(req, "origin");
    if (from !== undefined) return from === origin;
    return !write && single(req, "sec-fetch-site") === "same-origin";
  }

  // Only what the page itself adds counts. Cookies ignore the port, so another
  // local server can read and plant them. They are never looked at.
  function session(req: IncomingMessage, from: "header" | "protocol"): Session | null {
    let proof = single(req, from === "header" ? proofHeader : "sec-websocket-protocol");
    if (proof && proof.length > longestProof) return null;
    if (from === "protocol" && proof) {
      // A browser cannot add headers to an upgrade, only this list.
      const [name, value, ...more] = proof.split(",").map(item => item.trim());
      proof = name === eventsProtocol && !more.length ? value : null;
    }
    return proof ? sessions.find(proof) : null;
  }

  return {
    host,
    // write is true for anything that changes state and for upgrades. Those
    // must name this origin. proof says where the session's proof must be, or
    // null when none is needed. Checks run in a fixed order, cheapest first.
    admit(req: IncomingMessage, needs: { write: boolean; proof: "header" | "protocol" | null }):
      { session: Session | null } | Refusal {
      if (!host(req)) return { status: 421, error: "host" };
      if (!sameOrigin(req, needs.write)) return { status: 403, error: "origin" };
      if (!needs.proof) return { session: null };
      const found = session(req, needs.proof);
      return found ? { session: found } : { status: 401, error: "session" };
    }
  };
}
