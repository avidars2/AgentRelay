// Guests of the assembled service: the real guest program code and the real
// startNeon, with a small script in place of the provider. No model, no real
// provider binary, loopback and temporary directories only.
import assert from "node:assert/strict";
import { once } from "node:events";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { joinService, type GuestOptions } from "../src/dashboard/text/guest.js";
import { model } from "../src/neon.js";
import { Identity, receive, send } from "../src/wire.js";
import { confirmed } from "./ar4-actions-fixture.js";
import type { AssemblyOptions } from "../src/dashboard/assembly.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { loopback, until } from "./ar4-devices-kit.js";
import { disposable } from "./helpers.js";

export type Service = Awaited<ReturnType<typeof assembled>>;
type Event = Parameters<GuestOptions["show"]>[0];

// Answers as startNeon expects it. What it does with a text depends on a word
// in that text. Each start and each turn is one line in a file.
export function fakeProvider(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "fake-provider-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const binary = join(root, "fake-provider.mjs");
  const record = join(root, "turns.jsonl");
  const gate = join(root, "open");
  writeFileSync(binary, `#!${process.execPath}
import { appendFileSync, existsSync } from "node:fs";
import { createInterface } from "node:readline";
const [first] = process.argv.slice(2);
const say = row => console.log(JSON.stringify(row));
if (first === "--version") console.log("1.2.3");
else if (first === "models") console.log("other-model\\n${model}");
else {
  appendFileSync(${JSON.stringify(record)}, JSON.stringify({ start: process.argv.slice(2), pid: process.pid }) + "\\n");
  say({ event: "init", conversation_id: "c", init: { model: "${model}", permission_mode: "request-review" } });
  createInterface({ input: process.stdin }).on("line", async line => {
    const text = JSON.parse(line).message.content.split("Message follows.\\n")[1];
    appendFileSync(${JSON.stringify(record)}, JSON.stringify({ turn: text }) + "\\n");
    if (text.includes("CRASH")) process.exit(3);
    if (text.includes("GARBAGE")) return console.log("this is no JSON");
    if (text.includes("SLOW")) while (!existsSync(${JSON.stringify(gate)})) await new Promise(done => setTimeout(done, 5));
    const response = text.includes("LONG") ? "\\u0001".repeat(3199) + "." : "Answer to: " + text;
    say({ event: "step_update", step_update: { conversation_id: "c", step_type: "agent_response" } });
    say({ event: "result", result: { conversation_id: "c", status: "SUCCESS", response } });
  });
}
`);
  chmodSync(binary, 0o700);
  const rows = () => existsSync(record) ? readFileSync(record, "utf8").trim().split("\n").filter(Boolean)
    .map(line => JSON.parse(line) as { start?: string[]; pid?: number; turn?: string }) : [];
  return {
    binary,
    // Every text that reached a model, in order.
    turns: () => rows().flatMap(row => row.turn ?? []),
    starts: () => rows().filter(row => row.start),
    // Lets a SLOW turn finish.
    open: () => writeFileSync(gate, "")
  };
}

// A guest next to one service. machine names the paired one that it is for.
export async function guest(t: TestContext, f: Service, binary: string, extra: Partial<GuestOptions> = {}) {
  const events: Event[] = [];
  const running = await joinService({ directory: f.stateDirectory, binary, retryAfter: Array(200).fill(20), ...extra,
    show: event => { events.push(event); } });
  t.after(running.stop);
  const seen = (event: string) => events.filter(item => item.event === event);
  return {
    ...running, events, seen,
    async registered(times = 1) {
      await until(() => seen("registered").length >= times, `registration ${times}`);
      return String(seen("registered").at(-1)!.fingerprint);
    }
  };
}

// A private socket in front of the one of the service, which can break.
export async function relay(t: TestContext, f: Service) {
  const directory = disposable(t);
  const open = new Set<Socket>();
  // While it swallows, answers of the guest get lost.
  const state = { swallow: false };
  const server = createServer(near => {
    const far = connect(join(f.stateDirectory, "tasks.sock"));
    for (const socket of [near, far]) {
      open.add(socket);
      socket.on("error", () => {});
      socket.once("close", () => { open.delete(socket); near.destroy(); far.destroy(); });
    }
    near.on("data", chunk => { if (!state.swallow) far.write(chunk); });
    far.on("data", chunk => { near.write(chunk); });
  });
  server.listen(join(directory, "tasks.sock"));
  await once(server, "listening");
  const cut = () => { for (const socket of open) socket.destroy(); };
  t.after(() => { server.close(); cut(); });
  return { directory, state, cut };
}

// A client that sends what a real guest never would.
export async function rawGuest(f: Service, identity = new Identity()) {
  const socket = connect(join(f.stateDirectory, "tasks.sock"));
  type Frame = { state?: string; packet?: { kind: string }; fingerprint?: string };
  const frames: Frame[] = [];
  let step = 0;
  let fingerprint = "";
  receive(socket, frame => {
    if (step++ === 0) send(socket, identity.prove(frame, "AR3"));
    else if (!fingerprint) ({ fingerprint } = frame as { fingerprint: string });
    else frames.push(frame as Frame);
  }, 32_768);
  await until(() => fingerprint, "the private socket");
  const raw = (frame: object) => send(socket, frame);
  return { fingerprint, identity, frames, raw, say: (packet: object | null) => raw({ op: "text", packet }),
    asked: () => frames.flatMap(frame => frame.packet ?? []), closed: () => socket.destroyed };
}

export const text = (to: string, body: string) =>
  ({ kind: "message", to: { kind: "agent", id: to }, text: body, taskId: null, replyTo: null, ackRequested: false });
export const delivery = (f: Service, body: string) => f.view().messages.find(item => item.text === body)!.deliveries[0]!;
export const reaches = (f: Service, body: string, state: string) =>
  until(() => delivery(f, body).state === state, `${body} to be ${state}`);
export const tell = async (f: Service, to: string, body: string) => confirmed(await f.submit(text(to, body)));

// The session that the operator starts for a registered guest.
export async function grant(f: Service, fingerprint: string, name = "Neon") {
  await until(() => f.view().clients.some(item => item.id === fingerprint), "the waiting guest");
  return f.start({ fingerprint }, name, "reviewer");
}

// Two services as on two computers, paired by both operators.
// codex: stand-ins for the Codex programs of both.
export async function twoMachines(t: TestContext, codex: { host?: string; away?: string } = {}, asHome = false, files?: AssemblyOptions["files"] | ((name: "Studio" | "Laptop") => AssemblyOptions["files"])) {
  const filesOf = (name: "Studio" | "Laptop") => { const its = typeof files === "function" ? files(name) : files; return its && { files: its }; };
  const host = await assembled(t, { pairing: true, name: "Studio", codex: codex.host, asHome, ...filesOf("Studio") });
  const away = await assembled(t, { pairing: true, name: "Laptop", codex: codex.away, asHome, ...filesOf("Laptop") });
  const idOf = (f: Service) => f.view().machines.find(item => item.host)!.id;
  const [hostId, awayId] = [idOf(host), idOf(away)];
  assert.equal(away.app.devices.dial(loopback, host.app.devices.port()!), true);
  const shown = (f: Service, id: string) => f.machine(id)?.presentedFingerprint;
  await until(() => shown(host, awayId) && shown(away, hostId), "both presentations");
  const trust = (f: Service, id: string) => f.submit({ kind: "device", machineId: id, action: "trust", fingerprint: shown(f, id) });
  confirmed(await trust(host, awayId));
  confirmed(await trust(away, hostId));
  const linked = () => until(() => host.machine(awayId)?.connected && away.machine(hostId)?.connected, "the machine link");
  await linked();
  return { host, away, hostId, awayId, linked };
}
export const settle = (ms = 60) => new Promise(done => setTimeout(done, ms));
