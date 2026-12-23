import type { IncomingMessage } from "node:http";
import { csrfHeader } from "../../../dashboard/src/live/contracts/wire.js";
import type { Session, Sessions } from "./sessions.js";

export type Refusal = { status: 401 | 403 | 421; error: "host" | "origin" | "session" | "csrf" };
export type Gate = ReturnType<typeof createGate>;

// A header sent twice is ambiguous. Null never equals an allowed value.
function single(req: IncomingMessage, name: string): string | null | undefined {
  const values = req.headersDistinct[name];
  return values === undefined ? undefined : values.length === 1 ? values[0]! : null;
}

// Decides which requests may reach the service. origin is this host's own,
// for example http://127.0.0.1:4180. Nothing else is ever allowed.
export function createGate(origin: string, sessions: Sessions) {
  const { host: authority, port } = new URL(origin);
  // Cookies ignore the port. The name keeps two local workspaces apart.
  const cookie = `agentrelay-${port}`;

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

  function session(req: IncomingMessage): Session | null {
    const sent = (req.headers.cookie ?? "").split(";").map(pair => pair.trim())
      .filter(pair => pair.startsWith(`${cookie}=`));
    return sent.length === 1 ? sessions.find(sent[0]!.slice(cookie.length + 1)) : null;
  }

  return {
    cookie,
    host,
    // write is true for anything that changes state and for upgrades. Those
    // must name this origin. Checks run in a fixed order, cheapest first.
    admit(req: IncomingMessage, needs: { write: boolean; session: boolean; csrf: boolean }):
      { session: Session | null } | Refusal {
      if (!host(req)) return { status: 421, error: "host" };
      if (!sameOrigin(req, needs.write)) return { status: 403, error: "origin" };
      if (!needs.session) return { session: null };
      const found = session(req);
      if (!found) return { status: 401, error: "session" };
      if (needs.csrf) {
        const proof = single(req, csrfHeader);
        if (typeof proof !== "string" || !sessions.checkCsrf(found, proof)) return { status: 403, error: "csrf" };
      }
      return { session: found };
    }
  };
}
