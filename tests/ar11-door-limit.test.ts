// #50. How many actions without a proof of their own may come from remote browsers, and that the same
// value again ends no approval. The numbers are those of the product. The clocks, chats, relay and
// passkeys are simulated.
import "./no-store.js";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import type { Outcome } from "../dashboard/src/contracts.js";
import type { ActionOrigin } from "../dashboard/src/live/contracts/service.js";
import { changedMeanwhile } from "../dashboard/src/shared/remote-role.js";
import { openLedger } from "../src/dashboard/actions/ledger.js";
import { createAccess, freeActions, tooOften, type DoorOptions, type FreeActions } from "../src/dashboard/host/access.js";
import { defaults } from "../src/dashboard/host/index.js";
import type { Covering, Proof } from "../src/dashboard/host/requests.js";
import type { Session } from "../src/dashboard/host/sessions.js";
import { mostBrowsers } from "../src/dashboard/remote/state.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { actionDouble, stateDouble } from "./ar4-host-support.js";
import { action, joinedKit, turn, type JoinedKit, type Line } from "./ar11-joined-kit.js";
import { doors, follow, slow } from "./ar11-remote-view-kit.js";
import { chat } from "./ar12-text-kit.js";

const { browser: one, together } = freeActions;
const own = tooOften.browser, all = tooOften.together;
const allowed = (n: number) => Array.from({ length: n }, () => 200);
const proof = Object.freeze({ method: "passkey", at: 1 }) as Proof;
const covering = Object.freeze({ method: "passkey", at: 1, covering: true }) as Covering;
const freeze = { kind: "freeze", enabled: true }, resume = { kind: "freeze", enabled: false };

// The door of the host with doubles behind it. The steady clock says what the test says.
function rig(t: TestContext, options: { free?: FreeActions; mayAct?: DoorOptions["mayAct"] } = {}) {
  const at = { steady: 1_000, wall: 1_700_000_000_000 };
  const state = stateDouble(() => at.wall), actions = actionDouble(state);
  const reached: { input: unknown; origin: ActionOrigin }[] = [], rule: unknown[] = [];
  const { submit } = actions.provider;
  actions.provider.submit = (input, origin) => { reached.push({ input, origin }); return submit(input, origin); };
  const access = createAccess({ state: state.provider, actions: actions.provider, clock: () => at.wall, steady: () => at.steady,
    timers: { set: () => 0, clear() {} }, bounds: defaults, ...options.free && { free: options.free } });
  t.after(() => access.stop());
  const door = access.relay({ mayAct(...given) { rule.push(given[0]); return options.mayAct?.(...given) ?? true; }, why: () => null, history: true,
    sent: { view: view => view, page: page => page, answer: outcome => outcome, search: true } });
  const begin = (id: string) => { const session = door.begin({ id, expires: at.wall + 3_600_000 }); assert.ok(session, id); return session; };
  let n = 0;
  const act = (session: Session, body: object = { kind: "tier" }, given: Proof | Covering | null = null) =>
    door.submit(session, { value: { operationId: `relay:l${++n}`, ...body } }, () => {}, given);
  const times = async (count: number, session: Session, body?: object, given?: Proof | Covering | null) => {
    const statuses: number[] = [];
    for (let i = 0; i < count; i++) statuses.push((await act(session, body, given)).status);
    return statuses;
  };
  return { at, access, door, begin, act, times, reached, rule };
}

test("the numbers stand in one place, and one browser cannot use up all", () => {
  assert.deepEqual(freeActions, { browser: { atOnce: 20, everyMs: 6_000 }, together: { atOnce: 30, everyMs: 3_000 } });
  assert.ok(one.atOnce < together.atOnce && one.everyMs > together.everyMs);
  // As many entries as browsers that can be enrolled.
  assert.equal(defaults.relaySessions, mostBrowsers);
  for (const [name, value] of Object.entries({ freeActions, one, together, tooOften, own, ownBody: own.body, all, allBody: all.body })) assert.ok(Object.isFrozen(value), name);
});

test("nothing in the product gives the door other numbers", () => {
  const root = resolve(import.meta.dirname, "../.."), access = join("src", "dashboard", "host", "access.ts"), index = join("src", "dashboard", "host", "index.ts");
  const files = ["src", join("dashboard", "src")].flatMap(folder => readdirSync(join(root, folder), { recursive: true, encoding: "utf8" })
    .filter(file => /\.[cm]?[jt]sx?$/.test(file)).map(file => join(folder, file)));
  assert.ok(files.length > 50);
  const text = (file: string) => readFileSync(join(root, file), "utf8");
  // One place makes the door, with these options and no other. The host spreads nothing into them.
  assert.deepEqual(files.filter(file => /\bcreateAccess\b/.test(text(file))), [access, join("src", "dashboard", "host", "api.ts"), index]);
  // By its name alone, so nobody can call it by another one. The rest is the import and the type of what it gives.
  const uses = files.flatMap(file => text(file).match(/.*\bcreateAccess\b(?!>)/g)?.map(use => use.trim()) ?? []);
  assert.deepEqual(uses, ["export function createAccess", "import type { createAccess", "import { createAccess", "made = createAccess"]);
  assert.deepEqual(text(index).match(/createAccess\(\{[^}]*\}\)/g)!.map(call => call.replace(/\s+/g, " ")),
    ["createAccess({ state, actions: options.actions, clock, timers, bounds, steady: options.steady ?? (() => performance.now()) })"]);
  assert.deepEqual(files.filter(file => /\b(freeActions|FreeActions|createAllowance)\b/.test(text(file))), [access]);
  // The option is read in one place, and nothing of the environment or of a file is.
  assert.deepEqual(text(access).match(/.*\bfree\b(?! ).*|.*\bfree = .*/g)!.map(line => line.trim()),
    ["free?: FreeActions;", "const { state, actions, clock, steady, timers, bounds, free = freeActions } = options;",
      "const allowance = transport === \"local\" ? null : createAllowance(free, steady, bounds.relaySessions, id => sessions.isIn(transport, id));"]);
  assert.doesNotMatch(text(access), /process\.|node:fs|import\(/);
  assert.ok(!("free" in defaults));
});

test("one more than a browser may send does nothing, asks no rule and tells no other page", async t => {
  const { at, door, begin, act, times, reached, rule } = rig(t), phone = begin("phone");
  const page = follow(door, phone), other = follow(door, begin("tablet"));
  assert.deepEqual(await times(one.atOnce, phone), allowed(one.atOnce));
  const before = [reached.length, rule.length, other.raw.length];
  assert.deepEqual(await act(phone), own);
  assert.deepEqual(await page.act('{"kind":"tier"}'), own);
  assert.deepEqual([reached.length, rule.length, other.raw.length], before);
  assert.deepEqual([page.ended, other.ended], [[], []]);
  assert.deepEqual(own, { status: 429, body: { status: "denied", code: "failed",
    message: "This browser sent many actions in a short time. This attempt did nothing. Wait a moment, then try again. Freeze all still works." } });
  // One comes back, and only when its time is over.
  at.steady += one.everyMs - 1;
  assert.deepEqual(await act(phone), own);
  at.steady += 1;
  assert.deepEqual(await times(2, phone), [200, 429]);
  // No more is saved up than fits.
  at.steady += 5 * one.atOnce * one.everyMs;
  assert.deepEqual(await times(one.atOnce + 1, phone), [...allowed(one.atOnce), 429]);
});

test("another tab, a new connection and a new sign-in bring no new allowance", async t => {
  const { door, begin, times } = rig(t), phone = begin("phone"), page = follow(door, phone);
  assert.deepEqual(await times(one.atOnce, phone), allowed(one.atOnce));
  assert.deepEqual(await follow(door, phone).act('{"kind":"tier"}'), own);
  page.line.closed();
  assert.deepEqual(await follow(door, phone).act('{"kind":"tier"}'), own);
  door.end(phone);
  assert.deepEqual(await times(2, phone), [401, 401]);
  const again = begin("phone");
  assert.notEqual(again, phone);
  assert.deepEqual(await times(1, again), [429]);
  assert.deepEqual(await times(1, begin("tablet")), [200]);
});

test("a session that is over is told so and takes nothing", async t => {
  const { begin, door, times } = rig(t), phone = begin("phone");
  door.end(phone);
  assert.deepEqual(await times(30, phone), Array.from({ length: 30 }, () => 401));
  assert.deepEqual(await times(one.atOnce + 1, begin("phone")), [...allowed(one.atOnce), 429]);
});

test("all browsers together have one allowance, and who is refused by one of the two pays into neither", async t => {
  const { at, begin, act, times } = rig(t), [phone, tablet, laptop] = [begin("phone"), begin("tablet"), begin("laptop")];
  const rest = together.atOnce - one.atOnce;
  assert.deepEqual(await times(one.atOnce + 5, phone), [...allowed(one.atOnce), 429, 429, 429, 429, 429]);
  assert.deepEqual(await times(rest, tablet), allowed(rest));
  assert.deepEqual([await act(tablet), await act(tablet), await act(tablet), await act(laptop)], [all, all, all, all]);
  assert.match(JSON.stringify(all.body), /"Your remote browsers sent many actions in a short time\. This attempt did nothing\. Wait a moment, then try again\. Freeze all still works\."/);
  // Its own is told first.
  assert.deepEqual(await act(phone), own);
  // The tablet has what it had not used and more, so the common one is what holds it.
  at.steady += 5 * together.everyMs;
  assert.deepEqual([await times(5, tablet), await act(tablet)], [allowed(5), all]);
});

test("with both empty a freeze, an action with its own proof and the page at the machine go on", async t => {
  const { access, begin, times, act, reached } = rig(t), phone = begin("phone"), tablet = begin("tablet"), laptop = begin("laptop");
  await times(one.atOnce, phone);
  await times(together.atOnce - one.atOnce, tablet);
  assert.deepEqual(await act(laptop), all);
  for (const session of [phone, tablet, laptop]) {
    assert.deepEqual(await times(30, session, freeze), allowed(30));
    assert.deepEqual(await times(30, session, { kind: "tier" }, proof), allowed(30));
  }
  const ran = reached.length;
  // Only the freeze of everything is let through, and neither of the two gave anything back.
  for (const body of [{ kind: "tier" }, resume, { kind: "freeze", enabled: "true" }, { kind: "freeze" }, { kind: "pause", paused: true }, { kind: "revoke" }]) {
    assert.deepEqual([await act(phone, body), await act(laptop, body)], [own, all], JSON.stringify(body));
  }
  assert.equal(reached.length, ran);
  const local = access.local(() => true), home = access.exchange(access.mint())!.session;
  for (let i = 0; i < 100; i++) assert.equal((await local.submit(home, { value: { kind: "tier" } }, () => {}, null)).status, 200);
  assert.deepEqual(await act(phone), own);
});

test("a freeze and an action with its own proof take nothing", async t => {
  const { begin, times } = rig(t), phone = begin("phone");
  await times(30, phone, freeze);
  await times(30, phone, undefined, proof);
  assert.deepEqual(await times(one.atOnce + 1, phone), [...allowed(one.atOnce), 429]);
  const rest = together.atOnce - one.atOnce;
  assert.deepEqual(await times(rest + 1, begin("tablet")), [...allowed(rest), 429]);
});

test("what an earlier proof covers, what is refused, what cannot be read and what comes before the first view count", async t => {
  type Rig = ReturnType<typeof rig>;
  const refuses = () => rig(t, { mayAct: () => false });
  const ways: [string, Rig, (it: Rig, session: Session) => ReturnType<Rig["act"]>][] = [
    ["covered", rig(t), (it, session) => it.act(session, undefined, covering)],
    ["refused", refuses(), (it, session) => it.act(session)],
    ["no proof but a text", refuses(), (it, session) => it.act(session, undefined, "proof" as never)],
    ["no object", rig(t), (it, session) => it.door.submit(session, { value: 7 }, () => {}, null)],
    ["no JSON", rig(t), (it, session) => it.door.submit(session, { status: 400 }, () => {}, null)]
  ];
  for (const [what, it, send] of ways) {
    const phone = it.begin("phone");
    for (let i = 0; i < one.atOnce; i++) assert.notEqual((await send(it, phone)).status, 429, what);
    const asked = it.rule.length;
    assert.deepEqual([await send(it, phone), await it.act(phone)], [own, own], what);
    assert.equal(it.rule.length, asked, what);
  }
  const it = rig(t), early = follow(it.door, it.begin("phone"), false);
  for (let i = 0; i < one.atOnce; i++) assert.equal((await early.act('{"kind":"tier"}')).status, 200);
  assert.deepEqual(await early.act('{"kind":"tier"}'), own);
  assert.equal((await early.act(JSON.stringify(freeze))).status, 200);
});

test("a clock that goes back, stands still or gives no number adds nothing and stops nothing", async t => {
  const { at, begin, act, times } = rig(t), phone = begin("phone"), start = at.steady;
  await times(one.atOnce, phone);
  // Sessions count with the same clock, so the host can take this one for over meanwhile.
  for (const now of [start, start - 1e9, NaN, start, -Infinity, start, undefined as never, start]) {
    at.steady = now;
    assert.ok([401, 429].includes((await act(phone)).status), String(now));
  }
  assert.deepEqual(await act(phone), own);
  // No number at one single question, wherever it falls: also right after the session was found to hold.
  for (const none of [NaN, Infinity, undefined as never]) for (let gap = 1; gap <= 8; gap++) {
    let asked = 0;
    Object.defineProperty(at, "steady", { configurable: true, get: () => ++asked === gap ? none : start });
    assert.ok([401, 429].includes((await act(phone)).status), `${none} ${gap}`);
  }
  Object.defineProperty(at, "steady", { configurable: true, writable: true, value: start });
  assert.deepEqual(await act(phone), own);
  // Back and forth over the same time counts once.
  for (let i = 0; i < 20; i++) {
    at.steady = start + (i % 2 ? one.everyMs - 1 : 0);
    assert.deepEqual(await times(1, phone), [429]);
  }
  at.steady = start + one.everyMs;
  assert.deepEqual(await times(2, phone), [200, 429]);
});

test("there are never more entries than browsers that can be enrolled, and one with a session keeps its own", async t => {
  const it = rig(t, { free: { browser: one, together: { atOnce: 10_000, everyMs: 1 } } });
  const names = Array.from({ length: mostBrowsers }, (_, i) => `b${i}`), sessions = names.map(it.begin);
  for (const session of sessions) await it.times(one.atOnce, session);
  // All but the last are signed out. One was removed, and another one came for it.
  for (const session of sessions.slice(0, -1)) it.door.end(session);
  const last = sessions.at(-1)!;
  assert.deepEqual(await it.times(1, it.begin("new")), [200]);
  assert.deepEqual(await it.act(last), own);
  // The first had made room, and the second makes room for it now.
  assert.deepEqual(await it.times(1, it.begin(names[0]!)), [200]);
  assert.deepEqual(await it.times(1, it.begin(names[2]!)), [429]);
  assert.deepEqual(await it.act(last), own);
  it.at.steady += one.atOnce * one.everyMs;
  assert.deepEqual(await it.times(one.atOnce + 1, last), [...allowed(one.atOnce), 429]);
});

test("of 400 browsers that came and went eight entries are left, and one that is signed in keeps its own", async t => {
  const it = rig(t, { free: { browser: one, together: { atOnce: 100_000, everyMs: 1 } } }), home = it.begin("home");
  await it.times(one.atOnce, home);
  const names = Array.from({ length: 400 }, (_, i) => `b${i}`);
  // Whether the first try of a new sign-in goes on. Then it takes what is left.
  const visit = async (name: string, count: number) => {
    const session = it.begin(name), statuses = await it.times(count, session);
    it.door.end(session);
    return statuses[0]!;
  };
  for (const name of names) assert.equal(await visit(name, one.atOnce), 200);
  const known: string[] = [];
  for (const name of names.toReversed()) if (await visit(name, 1) === 429) known.push(name);
  assert.deepEqual(known, names.slice(1 - mostBrowsers).reverse());
  assert.deepEqual(await it.act(home), own);
});

// Eight entries, all with something taken, and the common allowance is empty. The first browser has two left.
async function crowded(t: TestContext) {
  const it = rig(t), names = Array.from({ length: mostBrowsers }, (_, i) => `b${i}`), sessions = names.map(it.begin);
  assert.deepEqual(await it.times(one.atOnce - 2, sessions[0]!), allowed(one.atOnce - 2));
  const others = sessions.slice(1), rest = together.atOnce - one.atOnce + 2;
  assert.ok(rest >= others.length);
  for (let i = 0; i < rest; i++) assert.deepEqual(await it.times(1, others[i % others.length]!), [200]);
  assert.deepEqual(await it.act(sessions[1]!), all);
  // How many of its tries go on in two minutes, one a second.
  const count = async (session: Session) => {
    let went = 0;
    for (let i = 0; i < 120; i++) {
      it.at.steady += 1_000;
      if ((await it.act(session)).status === 200) went++;
    }
    return went;
  };
  return { ...it, sessions, count };
}

test("a refused action of a ninth browser gives nobody anything back", async t => {
  const plain = await crowded(t), alone = await plain.count(plain.sessions[0]!), it = await crowded(t);
  // The two that were left and what comes back in two minutes.
  assert.equal(alone, 2 + 120_000 / one.everyMs);
  it.door.end(it.sessions[0]!);
  const ninth = it.begin("ninth");
  assert.deepEqual(await it.act(ninth), all);
  it.door.end(ninth);
  assert.equal(await it.count(it.begin("b0")), alone);
});

test("a browser that signed out and in again keeps its entry while another one makes room", async t => {
  const it = rig(t, { free: { browser: one, together: { atOnce: 10_000, everyMs: 1 } } });
  const names = Array.from({ length: mostBrowsers }, (_, i) => `b${i}`), sessions = names.map(it.begin);
  // The first has more left than the last, and both sign out. Only the first comes back, and it is silent then.
  for (const [i, session] of sessions.entries()) await it.times(i === 0 ? one.atOnce - 5 : one.atOnce, session);
  it.door.end(sessions[0]!);
  it.door.end(sessions.at(-1)!);
  const again = it.begin("b0");
  assert.deepEqual(await it.times(1, it.begin("ninth")), [200]);
  assert.deepEqual(await it.times(6, again), [...allowed(5), 429]);
});

// The assembled service with a page of a remote browser that follows it.
async function studio(t: TestContext) {
  const f = await assembled(t), moss = await chat(f), lead = await chat(f), work = await chat(f);
  const leadId = await f.start(lead, "Fable", "orchestrator"), builderId = await f.start(work, "Sable", "builder"), mossId = await f.start(moss, "Moss", "reviewer");
  const far = await doors(t, f), page = follow(far.door, far.session);
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
  t.after(() => db.close());
  let n = 0;
  // From a remote browser, behind the door. The allowance has its own tests above.
  const afar = async (body: object, policyVersion = f.view().policyVersion) => confirmed(await f.app.actions.submit(
    { operationId: `relay:d${++n}`, expectedVersion: 1, policyVersion, ...body }, { transport: "relay", session: "phone" }) as Outcome);
  const rows = (kind: string) => Number(db.prepare("SELECT count(*) AS n FROM dash_actions WHERE kind = ?").get(kind)!.n);
  // A task whose assignment waits for the operator.
  async function gated() {
    confirmed(await f.submit({ kind: "tier", agentId: leadId, tier: "A", confirmed: false }));
    const id = await f.create({ work: "push" });
    const gate = () => f.view().approvals.find(item => item.taskId === id);
    const approve = () => f.operate("decide", id, { approvalId: gate()!.id, approved: true, note: "Yes" });
    assert.ok(gate());
    return { id, waits: () => !!gate(), approve };
  }
  return { f, leadId, builderId, mossId, page, afar, rows, gated, frozen: () => f.view().frozen, policy: () => f.view().policyVersion };
}

test("the same tier 100 times from afar ends no approval and no open dialog, and a lower one does", slow, async t => {
  const { f, mossId, page, afar, rows, policy, gated } = await studio(t), { waits, approve } = await gated();
  confirmed(await approve());
  assert.equal(waits(), false);
  const tier = (tier: string) => ({ kind: "tier", agentId: mossId, tier, confirmed: false });
  const marked = () => f.agent("Moss").tierFromAfar;
  assert.equal(marked(), false);
  // It chose nothing, so the machine goes on saying that the tier was chosen there.
  assert.equal((await afar(tier("B"))).summary, "The agent works at tier B already. Nothing changed.");
  assert.equal(marked(), false);
  const seen = policy(), frames = page.raw.length, written = rows("tier"), { version } = f.view();
  for (let i = 0; i < 100; i++) await afar(tier("B"));
  assert.deepEqual([policy(), page.raw.length, rows("tier"), f.view().version, marked(), waits()], [seen, frames, written + 100, version, false, false]);
  // A dialog that was open at the machine all the while.
  const { status } = await f.app.actions.submit({ operationId: "op-dialog", expectedVersion: 1, policyVersion: seen, kind: "chain", limit: 7 }, { transport: "local", session: "page" });
  assert.equal(status, "confirmed");
  await afar(tier("A"));
  assert.deepEqual([policy(), waits(), marked()], [seen + 1, true, true]);
  // One that sets nothing takes the mark of the one before it away as little.
  await afar(tier("A"));
  assert.deepEqual([policy(), marked()], [seen + 1, true]);
  // At the machine it is as before.
  confirmed(await f.submit(tier("A")));
  assert.deepEqual([policy(), marked()], [seen + 2, false]);
  // Out of date: refused before the tier is looked at. Whoever sent it chose from a view of other rules.
  const old = await f.app.actions.submit({ operationId: "relay:old", expectedVersion: 1, policyVersion: seen, ...tier("A") }, { transport: "relay", session: "phone" });
  assert.equal(old.status === "denied" && old.code, "stale");
  assert.deepEqual([policy(), marked()], [seen + 2, false]);
});

test("tier C that was set at the machine is not marked by the same tier from afar", slow, async t => {
  const { f, mossId, afar } = await studio(t), tier = { kind: "tier", agentId: mossId, tier: "C", confirmed: true };
  confirmed(await f.submit(tier));
  await afar(tier);
  assert.deepEqual([f.agent("Moss").tier, f.agent("Moss").tierFromAfar], ["C", false]);
});

test("the newest tier that was really set is read by its index, however many set nothing", t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const ledger = openLedger(db), asked = t.mock.method(db, "prepare");
  ledger.lastTiers(["a"]);
  const sql = String(asked.mock.calls[0]!.arguments[0]);
  asked.mock.restore();
  const plan = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all("[]").map(row => String(row.detail));
  assert.ok(plan.some(line => /^SEARCH dash_actions USING (COVERING )?INDEX dash_actions_tier_set \(target=\? AND <expr>=\?\)$/.test(line)), plan.join("\n"));
  assert.ok(!plan.join().includes("TEMP B-TREE"), plan.join("\n"));
});

test("the same role communication limit from afar changes no rules, and a stricter one does", slow, async t => {
  const { f, page, afar, rows, policy } = await studio(t), route = (tier: string) => ({ kind: "route", from: "builder", to: "reviewer", tier });
  confirmed(await f.submit(route("B")));
  const seen = policy(), frames = page.raw.length, written = rows("route");
  for (let i = 0; i < 20; i++) assert.match((await afar(route("B"))).summary, /is tier B already\. Nothing changed\.$/);
  assert.deepEqual([policy(), page.raw.length, rows("route")], [seen, frames, written + 20]);
  // The other direction has none, so this is a new one.
  await afar({ kind: "route", from: "reviewer", to: "builder", tier: "B" });
  assert.equal(policy(), seen + 1);
  await afar(route("A"));
  assert.deepEqual([policy(), f.view().routes.find(rule => rule.from === "builder")?.tier], [seen + 2, "A"]);
  // One that is out of date is refused as before, also with the same value.
  const old = await f.app.actions.submit({ operationId: "relay:old", expectedVersion: 1, policyVersion: seen, ...route("A") }, { transport: "relay", session: "phone" });
  assert.equal(old.status === "denied" && old.code, "stale");
  confirmed(await f.submit(route("A")));
  assert.equal(policy(), seen + 3);
});

test("a freeze from afar while everything is frozen leaves no row and changes no rules, and the messages still hear it", slow, async t => {
  const { f, page, afar, rows, frozen, policy } = await studio(t), before = policy();
  assert.match((await afar(freeze)).summary, /^Froze all new work/);
  assert.deepEqual([frozen(), policy(), rows("freeze")], [true, before + 1, 1]);
  const frames = page.raw.length, told = t.mock.method(f.app.messages, "freeze");
  // Also with a version that is long out of date.
  for (let i = 0; i < 20; i++) assert.equal((await afar(freeze, 1)).summary, "Everything is frozen already. Nothing changed.");
  assert.deepEqual([frozen(), policy(), rows("freeze"), page.raw.length, told.mock.callCount(), told.mock.calls.every(call => call.arguments[0] === true)],
    [true, before + 1, 1, frames, 20, true]);
  told.mock.mockImplementation(() => { throw Error("SECRET"); });
  assert.equal((await afar(freeze)).summary, "Everything is frozen already. Nothing changed. The message service did not follow. Check Messages.");
  told.mock.restore();
  confirmed(await f.submit(resume));
  assert.deepEqual([frozen(), policy()], [false, before + 2]);
  assert.match((await afar(freeze)).summary, /^Froze all new work/);
  assert.deepEqual([frozen(), policy(), rows("freeze")], [true, before + 3, 3]);
});

test("a second freeze at the machine writes its row and raises the version, and a dialog that was open before it is out of date", slow, async t => {
  const { f, rows, frozen, policy, gated } = await studio(t), { id, waits, approve } = await gated();
  confirmed(await approve());
  assert.equal(waits(), false);
  confirmed(await f.submit(freeze));
  // The first freeze ends the approval that was given before it.
  assert.deepEqual([frozen(), waits()], [true, true]);
  // While everything is frozen none can be given, so a second freeze has none to end.
  const refused = await approve();
  assert.equal(refused.status === "denied" && refused.code, "frozen");
  const old = policy(), written = rows("freeze");
  assert.match(confirmed(await f.submit(freeze)).summary, /^Froze all new work/);
  assert.deepEqual([policy(), rows("freeze"), waits()], [old + 1, written + 1, true]);
  const late = await f.app.actions.submit({ operationId: "op-late", expectedVersion: 1, policyVersion: old, ...resume }, { transport: "local", session: "page" });
  assert.equal(late.status === "denied" && late.code, "stale");
  const version = policy();
  assert.deepEqual([frozen(), version], [true, old + 1]);
  // Resuming raises the version by itself, and the approval is asked for again.
  confirmed(await f.submit(resume));
  assert.deepEqual([policy(), frozen(), waits()], [version + 1, false, true]);
  const early = await f.operate("deliver", id);
  assert.equal(early.status === "denied" && early.code, "approval_required");
  confirmed(await approve());
  confirmed(await f.operate("deliver", id));
});

// Both allowances empty in the joined service, which runs on the real steady clock.
async function emptied(t: TestContext) {
  const it = await joinedKit(t);
  await it.on();
  const phones = [await it.enrol("Phone"), await it.enrol("Tablet")], pages = [await it.visit(phones[0]!), await it.visit(phones[1]!)];
  const ids = new Map<Line, number>();
  const say = async (page: Line, body: object) => {
    const id = (ids.get(page) ?? 0) + 1, reply = () => page.frames().find(frame => frame.type === "reply" && frame.id === id);
    ids.set(page, id);
    page.say({ type: "intent", id, body: action({ policyVersion: it.app.state.snapshot().policyVersion, ...body }) });
    for (let i = 0; i < 50 && !reply(); i++) await turn();
    return reply()?.status as number | undefined;
  };
  const off = { kind: "wake_all", enabled: false };
  // All of them take a fraction of the 3 seconds after which one more may come.
  for (let i = 0; i < one.atOnce; i++) assert.equal(await say(pages[0]!, off), 200);
  assert.equal(await say(pages[0]!, off), 429);
  for (let i = one.atOnce; i < together.atOnce; i++) assert.equal(await say(pages[1]!, off), 200);
  assert.equal(await say(pages[1]!, off), 429);
  return { it, phones, pages, say };
}
const isFrozen = (it: JoinedKit) => it.app.state.snapshot().frozen;

test("with both allowances empty a freeze ends every time after a proof again, and a covered action waits", slow, async t => {
  const { it, pages, say } = await emptied(t), [page, other] = pages as [Line, Line];
  const windows = () => it.app.remoteAccess!.windows.list().length, now = () => it.app.state.snapshot().policyVersion;
  assert.equal(await say(page, freeze), 200);
  // Its own proof takes nothing, and it begins the time in which it covers others.
  await other.prove(action({ ...resume, policyVersion: now() }));
  assert.deepEqual([isFrozen(it), windows()], [false, 1]);
  const covered = await other.covered(other.last("window")!.value as string, action({ ...resume, policyVersion: now() }), now());
  assert.deepEqual([covered.status, covered.body], [429, all.body]);
  confirmed(await it.local(freeze) as Outcome);
  assert.deepEqual([isFrozen(it), windows()], [true, 0]);
  // A time that begins while everything is frozen is ended by the next freeze, which changes nothing else.
  const client = await chat(it as never);
  confirmed(await it.local({ kind: "grant", clientId: client.fingerprint, name: "Iris", role: "reviewer", tier: "B", confirmed: false, durationMs: 7_200_000 }) as Outcome);
  const { id: agentId } = it.app.state.snapshot().agents.find(({ name }) => name === "Iris")!;
  await other.prove(action({ kind: "pause", agentId, paused: false, policyVersion: now() }));
  assert.equal(windows(), 1);
  const policy = now();
  assert.equal(await say(page, freeze), 200);
  assert.deepEqual([windows(), now(), isFrozen(it)], [0, policy, true]);
  await client.leave();
});

test("every freeze ends the requests for a proof of an action, also while everything is frozen and wherever it comes from", slow, async t => {
  const it = await joinedKit(t);
  await it.on();
  const phones = [await it.enrol("Phone"), await it.enrol("Tablet")] as const, page = await it.visit(phones[0]), other = await it.visit(phones[1]);
  const now = () => it.app.state.snapshot().policyVersion;
  // The operator looks at the prompt, and meanwhile this happens.
  async function touch(body: string, meanwhile: () => unknown) {
    page.say({ type: "prove_begin", purpose: "action", body });
    const asked = page.last("prove_with")!;
    await meanwhile();
    await turn();
    const before = page.frames().length;
    page.say({ type: "prove", ref: asked.ref, passkey: page.phone.passkey.get({ challenge: page.challenge(asked, 2, body), user: page.phone.user }) });
    const came = () => page.frames().slice(before).find(({ type }) => ["refused", "outcome"].includes(type));
    for (let i = 0; i < 50 && !came(); i++) await turn();
    return came()!;
  }
  const wake = () => action({ ...resume, policyVersion: now() });
  let id = 0;
  const afar = (from: Line) => async () => {
    const mine = ++id, reply = () => from.frames().find(frame => frame.type === "reply" && frame.id === mine);
    from.say({ type: "intent", id: mine, body: action({ ...freeze, policyVersion: 1 }) });
    for (let i = 0; i < 50 && !reply(); i++) await turn();
    assert.equal(reply()?.status, 200);
  };
  const here = async () => { confirmed(await it.local(freeze) as Outcome); };
  await here();
  const ways: [string, () => Promise<void>, number][] = [["another browser", afar(other), 0], ["the same page", afar(page), 0], ["the machine", here, 1]];
  for (const [what, again, raised] of ways) {
    const version = now(), refused = await touch(wake(), again);
    assert.deepEqual([refused.type, refused.status, refused.body?.message], ["refused", 403, changedMeanwhile], what);
    assert.deepEqual([isFrozen(it), now()], [true, version + raised], what);
  }
  // A request that began after the freeze is good.
  const done = await touch(wake(), () => {});
  assert.deepEqual([done.type, done.status, isFrozen(it)], ["outcome", 200, false]);
  // A sign-in lifts nothing, so its request stays.
  page.say({ type: "sign_out" });
  await turn();
  const locked = it.enter(phones[0]);
  locked.say({ type: "prove_begin", purpose: "sign_in" });
  const asked = locked.last("prove_with")!;
  await here();
  await afar(other)();
  locked.say({ type: "prove", ref: asked.ref, passkey: locked.phone.passkey.get({ challenge: locked.challenge(asked, 1, null), user: locked.phone.user }) });
  for (let i = 0; i < 50 && !locked.last("proved"); i++) await turn();
  assert.ok(locked.last("proved"), locked.types().join());
});

test("a repeated freeze without the name of a remote browser is refused at the door, and one with it at the machine", slow, async t => {
  const it = await joinedKit(t);
  await it.on();
  const page = await it.visit(await it.enrol("Phone"));
  confirmed(await it.local(freeze) as Outcome);
  const db = new DatabaseSync(join(it.stateDirectory, "tasks.sqlite"), { readOnly: true });
  const rows = () => db.prepare("SELECT count(*) AS n FROM dash_actions").get()!.n;
  const before = [rows(), it.app.state.snapshot().policyVersion];
  let id = 0;
  for (const operationId of ["op-1", "f1", "RELAY:f1", " relay:f1", "local:f1"]) {
    const mine = ++id, reply = () => page.frames().find(frame => frame.type === "reply" && frame.id === mine);
    page.say({ type: "intent", id: mine, body: action({ ...freeze, operationId }) });
    for (let i = 0; i < 50 && !reply(); i++) await turn();
    assert.equal(reply()?.status, 403, operationId);
  }
  const mine = await it.local({ ...freeze, operationId: "relay:f1" }) as Outcome;
  assert.equal(mine.status === "denied" && mine.code, "invalid");
  assert.deepEqual([rows(), it.app.state.snapshot().policyVersion], before);
  db.close();
});

test("with both allowances empty remote access can be ended, with its freeze: signed in, and after the sign-in ended or a sign-out once it is signed in again", slow, async t => {
  for (const way of ["signed in", "ended", "signed out"] as const) {
    const { it, phones, pages } = await emptied(t);
    let page = pages[0]!;
    // Before the sign-in of the page at the machine ends too.
    const { epoch } = await it.read();
    if (way === "signed out") page.say({ type: "sign_out" });
    if (way === "ended") {
      // 30 days later. The link of the relay went meanwhile.
      it.time.advance(31 * 24 * 3_600_000);
      for (let i = 0; i < 20; i++) await turn();
      it.accept();
    }
    if (way !== "signed in") {
      page = it.enter(phones[0]!);
      assert.equal(page.last("account")?.state, "locked", way);
      // Without a sign-in it stops nothing.
      assert.equal(await page.revoke({ freeze: true, epoch }), undefined, way);
      assert.deepEqual([page.last("refused")?.status, page.over, isFrozen(it), it.app.remoteAccess!.link()], [403, false, false, "connected"], way);
      await page.prove(null);
    }
    const answer = await page.revoke({ freeze: true, epoch });
    assert.deepEqual([answer?.saved, answer?.frozen, isFrozen(it), page.bye()], [true, true, true, "revoked"], way);
    await it.stop();
  }
});

test("Revoke all with a freeze while everything is frozen is recorded whole, ends every time after a proof and leaves no row of a freeze", slow, async t => {
  const it = await joinedKit(t);
  await it.on();
  const phone = await it.enrol("Phone"), page = await it.visit(phone), now = () => it.app.state.snapshot().policyVersion;
  confirmed(await it.local(freeze) as Outcome);
  await page.prove(action({ kind: "chain_resume", waiting: 0, policyVersion: now() }));
  // That one never covers others, so this one begins the time.
  const client = await chat(it as never);
  confirmed(await it.local({ kind: "grant", clientId: client.fingerprint, name: "Iris", role: "reviewer", tier: "B", confirmed: false, durationMs: 7_200_000 }) as Outcome);
  const { id: agentId } = it.app.state.snapshot().agents.find(({ name }) => name === "Iris")!;
  await page.prove(action({ kind: "pause", agentId, paused: false, policyVersion: now() }));
  assert.equal(it.app.remoteAccess!.windows.list().length, 1);
  const db = new DatabaseSync(join(it.stateDirectory, "tasks.sqlite"), { readOnly: true });
  const rows = () => db.prepare("SELECT count(*) AS n FROM dash_actions WHERE kind = 'freeze'").get()!.n;
  const before = await it.read(), written = rows(), policy = now();
  const answer = await page.revoke({ freeze: true, epoch: before.epoch });
  assert.deepEqual([answer?.saved, answer?.frozen, page.bye()], [true, true, "revoked"]);
  const after = await it.read();
  assert.deepEqual([after.mode, after.open, after.unsaved, after.epoch > before.epoch], ["revoked", false, false, true]);
  assert.deepEqual(after.events!.filter(({ event }) => event === "revoked").length, before.events!.filter(({ event }) => event === "revoked").length + 1);
  assert.deepEqual([it.app.remoteAccess!.windows.list(), rows(), now(), isFrozen(it)], [[], written, policy, true]);
  db.close();
  await client.leave();
});
