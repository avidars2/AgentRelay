import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import type { Outcome } from "../../../dashboard/src/contracts.js";
import type { ActionProvider, StateProvider } from "../../../dashboard/src/live/contracts/service.js";
import { limits, paths, type SessionReply } from "../../../dashboard/src/live/contracts/wire.js";
import { recordPage } from "../../../dashboard/src/shared/transfer-record.js";
import type { RecordPages } from "../transfer/pages.js";
import type { Gate } from "./gate.js";
import type { Sessions } from "./sessions.js";

export type Timers = { set(run: () => void, ms: number): unknown; clear(handle: unknown): void };

const launchBody = z.strictObject({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
const historyQuery = z.strictObject({
  search: z.string().max(200).optional(),
  taskId: z.string().min(1).max(200).optional(),
  importantOnly: z.enum(["true", "false"]).transform(value => value === "true").optional(),
  cursor: z.string().min(1).max(512).optional(),
  limit: z.string().regex(/^[1-9]\d?$/).transform(Number)
    .pipe(z.number().max(limits.historyPage)).optional()
});
const whole = z.string().regex(/^(?:0|[1-9]\d{0,14})$/).transform(Number);
const linesQuery = z.strictObject({ before: whole.optional(), limit: whole.pipe(z.number().min(1).max(recordPage.lines)).optional() });
const filesQuery = z.strictObject({ machine: z.string().regex(/^[A-Za-z0-9._:-]{1,100}$/), id: z.uuidv4(), from: whole.optional() });
const maxQuery = 2048;

export function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(text),
    ...headers
  });
  res.end(text);
}

type Body = { value: unknown } | { status: 400 | 413 | 415 };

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
      let body: Body;
      try {
        body = { value: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))) };
      } catch {
        body = { status: 400 };
      }
      resolve(size <= usual || "value" in body && allowed(body.value) ? body : { status: 413 });
    });
    req.on("error", reject);
  });
}

const denied = (message: string): Outcome => ({ status: "denied", code: "invalid", message });
const unknown = (message: string): Outcome => ({ status: "unknown", message });
const close = { connection: "close" };
const isRolePrompt = (value: unknown) => typeof value === "object" && value !== null && "kind" in value && value.kind === "role_prompt";

// The HTTP endpoints. Every one passes the gate before it reads a
// body. Nothing from the request but the JSON body reaches a provider.
export function createApi(options: {
  gate: Gate;
  sessions: Sessions;
  state: StateProvider;
  actions: ActionProvider;
  // The record of transfers. Its answers hold paths of this computer.
  transfers?: RecordPages;
  timers: Timers;
  actionMs: number;
  // A session began. The host resets its expiry deadline.
  onSession: () => void;
}) {
  const { gate, sessions, state, actions, transfers, timers } = options;

  const wrongMethod = (res: ServerResponse, allow: string) => send(res, 405, { error: "method" }, { allow });

  async function session(req: IncomingMessage, res: ServerResponse) {
    if (req.method === "POST") {
      const pass = gate.admit(req, { write: true, proof: null });
      if ("status" in pass) return send(res, pass.status, { error: pass.error });
      const body = await readJson(req, 1024);
      if ("status" in body) return send(res, body.status, { error: "body" }, close);
      const launch = launchBody.safeParse(body.value);
      const made = launch.success ? sessions.exchange(launch.data.token) : null;
      // One answer for a wrong, used or late token.
      if (!made) return send(res, 401, { error: "launch" });
      options.onSession();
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
      sessions.end(pass.session!);
      return send(res, 200, {});
    }
    wrongMethod(res, "GET, POST, DELETE");
  }

  // No answer in time is reported as unknown, never as a refusal.
  function decide(input: unknown, res: ServerResponse): Promise<[number, Outcome]> {
    return new Promise(resolve => {
      const timer = timers.set(
        () => resolve([504, unknown("The service took too long to answer.")]), options.actionMs);
      res.once("close", () => timers.clear(timer));
      Promise.resolve().then(() => actions.submit(input)).then(
        outcome => resolve([200, outcome]),
        () => resolve([500, unknown("The service could not confirm the action.")])
      ).finally(() => timers.clear(timer));
    });
  }

  async function intents(req: IncomingMessage, res: ServerResponse) {
    if (req.method !== "POST") return wrongMethod(res, "POST");
    const pass = gate.admit(req, { write: true, proof: "header" });
    if ("status" in pass) return send(res, pass.status, { error: pass.error });
    const body = await readJson(req, limits.rolePromptBytes, limits.intentBytes, isRolePrompt);
    // The body may take its time. The session can end while it arrives.
    if (!sessions.holds(pass.session!)) return send(res, 401, { error: "session" }, close);
    if ("status" in body) {
      return send(res, body.status, denied(body.status === 413
        ? "The action is larger than the service accepts." : "The action must be sent as JSON."), close);
    }
    if (typeof body.value !== "object" || body.value === null || Array.isArray(body.value)) {
      return send(res, 400, denied("The action must be a JSON object."));
    }
    const [status, outcome] = await decide(body.value, res);
    if (!res.destroyed) send(res, status, outcome);
  }

  function reading<T>(req: IncomingMessage, res: ServerResponse, query: string, shape: z.ZodType<T>, answer: (asked: T) => unknown) {
    if (req.method !== "GET") return wrongMethod(res, "GET");
    const pass = gate.admit(req, { write: false, proof: "header" });
    if ("status" in pass) return send(res, pass.status, { error: pass.error });
    const fields = new Map<string, string>();
    let valid = query.length <= maxQuery;
    for (const [name, value] of new URLSearchParams(valid ? query : "")) {
      if (fields.has(name)) valid = false;
      fields.set(name, value);
    }
    const parsed = shape.safeParse(Object.fromEntries(fields));
    if (!valid || !parsed.success) return send(res, 400, { error: "query" });
    send(res, 200, answer(parsed.data));
  }

  // path is the exact request path. query is the raw text after "?".
  return async function api(req: IncomingMessage, res: ServerResponse, path: string, query: string) {
    res.setHeader("cache-control", "no-store");
    if (path === paths.session) return session(req, res);
    if (path === paths.intents) return intents(req, res);
    if (path === paths.history) return reading(req, res, query, historyQuery, asked => state.history(asked));
    if (transfers && path === paths.transfers) return reading(req, res, query, linesQuery, transfers.lines);
    if (transfers && path === paths.transferFiles) return reading(req, res, query, filesQuery, transfers.files);
    // Events exist only as an authenticated WebSocket upgrade.
    if (path === paths.events) return send(res, 426, { error: "upgrade" }, { upgrade: "websocket" });
    send(res, 404, { error: "not_found" });
  };
}
