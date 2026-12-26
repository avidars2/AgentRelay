// The operator's day on the assembled service, over the real HTTP host, event
// socket and private agent socket.
import assert from "node:assert/strict";
import { test } from "node:test";
import { paths } from "../dashboard/src/live/contracts/wire.js";
import { assembled, hour, minute } from "./ar4-assembly-fixture.js";
import { confirmed, refused, task } from "./ar4-actions-fixture.js";
import { call, json, openTab, signIn, tokenOf } from "./ar4-host-support.js";

test("the launch link works once and only its proof opens the workspace", async t => {
  const f = await assembled(t);
  const link = f.app.launch();
  const exchange = () => call(f.app, paths.session, json({ token: tokenOf(link) }, { origin: f.app.origin }));
  const first = await exchange();
  assert.equal(first.status, 200);
  assert.equal((await exchange()).status, 401);
  assert.equal((await call(f.app, "/")).status, 200);
  // Without the proof there is no history, no action and no event socket.
  const freeze = { operationId: "x", expectedVersion: 1, kind: "freeze", enabled: true, policyVersion: 1 };
  assert.equal((await call(f.app, paths.history, { headers: { "sec-fetch-site": "same-origin" } })).status, 401);
  assert.equal((await call(f.app, paths.intents, json(freeze, { origin: f.app.origin }))).status, 401);
  assert.equal(await openTab(f.app, { origin: f.app.origin, "sec-websocket-protocol": "agentrelay.events" }), 401);
  assert.equal(f.view().frozen, false);

  const { view } = await f.tab();
  assert.deepEqual([view.name, view.mode, view.agents, view.tasks, view.omitted],
    ["Studio", "live", [], [], { tasks: 0, messages: 0 }]);
  assert.deepEqual(view.machines.map(item => [item.name, item.host, item.trust, item.identityWarning]),
    [["Studio desk", true, "paired", null]]);
  // Everything is connected except pairing, which was not asked for, and the switch for remote
  // browsers with the time of a proof there, which nothing joins yet.
  const off = Object.entries(view.capabilities).filter(([, item]) => !item.available).map(([kind]) => kind);
  assert.deepEqual(off, ["remote_view", "remote_minutes", "device"]);
  assert.equal(f.app.devices.port(), null);
  assert.equal(f.vault.seen.size, 0);
});

test("a task goes from the operator to an agent and back, and two tabs see every step", async t => {
  const f = await assembled(t);
  const [one, two] = [await f.tab(), await f.tab()];
  const both = async (check: Parameters<typeof one.shows>[0], what: string) => {
    await one.shows(check, what);
    await two.shows(check, what);
  };
  const lead = await f.peer();
  await both(view => view.clients.length === 1, "a waiting client");
  const builder = await f.peer();
  await f.start(lead, "Fable", "orchestrator");
  const builderId = await f.start(builder, "Sable", "builder");
  await both(view => view.agents.length === 2 && !view.clients.length, "two agents");
  const id = await f.create({ title: "Light the hall" });
  const phase = (wanted: string) => both(view => view.tasks.some(item => item.id === id && item.phase === wanted), wanted);
  await phase("created");
  confirmed(await f.operate("deliver", id));
  await phase("delivered");
  assert.equal((await f.step(builder, "accept", id)).phase, "accepted");
  await phase("accepted");
  assert.equal((await f.step(builder, "start", id)).execute, true);
  await phase("running");
  assert.equal(one.view.agents.find(item => item.id === builderId)!.state, "working");
  assert.equal((await f.step(builder, "report", id, { evidence: f.evidence })).phase, "verification");
  await phase("verification");
  confirmed(await f.operate("verify", id, { evidence: "Looked at it" }));
  await phase("completed");
  assert.deepEqual(one.view, { ...two.view, now: one.view.now });
  assert.deepEqual({ ...f.view(), now: 0 }, { ...one.view, now: 0 });
  assert.equal((await f.history(`?taskId=${id}`)).entries.length > 5, true);
});

test("work above the tier waits for the operator, who approves one and denies another", async t => {
  const f = await assembled(t);
  const { builder } = await f.team();
  const waiting = async () => {
    const id = await f.delivered({ work: "push", title: "Push the hall" });
    await f.step(builder, "accept", id);
    const refusedStart = await f.step(builder, "start", id);
    assert.equal(refusedStart.execute, undefined, JSON.stringify(refusedStart));
    const approval = f.view().approvals.find(item => item.taskId === id)!;
    assert.deepEqual([approval.kind, approval.tier, approval.target], ["work", "B", "No repository"]);
    return { id, approval };
  };
  const yes = await waiting();
  confirmed(await f.operate("decide", yes.id, { approvalId: yes.approval.id, approved: true, note: "Go" }));
  assert.equal((await f.step(builder, "start", yes.id)).execute, true);
  await f.step(builder, "report", yes.id, { evidence: f.evidence });

  const no = await waiting();
  confirmed(await f.operate("decide", no.id, { approvalId: no.approval.id, approved: false, note: "Not today" }));
  assert.equal(f.view().approvals.some(item => item.taskId === no.id), false);
  assert.notEqual((await f.step(builder, "start", no.id)).execute, true);
  // The decision was made for one version. It cannot be used again.
  assert.equal((await f.submit({ kind: "decide", taskId: no.id, taskVersion: no.approval.taskVersion,
    approvalId: no.approval.id, approved: true, note: "Again" })).status, "denied");
});

test("freeze stops new work and still lets running work report", async t => {
  const f = await assembled(t);
  const { builder } = await f.team();
  const running = await f.running(builder);
  const next = await f.delivered();
  const waiting = await f.create();
  confirmed(await f.submit({ kind: "freeze", enabled: true }));
  assert.equal(f.view().frozen, true);
  assert.equal((await f.step(builder, "accept", next)).error, "frozen");
  refused(await f.operate("deliver", waiting), "frozen");
  assert.equal((await f.step(builder, "report", running, { evidence: f.evidence })).phase, "verification");
  // It outlives the service, and ends only when the operator says so.
  await f.restart();
  assert.equal(f.view().frozen, true);
  confirmed(await f.submit({ kind: "freeze", enabled: false }));
  const back = await f.peer(builder.identity);
  assert.equal((await f.step(back, "accept", next)).phase, "accepted");
});

test("a paused agent takes nothing new, also when it hands out work, and reports what it has", async t => {
  const f = await assembled(t);
  const { lead, leadId, builder, builderId } = await f.team();
  const running = await f.running(builder);
  const next = await f.delivered();
  for (const agentId of [leadId, builderId]) confirmed(await f.submit({ kind: "pause", agentId, paused: true }));
  assert.deepEqual(f.view().agents.map(item => [item.session!.paused, item.state]), [[true, "paused"], [true, "paused"]]);
  assert.equal((await f.step(builder, "accept", next)).error, "paused");
  assert.equal((await lead.call({ op: "create", opId: "c1", id: "c1", work: "edit", instruction: "More" })).error, "paused");
  assert.equal((await f.step(builder, "report", running, { evidence: f.evidence })).phase, "verification");
  confirmed(await f.submit({ kind: "pause", agentId: builderId, paused: false }));
  assert.equal((await f.step(builder, "accept", next)).phase, "accepted");
});

test("a session ends on time without any traffic and does not come back by itself", async t => {
  const f = await assembled(t);
  const { builder, builderId } = await f.team();
  const open = await f.tab();
  const next = await f.delivered();
  f.time.advance(2 * hour - 1);
  assert.equal(f.agent("Sable").state, "waiting");
  f.time.advance(1);
  await open.shows(view => view.agents.every(item => item.state === "expired"), "both sessions over");
  f.settled("an ended session");
  assert.ok((await f.step(builder, "accept", next)).error);
  const back = await f.restart().then(() => f.peer(builder.identity));
  assert.equal(f.agent("Sable").state, "expired");
  assert.ok((await f.step(back, "accept", next)).error);
  confirmed(await f.submit({ kind: "session", agentId: builderId, confirmed: false, durationMs: 30 * minute }));
  assert.deepEqual([f.agent("Sable").id, f.agent("Sable").state], [builderId, "waiting"]);
  assert.equal(f.agent("Sable").session!.expires, f.time.clock() + 30 * minute);
});

test("revoking an agent closes its connection and leaves its running work unknown under its last role", async t => {
  const f = await assembled(t);
  const { builder, builderId } = await f.team();
  const id = await f.running(builder);
  confirmed(await f.submit({ kind: "revoke", agentId: builderId }));
  await builder.closed;
  assert.equal(f.row(id).phase, "uncertain");
  const gone = f.agent("Sable");
  assert.deepEqual([gone.role, gone.primary, gone.tier, gone.session, gone.state], ["builder", false, "B", null, "expired"]);
  // The same key is only a waiting client again.
  await f.peer(builder.identity);
  assert.deepEqual(f.view().clients.map(item => item.fingerprint), [builder.fingerprint]);
  const actions = (await f.history("?importantOnly=true")).entries.filter(item => item.category === "authority");
  assert.ok(actions.some(item => /Sable/.test(item.summary)), JSON.stringify(actions));
});

test("roles change and a replacement takes over the primary place with its tasks", async t => {
  const f = await assembled(t);
  const { builderId } = await f.team();
  const spare = await f.peer();
  const spareId = await f.start(spare, "Moss", "reviewer");
  confirmed(await f.submit({ kind: "role", agentId: spareId, role: "builder", primary: false }));
  assert.deepEqual([f.agent("Moss").role, f.agent("Moss").primary], ["builder", false]);
  const id = await f.delivered();
  const { version } = f.row(id);
  confirmed(await f.submit({ kind: "replace", agentId: builderId, replacementId: spareId, evidence: "Sable is away",
    tasks: f.row(id).owner ? [{ taskId: id, taskVersion: version }] : [] }));
  assert.deepEqual([f.agent("Moss").primary, f.agent("Sable").primary], [true, false]);
  assert.equal((await f.step(spare, "accept", id)).phase, "accepted");
});

test("a restart from the same store shows the same workspace with running work unknown", async t => {
  const f = await assembled(t);
  const { builder } = await f.team();
  const done = await f.running(builder, { title: "Done" });
  await f.step(builder, "report", done, { evidence: f.evidence });
  confirmed(await f.operate("verify", done, { evidence: "Fine" }));
  confirmed(await f.submit({ kind: "route", from: "orchestrator", to: "builder", tier: "B" }));
  const id = await f.running(builder, { title: "Under way" });
  const before = f.view();
  await f.restart();
  assert.equal(f.app.recovered, 1);
  const after = f.view();
  assert.equal(f.row(id).phase, "uncertain");
  const fixed = (view: typeof before) => ({ policyVersion: view.policyVersion, frozen: view.frozen, routes: view.routes,
    tasks: view.tasks.map(item => item.id === id ? item.id : item), machines: view.machines.map(item => item.id),
    agents: view.agents.map(({ id, name, role, primary, tier, session }) => ({ id, name, role, primary, tier, session })) });
  assert.deepEqual(fixed(after), fixed(before));
  assert.deepEqual(after.agents.map(item => item.state), ["offline", "offline"]);
  // Nothing starts again. The operator says what happened.
  confirmed(await f.operate("reconcile", id, { outcome: "no_effect", evidence: "Nothing was changed" }));
});

test("signing out ends that browser at once and no other", async t => {
  const f = await assembled(t);
  await f.team();
  const other = await signIn(f.app);
  const [mine, theirs] = [await f.tab(), await f.tab(other)];
  assert.equal((await call(f.app, paths.session, { method: "DELETE", headers: f.session.write })).status, 200);
  await mine.open.end();
  const body = { operationId: "late", expectedVersion: 1, kind: "create", task: task() };
  assert.equal((await call(f.app, paths.intents, json(body, f.session.write))).status, 401);
  assert.equal(await openTab(f.app, f.session.upgrade), 401);
  confirmed((await call(f.app, paths.intents, json(body, other.write))).json());
  await theirs.shows(view => view.tasks.length === 1, "the tab that is still signed in");
});
