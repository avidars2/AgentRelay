// Text to a guest on another machine: two assembled services in one process,
// paired over real loopback TLS with in-memory credential stores. The guest
// joins the service of its own machine, which carries it to the other one.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";
import { guestKey } from "../src/dashboard/text/frames.js";
import { model } from "../src/neon.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { assembled, hour, minute } from "./ar4-assembly-fixture.js";
import {
  delivery, fakeProvider, grant, guest, rawGuest, reaches, settle, tell, twoMachines, type Service
} from "./ar4-assembly-text-kit.js";
import { scripted, until } from "./ar4-devices-kit.js";

const slow = { timeout: 60_000 };

async function ready(t: TestContext) {
  const pair = await twoMachines(t);
  const provider = fakeProvider(t);
  const neon = await guest(t, pair.away, provider.binary, { machine: "Studio" });
  const key = await neon.registered();
  const id = await grant(pair.host, key);
  return { ...pair, provider, neon, key, id };
}
// Trust in a scripted machine whose frames a test writes itself.
async function scriptedMachine(f: Service) {
  const other = await scripted(f.app.devices.port()!, { machine: "e".repeat(32) });
  await (await other.open()).closed;
  await until(() => f.machine(other.machine), "the machine");
  const open = async () => {
    const line = await other.open();
    if ((await line.hear())?.op !== "ready") return null;
    line.say({ op: "ready" });
    let sequence = 0;
    const bodies: Record<string, unknown>[] = [];
    void (async () => {
      for (let next; (next = await line.hear()) !== null;) if (next.op === "data") bodies.push((next as unknown as { body: Record<string, unknown> }).body);
    })();
    await until(() => f.machine(other.machine)!.connected, "the link");
    return { ...line, bodies, tell: (body: unknown) => line.say({ op: "data", sequence: ++sequence, body }) };
  };
  return { ...other, open, async trust() {
    confirmed(await f.submit({ kind: "device", machineId: other.machine, action: "trust", fingerprint: other.fingerprint }));
  } };
}
const online = (owner = randomUUID()) => ({ kind: "online", model, owner });

test("a guest on a paired machine registers, waits for a session and answers once", slow, async t => {
  const { host, away, awayId, provider, neon, key, id } = await ready(t);
  // It is listed on both machines, and only the one that it named has a session for it.
  const agent = host.agent("Neon");
  assert.deepEqual([agent.machine, agent.messaging], [awayId, { available: true }]);
  assert.equal(key, guestKey(awayId, host.machine(awayId)!.fingerprint!, away.view().clients[0]!.id));
  assert.deepEqual(away.view().agents, []);
  const open = await host.tab();
  await tell(host, id, "Hello over there");
  await open.shows(view => view.messages.some(item => item.sender === id), "the answer");
  host.settled("an answer from another machine");
  assert.equal(delivery(host, "Hello over there").state, "delivered");
  assert.deepEqual(provider.turns(), ["Hello over there"]);
  assert.deepEqual(away.view().messages, []);
  assert.doesNotMatch(JSON.stringify(neon.events), /Hello/);
  await tell(host, id, "LONG one");
  await reaches(host, "LONG one", "delivered");
});

test("trust alone gives a guest nothing, and a machine link carries no task command", slow, async t => {
  const f = await assembled(t, { pairing: true });
  const other = await scriptedMachine(f);
  assert.equal(await other.open(), null);
  await other.trust();
  const line = (await other.open())!;
  const name = "a".repeat(32);
  const owner = randomUUID();
  line.tell({ op: "text", guest: name, packet: { kind: "answer", owner, id: 1, text: "Unknown" } });
  line.tell({ op: "text_guests", guests: [{ guest: name, packet: online(owner) }] });
  await until(() => f.view().clients.length === 1, "the guest");
  const [client] = f.view().clients;
  assert.equal(client!.id, guestKey(other.machine, f.machine(other.machine)!.fingerprint!, name));
  assert.deepEqual(f.view().agents, []);
  const id = await grant(f, client!.id);
  const before = JSON.stringify([f.view().tasks, f.view().agents]);
  for (const command of [
    { op: "status" }, { op: "create", opId: "x", id: "x", work: "docs", instruction: "Do it" }, { op: "usage", used: 1, limit: 1, unit: "x", resetsAt: null },
    { op: "text", guest: name, packet: { op: "status" } }, { op: "text", guest: name, command: { op: "status" } },
    { op: "text", guest: name, packet: { kind: "ask", owner, id: 1, text: "For you" } },
    { op: "text_guests", guests: Array.from({ length: 9 }, (_, at) => ({ guest: String(at).repeat(32), packet: online() })) },
    "text", null, []
  ]) line.tell(command);
  await tell(f, id, "Still here");
  await until(() => line.bodies.some(body => body.op === "text"), "the request");
  assert.equal(JSON.stringify([f.view().tasks, f.view().agents]), before);
  // Only what this protocol has was ever sent back.
  assert.deepEqual([...new Set(line.bodies.map(body => body.op))].sort(), ["text", "text_seen"]);
  assert.equal(f.view().clients.length, 0);
  line.socket.destroy();
});

test("a machine answers only for its own guests, and a lost frame is sent again", slow, async t => {
  const f = await assembled(t, { pairing: true });
  const other = await scriptedMachine(f);
  await other.trust();
  const line = (await other.open())!;
  const local = await rawGuest(f);
  const mine = randomUUID();
  const theirs = randomUUID();
  local.say(online(mine));
  const id = await grant(f, local.fingerprint, "Local");
  await tell(f, id, "For the local one");
  await until(() => local.asked().length, "the request");
  // It names the guest of this computer, and then registers one of that name.
  const forged = { op: "text", guest: local.fingerprint, packet: { kind: "answer", owner: mine, id: 1, text: "Forged" } };
  line.tell(forged);
  line.tell({ op: "text_guests", guests: [{ guest: local.fingerprint, packet: online(theirs) }] });
  line.tell(forged);
  await until(() => f.view().clients.length === 1, "the other guest");
  await settle();
  assert.equal(delivery(f, "For the local one").state, "queued");

  const remote = await grant(f, f.view().clients[0]!.id, "Remote");
  // This text goes to a guest that stays silent, then it is asked again.
  await tell(f, remote, "Twice asked");
  const asked = () => line.bodies.filter(body => body.op === "text");
  await until(() => asked().length === 1, "the request");
  f.time.advance(5_000);
  await until(() => asked().length === 2, "its repeat");
  assert.deepEqual(asked()[0], asked()[1]);
  const answer = { op: "text", guest: local.fingerprint, packet: { kind: "answer", owner: theirs, id: 1, text: "Mine" } };
  line.tell(answer);
  line.tell(answer);
  await reaches(f, "Twice asked", "delivered");
  await settle();
  assert.equal(f.view().messages.filter(item => item.text === "Mine").length, 1);
  assert.equal(delivery(f, "For the local one").state, "queued");
  line.socket.destroy();
});

test("a flood over a machine link is ignored after its limit and the link stays", slow, async t => {
  const f = await assembled(t, { pairing: true });
  const other = await scriptedMachine(f);
  await other.trust();
  const line = (await other.open())!;
  for (let times = 0; times < 200; times++) line.tell({ op: "text_guests", guests: [] });
  line.say({ op: "beat" });
  await until(() => line.bodies.length >= 120, "the answers");
  await settle();
  assert.equal(line.bodies.length, 120);
  assert.equal(f.machine(other.machine)!.connected, true);
  f.time.advance(minute);
  line.tell({ op: "text_guests", guests: [] });
  await until(() => line.bodies.length === 121, "the next minute");
  line.socket.destroy();
});

test("a guest is refused for a machine that is not paired, and while pairing is off", slow, async t => {
  const provider = fakeProvider(t);
  for (const pairing of [true, false]) {
    const f = await assembled(t, { pairing });
    const neon = await guest(t, f, provider.binary, { machine: "Studio" });
    await until(() => neon.seen("refused").length, "the refusal");
    await neon.done;
    assert.match(String(neon.seen("refused")[0]!.reason), /not paired/);
    assert.deepEqual(f.view().agents, []);
  }
  assert.deepEqual(provider.turns(), []);
});

test("revoking the machine during a turn ends its guest at once, and new trust revives nothing", slow, async t => {
  const { host, away, awayId, provider, neon, id, key } = await ready(t);
  await tell(host, id, "SLOW and revoked");
  await until(() => provider.turns().length, "the turn");
  confirmed(await host.submit({ kind: "device", machineId: awayId, action: "revoke", fingerprint: null }));
  assert.equal(delivery(host, "SLOW and revoked").state, "unknown");
  assert.deepEqual(host.view().agents, []);
  assert.deepEqual(host.view().clients, []);
  provider.open();
  await until(() => neon.seen("answered").length && neon.seen("waiting").length, "the guest to notice");
  await settle();
  host.settled("a late answer");
  assert.equal(delivery(host, "SLOW and revoked").state, "unknown");
  assert.equal(host.view().messages.length, 1);
  assert.equal(host.app.sessions.isConnected(key), false);
  await tell(host, id, "Not any more");
  assert.equal(delivery(host, "Not any more").state, "unsupported");
  assert.deepEqual(provider.turns(), ["SLOW and revoked"]);

  // Trust again, from both operators. The guest is back as somebody who waits.
  confirmed(await host.submit({ kind: "device", machineId: awayId, action: "forget", fingerprint: null }));
  for (let waits = 0; !host.view().clients.length; waits++) {
    assert.ok(waits < 200, "the guest never came back");
    const shown = host.machine(awayId);
    if (shown?.trust === "unpaired" && shown.presentedFingerprint) {
      confirmed(await host.submit({ kind: "device", machineId: awayId, action: "trust", fingerprint: shown.presentedFingerprint }));
    }
    await new Promise(done => setTimeout(done, 25));
    host.time.advance(1_000);
    away.time.advance(1_000);
  }
  assert.deepEqual(host.view().agents, []);
  assert.equal(host.view().clients[0]!.id, key);
  assert.deepEqual(provider.turns(), ["SLOW and revoked"]);
});

test("the machine of the guest can end it as well, by removing trust in the other one", slow, async t => {
  const { host, away, hostId, neon } = await ready(t);
  confirmed(await away.submit({ kind: "device", machineId: hostId, action: "revoke", fingerprint: null }));
  await neon.done;
  assert.match(String(neon.seen("refused")[0]!.reason), /no longer trusted/);
  await until(() => host.agent("Neon").state === "offline", "the lost guest");
  host.settled("a guest that is gone");
});

test("another key for the machine ends a waiting text, and its guest is somebody else", slow, async t => {
  const f = await assembled(t, { pairing: true });
  const old = await scriptedMachine(f);
  await old.trust();
  const line = (await old.open())!;
  const name = "b".repeat(32);
  const owner = randomUUID();
  const list = { op: "text_guests", guests: [{ guest: name, packet: online(owner) }] };
  line.tell(list);
  await until(() => f.view().clients.length === 1, "the guest");
  const key = f.view().clients[0]!.id;
  const id = await grant(f, key);
  confirmed(await f.submit({ kind: "pause", agentId: id, paused: true }));
  await tell(f, id, "Waits for the old key");
  assert.equal(delivery(f, "Waits for the old key").state, "queued");

  const next = await scripted(f.app.devices.port()!, { machine: old.machine });
  await (await next.open()).closed;
  await until(() => f.machine(old.machine)!.identityWarning, "the warning");
  const { fingerprint, firstAt } = f.machine(old.machine)!.identityWarning!;
  confirmed(await f.submit({ kind: "device", machineId: old.machine, action: "accept_change", fingerprint, warning: { fingerprint, firstAt } }));
  await until(() => line.socket.destroyed, "the old link");
  assert.equal(f.agent("Neon")?.session ?? null, null);
  assert.deepEqual(f.view().clients, []);

  const link = await next.open();
  assert.deepEqual(await link.hear(), { op: "ready" });
  link.say({ op: "ready" });
  link.say({ op: "data", sequence: 1, body: list });
  await until(() => f.view().clients.length === 1, "the guest with the new key");
  assert.notEqual(f.view().clients[0]!.id, key);
  await settle();
  assert.notEqual(delivery(f, "Waits for the old key").state, "delivered");
  assert.equal(f.view().messages.length, 1);
  link.socket.destroy();
});

test("pause, expiry, freeze and revoke hold for a guest on another machine", slow, async t => {
  const { host, provider, id } = await ready(t);
  confirmed(await host.submit({ kind: "pause", agentId: id, paused: true }));
  await tell(host, id, "Paused");
  confirmed(await host.submit({ kind: "freeze", enabled: true }));
  confirmed(await host.submit({ kind: "pause", agentId: id, paused: false }));
  await settle();
  assert.equal(delivery(host, "Paused").state, "queued");
  assert.deepEqual(provider.turns(), []);
  confirmed(await host.submit({ kind: "freeze", enabled: false }));
  await reaches(host, "Paused", "delivered");
  host.time.advance(2 * hour);
  assert.equal(host.agent("Neon").messaging.available, false);
  await tell(host, id, "Over");
  assert.notEqual(delivery(host, "Over").state, "delivered");
  confirmed(await host.submit({ kind: "revoke", agentId: id }));
  await settle();
  // It waits again, without any authority.
  await until(() => host.view().clients.length === 1, "the waiting guest");
  assert.deepEqual(provider.turns(), ["Paused"]);
});

test("a turn outlives a lost machine link and is answered once", slow, async t => {
  const { host, away, linked, provider, id } = await ready(t);
  await tell(host, id, "SLOW and cut");
  await until(() => provider.turns().length, "the turn");
  // The service of the guest's machine restarts. The guest itself stays.
  await away.restart();
  await until(() => delivery(host, "SLOW and cut").state === "unknown", "the lost link");
  provider.open();
  for (let waits = 0; delivery(host, "SLOW and cut").state !== "delivered"; waits++) {
    assert.ok(waits < 100, "the answer never came");
    await new Promise(done => setTimeout(done, 25));
    host.time.advance(1_000);
    away.time.advance(1_000);
  }
  await linked();
  assert.deepEqual(provider.turns(), ["SLOW and cut"]);
  await tell(host, id, "The next one");
  await reaches(host, "The next one", "delivered");
  assert.deepEqual(provider.turns(), ["SLOW and cut", "The next one"]);
});

test("after the service of the operator restarts, a used worker gets nothing and says why", slow, async t => {
  const { host, away, provider, neon, id } = await ready(t);
  await tell(host, id, "SLOW over it");
  await until(() => provider.turns().length, "the turn");
  await host.restart();
  provider.open();
  for (let waits = 0; host.agent("Neon").state === "offline"; waits++) {
    assert.ok(waits < 100, "the guest never came back");
    await new Promise(done => setTimeout(done, 25));
    away.time.advance(1_000);
    host.time.advance(1_000);
  }
  await until(() => neon.seen("registered").length > 1, "the registration");
  assert.equal(delivery(host, "SLOW over it").state, "unknown");
  assert.match((host.agent("Neon").messaging as { reason: string }).reason, /already took texts/);
  await tell(host, id, "Again");
  assert.equal(delivery(host, "Again").state, "unsupported");
  assert.deepEqual(provider.turns(), ["SLOW over it"]);
});

test("guests that nobody confirms are named a few times and then no more", slow, async t => {
  const f = await assembled(t, { pairing: true });
  const other = await scriptedMachine(f);
  await other.trust();
  const line = (await other.open())!;
  const raw = await rawGuest(f);
  raw.raw({ op: "text", packet: online(), machine: other.machine });
  const lists = () => line.bodies.filter(body => body.op === "text_guests").length;
  await until(() => lists() === 1, "the first list");
  f.time.advance(5 * minute);
  await until(() => lists() === 7, "the repeats");
  await until(() => raw.frames.some(frame => frame.state === "waiting"), "the reason");
  // An answer that leaves it out does not start them again.
  line.tell({ op: "text_seen", guests: [] });
  await settle();
  f.time.advance(5 * minute);
  await settle();
  assert.equal(lists(), 7);
  // The other machine may ask only the guest that named it.
  const owner = randomUUID();
  line.tell({ op: "text", guest: "c".repeat(32), packet: { kind: "ask", owner, id: 1, text: "Anybody" } });
  line.tell({ op: "text_seen", guests: [raw.fingerprint] });
  await until(() => raw.frames.some(frame => frame.state === "registered"), "the registration");
  assert.deepEqual(raw.asked(), []);
  line.socket.destroy();
});

test("a guest that ends says so to the other machine", slow, async t => {
  const { host, neon, provider, id } = await ready(t);
  neon.stop();
  await until(() => host.agent("Neon").state === "offline", "the ended guest");
  assert.equal(host.agent("Neon").messaging.available, false);
  await tell(host, id, "Nobody there");
  assert.equal(delivery(host, "Nobody there").state, "unsupported");
  assert.deepEqual(provider.turns(), []);
  host.settled("a guest that ended");
  refused(await host.submit({ kind: "grant", clientId: "0".repeat(32), name: "x", role: "reviewer", tier: "B",
    confirmed: false, durationMs: 2 * hour }), "unknown_target");
});

test("a machine that did not notice a lost link is asked for its guests again", slow, async t => {
  const f = await assembled(t, { pairing: true });
  const other = await scriptedMachine(f);
  await other.trust();
  const first = (await other.open())!;
  const name = "d".repeat(32);
  const list = { op: "text_guests", guests: [{ guest: name, packet: online() }] };
  first.tell(list);
  await until(() => f.view().clients.length === 1, "the guest");
  const key = f.view().clients[0]!.id;
  const id = await grant(f, key);
  first.socket.destroy();
  await until(() => f.agent("Neon").state === "offline", "the lost guest");
  await tell(f, id, "When it is back");
  assert.equal(delivery(f, "When it is back").state, "queued");
  // The other end is back and says nothing by itself.
  const second = (await other.open())!;
  const asked = () => second.bodies.filter(body => body.op === "text_seen").length;
  await until(() => asked() === 1, "the question");
  f.time.advance(1_000);
  await until(() => asked() === 2, "its repeat");
  second.tell(list);
  await until(() => second.bodies.some(body => body.op === "text"), "the waiting text");
  f.settled("a guest that is back");
  assert.equal(asked(), 3);
  f.time.advance(5 * minute);
  await settle();
  assert.equal(asked(), 3);
  second.socket.destroy();
});
