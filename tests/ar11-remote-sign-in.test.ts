// #49, step 3. Signing in: the 30 days by both clocks, one session for the pages of a browser,
// what a proof moves, and every way in which that ends. Door, state and proofs are the real
// ones. The line, the credential store and the slow hash are simulated.
import { day, freeze, laptopId, phoneId, signInKit, thaw, turn, wrong, type Frame, type Kit, type Tab } from "./ar11-remote-sign-in-kit.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { beatMs } from "../dashboard/src/live/contracts/channel.js";
import { defaults } from "../src/dashboard/host/index.js";
import { mostPages } from "../src/dashboard/remote/browsers.js";
import { createStanding, signInMs, slackMs } from "../src/dashboard/remote/standing.js";
import { id, minute } from "./ar11-remote-kit.js";

const signOut = { type: "sign_out" };
const refused = { type: "refused", status: 403,
  body: { status: "denied", code: "forbidden", message: "This action is not allowed from here. This attempt did nothing." } };

test("a sign-in lasts 30 days from its proof, by each clock, and a use adds nothing", () => {
  const now = { wall: 1_700_000_000_000, even: 5_000 };
  const look = createStanding({ clock: () => now.wall, steady: () => now.even });
  const provenAt = now.wall, row = { id: "a", provenAt, usedAt: null as number | null };
  assert.equal(signInMs, 2_592_000_000);
  assert.deepEqual(look(row), { signedIn: true, expires: provenAt + signInMs });
  assert.deepEqual(look({ ...row, provenAt: 0, usedAt: now.wall }), { signedIn: false, why: "no_proof" });
  assert.deepEqual(look(row), { signedIn: true, expires: provenAt + signInMs });
  const at = (wall: number, even: number, usedAt: number | null = null) => {
    [now.wall, now.even] = [provenAt + wall, 5_000 + even];
    return look({ ...row, usedAt });
  };
  const expired = { signedIn: false, why: "expired" }, clock = { signedIn: false, why: "clock" };
  assert.deepEqual(at(signInMs - 1, 0, provenAt + signInMs - 1), { signedIn: true, expires: provenAt + signInMs });
  assert.deepEqual(at(signInMs, 0), expired);
  // The wall clock was set back, and the steady one says that the time is over.
  assert.deepEqual(at(signInMs - day, signInMs - 1), { signedIn: true, expires: provenAt + signInMs - day + 1 });
  assert.deepEqual(at(signInMs - day, signInMs), expired);
  assert.deepEqual(at(10, NaN), clock);
  assert.deepEqual(at(NaN, 10), clock);
  // Five minutes ahead of the clock count, and not one millisecond more.
  assert.deepEqual(at(-slackMs, 0).signedIn, true);
  assert.deepEqual(at(-slackMs - 1, 0), clock);
  assert.deepEqual(at(0, 0, provenAt + slackMs).signedIn, true);
  assert.deepEqual(at(0, 0, provenAt + slackMs + 1), clock);
  // A stored time that lies ahead never gives more than 30 days from now.
  const other = createStanding({ clock: () => now.wall, steady: () => now.even });
  assert.deepEqual(other({ id: "b", provenAt: now.wall + slackMs, usedAt: null }), { signedIn: true, expires: now.wall + signInMs });
  now.wall += 4 * minute;
  now.even += 4 * minute;
  assert.deepEqual(other({ id: "b", provenAt: now.wall + minute, usedAt: null }), { signedIn: true, expires: now.wall + signInMs - 4 * minute });
  // Whole milliseconds, although the steady clock has parts of them.
  now.even += 0.4;
  assert.deepEqual(other({ id: "b", provenAt: now.wall + minute, usedAt: null }), { signedIn: true, expires: now.wall + signInMs - 4 * minute - 1 });
  // First looked at ten days after the proof: 20 days are left, also after the clock lost a minute.
  const later = { id: "c", provenAt: now.wall - 10 * day, usedAt: null };
  assert.deepEqual(other(later), { signedIn: true, expires: now.wall + 20 * day });
  now.wall -= minute;
  assert.deepEqual(other(later), { signedIn: true, expires: now.wall + 20 * day });
  // A clock without a number leaves nothing behind.
  const fresh = createStanding({ clock: () => now.wall, steady: () => now.even });
  now.even = NaN;
  assert.deepEqual(fresh(row), clock);
  now.even = 1;
  assert.equal(fresh(row).signedIn, true);
});

test("a signed-in browser has one session for its pages, with its own id and the end of its sign-in", async t => {
  const kit = await signInKit(t), { tab, begun, of, row } = kit;
  assert.deepEqual([kit.asked.history, kit.asked.heartbeatMs], [true, beatMs]);
  const end = row(1).provenAt + signInMs;
  kit.pass(day);
  const [first, second] = [tab(), tab()];
  assert.deepEqual(begun.map(({ id, transport, expires }) => [id, transport, expires]), [[phoneId, "relay", end]]);
  for (const page of [first, second]) {
    assert.deepEqual(page.frames, [{ type: "account", now: of.clock.now, epoch: of.state.epoch, state: "signed_in", expires: end, why: null, needs: "passkey" }]);
    page.view();
    assert.equal(page.frames[1]!.type, "snapshot");
  }
  // The other browser has its own.
  tab(2);
  assert.deepEqual(begun.map(session => session.id), [phoneId, laptopId]);
  assert.deepEqual([row(1).connectedAt, row(1).usedAt], [of.clock.now, of.clock.now]);
  // A page that comes back finds the session, with the same end.
  first.over();
  second.over();
  tab();
  assert.deepEqual([begun.length, begun[0]!.expires], [2, end]);
  // 30 days after the proof the door ends it, however much it was used.
  const late = tab();
  kit.pass(end - of.clock.now - 1);
  assert.deepEqual(late.ends, []);
  kit.pass(1);
  assert.deepEqual(late.ends, ["expired"]);
  assert.ok(!late.types().includes("bye"));
  const locked = tab();
  assert.deepEqual([locked.frames[0]!.state, locked.frames[0]!.why, locked.start], ["locked", "expired", null]);
});

test("a proof on the locked page begins the session, and the same line goes on to the door", async t => {
  for (const number of [1, 2]) {
    const kit = await signInKit(t), { tab, of, begun, row } = kit;
    of.state.signOut(id(number));
    const page = tab(number);
    assert.deepEqual(page.frames, [{ type: "account", now: of.clock.now, epoch: of.state.epoch, state: "locked", expires: null, why: "no_proof", needs: number === 1 ? "passkey" : "password" }]);
    assert.deepEqual([page.start, begun], [null, []]);
    kit.pass(minute);
    await kit.prove(page);
    const end = of.clock.now + signInMs;
    assert.deepEqual(page.types(), ["account", "prove_with", "proved", "account"]);
    const [, asked, proved, account] = page.frames as Frame[];
    assert.deepEqual([proved!.ref, account!.expires, begun.map(({ expires }) => expires), row(number).provenAt], [asked!.ref, end, [end], of.clock.now]);
    page.view();
    assert.equal(page.frames.at(-1)!.type, "snapshot");
    // It stays longer than a locked page may.
    for (let i = 0; i < 60; i++) { kit.pass(20_000); page.beat(); }
    assert.deepEqual([page.ends, page.open], [[], true]);
  }
});

test("a proof on a signed-in page moves the end of the running session, and no page connects again", async t => {
  const kit = await signInKit(t), { tab, of, begun } = kit;
  const [page, other] = [tab(), tab()];
  kit.pass(10 * day);
  await kit.prove(page);
  const first = of.clock.now + signInMs;
  assert.deepEqual([begun.length, begun[0]!.expires, page.last("account")!.expires, other.last("account")!.expires], [1, first, first, first]);
  kit.pass(day);
  // One for an action moves it too, and the action runs once with the proof on its receipt.
  const body = thaw(), frames = await kit.prove(page, body);
  const second = of.clock.now + signInMs;
  assert.deepEqual([begun[0]!.expires, page.last("account")!.expires, other.last("account")!.expires], [second, second, second]);
  assert.deepEqual(frames.map(({ type }) => type).filter(type => type !== "delta"), ["account", "outcome"]);
  assert.deepEqual([page.last("outcome")!.status, page.last("outcome")!.ref, page.last("outcome")!.body.status], [200, page.last("prove_with")!.ref, "confirmed"]);
  assert.deepEqual(kit.acts.calls, [JSON.parse(body)]);
  assert.deepEqual(kit.origins, [{ transport: "relay", session: phoneId, proven: { method: "passkey", at: of.clock.now } }]);
  assert.deepEqual([page.ends, other.ends], [[], []]);
  kit.pass(signInMs - 1);
  assert.deepEqual(page.ends, []);
  kit.pass(1);
  assert.deepEqual([page.ends, other.ends], [["expired"], ["expired"]]);
});

test("a plain action runs in no state, before, during and after a proof for the same text", async t => {
  const kit = await signInKit(t), { tab, acts } = kit;
  const page = tab(), body = thaw();
  let number = 0;
  const plain = async (text = body) => {
    page.send({ type: "intent", id: ++number, body: text });
    await turn();
    assert.deepEqual([page.last("reply")!.id, page.last("reply")!.status], [number, 403]);
  };
  // Also before the first view.
  await plain();
  await plain(freeze());
  page.view();
  await plain();
  kit.ask(page, body);
  await plain();
  page.send(kit.answer(page, body));
  await turn();
  assert.equal(page.last("outcome")!.status, 200);
  await plain();
  assert.deepEqual([acts.calls.length, page.ends], [1, []]);
  // An action that needs more than these three kinds is refused before the touch.
  kit.ask(page, freeze());
  assert.deepEqual(page.frames.at(-1), refused);
});

type Event = [string, (kit: Kit, page: Tab) => unknown, string];
const events: Event[] = [
  ["revoke", ({ of }) => { of.state.revoke(); }, "revoked"], ["lock", ({ of }) => { of.state.lock(); }, "locked"], ["off", ({ of }) => { of.state.turnOff(); }, "off"],
  ["remove", ({ of }, page) => { void of.state.remove(page.browser); }, "removed"], ["sign out", ({ of }, page) => { of.state.signOut(page.browser); }, "signed_out"],
  ["stop", ({ browsers }) => { void browsers.stop(); }, "shutdown"]
];

test("every end of access ends the session and all pages of the browser in its turn, with the true reason", async t => {
  for (const [label, happen, reason] of events) {
    const kit = await signInKit(t), { tab } = kit;
    const pages = [tab(2), tab(2), tab(2, { stuck: true })], other = tab(1);
    pages[0]!.view();
    kit.ask(pages[0]!);
    happen(kit, pages[0]!);
    for (const page of pages) assert.deepEqual(page.ends, [reason], label);
    assert.equal(pages[0]!.frames.some(({ type }) => type === "bye"), false, label);
    assert.deepEqual(other.ends, label === "remove" || label === "sign out" ? [] : [reason], label);
    assert.equal(label === "stop" || !kit.running(2), true, label);
    // Nothing counts on a line that says goodbye, and it is cut after two seconds.
    const { frames } = pages[2]!, sent = frames.length;
    pages[2]!.page!.onText(JSON.stringify({ type: "prove_begin", purpose: "sign_in" }));
    assert.equal(frames.length, sent);
    kit.pass(1_999);
    assert.deepEqual(pages[2]!.ends, [reason]);
    kit.pass(1);
    assert.deepEqual(pages[2]!.ends, [reason, "cut"], label);
    await kit.of.idle();
  }
  // Those without a session as well.
  for (const [label, happen, reason] of events) {
    const kit = await signInKit(t);
    kit.of.state.signOut(laptopId);
    const page = kit.tab(2);
    happen(kit, page);
    assert.deepEqual([page.ends, page.frames.length], [[reason], 1], label);
    if (label === "sign out") {
      const stuck = kit.tab(2, { stuck: true });
      happen(kit, stuck);
      kit.pass(2_000);
      assert.deepEqual(stuck.ends, [reason, "cut"]);
    }
    await kit.of.idle();
    assert.deepEqual([kit.waiting.size, kit.tab(2).page === null], [0, label !== "sign out"], label);
  }
});

test("a new password asks its browsers for a proof, and without a password they are told no more than that", async t => {
  const kit = await signInKit(t), { of, tab } = kit;
  const [page, phone] = [tab(2), tab(1)];
  assert.deepEqual(await of.state.setPassword("another quiet morning"), { ok: true });
  assert.deepEqual([page.ends, phone.ends, kit.running(2), kit.running(1)], [["signed_out"], [], false, true]);
  const back = tab(2);
  assert.equal(back.frames[0]!.why, "no_proof");
  // "revoked" would read as the answer to a "Revoke all" of this page.
  assert.deepEqual(of.state.removePassword(), { ok: true });
  assert.deepEqual([back.ends, phone.ends, tab(2).page], [["signed_out"], [], null]);
});

test("what happens in any turn of a proof wins: no session, no action and no renewal", async t => {
  for (const [label, happen] of events) for (const number of [1, 2]) for (const what of ["sign in", "renew", "act"]) {
    let more = true;
    for (let turns = 0; more; turns++) {
      const kit = await signInKit(t), { tab, begun } = kit;
      if (what === "sign in") kit.of.state.signOut(id(number));
      const page = tab(number), body = what === "act" ? thaw() : null;
      const before = begun[0]?.expires;
      kit.move(minute);
      kit.ask(page, body);
      page.send(kit.answer(page, body));
      for (let i = 0; i < turns; i++) await null;
      // As long as there is a turn before the end of it.
      more = !page.frames.some(({ type }) => type === (what === "act" ? "outcome" : "proved"));
      happen(kit, page);
      const [sessions, calls] = [begun.length, kit.acts.calls.length];
      for (let i = 0; i < 4; i++) await turn();
      const where = `${label}, ${number}, ${what}, ${turns}`;
      assert.deepEqual([begun.length, kit.acts.calls.length, page.open], [sessions, calls, false], where);
      if (more && what === "sign in") assert.equal(begun.length, 0, where);
      if (label !== "stop") assert.equal(kit.running(number), false, where);
      if (what !== "sign in" && more && !page.last("account")!.expires) assert.equal(begun[0]!.expires, before, where);
      await kit.of.idle();
      assert.ok(turns < 60);
    }
  }
});

test("a session that cannot begin or be renewed ends the page, and its action does not run", async t => {
  // Without a place in the host. The eight that exist go to nobody else.
  const taken = await signInKit(t, { count: 4 });
  for (let i = 0; i < 8; i++) assert.ok(taken.door.begin({ id: "x" + i, expires: taken.of.clock.now + day }));
  assert.deepEqual(taken.tab().ends, ["busy"]);
  taken.of.state.signOut(laptopId);
  const page = taken.tab(2);
  await taken.prove(page);
  assert.deepEqual([page.ends, page.start], [["expired"], null]);

  for (const body of [null, thaw()]) {
    let renews = true;
    const kit = await signInKit(t, { doorHas: door => ({ ...door, renew: (session, end) => renews && door.renew(session, end) }) });
    const page = kit.tab();
    renews = false;
    await kit.prove(page, body);
    assert.deepEqual([page.ends, kit.acts.calls, kit.running(1)], [["expired"], [], false]);
    // The one that was still there keeps nobody out.
    renews = true;
    const back = kit.tab();
    renews = false;
    assert.deepEqual([kit.tab().ends, back.ends], [["busy"], ["busy"]]);
    assert.deepEqual(kit.tab().ends, []);
  }
});

test("a proof that is not saved signs nobody in", async t => {
  for (const number of [1, 2]) {
    const kit = await signInKit(t), { of, tab } = kit;
    of.state.signOut(id(number));
    const page = tab(number);
    kit.ask(page);
    const sent = kit.answer(page, null);
    of.failing.add("database");
    page.send(sent);
    await turn();
    assert.deepEqual([page.frames.at(-1), kit.begun, page.ends, kit.row(number).provenAt], [refused, [], [], 0]);
  }
});

test("a clock that is set back adds no time, in a session, over a new connection and over a restart", async t => {
  // During a session: the page is asked for a proof, and one is enough.
  for (const set of [-6 * minute, -day, -40 * day]) {
    const kit = await signInKit(t), { of, tab } = kit;
    const page = tab(2);
    kit.pass(10 * day);
    page.beat();
    of.clock.now += set;
    // Nothing that the page asks for counts any more.
    page.send({ type: "prove_begin", purpose: "action", body: thaw() });
    assert.deepEqual([page.ends, page.last("prove_with"), kit.running(2)], [["expired"], undefined, false]);
    const locked = tab(2);
    assert.deepEqual([locked.frames[0]!.state, locked.frames[0]!.why], ["locked", "clock"]);
    await kit.prove(locked);
    // The later proof stored the earlier time. That one counts, and never more than 30 days from now.
    assert.deepEqual([kit.row(2).provenAt, kit.row(2).usedAt, locked.last("account")!.expires], [of.clock.now, of.clock.now, of.clock.now + signInMs]);
    assert.equal(tab(2).frames[0]!.state, "signed_in");
  }
  // By less than five minutes at a time, and with a new connection after each. The steady clock ends it all the same.
  const kit = await signInKit(t), { of, tab } = kit;
  for (let days = 0; days < 30; days++) {
    const page = tab();
    assert.equal(page.frames[0]!.state, "signed_in", String(days));
    kit.pass(day);
    of.clock.now -= 4 * minute;
    page.over();
  }
  assert.deepEqual([tab().frames[0]!.state, tab().frames[0]!.why], ["locked", "expired"]);
  // It counts from the start of the service, not from the first connection.
  const unseen = await signInKit(t);
  unseen.pass(10 * day);
  unseen.of.clock.now -= 9 * day;
  assert.equal(unseen.tab().frames[0]!.expires, unseen.of.clock.now + 20 * day);
  // A page that says nothing ends too, when the next one connects.
  const silent = await signInKit(t), first = silent.tab();
  silent.of.clock.now -= day;
  assert.deepEqual([silent.tab().frames[0]!.why, first.ends, silent.running(1)], ["clock", ["expired"], false]);
  // Over a restart only the stored times help, and the last use does not go back with the clock.
  const next = await signInKit(t);
  next.pass(10 * day);
  const page = next.tab();
  const used = next.row(1).usedAt!;
  for (let i = 0; i < 3; i++) {
    next.of.clock.now -= 2 * minute;
    page.beat();
  }
  assert.deepEqual([page.ends, next.row(1).usedAt], [["expired"], used]);
  assert.equal(next.tab().frames[0]!.why, "clock");
});

test("a session that is over is none for a proof, also before the door has noticed", async t => {
  const kit = await signInKit(t), { of, tab } = kit;
  const page = tab(2), body = thaw();
  kit.ask(page, body);
  const sent = kit.answer(page, body);
  // No timer fires, as after a sleep.
  kit.move(signInMs);
  assert.equal(kit.waiting.size > 0, true);
  page.send(sent);
  await turn();
  assert.deepEqual([page.ends, kit.row(2).provenAt < of.clock.now, of.hashes.count, kit.acts.calls], [["expired"], true, 0, []]);
  // The end falls into the hash.
  const late = await signInKit(t), last = late.tab(2);
  late.move(signInMs - 10);
  late.ask(last, body);
  const { arrived, release } = late.of.holdHash();
  last.send(late.answer(last, body));
  await arrived;
  late.move(10);
  release();
  await turn();
  assert.deepEqual([late.row(2).provenAt < late.of.clock.now - day, last.frames.at(-1), late.acts.calls], [true, refused, []]);
  // The clock is set back during the hash. The session goes on by its own end, and is none all the same.
  const back = await signInKit(t), page2 = back.tab(2), before = back.row(2).provenAt;
  back.ask(page2, body);
  const hash = back.of.holdHash();
  page2.send(back.answer(page2, body));
  await hash.arrived;
  back.of.clock.now -= day;
  hash.release();
  await turn();
  assert.deepEqual([back.row(2).provenAt, page2.frames.at(-1), back.acts.calls], [before, refused, []]);
});

test("a proof whose time runs out before it is used begins and renews nothing", async t => {
  for (const what of ["sign in", "act"]) {
    const kit = await signInKit(t), { of } = kit;
    if (what === "sign in") of.state.signOut(laptopId);
    const page = kit.tab(2), body = what === "act" ? thaw() : null, end = kit.begun[0]?.expires;
    kit.move(1);
    kit.ask(page, body);
    const before = kit.row(2).provenAt;
    page.send(kit.answer(page, body));
    while (kit.row(2).provenAt === before) await null;
    kit.move(120_001);
    await turn();
    if (body) assert.deepEqual([page.frames.at(-1), page.ends, kit.begun[0]!.expires, kit.acts.calls], [refused, [], end, []]);
    else assert.deepEqual([page.ends, page.last("proved"), kit.begun], [["expired"], undefined, []]);
  }
});

test("signing out is stored first, reaches the page that asked, and says when it was not saved", async t => {
  for (const saved of [true, false]) for (const viewed of [true, false]) {
    const kit = await signInKit(t), { of, tab } = kit;
    const [page, other] = [tab(), tab()];
    if (viewed) { page.view(); other.view(); }
    if (!saved) of.failing.add("database");
    page.send(signOut);
    assert.deepEqual([page.frames.at(-1), page.ends], [{ type: "signed_out", saved }, ["signed_out"]]);
    assert.deepEqual([other.last("signed_out"), other.ends, kit.running(1)], [undefined, ["signed_out"], false]);
    // The place at the door was given back once.
    assert.deepEqual([tab().frames[0]!.why, of.hasPermit(), of.state.unsaved], ["no_proof", true, false]);
    if (!saved) continue;
    await of.restart();
    assert.deepEqual([of.inside().length, kit.row(1).provenAt], [2, 0]);
  }
  const kit = await signInKit(t), page = kit.tab();
  page.send({ type: "sign_out", all: true });
  assert.deepEqual([page.ends, kit.row(1).provenAt > 0], [["cut"], true]);
});

test("pages of one browser fail one by one, and the state hears of it", async t => {
  const kit = await signInKit(t), { of, tab } = kit;
  const pages = [tab(), tab(), tab()];
  pages[0]!.breaks = pages[1]!.breaks = true;
  // The second one cannot even be cut.
  pages[1]!.line.cut = () => { pages[1]!.ends.push("cut"); throw Error("SECRET"); };
  of.state.revoke();
  assert.deepEqual(pages.map(({ ends }) => ends), [["revoked", "cut"], ["revoked", "cut"], ["revoked"]]);
  assert.equal(kit.running(1), false);
  assert.deepEqual(of.state.log().map(({ event }) => event), ["revoked", "session_not_ended"]);
  // They give their places back. One that ends without saying so still counts no text.
  const again = await signInKit(t);
  for (let i = 0; i < 4; i++) {
    const page = again.tab(1, { stuck: true });
    page.breaks = true;
    page.line.cut = () => { throw Error("SECRET"); };
  }
  again.of.state.signOut(phoneId);
  const dumb = again.tab();
  assert.deepEqual(dumb.ends, []);
  dumb.line.cut = () => { dumb.ends.push("cut"); };
  dumb.page!.onText("rubbish");
  dumb.page!.onText(JSON.stringify({ type: "revoke_all" }));
  assert.deepEqual([dumb.ends, again.revokes, again.waiting.size], [["cut"], [], 0]);
  // Nothing of the door follows a goodbye or a cut that the door does not know of.
  const quiet = await signInKit(t), [slow, wrongly] = [quiet.tab(1, { stuck: true }), quiet.tab()];
  slow.view();
  wrongly.view();
  slow.waiting = 3_000_000;
  quiet.ask(slow);
  wrongly.line.cut = () => { wrongly.ends.push("cut"); };
  wrongly.send({ ...signOut, all: true });
  slow.waiting = 0;
  quiet.view.change({ frozen: true });
  assert.deepEqual([slow.ends, wrongly.ends, slow.late, wrongly.late], [["slow"], ["cut"], 0, 0]);
  // A page that breaks while it signs in takes no place at the door.
  const half = await signInKit(t);
  half.of.state.signOut(phoneId);
  const gone = half.tab();
  half.ask(gone);
  const sent = half.answer(gone, null);
  gone.breaks = true;
  gone.send(sent);
  await turn();
  let drained = false;
  void half.access.drained().then(() => { drained = true; });
  await turn();
  assert.deepEqual([gone.ends, drained], [["cut"], true]);
  // The door does not take a page.
  for (const full of [true, false]) {
    const none = await signInKit(t, { doorHas: door => ({ ...door, open: () => null, full: () => full }) });
    assert.deepEqual(none.tab().ends, [full ? "tabs" : "expired"]);
  }
  // A timer that cuts a line that throws stops nothing.
  const other = await signInKit(t), last = other.tab(1, { stuck: true });
  last.line.cut = () => { throw Error("SECRET"); };
  other.of.state.revoke();
  other.pass(2_000);
  // The door cannot end the session: the pages are over all the same.
  const third = await signInKit(t, { doorHas: door => ({ ...door, end() { throw Error("x"); } }) }), page = third.tab();
  third.of.state.revoke();
  assert.deepEqual([page.ends, third.of.state.log().map(({ event }) => event)], [["revoked"], ["revoked", "session_not_ended"]]);
});

test("a stop ends the sessions before the state, which tells nobody, and leaves no timer", async t => {
  const kit = await signInKit(t), { of, tab, browsers } = kit;
  const [page, locked] = [tab(), (of.state.signOut(laptopId), tab(2))];
  page.view();
  let open: boolean | null = null;
  const { goodbye } = page.line;
  page.line.goodbye = reason => { open = of.state.open; goodbye(reason); };
  of.lost.length = 0;
  const stopping = browsers.stop();
  assert.deepEqual([page.ends, locked.ends, open, of.state.open, of.lost, kit.ended.map(({ id }) => id)], [["shutdown"], ["shutdown"], true, false, [], [phoneId]]);
  await stopping;
  assert.deepEqual([kit.waiting.size, tab().page], [0, null]);
  await browsers.stop();
  // A line that was taken away has no more time than the others.
  const other = await signInKit(t), asking = other.tab(1, { stuck: true });
  asking.send({ type: "revoke_all" });
  other.revokes[0]!.loosen();
  void other.browsers.stop();
  other.pass(2_000);
  assert.deepEqual([asking.ends, other.waiting.size], [["cut"], 0]);
  // The host stops first, and the pages hear the same.
  const third = await signInKit(t), last = third.tab();
  last.view();
  third.access.stop();
  assert.deepEqual([last.ends, last.types()], [["shutdown"], ["account", "snapshot"]]);
});

test("a proven action that hangs keeps no timer once its page is gone", async t => {
  const kit = await signInKit(t), page = kit.tab();
  kit.acts.answer = () => new Promise(() => {});
  page.view();
  const idle = kit.waiting.size;
  await kit.prove(page, thaw());
  assert.equal(kit.waiting.size, idle + 1);
  kit.pass(defaults.actionMs);
  await turn();
  assert.equal(page.last("outcome")!.status, 504);
  await kit.prove(page, thaw());
  assert.equal(kit.waiting.size > idle, true);
  page.over();
  // The one of the session is left.
  assert.equal(kit.waiting.size, 1);
});

test("a password that is not even looked at reads like every refusal, and the page can ask again", async t => {
  const kit = await signInKit(t, { count: 12 }), { of, tab } = kit;
  const pages = [2, 4, 6, 8, 10, 12].map(number => { of.state.signOut(id(number)); return tab(number); });
  const { arrived, release } = of.holdHash();
  for (const page of pages) { kit.ask(page); page.send(kit.answer(page, null)); }
  await arrived;
  await turn();
  const last = pages[5]!;
  // The sixth was busy. It did not count, and its request is used up.
  assert.deepEqual([last.frames.at(-1), last.ends, kit.row(12).tries], [refused, [], 0]);
  last.send(kit.answer(last, null));
  assert.deepEqual(last.frames.at(-1), refused);
  release();
  for (let i = 0; i < 5; i++) await turn();
  await kit.prove(last, null, wrong);
  assert.deepEqual([last.frames.at(-1), kit.row(12).tries], [refused, 1]);
  await kit.prove(last);
  assert.equal(last.last("account")!.state, "signed_in");
});

test("the fifth wrong password is told by the end of the page alone", async t => {
  const kit = await signInKit(t), { of, tab } = kit;
  of.state.signOut(laptopId);
  const page = tab(2), phone = tab(1);
  for (let i = 0; i < 5; i++) await kit.prove(page, null, wrong);
  assert.deepEqual([page.ends, phone.ends, of.state.mode], [["locked"], ["locked"], "locked"]);
  assert.deepEqual(page.frames.filter(({ type }) => type === "refused"), [refused, refused, refused, refused]);
});

test("a browser has four pages, locked ones and ending ones included, and the fifth is told so", async t => {
  assert.deepEqual([mostPages, signInMs < defaults.relaySessionMs], [defaults.relaySessionClients, true]);
  for (const signedIn of [true, false]) {
    const kit = await signInKit(t), { tab } = kit;
    if (!signedIn) kit.of.state.signOut(phoneId);
    const pages = [1, 2, 3, 4].map(() => tab());
    const fifth = tab();
    assert.deepEqual([fifth.types(), fifth.ends, pages.map(({ ends }) => ends)], [["account"], ["tabs"], [[], [], [], []]]);
    pages[0]!.over();
    assert.deepEqual(tab().ends, []);
  }
  const kit = await signInKit(t), stuck = [1, 2, 3, 4].map(() => kit.tab(1, { stuck: true }));
  kit.of.state.signOut(phoneId);
  assert.deepEqual([kit.tab().ends, stuck[0]!.ends], [["tabs"], ["signed_out"]]);
  kit.pass(2_000);
  assert.deepEqual(kit.tab().ends, []);
});

test("when one locked page signs in, the others connect again and are in", async t => {
  const kit = await signInKit(t), { of, tab, begun } = kit;
  of.state.signOut(phoneId);
  const [page, other] = [tab(), tab()];
  kit.ask(other);
  await kit.prove(page);
  assert.deepEqual([page.ends, other.ends, other.start, begun.length], [[], ["expired"], null, 1]);
  assert.deepEqual([tab().frames[0]!.state, begun.length], ["signed_in", 1]);
});

test("only an active browser with its own key gets in, and a refusal takes nothing", async t => {
  const kit = await signInKit(t), { of, tab } = kit;
  const key = Buffer.from("02".repeat(32), "hex");
  for (const how of [{ key }, { browser: id(9) }, { browser: "" }, { key: key.subarray(1) }, { key: new Uint8Array(0) }, { handshake: new Uint8Array(31) }]) {
    const page = tab(1, how);
    assert.deepEqual([page.page, page.frames, page.ends], [null, [], []], JSON.stringify(how));
  }
  await of.state.remove(laptopId);
  assert.equal(tab(2).page, null);
  of.state.revoke();
  assert.equal(tab(1).page, null);
  assert.deepEqual([kit.begun, kit.waiting.size, kit.row(1).connectedAt], [[], 0, null]);
  // What throws on the way is a refusal too, and gives everything back.
  const other = await signInKit(t, { doorHas: door => ({ ...door, open() { throw Error("x"); } }) });
  for (let i = 0; i < 6; i++) assert.equal(other.tab().page, null);
});

test("last connection and last use are written once a minute, and a busy database holds up no revoke", async t => {
  const kit = await signInKit(t), { of, tab } = kit;
  const page = tab();
  page.view();
  const commits = () => of.trace.filter(step => step === "commit").length;
  const before = commits(), from = of.clock.now;
  for (let i = 1; i <= 9; i++) { kit.pass(20_000); page.beat(); }
  assert.deepEqual([commits() - before, kit.row(1).usedAt, kit.row(1).connectedAt], [3, from + 3 * minute, from]);
  tab();
  assert.equal(kit.row(1).connectedAt, of.clock.now);
  // A locked page is a connection and no use.
  of.state.signOut(laptopId);
  const written0 = commits();
  const locked = tab(2);
  tab(2);
  kit.ask(locked);
  assert.deepEqual([kit.row(2).connectedAt, kit.row(2).usedAt, commits() - written0], [of.clock.now, null, 1]);
  // What was not saved counts while the service runs.
  kit.pass(minute / 2);
  page.beat();
  kit.pass(minute / 2);
  of.failing.add("database");
  page.beat();
  assert.equal(kit.row(1).usedAt, of.clock.now);
  of.failing.clear();
  // The revoke is handed over before anything is written.
  kit.pass(minute / 2);
  page.beat();
  kit.pass(minute / 2);
  const written = commits();
  let then = -1;
  page.send({ type: "revoke_all" });
  assert.equal(kit.revokes.length, 1);
  assert.equal(commits(), written + 1);
  const other = await signInKit(t, { more: { revokeAll: () => { then = other.of.trace.filter(step => step === "commit").length; } } });
  const asking = other.tab();
  other.pass(minute);
  const now = other.of.trace.filter(step => step === "commit").length;
  asking.send({ type: "revoke_all" });
  assert.equal(then, now);
  other.of.state.turnOff();
  other.of.clock.now += day;
  const dump = other.of.dump();
  other.of.state.noteUse(phoneId, { connected: true, used: true });
  assert.equal(other.of.dump(), dump);
});

test("a restart ends sessions and no sign-in", async t => {
  const kit = await signInKit(t), { of, tab } = kit;
  tab().view();
  const { provenAt } = kit.row(1);
  const again = await signInKit(t);
  again.pass(day);
  assert.equal(again.tab().last("account")!.expires, again.row(1).provenAt + signInMs);
  assert.deepEqual(await of.restart(), { ok: true });
  assert.deepEqual([kit.row(1).provenAt, of.inside().length], [provenAt, 2]);
});

test("with the real 30 days no timer waits longer than one can", async t => {
  // The timers of the kit refuse a longer wait.
  const kit = await signInKit(t), page = kit.tab();
  for (let days = 0; days < 29; days++) kit.pass(day);
  assert.deepEqual(page.ends, []);
  kit.pass(day);
  assert.deepEqual([page.ends, kit.waiting.size], [["expired"], 0]);
});

test("the rule of the door is the one of the proofs, in one place and without a wrapper", async () => {
  const text = readFileSync("src/dashboard/remote/browsers.ts", "utf8");
  assert.deepEqual(text.match(/.*mayAct.*/g), ["  const door = options.takeDoor({ mayAct: proofs.allows, history: true, heartbeatMs: beatMs });"]);
  assert.deepEqual(text.match(/.*\btakeDoor\(.*/g)!.length, 2);
  // proofs is what createProofs gave.
  assert.deepEqual(text.match(/.*\b(const|let) proofs\b.*/g), ["  const proofs = createProofs(options);"]);
  assert.doesNotMatch(text, /proofs\.allows\s*=|proofs\s*=\s*\{/);
  // Between the answer of prove() and what it is for there is no other wait.
  const [, after] = /await proofs\.prove\(tab\.proving, frame\);([\s\S]*?)door\.submit\(/.exec(text)!;
  assert.doesNotMatch(after!, /\bawait\b|\.then\(/);
});
