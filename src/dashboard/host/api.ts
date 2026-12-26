import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import type { LocalRemote } from "../../../dashboard/src/live/contracts/remote.js";
import { limits, paths, type SessionReply } from "../../../dashboard/src/live/contracts/wire.js";
import type { createAccess, Door } from "./access.js";
import type { Gate } from "./gate.js";
import { parseBody, type Answer, type Body } from "./requests.js";

const launchBody = z.strictObject({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });

export function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(text),
    ...headers
  });
  res.end(text);
}

// JSON only and never more than limit bytes in memory. allowed: which value may have more
// than usual bytes. Any other one is refused as if limit were usual.
function readJson(req: IncomingMessage, limit: number, usual = limit, allowed = (_: unknown) => false): Promise<Body> {
  const type = (req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
  if (type !== "application/json") return Promise.resolve({ status: 415 });
  if (Number(req.headers["content-length"] ?? 0) > limit) return Promise.resolve({ status: 413 });
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= limit) return void chunks.push(chunk);
      // Stop keeping it. The reply closes the connection.
      req.removeAllListeners("data").resume();
      resolve({ status: 413 });
    });
    req.on("end", () => {
      const body = parseBody(Buffer.concat(chunks), limit);
      resolve(size <= usual || "value" in body && allowed(body.value) ? body : { status: 413 });
    });
    req.on("error", reject);
  });
}

const close = { connection: "close" };
const isRolePrompt = (value: unknown) => typeof value === "object" && value !== null && "kind" in value && value.kind === "role_prompt";

// Far more than a password, or the ids of all browsers.
const remoteBytes = 8_192;

// The HTTP endpoints. Every one passes the gate before it reads a
// body. Nothing from the request but the JSON body reaches a provider.
export function createApi(options: {
  gate: Gate;
  // Turns the launch token of a link into a session.
  exchange: ReturnType<typeof createAccess>["exchange"];
  door: Door;
  // Absent: remote access is not part of this service, and its path is one that nobody knows.
  // It is given to this route and to no door, so nothing that a remote browser sends gets there.
  localRemote?: LocalRemote | undefined;
}) {
  const { gate, exchange, door, localRemote } = options;

  const wrongMethod = (res: ServerResponse, allow: string) => send(res, 405, { error: "method" }, { allow });

  async function session(req: IncomingMessage, res: ServerResponse) {
    if (req.method === "POST") {
      const pass = gate.admit(req, { write: true, proof: null });
      if ("status" in pass) return send(res, pass.status, { error: pass.error });
      const body = await readJson(req, 1024);
      if ("status" in body) return send(res, body.status, { error: "body" }, close);
      const launch = launchBody.safeParse(body.value);
      const made = launch.success ? exchange(launch.data.token) : null;
      // One answer for a wrong, used or late token.
      if (!made) return send(res, 401, { error: "launch" });
      return send(res, 200, { proof: made.proof, expires: made.session.expires } satisfies SessionReply);
    }
    if (req.method === "GET") {
      const pass = gate.admit(req, { write: false, proof: "header" });
      if ("status" in pass) return send(res, pass.status, { error: pass.error });
      return send(res, 200, { expires: pass.session!.expires });
    }
    if (req.method === "DELETE") {
      const pass = gate.admit(req, { write: true, proof: "header" });
      if ("status" in pass) return send(res, pass.status, { error: pass.error });
      door.end(pass.session!);
      return send(res, 200, {});
    }
    wrongMethod(res, "GET, POST, DELETE");
  }

  const answer = (res: ServerResponse, { status, body, last }: Answer) => {
    if (!res.destroyed) send(res, status, body, last ? close : {});
  };

  async function intents(req: IncomingMessage, res: ServerResponse) {
    if (req.method !== "POST") return wrongMethod(res, "POST");
    const pass = gate.admit(req, { write: true, proof: "header" });
    if ("status" in pass) return send(res, pass.status, { error: pass.error });
    // Only this route takes the longer role prompt. An action in a frame stays within intentBytes.
    const body = await readJson(req, limits.rolePromptBytes, limits.intentBytes, isRolePrompt);
    // submit looks at the session again first, now that the body is here.
    answer(res, await door.submit(pass.session!, body, stop => res.once("close", stop), null));
  }

  function history(req: IncomingMessage, res: ServerResponse, query: string) {
    if (req.method !== "GET") return wrongMethod(res, "GET");
    const pass = gate.admit(req, { write: false, proof: "header" });
    if ("status" in pass) return send(res, pass.status, { error: pass.error });
    answer(res, door.history(pass.session!, query));
  }

  async function remote(req: IncomingMessage, res: ServerResponse, { read, ask }: LocalRemote) {
    if (req.method === "GET") {
      const pass = gate.admit(req, { write: false, proof: "header" });
      if ("status" in pass) return send(res, pass.status, { error: pass.error });
      return send(res, 200, read());
    }
    if (req.method !== "POST") return wrongMethod(res, "GET, POST");
    const needs = { write: true, proof: "header" } as const;
    const pass = gate.admit(req, needs);
    if ("status" in pass) return send(res, pass.status, { error: pass.error });
    const body = await readJson(req, remoteBytes);
    if ("status" in body) return send(res, body.status, { error: "body" }, close);
    // The body may take its time. The session can end while it arrives.
    const still = gate.admit(req, needs);
    if ("status" in still) return send(res, still.status, { error: still.error }, close);
    const reply = await ask(body.value);
    if (res.destroyed) return;
    // It has been done, but a session that has ended hears nothing any more.
    const last = gate.admit(req, needs);
    if ("status" in last) return send(res, last.status, { error: last.error });
    // What was wrong is not said. It could repeat a password.
    send(res, reply ? 200 : 400, reply ?? { error: "request" });
  }

  // path is the exact request path. query is the raw text after "?".
  return async function api(req: IncomingMessage, res: ServerResponse, path: string, query: string) {
    res.setHeader("cache-control", "no-store");
    if (path === paths.session) return session(req, res);
    if (path === paths.intents) return intents(req, res);
    if (path === paths.history) return history(req, res, query);
    if (path === paths.remote && localRemote) return remote(req, res, localRemote);
    // Events exist only as an authenticated WebSocket upgrade.
    if (path === paths.events) return send(res, 426, { error: "upgrade" }, { upgrade: "websocket" });
    send(res, 404, { error: "not_found" });
  };
}
