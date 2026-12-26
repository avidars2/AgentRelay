// #48, step 5. The pages of remote browsers at the service: who gets in, what an arrival that
// is refused gives back, beats, turns, changes of the list and the stop. The relay is in
// memory, the door is the one of the host.
import assert from "node:assert/strict";
import { test } from "node:test";
import { beatMs, beatText, sizes } from "../dashboard/src/live/contracts/channel.js";
import { limits } from "../dashboard/src/live/contracts/wire.js";
import type { DoorOptions, RelayDoor } from "../src/dashboard/host/access.js";
import type { Channel, Connection } from "../src/dashboard/host/channels.js";
import { defaults } from "../src/dashboard/host/index.js";
import { newEphemeral } from "../src/dashboard/remote/seal.js";
import { remoteBounds, type Line, type Page, type RemoteOptions } from "../src/dashboard/remote/index.js";
import { turnBounds } from "../src/dashboard/remote/link.js";
import { relayLimits } from "../relay/src/wire.js";
import { createDoors, createRig, owner, person, publicOf, room, turn, type Browser, type Rig } from "./ar11-link-kit.js";
import { made, sha256 } from "./ar11-relay-kit.js";
import { plainDoor } from "./ar11-remote-plain.js";

const second = 1_000, minute = 60 * second, hour = 60 * minute;
const freeze = { operationId: "relay:1", expectedVersion: 1, kind: "freeze", enabled: true, policyVersion: 1 };
const intent = (id: number, body: object = freeze) => ({ type: "intent", id, body: JSON.stringify(body) });
// Any action but a freeze. The double takes them all.
const ordinary = { ...freeze, kind: "cancel" };
const repliesOf = (page: { read(): string[]; texts: string[] }) => {
  page.read();
  return page.texts.map(text => JSON.parse(text)).filter(frame => frame.type === "reply").map(frame => [frame.id, frame.status]);
};
const kindsOf = (texts: string[]) => texts.map(text => { const frame = JSON.parse(text); return frame.type === "bye" ? `bye ${frame.reason}` : frame.type as string; });
// The relay is heard while time passes, and each page answers what came.
function pass(rig: Rig, ms: number, pages: { report(): void; over: boolean }[] = [], step = 5 * second) {
  for (let left = ms; left > 0; left -= step) {
    rig.time.pass(Math.min(step, left));
    if (!rig.link.at.isCut) rig.link.give({ kind: "beat" });
    for (const page of pages) if (!page.over) page.report();
  }
}

// A page whose first view has begun, so that it may report as often as it likes.
function viewing(rig: Rig, who?: Browser) {
  const page = rig.enter(who);
  rig.owners.at(-1)!.line.firstView(() => {});
  page.report();
  return Object.assign(page, { line: rig.owners.at(-1)!.line });
}
const large = "x".repeat(sizes.messageBytes);

// What a service with a door does with a browser: one session for each, and a page at the door.
// It is a stand-in for the sign-in of #49 and proves nothing about who somebody is.
function withDoor(given: { people?: Browser[]; mayAct?: DoorOptions["mayAct"]; bounds?: Partial<typeof defaults>; before?(line: Line): void; options?: Partial<RemoteOptions> } = {}) {
  let door!: RelayDoor;
  const joined: { connection: Connection; line: Line; browser: string; closes: number }[] = [];
  const rig = createRig({
    ...given.people && { people: given.people }, connect: false,
    options: {
      takesDoor(take) { door = take({ mayAct: given.mayAct ?? (() => true), ...plainDoor, history: true }); },
      arrived(line, { browser }) {
        given.before?.(line);
        const session = sessions.get(browser) ?? door.begin({ id: browser, expires: rig.time.clocks.wall() + hour });
        if (!session) return null;
        sessions.set(browser, session);
        const channel: Channel = { get waiting() { return line.waiting; }, send: text => line.send(text), close: () => line.finish(), cut: () => line.cut() };
        const connection = door.open(channel, session);
        if (!connection) return null;
        const it = { connection, line, browser, closes: 0 };
        joined.push(it);
        line.firstView(connection.start);
        return { early: () => true, onText: text => connection.receive(text), closed() { it.closes++; connection.closed(); } };
      },
      ...given.options
    }
  });
  const sessions = new Map<string, NonNullable<ReturnType<RelayDoor["begin"]>>>();
  const host = createDoors(rig.time, given.bounds);
  rig.remote.takeDoor(host.access.relay);
  rig.remote.start();
  rig.accept();
  return Object.assign(rig, { host, joined, sessions, get door() { return door; } });
}

test("a browser with its key and its knock gets a place, then the welcome, then its view, and acts", async () => {
  const rig = withDoor();
  rig.link.news();
  const page = rig.enter();
  assert.deepEqual(rig.link.news(), ["data 1", "admit 1", "data 1", "data 1"]);
  assert.ok(page.welcome);
  assert.deepEqual(kindsOf(page.texts), ["snapshot"]);
  page.say(intent(1));
  await turn();
  assert.deepEqual(kindsOf(page.read()), ["delta", "reply"]);
  assert.equal(rig.host.actions.calls.length, 1);
  page.say({ type: "history", id: 2, query: "" });
  assert.deepEqual(kindsOf(page.read()), ["reply"]);
  page.gone();
  assert.equal(rig.joined[0]!.closes, 1);
  assert.equal(rig.host.access.drained() instanceof Promise, true);
});

test("the owner gets the browser of the knock, the proven key and the hash of the handshake", () => {
  const rig = createRig();
  const page = rig.enter(rig.people[1]);
  const { arrival } = rig.owners[0]!;
  assert.deepEqual({ browser: arrival.browser, key: Buffer.from(arrival.key), handshake: Buffer.from(arrival.handshake) },
    { browser: "laptop", key: publicOf(rig.people[1]!.key), handshake: page.hash });
});

test("H4: a right key with the knock of another browser gets no place and is not asked about", () => {
  const rig = createRig();
  const [phone, laptop] = rig.people;
  rig.link.news();
  const page = rig.enter(phone, laptop!.key);
  assert.deepEqual(rig.link.news(), ["data 1", "close 1"]);
  assert.deepEqual([page.over, rig.owners.length], [true, 0]);
  // Nor does a key that nobody has.
  assert.equal(rig.enter(phone, person("stranger").key).over, true);
  assert.equal(rig.owners.length, 0);
  assert.equal(rig.enter(phone).admitted, true);
  pass(rig, minute);
  assert.deepEqual(rig.log.filter(item => item.event === "refused"), [{ event: "refused", counts: { key: 2 } }]);
});

test("without arrived() nobody comes in, and an enrolment never does, whatever is given", () => {
  const closed = createRig({ options: { arrived: undefined } });
  closed.link.news();
  assert.equal(closed.enter().over, true);
  assert.deepEqual(closed.link.news(), ["data 1", "close 1"]);

  let asked = 0;
  const enrol = person("enrol");
  const rig = createRig({ knocks: [person("phone").entry, { purpose: "enrol", digest: enrol.digest }],
    options: { enrolling: () => { asked++; return { early: () => true, onText() {}, closed() {} }; } } });
  assert.deepEqual(rig.link.sent[0], { kind: "knocks", entries: [
    { digest: Uint8Array.from(person("phone").digest), purpose: "browser" }, { digest: Uint8Array.from(enrol.digest), purpose: "enrol" }] });
  rig.link.news();
  const page = rig.open(enrol);
  assert.deepEqual([page.over, rig.link.news(), asked, rig.owners.length], [true, ["close 1"], 0, 0]);
});

test("everything but a page refuses, and gives back the session and the place that were taken", async () => {
  const answers: [string, () => unknown][] = [
    ["null", () => null], ["nothing", () => undefined], ["true", () => true], ["the word accept", () => "accept"], ["half a page", () => ({ early() {}, onText() {} })],
    ["a promise of a page", async () => ({ early() {}, onText() {}, closed() {} })], ["a promise that fails", async () => { throw Error("later"); }], ["a throw", () => { throw Error("SECRET"); }]
  ];
  for (const [what, answer] of answers) {
    let door!: RelayDoor;
    const took: { line: Line; starts: number; connection: Connection | null; session: unknown }[] = [];
    const rig = createRig({ connect: false, options: {
      takesDoor(take) { door = take({ mayAct: () => true, ...plainDoor }); },
      arrived(line) {
        const session = door.begin({ id: "phone", expires: rig.time.clocks.wall() + hour })!;
        const it = { line, starts: 0, connection: door.open({ waiting: 0, send: text => line.send(text), close: () => line.finish(), cut: () => line.cut() }, session), session };
        took.push(it);
        line.firstView(() => { it.starts++; it.connection!.start(); });
        line.send("held");
        return answer() as Page;
      }
    } });
    const { access } = createDoors(rig.time, { relaySessionClients: 1 });
    rig.remote.takeDoor(access.relay);
    rig.remote.start();
    rig.accept();
    const idle = rig.time.pending;
    rig.link.news();
    // Each try needs the one session id and the one place again.
    for (let n = 1; n <= 2; n++) {
      const page = rig.enter();
      await turn();
      assert.deepEqual(rig.link.news(), [`data ${n}`, `close ${n}`], what);
      assert.equal(page.admitted, false, what);
      const it = took.at(-1)!;
      assert.ok(it.session && it.connection, what);
      // The line is dead. None of these does anything.
      it.line.send("late");
      it.line.firstView(() => { it.starts++; });
      it.line.goodbye("busy");
      it.line.finish();
      it.line.cut();
      assert.deepEqual([it.line.waiting, it.starts, rig.link.news()], [0, 0, []], what);
    }
    // The door is asked at once and not after the time to close.
    const session = door.begin({ id: "phone", expires: rig.time.clocks.wall() + hour })!;
    assert.equal(door.full(session), false, what);
    door.end(session);
    await access.drained();
    // The one timer that is left counts the refusals.
    assert.equal(rig.time.pending, idle + 1, what);
  }
});

test("a session that was there before stays when a second page is refused", () => {
  let refuse = false;
  const rig = withDoor({ before: () => { if (refuse) throw Error("no"); } });
  const page = rig.enter();
  refuse = true;
  assert.equal(rig.enter().over, true);
  refuse = false;
  assert.equal(rig.door.history(rig.sessions.get("phone")!, "").status, 200);
  assert.equal(page.over, false);
});

test("a session that was begun for a line that ended is given back, also when a page came back or the door throws", () => {
  for (const how of ["cut inside", "the link is lost at admit", "refused, and the door throws"] as const) {
    let door!: RelayDoor;
    const closes: string[] = [], ended: string[] = [];
    let first = true;
    const rig = createRig({ connect: false, options: {
      takesDoor(take) { door = take({ mayAct: () => true, ...plainDoor }); },
      arrived(line, { browser }) {
        const channel = { waiting: 0, send: (text: string) => line.send(text), close: () => line.finish(), cut: () => line.cut() };
        const sessions = (how === "refused, and the door throws" ? [`${browser}-1`, `${browser}-2`] : [browser])
          .map(id => door.begin({ id, expires: rig.time.clocks.wall() + hour }));
        assert.ok(sessions.every(Boolean), how);
        for (const session of sessions) door.open(channel, session!);
        const page = { early: () => true, onText() {}, closed() { closes.push(how); } };
        if (!first) return page;
        first = false;
        if (how === "cut inside") line.cut();
        return how === "refused, and the door throws" ? null : page;
      }
    } });
    const { relay } = createDoors(rig.time).access;
    let fails = true;
    rig.remote.takeDoor(options => {
      const real = relay(options);
      return { ...real,
        open(channel, session) {
          const connection = real.open(channel, session);
          return connection && { ...connection, closed() { connection.closed(); if (how.startsWith("refused") && fails) throw Error("SECRET"); } };
        },
        end(session) { real.end(session); ended.push(session.id); if (how.startsWith("refused") && fails) throw Error("SECRET"); } };
    });
    rig.remote.start();
    rig.accept();
    if (how === "the link is lost at admit") {
      const { carrier } = rig.link, { send } = carrier;
      carrier.send = (bytes, left) => { if (bytes[0] === 5) throw Error("gone"); send(bytes, left); };
    }
    const page = rig.enter();
    assert.equal(page.admitted, false, how);
    assert.deepEqual([closes.length, ended], [how.startsWith("refused") ? 0 : 1, how.startsWith("refused") ? ["phone-1", "phone-2"] : ["phone"]], how);
    fails = false;
    if (rig.link.at.isCut) {
      rig.time.pass(second);
      rig.accept();
    }
    // The next visit gets the same session names again, which arrived() looks at.
    assert.equal(rig.enter().admitted, true, how);
  }
});

test("a line that ends inside arrived() closes its page once, and one that says goodbye there gets no place", () => {
  const cut = createRig({ options: { arrived(line, arrival) { const it = owner(line, arrival); cut.owners.push(it); line.cut(); assert.equal(it.closes, 0); return it.page; } } });
  cut.link.news();
  assert.equal(cut.enter().over, true);
  assert.deepEqual([cut.owners[0]!.closes, cut.link.news()], [1, ["data 1", "close 1"]]);

  const rig = createRig({ options: { arrived(line, arrival) { const it = owner(line, arrival); rig.owners.push(it); line.send("first"); line.goodbye("locked"); line.send("after"); return it.page; } } });
  rig.link.news();
  const page = rig.enter();
  assert.ok(page.welcome);
  assert.deepEqual([page.read(), page.texts, page.admitted, rig.owners[0]!.closes], [[], ["first", '{"type":"bye","reason":"locked"}'], false, 1]);
  assert.deepEqual(rig.link.news(), ["data 1", "data 1", "data 1", "data 1", "close 1"]);
});

test("a fifth page takes the place of the one that was silent for more than 30 seconds, which is closed first", () => {
  const order: string[] = [];
  const rig = createRig({ options: { arrived(line, arrival) {
    const it = owner(line, arrival), name = rig.owners.push(it);
    order.push(`arrived ${name}`);
    return { ...it.page, closed() { it.closes++; order.push(`closed ${name}`); } };
  } } });
  const pages = [1, 2, 3, 4].map(() => rig.enter());
  // The second has said nothing for the longest time.
  rig.time.pass(second);
  for (const page of [pages[0]!, pages[2]!, pages[3]!]) page.report();
  rig.time.pass(29 * second);
  const early = rig.enter();
  assert.deepEqual([early.welcome, early.texts, early.admitted, early.over], [true, ['{"type":"bye","reason":"tabs"}'], false, true]);
  assert.deepEqual(pages.map(page => page.over), [false, false, false, false]);
  assert.equal(rig.owners.length, 4, "its owner is not asked");
  rig.time.pass(1);
  order.length = 0;
  const fifth = rig.enter();
  assert.deepEqual([fifth.admitted, pages.map(page => page.over), order], [true, [false, true, false, false], ["closed 2", "arrived 5"]]);
  // Another browser has its own four.
  assert.equal(rig.enter(rig.people[1]).admitted, true);
  // One that had never said a word counts from its message 3.
  rig.time.pass(29 * second);
  assert.equal(rig.enter().texts.length, 0);
});

test("a frame that does not open is no sign of life", () => {
  const rig = createRig();
  const pages = [1, 2, 3, 4].map(() => rig.enter());
  rig.time.pass(30 * second);
  for (const page of pages.slice(1)) page.report();
  // An empty message for the first would end it, so its silence is all that can be seen.
  rig.time.pass(1);
  assert.equal(rig.enter().admitted, true);
  assert.equal(pages[0]!.over, true);
});

test("before the door has started the service beats every 20 seconds, and two without an answer end the page", () => {
  const rig = createRig();
  const page = rig.enter();
  rig.time.pass(beatMs - 1);
  assert.deepEqual(page.read(), []);
  rig.time.pass(1);
  assert.deepEqual(page.read(), [beatText]);
  rig.link.give({ kind: "beat" });
  rig.time.pass(beatMs);
  assert.deepEqual(page.read(), [beatText]);
  rig.time.pass(beatMs - 1);
  assert.equal(page.over, false);
  rig.time.pass(1);
  assert.deepEqual([page.over, page.read(), rig.owners[0]!.closes], [true, [], 1]);
  // A page that waits locked for nine minutes and answers stays.
  const other = rig.enter();
  for (let i = 0; i < 27; i++) {
    pass(rig, beatMs, [], beatMs);
    assert.deepEqual(other.read(), [beatText]);
    other.report();
  }
  assert.equal(other.over, false);
  // One late answer counts for both.
  pass(rig, 2 * beatMs, [], beatMs);
  other.report();
  pass(rig, 2 * beatMs, [], beatMs);
  assert.equal(other.over, false);
});

test("the door sends the beats from the first view on, and there are never two owners", () => {
  let door!: RelayDoor;
  let start = () => {};
  const rig = createRig({ connect: false, options: {
    takesDoor(take) { door = take({ mayAct: () => true, ...plainDoor, heartbeatMs: 5 }); },
    arrived(line) {
      const connection = door.open({ get waiting() { return line.waiting; }, send: text => line.send(text), close: () => line.finish(), cut: () => line.cut() },
        door.begin({ id: "phone", expires: rig.time.clocks.wall() + hour })!)!;
      start = () => line.firstView(connection.start);
      return { early: () => true, onText: text => connection.receive(text), closed: () => connection.closed() };
    }
  } });
  rig.remote.takeDoor(createDoors(rig.time).access.relay);
  rig.remote.start();
  rig.accept();
  const page = rig.enter();
  const times: number[] = [];
  const watch = (ms: number) => {
    for (let i = 0; i < ms; i += second) {
      rig.time.pass(second);
      for (const text of page.read()) if (text === beatText) { times.push(rig.time.clocks.steady()); page.report(); }
      rig.link.give({ kind: "beat" });
    }
  };
  watch(70 * second);
  start();
  assert.deepEqual(kindsOf(page.read()), ["snapshot"]);
  watch(70 * second);
  const gaps = times.slice(1).map((at, i) => at - times[i]!);
  assert.deepEqual(gaps, [beatMs, beatMs, 30 * second, beatMs, beatMs]);
  // A second call does nothing.
  start();
  assert.deepEqual(page.read(), []);
});

test("a view is begun once, however often it is asked for, and never after a goodbye that still waits", () => {
  const rig = createRig();
  const begun: string[] = [];
  rig.enter();
  for (const what of ["first", "second"]) rig.owners[0]!.line.firstView(() => { begun.push(what); });
  assert.deepEqual(begun, ["first"]);
  // This one has a full window, and nothing has left the socket.
  const page = rig.enter(rig.people[1]);
  const { line } = rig.owners[1]!;
  line.send(large);
  rig.link.at.held = true;
  rig.enter();
  rig.owners[2]!.line.send(large);
  line.firstView(() => { begun.push("late"); });
  line.goodbye("revoked");
  rig.link.drain();
  rig.time.pass(turnBounds.patienceMs);
  rig.link.drain();
  assert.deepEqual([begun, page.over], [["first"], false]);
});

test("a first view that was cut under way holds up no other one", () => {
  const people = ["asks", "one", "two"].map(person);
  const rig = createRig({ people });
  const asks = viewing(rig, people[0]);
  const one = rig.enter(people[1]);
  const two = rig.enter(people[2]);
  for (const page of [one, two]) page.report();
  const view = "v".repeat(5 * sizes.partBytes);
  rig.owners[1]!.line.firstView(() => { rig.owners[1]!.line.send(view); });
  rig.link.at.held = true;
  asks.line.send(large);
  let begun = false;
  rig.owners[2]!.line.firstView(() => { begun = true; });
  one.gone();
  for (let i = 0; i < 10; i++) {
    assert.equal(begun, false);
    rig.time.pass(500);
    if (asks.line.waiting < 500_000) asks.line.send(large);
    asks.report();
    rig.link.drain(2);
  }
  assert.equal(begun, true);
});

test("a first view that begins right after a beat leaves no second beat behind", () => {
  const rig = createRig();
  const pages = [rig.enter(), rig.enter(rig.people[1])];
  for (const page of pages) page.read();
  // The second page is ready all the time, so the first view of the first waits.
  rig.link.at.held = true;
  rig.owners[1]!.line.send("x".repeat(3 * sizes.partBytes));
  rig.time.pass(beatMs - second);
  let starts = 0;
  rig.owners[0]!.line.firstView(() => { starts++; rig.owners[0]!.line.send("view"); });
  assert.equal(starts, 0);
  rig.link.at.held = false;
  rig.time.pass(second);
  rig.link.drain();
  rig.time.pass(beatMs * 2);
  const texts = pages[0]!.read();
  assert.equal(starts, 1);
  assert.ok(texts.filter(text => text === beatText).length <= 1, String(texts));
});

test("before its first view a page may send the texts of the document, and its owner may allow fewer", () => {
  const rig = createRig();
  const page = rig.enter();
  const it = rig.owners[0]!;
  // Locked: its owner alone decides.
  page.say({ type: "unlock" });
  assert.deepEqual(it.heard, ['{"type":"unlock"}']);
  it.allows = () => false;
  page.say({ type: "unlock" });
  assert.equal(page.over, true);

  for (const [type, passes] of [["intent", true], ["revoke_all", true], ["sign_out", true], ["prove_begin", true], ["prove", true], ["resync", false], ["history", false], ["unlock", false], [7, false]] as const) {
    const waits = waitingPage();
    waits.page.say({ type });
    assert.deepEqual([waits.page.over, waits.it.heard.length], [!passes, passes ? 1 : 0], String(type));
    // The owner can still say no, and nothing but true is a yes.
    const refuses = waitingPage();
    refuses.it.page.early = (() => 1) as unknown as Page["early"];
    refuses.page.say({ type });
    assert.equal(refuses.page.over, true, String(type));
  }
  for (const text of ["nonsense", "null", "[]", '"intent"']) {
    const waits = waitingPage();
    waits.page.say(text);
    assert.equal(waits.page.over, true, text);
  }
  // Beats are the channel's until then, eight at once.
  const waits = waitingPage();
  for (let i = 0; i < 8; i++) waits.page.report();
  assert.deepEqual([waits.page.over, waits.it.heard], [false, []]);
  waits.page.report();
  assert.equal(waits.page.over, true);
});
// A page whose first view has not begun, because the socket is full with what another gets.
function waitingPage() {
  const rig = createRig();
  const other = viewing(rig, rig.people[1]);
  const page = rig.enter();
  page.read();
  rig.link.at.held = true;
  other.line.send(large);
  const it = rig.owners[1]!;
  let begun = 0;
  it.line.firstView(() => { begun++; });
  return { rig, page, it, other, get begun() { return begun; } };
}

test("an action before the first view is carried out and answered, and no view leaves with it", async () => {
  const rig = withDoor();
  const other = rig.enter(rig.people[1]);
  other.report();
  rig.link.at.held = true;
  rig.joined[0]!.line.send(large);
  const early = rig.enter();
  early.say(intent(1));
  await turn();
  assert.deepEqual([early.over, rig.host.actions.calls.length], [true, 0], "before the welcome nothing may come");
  const page = rig.enter();
  // The other one stays ready, so the view of this one waits.
  for (let i = 0; i < 4 && !page.welcome; i++) { other.report(); rig.link.drain(1); }
  assert.deepEqual([page.welcome, page.texts], [true, []]);
  page.say(intent(2));
  await turn();
  assert.equal(rig.host.actions.calls.length, 1);
  assert.deepEqual(page.read(), []);
  for (let i = 0; i < 60; i++) { rig.link.drain(); other.report(); }
  page.read();
  assert.deepEqual(kindsOf(page.texts), ["reply", "snapshot"]);
});

test("ready pages take turns by the frame, and one that reports nothing holds up nobody", () => {
  const rig = createRig();
  const [phone, desk] = [viewing(rig), viewing(rig, rig.people[1])];
  rig.link.at.held = true;
  const from = rig.link.sent.length;
  for (const page of [phone, desk]) page.line.send(large);
  // The desk reports what it has, the phone nothing.
  for (let i = 0; i < 40 && !desk.texts.length; i++) { rig.link.drain(1); desk.report(); }
  assert.equal(desk.texts[0]?.length, sizes.messageBytes);
  const order = rig.link.sent.slice(from).map(item => "n" in item ? item.n : 0);
  assert.equal(order.filter(n => n === phone.n).length, 4, "one window");
  assert.equal(order.filter(n => n === desk.n).length, 17);
  // The first three were in the socket before the desk had anything.
  assert.deepEqual(order.slice(3, 8), [phone.n, desk.n, desk.n, desk.n, desk.n]);
  // With room for both they alternate.
  phone.report();
  for (let i = 0; i < 40; i++) { rig.link.drain(1); phone.report(); }
  const next = rig.link.sent.length;
  for (const page of [phone, desk]) page.line.send(large);
  for (let i = 0; i < 60; i++) { rig.link.drain(1); phone.report(); desk.report(); }
  assert.match(rig.link.sent.slice(next).map(item => "n" in item ? item.n : 0).join(""), /^1{3,4}(21){12}/);
});

test("a first view begins when nothing is ready, or after 5 seconds, and a second one not before the first has left or 20 seconds have passed", () => {
  const people = ["asks", "one", "two", "three"].map(person);
  const rig = createRig({ people });
  const asks = viewing(rig, people[0]);
  const pages = people.slice(1).map(who => rig.enter(who));
  for (const page of pages) page.report();
  const begun: [name: string, after: number][] = [];
  let from = rig.time.clocks.steady();
  const view = (i: number) => rig.owners[i]!.line.firstView(() => {
    begun.push([people[i]!.name, rig.time.clocks.steady() - from]);
    rig.owners[i]!.line.send("v".repeat(5 * sizes.partBytes));
  });
  // The first page always has something to send, as four tabs that ask for a view all the time.
  const run = (ms: number, reporting: { report(): void }[] = [asks]) => {
    for (let i = 0; i < ms; i += 500) {
      rig.time.pass(500);
      if (asks.line.waiting < 500_000) asks.line.send(large);
      for (const page of reporting) page.report();
      rig.link.drain(2);
      rig.link.give({ kind: "beat" });
    }
  };
  // On a quiet line it begins at once. This one reports nothing, so it is under way.
  view(1);
  assert.deepEqual(begun, [["one", 0]]);
  rig.link.at.held = true;
  asks.line.send(large);
  view(2);
  view(3);
  run(19_500);
  assert.equal(begun.length, 1, "one is under way");
  run(500);
  assert.deepEqual(begun.slice(1), [["two", 20_000]]);
  // Both that are under way leave. The third has waited for more than 5 seconds by then.
  run(1_000);
  assert.equal(begun.length, 2);
  run(4_000, [asks, pages[0]!, pages[1]!]);
  assert.equal(begun[2]?.[0], "three");

  // With nothing under way it is the 5 seconds alone.
  run(4_000, [asks, pages[2]!]);
  const late = rig.enter(people[1]);
  from = rig.time.clocks.steady();
  let after = -1;
  rig.owners.at(-1)!.line.firstView(() => { after = rig.time.clocks.steady() - from; });
  run(4_500);
  assert.deepEqual([after, late.over], [-1, false]);
  run(500);
  assert.equal(after, 5_000);
});

test("a page that waited 5 minutes for its first view is told busy, and one that ends before is not begun", () => {
  const people = ["asks", "a", "b", "c", "d", "e"].map(person);
  const rig = createRig({ people });
  const asks = viewing(rig, people[0]);
  rig.link.at.held = true;
  asks.line.send(large);
  const from = rig.time.clocks.steady();
  const begun: number[] = [];
  // Each view that has begun is never wholly reported, so the next one waits 20 seconds.
  const pages = Array.from({ length: 18 }, (_, i) => {
    const page = rig.enter(people[1 + i % 5]);
    const { line } = rig.owners.at(-1)!;
    line.firstView(() => { begun.push(i); line.send("v".repeat(5 * sizes.partBytes)); });
    // Its owner thinks better of it.
    if (i === 2) line.finish();
    // Its browser is gone.
    if (i === 5) page.gone();
    return page;
  });
  const until = (ms: number) => {
    while (rig.time.clocks.steady() - from < ms) {
      rig.time.pass(Math.min(500, ms - (rig.time.clocks.steady() - from)));
      if (asks.line.waiting < 500_000) asks.line.send(large);
      asks.report();
      rig.link.drain(2);
      rig.link.give({ kind: "beat" });
      for (const [i, page] of pages.entries()) if (i !== 5 && !page.over && page.read().includes(beatText) && !begun.includes(i)) page.report();
    }
  };
  until(turnBounds.busyMs - 1);
  const waited = Array.from({ length: 18 }, (_, i) => i).filter(i => i !== 2 && i !== 5 && i < 17);
  assert.deepEqual(begun, waited);
  assert.ok(!pages[17]!.texts.some(text => text.includes("bye")));
  rig.time.pass(1);
  until(turnBounds.busyMs + 2_000);
  pages[17]!.read();
  assert.deepEqual([pages[17]!.texts.at(-1), pages[17]!.over, begun.length], ['{"type":"bye","reason":"busy"}', true, waited.length]);
});

test("a goodbye or an end behind a full window has 10 seconds, then the line is cut", () => {
  for (const act of [(line: Line) => line.goodbye("signed_out"), (line: Line) => line.finish()]) {
    const rig = createRig();
    const page = rig.enter();
    const { line } = rig.owners[0]!;
    line.send("x".repeat(sizes.messageBytes));
    act(line);
    act(line);
    // Nothing more is taken from either side.
    line.send("late");
    page.say({ type: "prove" });
    assert.deepEqual(rig.owners[0]!.heard, []);
    rig.time.pass(remoteBounds.goodbyeMs - 1);
    assert.equal(page.over, false);
    rig.time.pass(1);
    assert.deepEqual([page.over, rig.owners[0]!.closes], [true, 1]);
    // One that reports hears it all.
    const honest = rig.enter();
    rig.owners[1]!.line.send("x".repeat(sizes.messageBytes));
    act(rig.owners[1]!.line);
    for (let i = 0; i < 10 && !honest.over; i++) honest.report();
    honest.read();
    assert.equal(honest.texts[0]!.length, sizes.messageBytes);
    assert.equal(honest.over, true);
  }
});

test("two megabytes for one page are the most, with what lies in the socket, and then it is slow", () => {
  const rig = createRig();
  const page = viewing(rig);
  const { line } = page;
  rig.link.at.held = true;
  line.send(large);
  const held = rig.link.waiting;
  assert.ok(held > 3 * sizes.partBytes);
  assert.equal(line.waiting, held + sizes.messageBytes - 3 * sizes.partBytes + relayLimits.messageCost);
  line.send("y".repeat(remoteBounds.queueBytes - line.waiting - relayLimits.messageCost));
  assert.equal(line.waiting, remoteBounds.queueBytes);
  line.send("z");
  // The goodbye itself is all that was added.
  assert.equal(line.waiting, remoteBounds.queueBytes + '{"type":"bye","reason":"slow"}'.length + relayLimits.messageCost);
  rig.link.at.held = false;
  for (let i = 0; i < 40 && !page.over; i++) { rig.link.drain(); page.report(); }
  page.read();
  assert.deepEqual([page.texts.map(text => text[0]), page.texts.at(-1), page.over], [["x", "y", "{"], '{"type":"bye","reason":"slow"}', true]);
});

test("many small messages count more than they are long", () => {
  const rig = createRig();
  const page = rig.enter();
  page.read();
  const { line } = rig.owners[0]!;
  let sent = 0;
  for (; !page.over && sent < 40_000; sent++) {
    line.send("1");
    if (line.waiting > remoteBounds.queueBytes) break;
  }
  assert.ok(sent > 10_000 && sent < 20_000, String(sent));
});

test("above the limit for all pages the one that holds most is cut, and the others stay", () => {
  const people = ["a", "b", "c"].map(person);
  const totalBytes = 3_000_000;
  const rig = createRig({ people, seams: { totalBytes } });
  const pages = people.map(who => viewing(rig, who));
  rig.link.at.held = true;
  const waiting = () => pages.reduce((sum, page) => sum + page.line.waiting, 0);
  pages[0]!.line.send("x".repeat(900_000));
  pages[1]!.line.send("x".repeat(1_000_000));
  pages[2]!.line.send("x".repeat(500_000));
  pages[2]!.line.send("x".repeat(totalBytes - waiting() - relayLimits.messageCost));
  assert.deepEqual([waiting(), pages.map(page => page.over)], [totalBytes, [false, false, false]]);
  pages[0]!.line.send("x");
  assert.deepEqual(pages.map(page => page.over), [false, false, true]);
  assert.equal(remoteBounds.totalBytes, 64 * 1024 * 1024);
});

test("a page's owner that throws ends that page alone", () => {
  for (const what of ["early", "onText", "closed", "start"] as const) {
    const rig = createRig();
    const [page, other] = [rig.enter(), rig.enter(rig.people[1])];
    const it = rig.owners[0]!;
    const fail = () => { throw Error("SECRET"); };
    if (what !== "start") it.page[what] = fail;
    if (what === "start") it.line.firstView(fail);
    else if (what === "closed") it.line.cut();
    else page.say({ type: "prove" });
    assert.deepEqual([page.over, other.over, rig.link.at.isCut], [true, false, false], what);
    rig.owners[1]!.line.send("still here");
    assert.deepEqual(other.read(), ["still here"], what);
  }
});

test("browsers that are taken out hear removed and are closed before the new list leaves", () => {
  const people = ["phone", "laptop", "desk"].map(person);
  const rig = createRig({ people });
  let [phone, laptop, desk] = people.map(who => rig.enter(who));
  const waits = rig.open(people[0]);
  rig.link.news();
  rig.remote.knocks([people[1]!.entry]);
  assert.deepEqual(rig.link.news(), ["data 1", "close 1", "data 3", "close 3", "close 4", "knocks"]);
  for (const page of [phone!, desk!]) { page.read(); assert.deepEqual(page.texts, ['{"type":"bye","reason":"removed"}']); }
  assert.deepEqual([laptop!.over, waits.over], [false, true]);
  assert.deepEqual(rig.link.sent.at(-1), { kind: "knocks", entries: [{ digest: Uint8Array.from(people[1]!.digest), purpose: "browser" }] });
  // One whose open crossed the list is refused, and that is no fault.
  assert.equal(rig.open(people[0]).over, true);
  assert.equal(rig.link.at.isCut, false);
  // Back again, with another key for the same knock.
  rig.remote.knocks([people[1]!.entry, { ...people[0]!.entry, key: publicOf(people[2]!.key) }]);
  assert.equal(rig.enter(people[0]).over, true);
  assert.equal(rig.enter(people[0], people[2]!.key).admitted, true);
  assert.equal(laptop!.over, false);
  // A new key for the same browser and knock. The page with the old one goes, and that key opens nothing.
  const renewed = { ...people[1]!.entry, key: publicOf(people[0]!.key) };
  rig.remote.knocks([renewed]);
  laptop!.read();
  assert.deepEqual([laptop!.over, laptop!.texts.at(-1)], [true, '{"type":"bye","reason":"removed"}']);
  assert.equal(rig.enter(people[1]).admitted, false);
  laptop = rig.enter(people[1], people[0]!.key);
  assert.equal(laptop.admitted, true);
  rig.remote.knocks([renewed, { ...people[0]!.entry, key: publicOf(people[2]!.key) }]);
  assert.equal(laptop.over, false);
  // Another key or another name for a knock is another browser.
  rig.remote.knocks([{ ...renewed, browser: "renamed" }, { ...people[0]!.entry, key: publicOf(people[2]!.key) }]);
  assert.equal(laptop!.over, true);
});

test("a browser that is taken out and does not report holds the new list back for 2 seconds and no more, and the last list counts", () => {
  const people = ["phone", "laptop", "desk"].map(person);
  const rig = createRig({ people });
  const phone = rig.enter(people[0]);
  rig.owners[0]!.line.send("x".repeat(sizes.messageBytes));
  rig.link.news();
  rig.remote.knocks([people[1]!.entry, people[2]!.entry]);
  // Here it holds at once.
  assert.equal(rig.open(people[0]).over, true);
  rig.time.pass(second);
  rig.remote.knocks([people[2]!.entry]);
  rig.time.pass(remoteBounds.removedMs - second - 1);
  assert.deepEqual([rig.link.news(), phone.over], [["close 2"], false]);
  rig.time.pass(1);
  assert.deepEqual([rig.link.news(), phone.over], [["close 1", "knocks"], true]);
  assert.deepEqual(rig.link.sent.at(-1), { kind: "knocks", entries: [{ digest: Uint8Array.from(people[2]!.digest), purpose: "browser" }] });
  // Without a link the next one begins with the list as it is then.
  rig.link.closed();
  rig.remote.knocks([people[0]!.entry]);
  rig.time.pass(2 * second);
  const next = rig.accept();
  assert.deepEqual(next.sent.map(item => item.kind === "knocks" && item.entries.length), [1]);
  assert.equal(rig.enter(people[0]).admitted, true);
});

test("a list that cannot be used is refused as a whole and changes nothing", () => {
  const [phone, laptop] = [person("phone"), person("laptop")];
  const rig = createRig();
  const page = rig.enter();
  rig.link.news();
  const own = sha256(Buffer.from(room.workspace, "base64url"));
  const bad: unknown[][] = [
    [phone.entry, phone.entry], [phone.entry, { ...laptop.entry, browser: "phone" }], [phone.entry, { ...laptop.entry, digest: phone.digest }],
    [{ ...phone.entry, digest: phone.digest.subarray(1) }], [{ ...phone.entry, key: new Uint8Array(31) }], [{ ...phone.entry, browser: "" }], [{ ...phone.entry, browser: 7 }],
    [{ ...phone.entry, purpose: "other" }], [{ ...phone.entry, digest: own }], [{ purpose: "enrol", digest: own }],
    [{ purpose: "enrol", digest: made("a") }, { purpose: "enrol", digest: made("b") }], [phone.entry, { purpose: "enrol", digest: phone.digest }],
    Array.from({ length: 9 }, (_, i) => person(`p${i}`).entry)
  ];
  for (const list of bad) {
    assert.throws(() => rig.remote.knocks(list as never), TypeError);
    assert.throws(() => createRig({ knocks: list as never }), TypeError);
  }
  assert.deepEqual([rig.link.news(), page.over], [[], false]);
  rig.remote.knocks([...Array.from({ length: 8 }, (_, i) => person(`p${i}`).entry), { purpose: "enrol", digest: made("a") }]);
  assert.equal(rig.link.sent.at(-1)!.kind, "knocks");
  // The list belongs to the service from then on.
  const mine = { ...phone.entry, key: Uint8Array.from(phone.entry.key), digest: Uint8Array.from(phone.digest) };
  rig.remote.knocks([mine]);
  mine.key.fill(0);
  mine.digest.fill(0);
  assert.equal(rig.enter(phone).admitted, true);
});

test("when the link is lost every page is closed once, and the next link begins with number 1", () => {
  const rig = createRig();
  rig.enter();
  rig.enter(rig.people[1]);
  rig.link.closed(1001);
  assert.deepEqual(rig.owners.map(it => it.closes), [1, 1]);
  rig.owners[0]!.line.send("late");
  rig.owners[0]!.line.cut();
  rig.time.pass(second);
  rig.accept();
  assert.equal(rig.enter().admitted, true);
  assert.deepEqual(rig.log.map(item => item.event), ["connected", "lost", "connected"]);
});

test("an ephemeral key that comes again ends remote access for good", () => {
  const key = newEphemeral();
  const rig = createRig({ seams: { ephemeral: () => key } });
  const page = rig.enter();
  assert.equal(page.admitted, true);
  rig.open(rig.people[1]).first();
  assert.deepEqual([rig.link.at.isCut, rig.remote.state, rig.owners[0]!.closes], [true, "broken", 1]);
  assert.deepEqual(rig.log.at(-1), { event: "repeatedKey" });
  rig.time.pass(hour);
  assert.equal(rig.relay.tries.length, 1);
  rig.remote.start();
  assert.equal(rig.relay.tries.length, 1);
});

test("a stop says shutdown to every page, ends the sessions and leaves no timer", async () => {
  const rig = withDoor();
  const pages = [rig.enter(), rig.enter(rig.people[1])];
  const unfinished = rig.open();
  for (const page of pages) page.read();
  const stopped = rig.remote.stop();
  assert.equal(rig.remote.stop(), stopped);
  for (const page of pages) { page.read(); assert.equal(page.texts.at(-1), '{"type":"bye","reason":"shutdown"}'); }
  assert.deepEqual([unfinished.over, rig.link.sent.at(-1)!.kind], [true, "close"]);
  assert.equal(rig.door.history(rig.sessions.get("phone")!, "").status, 401);
  await turn();
  // Closed and not cut, so that all of it can leave.
  assert.deepEqual([rig.link.at.finished, rig.link.at.isCut], [true, false]);
  rig.link.closed(1000);
  await stopped;
  assert.deepEqual([rig.time.pending, rig.joined.map(it => it.closes), rig.remote.state], [0, [1, 1], "off"]);
  assert.equal(rig.relay.tries.length, 1);
  rig.remote.knocks([]);
  assert.equal(rig.time.pending, 0);
});

test("an owner that throws when its page closes holds up neither a new list nor a stop", async () => {
  const people = ["phone", "laptop"].map(person);
  const rig = createRig({ people });
  for (const who of people) rig.enter(who);
  for (const it of rig.owners) it.page.closed = () => { throw Error("SECRET"); };
  rig.link.news();
  rig.remote.knocks([people[1]!.entry]);
  assert.equal(rig.link.news().at(-1), "knocks");
  // One that is cut because it reports nothing.
  rig.owners[1]!.line.send(large);
  rig.link.news();
  rig.remote.knocks([people[0]!.entry]);
  assert.ok(!rig.link.news().includes("knocks"));
  rig.time.pass(remoteBounds.removedMs);
  assert.deepEqual(rig.link.news(), ["close 2", "knocks"]);
  rig.enter(people[0]);
  rig.owners[2]!.page.closed = rig.owners[0]!.page.closed;
  const stopped = rig.remote.stop();
  await turn();
  assert.equal(rig.link.at.finished, true);
  rig.link.closed(1000);
  await stopped;
  assert.equal(rig.time.pending, 0);
});

test("a stop takes 2 seconds at most, whatever the browser and the relay do", async () => {
  // The browser reports nothing.
  const rig = createRig();
  const page = rig.enter();
  rig.owners[0]!.line.send("x".repeat(sizes.messageBytes));
  const stopped = rig.remote.stop();
  // A browser that comes now is not let in.
  assert.equal(rig.open().over, true);
  rig.time.pass(remoteBounds.stopMs - 1);
  await turn();
  assert.equal(page.over, false);
  rig.time.pass(1);
  await stopped;
  assert.deepEqual([page.over, rig.link.at.isCut, rig.time.pending], [true, true, 0]);
  // That is no loss, and no try follows.
  assert.deepEqual([rig.log.filter(item => item.event === "lost"), rig.remote.state, rig.relay.tries.length], [[], "off", 1]);
  // The relay does not close.
  const other = createRig();
  const later = other.remote.stop();
  await turn();
  assert.equal(other.link.at.finished, true);
  other.time.pass(remoteBounds.stopMs);
  await later;
  assert.deepEqual([other.link.at.isCut, other.time.pending], [true, 0]);
});

test("one browser with 8 actions that hang does not keep the freeze of another waiting", async () => {
  const rig = withDoor();
  const [phone, desk] = [rig.enter(), rig.enter(rig.people[1])];
  const tab = rig.enter();
  phone.read();
  const answers: (() => void)[] = [];
  rig.host.actions.answer = () => new Promise(done => { answers.push(() => done({ status: "confirmed", duplicate: false, version: 1, summary: "Done." })); });
  for (let id = 1; id <= 8; id++) (id % 2 ? phone : tab).say(intent(id, ordinary));
  await turn();
  assert.equal(rig.host.actions.calls.length, 2, "its share, over all its pages");
  phone.read();
  tab.read();
  const refused = [...phone.texts, ...tab.texts].map(text => JSON.parse(text)).filter(frame => frame.type === "reply");
  assert.deepEqual(refused.map(frame => frame.status), [429, 429, 429, 429, 429, 429]);
  const hanging = rig.host.actions.answer;
  rig.host.actions.answer = async () => ({ status: "confirmed", duplicate: false, version: 2, summary: "Frozen." });
  desk.say(intent(9));
  await turn();
  desk.read();
  const reply = desk.texts.map(text => JSON.parse(text)).find(frame => frame.type === "reply");
  assert.deepEqual([reply?.id, reply?.status, reply?.body.status], [9, 200, "confirmed"]);
  // A new session of the same browser has no new share, and an action that ends gives its place back.
  rig.door.end(rig.sessions.get("phone")!);
  rig.sessions.delete("phone");
  rig.host.actions.answer = hanging;
  const back = rig.enter();
  back.say(intent(10, ordinary));
  await turn();
  back.read();
  assert.equal(back.texts.map(text => JSON.parse(text)).find(frame => frame.type === "reply").status, 429);
  answers[0]!();
  await turn();
  back.say(intent(11, ordinary));
  await turn();
  assert.equal(rig.host.actions.calls.length, 4);
});

test("all browsers together have 8 actions that run, and the next one is refused", async () => {
  const people = ["a", "b", "c", "d", "e"].map(person);
  const rig = withDoor({ people });
  const pages = people.map(who => rig.enter(who));
  rig.host.actions.answer = () => new Promise(() => {});
  for (const [i, page] of pages.entries()) for (const id of [1, 2]) page.say(intent(10 * i + id, ordinary));
  await turn();
  assert.equal(rig.host.actions.calls.length, 8);
  pages[4]!.read();
  assert.deepEqual(pages[4]!.texts.map(text => JSON.parse(text)).filter(frame => frame.type === "reply").map(frame => frame.status), [429, 429]);
});

test("a freeze is carried out while four other browsers hang with two actions each, and while two of its own hang", async () => {
  const people = ["a", "b", "c", "d", "e"].map(person);
  const rig = withDoor({ people });
  const pages = people.map(who => rig.enter(who));
  const hang = rig.host.actions.answer = () => new Promise(() => {});
  for (const page of pages.slice(0, 4)) for (const id of [1, 2]) page.say(intent(id, ordinary));
  await turn();
  rig.host.actions.answer = async () => ({ status: "confirmed", duplicate: false, version: 2, summary: "Frozen." });
  for (const page of [pages[4]!, pages[0]!]) {
    page.say(intent(3));
    await turn();
    assert.deepEqual(repliesOf(page), [[3, 200]]);
  }
  // Two freezes of one session may hang and take no place of other actions. The third is refused.
  rig.host.actions.answer = hang;
  const last = pages[4]!;
  for (const id of [4, 5, 6]) last.say(intent(id));
  await turn();
  assert.deepEqual(repliesOf(last), [[3, 200], [6, 429]]);
  assert.equal(rig.host.actions.calls.length, 12);
  rig.time.pass(defaults.actionMs);
  await turn();
  for (const id of [7, 8]) last.say(intent(id));
  await turn();
  for (const page of pages.slice(0, 4)) for (const id of [9, 10]) page.say(intent(id, ordinary));
  await turn();
  assert.equal(rig.host.actions.calls.length, 12 + 2 + 8, "eight others beside two freezes");
});

test("freezes have no common limit: 2 of each of 5 browsers run at once", async () => {
  const people = ["a", "b", "c", "d", "e"].map(person);
  const rig = withDoor({ people });
  rig.host.actions.answer = () => new Promise(() => {});
  for (const who of people) {
    const page = rig.enter(who);
    for (const id of [1, 2]) page.say(intent(id));
  }
  await turn();
  assert.equal(rig.host.actions.calls.length, 10);
});

test("only the freeze of everything is counted as one", async () => {
  const text = JSON.stringify(freeze);
  const bodies: [string, string, number][] = [
    ["a freeze", text, 200], ["its end", JSON.stringify({ ...freeze, enabled: false }), 429], ["nearly true", JSON.stringify({ ...freeze, enabled: 1 }), 429], ["the word", JSON.stringify({ ...freeze, enabled: "true" }), 429],
    ["another kind", JSON.stringify({ ...freeze, kind: "pause" }), 429], ["the last of two kinds counts", text.replace("{", '{"kind":"freeze",').replace('"kind":"freeze","enabled"', '"kind":"cancel","enabled"'), 429],
    ["in a list", `[${text}]`, 429], ["null", "null", 429], ["no JSON", `${text} x`, 429], ["too large", text.replace("}", `,"note":"${"x".repeat(limits.intentBytes)}"}`), 429]
  ];
  for (const [what, body, status] of bodies) {
    const rig = withDoor();
    const page = rig.enter();
    rig.host.actions.answer = () => new Promise(() => {});
    for (const id of [1, 2]) page.say(intent(id, ordinary));
    await turn();
    rig.host.actions.answer = async () => ({ status: "confirmed", duplicate: false, version: 2, summary: "Done." });
    page.say({ type: "intent", id: 3, body });
    await turn();
    assert.deepEqual(repliesOf(page), [[3, status]], what);
  }
});

test("text that is no JSON ends a page that waits for its view, and that page alone", () => {
  const rig = createRig({ people: ["asks", "waits", "other"].map(person) });
  const asks = viewing(rig, rig.people[0]);
  const [page, other] = [rig.enter(rig.people[1]), rig.enter(rig.people[2])];
  rig.link.at.held = true;
  asks.line.send(large);
  let begun = false;
  rig.owners[1]!.line.firstView(() => { begun = true; });
  assert.equal(begun, false);
  page.say("{");
  assert.deepEqual([page.over, other.over, rig.owners[1]!.closes, rig.link.at.isCut], [true, false, 1, false]);
});

test("refusals are logged as counts, once a minute at most, and no entry has a key, a digest or a name", () => {
  const rig = createRig();
  const stranger = person("stranger");
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < 5; i++) rig.open(stranger);
    rig.enter(rig.people[0], stranger.key);
    pass(rig, minute);
  }
  const refused = rig.log.filter(item => item.event === "refused");
  assert.deepEqual(refused, Array.from({ length: 3 }, () => ({ event: "refused", counts: { unknown: 5, key: 1 } })));
  const text = JSON.stringify(rig.log);
  for (const secret of [stranger.digest, rig.people[0]!.digest, publicOf(rig.people[0]!.key), publicOf(stranger.key)]) {
    for (const form of ["hex", "base64url", "base64"] as const) assert.ok(!text.includes(secret.toString(form)));
  }
  assert.ok(!/phone|laptop|stranger|localhost/.test(text));
  // A log that throws ends nothing.
  const loud = createRig({ options: { log() { throw Error("full"); } } });
  assert.equal(loud.enter().admitted, true);
});

test("the door is taken in the turn in which the host is made, once, and a failure comes out", () => {
  const time = createRig({ connect: false }).time;
  const failing = createRig({ connect: false, options: { takesDoor() { throw Error("no door"); } } });
  assert.throws(() => failing.remote.takeDoor(createDoors(time).access.relay), /no door/);
  const late = createRig({ connect: false, options: { takesDoor: (async () => { throw Error("later"); }) as never } });
  assert.throws(() => late.remote.takeDoor(createDoors(time).access.relay), TypeError);
  // Nobody asks for it: the door stays with the host.
  const { access } = createDoors(time);
  createRig({ connect: false }).remote.takeDoor(access.relay);
  assert.ok(access.relay({ mayAct: () => false, ...plainDoor }));
});
