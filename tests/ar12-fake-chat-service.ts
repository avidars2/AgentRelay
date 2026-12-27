// NOT the real service. A small stand-in that speaks the frames of
// docs/ar12/frames.md on a private socket in a temporary directory, so that the
// connector can be tested alone. It checks every frame strictly, as the
// contract says, and a test can order any refusal. It decides no rule itself.
import { once } from "node:events";
import { rmSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { z } from "zod";
import { taskEndpoint } from "../src/dashboard/sessions/ipc.js";
import { authenticate, challenge, receive, send } from "../src/wire.js";
import { disposable } from "./helpers.js";

const id = { op: z.literal("text"), id: z.int().min(1).max(2_147_483_647) };
const label = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/);
const opId = z.string().regex(/^[A-Za-z0-9._:-]{1,64}$/);
const body = { text: z.string().min(1).max(1600).refine(text => text.trim() !== "" && !/\p{Cs}/u.test(text)), ack: z.boolean().optional() };
const call = <Shape extends z.ZodRawShape>(name: string, shape: Shape) => z.strictObject({ ...id, call: z.literal(name), ...shape });
const frames = z.union([
  call("hello", { client: z.enum(["claude-code", "codex", "antigravity", "other"]),
    version: z.string().regex(/^[\x20-\x7e]{1,64}$/).optional(), folder: z.string().min(1).max(1024).regex(/^[^\p{Cc}\p{Cs}]+$/u).optional(),
    name: z.string().regex(/^[a-z0-9][a-z0-9.]{0,39}$/).optional(),
    wake: z.discriminatedUnion("route", [z.strictObject({ route: z.literal("none") }), z.strictObject({ route: z.literal("listen") }),
      z.strictObject({ route: z.literal("claude-code"), session: label }), z.strictObject({ route: z.literal("codex"), thread: z.string().regex(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i) })]).optional() }),
  call("agents", {}),
  call("role", {}),
  call("send", { opId, to: z.union([z.strictObject({ agent: z.string() }), z.strictObject({ role: z.enum(["orchestrator", "builder", "reviewer"]) })]),
    ...body, task: z.string().optional() }),
  call("inbox", { repeat: z.boolean().optional(), after: z.string().regex(/^m-[0-9]+$/).optional() })
    .refine(frame => frame.after === undefined || frame.repeat === true),
  call("wait", { ms: z.int().min(1).max(45_000).optional(), handover: z.boolean().optional(), again: z.boolean().optional() })
    .refine(frame => frame.again === undefined || frame.handover === false),
  call("stop", { wait: id.id.optional() }),
  call("reply", { opId, message: z.string(), ...body }),
  call("acknowledge", { message: z.string() }),
  call("transfer", { opId, what: z.union([z.strictObject({ kind: z.enum(["file", "folder"]), path: z.string().min(1).max(4096) }),
    z.strictObject({ kind: z.literal("files"), paths: z.array(z.string().min(1).max(4096)).min(1).max(100) })]), to: z.strictObject({ agent: z.string() }),
    reason: z.string().max(240).optional(), message: z.string().regex(/^m-[0-9]+$/).optional() }),
  call("transfers", { transfer: z.uuidv4().optional() })
]);
type Frame = { op: "text"; id: number; call: string; [field: string]: unknown };
type Text = { message: string; text: string; state: "queued" | "delivered" | "acknowledged" | "unknown" | "hidden"; repeat: boolean };
export const rolePrompt = { name: "builder", tier: "B", tierMeans: "Ask before work.", prompt: "You are a builder here." };
export const madeUpTransfer = "3f0c1f5e-7a55-4c0e-9d5b-0a6f3f6b2c11";
type Hold = { id: number; quiet: boolean; end(how: string): void };
type Client = { fingerprint: string; socket: Socket; hello?: Frame; waits: Hold[]; told: Set<string> };

export async function fakeChatService(t: TestContext, directory = join(disposable(t), "state")) {
  const endpoint = taskEndpoint(directory);
  const clients = new Set<Client>();
  const sockets = new Set<Socket>();
  const texts = new Map<string, Text[]>();
  const agents = new Map<string, object>();
  // Agents whose session has ended and can be extended.
  const expired = new Set<string>();
  const receipts = new Map<string, { request: string; message: string }>();
  // Every frame that came after the proof, and what a test orders.
  const seen: Frame[] = [];
  const commands: Record<string, unknown>[] = [];
  const order = { refuse: new Map<string, string>(), waitMs: 45_000, silent: new Set<string>(), full: false, dropHello: false,
    // A service that is stuck, slow or not what it says.
    mute: false, slowMs: 0, fingerprint: "", extra: {} as object, withAgents: {} as object, early: false, hang: "",
    // What stops this agent: "frozen" or "held".
    held: null as string | null,
    // Every message that waits was told of in a counted wake. As for a chat of the
    // plugin, no wait tells of it again.
    asked: false,
    // News of transfers in the answer to inbox.
    news: null as object | null,
    // Ends each connection after the proof, as for a key that is connected.
    refuseKey: false };
  let counter = 0;
  const box = (fingerprint: string) => texts.get(fingerprint) ?? texts.set(fingerprint, []).get(fingerprint)!;
  const count = (fingerprint: string, state: string) => box(fingerprint).filter(text => text.state === state).length;
  const counts = (fingerprint: string) => ({ waiting: count(fingerprint, "queued"), // The rules of now hold back one in the state unknown. It counts all the same.
    unacknowledged: count(fingerprint, "delivered") + count(fingerprint, "unknown") });
  const shown = ({ message, text, repeat }: Text) => ({ message, from: { agent: "a-lead", name: "The user", role: "orchestrator", tier: "B",
      place: "this computer", orchestrator: true, limit: { tier: "B", means: "For a request in this message: ask the operator before work of these kinds: push, merge, upload, spend, deploy, destructive." },
      statement: "The primary orchestrator of this workspace, a chat on this computer." },
    copy: false, repeat, kind: "coordination", text, at: 1_798_099_200_000, task: null, replyTo: null, ack: false });
  function take(fingerprint: string, repeat: boolean, after = "m-0") {
    const found = box(fingerprint).filter(text => text.state === (repeat ? "delivered" : "queued") &&
      Number(text.message.slice(2)) > Number(after.slice(2))).slice(0, 10);
    for (const text of found) { text.state = "delivered"; text.repeat = repeat; }
    return found.map(shown);
  }

  function answer(client: Client, frame: Frame) {
    const say = (fields: object) => send(client.socket, { op: "text", id: frame.id, ...fields, ...order.extra });
    const refuse = (error: string) => say({ error, reason: `Refused by the fake service: ${error}.` });
    if (!frames.safeParse(frame).success) return refuse("invalid");
    const { fingerprint } = client;
    if (order.hang === frame.call) return;
    if (order.silent.has(frame.call)) return client.socket.destroy();
    const ordered = order.refuse.get(frame.call);
    if (ordered) return refuse(ordered);
    if (frame.call === "hello") {
      client.hello = frame;
      return say({ fingerprint, agent: agents.get(fingerprint) ?? null, limits: { text: 1600, waitMs: order.waitMs, texts: 10 }, later: "a new field",
        held: agents.has(fingerprint) ? order.held : null, waiting: agents.has(fingerprint) && !order.held ? count(fingerprint, "queued") : 0 });
    }
    if (!client.hello) return refuse("hello_first");
    if (frame.call === "stop") {
      const ended = client.waits.filter(wait => frame.wait === undefined || wait.id === frame.wait);
      for (const wait of ended) wait.end("stopped");
      return say({ stopped: ended.length > 0 });
    }
    if (!agents.has(fingerprint)) return refuse(expired.has(fingerprint) ? "expired" : "no_session");
    switch (frame.call) {
      case "agents": return say({ agents: [{ id: "a-lead", name: "Lead", role: "orchestrator", primary: true, mayWrite: true, takesFiles: false }], ...order.withAgents });
      case "role": return say({ role: rolePrompt });
      case "inbox": return say({ texts: take(fingerprint, frame.repeat === true, frame.after as string | undefined), ...counts(fingerprint), ...order.news && frame.repeat !== true && { transfers: order.news } });
      case "acknowledge": {
        const text = box(fingerprint).find(item => item.message === frame.message && item.state !== "queued");
        if (!text) return refuse("unknown_message");
        text.state = "acknowledged";
        return say({ message: text.message, state: text.state });
      }
      case "send": case "reply": {
        const { id: _id, opId, ...content } = frame;
        const known = receipts.get(fingerprint + opId);
        const request = JSON.stringify(content);
        if (known && known.request !== request) return refuse("op_conflict");
        const message = known?.message ?? `m-${++counter}`;
        receipts.set(fingerprint + opId, { request, message });
        return say({ message, repeat: !!known, deliveries: [{ agent: "a-lead", state: "queued", reason: null }] });
      }
      case "transfer": return say({ transfer: madeUpTransfer, state: "started", note: "The transfer runs." });
      case "transfers": return frame.transfer === undefined || frame.transfer === madeUpTransfer
        ? say({ transfers: [{ transfer: madeUpTransfer, direction: "out", state: "running", since: 1_798_099_200_000, to: "a-iris" }], leftOut: 0 }) : refuse("unknown_transfer");
      case "wait": {
        const quiet = frame.handover === false;
        if (client.waits.some(wait => wait.quiet === quiet)) return refuse("busy");
        const fresh = quiet && order.asked ? [] : box(fingerprint).filter(text => text.state === "queued" && (!quiet || frame.again === true || !client.told.has(text.message)));
        const hold: Hold = { id: frame.id, quiet, end(how) {
          clearTimeout(timer);
          client.waits = client.waits.filter(wait => wait !== hold);
          if (quiet) {
            if (how === "waiting") for (const text of box(fingerprint)) if (text.state === "queued") client.told.add(text.message);
            return say({ end: how, waiting: count(fingerprint, "queued") });
          }
          say({ end: how, texts: how === "texts" ? take(fingerprint, false) : [], ...counts(fingerprint) });
        } };
        const timer = setTimeout(() => hold.end("time"), Number(frame.ms ?? 45_000));
        client.waits.push(hold);
        if (order.early) return hold.end("time");
        if (fresh.length) hold.end(quiet ? "waiting" : "texts");
      }
    }
  }

  const server = createServer(socket => {
    if (order.full) return socket.destroy();
    const nonce = challenge();
    let client: Client | undefined;
    socket.once("close", () => {
      for (const wait of client?.waits ?? []) wait.end("closed");
      if (client) clients.delete(client);
    });
    socket.on("error", () => {});
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    if (!order.mute) setTimeout(() => { if (!socket.destroyed) send(socket, nonce); }, order.slowMs);
    receive(socket, input => {
      if (!client) {
        const fingerprint = authenticate(input, nonce, "AR3");
        if (order.refuseKey) throw Error("Refused");
        if ([...clients].some(other => other.fingerprint === fingerprint)) throw Error("Connected already");
        clients.add(client = { fingerprint, socket, waits: [], told: new Set() });
        return send(socket, { workspace: "ar3", fingerprint: order.fingerprint || fingerprint });
      }
      const frame = input as Frame;
      if (frame.op === "text") {
        seen.push(frame);
        if (order.dropHello && frame.call === "hello") return socket.destroy();
        return answer(client, frame);
      }
      const command = input as Record<string, unknown>;
      commands.push(command);
      if (order.silent.has(String(command.op))) return socket.destroy();
      const refused = order.refuse.get(String(command.op)) ?? (agents.has(client.fingerprint) ? undefined : "unpaired");
      send(socket, refused ? { error: refused }
        : command.op === "status" ? { session: "a-me", primary: false, frozen: false, version: 1 }
          : command.op === "usage" ? { recorded: true } : { id: command.id ?? null, did: command.op });
    }, 24_576);
  });
  async function start() {
    endpoint.directory(true);
    server.listen(endpoint.address);
    await once(server, "listening");
  }
  async function stop() {
    if (!server.listening) return;
    const closed = once(server, "close");
    server.close();
    for (const socket of sockets) socket.destroy();
    await closed;
    // Until the other end has noticed as well.
    await new Promise(done => setTimeout(done, 20));
    rmSync(endpoint.address, { force: true });
  }
  await start();
  t.after(stop);

  return {
    endpoint: () => taskEndpoint(directory), seen, commands, order, clients, sockets, start, stop,
    calls: (name: string) => seen.filter(frame => frame.call === name),
    // The operator starts, ends or revokes a session.
    grant(fingerprint: string) {
      agents.set(fingerprint, { id: "a-me", name: "Sable", role: "builder", tier: "B", expires: 1_798_099_900_000 });
    },
    revoke(fingerprint: string) {
      agents.delete(fingerprint);
      for (const client of clients) if (client.fingerprint === fingerprint) client.socket.destroy();
    },
    expire(fingerprint: string) { agents.delete(fingerprint); expired.add(fingerprint); },
    text(fingerprint: string, words: string) {
      const message = `m-${++counter}`;
      box(fingerprint).push({ message, text: words, state: "queued", repeat: false });
      for (const client of clients) {
        if (client.fingerprint !== fingerprint) continue;
        const loud = client.waits.find(wait => !wait.quiet);
        if (loud) loud.end("texts");
        else for (const wait of client.waits) wait.end("waiting");
      }
      return message;
    },
    end(how: string) { for (const client of clients) for (const wait of [...client.waits]) wait.end(how); },
    // A new session of the same key, or a message that no longer waits.
    renew(fingerprint: string) { agents.set(fingerprint, { ...agents.get(fingerprint), id: "a-second" }); },
    withdraw(fingerprint: string) { texts.delete(fingerprint); },
    // The sender of all that waits is paused, or goes on. Nothing is announced.
    hide(fingerprint: string, hidden: boolean) {
      for (const text of box(fingerprint)) if (text.state === (hidden ? "queued" : "hidden")) text.state = hidden ? "hidden" : "queued";
    },
    // The connection ended while this text was handed over, and its sender is paused.
    lose(fingerprint: string, message: string) { box(fingerprint).find(text => text.message === message)!.state = "unknown"; },
    states: (fingerprint: string) => box(fingerprint).map(text => text.state)
  };
}
