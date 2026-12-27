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
  delivery, fakeProvider, grant, guest, rawGuest, reaches, relay, settle, tell, twoMachines, type Service
} from "./ar4-assembly-text-kit.js";
import { Links } from "../src/dashboard/devices/links.js";
import { scripted, until } from "./ar4-devices-kit.js";
import { turn } from "./ar4-host-support.js";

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
async function scriptedMachine(f: Service, options: { machine?: string; name?: string; secret?: string } = {}) {
  const other = await scripted(f.app.devices.port()!, { machine: "e".repeat(32), ...options });
  // A known key would be let in here, which open() below is for.
  if (!options.secret) await (await other.open()).closed;
  await until(() => f.machine(other.machine), "the machine");
  const open = async () => {
    const line = await other.open();
    if ((await line.hear())?.op !== "ready") return null;
    line.say({ op: "ready" });
    let sequence = 0;
    const bodies: Record<string, unknown>[] = [];
    let alive = false;
    void (async () => {
      for (let next; (next = await line.hear()) !== null;) if (next.op === "alive") alive = true; else if (next.op === "data") bodies.push((next as unknown as { body: Record<string, unknown> }).body);
    })();
    line.say({ op: "beat" });
    await until(() => alive && f.machine(other.machine)!.connected, "the link");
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
  assert.match((host.agent("Neon").messaging as { reason: string }).reason, /already took messages/);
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
  // The answer to the list leaves after the waiting text, so it can arrive later.
  await until(() => asked() === 3, "the answer to its list");
  f.time.advance(5 * minute);
  await settle();
  assert.equal(asked(), 3);
  second.socket.destroy();
});

const [idA, idB] = ["a1".repeat(16), "b2".repeat(16)];
type Line = NonNullable<Awaited<ReturnType<Awaited<ReturnType<typeof scriptedMachine>>["open"]>>>;
const listed = (line: Line) => line.bodies.filter(body => body.op === "text_guests").at(-1)?.guests as
  { guest: string; packet: { owner: string } }[] | undefined;
const answers = (line: Line) => line.bodies.filter(body => body.op === "text").map(body => (body.packet as { text?: string }).text);

test("a guest stays with the machine it was started for, whoever takes over its name", slow, async t => {
  const f = await assembled(t, { pairing: true });
  const a = await scriptedMachine(f, { machine: idA, name: "Studio" });
  const b = await scriptedMachine(f, { machine: idB, name: "Other" });
  await a.trust();
  await b.trust();
  const first = (await a.open())!;
  const line = await relay(t, f);
  const provider = fakeProvider(t);
  const neon = await guest(t, f, provider.binary, { machine: "Studio", directory: line.directory });
  await until(() => listed(first)?.length, "the list");
  const [{ guest: name, packet: { owner } }] = listed(first)! as [{ guest: string; packet: { owner: string } }];
  first.tell({ op: "text_seen", guests: [name] });
  await neon.registered();
  assert.deepEqual(neon.seen("carried")[0]!.machine, { id: idA, fingerprint: a.fingerprint });
  first.tell({ op: "text", guest: name, packet: { kind: "ask", owner, id: 1, text: "Private to A" } });
  await until(() => answers(first).length, "the answer");

  const renamed = await scriptedMachine(f, { machine: idA, name: "Renamed", secret: a.secret });
  const taking = await scriptedMachine(f, { machine: idB, name: "Studio", secret: b.secret });
  const away = (await renamed.open())!;
  const thief = (await taking.open())!;
  assert.deepEqual([f.machine(idA)!.name, f.machine(idB)!.name], ["Renamed", "Studio"]);
  line.cut();
  await until(() => neon.seen("carried").length === 2, "the return");
  await until(() => listed(away)?.length, "the list for A");
  // B knows everything about the guest, and still may not ask it.
  thief.tell({ op: "text_seen", guests: [name] });
  thief.tell({ op: "text", guest: name, packet: { kind: "ask", owner, id: 2, text: "What was said" } });
  await settle();
  assert.equal(listed(thief)?.length ?? 0, 0);
  assert.deepEqual(answers(thief), []);
  assert.deepEqual(provider.turns(), ["Private to A"]);
  away.tell({ op: "text_seen", guests: [name] });
  away.tell({ op: "text", guest: name, packet: { kind: "ask", owner, id: 2, text: "From A" } });
  await until(() => answers(away).length, "the second answer");
  assert.deepEqual(provider.turns(), ["Private to A", "From A"]);
  away.socket.destroy();
  thief.socket.destroy();
});

test("a name counts only for one machine, and never when it looks like an id", slow, async t => {
  const f = await assembled(t, { pairing: true });
  const b = await scriptedMachine(f, { machine: idB, name: idA });
  await b.trust();
  const refusal = async (machine: string) => {
    const raw = await rawGuest(f);
    raw.raw({ op: "text", packet: online(), machine });
    await until(() => raw.frames.length, "an answer");
    return [raw.frames[0]!.state, (raw.frames[0] as { reason?: string }).reason ?? ""] as const;
  };
  assert.deepEqual([(await refusal(idA))[0], (await refusal(idB))[0]], ["refused", "carried"]);
  for (const machine of ["c3".repeat(16), "d4".repeat(16)]) await (await scriptedMachine(f, { machine, name: "Twin" })).trust();
  const [state, reason] = await refusal("Twin");
  assert.equal(state, "refused");
  assert.match(reason, /More than one/);
  assert.equal((await refusal("c3".repeat(16)))[0], "carried");
});

for (const away of [false, true]) {
  test(`another key for its machine ends a guest ${away ? "that comes back later" : "at once"}`, slow, async t => {
    const f = await assembled(t, { pairing: true });
    const a = await scriptedMachine(f, { machine: idA, name: "Studio" });
    await a.trust();
    const line = await relay(t, f);
    const provider = fakeProvider(t);
    // It tries again only when it is told to, so the key changes in between.
    const neon = await guest(t, f, provider.binary, { machine: "Studio", directory: line.directory, retryAfter: [] });
    await until(() => neon.seen("carried").length, "the machine");
    if (away) {
      line.cut();
      await until(() => !neon.status().connected, "the lost connection");
    }
    const next = await scripted(f.app.devices.port()!, { machine: idA, name: "Studio" });
    await (await next.open()).closed;
    await until(() => f.machine(idA)!.identityWarning, "the warning");
    const { fingerprint, firstAt } = f.machine(idA)!.identityWarning!;
    confirmed(await f.submit({ kind: "device", machineId: idA, action: "accept_change", fingerprint, warning: { fingerprint, firstAt } }));
    if (away) neon.reconnect();
    await neon.done;
    assert.match(String(neon.seen("refused")[0]!.reason), /another key/);
    const link = await next.open();
    assert.deepEqual(await link.hear(), { op: "ready" });
    link.say({ op: "ready" });
    link.say({ op: "beat" });
    // A list with this guest would have come first. An empty one may.
    for (let next; (next = await link.hear())?.op !== "alive";) {
      assert.deepEqual((next as unknown as { body: object }).body, { op: "text_guests", guests: [] });
    }
    assert.deepEqual(provider.turns(), []);
    link.socket.destroy();
  });
}

test("only the machine that a guest named may ask it", slow, async t => {
  const f = await assembled(t, { pairing: true });
  const a = await scriptedMachine(f, { machine: idA });
  const b = await scriptedMachine(f, { machine: idB });
  await a.trust();
  await b.trust();
  const [lineA, lineB] = [(await a.open())!, (await b.open())!];
  const [forA, forB] = [await rawGuest(f), await rawGuest(f)];
  const owner = randomUUID();
  forA.raw({ op: "text", packet: online(owner), machine: idA });
  forB.raw({ op: "text", packet: online(), machine: idB });
  await until(() => listed(lineA)?.length && listed(lineB)?.length, "both lists");
  const ask = (text: string) => ({ op: "text", guest: forA.fingerprint, packet: { kind: "ask", owner, id: 1, text } });
  lineB.tell({ op: "text_seen", guests: [forA.fingerprint, forB.fingerprint] });
  lineB.tell(ask("From B"));
  await settle();
  lineA.tell(ask("From A"));
  await until(() => forA.asked().length, "the request");
  assert.deepEqual(forA.asked().map(packet => (packet as unknown as { text: string }).text), ["From A"]);
  assert.deepEqual(forB.asked(), []);
  lineA.socket.destroy();
  lineB.socket.destroy();
});

test("a machine cannot name, answer for or end a guest of another one", slow, async t => {
  const f = await assembled(t, { pairing: true });
  const a = await scriptedMachine(f, { machine: idA });
  const b = await scriptedMachine(f, { machine: idB });
  await a.trust();
  await b.trust();
  const [lineA, lineB] = [(await a.open())!, (await b.open())!];
  const name = "f".repeat(32);
  const owner = randomUUID();
  lineA.tell({ op: "text_guests", guests: [{ guest: name, packet: online(owner) }] });
  await until(() => f.view().clients.length === 1, "the guest of A");
  const key = f.view().clients[0]!.id;
  const id = await grant(f, key);
  await tell(f, id, "For A");
  await until(() => answers(lineA).length, "the request");
  for (const guestName of [name, key]) {
    lineB.tell({ op: "text_guests", guests: [{ guest: guestName, packet: online(owner) }] });
    lineB.tell({ op: "text", guest: guestName, packet: { kind: "answer", owner, id: 1, text: "Forged" } });
    lineB.tell({ op: "text", guest: guestName, packet: null });
  }
  lineB.tell({ op: "text_guests", guests: [] });
  await settle();
  assert.equal(delivery(f, "For A").state, "queued");
  assert.deepEqual(answers(lineB), []);
  lineA.tell({ op: "text", guest: name, packet: { kind: "answer", owner, id: 1, text: "Mine" } });
  await reaches(f, "For A", "delivered");
  assert.deepEqual(f.view().messages.filter(item => item.sender === id).map(item => item.text), ["Mine"]);
  lineA.socket.destroy();
  lineB.socket.destroy();
});

test("a machine brings 8 guests at most, and all machines together 16", slow, async t => {
  const f = await assembled(t, { pairing: true });
  const lines: Line[] = [];
  for (const machine of [idA, idB, "c3".repeat(16)]) {
    const other = await scriptedMachine(f, { machine });
    await other.trust();
    lines.push((await other.open())!);
  }
  const guests: Awaited<ReturnType<typeof rawGuest>>[] = [];
  for (let count = 0; count < 9; count++) guests.push(await rawGuest(f));
  for (const raw of guests) raw.raw({ op: "text", packet: online(), machine: idA });
  await until(() => guests.every(raw => raw.frames.length), "the answers");
  assert.deepEqual(guests.map(raw => raw.frames[0]!.state), [...Array(8).fill("carried"), "refused"]);
  await until(() => listed(lines[0]!)?.length === 8, "the list");

  const here = f.view().clients.length;
  for (const [at, line] of lines.entries()) {
    line.tell({ op: "text_guests", guests: Array.from({ length: at === 2 ? 1 : 8 },
      (_, count) => ({ guest: String(count).repeat(32), packet: online() })) });
    await until(() => line.bodies.some(body => body.op === "text_seen"), "the answer");
  }
  const seen = lines.map(line => (line.bodies.filter(body => body.op === "text_seen").at(-1)!.guests as string[]).length);
  assert.deepEqual(seen, [8, 8, 0]);
  assert.equal(f.view().clients.length, here + 16);
  for (const line of lines) line.socket.destroy();
});

test("a client is a guest here or of another machine, never both, and leaves nothing behind", slow, async t => {
  const f = await assembled(t, { pairing: true });
  const other = await scriptedMachine(f, { machine: idA });
  await other.trust();
  const both = await rawGuest(f);
  const owner = randomUUID();
  both.say(online(owner));
  const id = await grant(f, both.fingerprint);
  both.raw({ op: "text", packet: online(owner), machine: idA });
  await until(both.closed, "the end of the connection");
  await until(() => f.agent("Neon").state === "offline", "the lost guest");
  // A text waits for it and reaches it when it is back.
  await tell(f, id, "Waits");
  assert.equal(delivery(f, "Waits").state, "queued");
  const back = await rawGuest(f, both.identity);
  back.say(online(owner));
  await until(() => back.asked().length === 1, "the text");
  const reversed = await rawGuest(f);
  reversed.raw({ op: "text", packet: online(owner), machine: idA });
  reversed.say(online(owner));
  await until(reversed.closed, "the end of the other connection");
});

test("a text held during a refused device decision leaves after it", slow, async t => {
  const f = await assembled(t, { pairing: true });
  const other = await scriptedMachine(f, { machine: idA });
  await other.trust();
  const line = (await other.open())!;
  line.tell({ op: "text_guests", guests: [{ guest: "f".repeat(32), packet: online() }] });
  await until(() => f.view().clients.length === 1, "the guest");
  const id = await grant(f, f.view().clients[0]!.id);
  const claim = await scripted(f.app.devices.port()!, { machine: idA });
  await (await claim.open()).closed;
  await until(() => f.machine(idA)!.identityWarning, "the warning");
  const { fingerprint, firstAt } = f.machine(idA)!.identityWarning!;
  const release = f.vault.hold();
  const decision = f.submit({ kind: "device", machineId: idA, action: "accept_change", fingerprint, warning: { fingerprint, firstAt } });
  await until(() => f.vault.state.waiting, "the credential store");
  // A tab sees at once why it waits, and never that it was sent.
  const open = await f.tab();
  const shown = new Set<string>();
  const note = () => open.shows(view => {
    for (const item of view.messages) shown.add(String(item.deliveries[0]!.reason));
    return [...shown].some(reason => /not trusted now/.test(reason));
  }, "the reason");
  const noted = note();
  await tell(f, id, "Meanwhile");
  await noted;
  assert.deepEqual([...shown], ["The machine of this agent is not trusted now."]);
  assert.match(delivery(f, "Meanwhile").reason!, /not trusted now/);
  assert.deepEqual(answers(line), []);
  f.vault.state.broken = true;
  release();
  refused(await decision, "unavailable");
  await until(() => answers(line).length, "the text");
  assert.deepEqual(answers(line), ["Meanwhile"]);
  line.socket.destroy();
});

test("a revoked guest is listed again although an earlier one was never confirmed or an answer got lost", slow, async t => {
  const f = await assembled(t, { pairing: true });
  const other = await scriptedMachine(f, { machine: idA });
  await other.trust();
  const line = (await other.open())!;
  const [taken, left] = [await rawGuest(f), await rawGuest(f)];
  for (const raw of [taken, left]) raw.raw({ op: "text", packet: online(), machine: idA });
  await until(() => listed(line)?.length === 2, "the list");
  line.tell({ op: "text_seen", guests: [taken.fingerprint] });
  await until(() => taken.frames.some(frame => frame.state === "registered"), "the registration");
  f.time.advance(5 * minute);
  await settle();
  const lists = () => line.bodies.filter(body => body.op === "text_guests").length;
  const before = lists();
  line.tell({ op: "text_seen", guests: [] });
  await until(() => lists() > before, "a new list");

  // The other direction: this service repeats that a guest was revoked.
  line.tell({ op: "text_guests", guests: [{ guest: "f".repeat(32), packet: online() }] });
  await until(() => f.view().clients.some(item => item.machine === idA), "the guest there");
  const id = await grant(f, f.view().clients.find(item => item.machine === idA)!.id);
  const seen = () => line.bodies.filter(body => body.op === "text_seen").length;
  const told = seen();
  confirmed(await f.submit({ kind: "revoke", agentId: id }));
  await until(() => seen() === told + 1, "the word");
  f.time.advance(1_000);
  await until(() => seen() === told + 2, "its repeat");
  line.socket.destroy();
});

test("texts around crossing machine links give one turn each", { timeout: 120_000 }, async t => {
  // Counts connections that found another one for the same machine.
  // It passes on whatever adopt was given: without all of it no crossing is settled.
  type Adopt = (machine: string, socket: { destroy(): void }, ...rest: unknown[]) => unknown;
  const links = Links.prototype as unknown as { adopt: Adopt };
  const { adopt } = links;
  let crossed = 0;
  const open = new Set<{ destroy(): void }>();
  links.adopt = function (this: { links: Map<string, unknown> }, machine, socket, ...rest) {
    if (this.links.has(machine)) crossed++;
    open.add(socket);
    return adopt.call(this, machine, socket, ...rest);
  } as Adopt;
  t.after(() => { links.adopt = adopt; });
  const { host, away, awayId, provider, id } = await ready(t);
  const texts: string[] = [];
  for (let round = 1; round <= 18; round++) {
    const body = `Round ${round}`;
    texts.push(body);
    const early = round % 3 === 0;
    if (early) await tell(host, id, body);
    for (const socket of open) socket.destroy();
    open.clear();
    await until(() => !host.machine(awayId)!.connected, "the lost link");
    // Both ends dial now.
    host.time.advance(1_000);
    away.time.advance(1_000);
    for (let turns = 0; turns < round; turns++) await turn();
    if (!early) await tell(host, id, body);
    for (let waits = 0; delivery(host, body).state !== "delivered"; waits++) {
      assert.ok(waits < 200, `${body} never arrived`);
      await new Promise(done => setTimeout(done, 20));
      host.time.advance(1_000);
      away.time.advance(1_000);
    }
  }
  assert.deepEqual(provider.turns(), texts);
  assert.equal(host.view().messages.filter(item => item.sender === id).length, 18);
  assert.ok(crossed > 0, "no links crossed");
});

// Loses each frame about a freeze that the test names, as a crossing link does.
function losing(f: Service, lost: (frozen: boolean) => boolean) {
  const { devices } = f.app;
  const { send } = devices;
  const sent: boolean[] = [];
  devices.send = (machine, body) => {
    const { op, frozen } = body as { op: string; frozen: boolean };
    if (op !== "text_frozen") return send.call(devices, machine, body);
    sent.push(frozen);
    return lost(frozen) ? true : send.call(devices, machine, body);
  };
  return sent;
}
const freeze = async (f: Service, enabled: boolean) => confirmed(await f.submit({ kind: "freeze", enabled }));
const frozenThere = /machine of this agent is frozen/;
const held = (f: Service, body: string) => until(() => frozenThere.test(delivery(f, body).reason ?? ""), `${body} to be held`);

test("a frozen machine gets no new text for its guests, and the operator there sees why", slow, async t => {
  const { host, away, provider, id } = await ready(t);
  await freeze(away, true);
  await tell(host, id, "While frozen there");
  await held(host, "While frozen there");
  host.settled("a freeze on another machine");
  assert.equal(delivery(host, "While frozen there").state, "queued");
  host.time.advance(5 * minute);
  await settle();
  assert.deepEqual(provider.turns(), []);
  // Another agent, on this computer, is not touched.
  const near = await rawGuest(host);
  near.say(online());
  await tell(host, await grant(host, near.fingerprint, "Near"), "For the near one");
  await until(() => near.asked().length, "the text for the near one");
  await freeze(away, false);
  await reaches(host, "While frozen there", "delivered");
  host.time.advance(5 * minute);
  await settle();
  assert.deepEqual(provider.turns(), ["While frozen there"]);
});

test("a text that meets the freeze on its way is held and gives one turn after it", slow, async t => {
  const { host, away, provider, id } = await ready(t);
  // The word about the freeze is lost, so the text leaves. Its answer is the word again.
  let lose = true;
  const told = losing(away, () => lose);
  await freeze(away, true);
  assert.deepEqual(told, [true]);
  lose = false;
  await tell(host, id, "On its way");
  await until(() => told.length === 2, "the answer");
  assert.equal(delivery(host, "On its way").state, "queued");
  await tell(host, id, "Behind it");
  await held(host, "Behind it");
  host.time.advance(minute);
  await settle();
  assert.deepEqual(told, [true, true]);
  assert.deepEqual(provider.turns(), []);
  await freeze(away, false);
  await reaches(host, "On its way", "delivered");
  await reaches(host, "Behind it", "delivered");
  assert.deepEqual(provider.turns(), ["On its way", "Behind it"]);
});

test("a lost word about a resume is told again", slow, async t => {
  const { host, away, provider, id } = await ready(t);
  await freeze(away, true);
  await tell(host, id, "Waits");
  await held(host, "Waits");
  let lose = true;
  const told = losing(away, () => lose);
  await freeze(away, false);
  await settle();
  assert.match(delivery(host, "Waits").reason!, frozenThere);
  lose = false;
  away.time.advance(1_000);
  await reaches(host, "Waits", "delivered");
  away.time.advance(10 * minute);
  assert.deepEqual(told, Array(7).fill(false));
  assert.deepEqual(provider.turns(), ["Waits"]);
});

test("a turn that runs when its machine is frozen still answers, and the next text waits", slow, async t => {
  const { host, away, provider, id } = await ready(t);
  await tell(host, id, "SLOW and running");
  await until(() => provider.turns().length, "the turn");
  await freeze(away, true);
  await tell(host, id, "The next one");
  await held(host, "The next one");
  provider.open();
  await reaches(host, "SLOW and running", "delivered");
  await settle();
  assert.deepEqual(provider.turns(), ["SLOW and running"]);
  await freeze(away, false);
  await reaches(host, "The next one", "delivered");
  assert.deepEqual(provider.turns(), ["SLOW and running", "The next one"]);
});

test("a machine that restarts frozen says so again, and a lost link shows its own reason", slow, async t => {
  const { host, away, awayId, provider, id } = await ready(t);
  await freeze(away, true);
  await tell(host, id, "Over a restart");
  await held(host, "Over a restart");
  await away.stop();
  await until(() => !host.machine(awayId)!.connected, "the lost link");
  await until(() => /not connected/.test(delivery(host, "Over a restart").reason!), "the other reason");
  await away.restart();
  for (let waits = 0; !frozenThere.test(delivery(host, "Over a restart").reason!); waits++) {
    assert.ok(waits < 200, "the freeze was never told");
    await new Promise(done => setTimeout(done, 25));
    host.time.advance(1_000);
    away.time.advance(1_000);
  }
  await until(() => host.agent("Neon").state !== "offline", "the guest");
  await settle();
  assert.deepEqual(provider.turns(), []);
  await freeze(away, false);
  await reaches(host, "Over a restart", "delivered");
  assert.deepEqual(provider.turns(), ["Over a restart"]);
});

test("a machine that does not know the word about a freeze still starts no turn", slow, async t => {
  const f = await assembled(t, { pairing: true });
  const old = await scriptedMachine(f, { machine: idA });
  await old.trust();
  const line = (await old.open())!;
  const raw = await rawGuest(f);
  const owner = randomUUID();
  raw.raw({ op: "text", packet: online(owner), machine: idA });
  await until(() => listed(line)?.length, "the list");
  line.tell({ op: "text_seen", guests: [raw.fingerprint] });
  await freeze(f, true);
  // It ignores the word and repeats its request, as an older service would.
  const ask = { op: "text", guest: raw.fingerprint, packet: { kind: "ask", owner, id: 1, text: "Whatever" } };
  const words = () => line.bodies.filter(body => body.op === "text_frozen").map(body => body.frozen);
  for (let times = 1; times <= 3; times++) {
    const before = words().length;
    line.tell(ask);
    await until(() => words().length > before, "the answer");
  }
  assert.equal(words().at(-1), true);
  // Malformed ones change nothing here.
  for (const frozen of ["true", null, 1]) line.tell({ op: "text_frozen", frozen });
  line.tell({ op: "text_frozen", frozen: true, guest: raw.fingerprint });
  // What a guest has already answered passes, and so does its end.
  raw.say({ kind: "answer", owner, id: 1, text: "From before" });
  await until(() => answers(line).length, "the answer from before");
  assert.deepEqual(raw.asked(), []);
  await freeze(f, false);
  await until(() => words().at(-1) === false, "the resume");
  line.tell(ask);
  await until(() => raw.asked().length === 1, "the request");
  line.socket.destroy();
});

test("a machine is told about the freeze before it hears of the guests, also after a lost link", slow, async t => {
  const f = await assembled(t, { pairing: true });
  const other = await scriptedMachine(f, { machine: idA });
  await other.trust();
  const first = (await other.open())!;
  const raw = await rawGuest(f);
  raw.raw({ op: "text", packet: online(), machine: idA });
  await until(() => listed(first)?.length, "the list");
  assert.deepEqual(first.bodies[0], { op: "text_frozen", frozen: false });
  for (const enabled of [true, false]) {
    first.socket.destroy();
    await until(() => !f.machine(idA)!.connected, "the lost link");
    await freeze(f, enabled);
    const next = (await other.open())!;
    await until(() => listed(next)?.length, "the next list");
    assert.deepEqual(next.bodies[0], { op: "text_frozen", frozen: enabled });
    next.socket.destroy();
    await until(() => !f.machine(idA)!.connected, "the end of the next link");
  }
});
