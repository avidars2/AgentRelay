// Chats on two paired machines: two assembled services on loopback with
// simulated connectors and simulated credential stores. No client, no model.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import type { ChatFrame, FrameOf } from "../src/dashboard/text/chat-frames.js";
import { threadId } from "./ar12-connector-kit.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { twoMachines } from "./ar4-assembly-text-kit.js";
import { scripted, until } from "./ar4-devices-kit.js";
import { chat, opId, route, stateOf, type Chat, type Service } from "./ar12-text-kit.js";

export const both = [["builder", "reviewer"], ["reviewer", "builder"]] as const;
export async function openRoutes(f: Service, tier = "B") {
  for (const [from, to] of both) await route(f, from, to, tier);
}
export const freeze = async (f: Service, enabled: boolean) => confirmed(await f.submit({ kind: "freeze", enabled }));

// A chat that joins its own machine, with a session there.
export async function joins(f: Service, name: string, role: string, extra: object = {}) {
  const client = await chat(f, undefined, { client: "codex", version: "1.2", folder: `/work/${name}`, wake: { route: "codex", thread: threadId(name) } });
  return Object.assign(client, { id: await f.start(client, name, role, extra), name });
}
export const listed = (f: Service, name: string) => f.view().clients.find(item => item.machine !== null && item.claims?.folder === name &&
  !f.view().machines.find(machine => machine.id === item.machine)?.host);
// The session that the other operator gives that chat on his machine.
export async function admits(f: Service, name: string, role: string, shown = name) {
  await until(() => listed(f, name), `${name} to be listed`);
  return f.start({ fingerprint: listed(f, name)!.id }, shown, role);
}

// Sable, a builder on Studio, and Iris, a reviewer on Laptop. Each operator has
// given both a session, and both have routes in both directions.
export async function across(t: TestContext, codex?: Parameters<typeof twoMachines>[1]) {
  const pair = await twoMachines(t, codex);
  const { host, away } = pair;
  const sable = await joins(host, "Sable", "builder");
  const iris = await joins(away, "Iris", "reviewer");
  const irisThere = await admits(host, "Iris", "reviewer");
  const sableThere = await admits(away, "Sable", "builder");
  await openRoutes(host);
  await openRoutes(away);
  return { ...pair, sable, iris, irisThere, sableThere };
}

export const write = (from: Pick<Chat, "call">, agent: string, text: string, extra: object = {}) =>
  from.call("send", { opId: opId(), to: { agent }, text, ...extra });
export const becomes = (f: Service, text: string, state: string, reason?: RegExp) =>
  until(() => { const found = f.view().messages.some(item => item.text === text) && stateOf(f, text);
    return found && found.state === state && (!reason || reason.test(found.reason ?? "")); }, `${text} to be ${state} ${reason ?? ""}`);
export const waits = (f: Service, text: string) => becomes(f, text, "queued", /waits on the machine|waits until/);

// Lets both clocks run until something holds, as after a lost link. Child processes and sockets need real time, and on a busy
// computer more of it. So it gives up only after 45 real seconds. After the first 200 turns the clocks go slower, because hours
// of the clock would end what is waited for.
export async function meanwhile(services: Service[], check: () => unknown, what: string) {
  const start = Date.now();
  for (let turns = 0; !check(); turns++) {
    assert.ok(turns < 200 || Date.now() - start < 45_000, `Timed out waiting for ${what}`);
    await new Promise(done => setTimeout(done, 15));
    if (turns < 200 || turns % 20 === 0) for (const f of services) f.time.advance(1_000);
  }
}

// Lets a long time pass at once: what was due by then happens once, late. A computer that
// sleeps normally loses its link as well, and this does not end it: call cut() first.
// advance() runs every timer at its own time instead. While a list of a service is not
// confirmed it is sent again every 30 seconds, nobody can answer in the middle of advance(),
// and the service stores the time once a minute. So 80 hours were 4800 commits on the disk
// for each computer, which took from 1 second to minutes.
// With advance() a test can also hang. When the last state before the long time is still
// unconfirmed, as easily happens on a slow machine, two hours of repeats reach the other
// computer in one minute of its clock. It reads no more than that in a minute, so it hears
// nothing else until its clock moves, and until() moves no clock.
export function sleeps(services: Service[], ms: number) {
  for (const f of services) {
    f.time.jump(ms);
    f.time.advance(0);
  }
}

// Every open link of one service, cut from outside. It comes back by itself.
export async function cut(host: Service, away: Service, awayId: string) {
  const { links } = host.app.devices as unknown as { links: { links: Map<string, { socket: { destroy(): void } }> } };
  for (const { socket } of [...links.links.values()]) socket.destroy();
  await until(() => !host.machine(awayId)!.connected && away.view().machines.every(item => item.host || !item.connected), "the lost link");
}

export const token = () => randomUUID().replaceAll("-", "");

// A paired machine whose frames the test writes itself.
export async function liar(f: Service, id = "e".repeat(32)) {
  const other = await scripted(f.app.devices.port()!, { machine: id });
  await (await other.open()).closed;
  await until(() => f.machine(id), "the machine");
  confirmed(await f.submit({ kind: "device", machineId: id, action: "trust", fingerprint: other.fingerprint }));
  // from: another scripted peer that has this machine's id, with its own key.
  async function open(from = other) {
    const line = await from.open();
    assert.equal((await line.hear())?.op, "ready");
    line.say({ op: "ready" });
    // A service that stops with frames unread resets the connection, and this end
    // does not always hear of it. Then it must not keep the test process alive.
    line.socket.unref();
    const frames: ChatFrame[] = [];
    // The frames for a computer of the same operator. See ar12-own-rules.test.ts.
    const own: { op: string }[] = [];
    void (async () => {
      for (let next; (next = await line.hear()) !== null;) {
        const { body } = next as unknown as { body?: { op: string } };
        if (body?.op.startsWith("chat_")) frames.push(body as ChatFrame);
        if (body?.op.startsWith("own_")) own.push(body);
      }
      // A connection that the service reset ends the reading like any other end.
    })().catch(() => {});
    await until(() => f.machine(id)!.connected, "the link");
    let sequence = 0;
    const tell = (body: unknown) => line.say({ op: "data", sequence: ++sequence, body });
    const last = <K extends ChatFrame["op"]>(op: K) => frames.filter(frame => frame.op === op).at(-1) as FrameOf<K> | undefined;
    const list = (chats: string[], extra: object = {}) => tell({ op: "chat_list", rev: token(), chats: chats.map(name =>
      ({ chat: name, connected: true, claims: { client: "codex", version: null, folder: `/work/${name.slice(0, 4)}` }, ...extra })) });
    // Its state, with a confirmation of everything that arrived so far.
    const state = (extra: object = {}) => tell({ op: "chat_state", rev: token(), seen: last("chat_state")?.rev ?? null,
      listed: last("chat_list")?.rev ?? null, ask: true, frozen: false, out: [], in: [], ...extra });
    const text = (from: string, to: string, body: string, extra: object = {}) => {
      const frame = { op: "chat_text", id: token(), from, to, text: body, ageMs: 0, depth: 1, ack: false, replyTo: null, ...extra };
      tell(frame);
      return frame.id;
    };
    return { ...line, frames, own, tell, last, list, state, text, asked: () => frames.filter(frame => frame.op === "chat_text") as FrameOf<"chat_text">[] };
  }
  // Shows its key without a link, as when its approval is gone here.
  async function shows(from = other) {
    await (await from.open()).closed;
    await until(() => f.machine(id)!.presentedFingerprint === from.fingerprint, "its key");
    return from.fingerprint;
  }
  return { id, open, shows, heard: other.heard };
}

// One honest service with a chat, and a paired machine that says what it wants.
export async function lied(t: TestContext, grants = true) {
  const f = await assembled(t, { pairing: true });
  const other = await liar(f);
  const iris = await joins(f, "Iris", "reviewer");
  await openRoutes(f);
  const line = await other.open();
  const mallory = "aa".repeat(16);
  line.list([mallory]);
  await until(() => f.view().clients.length === 1 && line.last("chat_list")?.chats.length, "both lists");
  const irisName = line.last("chat_list")!.chats[0]!.chat;
  line.state();
  const malloryId = grants ? await f.start(f.view().clients[0]!, "Mallory", "builder") : "";
  // What this service says about one text of the other machine.
  const said = async (id: string) => {
    line.state({ out: [{ id, want: "go" }] });
    // One that is still on its way may name an earlier text.
    const found = () => line.last("chat_state")?.in.find(item => item.id === id);
    await until(found, "what became of it");
    return found()!;
  };
  return { f, other, line, iris, irisName, mallory, malloryId, said };
}
