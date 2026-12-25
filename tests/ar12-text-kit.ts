// Simulated connectors on the private socket of the assembled service. They
// speak docs/ar12/frames.md and nothing else. No real client and no model.
import assert from "node:assert/strict";
import { connect } from "node:net";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { Answer, HandedText, RolePart } from "../src/dashboard/text/client-frames.js";
import { Identity, receive, send } from "../src/wire.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";

export type Service = Awaited<ReturnType<typeof assembled>>;
// Every field that any answer may have.
export type Reply = { op: string; id: number; error?: string; reason?: string; message?: string; repeat?: boolean;
  deliveries?: { agent: string; state: string; reason: string | null }[]; texts?: HandedText[]; role?: RolePart; waiting?: number;
  unacknowledged?: number; end?: string; stopped?: boolean; state?: string; fingerprint?: string;
  agent?: { id: string; name: string; role: string; tier: string; expires: number } | null;
  agents?: { id: string; name: string; role: string; primary: boolean; mayWrite: boolean }[] };
export type Chat = Awaited<ReturnType<typeof chat>>;

// Until what is on its way has arrived, or nothing has for this long. Both ends run in
// this process, so time alone proves little: on a busy machine it can be over before the
// sockets were read. In each turn of the loop they are.
export async function settle(ms = 30) {
  await new Promise(done => setTimeout(done, ms));
  for (let turn = 0; turn < 25; turn++) await new Promise(done => setImmediate(done));
}

export async function chat(f: Service, identity = new Identity(), hello: object | null = { client: "other" }) {
  const socket = connect(join(f.stateDirectory, "tasks.sock"));
  socket.on("error", () => {});
  const answers = new Map<number, Reply>();
  // Everything that arrived, with its size on the wire.
  const frames: { frame: unknown; bytes: number }[] = [];
  let sentBytes = 0;
  let step = 0;
  let fingerprint = "";
  receive(socket, input => {
    if (step++ === 0) return send(socket, identity.prove(input, "AR3"));
    if (!fingerprint) return void ({ fingerprint } = input as { fingerprint: string });
    frames.push({ frame: input, bytes: Buffer.byteLength(JSON.stringify(input)) + 1 });
    const answer = input as Answer;
    // The answer to a task command. It has no id.
    if (answer.op !== "text") return;
    assert.ok(!answers.has(answer.id), "a call has one answer");
    answers.set(answer.id, answer as Reply);
  // The limit that docs/ar12/frames.md gives a connector.
  }, 56_768);
  await until(() => fingerprint || socket.destroyed, "the private socket");
  let last = 0;
  // Sends a call and does not wait for its answer.
  function start(call: string, fields: object = {}) {
    const id = ++last;
    const frame = { op: "text", call, id, ...fields };
    sentBytes += Buffer.byteLength(JSON.stringify(frame)) + 1;
    send(socket, frame);
    return { id, get done() { return answers.has(id); }, async answer() {
      await until(() => answers.has(id) || socket.destroyed, `the answer to ${call}`);
      assert.ok(answers.has(id), `${call} got no answer before the connection ended`);
      return answers.get(id)!;
    } };
  }
  const call = (name: string, fields?: object) => start(name, fields).answer();
  if (hello) assert.equal((await call("hello", hello)).error, undefined);
  return {
    fingerprint, identity, socket, frames, start, call,
    bytes: () => ({ sent: sentBytes, received: frames.reduce((sum, { bytes }) => sum + bytes, 0) }),
    raw: (frame: object) => send(socket, frame),
    closed: () => socket.destroyed,
    async leave() {
      socket.destroy();
      await until(() => !f.app.sessions.isConnected(fingerprint), "the end of the connection");
    },
    // The bodies that an inbox call hands over now.
    async reads(fields: object = {}) { return (await call("inbox", fields)).texts!.map(item => item.text); }
  };
}

let operations = 0;
export const opId = () => `op.${++operations}`;
export const route = async (f: Service, from: string, to: string, tier: string | null = "C") =>
  confirmed(await f.submit({ kind: "route", from, to, tier }));
export const tell = async (f: Service, to: string, text: string, extra: object = {}) => confirmed(await f.submit(
  { kind: "message", to: { kind: "agent", id: to }, text, taskId: null, replyTo: null, ackRequested: false, ...extra }));
export const stateOf = (f: Service, text: string, agent?: string) => {
  const { deliveries } = f.view().messages.find(item => item.text === text)!;
  return (agent ? deliveries.find(item => item.agent === agent) : deliveries[0])!;
};

// A builder and a reviewer that may write to each other, and no orchestrator.
export async function pair(t: TestContext) {
  const f = await assembled(t);
  const sable = await chat(f);
  const iris = await chat(f);
  const sableId = await f.start(sable, "Sable", "builder");
  const irisId = await f.start(iris, "Iris", "reviewer");
  await route(f, "builder", "reviewer");
  await route(f, "reviewer", "builder");
  return { f, sable, iris, sableId, irisId };
}
