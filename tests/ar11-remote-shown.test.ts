// #50, question 8. The switch between the two views of a remote browser: what it stores, what it
// ends, what each view lets through, and what the rule and the search make of it. The pages stand
// behind the real browsers.ts, and the texts come from the assembled service with its real stores.
import "./no-store.js";
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import type { HistoryPage, IntentBody, Outcome, TaskView, WorkspaceView } from "../dashboard/src/contracts.js";
import { limits } from "../dashboard/src/live/contracts/wire.js";
import { isCut, remoteViewSummary } from "../dashboard/src/shared/remote-parts.js";
import { factsOfView, machineOnly, moveOf, remoteNeeds, remoteRefusalOf, type Move } from "../dashboard/src/shared/remote-role.js";
import { plainSent, sentPlainView, sentView, stricterSent, type AnyRule } from "../dashboard/src/shared/remote-view.js";
import { maskMark, secretAtTheMachine } from "../dashboard/src/shared/secret.js";
import { noRemoteView, remoteViewNotFollowed } from "../src/dashboard/actions/remote-view.js";
import { MessageRefused } from "../src/dashboard/messages/index.js";
import { createRoleFacts } from "../src/dashboard/remote/role.js";
import { createShown } from "../src/dashboard/remote/shown.js";
import { viewBytes } from "../src/dashboard/state/fit.js";
import { confirmed, evidence, refused, task, workspace } from "./ar4-actions-fixture.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { intent, setup } from "./ar4-messages-doubles.js";
import { turn } from "./ar4-host-support.js";
import { device, id, keyOf, ready, world } from "./ar11-remote-kit.js";
import { freeze, signInKit, thaw, type Kit } from "./ar11-remote-sign-in-kit.js";
import { doors, follow, general, home, letters, refusal, secret, slow } from "./ar11-remote-view-kit.js";
import { joins } from "./ar12-machines-kit.js";
import { chat, type Service } from "./ar12-text-kit.js";

type Shown = ReturnType<typeof createShown>;
const both = [false, true] as const;
const setFor = (stricter: boolean) => stricter ? stricterSent : plainSent;
const json = <T>(value: T) => JSON.parse(JSON.stringify(value)) as T;
const word = (stricter: boolean) => stricter ? "to stricter" : "to plain";
// A second token of a known shape, and one that shares its beginning and nothing else.
const other = `ghp_${[...letters].reverse().join("")}`;

// As the action does it: the value in a transaction, and what follows after the commit.
function store(db: DatabaseSync, shown: Shown, stricter: boolean) {
  db.exec("BEGIN IMMEDIATE");
  shown.set(stricter);
  db.exec("COMMIT");
}
function choose(db: DatabaseSync, shown: Shown, stricter: boolean) {
  store(db, shown, stricter);
  shown.changed();
}
const memory = (t: TestContext) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => { if (db.isOpen) db.close(); });
  return db;
};
// The real pages with the real switch, which starts in this position.
async function pages(t: TestContext, stricter: boolean, more: Parameters<typeof signInKit>[1] = {}) {
  const db = memory(t), shown = createShown({ db });
  if (stricter) choose(db, shown, true);
  const kit = await signInKit(t, { ...more, more: { ...more.more, shown } });
  kit.view.change({ tasks: [{ id: "t", version: 1, title: `Use ${secret}`, instruction: "Go on", resources: [], requires: [] } as unknown as TaskView],
    clients: [{ id: "c", claims: { folder: `${home}/work`, name: secret } } as never] });
  return { kit, shown, db, choose: (next: boolean) => { choose(db, shown, next); }, store: (next: boolean) => { store(db, shown, next); } };
}
const seenBy = (kit: Kit, stricter: boolean) => json(setFor(stricter).view(kit.view.provider.snapshot()));
const open = (kit: Kit, number = 1, how: Parameters<Kit["tab"]>[1] = {}) => { const page = kit.tab(number, how); page.view(); return page; };
let commits = 0;
const commit = (kit: Kit) => { kit.view.change({ name: `Studio ${++commits}` }); };

// The assembled service with the switch on its own store. The last step joins the two.
function switchOf(t: TestContext, f: Service, stricter: boolean) {
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite")), shown = createShown({ db });
  t.after(() => db.close());
  choose(db, shown, stricter);
  return { db, shown };
}
const message = (to: string, text: string, extra: object = {}) =>
  ({ kind: "message", to: { kind: "agent", id: to }, text, taskId: null, replyTo: null, ackRequested: false, ...extra });
// Another text in the place of a stored one, as from a time in which its shape was not known.
function rewrite(db: DatabaseSync, from: string, to: string) {
  assert.equal(db.prepare("UPDATE dash_messages SET body = ? WHERE body = ?").run(to, from).changes, 1);
}
const approval = (row: TaskView) => ({ kind: "decide", approvalId: "a1", approved: true, note: "Fine.", taskId: row.id, taskVersion: row.version });

// 1 and 15. What the pages get at a change.
test("a change ends every signed-in page with its own reason, and the next one starts with a whole view in the new form", async t => {
  for (const to of both) {
    const { kit, ...of } = await pages(t, !to);
    const mine = [open(kit), open(kit), open(kit, 2)], first = seenBy(kit, !to);
    for (const page of mine) assert.deepEqual(page.last("snapshot")!.view, first);
    commit(kit);
    assert.ok(mine.every(page => page.types().at(-1) === "delta"));
    // One that has not asked for its first view yet.
    const joining = kit.tab(1), before = [...mine, joining].map(page => page.frames.length);
    of.store(to);
    // A commit before the pages are told is still in the old form.
    commit(kit);
    assert.deepEqual(mine.map(page => page.frames.length), before.slice(0, 3).map(count => count + 1));
    const old = json(mine.map(page => page.frames));
    of.shown.changed();
    commit(kit);
    for (const page of [...mine, joining]) assert.deepEqual([page.ends, page.late, page.open], [["view_changed"], 0, false], word(to));
    assert.deepEqual(mine.map(page => page.frames), old);
    joining.view();
    assert.ok(!joining.types().includes("snapshot"));
    // Nobody signs in again, and the new page follows from its own view.
    for (const number of [1, 2]) {
      const back = open(kit, number);
      assert.deepEqual(back.types().filter(type => ["snapshot", "delta"].includes(type)), ["snapshot"]);
      assert.deepEqual(back.last("snapshot")!.view, seenBy(kit, to));
      commit(kit);
      assert.equal(back.types().at(-1), "delta");
    }
    assert.notDeepEqual(seenBy(kit, to).tasks, first.tasks);
  }
});

test("a page behind a full window, one whose line fails and one that cannot be cut get nothing in the new form", async t => {
  for (const to of both) for (const how of [{ stuck: true }, { noBye: true }, { waiting: 1e9 }, { uncut: true, noBye: true }, { stuck: true, uncut: true }] as NonNullable<Parameters<Kit["tab"]>[1]>[]) {
    const { kit, ...of } = await pages(t, !to), label = `${word(to)} ${JSON.stringify(how)}`;
    // The window fills up after the first view.
    const page = open(kit, 1, { ...how, waiting: 0 }), beside = open(kit, 2);
    page.waiting = how.waiting ?? 0;
    const kept = json(page.frames), failing = how.uncut && how.noBye;
    of.store(to);
    if (failing) assert.throws(() => of.shown.changed(), /could not be ended/, label); else of.shown.changed();
    // The one that fails holds up nobody else, and the change counts.
    assert.deepEqual([beside.ends, of.shown.view()], [["view_changed"], { stricter: to }], label);
    commit(kit);
    assert.deepEqual([page.frames, page.late], [kept, 0], label);
    kit.pass(2_000);
    commit(kit);
    assert.deepEqual([page.frames, page.late, page.ends[0]], [kept, 0, "view_changed"], label);
    assert.deepEqual(open(kit, 1).last("snapshot")!.view, seenBy(kit, to), label);
  }
});

// 6. One browser that cannot be ended.
test("a session that cannot be ended stops neither the change nor the end of the others", async t => {
  let broken = false;
  const { kit, ...of } = await pages(t, false, { count: 4, doorHas: door => ({ ...door, end(session) { if (broken && session.id === id(1)) throw Error("SECRET"); door.end(session); } }) });
  const mine = [1, 2, 3, 4].map(number => open(kit, number));
  broken = true;
  of.store(true);
  assert.throws(() => of.shown.changed(), (error: Error) => !error.message.includes("SECRET"));
  commit(kit);
  for (const page of mine) assert.deepEqual([page.ends, page.late], [["view_changed"], 0]);
  assert.deepEqual(of.shown.view(), { stricter: true });
  broken = false;
  assert.deepEqual(open(kit, 2).last("snapshot")!.view, seenBy(kit, true));
});

test("when one page of a browser cannot be ended, its other page and a proof that was asked there carry out nothing", async t => {
  for (const how of ["line", "door", "both"] as const) for (const number of [1, 2]) {
    let broken = false;
    const { kit, ...of } = await pages(t, false, { doorHas: door => ({ ...door, end(session) { if (broken) throw Error("SECRET"); door.end(session); } }) });
    const stuck = open(kit, number, how !== "door" ? { noBye: true, uncut: true } : {}), beside = open(kit, number), body = thaw();
    kit.ask(beside, body);
    const answer = kit.answer(beside, body), kept = json([stuck.frames, beside.frames]);
    broken = how !== "line";
    of.store(true);
    assert.throws(() => of.shown.changed(), /could not be ended/);
    commit(kit);
    for (const page of [stuck, beside]) for (const text of [answer, { type: "intent", id: 7, body: freeze() }, { type: "history", id: 8, query: "search=a" }]) page.page!.onText(JSON.stringify(text));
    await kit.of.idle();
    kit.pass(2_000);
    assert.deepEqual([kit.acts.calls.length, kit.view.queries.length, stuck.late, beside.late], [0, 0, 0, 0], `${how} ${number}`);
    assert.deepEqual([[stuck.frames, beside.frames], stuck.ends[0], beside.ends[0]], [kept, "view_changed", "view_changed"], `${how} ${number}`);
  }
});

test("only one place can hold the pages, and it says whether one is open", async t => {
  const alone = createShown({ db: memory(t) }), heard: string[] = [];
  assert.equal(alone.hasPages(), false);
  alone.onChange(() => { heard.push("first"); }, () => true);
  assert.throws(() => { alone.onChange(() => { heard.push("second"); }, () => false); }, /already/);
  alone.changed();
  assert.deepEqual([heard, alone.hasPages()], [["first"], true]);
  const { kit, shown, choose: turnTo } = await pages(t, false);
  assert.equal(shown.hasPages(), false);
  // A locked page shows nothing, so the change does not end it.
  kit.of.state.signOut(id(2));
  assert.equal(kit.tab(2).open, true);
  assert.equal(shown.hasPages(), false);
  open(kit, 1, { stuck: true });
  assert.equal(shown.hasPages(), true);
  // Its goodbye still waits behind a full window.
  turnTo(true);
  assert.equal(shown.hasPages(), false);
});

// 6. A store that cannot be read.
test("a store that cannot be read at the change leaves the stricter view and no page", async t => {
  const { kit, ...of } = await pages(t, true), page = open(kit);
  of.store(false);
  const { prepare } = of.db;
  of.db.prepare = () => { throw Error("SECRET disk"); };
  assert.throws(() => of.shown.changed(), (error: Error) => !error.message.includes("SECRET"));
  of.db.prepare = prepare;
  assert.deepEqual([page.ends, of.shown.view(), of.shown.sent.search], [["view_changed"], { stricter: true, damaged: true }, false]);
  assert.deepEqual(open(kit).last("snapshot")!.view, seenBy(kit, true));
  // The repeat reads what was stored.
  of.shown.changed();
  assert.deepEqual([of.shown.view(), open(kit).last("snapshot")!.view], [{ stricter: false }, seenBy(kit, false)]);
});

// 2. Proofs.
test("a proof from before the change carries out nothing after it, at any turn and with an open prompt", async t => {
  for (const to of both) for (const number of [1, 2]) {
    let ran = 0, stopped = 0;
    // The touch or the password is on its way for this many turns, up to the first that finishes it.
    for (let turns = 0; turns < 60 && ran < 3; turns++) {
      const { kit, ...of } = await pages(t, !to), page = open(kit, number), body = thaw();
      kit.ask(page, body);
      page.send(kit.answer(page, body));
      for (let i = 0; i < turns; i++) await null;
      const before = kit.acts.calls.length;
      of.choose(to);
      const label = `${word(to)} ${number} after ${turns}`;
      await kit.of.idle();
      assert.deepEqual([kit.acts.calls.length, page.ends, page.late], [before, ["view_changed"], 0], label);
      if (before) ran++; else stopped++;
    }
    // Only a password has to wait for something, so a touch is through at once.
    assert.ok(ran === 3 && (number === 1 || stopped > 0), `${word(to)} ${number}: ${ran} ${stopped}`);
    // The prompt is open, and the answer comes on the old page or on a new one.
    const { kit, ...of } = await pages(t, !to), page = open(kit, number), body = thaw();
    kit.ask(page, body);
    const answer = kit.answer(page, body);
    of.choose(to);
    page.page!.onText(JSON.stringify(answer));
    const back = open(kit, number);
    back.send(answer);
    await kit.of.idle();
    assert.equal(kit.acts.calls.length, 0);
    assert.deepEqual([back.types().at(-1), back.last("refused")?.status], ["refused", 403]);
    // A new one works.
    await kit.prove(back, body);
    assert.equal(kit.acts.calls.length, 1);
    back.send({ type: "intent", id: 9, body: freeze() });
    await turn();
    assert.equal(kit.acts.calls.length, 2);
  }
  // A password that is being hashed.
  for (const to of both) {
    const { kit, ...of } = await pages(t, !to), page = open(kit, 2), body = thaw(), held = kit.of.holdHash();
    kit.ask(page, body);
    page.send(kit.answer(page, body));
    await held.arrived;
    of.choose(to);
    held.release();
    await kit.of.idle();
    assert.deepEqual([kit.acts.calls.length, page.ends], [0, ["view_changed"]]);
  }
});

// 16.
test("an enrolment and a new password that are under way go on", async t => {
  for (const to of both) {
    const { kit, ...of } = await pages(t, !to), { state } = kit.of;
    open(kit);
    const hash = kit.of.holdHash(), change = state.setPassword("nine loud geese at dawn");
    await hash.arrived;
    of.choose(to);
    hash.release();
    assert.deepEqual(await change, { ok: true }, word(to));
    const pin = kit.of.hold(), wanted = { name: "New", key: keyOf(50), passkey: device().row(), provenAt: kit.of.clock.now, replaces: null };
    const added = state.enrol(state.newBrowser(), wanted, () => true);
    await pin.arrived;
    of.choose(!to);
    pin.release();
    assert.equal((await added).ok, true, word(to));
    assert.equal(state.browsers().length, 3);
  }
});

// 5. The stored value.
test("only a new store that never had remote access starts plain, and whatever cannot be read means stricter", async t => {
  const table = "dash_remote_shown", damaged = { stricter: true, damaged: true };
  const of = world(t);
  of.open();
  assert.equal(of.self().keySet, 0);
  assert.deepEqual([createShown({ db: of.db }).view(), createShown({ db: memory(t) }).view()], [{ stricter: false }, { stricter: false }]);
  // Set up before this table was known.
  const old = await ready(t);
  assert.deepEqual(createShown({ db: old.db }).view(), { stricter: true });
  // Its row cannot be read, so nobody knows whether it was set up.
  const odd = memory(t);
  odd.exec("CREATE TABLE dash_remote_self (slot INTEGER, keySet INTEGER)");
  assert.deepEqual(createShown({ db: odd }).view(), { stricter: true });

  for (const stricter of both) for (const setUp of both) {
    const { db } = setUp ? await ready(t) : { db: memory(t) }, shown = createShown({ db });
    choose(db, shown, stricter);
    assert.deepEqual([shown.view(), createShown({ db }).view()], [{ stricter }, { stricter }]);
    // Nothing counts before the commit, and nothing after a rollback.
    db.exec("BEGIN");
    shown.set(!stricter);
    assert.deepEqual([shown.view(), shown.sent.search], [{ stricter }, !stricter]);
    db.exec("ROLLBACK");
    shown.changed();
    assert.deepEqual([shown.view(), createShown({ db }).view()], [{ stricter }, { stricter }]);
    assert.throws(() => shown.set(false), /outside a transaction/);
    // The table without its checks, so that anything can stand in it.
    const loose = (value: string) => `DROP TABLE ${table}; CREATE TABLE ${table} (slot INTEGER PRIMARY KEY, stricter); INSERT INTO ${table} VALUES (1, ${value})`;
    for (const damage of [`DELETE FROM ${table}`, loose("2"), loose("NULL"), loose("'0'"), loose("'plain'"), loose("0.5"), loose("x'00'"), ...["slot INTEGER PRIMARY KEY", "slot INTEGER, stricter INTEGER", "other TEXT"].map(columns => `DROP TABLE ${table}; CREATE TABLE ${table} (${columns})`)]) {
      db.exec(damage);
      // What counts now goes on until somebody reads it again.
      assert.deepEqual(shown.view(), { stricter });
      const next = createShown({ db });
      assert.deepEqual([next.view(), next.sent.search], [damaged, false], damage);
      assert.throws(() => shown.changed(), /could not be read/, damage);
      assert.deepEqual([shown.view(), shown.sent.search], [damaged, false], damage);
      choose(db, shown, stricter);
      assert.deepEqual([shown.view(), createShown({ db }).view()], [{ stricter }, { stricter }], damage);
    }
    // Without the table: only a store in which no browser can be may start plain again.
    db.exec(`DROP TABLE ${table}`);
    assert.throws(() => shown.changed());
    assert.deepEqual(shown.view(), damaged);
    assert.deepEqual(createShown({ db }).view(), { stricter: setUp });
  }
  // A crash between the table and its first row leaves neither.
  const db = memory(t), { exec } = db;
  db.exec = sql => { exec.call(db, sql); if (sql.startsWith("CREATE TABLE")) throw Error("crash"); };
  assert.deepEqual(createShown({ db }).view(), damaged);
  db.exec = exec;
  assert.deepEqual([db.isTransaction, createShown({ db }).view()], [false, { stricter: false }]);
});

test("the door asks for the position at each use, and the search and the texts come from the same set", t => {
  const db = memory(t), shown = createShown({ db }), { sent } = shown;
  const page = { entries: [{ id: "m-1", summary: `Use ${secret}` }], next: null } as unknown as HistoryPage, answer: Outcome = { status: "unknown", message: secret };
  for (const stricter of [false, true, false]) {
    choose(db, shown, stricter);
    const texts: unknown[] = [sent.view({ name: secret, capabilities: {} } as WorkspaceView).name, sent.page(page).entries[0]!.summary, (sent.answer(answer) as { message: string }).message];
    assert.deepEqual([texts, sent.search], [stricter ? [maskMark, `Use ${maskMark}`, maskMark] : [secret, `Use ${secret}`, secret], !stricter]);
  }
  assert.ok(Object.isFrozen(sent) && Object.isFrozen(plainSent) && Object.isFrozen(stricterSent));
});

// 7. Odd places.
test("the plain view is what the page at the machine shows, and the lists of the two views differ only in the paths", () => {
  const places = (rule: AnyRule, at = ""): [string, string][] => typeof rule === "string" ? [[at, rule]]
    : "each" in rule ? places(rule.each, `${at}[]`) : Object.entries(rule.fields).flatMap(([name, of]) => places(of, at ? `${at}.${name}` : name));
  const [plain, stricter] = [new Map(places({ fields: sentPlainView })), new Map(places({ fields: sentView }))];
  assert.deepEqual([...plain].filter(([, rule]) => rule === "leave out").map(([place]) => place).sort(), ["agents[].reach.yours", "agents[].tierFromAfar", "capabilities", "noEnd", "remote"]);
  const differ = [...new Set([...plain.keys(), ...stricter.keys()])].filter(place => plain.get(place) !== stricter.get(place));
  assert.deepEqual([...new Set(differ.map(place => /^(?:agents\[\]\.wakeProgram|waking\.codex|runsFrom)/.exec(place)?.[0] ?? place))].sort(),
    ["agents[].claims.folder", "agents[].wakeProgram", "clients[].claims.folder", "runsFrom", "waking.codex"]);
  // Every listed place holds a secret or a path and arrives as it is.
  const filled = (rule: AnyRule): unknown => rule === "send" ? 7 : typeof rule === "string" ? `${home}/${secret}`
    : "each" in rule ? [filled(rule.each)] : Object.fromEntries(Object.entries(rule.fields).filter(([, of]) => of !== "leave out").map(([name, of]) => [name, filled(of)]));
  const view = { ...filled({ fields: sentPlainView }) as WorkspaceView, capabilities: {} };
  assert.deepEqual(plainSent.view(view), { ...view, remote: remoteNeeds });
});

test("the assembled service in both positions: a claim, a role prompt, an answer, and a confirmed message beside one that is not", slow, async t => {
  const f = await assembled(t, { runsFrom: { node: `${home}/bin/node`, checkout: `${home}/AgentRelay` } });
  const codex = { client: "codex", version: "1.2", folder: `${home}/project`, wake: { route: "codex", thread: "0199a1b2-0000-7000-8000-00000000000a" } };
  await f.start(await f.peer(), "Fable", "orchestrator");
  const sable = await f.start(await chat(f, undefined, codex), "Sable", "builder");
  const [role] = f.view().rolePrompts!.prompts;
  confirmed(await f.submit({ kind: "role_prompt", role: role!.role, promptVersion: role!.version, prompt: `Look into ${home}/rules.` }));
  confirmed(await f.submit(message(sable, `The token is ${secret}.`, { secretConfirmedFor: [sable] })));
  confirmed(await f.submit(message(sable, "An older text.")));
  for (const stricter of both) {
    const { db, shown } = switchOf(t, f, stricter), far = await doors(t, f, { sent: shown.sent }), phone = follow(far.door, far.session), form = setFor(stricter);
    if (!stricter) rewrite(db, "An older text.", `The other one is ${other}.`);
    f.app.state.invalidate();
    // The answer of an action from afar, which names a folder and a token in both views.
    const reply = await phone.act(far.text({ kind: "create", task: task({ title: `Far ${secret}`, instruction: `See ${home}/notes` }) }));
    assert.equal(reply.status, 200);
    confirmed(await f.submit(message(sable, `Again ${secret}. ${word(stricter)}`, { secretConfirmedFor: [sable] })));
    // By deltas and as a new page gets it.
    assert.equal(phone.gaps, 0);
    for (const seen of [phone.view, follow(far.door, far.session).view]) {
      const machine = f.view(), { capabilities, remote, noEnd, ...rest } = seen;
      assert.deepEqual(seen, json(form.view(machine)));
      assert.ok(capabilities && remote);
      assert.deepEqual(noEnd, { available: false, reason: machineOnly("no_end") });
      if (!stricter) {
        const { capabilities: _, noEnd: __, ...whole } = json(machine);
        for (const agent of whole.agents) if (agent.reach) delete (agent.reach as { yours?: unknown }).yours;
        for (const agent of whole.agents) delete agent.tierFromAfar;
        assert.deepEqual(rest, whole);
      }
      const texts: string[] = seen.messages.map(item => item.text);
      assert.deepEqual([texts.includes(`The token is ${secret}.`), texts.includes(`The token is ${maskMark}.`)], [!stricter, stricter]);
      // One that nobody confirmed is masked in both, as at the machine.
      assert.ok(texts.includes(`The other one is ${maskMark}.`));
    }
    const all = phone.raw.join("");
    assert.deepEqual([all.includes(secret), all.includes(home), all.includes(`${home}/AgentRelay`), all.includes(other)], [!stricter, true, !stricter, false]);
    // The path in a text of a task passes in both. The fields for a folder hold it only in the plain view.
    assert.deepEqual([phone.view.agents.find(item => item.id === sable)!.claims!.folder, "runsFrom" in phone.view], stricter ? ["project", false] : [`${home}/project`, true]);
    // The history gives the same rows.
    const history = await phone.history("limit=50");
    assert.deepEqual(history.body, json(form.page(f.app.state.history({ limit: 50 }))));
    assert.deepEqual([JSON.stringify(history.body).includes(secret), JSON.stringify(history.body).includes(other)], [!stricter, false]);
  }
});

// 4. The search.
test("the search finds a message only by what is shown of it, and a right guess gives the same bytes as a wrong one", slow, async t => {
  const f = await assembled(t), { builderId: sable } = await f.team();
  const { db, shown } = switchOf(t, f, false);
  confirmed(await f.submit(message(sable, `One token is ${secret}.`, { secretConfirmedFor: [sable] })));
  for (const text of ["First token.", "Second token.", "Third token."]) confirmed(await f.submit(message(sable, text)));
  // From before its shape was known: nobody confirmed it, and every page masks it.
  rewrite(db, "Second token.", `Two token is ${other}. After it.`);
  const far = await doors(t, f, { sent: shown.sent }), phone = follow(far.door, far.session);
  const search = (text: string, more = "") => `search=${encodeURIComponent(text)}${more}`;
  const here = (query: string) => far.local.history(far.home, query);
  const texts = (reply: { body: unknown }): string[] => (reply.body as HistoryPage).entries.map(entry => entry.summary);
  const near = `Two token is ${maskMark}. After it.`;
  // A cursor in the middle of the hits for a common word.
  const { next }: HistoryPage = (await phone.history(search("token", "&limit=1"))).body as HistoryPage;
  assert.ok(next);
  for (const ask of [phone.history, async (query: string) => here(query)]) {
    for (const more of ["", "&limit=1", `&cursor=${encodeURIComponent(next)}`, `&limit=1&cursor=${encodeURIComponent(next)}`, "&importantOnly=true"]) {
      const none: string = JSON.stringify(await ask(search("ghp_zzzz", more)));
      for (let end = 5; end <= other.length; end++) assert.equal(JSON.stringify(await ask(search(other.slice(0, end), more))), none, `${end} ${more}`);
      for (const guess of [`is ${other.slice(0, 6)}`, other.slice(-4) + ". After", "ghp_%", "ghp_d", "ghp\\_dcba"]) {
        const found = texts(await ask(search(guess, more)));
        assert.ok(!found.includes(near), `${guess} ${more}`);
      }
    }
    // What is shown is found, also of the same message.
    assert.deepEqual(texts(await ask(search("after it"))), [near]);
    assert.deepEqual(texts(await ask(search("Two token is"))), [near]);
    assert.deepEqual(texts(await ask(search(secret))), [`One token is ${secret}.`]);
    assert.deepEqual(texts(await ask(search(secret.slice(0, 7)))), [`One token is ${secret}.`]);
    // The signs of a pattern are letters like any other.
    for (const sign of ["%", "_", "ghp%", "tok_n"]) assert.ok(!texts(await ask(search(sign))).includes(near), sign);
    // Over all pages each hit comes once.
    const all: string[] = [];
    for (let at: string | null = "", pages = 0; at !== null && pages < 20; pages++) {
      const body: HistoryPage = (await ask(search("token", `&limit=1${at && `&cursor=${encodeURIComponent(at)}`}`))).body as HistoryPage;
      all.push(...body.entries.map(entry => entry.summary));
      at = body.next;
    }
    assert.deepEqual(all, ["Third token.", near, "First token.", `One token is ${secret}.`]);
  }
  // The mark has letters of its own. These two look the same and differ only in the hidden part.
  const [withThem, without] = [`ghp_${"redacted".repeat(5)}`, `ghp_${"xyz9".repeat(10)}`];
  for (const [text, token] of [["Fourth.", withThem], ["Fifth.", without]] as const) {
    confirmed(await f.submit(message(sable, text)));
    rewrite(db, text, `Is ${token}`);
  }
  for (const ask of [phone.history, async (query: string) => here(query)]) for (const part of ["d", "re", "act", "[redacted]", "xyz9", "z", "ghp_", "redactedred"]) {
    const found = texts(await ask(search(part, "&limit=50"))).filter(text => text === `Is ${maskMark}`);
    assert.equal(found.length, "is [redacted]".includes(part) ? 2 : 0, part);
  }
  // Asked anew at each request, also with a cursor from before the change.
  choose(db, shown, true);
  for (const query of [search(secret), search(other), search("zzzz"), search("token", `&cursor=${encodeURIComponent(next)}`), "search="]) {
    assert.deepEqual(far.door.history(far.session, query), { status: 403, body: { error: "search" } }, query);
  }
  assert.ok(!JSON.stringify(far.door.history(far.session, `limit=9&cursor=${encodeURIComponent(next)}`)).includes(secret));
  assert.deepEqual(texts(here(search(secret))), [`One token is ${secret}.`]);
});

test("in the tasks and the operator's actions nothing is hidden at the machine, so whatever a part of a token finds shows it", slow, async t => {
  const f = await assembled(t), { builder, builderId } = await f.team(), { shown } = switchOf(t, f, false), far = await doors(t, f, { sent: shown.sent }), phone = follow(far.door, far.session);
  const id = await f.delivered({ title: `Use ${secret}`, instruction: `Take ${other}` });
  await f.step(builder, "accept", id);
  await f.step(builder, "start", id);
  confirmed(await f.operate("interrupt", id));
  confirmed(await f.operate("reconcile", id, { outcome: "partial", evidence: `It was ${other}` }));
  confirmed(await f.submit({ kind: "pause", agentId: builderId, paused: true }));
  let hits = 0;
  for (const ask of [phone.history, async (query: string) => far.local.history(far.home, query)]) for (const token of [secret, other]) for (let end = 5; end <= token.length; end++) {
    const { entries } = (await ask(`limit=50&search=${encodeURIComponent(token.slice(0, end))}`)).body as HistoryPage;
    for (const entry of entries) assert.ok(`${entry.summary} ${entry.evidence}`.includes(token), `${entry.id} ${end}`);
    hits += entries.length;
    // No mark stands in any of them, so none is found by one.
    assert.deepEqual(((await ask(`search=${encodeURIComponent(maskMark)}`)).body as HistoryPage).entries, []);
  }
  assert.ok(hits > 100, String(hits));
  assert.ok(f.app.state.history({ limit: 50 }).entries.some(entry => entry.category === "authority"));
});

// 10. The confirmation needs a proof of its own. With one, see ar11-remote-limits.test.ts.
test("a message with a confirmation from afar is refused without a proof, by the rule and by the message service itself", slow, async t => {
  const f = setup(t), rows = () => f.db.prepare("SELECT COUNT(*) AS messages, (SELECT COUNT(*) FROM dash_confirmed) AS confirmed FROM dash_messages").get();
  const text = `The token is ${secret}.`;
  for (const sent of [text, "Nothing in it."]) {
    await assert.rejects(f.provider.send(intent("sable", sent, { operationId: "relay:abc", secretConfirmedFor: ["sable"] }), ["sable"]),
      (error: unknown) => error instanceof MessageRefused && error.code === "forbidden" && error.message === secretAtTheMachine);
  }
  // Without the confirmation it is the refusal of every such text.
  await assert.rejects(f.provider.send(intent("sable", text, { operationId: "relay:abd" }), ["sable"]), MessageRefused);
  assert.deepEqual([{ ...rows() }, f.taken.length], [{ messages: 0, confirmed: 0 }, 0]);
  await f.provider.send(intent("sable", text, { secretConfirmedFor: ["sable"] }), ["sable"]);
  assert.deepEqual({ ...rows() }, { messages: 1, confirmed: 1 });

  const whole = await assembled(t), builderId = (await joins(whole, "Iris", "builder")).id, { shown } = switchOf(t, whole, false);
  const far = await doors(t, whole, { sent: shown.sent }), phone = follow(far.door, far.session);
  for (const sent of [text, "Nothing in it."]) {
    const body = far.text(message(builderId, sent, { secretConfirmedFor: [builderId] })), begun = far.begin(body);
    assert.deepEqual(await phone.act(body), refusal(remoteRefusalOf("message_secret")!));
    assert.equal(begun.ok, true);
    // Past the door, as if the rule had let it through.
    const answer = await whole.app.actions.submit(JSON.parse(body), { transport: "relay", session: far.session.id } as never);
    assert.equal(refused(answer, "forbidden").message, secretAtTheMachine);
  }
  assert.deepEqual(whole.view().messages, []);
});

// 3 and 13. Hidden.
test("hidden means not sent whole, and the page and the service say the same in both positions", slow, async t => {
  const f = await assembled(t), one = await f.peer();
  await f.start(await f.peer(), "Fable", "orchestrator");
  const sable = await f.start(one, "Sable", "builder"), taskId = await f.delivered({ work: "push" });
  await f.step(one, "accept", taskId);
  for (const stricter of both) {
    const { db, shown } = switchOf(t, f, stricter), far = await doors(t, f, { sent: shown.sent }), phone = follow(far.door, far.session);
    const { snapshot, version } = db.prepare("SELECT snapshot, version FROM task_history WHERE task_id=? ORDER BY version DESC LIMIT 1").get(taskId) as { snapshot: string; version: number };
    const job = JSON.parse(snapshot) as Record<string, unknown>;
    const put = (change: object) => {
      db.prepare("UPDATE task_history SET snapshot=? WHERE task_id=? AND version=?").run(JSON.stringify({ ...job, ...change }), taskId, version);
      f.app.state.invalidate();
    };
    const hidden = (label: string) => {
      const row = phone.view.tasks.find(item => item.id === taskId)!;
      const page = factsOfView(phone.view, f.view().now).taskOf(taskId)!, service = far.role.facts().taskOf(taskId)!;
      assert.deepEqual([page.version, page.hidden, page.cut], [service.version, service.hidden, service.cut], label);
      const moves = (["decide", "verify", "resolve"] as const).map(kind => ({ ...approval(row), kind, evidence } as unknown as IntentBody)).map(body =>
        [moveOf(body, factsOfView(phone.view, f.view().now)), moveOf(body, far.role.facts())]);
      for (const [seen, asked] of moves) assert.equal(seen, asked, label);
      assert.equal(moves[0]![0], service.hidden ? "approve_hidden" : "approve");
      return { is: service.hidden, row };
    };
    assert.equal(hidden("nothing").is, false, word(stricter));
    for (const name of ["title", "instruction", "alternative", "report", "evidence", "repository", "milestone", "resources"]) for (const [text, is] of [["Plain words", false], [`Use ${secret}`, stricter], [`Use ${maskMark}`, true]] as const) {
      const value = name === "resources" ? [text] : text;
      put({ [name]: value });
      const found = hidden(`${name} ${text}`);
      assert.equal(found.is, is, `${word(stricter)} ${name} ${text}`);
      // Shown only when these are the very bytes.
      if (!is) assert.deepEqual((found.row as unknown as Record<string, unknown>)[name], value);
    }
    // Nobody gave it a title, so everybody is shown its id.
    for (const title of [null, undefined]) {
      put({ title });
      const found = hidden("no title");
      assert.deepEqual([found.is, found.row.title], [false, taskId], word(stricter));
    }
    put({});
    // A name, and then none: the label that takes its place is no hidden part.
    for (const [name, is] of [[secret.slice(0, 40), stricter], ["Plain", false], [maskMark, true], ["Teal", false]] as const) {
      assert.equal(db.prepare("UPDATE dash_sessions SET name=? WHERE session=?").run(name, sable).changes, 1);
      f.app.state.invalidate();
      assert.equal(hidden(`name ${name}`).is, is, `${word(stricter)} name ${name}`);
    }
    // No record of its name, so the view makes a label.
    const move = (from: string, to: string) => {
      assert.equal(db.prepare("UPDATE dash_sessions SET session=? WHERE session=?").run(to, from).changes, 1);
      f.app.state.invalidate();
    };
    move(sable, "away");
    assert.match(phone.view.agents.find(item => item.id === sable)!.name, /^Builder /);
    assert.equal(hidden("a label").is, false, word(stricter));
    move("away", sable);
    // No entry at all for the one that the task names.
    const facts = (view: () => WorkspaceView) => createRoleFacts({ db, clock: far.clock, view, shown, trusted: () => true, frozenAt: () => false, wakeOf: () => null, numberOf: () => null, restarts: () => undefined }).facts();
    const now = f.view(), row = f.row(taskId);
    assert.equal(facts(() => ({ ...now, agents: [] })).taskOf(taskId)!.hidden, false);
    // A name that was cut, for the page as well.
    const cut = { ...now, agents: now.agents.map(item => item.id === sable ? { ...item, name: "Sa… [12 more characters are not shown]" } : item) };
    assert.deepEqual(facts(() => cut).taskOf(taskId), { version, owner: sable, hidden: true, cut: true, work: "push" });
    assert.deepEqual(factsOfView(json(shown.sent.view(cut)), now.now).taskOf(taskId), { version, owner: sable, hidden: true, cut: true, work: "push" });
    // The view has left the task out, has it in another version, or cannot be made.
    const known = { version, owner: sable, hidden: true, work: "push" };
    assert.deepEqual(facts(() => ({ ...now, tasks: [] })).taskOf(taskId), known);
    // Another text in the same version, and nothing that marks it.
    assert.deepEqual(facts(() => ({ ...now, tasks: [{ ...row, instruction: "Something else" }] })).taskOf(taskId), known);
    assert.deepEqual(facts(() => ({ ...now, tasks: [{ ...row, version: version - 1 }] })).taskOf(taskId), known);
    assert.deepEqual(facts(() => { throw Error("too large"); }).taskOf(taskId), known);
    db.prepare("UPDATE dash_sessions SET name=? WHERE session=?").run("Sable", sable);
    f.app.state.invalidate();
  }
});

// 14.
test("without a view what hangs on no text of a task goes on, and an approval does not", slow, async t => {
  const f = await assembled(t), { builder } = await f.team(), taskId = await f.delivered({ work: "push" });
  const spare = await f.start(await f.peer(), "Teal", "builder");
  await f.step(builder, "accept", taskId);
  const { shown } = switchOf(t, f, false);
  let broken = false;
  const sent = { ...shown.sent, view(view: WorkspaceView) { if (broken) throw Error("too large"); return shown.sent.view(view); } };
  const far = await doors(t, f, { sent }), row = f.row(taskId), needs = (body: object) => moveOf(body as IntentBody, far.role.facts());
  const handoff = { kind: "handoff", taskId, taskVersion: row.version, target: spare, evidence };
  const moves = () => [needs(handoff), needs({ kind: "freeze", enabled: true }), needs(approval(row)), needs({ ...approval(row), kind: "verify", evidence })];
  const before = moves();
  assert.deepEqual(before, ["handoff_same", "freeze_on", "approve", "verify"]);
  broken = true;
  assert.doesNotThrow(moves);
  assert.deepEqual(moves(), ["handoff_same", "freeze_on", "approve_hidden", "verify_hidden"]);
  // Asked directly, because no page is open without a view.
  const act = async (body: { kind: string; [field: string]: unknown }) => (await far.door.submit(far.session, { value: JSON.parse(far.text(body)) }, () => {}, null)).status;
  assert.equal(await act(approval(row)), 403);
  assert.equal(await act(handoff), 200);
  assert.equal(await act({ kind: "freeze", enabled: true }), 200);
  assert.deepEqual([f.view().frozen, f.row(taskId).owner], [true, spare]);
});

// 12.
test("a confirmed message that names a task changes nothing about what may be done with the task", slow, async t => {
  const f = await assembled(t), { builderId } = await f.team(), taskId = await f.delivered({ work: "push" });
  for (const stricter of both) {
    const { shown } = switchOf(t, f, stricter), far = await doors(t, f, { sent: shown.sent });
    const moves = () => ["decide", "verify", "resolve"].map(kind => moveOf({ ...approval(f.row(taskId)), kind, evidence } as unknown as IntentBody, far.role.facts()));
    const before = moves();
    confirmed(await f.submit(message(builderId, `For the task: ${secret}. ${word(stricter)}`, { taskId, secretConfirmedFor: [builderId] })));
    assert.deepEqual([moves(), before], [["approve", "verify", "resolve"], ["approve", "verify", "resolve"]]);
  }
});

// 17. A workspace that is too full.
test("a text that was cut counts as hidden in both positions, and the refusal says that the workspace is too full", slow, async t => {
  const f = await assembled(t), { builder } = await f.team(), tail = "THE TAIL: delete the backups.", padding = "\u0001".repeat(238);
  const taskId = await f.create({ work: "push", instruction: `Push the branch.${"\u0001".repeat(180)}${tail}` });
  confirmed(await f.operate("deliver", taskId));
  await f.step(builder, "accept", taskId);
  for (let count = 0; count < 198; count++) await f.create({ title: "\u0001".repeat(118) + "x", instruction: `a${padding}b`, repository: `a${"\u0001".repeat(78)}b`, milestone: `a${"\u0001".repeat(78)}b` });
  // Notes as long as agents may write them, on every one of these.
  const notes = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
  notes.prepare("UPDATE task_history SET snapshot = json_set(snapshot, '$.report', ?1, '$.evidence', ?1) WHERE task_id <> ?2").run(`a${padding}b`, taskId);
  notes.close();
  f.app.state.invalidate();
  const row = f.row(taskId);
  assert.ok(isCut(row.instruction) && !row.instruction.includes(tail), row.instruction.slice(-60));
  for (const stricter of both) {
    const { shown } = switchOf(t, f, stricter), far = await doors(t, f, { sent: shown.sent }), phone = follow(far.door, far.session);
    assert.ok(Buffer.byteLength(phone.raw[0]!) <= limits.frameBytes);
    for (const [kind, move] of [["decide", "approve_hidden"], ["verify", "verify_hidden"], ["resolve", "resolve_hidden"]] as [string, Move][]) {
      const body = { ...kind === "decide" ? approval(row) : { taskId, taskVersion: row.version, evidence }, kind }, text = far.text(body), begun = far.begin(text);
      const page = factsOfView(phone.view, f.view().now);
      assert.deepEqual([moveOf(body as IntentBody, page), moveOf(body as IntentBody, far.role.facts())], [move, move]);
      assert.deepEqual([page.taskOf(taskId)!.cut, far.role.facts().taskOf(taskId)!.cut], [true, true]);
      const told = remoteRefusalOf(move, true)!;
      assert.match(told, /too full to show every text of it whole, there as well\. Close tasks/);
      assert.ok(!told.includes("Read it there"));
      assert.deepEqual([await phone.act(text), begun.ok, begun.ok ? null : begun.send], [refusal(told), false, { type: "refused", ...refusal(told) }], `${word(stricter)} ${kind}`);
    }
    // A move that needs no text of it goes on.
    assert.equal(moveOf({ kind: "handoff", taskId, taskVersion: row.version, target: "x", evidence } as IntentBody, far.role.facts()), "handoff_unknown");
  }
  assert.equal(f.row(taskId).version, row.version);
});

// 8. The size.
test("the largest view fits for eight browsers in both positions, and one that cannot be made leaves no page with an older one", async t => {
  for (const to of both) {
    const { kit, ...of } = await pages(t, !to, { count: 8 });
    const row = { id: "t", version: 1, title: "x", instruction: "", resources: [], requires: [] } as unknown as TaskView;
    kit.view.change({ tasks: [row] });
    const room = viewBytes - Buffer.byteLength(JSON.stringify(kit.view.provider.snapshot()));
    const kinds = Object.fromEntries(["grant", "role", "freeze", "remote_view"].map(kind => [kind, { available: true as const }]));
    kit.view.change({ tasks: [{ ...row, instruction: "y".repeat(room - Buffer.byteLength(JSON.stringify(kinds)) + 2) }], capabilities: kinds });
    assert.equal(Buffer.byteLength(JSON.stringify(kit.view.provider.snapshot())), viewBytes);
    of.choose(to);
    for (let number = 1; number <= 8; number++) {
      const page = open(kit, number);
      assert.ok(Buffer.byteLength(JSON.stringify(page.last("snapshot"))) <= limits.frameBytes);
      assert.deepEqual(page.last("snapshot")!.view, seenBy(kit, to));
    }
    const { snapshot } = kit.view.provider;
    kit.view.provider.snapshot = () => { throw Error("SECRET too large"); };
    of.choose(!to);
    const page = kit.tab(1);
    page.view();
    assert.ok(!page.types().includes("snapshot") && page.ends.length === 1);
    assert.ok(!JSON.stringify(page.frames).includes("SECRET"));
    kit.view.provider.snapshot = snapshot;
    assert.deepEqual(open(kit).last("snapshot")!.view, seenBy(kit, !to));
  }
});

// The action at the machine. 9 is in here.
function withAction(t: TestContext) {
  const path: { shown?: Shown; fails: boolean; open: boolean; ended: number; toldBefore: number; countFails?: boolean } = { fails: false, open: true, ended: 0, toldBefore: -1 };
  // The switch of this store, made as soon as there is one.
  const f = workspace(t, { remoteView: {
    set(stricter: boolean) { path.shown!.set(stricter); },
    changed() { path.shown!.changed(); }, hasPages() { if (path.countFails) throw Error("SECRET count"); return path.shown!.hasPages(); }
  } });
  const start = () => { path.shown = createShown({ db: f.db }); path.shown.onChange(() => { if (path.fails) throw Error("SECRET pages"); path.ended++; path.toldBefore = f.view.invalidated; }, () => path.open); };
  start();
  const choose = (stricter: boolean, extra: object = {}, operationId?: string) => f.submit({ kind: "remote_view", stricter, policyVersion: f.policy(), ...extra }, operationId);
  return { f, path, start, choose };
}

test("the action stores the value with its receipt, says from when it counts, and stands in the history", async t => {
  const { f, path, start, choose } = withAction(t), policy = f.policy();
  assert.deepEqual(path.shown!.view(), { stricter: false });
  for (const stricter of [true, false]) {
    const outcome = confirmed(await choose(stricter));
    assert.equal(outcome.summary, remoteViewSummary(stricter, true));
    assert.match(outcome.summary, /It counts from now on\. Their open pages connect again\. .* not connected may still show what it got before\.$/);
    assert.deepEqual([path.shown!.view(), path.ended], [{ stricter }, stricter ? 1 : 2]);
    // The pages end first. Whoever is told of the new view after that is no page of the old one.
    assert.equal(f.view.invalidated, path.toldBefore + 1);
    const [entry] = f.actions.audit(null, 1);
    assert.deepEqual([entry!.kind, entry!.target, (entry!.detail as { stricter: boolean }).stricter], ["remote_view", null, stricter]);
    assert.ok(f.actions.history({ limit: 5 }).entries.some(item => item.action === "remote_view" && item.summary === outcome.summary));
    f.restart();
    start();
    assert.deepEqual(path.shown!.view(), { stricter });
  }
  // It gives agents nothing, so no other page is out of date after it.
  assert.equal(f.policy(), policy);
  // A page that is out of date can close the view and not open it.
  assert.equal(refused(await choose(false, { policyVersion: policy - 1 }), "stale").status, "denied");
  confirmed(await choose(true, { policyVersion: policy - 1 }));
  refused(await choose(false, { policyVersion: policy - 1 }), "stale");
  assert.deepEqual(path.shown!.view(), { stricter: true });
  for (const extra of [{ stricter: undefined }, { stricter: "no" }, { stricter: 0 }, { more: 1 }]) refused(await choose(false, extra), "invalid");
  // A store that refuses the row changes nothing at all.
  f.db.exec("CREATE TRIGGER refuse BEFORE UPDATE ON dash_remote_shown BEGIN SELECT RAISE(ABORT, 'no'); END");
  const before = f.stored(), { ended } = path;
  assert.equal(refused(await choose(false), "failed").message, "The choice for remote browsers could not be stored. Nothing changed.");
  assert.deepEqual([f.stored(), path.shown!.view(), path.ended], [before, { stricter: true }, ended]);
  // Nobody is told of pages when none is open. A table that can hold no value is made anew by the same action.
  path.open = false;
  f.db.exec("DROP TABLE dash_remote_shown; CREATE TABLE dash_remote_shown (other TEXT)");
  const alone = confirmed(await choose(false));
  assert.equal(alone.summary, remoteViewSummary(false, false));
  assert.doesNotMatch(alone.summary, /connect again/);
  // Whatever is said about open pages, they are ended.
  assert.equal(path.ended, ended + 1);
  path.countFails = true;
  assert.equal(confirmed(await choose(true)).summary, remoteViewSummary(true, true));
  assert.deepEqual([path.shown!.view(), path.ended], [{ stricter: true }, ended + 2]);
  confirmed(await choose(false));
  assert.deepEqual([path.shown!.view(), createShown({ db: f.db }).view()], [{ stricter: false }, { stricter: false }]);
});

test("an action whose pages did not follow says so, and its repeat goes by what is stored now", async t => {
  const { f, path, choose } = withAction(t);
  confirmed(await choose(true));
  path.fails = true;
  const first = confirmed(await choose(false, {}, "op-first"));
  assert.equal(first.summary, remoteViewSummary(false, true) + remoteViewNotFollowed);
  assert.match(remoteViewNotFollowed, /remote page/);
  // It is stored and it counts. Only a page may still be open.
  assert.deepEqual([path.shown!.view(), createShown({ db: f.db }).view()], [{ stricter: false }, { stricter: false }]);
  path.fails = false;
  confirmed(await choose(true));
  assert.deepEqual(path.shown!.view(), { stricter: true });
  // The old one again. It is a duplicate, and what it asked for then is not what counts.
  const again = confirmed(await choose(false, {}, "op-first"));
  assert.deepEqual([again.duplicate, path.shown!.view(), createShown({ db: f.db }).view()], [true, { stricter: true }, { stricter: true }]);
  // Without a later one the repeat brings it about.
  path.fails = true;
  confirmed(await choose(false, {}, "op-second"));
  path.fails = false;
  assert.equal(confirmed(await choose(false, {}, "op-second")).summary, remoteViewSummary(false, true));
  assert.deepEqual(path.shown!.view(), { stricter: false });
});

test("the action service refuses the switch from afar by itself, in both directions", async t => {
  const { f, path, choose } = withAction(t), origin = { transport: "relay", session: "s", proven: true } as never;
  for (const now of both) {
    confirmed(await choose(now));
    const before = [f.stored(), path.ended];
    for (const stricter of both) {
      const body = { operationId: `relay:${now}${stricter}`, expectedVersion: f.view.version, kind: "remote_view", stricter, policyVersion: f.policy() };
      assert.match(refused(await f.actions.submit(body, origin), "forbidden").message, /only at the machine/);
    }
    assert.deepEqual([[f.stored(), path.ended], path.shown!.view(), createShown({ db: f.db }).view()], [before, { stricter: now }, { stricter: now }]);
  }
});

test("without the switch the action is not available, and from afar it is refused with a proof too", slow, async t => {
  const f = workspace(t);
  assert.equal(refused(await f.submit({ kind: "remote_view", stricter: true, policyVersion: f.policy() }), "unavailable").message.includes(noRemoteView), true);
  const whole = await assembled(t);
  await whole.team();
  for (const stricter of both) {
    const { shown } = switchOf(t, whole, stricter), far = await doors(t, whole, { sent: shown.sent }), phone = follow(far.door, far.session);
    for (const wanted of both) {
      const body = far.text({ kind: "remote_view", stricter: wanted }), begun = far.begin(body), told = remoteRefusalOf("remote_view")!;
      assert.match(told, /^Only at the machine\./);
      assert.deepEqual([await phone.act(body), begun.ok], [refusal(told), false]);
      // A proof for something else opens nothing either.
      const { given } = await far.proven(far.text({ kind: "freeze", enabled: false }));
      assert.deepEqual(await far.act(JSON.parse(body), given), refusal(general));
    }
    assert.deepEqual(shown.view(), { stricter });
    // The assembled service does not know the switch yet.
    assert.equal(phone.view.remoteView, undefined);
  }
});
