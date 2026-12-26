// #49, step 7c. Remote access joined to the assembled service: how it is turned on and off, comes back
// after a restart, enrols a browser, ends by a revoke and by a freeze, and stops. The relay is in
// memory and moved by hand, the credential store is a stand-in, everything else is the product.
import "./no-store.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { test, type TestContext } from "node:test";
import type { RemoteAccess } from "../dashboard/src/live/contracts/remote.js";
import { paths } from "../dashboard/src/live/contracts/wire.js";
import { remoteProofNeeded } from "../dashboard/src/shared/remote-role.js";
import { assemble } from "../src/dashboard/assembly.js";
import { answerMs, lastWordsMs } from "../src/dashboard/remote/revoke.js";
import { newEphemeral } from "../src/dashboard/remote/seal.js";
import { RemoteState } from "../src/dashboard/remote/state.js";
import { action, addresses, joinedKit, openDatabase, second, turn, type JoinedKit, type Line, type Phone } from "./ar11-joined-kit.js";
import { call, signIn, within } from "./ar4-host-support.js";
import { chat, type Service } from "./ar12-text-kit.js";

// Made up, for this test only.
const rightWords = "seven calm herons over glass", wrongWords = "seven calm herons over grass";
const stands = ({ mode, open, link }: RemoteAccess) => [mode, open, link];
const lists = (it: JoinedKit, link = it.link) => link.sent.filter(item => item.kind === "knocks").length;

test("a browser is enrolled over the link with the real keys, and comes back as itself", async t => {
  const it = await joinedKit(t);
  // Without a word of the operator nothing is asked, dialled or listed.
  assert.deepEqual([it.relay.tries.length, it.calls, stands(await it.read()), it.app.remoteAccess!.link()], [0, [], ["off", false, "none"], "none"]);
  assert.deepEqual(await it.ask({ do: "set_up", addresses }), { ok: true });
  assert.equal(it.relay.tries.length, 0);
  assert.deepEqual(await it.ask({ do: "on" }), { ok: true });
  assert.deepEqual([it.relay.tries.length, stands(await it.read())], [1, ["on", true, "connecting"]]);
  it.accept();
  assert.deepEqual([stands(await it.read()), it.listed()], [["on", true, "connected"], []]);

  // The link names the service that answers: the handshake needs its key and its workspace.
  const { enrolment, read, phone, line } = await it.beginEnrolment("Safari on iPhone");
  assert.equal(read.workspace.toString("base64url"), (await it.read()).workspace);
  assert.deepEqual([it.listed(), line.types()], [[`enrol ${read.digest.toString("hex").slice(0, 8)}`], ["enrol_ready"]]);
  assert.equal((await it.ask({ do: "enrol_cancel", enrolment })).ok, true);
  assert.deepEqual([it.listed(), line.types().at(-1)], [[], "enrol_refused cancelled"]);
  assert.equal(phone.id, "");

  const mine = await it.enrol("Safari on iPhone");
  assert.deepEqual([it.listed(), (await it.read()).browsers.map(({ id, name, state }) => [id, name, state])], [[it.named(mine)], [[mine.id, "Safari on iPhone", "active"]]]);
  const page = await it.visit(mine);
  assert.deepEqual([page.admitted, page.last("account")!.state, page.last("snapshot")!.view.name], [true, "signed_in", "Studio"]);
  // Another one in its place: the old one is out at once, and the relay learns the new list.
  const next = await it.enrol("Safari on iPad", mine.id);
  assert.deepEqual([page.bye(), page.over, it.listed()], ["removed", true, [it.named(next)]]);
  assert.equal(it.open(mine).over, true);
  await it.visit(next);
});

// Whoever is removed or gets another place is out, and the relay hears it.
test("the list for the relay follows the browsers, whoever changed them", async t => {
  const it = await joinedKit(t);
  await it.on();
  const [phone, tablet] = [await it.enrol("Phone"), await it.enrol("Tablet")];
  assert.deepEqual(it.listed(), [it.named(phone), it.named(tablet)]);
  const page = await it.visit(phone), sent = lists(it);
  // A name is nothing to the relay.
  await it.ask({ do: "rename", browser: phone.id, name: "Old phone" });
  assert.equal(lists(it), sent);
  await it.ask({ do: "remove", browser: phone.id });
  await turn();
  assert.deepEqual([page.bye(), it.listed(), lists(it)], ["removed", [it.named(tablet)], sent + 1]);
});

test("off ends the link, on makes another one, and the browser comes in through the same door", async t => {
  const it = await joinedKit(t), first = await it.on(), phone = await it.enrol("Phone"), page = await it.visit(phone);
  // It ends too, and that is no reason for a list.
  await it.ask({ do: "enrol", replaces: null });
  const sent = lists(it);
  assert.deepEqual(await it.ask({ do: "off" }), { ok: true, saved: true });
  assert.deepEqual([page.bye(), page.over, first.at.finished, stands(await it.read()), it.enter(phone).over], ["off", true, false, ["off", false, "none"], true]);
  await it.pass(lastWordsMs);
  assert.deepEqual([first.at.finished, lists(it, first), it.relay.tries.length], [true, sent, 1]);
  assert.deepEqual(await it.ask({ do: "on" }), { ok: true });
  assert.equal(it.relay.tries.length, 2);
  it.accept();
  assert.deepEqual(it.listed(), [it.named(phone)]);
  await it.visit(phone);
  assert.deepEqual(stands(await it.read()), ["on", true, "connected"]);
});

test("who turns it on again within the two seconds gets a new link, and there are never two", async t => {
  const it = await joinedKit(t), first = await it.on(), phone = await it.enrol("Phone");
  await it.ask({ do: "off" });
  assert.deepEqual(await it.ask({ do: "on" }), { ok: true });
  // The old one has to be gone first.
  for (let i = 0; i < 10; i++) await turn();
  assert.deepEqual([first.at.finished, it.relay.tries.length], [true, 2]);
  it.accept();
  await it.pass(2 * lastWordsMs);
  assert.deepEqual([it.link.at.finished, it.link.at.isCut, it.relay.tries.length, it.listed()], [false, false, 2, [it.named(phone)]]);
  await it.visit(phone);
});

test("access that was on comes back by itself after a restart, and access that was off or revoked does not", async t => {
  const it = await joinedKit(t);
  await it.on();
  const phone = await it.enrol("Phone");
  await it.stop();
  it.calls.length = 0;
  await it.start();
  assert.deepEqual([it.relay.tries.length, stands(await it.read())], [2, ["on", true, "connecting"]]);
  it.accept();
  assert.deepEqual(it.listed(), [it.named(phone)]);
  await it.visit(phone);
  for (const end of ["off", "revoke"] as const) {
    await it.ask({ do: end });
    await it.stop();
    await it.start();
    assert.deepEqual([it.relay.tries.length, (await it.read()).open, it.app.remoteAccess!.link()], [2, false, "none"], end);
  }
});

test("a store that takes its time holds up only remote access", async t => {
  const it = await joinedKit(t);
  await it.on();
  await it.enrol("Phone");
  await it.stop();
  const release = it.vault.hold();
  // The kit waits for the return, so this one starts by itself.
  const starting = assemble(it.setup, { remote: it.seams });
  try {
    const app = await within(starting, "the service, which must not wait for the store", 20_000);
    const session = await signIn(app), reply = await call(app, paths.remote, { headers: session.read });
    assert.deepEqual([reply.status, stands(reply.json()), it.relay.tries.length], [200, ["on", false, "none"], 1]);
    release();
    await app.remoteAccess!.back;
    await turn();
    assert.deepEqual([app.remoteAccess!.link(), it.relay.tries.length], ["connecting", 2]);
  } finally {
    release();
    await (await starting).stop();
  }
});

test("a start that the store does not answer leaves access closed, and Try again brings it", async t => {
  const it = await joinedKit(t);
  await it.on();
  const phone = await it.enrol("Phone");
  await it.stop();
  it.vault.state.broken = true;
  await it.start();
  assert.deepEqual([stands(await it.read()), it.relay.tries.length], [["on", false, "none"], 1]);
  it.vault.state.broken = false;
  assert.deepEqual(await it.ask({ do: "start" }), { ok: true });
  assert.equal(it.relay.tries.length, 2);
  it.accept();
  await it.visit(phone);
});

test("a stored address that cannot be used keeps access closed with a reason, and another one leads out", async t => {
  for (const [name, change] of [["relay", "relayAddress = 'ws://agents.example.com'"], ["page", "page = 'http://localhost:4000'"], ["no text", "relayAddress = 'nonsense'"]] as const) {
    const it = await joinedKit(t);
    await it.on();
    await it.enrol("Phone");
    await it.stop();
    const db = openDatabase(it.stateDirectory);
    db.exec(`UPDATE dash_remote_self SET ${change}`);
    db.close();
    it.calls.length = it.log.length = 0;
    await it.start();
    assert.deepEqual([stands(await it.read()), it.relay.tries.length, it.calls, it.log.splice(0)], [["on", false, "bad_address"], 1, [], [{ event: "badAddress" }]], name);
    // The rest of the service is there.
    assert.equal((await call(it.app, paths.history, { headers: it.session.read })).status, 200, name);
    // "Try again" makes no link to it either.
    await it.ask({ do: "start" });
    assert.deepEqual([it.app.remoteAccess!.link(), it.relay.tries.length], ["bad_address", 1], name);
    assert.deepEqual(await it.ask({ do: "change_addresses", addresses: { ...addresses, relayAddress: "wss://relay.example.com", way: "apart" } }), { ok: true }, name);
    assert.deepEqual(await it.ask({ do: "let_back_in", epoch: (await it.read()).epoch, browsers: [] }), { ok: true }, name);
    assert.deepEqual([it.relay.tries.length, it.app.remoteAccess!.link()], [2, "connecting"], name);
    it.accept();
    await it.enrol("Phone again");
    await it.stop();
  }
});

test("a stored address that cannot be used gets no link from On or from Let back in either", async t => {
  for (const mode of ["off", "revoke"] as const) {
    const it = await joinedKit(t);
    await it.on();
    const phone = await it.enrol("Phone");
    await it.ask({ do: mode });
    await it.stop();
    const db = openDatabase(it.stateDirectory);
    db.exec("UPDATE dash_remote_self SET relayAddress = 'ws://agents.example.com'");
    db.close();
    it.log.length = 0;
    await it.start();
    const tries = it.relay.tries.length;
    assert.deepEqual([(await it.read()).link, it.log.length], ["none", 0], mode);
    if (mode === "off") await it.ask({ do: "on" });
    else await it.ask({ do: "let_back_in", epoch: (await it.read()).epoch, browsers: [phone.id] });
    await it.pass(60 * second);
    const now = await it.read();
    assert.deepEqual([now.mode, now.link, it.relay.tries.length, it.log], ["on", "bad_address", tries, [{ event: "badAddress" }]], mode);
    // It is said only while access is on.
    await it.ask({ do: mode });
    assert.equal((await it.read()).link, "none", mode);
    await it.stop();
  }
});

// The generator of the computer that repeats itself when a test says so.
function generator() {
  let last = newEphemeral();
  const it = { stuck: false, ephemeral: () => it.stuck ? last : last = newEphemeral() };
  return it;
}
async function over(it: JoinedKit, phone: Phone, link: JoinedKit["link"], page?: Line) {
  await turn();
  assert.deepEqual([link.at.isCut || link.at.finished, it.app.remoteAccess!.link(), it.log.filter(item => item.event === "repeatedKey").length], [true, "broken", 1]);
  if (page) assert.equal(page.over, true);
  // Nothing brings a link back in this run, and an enrolment has no use either.
  const tries = it.relay.tries.length;
  await it.ask({ do: "off" });
  assert.equal(it.app.remoteAccess!.link(), "broken");
  await it.ask({ do: "on" });
  await it.pass(120 * second);
  assert.deepEqual([it.relay.tries.length, it.app.remoteAccess!.link(), (await it.read()).link], [tries, "broken", "broken"]);
  assert.deepEqual(await it.ask({ do: "enrol", replaces: null }), { ok: false, why: "stopped" });
  assert.deepEqual(await it.ask({ do: "revoke" }), { ok: true, saved: true });
  assert.deepEqual(await it.ask({ do: "let_back_in", epoch: (await it.read()).epoch, browsers: [phone.id] }), { ok: true });
  await turn();
  assert.equal(it.relay.tries.length, tries);
}

test("a key that comes again ends remote access until the next start, and says so at the machine", async t => {
  const keys = generator(), it = await joinedKit(t, { seams: { ephemeral: keys.ephemeral } }), first = await it.on(), phone = await it.enrol("Phone"), page = await it.visit(phone);
  const begun = await it.ask({ do: "enrol", replaces: null });
  assert.ok(begun.ok);
  keys.stuck = true;
  it.open(phone).page.first();
  await over(it, phone, first, page);
  const shown = await it.ask({ do: "enrol_show", enrolment: begun.enrolment });
  assert.ok(shown.ok && shown.shown.step === "ended" && shown.shown.why === "stopped");
  // The next start has a new memory and a working generator.
  keys.stuck = false;
  await it.stop();
  await it.start();
  it.accept();
  assert.equal(it.app.remoteAccess!.link(), "connected");
});

test("a key of an earlier link that comes again on a later one ends it too", async t => {
  const keys = generator(), it = await joinedKit(t, { seams: { ephemeral: keys.ephemeral } });
  await it.on();
  const phone = await it.enrol("Phone");
  await it.visit(phone);
  await it.ask({ do: "off" });
  await it.pass(lastWordsMs);
  await it.ask({ do: "on" });
  keys.stuck = true;
  const second = it.accept();
  // The last key of the first link, and the first of this one.
  it.open(phone).page.first();
  await over(it, phone, second);
});

test("the page that revokes hears that it is done, no list follows, and the link ends two seconds later", async t => {
  const it = await joinedKit(t), link = await it.on(), phone = await it.enrol("Phone"), page = await it.visit(phone), other = await it.visit(phone), sent = lists(it);
  // One is open, and its end would change the list too.
  await it.ask({ do: "enrol", replaces: null });
  assert.equal(lists(it), sent + 1);
  const { epoch } = await it.read();
  assert.deepEqual(await page.revoke({ epoch }), { type: "revoke_result", request: page.last("revoke_result")!.request, saved: true, frozen: null });
  assert.deepEqual([page.bye(), page.over, other.bye(), stands(await it.read())], ["revoked", true, "revoked", ["revoked", false, "none"]]);
  it.time.advance(lastWordsMs - 1);
  assert.deepEqual([link.at.finished, link.at.isCut], [false, false]);
  it.time.advance(1);
  await turn();
  assert.deepEqual([link.at.finished, lists(it, link), it.relay.tries.length], [true, sent + 1, 1]);
  await it.pass(60 * second);
  assert.equal(it.relay.tries.length, 1);
  // Back in with a new link, and with a proof.
  assert.deepEqual(await it.ask({ do: "let_back_in", epoch: (await it.read()).epoch, browsers: [phone.id] }), { ok: true });
  assert.equal(it.relay.tries.length, 2);
  it.accept();
  const back = it.enter(phone);
  assert.equal(back.last("account")!.state, "locked");
  await back.prove(null);
  assert.equal(back.last("account")!.state, "signed_in");
});

test("a locked browser can stop nothing of the service, and both stops at the machine work as before", async t => {
  const it = await joinedKit(t), link = await it.on(), phone = await it.enrol("Phone"), tablet = await it.enrol("Tablet"), other = await it.visit(tablet);
  const page = await it.visit(phone);
  page.say({ type: "sign_out" });
  await turn();
  const before = await it.read(), version = it.app.state.snapshot().policyVersion;
  for (const freeze of [false, true]) {
    const locked = it.enter(phone);
    assert.equal(locked.last("account")!.state, "locked");
    assert.equal(await locked.revoke({ epoch: before.epoch, freeze }), undefined);
    assert.deepEqual([locked.types(), locked.over], [["account", "refused"], false]);
    // "Freeze all" is an action, and an action ends a locked page.
    locked.say({ type: "intent", id: 1, body: action({ kind: "freeze", enabled: true, policyVersion: version }) });
    await turn();
    assert.deepEqual([locked.types(), locked.over], [["account", "refused"], true]);
  }
  const now = await it.read();
  assert.deepEqual([stands(now), now.epoch, now.events], [stands(before), before.epoch, before.events]);
  assert.deepEqual([it.app.state.snapshot().frozen, it.app.state.snapshot().policyVersion, other.over, link.at.finished], [false, version, false, false]);
  assert.equal((await it.local({ kind: "freeze", enabled: true })).status, "confirmed");
  assert.equal(it.app.state.snapshot().frozen, true);
  assert.deepEqual(await it.ask({ do: "revoke" }), { ok: true, saved: true });
  assert.deepEqual([other.bye(), (await it.read()).mode], ["revoked", "revoked"]);
});

test("a revoke that only the store can hold is answered before the link goes, however long the store takes", async t => {
  // Neither the permit nor the database can be written, so the page has to wait for the store.
  for (const wait of [3 * second, answerMs]) {
    const it = await joinedKit(t), link = await it.on(), phone = await it.enrol("Phone"), page = await it.visit(phone), { epoch } = await it.read();
    const release = it.vault.hold(), blocked = blockEnds(it);
    const answer = page.revoke({ epoch });
    for (let i = 0; i < 60; i++) await turn();
    await it.pass(wait - 1);
    assert.deepEqual([page.last("revoke_result"), link.at.finished, it.app.remoteAccess!.link()], [undefined, false, "none"]);
    if (wait === answerMs) it.time.advance(1); else release();
    for (let i = 0; i < 20 && !page.last("revoke_result"); i++) await turn();
    assert.equal(page.last("revoke_result")?.saved, wait !== answerMs);
    assert.equal(page.bye(), "revoked");
    await it.pass(lastWordsMs);
    assert.equal(link.at.finished, true);
    release();
    blocked();
    await answer;
    await it.stop();
  }
});
function blockEnds(it: JoinedKit) {
  const db = openDatabase(it.stateDirectory);
  db.exec("CREATE TRIGGER no_end BEFORE UPDATE ON dash_remote_self BEGIN SELECT RAISE(ABORT, 'full'); END");
  it.files.failing = true;
  return () => {
    db.exec("DROP TRIGGER no_end");
    db.close();
    it.files.failing = false;
  };
}

test("a revoke at the machine closes the link too, without a list", async t => {
  const it = await joinedKit(t), link = await it.on(), phone = await it.enrol("Phone"), page = await it.visit(phone), sent = lists(it);
  assert.deepEqual(await it.ask({ do: "revoke" }), { ok: true, saved: true });
  assert.deepEqual([page.bye(), page.over], ["revoked", true]);
  it.time.advance(lastWordsMs - 1);
  assert.equal(link.at.finished, false);
  it.time.advance(1);
  await turn();
  assert.deepEqual([link.at.finished, lists(it, link)], [true, sent]);
});

test("five wrong passwords end the line of that browser, take it off the list and leave the link and the others", async t => {
  const it = await joinedKit(t, { seams: { slowHash: async (password, salt) => createHash("sha256").update(salt).update(password).digest() } }), link = await it.on();
  assert.deepEqual(await it.ask({ do: "set_password", password: rightWords }), { ok: true });
  const phone = await it.enrol("Phone"), tablet = await it.enrol("Tablet", null, undefined, "password"), other = await it.visit(phone);
  const fail = async (page: ReturnType<typeof it.enter>) => {
    page.say({ type: "prove_begin", purpose: "sign_in" });
    const { ref } = page.last("prove_with")!, before = page.frames().length;
    page.say({ type: "prove", ref, password: wrongWords });
    for (let turns = 0; turns < 50 && page.frames().length === before; turns++) await turn();
  };
  const row = async () => (await it.read()).browsers.find(({ id }) => id === tablet.id)!;
  let page = it.enter(tablet);
  for (let i = 1; i <= 4; i++) {
    await fail(page);
    assert.deepEqual([(await row()).state, (await row()).tries, page.over], ["active", i, false]);
    // The browser connects again.
    if (i === 2) page = it.enter(tablet);
  }
  const before = await it.read(), sent = lists(it);
  assert.deepEqual(it.listed()!.sort(), [it.named(phone), it.named(tablet)].sort());
  await fail(page);
  await turn();
  const now = await it.read();
  assert.deepEqual([page.bye(), page.over, other.over, link.at.finished, now.mode, now.open, now.epoch, now.link], ["locked", true, false, false, "on", true, before.epoch, "connected"]);
  assert.deepEqual([lists(it), it.listed()], [sent + 1, [it.named(phone)]]);
  assert.deepEqual([(await row()).state, (await row()).tries, now.events!.at(-1)!.event, now.events!.at(-1)!.browser], ["suspended", 5, "locked", tablet.id]);
  // The phone still does what needs a proof.
  assert.equal((await it.local({ kind: "freeze", enabled: true })).status, "confirmed");
  const { version, policyVersion } = it.app.state.snapshot();
  const thawed = await other.prove(action({ kind: "freeze", enabled: false, expectedVersion: version, policyVersion }));
  assert.equal(thawed.find(({ type }) => type === "outcome")?.status, 200, JSON.stringify(thawed));
  assert.equal(it.app.state.snapshot().frozen, false);

  // Still so after a restart of the service, and back only by the machine.
  await it.stop();
  await it.start();
  it.accept();
  assert.deepEqual([it.listed(), (await row()).state, (await it.read()).mode], [[it.named(phone)], "suspended", "on"]);
  assert.deepEqual(await it.ask({ do: "let_back_one", epoch: (await it.read()).epoch, browser: tablet.id }), { ok: true });
  await turn();
  assert.deepEqual([it.listed()!.sort(), (await row()).tries], [[it.named(phone), it.named(tablet)].sort(), 0]);
  const back = it.enter(tablet);
  assert.equal(back.last("account")!.state, "locked");
  await fail(back);
  assert.deepEqual([back.over, (await row()).tries], [false, 1]);
});

test("a link that is still connecting is given up when access ends, and one that is lost then does not come back", async t => {
  for (const end of ["off", "revoke"] as const) {
    const it = await joinedKit(t);
    await it.ask({ do: "set_up", addresses });
    await it.ask({ do: "on" });
    assert.equal(stands(await it.read())[2], "connecting");
    await it.ask({ do: end });
    await turn();
    assert.equal(it.relay.tries[0]!.gaveUp, true, end);
    // The relay answers all the same.
    const late = it.accept();
    await it.pass(60 * second);
    assert.deepEqual([late.sent, it.relay.tries.length, it.app.remoteAccess!.link()], [[], 1, "none"], end);
    if (end === "off") await it.ask({ do: "on" });
    else await it.ask({ do: "let_back_in", epoch: (await it.read()).epoch, browsers: [] });
    await turn();
    assert.equal(it.relay.tries.length, 2, end);
    // Connected this time, and the line is lost within the last words.
    it.accept();
    await it.ask({ do: end });
    // Early enough for a new try, which comes a second later.
    it.time.advance(lastWordsMs / 4);
    it.link.closed(1006);
    await turn();
    await it.pass(60 * second);
    assert.deepEqual([it.relay.tries.length, it.app.remoteAccess!.link()], [2, "none"], end);
    await it.stop();
  }
});

// Two browsers with one knock, which no list can have. It is put into the real state, and the real link refuses it.
function refusing(t: TestContext) {
  const mocked = t.mock.method(RemoteState.prototype, "knock", () => "ab".repeat(32));
  return () => { mocked.mock.restore(); };
}
test("whatever breaks remote access ends every sign-in, and each browser needs a new proof after the restart", async t => {
  for (const how of ["repeated key", "refused list"] as const) {
    const keys = generator(), it = await joinedKit(t, { seams: { ephemeral: keys.ephemeral } }), link = await it.on();
    const phone = await it.enrol("Phone"), tablet = await it.enrol("Tablet"), page = await it.visit(phone);
    assert.equal((await it.visit(tablet)).last("account")!.state, "signed_in");
    it.link.give({ kind: "closed", n: it.numbers });
    if (how === "repeated key") {
      keys.stuck = true;
      it.open(phone).page.first();
    } else {
      const restore = refusing(t);
      assert.ok((await it.ask({ do: "enrol", replaces: null })).ok);
      restore();
    }
    await turn();
    assert.deepEqual([page.over, link.at.isCut || link.at.finished, it.app.remoteAccess!.link()], [true, true, "broken"], how);
    if (how === "refused list") assert.equal(page.bye(), "signed_out");
    keys.stuck = false;
    await it.stop();
    await it.start();
    it.accept();
    for (const browser of [phone, tablet]) {
      const back = it.enter(browser);
      assert.equal(back.last("account")!.state, "locked", `${how}, ${browser.name}`);
      await back.prove(null);
      assert.equal(back.last("account")!.state, "signed_in", `${how}, ${browser.name}`);
    }
    await it.stop();
  }
});

test("each browser is signed out once when remote access breaks, whatever changes afterwards", async t => {
  const it = await joinedKit(t);
  await it.on();
  const phone = await it.enrol("Phone"), tablet = await it.enrol("Tablet"), { signOut } = RemoteState.prototype, asked: string[] = [];
  t.mock.method(RemoteState.prototype, "signOut", function (this: RemoteState, id: string) {
    asked.push(id);
    // A loop would hold up the test for ever.
    return asked.length > 10 ? null : signOut.call(this, id);
  });
  const restore = refusing(t);
  await it.ask({ do: "enrol", replaces: null });
  restore();
  await turn();
  await it.ask({ do: "remove", browser: tablet.id });
  await it.ask({ do: "off" });
  await it.ask({ do: "on" });
  await turn();
  assert.deepEqual([asked, it.app.remoteAccess!.link()], [[phone.id, tablet.id], "broken"]);
});

test("remote access that breaks while it is closed ends the sign-ins when it is opened again", async t => {
  const keys = generator(), it = await joinedKit(t, { seams: { ephemeral: keys.ephemeral } });
  await it.on();
  const phone = await it.enrol("Phone");
  await it.ask({ do: "off" });
  keys.stuck = true;
  it.open(phone).page.first();
  await turn();
  assert.equal(it.app.remoteAccess!.link(), "broken");
  await it.ask({ do: "on" });
  await turn();
  keys.stuck = false;
  await it.stop();
  await it.start();
  it.accept();
  assert.equal(it.enter(phone).last("account")!.state, "locked");
});

const thaw = { kind: "freeze", enabled: false } as const;
// Opens the time after a proof with an action that it covers, and shows that it works.
async function window(it: JoinedKit, page: Line) {
  // Each such action makes another version of the rules.
  const rules = () => it.app.state.snapshot().policyVersion;
  const came = await page.prove(action({ ...thaw, policyVersion: rules() }));
  assert.equal(came.findLast(frame => frame.type === "outcome")?.status, 200, JSON.stringify(came));
  const { value } = page.last("window")!;
  assert.equal((await page.covered(value, action({ ...thaw, policyVersion: rules() }), rules())).status, 200);
  return value as string;
}

test("a freeze at the machine, one from a page and one with Revoke all end every window, and the next action asks for its own proof", async t => {
  const ways: Record<string, (it: JoinedKit, page: Line) => Promise<unknown>> = {
    machine: it => it.local({ kind: "freeze", enabled: true }),
    page: async (it, page) => {
      page.say({ type: "intent", id: 1, body: action({ kind: "freeze", enabled: true, policyVersion: it.app.state.snapshot().policyVersion }) });
      for (let i = 0; i < 50 && !it.app.state.snapshot().frozen; i++) await turn();
    },
    revoke: async (it, page) => {
      const answer = await page.revoke({ freeze: true, epoch: (await it.read()).epoch });
      assert.deepEqual([answer?.saved, answer?.frozen], [true, true]);
    }
  };
  for (const [name, freeze] of Object.entries(ways)) {
    const it = await joinedKit(t);
    await it.on();
    const phones = [await it.enrol("Phone"), await it.enrol("Tablet")], pages = [await it.visit(phones[0]!), await it.visit(phones[1]!)];
    const values = [await window(it, pages[0]!), await window(it, pages[1]!)];
    assert.deepEqual(it.app.remoteAccess!.windows.list().map(({ browser, count }) => [browser, count]), phones.map(({ id }) => [id, 1]), name);
    await freeze(it, pages[0]!);
    assert.deepEqual([it.app.state.snapshot().frozen, it.app.remoteAccess!.windows.list()], [true, []], name);
    let now = pages;
    if (name === "revoke") {
      await it.pass(lastWordsMs);
      assert.deepEqual(await it.ask({ do: "let_back_in", epoch: (await it.read()).epoch, browsers: phones.map(({ id }) => id) }), { ok: true });
      it.accept();
      now = phones.map(phone => it.enter(phone));
      for (const page of now) await page.prove(null);
    }
    const { policyVersion } = it.app.state.snapshot();
    for (const [i, page] of now.entries()) {
      assert.deepEqual([page.last("account")!.state, page.last("account")!.window], ["signed_in", null], name);
      const answer = await page.covered(values[i]!, action({ ...thaw, policyVersion }), policyVersion);
      assert.deepEqual([answer.status, answer.body.message, it.app.state.snapshot().frozen], [403, remoteProofNeeded, true], name);
    }
    // With its own proof it goes.
    await now[1]!.prove(action({ ...thaw, policyVersion }));
    assert.equal(it.app.state.snapshot().frozen, false, name);
    await it.stop();
  }
});

test("other minutes and End now at the machine end a window at once, and its page hears it", async t => {
  const it = await joinedKit(t);
  await it.on();
  const phone = await it.enrol("Phone"), page = await it.visit(phone);
  assert.equal(it.app.state.snapshot().remoteMinutes!.minutes, 5);
  await window(it, page);
  assert.equal(page.last("account")!.window.count, 1);
  assert.equal((await it.local({ kind: "remote_minutes", minutes: 10 })).status, "confirmed");
  assert.deepEqual([page.last("account")!.window, it.app.remoteAccess!.windows.list()], [null, []]);
  const { policyVersion } = it.app.state.snapshot();
  const came = await page.prove(action({ ...thaw, policyVersion }));
  assert.ok(came.some(({ type }) => type === "window"));
  assert.equal(it.app.remoteAccess!.windows.list().length, 1);
  assert.deepEqual([it.app.remoteAccess!.windows.end(phone.id), it.app.remoteAccess!.windows.end(phone.id)], [true, false]);
  assert.equal(page.last("account")!.window, null);
  // The operator turns it off for good.
  assert.equal((await it.local({ kind: "remote_minutes", minutes: 0 })).status, "confirmed");
  page.say({ type: "prove_begin", purpose: "action", body: action({ ...thaw, policyVersion: it.app.state.snapshot().policyVersion }) });
  assert.equal(page.last("prove_with")!.minutes, 0);
});

test("the rule asks the service for its stored limits, and another view sends every page away", async t => {
  const it = await joinedKit(t);
  await it.on();
  const phone = await it.enrol("Phone"), first = await it.visit(phone), second = await it.visit(await it.enrol("Tablet"));
  let n = 0;
  // A browser may send twenty without a proof at once, so the other one sends the rest.
  async function ask(body: object, page = n < 20 ? first : second) {
    const id = ++n;
    page.say({ type: "intent", id, body: action({ policyVersion: it.app.state.snapshot().policyVersion, ...body }) });
    for (let i = 0; i < 50 && !page.frames().some(frame => frame.type === "reply" && frame.id === id); i++) await turn();
    return page.frames().find(frame => frame.type === "reply" && frame.id === id)?.status;
  }
  const { waking, chains, remotePlaces, remoteMinutes } = it.app.state.snapshot();
  for (const [name, less, more] of [
    ["wake_total", { perHour: waking!.total.perHour - 1 }, { perHour: waking!.total.perHour + 1 }], ["chain", { limit: chains!.limit - 1 }, { limit: chains!.limit + 1 }],
    ["write_limit", { limit: chains!.perAgent! - 1 }, { limit: chains!.perAgent! + 1 }], ["remote_places", { limit: remotePlaces!.places - 1 }, { limit: remotePlaces!.places + 1 }],
    ["remote_minutes", { minutes: remoteMinutes!.minutes - 1 }, { minutes: remoteMinutes!.minutes + 1 }], ["own_restarts", { perHour: 1 }, { perHour: 1_000 }]
  ] as const) {
    assert.deepEqual([name, await ask({ kind: name, ...more }), await ask({ kind: name, ...less })], [name, 403, 200]);
  }
  // What the rule refuses counts too. The one after the last is not even asked about.
  while (n < 20) assert.equal(await ask({ kind: "chain", limit: chains!.limit + 1 }), 403);
  assert.equal(await ask({ kind: "chain", limit: 1 }, first), 429);
  // How often one chat may be woken.
  const client = await chat(it as unknown as Service, undefined, { client: "codex", version: "1.2", folder: "/work/iris" });
  assert.equal((await it.local({ kind: "grant", clientId: client.fingerprint, name: "Iris", role: "reviewer", tier: "B", confirmed: false, durationMs: 7_200_000 })).status, "confirmed");
  const { id: agentId, wake } = it.app.state.snapshot().agents.find(({ name }) => name === "Iris")!;
  const wakes = (perHour: number) => ask({ kind: "wake", agentId, enabled: wake!.enabled, perHour });
  assert.deepEqual([await wakes(wake!.perHour + 1), await wakes(wake!.perHour - 1), await wakes(wake!.perHour)], [403, 200, 403]);
  await client.leave();
  assert.equal((await it.local({ kind: "remote_view", stricter: !it.app.state.snapshot().remoteView!.stricter })).status, "confirmed");
  for (const page of [first, second]) assert.deepEqual([page.bye(), page.over], ["view_changed", true]);
  await it.visit(phone);
});

test("the option of the link alone beside this one is refused before anything is there", async t => {
  const it = await joinedKit(t), stateDirectory = `${it.stateDirectory}-other`;
  await assert.rejects(assemble({ ...it.setup, stateDirectory, remote: { relay: "wss://agents.example.com" } as never }), /Give remote or remoteAccess/);
  assert.equal(existsSync(stateDirectory), false);
});

test("a stop in the middle of a handshake, an enrolment and its last step leaves nothing half done", async t => {
  const it = await joinedKit(t), link = await it.on(), phone = await it.enrol("Phone");
  const names = () => [...it.vault.kept.keys()].sort();
  const before = names(), begun = it.open(phone), page = await it.visit(phone);
  begun.page.first();
  const { line } = await it.beginEnrolment("Tablet"), sent = lists(it);
  await it.stop();
  assert.deepEqual([begun.over, page.bye(), line.types().at(-1), line.over, link.at.finished, lists(it, link)], [true, "shutdown", "enrol_refused ended", true, true, sent]);
  assert.deepEqual([it.time.pending, names()], [0, before]);
  await it.start();
  it.accept();
  assert.deepEqual([(await it.read()).browsers.map(({ name }) => name), it.listed()], [["Phone"], [it.named(phone)]]);
  await it.visit(phone);
  await it.stop();
});

test("the dialog is answered while its confirmation waits for the store, and can still cancel it", async t => {
  const it = await joinedKit(t);
  await it.on();
  const before = [...it.vault.kept.keys()].sort();
  let release = () => {}, answer: Promise<unknown> | undefined, answered = false;
  await it.enrol("Tablet", null, confirm => {
    release = it.vault.hold();
    answer = confirm().finally(() => { answered = true; });
  });
  for (let i = 0; i < 200 && !it.vault.state.waiting; i++) await turn();
  assert.equal(it.vault.state.waiting, 1);
  const { enrolment } = it.begun!;
  assert.deepEqual(await it.ask({ do: "enrol_show", enrolment }), { ok: true, shown: { id: enrolment, replaces: null, step: "adding" } });
  assert.deepEqual(await it.ask({ do: "enrol_cancel", enrolment }), { ok: true });
  assert.equal(answered, false);
  release();
  assert.equal((await answer as { ok: boolean }).ok, false);
  for (let i = 0; i < 20; i++) await turn();
  assert.deepEqual([(await it.read()).browsers, [...it.vault.kept.keys()].sort()], [[], before]);
});

test("a stop while a confirmed browser is being stored adds nobody, and its secret does not stay", async t => {
  const it = await joinedKit(t);
  await it.on();
  const before = [...it.vault.kept.keys()].sort();
  let release = () => {}, answer: Promise<unknown> | undefined;
  await it.enrol("Tablet", null, confirm => {
    release = it.vault.hold();
    answer = confirm().catch(() => null);
  });
  for (let i = 0; i < 200 && !it.vault.state.waiting; i++) await turn();
  assert.equal(it.vault.state.waiting, 1);
  await it.stop();
  release();
  await answer;
  for (let i = 0; i < 20; i++) await turn();
  await it.start();
  it.accept();
  for (let i = 0; i < 20; i++) await turn();
  assert.deepEqual([(await it.read()).browsers, it.listed(), [...it.vault.kept.keys()].sort()], [[], [], before]);
});

test("a stop in the middle of a revoke still answers the page before the link goes, and the end holds after the restart", async t => {
  const it = await joinedKit(t), link = await it.on(), phone = await it.enrol("Phone"), page = await it.visit(phone), { epoch } = await it.read();
  const blocked = blockEnds(it), release = it.vault.hold();
  void page.revoke({ epoch });
  for (let i = 0; i < 60; i++) await turn();
  assert.deepEqual([page.last("revoke_result"), link.at.finished], [undefined, false]);
  await it.stop();
  // Nobody knew that it was stored, and that is what the page heard.
  assert.deepEqual([page.last("revoke_result")?.saved, page.bye(), link.at.finished], [false, "revoked", true]);
  blocked();
  release();
  for (let i = 0; i < 20; i++) await turn();
  await it.start();
  assert.deepEqual([(await it.read()).open, it.relay.tries.length], [false, 1]);
});

test("after a repeated key no time after a proof goes on, and a stop leaves no timer", async t => {
  const keys = generator(), it = await joinedKit(t, { seams: { ephemeral: keys.ephemeral } });
  await it.on();
  const phone = await it.enrol("Phone"), page = await it.visit(phone);
  await window(it, page);
  keys.stuck = true;
  it.open(phone).page.first();
  await turn();
  assert.deepEqual([it.app.remoteAccess!.windows.list(), it.app.remoteAccess!.link()], [[], "broken"]);
  await it.stop();
  assert.equal(it.time.pending, 0);
});
