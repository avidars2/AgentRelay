// Remove a chat from the list: what refuses it, that it is all or nothing, that nothing is
// deleted, and what a chat that comes back does not get. The assembled service, simulated
// agents, loopback only.
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import type { HistoryPage, Outcome } from "../dashboard/src/contracts.js";
import { confirmed, evidence, refused } from "./ar4-actions-fixture.js";
import { assembled, hour, minute, type Peer } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { chat, opId, route, settle } from "./ar12-text-kit.js";
import { markBoth, unmark } from "./ar12-own-kit.js";
import { across, joins, admits, listed } from "./ar12-machines-kit.js";
import { boards, does } from "./ar12-own-tasks-kit.js";
import { grant, mallory, marked } from "./ar12-own-liar-kit.js";

type Service = Awaited<ReturnType<typeof assembled>>;
const slow = { timeout: 60_000 };

// Every row of the store, by table.
function rows(f: Service) {
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(row => String(row.name));
    return new Map(tables.map(name => [name, db.prepare(`SELECT * FROM "${name}"`).all().map(row => JSON.stringify(row))]));
  } finally { db.close(); }
}
const stored = (f: Service) => JSON.stringify([...rows(f)]);
// Puts something into the store from outside, as a fault would.
function put(f: Service, sql: string) {
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
  try { db.exec(sql); } finally { db.close(); }
}
async function leaves(f: Service, peer: Peer) {
  peer.socket.destroy();
  await until(() => !f.app.sessions.isConnected(peer.fingerprint), "the end of the connection");
}
// What the page sends for this chat.
function seen(f: Service, agentId: string) {
  const { tasks, agents } = f.view();
  return { kind: "remove", agentId, failing: agents.find(item => item.id === agentId)?.textsEnding ?? 0,
    tasks: tasks.filter(task => [task.owner, task.origin].includes(agentId) && !["completed", "cancelled", "failed", "superseded"].includes(task.phase))
      .map(task => ({ taskId: task.id, taskVersion: task.version })) };
}
const remove = (f: Service, agentId: string, extra: object = {}) => f.submit({ ...seen(f, agentId), ...extra });
// Refused for this reason, and nothing at all was written.
async function keeps(f: Service, outcome: () => Promise<Outcome>, code: Parameters<typeof refused>[1], words: RegExp) {
  const before = rows(f);
  assert.match(refused(await outcome(), code).message, words);
  // dash_clock is the time that the service saw last.
  for (const [table, now] of rows(f)) if (table !== "dash_clock") assert.deepEqual(now, before.get(table), table);
}

// Fable directs and Sable owns two accepted tasks. Moss is the primary builder now. The
// sessions of Fable and Sable are over, and Sable is not connected.
async function old(t: TestContext) {
  const f = await assembled(t);
  const { lead, builder, leadId, builderId } = await f.team();
  const tasks: string[] = [];
  for (const title of ["Light the canyon", "Paint the fence"]) {
    const id = await f.delivered({ title });
    assert.equal((await f.step(builder, "accept", id)).phase, "accepted");
    tasks.push(id);
  }
  const moss = await f.peer();
  const mossId = await f.start(moss, "Moss", "builder");
  confirmed(await f.submit({ kind: "role", agentId: mossId, role: "builder", primary: true }));
  for (const agentId of [leadId, builderId]) confirmed(await f.submit({ kind: "session", agentId, confirmed: false, durationMs: 30 * minute }));
  await leaves(f, builder);
  const end = () => { f.time.advance(31 * minute); f.settled("the end of two sessions"); };
  return { f, lead, builder, leadId, builderId, moss, mossId, tasks, end };
}

test("removing an old chat closes its open tasks in one step, and it leaves the list with its history kept", async t => {
  const { f, builderId, tasks, end } = await old(t);
  end();
  const before = rows(f);
  const open = await f.tab();
  assert.equal(f.agent("Sable").session !== null, true);
  const done = confirmed(await f.submit(seen(f, builderId)));
  assert.equal(done.summary, "Removed from the list. 2 open tasks closed as replaced.");
  await open.shows(view => !view.agents.some(item => item.id === builderId), "the chat to leave an open page");
  assert.deepEqual(open.view.past, [{ id: builderId, name: "Sable" }]);
  assert.deepEqual(tasks.map(id => [f.row(id).phase, f.row(id).owner, f.row(id).evidence]),
    tasks.map(() => ["superseded", builderId, "Closed because its chat was removed from the list."]));
  // Everything that was stored still is, but for the grant of the old session.
  const after = rows(f);
  for (const [table, all] of before) {
    if (["task_grants", "task_policy"].includes(table)) continue;
    const now = new Set(after.get(table));
    assert.deepEqual(all.filter(row => !now.has(row)), [], table);
  }
  assert.equal(after.get("task_grants")!.length, before.get("task_grants")!.length - 1);
  const { entries } = await f.history();
  assert.equal(entries.find(item => item.action === "remove")!.summary, "Sable: Removed from the list. 2 open tasks closed as replaced.");
  await f.restart();
  assert.equal(f.agent("Sable"), undefined);
  // The same request again is the receipt. A new one finds nothing.
  await keeps(f, () => f.submit({ kind: "remove", agentId: builderId, tasks: [], failing: 0 }), "unknown_target", /Nothing holds this chat/);
});

test("history still names a removed chat after the view has nothing of it any more", async t => {
  const { f, builderId, tasks, end } = await old(t);
  end();
  confirmed(await remove(f, builderId));
  put(f, `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<60)
    INSERT INTO task_history SELECT 'later-' || i, 1, 'create', json_set(snapshot, '$.version', 1, '$.owner', NULL, '$.phase', 'cancelled', '$.changedAt', ${f.view().now + 1})
    FROM n, task_history WHERE task_id='${tasks[0]}' AND version=1`);
  confirmed(await f.submit({ kind: "freeze", enabled: true }));
  assert.ok(!f.view().tasks.some(item => tasks.includes(item.id)));
  assert.ok(!f.view().past!.some(item => item.id === builderId));
  const page = await f.history(`?taskId=${tasks[0]}`) as HistoryPage;
  assert.ok(page.entries.some(item => item.actor === builderId && item.action === "accept"));
  assert.deepEqual(page.names, [{ id: builderId, name: "Sable" }]);
});

test("a repeat of the same request answers from its receipt", async t => {
  const { f, builderId, end } = await old(t);
  end();
  const intent = { ...seen(f, builderId), operationId: "again", expectedVersion: 1, policyVersion: f.view().policyVersion };
  confirmed(await f.app.actions.submit(intent as never));
  const before = stored(f);
  assert.equal(confirmed(await f.app.actions.submit(intent as never)).duplicate, true);
  refused(await f.app.actions.submit({ ...intent, tasks: [] } as never), "op_conflict");
  assert.equal(stored(f), before);
});

test("a chat that only directs is removed as well, once it was revoked as the primary one", async t => {
  const { f, lead, leadId, tasks, end } = await old(t);
  end();
  await keeps(f, () => remove(f, leadId), "conflict", /place of primary orchestrator\. Revoke its working session first/);
  await leaves(f, lead);
  await keeps(f, () => remove(f, leadId), "conflict", /place of primary orchestrator\. Revoke its working session first/);
  confirmed(await f.submit({ kind: "revoke", agentId: leadId }));
  assert.equal(f.agent("Fable").session, null);
  confirmed(await remove(f, leadId));
  assert.equal(f.agent("Fable"), undefined);
  assert.deepEqual(tasks.map(id => f.row(id).phase), ["superseded", "superseded"]);
  // The builder only stayed for these tasks.
  assert.equal(f.agent("Sable"), undefined);
});

test("a chat with a running or paused working session is refused", async t => {
  const { f, builderId } = await old(t);
  await keeps(f, () => remove(f, builderId), "conflict", /working session still runs/);
  confirmed(await f.submit({ kind: "pause", agentId: builderId, paused: true }));
  await keeps(f, () => remove(f, builderId), "conflict", /working session still runs/);
});

test("a working session without an end runs, for the chat itself and for the other one of a task", slow, async t => {
  const f = await assembled(t);
  const [fable, sable] = [await chat(f), await chat(f)];
  const fableId = await f.start(fable, "Fable", "orchestrator");
  const sableId = await f.start(sable, "Sable", "builder");
  const id = await f.delivered();
  sable.raw({ op: "accept", id, version: f.row(id).version, opId: "take" });
  await until(() => f.row(id).phase === "accepted", "the task to be taken");
  const moss = await f.start(await chat(f), "Moss", "builder");
  confirmed(await f.submit({ kind: "role", agentId: moss, role: "builder", primary: true }));
  const extend = async (agentId: string, durationMs: number | null) =>
    confirmed(await f.submit({ kind: "session", agentId, confirmed: false, durationMs }));
  await extend(sableId, null);
  await sable.leave();
  await fable.leave();
  f.time.advance(hour);
  await keeps(f, () => remove(f, sableId), "conflict", /^It has a working session without an end\. Revoke it first\.$/);
  confirmed(await f.submit({ kind: "pause", agentId: sableId, paused: true }));
  await keeps(f, () => remove(f, sableId), "conflict", /without an end\. Revoke it first/);
  // Fable directs the task and is gone. Sable still counts as working on it, and the other way round.
  confirmed(await f.submit({ kind: "revoke", agentId: fableId }));
  await keeps(f, () => remove(f, fableId), "conflict", /Another chat with a running working session/);
  assert.equal(f.agent("Sable").session!.expires, null);
  confirmed(await f.submit({ kind: "revoke", agentId: sableId }));
  assert.equal(f.agent("Sable").session, null);
  confirmed(await remove(f, sableId));
  assert.equal(f.agent("Sable"), undefined);
});

test("a connected chat is refused, also after its working session ended", async t => {
  const { f, builder, builderId, end } = await old(t);
  end();
  const back = await f.peer(builder.identity);
  assert.equal(f.agent("Sable").state, "expired");
  await keeps(f, () => remove(f, builderId), "conflict", /connected now/);
  await leaves(f, back);
  confirmed(await remove(f, builderId));
});

test("a task that runs, waits for a check or has an unknown outcome is never closed over", async t => {
  const f = await assembled(t);
  const { lead, builder, leadId, builderId } = await f.team();
  const id = await f.running(builder);
  const moss = await f.peer();
  confirmed(await f.submit({ kind: "role", agentId: await f.start(moss, "Moss", "builder"), role: "builder", primary: true }));
  for (const agentId of [leadId, builderId]) confirmed(await f.submit({ kind: "session", agentId, confirmed: false, durationMs: 30 * minute }));
  await leaves(f, builder);
  await leaves(f, lead);
  f.time.advance(31 * minute);
  for (const phase of ["running", "uncertain"]) {
    assert.equal(f.row(id).phase, phase);
    await keeps(f, () => remove(f, builderId), "conflict", /runs, waits for a check or has an unknown outcome/);
    if (phase === "running") confirmed(await f.operate("interrupt", id));
  }
  confirmed(await f.operate("reconcile", id, { outcome: "effect_observed", evidence }));
  assert.equal(f.row(id).phase, "verification");
  await keeps(f, () => remove(f, builderId), "conflict", /waits for a check/);
  confirmed(await f.operate("verify", id, { evidence }));
  // Nothing holds it any more, so it left by itself.
  assert.equal(f.agent("Sable"), undefined);
});

test("a task that another working chat takes part in is refused, from both sides", async t => {
  const { f, lead, leadId, builderId, tasks } = await old(t);
  confirmed(await f.submit({ kind: "session", agentId: leadId, confirmed: false, durationMs: 8 * hour }));
  f.time.advance(31 * minute);
  await keeps(f, () => remove(f, builderId), "conflict", /Another chat with a running working session/);
  // The other way round: the owner works, and the one that directs is gone.
  confirmed(await f.submit({ kind: "session", agentId: builderId, confirmed: false, durationMs: 8 * hour }));
  confirmed(await f.submit({ kind: "revoke", agentId: leadId }));
  await lead.closed;
  assert.equal(f.row(tasks[0]!).origin, leadId);
  await keeps(f, () => remove(f, leadId), "conflict", /Another chat with a running working session/);
});

test("anything that is not as the page showed it refuses the whole action", async t => {
  const { f, builderId, tasks, end } = await old(t);
  end();
  const shown = seen(f, builderId);
  await keeps(f, () => f.submit({ ...shown, tasks: shown.tasks.slice(1) }), "stale", /open tasks of this chat changed/);
  await keeps(f, () => f.submit({ ...shown, tasks: [] }), "stale", /open tasks of this chat changed/);
  await keeps(f, () => f.submit({ ...shown, tasks: [...shown.tasks, { taskId: "other", taskVersion: 1 }] }), "stale", /open tasks of this chat changed/);
  await keeps(f, () => f.submit({ ...shown, policyVersion: f.view().policyVersion - 1 }), "stale", /rules changed/);
  await keeps(f, () => f.submit({ ...shown, tasks: [...shown.tasks, shown.tasks[0]!] }), "invalid", /tasks/);
  await keeps(f, () => f.submit({ ...shown, actor: "operator" }), "invalid", /not valid/);
  confirmed(await f.operate("correct", tasks[1]!, { instruction: "Paint it blue" }));
  await keeps(f, () => f.submit(shown), "stale", /open tasks of this chat changed/);
  // Frozen or on hold, an old chat can still go.
  confirmed(await f.submit({ kind: "freeze", enabled: true }));
  confirmed(await remove(f, builderId));
});

test("more tasks than one action closes are refused with their number", async t => {
  const { f, builderId, tasks, end } = await old(t);
  end();
  put(f, `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<49)
    INSERT INTO task_history SELECT 'copy-' || i, 1, 'create', json_set(snapshot, '$.version', 1) FROM n, task_history WHERE task_id='${tasks[0]}' AND version=3`);
  await keeps(f, () => f.submit({ kind: "remove", agentId: builderId, tasks: [], failing: 0 }), "capacity", /51 open tasks/);
});

test("a step that fails undoes every step before it", async t => {
  const { f, builderId, tasks, end } = await old(t);
  end();
  put(f, "CREATE TRIGGER fault BEFORE DELETE ON task_grants BEGIN SELECT RAISE(ABORT, 'disk'); END");
  const before = stored(f);
  refused(await remove(f, builderId), "failed");
  assert.equal(stored(f), before);
  assert.deepEqual(tasks.map(id => f.row(id).phase), ["accepted", "accepted"]);
  put(f, "DROP TRIGGER fault; CREATE TRIGGER fault BEFORE INSERT ON task_history WHEN NEW.task_id='" + tasks[1] + "' BEGIN SELECT RAISE(ABORT, 'disk'); END");
  const again = stored(f);
  refused(await remove(f, builderId), "failed");
  assert.equal(stored(f), again);
});

test("a waiting message that would fail is counted, and one more than the page said refuses", async t => {
  const f = await assembled(t);
  const [fable, sable, moss] = [await chat(f), await chat(f), await chat(f)];
  const fableId = await f.start(fable, "Fable", "orchestrator");
  const builderId = await f.start(sable, "Sable", "builder");
  const task = await f.delivered();
  sable.raw({ op: "accept", id: task, version: f.row(task).version, opId: "take" });
  await until(() => f.row(task).phase === "accepted", "the task to be taken");
  const mossId = await f.start(moss, "Moss", "builder");
  const say = (to: object, text: string) => f.submit({ kind: "message", to, text, taskId: null, replyTo: null, ackRequested: false });
  await moss.leave();
  await route(f, "builder", "builder");
  assert.equal((await sable.call("send", { opId: opId(), to: { agent: mossId }, text: "From Sable" })).error, undefined);
  await sable.leave();
  // For the role it waits for the next primary builder, so it does not count.
  confirmed(await say({ kind: "role", role: "builder" }, "For the role"));
  assert.equal(f.agent("Sable").textsEnding, 1);
  confirmed(await say({ kind: "agent", id: builderId }, "For Sable"));
  confirmed(await say({ kind: "agent", id: mossId }, "For Moss"));
  confirmed(await f.submit({ kind: "role", agentId: mossId, role: "builder", primary: true }));
  await fable.leave();
  confirmed(await f.submit({ kind: "revoke", agentId: fableId }));
  confirmed(await f.submit({ kind: "session", agentId: builderId, confirmed: false, durationMs: 30 * minute }));
  f.time.advance(31 * minute);
  // The one for it, and the one that it wrote.
  assert.equal(f.agent("Sable").textsEnding, 2);
  await keeps(f, () => remove(f, builderId, { failing: 1 }), "stale", /fail 2 waiting messages now/);
  assert.match(confirmed(await remove(f, builderId)).summary, /2 waiting messages failed because of this\.$/);
  const state = (text: string) => f.view().messages.find(item => item.text === text)!.deliveries[0]!.state;
  assert.deepEqual([state("For Sable"), state("For the role"), state("From Sable"), state("For Moss")], ["failed", "queued", "failed", "queued"]);
});

test("a removed chat comes back as a new client that has nothing of the old one", async t => {
  const { f, builder, builderId, tasks, end } = await old(t);
  end();
  confirmed(await remove(f, builderId));
  const back = await f.peer(builder.identity);
  assert.equal(back.fingerprint, builder.fingerprint);
  assert.deepEqual(f.view().clients.map(item => item.id).filter(id => id === back.fingerprint), [back.fingerprint]);
  assert.equal(f.agent("Sable"), undefined);
  assert.equal((await back.call({ op: "read", id: tasks[0]! })).error, "unpaired");
  const next = await f.start(back, "Sable", "builder", { tier: "A" });
  assert.notEqual(next, builderId);
  assert.deepEqual([f.agent("Sable").primary, f.agent("Sable").tier, f.agent("Sable").textsEnding], [false, "A", undefined]);
  assert.equal((await back.call({ op: "read", id: tasks[0]! })).error, "forbidden");
  // The old name stays with the old work.
  assert.deepEqual(f.view().past, [{ id: builderId, name: "Sable" }]);
});

test("a builder that was removed and comes back as a reviewer cannot check its own work", async t => {
  const f = await assembled(t);
  const { lead, builder, leadId, builderId } = await f.team();
  const work = await f.running(builder, { work: "security" });
  confirmed(await f.operate("interrupt", work));
  confirmed(await f.operate("reconcile", work, { outcome: "no_effect", evidence }));
  const moss = await f.peer();
  const mossId = await f.start(moss, "Moss", "builder");
  const left = await f.delivered();
  assert.equal((await f.step(builder, "accept", left)).phase, "accepted");
  confirmed(await f.operate("handoff", work, { target: mossId, evidence }));
  for (const op of ["acknowledge", "start"]) assert.equal((await f.step(moss, op, work)).error, undefined, op);
  assert.equal((await f.step(moss, "report", work, { evidence })).phase, "verification");
  confirmed(await f.submit({ kind: "role", agentId: mossId, role: "builder", primary: true }));
  confirmed(await f.submit({ kind: "revoke", agentId: builderId }));
  confirmed(await f.submit({ kind: "session", agentId: leadId, confirmed: false, durationMs: 30 * minute }));
  f.time.advance(31 * minute);
  confirmed(await remove(f, builderId));
  confirmed(await f.submit({ kind: "session", agentId: leadId, confirmed: false, durationMs: 2 * hour }));
  const back = await f.peer(builder.identity);
  await f.start(back, "Reed", "reviewer");
  assert.equal((await f.step(back, "verify", work, { evidence })).error, "forbidden");
  const iris = await f.peer();
  await f.start(iris, "Iris", "reviewer");
  assert.equal((await f.step(iris, "verify", work, { evidence })).phase, "completed");
  void lead;
});

// The preview shows the same, see "shows chats of other paired computers" in dashboard/e2e/chats.spec.ts.
test("a revoked chat of another computer without an open task leaves the list, whether its home still lists it or not", slow, async t => {
  const { host, away, iris, irisThere } = await across(t);
  await joins(away, "Heron", "builder");
  const heronThere = await admits(host, "Heron", "builder");
  // Iris gets a new session at home, so her old one is not listed there any more.
  await iris.leave();
  confirmed(await away.submit({ kind: "revoke", agentId: iris.id }));
  await away.start(await chat(away, iris.identity, { client: "codex", folder: "/work/Again" }), "Iris", "reviewer");
  await until(() => host.agent("Iris").unlisted, "the end of the old chat at home");
  assert.deepEqual([host.agent("Iris").kind, host.agent("Heron").kind, "unlisted" in host.agent("Heron")], ["remote", "remote", false]);
  assert.equal(host.agent("Heron").state, "waiting");
  for (const [name, agentId] of [["Iris", irisThere], ["Heron", heronThere]] as const) {
    confirmed(await host.submit({ kind: "revoke", agentId }));
    assert.equal(host.agent(name), undefined, name);
    assert.ok(!host.view().agents.some(item => item.id === agentId), name);
  }
  await settle(200);
  assert.deepEqual(host.view().agents.map(item => item.name), ["Sable"]);
});

test("a chat of another computer is removed here only, and its home does not bring it back", slow, async t => {
  const pair = await boards(t);
  const { host, away, hostId, awayId, fable, sable, heron, heronThere } = pair;
  const id = await host.delivered();
  sable.raw({ op: "accept", id, version: host.row(id).version, opId: "take" });
  await until(() => host.row(id).phase === "accepted", "the task to be taken");
  confirmed(await host.operate("handoff", id, { target: heronThere, evidence }));
  assert.equal((await does(host, heron, hostId, "acknowledge", id)).phase, "accepted");
  await until(() => away.agent("Heron").worksAt?.[0]?.tasks === 1, "the work on its own page");
  // The end of the mark ends the session here, and at home it goes on.
  confirmed(await unmark(host, awayId));
  await until(() => host.agent("Heron").session === null, "the end of the session here");
  await fable.leave();
  confirmed(await host.submit({ kind: "revoke", agentId: host.agent("Fable").id }));
  confirmed(await remove(host, heronThere));
  assert.equal(host.agent("Heron"), undefined);
  assert.deepEqual(host.view().past!.find(item => item.id === heronThere), { id: heronThere, name: "Heron", machine: awayId });
  // With the marks again its home names it as before. It lists it, and here it stays out.
  // Its home first has to hear that the mark ended, or it refuses a second one.
  await until(() => !away.machine(hostId)!.own?.here, "the end of the mark at its home");
  await markBoth(pair);
  await settle(200);
  assert.equal(away.agent("Heron").id, heron.id);
  assert.equal(host.agent("Heron"), undefined);
  // A new working session at home is a new decision there, as after a revoke here.
  confirmed(await away.submit({ kind: "revoke", agentId: heron.id }));
  await away.start(await chat(away, heron.identity), "Heron", "builder");
  await until(() => host.agent("Heron"), "the new session here");
  assert.notEqual(host.agent("Heron").id, heronThere);
});

test("removing the old agent of a chat that has another working session here leaves that one alone", slow, async t => {
  const { host, awayId, fable, sable, heron, heronThere } = await boards(t);
  const id = await host.delivered();
  sable.raw({ op: "accept", id, version: host.row(id).version, opId: "take" });
  await until(() => host.row(id).phase === "accepted", "the task to be taken");
  confirmed(await host.operate("handoff", id, { target: heronThere, evidence }));
  confirmed(await unmark(host, awayId));
  await fable.leave();
  confirmed(await host.submit({ kind: "revoke", agentId: host.agent("Fable").id }));
  await until(() => listed(host, "Heron"), "the chat as a client");
  const next = await host.start({ fingerprint: listed(host, "Heron")!.id }, "Heron two", "builder");
  confirmed(await remove(host, heronThere));
  assert.equal(host.agent("Heron"), undefined);
  assert.equal(host.agent("Heron two").id, next);
  // Refused would keep its home from telling anything about the new session.
  assert.deepEqual(rows(host).get("dash_own_chats")!.map(row => JSON.parse(row)).filter(row => row.refused), []);
  void heron;
});

// Mallory of his other computer has an old agent here that owns a task, and a second one, because
// its home left it out once and named it again. again() is home that extends the same working session.
async function twice(t: TestContext) {
  const { f, line } = await marked(t);
  const fable = await chat(f), sable = await chat(f);
  const fableId = await f.start(fable, "Fable", "orchestrator");
  await f.start(sable, "Sable", "builder");
  const id = await f.delivered();
  sable.raw({ op: "accept", id, version: f.row(id).version, opId: "take" });
  await until(() => f.row(id).phase === "accepted", "the task to be taken");
  await line.does({ grants: [grant(mallory)] });
  const oldId = f.agent("Mallory").id;
  put(f, `UPDATE task_history SET snapshot=json_set(snapshot, '$.owner', '${oldId}') WHERE task_id='${id}'`);
  await line.does({ grants: [] });
  assert.equal(f.agent("Mallory").session, null);
  await fable.leave();
  confirmed(await f.submit({ kind: "revoke", agentId: fableId }));
  await line.does({ grants: [grant(mallory)] });
  const mine = () => f.view().agents.filter(item => item.name === "Mallory");
  assert.equal(f.row(id).owner, oldId);
  assert.equal(mine().length, 2);
  return { f, line, id, oldId, secondId: mine().find(item => item.id !== oldId)!.id, mine,
    ends: () => line.does({ grants: [grant(mallory, { left: 0 })] }), again: () => line.does({ grants: [grant(mallory, { left: 2 * hour })] }) };
}
const refusals = (f: Service) => rows(f).get("dash_own_chats")!.map(row => JSON.parse(row)).filter(row => row.refused);

test("a removed chat stays out when its home extends a second session that was over and not on the list", slow, async t => {
  const { f, line, oldId, mine, ends, again } = await twice(t);
  await ends();
  assert.deepEqual(mine().map(item => item.id), [oldId]);
  confirmed(await remove(f, oldId));
  assert.deepEqual(mine(), []);
  await again();
  assert.deepEqual(mine(), []);
  // Also after it was left out once more. A new working session there is a new decision.
  await line.does({ grants: [] });
  await again();
  assert.deepEqual(mine(), []);
  await line.does({ grants: [grant("cc".repeat(16))] });
  assert.equal(mine().length, 1);
});

test("a second session that runs is left alone by the removal, and its home still extends it", slow, async t => {
  const { f, oldId, secondId, mine, ends, again } = await twice(t);
  confirmed(await remove(f, oldId));
  assert.deepEqual(refusals(f), []);
  assert.deepEqual(mine().map(item => item.id), [secondId]);
  await ends();
  await again();
  assert.deepEqual(mine().map(item => [item.id, item.session!.expires! > f.view().now]), [[secondId, true]]);
});

test("a revoke of a chat with two agents here decides as before, for the one that has the session", slow, async t => {
  const { f, oldId, secondId, mine, ends, again } = await twice(t);
  // The old one has nothing to revoke, whether the second one runs or is over.
  await keeps(f, () => f.submit({ kind: "revoke", agentId: oldId }), "unknown_target", /./);
  await ends();
  await keeps(f, () => f.submit({ kind: "revoke", agentId: oldId }), "unknown_target", /./);
  assert.deepEqual(refusals(f), []);
  await again();
  assert.equal(mine().length, 2);
  // The session itself, once it is over. It has left the list, and it stays out.
  await ends();
  confirmed(await f.submit({ kind: "revoke", agentId: secondId }));
  assert.equal(refusals(f).length, 1);
  await again();
  assert.deepEqual(mine().map(item => item.id), [oldId]);
});

test("without the parts that know connections and messages nothing can be removed", async t => {
  const { workspace } = await import("./ar4-actions-fixture.js");
  const f = workspace(t);
  const before = f.stored();
  refused(await f.submit({ kind: "remove", agentId: f.builder, tasks: [], failing: 0, policyVersion: f.policy() }), "unavailable");
  assert.equal(f.stored(), before);
});
