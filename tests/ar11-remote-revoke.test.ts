// #49, step 4b. "Revoke all" from a page: what it ends, what the page may be told and when, and
// the one thing that it may do to the work. The door, the state, the ledger and the task service
// are the real ones. The page is written here from the design.
import { day, laptopId, phoneId, signInKit, thaw, turn, type Frame, type Tab } from "./ar11-remote-sign-in-kit.js";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import { test, type TestContext } from "node:test";
import { createFreezeAll } from "../src/dashboard/actions/freeze-all.js";
import type { BrowsersOptions } from "../src/dashboard/remote/browsers.js";
import { refusedFrame } from "../src/dashboard/remote/proofs.js";
import { answerMs, createRevoke, lastWordsMs, type RevokeFrame } from "../src/dashboard/remote/revoke.js";
import { workspace } from "./ar4-actions-fixture.js";
import { id, minute, names, type Place } from "./ar11-remote-kit.js";

const newRequest = () => randomBytes(16).toString("hex");
const places = ["permit", "database", "store"] as Place[];

async function revokeKit(t: TestContext, freezeAll?: (browser: string, request: string) => Promise<{ frozen: boolean }>, more: Partial<BrowsersOptions> = {}) {
  let revoke!: ReturnType<typeof createRevoke>;
  const kit = await signInKit(t, { more: { revokeAll: asked => revoke.revokeAll(asked), ...more } }), { of } = kit;
  const freezes: string[][] = [], closes: number[] = [];
  let next = 0, freeze = freezeAll ?? (() => Promise.resolve({ frozen: true }));
  const build = () => {
    revoke = createRevoke({ state: of.state, closeLink: () => { closes.push(of.steady.now); },
      freezeAll(browser, request) { freezes.push([browser, request]); return freeze(browser, request); },
      timers: { set: (run, ms) => { kit.waiting.set(--next, { run, due: of.steady.now + ms }); return next; }, clear: handle => { kit.waiting.delete(handle as number); } } });
  };
  build();
  const frame = (more: Partial<RevokeFrame> = {}): RevokeFrame => ({ type: "revoke_all", request: newRequest(), epoch: of.state.epoch, freeze: false, ...more });
  // Asks, and waits until nothing moves any more without the clock.
  async function ask(tab: Tab, more: Partial<RevokeFrame> = {}) {
    const asked = frame(more);
    tab.send(asked);
    for (let i = 0; i < 10; i++) await turn();
    return asked.request;
  }
  return { ...kit, of, freezes, closes, frame, ask, stop: () => { revoke.stop(); }, freezeWith(run: typeof freeze) { freeze = run; },
    get browsers() { return kit.browsers; }, async restart() { const result = await kit.restart(); build(); return result; } };
}
const results = (tab: Tab) => tab.frames.filter(({ type }) => type.startsWith("revoke"));
const result = (request: string, saved: boolean, frozen: boolean | null = null): Frame => ({ type: "revoke_result", request, saved, frozen });

test("the page that asked gets the answer and then its goodbye, every other page only the goodbye", async t => {
  const kit = await revokeKit(t), { of } = kit;
  const asking = kit.tab(1), other = kit.tab(1), laptop = kit.tab(2);
  for (const tab of [asking, other, laptop]) tab.view();
  const request = await kit.ask(asking);
  assert.deepEqual(results(asking), [result(request, true)]);
  for (const tab of [asking, other, laptop]) assert.deepEqual([tab.ends, tab.open, tab.late], [["revoked"], false, 0]);
  assert.deepEqual([results(other), results(laptop)], [[], []]);
  assert.deepEqual([of.state.open, of.state.mode, of.self().mode, of.hasPermit()], [false, "revoked", "revoked", false]);
  await of.idle();
  assert.deepEqual([of.entries("remote.access"), kit.freezes], [[], []], "no freeze that nobody asked for");
  // No place stays taken at the door.
  assert.deepEqual([kit.running(1), kit.running(2)], [false, false]);
  // The link goes once the last words had their time.
  kit.pass(lastWordsMs - 1);
  assert.deepEqual(kit.closes, []);
  kit.pass(1);
  assert.equal(kit.closes.length, 1);
  assert.equal(kit.waiting.size, 0);
  await kit.restart();
  assert.equal(of.state.open, false);
  assert.equal(kit.tab(1).page, null);
});

// The owner decided it on 26 December 2026: no stop without a sign-in.
test("a locked page revokes and freezes nothing, and the same request works there once it has signed in", async t => {
  for (const freeze of [false, true]) {
    const kit = await revokeKit(t), { of } = kit, laptop = kit.tab(2), signedIn = kit.tab(1);
    laptop.view();
    signedIn.view();
    // Made while it was signed in, and kept by the page over the end of the sign-in.
    const kept = kit.frame({ freeze });
    signedIn.send({ type: "sign_out" });
    const locked = kit.tab(1), { epoch } = of.state, dump = of.dump(), calls = of.calls.length, seen = laptop.frames.length;
    assert.equal(locked.last("account")!.state, "locked");
    // The old one, a new one, and forms that no page of ours sends all hear the same.
    const all = [kept, kit.frame({ freeze }), { type: "revoke_all" }, { ...kept, epoch: 0 }, { ...kept, more: 1 }];
    for (const sent of all) locked.send(sent);
    for (let i = 0; i < 10; i++) await turn();
    await of.idle();
    assert.deepEqual(locked.frames.slice(1), all.map(() => refusedFrame));
    assert.deepEqual([of.state.open, of.state.mode, of.state.epoch, of.hasPermit(), of.dump() === dump, of.calls.length], [true, "on", epoch, true, true, calls]);
    assert.deepEqual([kit.freezes, kit.closes, kit.acts.calls, locked.ends, laptop.ends, laptop.frames.length, kit.running(2)], [[], [], [], [], [], seen, true]);
    // With a sign-in it needs no proof of its own, as before.
    await kit.prove(locked);
    assert.equal(locked.last("account")!.state, "signed_in");
    locked.send(kept);
    for (let i = 0; i < 10; i++) await turn();
    assert.deepEqual([results(locked), locked.ends, laptop.ends], [[result(kept.request, true, freeze || null)], ["revoked"], ["revoked"]]);
    assert.deepEqual([of.state.open, kit.freezes], [false, freeze ? [[phoneId, kept.request]] : []]);
  }
});

test("a page whose sign-in has just ended revokes and freezes nothing, and hears that it has expired", async t => {
  for (const viewed of [true, false]) for (const freeze of [false, true]) {
    const kit = await revokeKit(t), { of } = kit, tab = kit.tab(1);
    if (viewed) tab.view();
    of.clock.now += 31 * day;
    const { epoch } = of.state, dump = of.dump();
    await kit.ask(tab, { freeze });
    assert.deepEqual([results(tab), tab.last("refused"), tab.ends], [[], undefined, ["expired"]]);
    assert.deepEqual([of.state.open, of.state.epoch, of.dump() === dump, kit.freezes, kit.closes], [true, epoch, true, [], []]);
  }
});

test("the answer is the truth about a restart, for every combination of failures", async t => {
  for (let mask = 0; mask < 8; mask++) {
    const kit = await revokeKit(t), { of } = kit;
    const failing = places.filter((_, index) => mask & (1 << index)), label = failing.join(", ") || "none";
    for (const place of failing) of.failing.add(place);
    const tab = kit.tab(1);
    const request = await kit.ask(tab);
    const saved = failing.length < 3;
    assert.deepEqual([results(tab), tab.ends], [[result(request, saved)], ["revoked"]], label);
    assert.deepEqual([of.state.open, of.state.unsaved], [false, !saved], label);
    await kit.restart();
    assert.equal(of.state.open, !saved, label);
    of.db.close();
  }
});

test("a store that hangs is waited for only when it is the last place, and for eight seconds", async t => {
  for (const [failing, freeze] of [[["permit", "database"], false], [["permit", "database"], true], [["permit"], false], [["database"], true], [[], false]] as const) {
    const kit = await revokeKit(t), { of } = kit, label = failing.join(", ") || "none";
    for (const place of failing) of.failing.add(place);
    const held = of.hold(), tab = kit.tab(1), waits = failing.length === 2;
    const request = await kit.ask(tab, { freeze });
    // Access has ended whatever the page is told, and the freeze waits for nothing.
    assert.deepEqual([of.state.open, kit.freezes.length], [false, Number(freeze)], label);
    assert.equal(results(tab).length, waits ? 0 : 1, label);
    if (waits) {
      kit.pass(answerMs - 1);
      await turn();
      assert.deepEqual([results(tab), tab.ends], [[], []]);
      kit.pass(1);
      await turn();
    }
    assert.deepEqual([results(tab), tab.ends], [[result(request, !waits, freeze ? true : null)], ["revoked"]], label);
    assert.ok(answerMs + lastWordsMs <= 10_000, "the page gives up after ten seconds");
    held.release();
    await of.idle();
    // What was saved later shows at the computer.
    assert.equal(of.state.unsaved, false, label);
  }
  // It answers in time.
  const kit = await revokeKit(t), { of } = kit;
  of.failing.add("permit").add("database");
  const held = of.hold(), tab = kit.tab(1), request = await kit.ask(tab);
  kit.pass(answerMs - 1);
  held.release();
  await of.idle();
  assert.deepEqual(results(tab), [result(request, true)]);
});

test("the freeze runs after the revoke and never before it, and only true counts as frozen", async t => {
  const answers: [string, () => Promise<{ frozen: boolean }>, boolean][] = [
    ["frozen", async () => ({ frozen: true }), true], ["not frozen", async () => ({ frozen: false }), false],
    ["fails", async () => { throw Error("SECRET"); }, false], ["throws", () => { throw Error("SECRET"); }, false],
    ["odd", async () => ({ frozen: "yes" as unknown as boolean }), false], ["nothing", async () => undefined as unknown as { frozen: boolean }, false]
  ];
  for (const [label, answer, frozen] of answers) {
    const kit = await revokeKit(t), { of } = kit;
    let seen: unknown[] = [];
    kit.freezeWith(() => { seen = [of.state.open, of.hasPermit(), of.self().mode, of.calls.at(-1)]; return answer(); });
    const tab = kit.tab(1);
    of.calls.length = 0;
    tab.send(kit.frame({ freeze: true }));
    assert.deepEqual([kit.freezes, of.state.open], [[], false], "not in the turn of the revoke");
    for (let i = 0; i < 5; i++) await turn();
    assert.deepEqual(seen, [false, false, "revoked", "delete " + names.access(1)], label);
    assert.deepEqual([results(tab)[0]!.frozen, results(tab)[0]!.saved, tab.ends], [frozen, true, ["revoked"]], label);
    assert.doesNotMatch(JSON.stringify(tab.frames), /SECRET/);
  }
  // One that hangs does not keep the answer.
  const kit = await revokeKit(t, () => new Promise(() => {}));
  const tab = kit.tab(1), request = await kit.ask(tab, { freeze: true });
  assert.deepEqual([results(tab), kit.of.state.open], [[], false]);
  kit.pass(answerMs);
  await turn();
  assert.deepEqual([results(tab), tab.ends], [[result(request, true, false)], ["revoked"]]);
});

test("a request from before a return is answered and not carried out, and the next one works", async t => {
  const kit = await revokeKit(t), { of } = kit;
  const old = kit.frame({ freeze: true });
  await of.state.revoke().store;
  assert.deepEqual(await of.state.letBackIn([id(1), id(2)]), { ok: true });
  const tab = kit.tab(1), epoch = of.state.epoch;
  assert.equal(tab.last("account")!.epoch, epoch);
  // It is back and has to sign in before it can ask. Until then an old request, one of now and a later one hear the same.
  const back = of.dump(), all = [old, kit.frame(), kit.frame({ epoch: 40 })];
  for (const sent of all) tab.send(sent);
  await turn();
  assert.deepEqual([tab.frames.slice(1), tab.open, of.state.epoch, of.dump() === back], [all.map(() => refusedFrame), true, epoch, true]);
  await kit.prove(tab);
  const before = of.dump();
  for (let i = 1; i <= 3; i++) {
    tab.send(old);
    await turn();
    assert.deepEqual(results(tab).at(-1), { type: "revoke_old", request: old.request });
    assert.equal(results(tab).length, i);
  }
  assert.deepEqual([tab.open, of.state.open, of.state.epoch, of.dump() === before, kit.freezes, kit.closes], [true, true, epoch, true, [], []]);
  const request = await kit.ask(tab);
  assert.deepEqual([results(tab).at(-1), of.state.open], [result(request, true), false]);
  // A page can know a later epoch than an older copy of the database. That is no reason to refuse.
  const later = await revokeKit(t), page = later.tab(1);
  assert.deepEqual([await later.ask(page, { epoch: 40 }), later.of.state.open], [results(page)[0]!.request, false]);
});

test("a revoke while the proof of a sign-in is being checked is refused, and the sign-in succeeds", async t => {
  const kit = await revokeKit(t), { of } = kit;
  of.state.signOut(laptopId);
  const tab = kit.tab(2), { arrived, release } = of.holdHash();
  tab.send({ type: "prove_begin", purpose: "sign_in" });
  tab.send(kit.answer(tab, null));
  await arrived;
  const request = await kit.ask(tab, { freeze: true });
  assert.deepEqual([tab.types(), of.state.open, kit.freezes], [["account", "prove_with", "refused"], true, []]);
  release();
  for (let i = 0; i < 10; i++) await turn();
  assert.deepEqual([tab.types().slice(3), tab.last("account")!.state, tab.ends, of.state.open, kit.freezes], [["proved", "account"], "signed_in", [], true, []]);
  await kit.ask(tab, { request });
  assert.deepEqual([results(tab), of.state.open], [[result(request, true)], false]);
});

test("the answer to a revoke leaves on a full line, also when the time after a proof has just ended", async t => {
  for (const viewed of [true, false]) for (const over of [true, false]) {
    const kit = await revokeKit(t, undefined, { covering: { minutes: () => ({ minutes: 5, change: 1 }), onFreeze() {} } }), { of } = kit;
    const tab = kit.tab(1), other = kit.tab(1);
    if (viewed) tab.view();
    await kit.prove(tab, thaw());
    assert.equal(kit.browsers.windows.list().length, 1);
    // No timer has fired yet.
    if (over) kit.move(5 * minute);
    tab.waiting = 3_000_000;
    const request = await kit.ask(tab, { freeze: true });
    assert.deepEqual([results(tab), tab.ends, other.ends], [[result(request, true, true)], ["revoked"], ["revoked"]], `${viewed} ${over}`);
    assert.deepEqual([of.state.open, kit.freezes.length, kit.browsers.windows.list()], [false, 1, []]);
  }
  // A request that is not carried out still brings the news of the end.
  const kit = await revokeKit(t, undefined, { covering: { minutes: () => ({ minutes: 5, change: 1 }), onFreeze() {} } }), old = kit.frame();
  await kit.of.state.revoke().store;
  assert.deepEqual(await kit.of.state.letBackIn([id(1)]), { ok: true });
  const tab = kit.tab(1);
  await kit.prove(tab);
  await kit.prove(tab, thaw());
  assert.notEqual(tab.last("account")!.window, null);
  kit.move(5 * minute);
  tab.send(old);
  assert.deepEqual([tab.types().slice(-2), tab.last("account")!.window], [["revoke_old", "account"], null]);
});

test("a request of another form ends the line and nothing else", async t => {
  const kit = await revokeKit(t), { of } = kit, good = kit.frame();
  const odd: object[] = [{ type: "revoke_all" }, { ...good, request: "x" }, { ...good, request: good.request.slice(1) + "A" }, { ...good, request: good.request + "\n" }, { ...good, request: 7 },
    { ...good, epoch: "1" }, { ...good, epoch: 0 }, { ...good, epoch: 1.5 }, { ...good, epoch: null }, { ...good, freeze: "true" }, { ...good, freeze: undefined },
    { ...good, more: 1 }];
  for (const frame of odd) {
    const tab = kit.tab(1), other = kit.tab(2);
    tab.send(frame);
    await turn();
    assert.deepEqual([tab.ends, results(tab), other.ends], [["cut"], [], []], JSON.stringify(frame));
    other.over();
  }
  assert.deepEqual([of.state.open, kit.freezes, kit.closes], [true, [], []]);
  // A revoke that throws tells nothing, so the page says "not confirmed", and no timer is left.
  const tab = kit.tab(1), count = kit.waiting.size;
  t.mock.method(of.state, "revoke", () => { throw Error("SECRET"); });
  tab.send(good);
  t.mock.restoreAll();
  assert.deepEqual([tab.ends, results(tab)], [["cut"], []]);
  assert.equal(kit.waiting.size, count);
});

test("each page asks once, and of two that ask at once each hears its part", async t => {
  const kit = await revokeKit(t), { of } = kit;
  of.failing.add("permit").add("database");
  const held = of.hold(), first = kit.tab(1, { stuck: true }), second = kit.tab(2), asked = kit.frame({ freeze: true });
  first.send(asked);
  first.send(asked);
  first.send(kit.frame());
  second.send(kit.frame());
  for (let i = 0; i < 5; i++) await turn();
  assert.deepEqual([kit.freezes.length, of.state.epoch, second.ends, results(second)], [1, 2, ["revoked"], []]);
  held.release();
  await of.idle();
  assert.deepEqual(results(first), [result(asked.request, true, true)]);
  // Its goodbye stays behind a full window. The line has two seconds and is cut then.
  assert.deepEqual([first.ends, first.open], [["revoked"], true]);
  kit.pass(lastWordsMs - 1);
  assert.equal(first.open, true);
  kit.pass(1);
  assert.deepEqual([first.ends, first.open, kit.closes.length], [["revoked", "cut"], false, 1]);
});

test("a line that breaks under the answer ends nothing but itself", async t => {
  const kit = await revokeKit(t), { of } = kit;
  const tab = kit.tab(1), other = kit.tab(2);
  tab.breaks = true;
  await kit.ask(tab, { freeze: true });
  assert.deepEqual([tab.ends, tab.open, other.ends, kit.freezes.length, of.self().mode], [["cut"], false, ["revoked"], 1, "revoked"]);
  kit.pass(lastWordsMs);
  assert.equal(kit.closes.length, 1);
  // One that is gone before the answer.
  const gone = await revokeKit(t), page = gone.tab(1);
  gone.of.failing.add("permit").add("database");
  const held = gone.of.hold();
  await gone.ask(page);
  page.over();
  held.release();
  await gone.of.idle();
  assert.deepEqual([results(page), page.ends, gone.of.state.open], [[], [], false]);
});

test("a stop answers with what is known, and the link is left to whoever stops it", async t => {
  const kit = await revokeKit(t), { of } = kit;
  of.failing.add("permit").add("database");
  const held = of.hold(), tab = kit.tab(1), request = await kit.ask(tab, { freeze: true });
  assert.deepEqual(results(tab), []);
  kit.stop();
  const stopping = kit.browsers.stop();
  await turn();
  assert.deepEqual([results(tab), tab.ends], [[result(request, false, true)], ["revoked"]]);
  held.release();
  await of.pass(3_000);
  await stopping;
  kit.pass(20_000);
  assert.deepEqual([kit.closes, kit.waiting.size], [[], 0]);
});

test("the link stays when access was given back before the last words were out", async t => {
  const kit = await revokeKit(t), { of } = kit;
  await kit.ask(kit.tab(1));
  await of.idle();
  assert.deepEqual(await of.state.letBackIn([id(1)]), { ok: true });
  kit.pass(lastWordsMs);
  assert.deepEqual([kit.closes, of.state.open], [[], true]);
  assert.notEqual(kit.tab(1).page, null);
});

// The freeze, with the real ledger and the real task service.
function work(t: TestContext) {
  const real = workspace(t);
  const frozen = () => real.db.prepare("SELECT frozen FROM task_policy").get()!.frozen !== 0;
  const thaw = async () => { assert.equal((await real.submit({ kind: "freeze", enabled: false, policyVersion: real.policy() })).status, "confirmed"); };
  const make = (epoch: () => number) => createFreezeAll({ submit: (input, origin) => real.actions.submit(input, origin), epoch, frozen });
  return { real, frozen, thaw, make };
}

test("work is frozen each time that it is asked for anew, and said to be only when it is", async t => {
  const { real, frozen, thaw, make } = work(t);
  let freezeAll!: ReturnType<typeof make>;
  const kit = await revokeKit(t, (browser, request) => freezeAll(browser, request)), { of } = kit;
  const start = () => { freezeAll = make(() => of.state.epoch); };
  start();
  for (const place of places) of.failing.add(place);
  const first = kit.tab(1), other = kit.tab(1);
  const request = await kit.ask(first, { freeze: true });
  assert.deepEqual([results(first), other.ends, frozen()], [[result(request, false, true)], ["revoked"], true]);
  const [entry] = real.actions.audit(null, 1);
  assert.match(entry!.operationId, new RegExp(`^relay:revoke-2-[a-f0-9]{32}-${request}$`));
  assert.deepEqual([entry!.kind, entry!.detail.enabled, entry!.origin], ["freeze", true, { transport: "relay", session: phoneId }]);
  // Nobody saved the revoke. After a restart it is there again, and so is the page with the same request.
  for (const again of [request, newRequest()]) {
    await thaw();
    await kit.restart();
    if (!of.state.open) assert.deepEqual(await of.state.letBackIn([id(1), id(2)]), { ok: true });
    start();
    const tab = kit.tab(1);
    // Let back in, it has to sign in first.
    if (tab.last("account")!.state === "locked") await kit.prove(tab);
    await kit.ask(tab, { freeze: true, request: again });
    assert.deepEqual([results(tab), frozen()], [[result(again, true, true)], true]);
    await of.idle();
  }
  // Twice in one run with one request: it freezes once, and the second answer tells the truth.
  await thaw();
  assert.deepEqual(await of.state.letBackIn([id(1)]), { ok: true });
  const count = real.actions.audit(null, 50).length, fixed = createFreezeAll({ submit: (input, origin) => real.actions.submit(input, origin), epoch: () => 9, frozen, run: "ab".repeat(16) });
  assert.deepEqual([await fixed(phoneId, request), await fixed(phoneId, request)], [{ frozen: true }, { frozen: true }]);
  assert.equal(real.actions.audit(null, 50).length, count + 1);
  await thaw();
  assert.deepEqual([await fixed(phoneId, request), frozen()], [{ frozen: false }, false]);
  assert.deepEqual([await fixed(laptopId, newRequest()), frozen()], [{ frozen: true }, true]);
});

test("whoever has the freeze can only freeze, whatever they give it", async t => {
  const { real, frozen, thaw, make } = work(t);
  const freezeAll = make(() => 3), before = real.stored();
  const values = ["", "x", "../x", id(1) + " ", id(1).toUpperCase().replace(/0/g, "A"), `${id(1)}","enabled":false,"x":"`, null, undefined, 7, {}, [id(1)], { toString: () => id(1) }] as string[];
  for (const value of values) {
    assert.deepEqual(await freezeAll(value, newRequest()), { frozen: false }, typeof value);
    assert.deepEqual(await freezeAll(id(1), value), { frozen: false }, typeof value);
  }
  assert.deepEqual([frozen(), real.stored() === before], [false, true]);
  // While work is frozen no value lifts it.
  assert.deepEqual(await freezeAll(id(1), newRequest()), { frozen: true });
  for (const value of values) await (freezeAll as (...given: unknown[]) => Promise<unknown>)(value, value, { enabled: false }, false);
  assert.equal(frozen(), true);
  assert.ok(real.actions.audit(null, 50).every(({ kind, detail }) => kind !== "freeze" || detail.enabled === true));
  // A confirmed action is no freeze when the work, or what has to follow it, says otherwise.
  const said: string[] = [];
  const half = createFreezeAll({ submit: async (input, origin) => { said.push((await real.actions.submit(input, origin)).status); }, epoch: () => 1, frozen: () => false });
  assert.deepEqual([await half(id(1), newRequest()), said, frozen()], [{ frozen: false }, ["confirmed"], true]);
  // An action layer or a state that throws is no freeze.
  const broken = () => { throw Error("SECRET"); };
  assert.deepEqual(await createFreezeAll({ submit: broken, epoch: () => 1, frozen: () => false })(id(1), id(2)), { frozen: false });
  assert.deepEqual(await createFreezeAll({ submit: async () => ({ status: "confirmed" }), epoch: () => 1, frozen: broken })(id(1), id(2)), { frozen: false });
  // The longest name still fits the ledger. While everything is frozen it would leave no row.
  await thaw();
  assert.deepEqual(await make(() => 2 ** 48)(id(1), newRequest()), { frozen: true });
  assert.match(real.actions.audit(null, 1)[0]!.operationId, /^relay:revoke-281474976710656-/);
});

test("the action of the freeze is written in one file, and the remote folder does not know it", () => {
  const text = fs.readFileSync("src/dashboard/actions/freeze-all.ts", "utf8");
  assert.equal(text.match(/submit\(\{/g)?.length, 1);
  assert.match(text, /kind: "freeze", enabled: true,/);
  assert.doesNotMatch(text, /enabled: false/);
  const folder = "src/dashboard/remote/", files = fs.readdirSync(folder, { recursive: true, encoding: "utf8" }).filter(name => name.endsWith(".ts"));
  assert.ok(files.includes("revoke.ts") && files.includes("state.ts"));
  for (const name of files) {
    const source = fs.readFileSync(folder + name, "utf8");
    assert.doesNotMatch(source, /freeze-all|["'`]freeze["'`]|enabled: /, name);
    // Only the pages hand an action on, and it is the one that came with the frame.
    assert.equal(source.match(/submit/g)?.length ?? 0, name === "browsers.ts" ? 1 : 0, name);
  }
});
