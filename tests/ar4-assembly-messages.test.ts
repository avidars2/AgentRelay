// Text on the assembled service. The guest is the real AR6 correspondent, the
// model is a function of the test, and the machine links are real loopback TLS.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { Correspondent } from "../src/coordination.js";
import { model } from "../src/neon.js";
import { assembled, hour } from "./ar4-assembly-fixture.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { scripted, station, until } from "./ar4-devices-kit.js";
import { turn } from "./ar4-host-support.js";

type Assembled = Awaited<ReturnType<typeof assembled>>;
const text = (to: object, body: string) => ({ kind: "message", to, text: body, taskId: null, replyTo: null, ackRequested: false });
const deliveryOf = (f: Assembled, body: string) => f.view().messages.find(item => item.text === body)!.deliveries[0]!;

// A managed text session next to the service, as a local client would have.
function guest(f: Assembled, agent: string, ask: (text: string) => Promise<string>) {
  const turns: string[] = [];
  const link = f.app.attachText(agent, packet => { worker.receive(packet); return true; });
  // Before the guest says anything, which would announce it as well.
  f.settled("an attached text session");
  const worker: Correspondent = new Correspondent({ owner: randomUUID(), ask: said => { turns.push(said); return ask(said); } },
    packet => { link.receive(packet); return true; });
  worker.online();
  f.settled("a text session");
  return { turns, link };
}

test("text for a role that nobody holds waits for the next primary and reaches it", async t => {
  const f = await assembled(t);
  confirmed(await f.submit(text({ kind: "role", role: "builder" }, "Start with the hall")));
  assert.deepEqual([deliveryOf(f, "Start with the hall").agent, deliveryOf(f, "Start with the hall").state],
    ["next primary builder", "queued"]);
  const client = await f.peer();
  const id = await f.start(client, "Sable", "builder");
  assert.deepEqual([deliveryOf(f, "Start with the hall").agent, deliveryOf(f, "Start with the hall").state], [id, "queued"]);
  const open = await f.tab();
  const { turns } = guest(f, id, async () => "Understood");
  await open.shows(view => view.messages.some(item => item.deliveries[0]!.state === "delivered"), "the delivered text");
  f.settled("an answer");
  assert.deepEqual(turns, ["Start with the hall"]);
  assert.ok(f.view().messages.some(item => item.sender === id && item.text === "Understood"));
});

test("a text session closes with the working session of its agent, revoked or over", async t => {
  const f = await assembled(t);
  const { leadId, builderId } = await f.team();
  const never = () => new Promise<string>(() => {});
  guest(f, builderId, never);
  confirmed(await f.submit(text({ kind: "agent", id: builderId }, "To Sable")));
  confirmed(await f.submit({ kind: "revoke", agentId: builderId }));
  assert.equal(deliveryOf(f, "To Sable").state, "unknown");
  assert.throws(() => f.app.attachText(builderId, () => true), /active working session/);

  const lead = guest(f, leadId, never);
  confirmed(await f.submit(text({ kind: "agent", id: leadId }, "To Fable")));
  assert.deepEqual(f.agent("Fable").messaging, { available: true });
  f.time.advance(2 * hour);
  f.settled("the end of a text session");
  assert.equal(deliveryOf(f, "To Fable").state, "unknown");
  assert.equal(f.agent("Fable").messaging.available, false);
  assert.deepEqual(lead.turns, ["To Fable"]);
});

test("a request lost on a replaced machine link is repeated with the same identity", { timeout: 60_000 }, async t => {
  const f = await assembled(t, { pairing: true });
  const other = await scripted(f.app.devices.port()!, { machine: "e".repeat(32) });
  await (await other.open()).closed;
  await until(() => f.machine(other.machine), "the machine");
  confirmed(await f.submit({ kind: "device", machineId: other.machine, action: "trust", fingerprint: other.fingerprint }));
  const id = await f.start(f.remote(other.machine), "Sable", "builder");
  const link = f.app.attachText(id, packet => f.app.devices.send(other.machine, packet));
  f.app.devices.onMessage((_from, body) => link.receive(body));
  async function connected() {
    const line = await other.open();
    assert.deepEqual(await line.hear(), { op: "ready" });
    line.say({ op: "ready" });
    // The answer proves that the service uses this link now.
    line.say({ op: "beat" });
    assert.deepEqual(await line.hear(), { op: "alive" });
    let sequence = 0;
    return { ...line, body: async () => (await line.hear() as unknown as { body: Record<string, unknown> }).body,
      tell: (body: object) => line.say({ op: "data", sequence: ++sequence, body }) };
  }
  const owner = randomUUID();
  const first = await connected();
  first.tell({ kind: "online", model, owner });
  await until(() => link.status().online, "the guest");
  confirmed(await f.submit(text({ kind: "agent", id }, "Only once")));
  const asked = await first.body();
  assert.deepEqual(asked, { kind: "ask", owner, id: 1, text: "Only once" });

  // The new link takes over without an event, and the first answer is lost.
  const second = await connected();
  await first.closed;
  // Nothing announces that, so the wait alone repeats the request.
  f.time.advance(5_000);
  assert.deepEqual(await second.body(), asked);
  assert.equal(deliveryOf(f, "Only once").state, "queued");
  second.tell({ kind: "answer", owner, id: 1, text: "Done" });
  await until(() => deliveryOf(f, "Only once").state === "delivered", "the answer");
  f.settled("a late answer");
  // The answer ends the repeats.
  f.time.advance(200_000);
  confirmed(await f.submit(text({ kind: "agent", id }, "The next one")));
  assert.deepEqual(await second.body(), { kind: "ask", owner, id: 2, text: "The next one" });
  second.socket.destroy();
});

test("text sent while two machines dial each other arrives once", { timeout: 60_000 }, async t => {
  const f = await assembled(t, { pairing: true });
  const laptop = await station(t, "Laptop").open();
  await f.pair(laptop);
  const self = f.view().machines.find(item => item.host)!.id;
  const connected = () => f.machine(laptop.id)!.connected === true;
  const id = await f.start(f.remote(laptop.id), "Sable", "builder");
  const link = f.app.attachText(id, packet => f.app.devices.send(laptop.id, packet));
  f.app.devices.onMessage((_from, body) => link.receive(body));
  let was = true;
  f.app.devices.onChange(() => {
    if (was && !connected()) link.disconnected();
    was = connected();
  });
  const turns: string[] = [];
  const worker = new Correspondent({ owner: randomUUID(), ask: async said => { turns.push(said); return "Yes"; } },
    packet => laptop.devices.send(self, packet));
  const said: string[] = [];
  for (let round = 1; round <= 6; round++) {
    const body = `Round ${round}`;
    said.push(body);
    // The laptop restarts. Then both ends dial at once and one link replaces the other.
    laptop.shut();
    await until(() => !connected(), "the lost link");
    await laptop.open();
    laptop.devices.onMessage((_from, packet) => worker.receive(packet));
    f.time.advance(1_000);
    // The text leaves at a different moment of the crossing each time.
    for (let turns = 0; turns < round; turns++) await turn();
    confirmed(await f.submit(text({ kind: "agent", id }, body)));
    // The guest also repeats that it is there, until it is asked something.
    for (let waits = 0; deliveryOf(f, body).state !== "delivered"; waits++) {
      assert.ok(waits < 40, `${body} never arrived`);
      if (!link.status().online) worker.online();
      await new Promise(done => setTimeout(done, 25));
      f.time.advance(2_500);
    }
    f.settled("an answer over a machine link");
  }
  assert.deepEqual(turns, said);
});

test("text for a role whose primary has ended waits for the next one", async t => {
  const f = await assembled(t);
  const { builderId } = await f.team();
  f.time.advance(2 * hour);
  confirmed(await f.submit(text({ kind: "role", role: "builder" }, "For the next one")));
  // The ended session is not asked whether it can get text.
  assert.deepEqual([deliveryOf(f, "For the next one").agent, deliveryOf(f, "For the next one").state], [builderId, "queued"]);
  const spareId = await f.start(await f.peer(), "Moss", "builder");
  assert.equal(deliveryOf(f, "For the next one").agent, spareId);
});

test("messages carry the time of the service, also when the computer's clock is set back", async t => {
  const f = await assembled(t);
  await f.team();
  const { now } = f.view();
  f.time.jump(-hour);
  confirmed(await f.submit(text({ kind: "role", role: "reviewer" }, "Later")));
  assert.equal(f.view().messages[0]!.at, now);
});

test("an unanswered request is repeated five times and then given up as unknown", async t => {
  const f = await assembled(t);
  const { builderId } = await f.team();
  const packets: object[] = [];
  const link = f.app.attachText(builderId, packet => { packets.push(packet); return true; });
  link.receive({ kind: "online", model, owner: randomUUID() });
  confirmed(await f.submit(text({ kind: "agent", id: builderId }, "Anybody there")));
  assert.equal(packets.length, 1);
  for (const [index, seconds] of [5, 10, 20, 40, 80].entries()) {
    f.time.advance(seconds * 1_000 - 1);
    assert.equal(packets.length, index + 1);
    f.time.advance(1);
    assert.equal(packets.length, index + 2);
  }
  f.time.advance(hour);
  assert.equal(packets.length, 6);
  assert.ok(packets.every(packet => JSON.stringify(packet) === JSON.stringify(packets[0])));
  assert.equal(deliveryOf(f, "Anybody there").state, "unknown");
});

test("an answer that comes after the session ended does not count, also when the timer is late", async t => {
  const f = await assembled(t);
  const { builderId } = await f.team();
  const owner = randomUUID();
  const link = f.app.attachText(builderId, () => true);
  link.receive({ kind: "online", model, owner });
  confirmed(await f.submit(text({ kind: "agent", id: builderId }, "In time")));
  f.time.jump(2 * hour);
  link.receive({ kind: "answer", owner, id: 1, text: "Too late" });
  assert.equal(deliveryOf(f, "In time").state, "unknown");
  assert.equal(f.view().messages.some(item => item.text === "Too late"), false);
});
