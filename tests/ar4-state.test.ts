import assert from "node:assert/strict";
import { test } from "node:test";
import { applyDelta, limits } from "../dashboard/src/live/contracts/wire.js";
import { find, grantMs, keys, machine, message, start, studio, taskOf, world } from "./ar4-state-fixture.js";

const note = { evidence: "checked-the-local-log" };

test("a live view maps every field from service state and says unknown otherwise", t => {
  const s = studio(t);
  s.connect(keys.stranger);
  s.messages.rows.push(message("m1", start));
  s.messages.silent.add(s.reviewer);
  s.accepted("canyon", "push", { resources: ["mesh"] });
  let view = s.state.snapshot();
  s.state.invalidate();
  // Policy, tasks, sessions and routes. The accepted task adds three rule
  // checks, three more find the tier behind its approval request, and one
  // finds since when it waits.
  assert.equal(s.sql(() => { view = s.state.snapshot(); }), 11);

  const { tasks, agents, approvals, ...rest } = view;
  assert.deepEqual(rest, {
    id: "ar3", name: "Studio", version: 1, policyVersion: 4, mode: "live", now: start, frozen: false,
    machines: [machine("studio", true)],
    clients: [{ id: keys.stranger, machine: null, fingerprint: keys.stranger, connectedAt: start }],
    messages: [message("m1", start)], omitted: { tasks: 0, messages: 0 }, routes: [],
    capabilities: s.capabilities
  });
  assert.deepEqual(tasks, [{
    id: "canyon", version: 3, revision: 1, activeRevision: null, title: "canyon",
    instruction: "Shape the canyon", alternative: null, work: "push", phase: "accepted", hold: null,
    owner: s.builder, origin: s.origin, progress: null, repository: null, milestone: null, priority: null,
    requires: [], resources: ["mesh"], check: "review", report: null, evidence: null,
    pending: "work_approval", overdue: false, changedAt: start, under: { assign: "B", work: "B" }
  }]);
  const unknown = { provider: null, model: null, usage: null };
  const session = { expires: start + grantMs, paused: false };
  assert.deepEqual(agents, [
    { id: s.origin, name: "Orchestrator " + s.origin.slice(0, 8), machine: "studio", role: "orchestrator",
      primary: true, tier: "B", state: "waiting", ...unknown, reportsTo: null, session,
      messaging: { available: true } },
    { id: s.builder, name: "Builder " + s.builder.slice(0, 8), machine: "mobile", role: "builder",
      primary: true, tier: "B", state: "waiting", ...unknown, reportsTo: s.origin, session,
      messaging: { available: true } },
    { id: s.reviewer, name: "Reviewer " + s.reviewer.slice(0, 8), machine: null, role: "reviewer",
      primary: true, tier: "B", state: "offline", ...unknown, reportsTo: null, session,
      messaging: { available: false, reason: "This client cannot receive messages." } }
  ]);
  assert.deepEqual(approvals, [{
    id: "gate-canyon-3", taskId: "canyon", taskVersion: 3, revision: 1, kind: "work",
    action: "Start push work for “canyon”", requester: s.builder, target: "No repository",
    scope: ["push", "mesh"], tier: "B", requestedAt: start,
    impact: "Other people can see the pushed branch."
  }]);
  // No key, receipt or policy stamp of the journal reaches the view.
  assert.doesNotMatch(JSON.stringify({ tasks, agents, approvals }), /a{32}|b{32}|d{32}|opId|"policy"/);
});

test("labels recorded with a task reach the view, its approval, history and search", t => {
  const s = studio(t);
  s.operator({ op: "tier", session: s.builder, tier: "A" });
  s.create("plain", "build", { resources: ["cache"] });
  const { job } = s.operator({ op: "read", id: "plain" }) as { job: object };
  // The create action of #36 stores the same record with these labels.
  const labels = { title: "Bake the Canyon lighting", repository: "example-game",
    milestone: "Canyon playtest", priority: 2 };
  s.record("lights", 1, "create", { ...job, ...labels, phase: "accepted", owner: s.builder });
  const view = s.state.snapshot();
  const pick = ({ title, repository, milestone, priority }: typeof view.tasks[0]) =>
    ({ title, repository, milestone, priority });
  assert.deepEqual(pick(taskOf(view, "lights")), labels);
  assert.deepEqual(pick(taskOf(view, "plain")), { title: "plain", repository: null, milestone: null, priority: null });
  assert.deepEqual(view.approvals.map(({ taskId, action, target }) => ({ taskId, action, target })), [{
    taskId: "lights", action: "Start build work for “Bake the Canyon lighting”", target: "example-game"
  }]);
  assert.deepEqual(s.state.history({ search: "canyon LIGHT" }).entries.map(entry => entry.summary),
    ["Created “Bake the Canyon lighting”."]);
});

test("each task change arrives as one delta that reproduces the next snapshot", t => {
  const s = studio(t);
  const other = s.grant(keys.second, "builder");
  const tab = s.tab();
  let seen = 0;
  // Commits, tells the provider once and checks what the tab now shows.
  function step(run: () => void) {
    s.advance(1_000);
    run();
    s.state.invalidate();
    assert.equal(tab.deltas.length, ++seen);
    assert.equal(tab.resyncs, 0);
    assert.deepEqual(tab.view, s.state.snapshot());
    assert.equal(tab.view.version, seen + 1);
    return tab.view;
  }
  const job = (id = "job") => taskOf(tab.view, id);
  const agent = (id: string) => find(tab.view.agents, id);

  step(() => s.create("job"));
  assert.deepEqual([job().phase, job().version, job().owner, job().pending], ["created", 1, null, null]);
  step(() => s.act(keys.issuer, "deliver", "job", 1));
  assert.equal(job().phase, "delivered");
  step(() => s.act(keys.builder, "accept", "job", 2));
  assert.deepEqual([job().phase, job().owner, agent(s.builder).reportsTo], ["accepted", s.builder, s.origin]);
  step(() => s.act(keys.builder, "start", "job", 3));
  assert.deepEqual([job().phase, job().activeRevision, agent(s.builder).state], ["running", 1, "working"]);
  step(() => s.act(keys.builder, "report", "job", 4, { evidence: "built-and-opened" }));
  // A report is a result, not the reason for a hold or a decision.
  assert.deepEqual([job().phase, job().report, job().evidence, agent(s.builder).state],
    ["verification", "built-and-opened", null, "waiting"]);
  step(() => s.act(keys.issuer, "verify", "job", 5, note));
  assert.deepEqual([job().phase, job().activeRevision, job().evidence, job().changedAt],
    ["completed", null, note.evidence, s.clock()]);

  step(() => s.create("held"));
  step(() => s.act(keys.issuer, "block", "held", 1, { evidence: "the-asset-is-missing" }));
  assert.deepEqual([job("held").hold, job("held").evidence], ["blocked", "the-asset-is-missing"]);
  step(() => s.act(keys.issuer, "correct", "held", 2, { instruction: "Use the spare asset" }));
  // The hold keeps its reason through a later change that brings no note.
  assert.deepEqual([job("held").revision, job("held").instruction, job("held").hold, job("held").evidence],
    [2, "Use the spare asset", "blocked", "the-asset-is-missing"]);
  step(() => s.act("", "resolve", "held", 3, { evidence: "the-asset-arrived" }));
  assert.deepEqual([job("held").hold, job("held").evidence], [null, "the-asset-arrived"]);

  step(() => s.create("crossed"));
  step(() => s.act(keys.issuer, "correct", "crossed", 1, { instruction: "Use merge B" }));
  step(() => s.act(keys.issuer, "correct", "crossed", 1, { instruction: "Use merge C" }));
  assert.deepEqual([job("crossed").hold, job("crossed").instruction, job("crossed").alternative, job("crossed").revision],
    ["conflict", "Use merge B", "Use merge C", 2]);
  step(() => s.act(keys.issuer, "cancel", "crossed", 3));
  assert.equal(job("crossed").phase, "cancelled");

  step(() => s.accepted("moved"));
  step(() => s.act(keys.builder, "start", "moved", 3));
  step(() => s.act("", "interrupt", "moved", 4));
  assert.deepEqual([job("moved").phase, job("moved").activeRevision], ["uncertain", 1]);
  step(() => s.act("", "reconcile", "moved", 5, { ...note, outcome: "partial" }));
  assert.equal(job("moved").hold, "partial");
  step(() => s.act("", "reconcile", "moved", 6, { ...note, outcome: "no_effect" }));
  assert.deepEqual([job("moved").phase, job("moved").hold, job("moved").activeRevision], ["accepted", null, null]);
  step(() => s.act("", "handoff", "moved", 7, { ...note, target: other }));
  assert.deepEqual([job("moved").phase, job("moved").owner, agent(other).reportsTo],
    ["correction", other, s.origin]);
  step(() => s.act("", "fail", "moved", 8, { evidence: "the-machine-was-lost" }));
  assert.deepEqual([job("moved").phase, job("moved").evidence, agent(other).reportsTo],
    ["failed", "the-machine-was-lost", null]);
  // Rows keep the order in which the tasks were created.
  assert.deepEqual(tab.view.tasks.map(item => item.id), ["job", "held", "crossed", "moved"]);
});

test("authority, tier, route and freeze changes raise the policy version and reach every row", t => {
  const s = studio(t);
  s.connect(keys.second, "remote");
  s.accepted("job");
  const tab = s.tab();
  let policy = tab.view.policyVersion;
  function step(run: () => void, rules = 1) {
    const deltas = tab.deltas.length;
    run();
    s.state.invalidate();
    assert.equal(tab.deltas.length, deltas + 1);
    assert.deepEqual(tab.view, s.state.snapshot());
    assert.equal(tab.view.policyVersion, policy += rules);
    return tab.view;
  }
  assert.equal(policy, 4);
  assert.deepEqual(tab.view.clients.map(client => client.id), [keys.second]);

  let view = step(() => s.operator({ op: "tier", session: s.builder, tier: "A" }));
  assert.equal(find(view.agents, s.builder).tier, "A");
  assert.equal(taskOf(view, "job").pending, "work_approval");
  assert.deepEqual(view.approvals.map(item => [item.id, item.kind, item.tier, item.requester]),
    [["gate-job-3", "work", "A", s.builder]]);

  view = step(() => s.operator({ op: "tier", session: s.builder, tier: "C" }));
  assert.deepEqual(view.approvals.map(item => [item.id, item.tier]), [["gate-job-4", "A"]]);
  view = step(() => s.operator({ op: "route", from: "orchestrator", to: "builder", tier: "A" }));
  assert.deepEqual(view.routes, [{ from: "orchestrator", to: "builder", tier: "A" }]);
  assert.deepEqual(view.approvals.map(item => item.tier), ["A"]);
  view = step(() => s.operator({ op: "route", from: "orchestrator", to: "builder", tier: null }));
  assert.deepEqual([view.routes, view.approvals.map(item => [item.id, item.tier])], [[], [["gate-job-4", "A"]]]);

  view = step(() => s.operator({ op: "freeze", enabled: true }));
  assert.equal(view.frozen, true);
  view = step(() => s.operator({ op: "freeze", enabled: false }));
  assert.equal(view.frozen, false);

  // A grant turns the waiting client into a supporting agent.
  let second = "";
  view = step(() => { second = s.grant(keys.second, "builder", { tier: "A" }); });
  assert.deepEqual(view.clients, []);
  assert.deepEqual([find(view.agents, second).primary, find(view.agents, second).machine,
    find(view.agents, second).tier, find(view.agents, second).state], [false, "remote", "A", "waiting"]);
  view = step(() => s.operator({ op: "primary", session: second }));
  assert.deepEqual([find(view.agents, second).primary, find(view.agents, s.builder).primary], [true, false]);

  // A revoked session keeps its task. Its key is a client without a session again.
  view = step(() => s.operator({ op: "revoke", session: s.builder }));
  assert.deepEqual(find(view.agents, s.builder), {
    id: s.builder, name: "Builder " + s.builder.slice(0, 8), machine: null, role: "builder", primary: false,
    tier: "A", state: "expired", provider: null, model: null, usage: null, reportsTo: s.origin,
    session: null, messaging: { available: true }
  });
  assert.deepEqual([taskOf(view, "job").owner, taskOf(view, "job").pending], [s.builder, "inactive_grant"]);
  assert.deepEqual(view.clients.map(client => client.id), [keys.builder]);
  // Moving the task changes no rule. The session without work leaves the list.
  view = step(() => s.act("", "handoff", "job", 4, { ...note, target: second }), 0);
  assert.equal(view.agents.some(item => item.id === s.builder), false);
  assert.equal(taskOf(view, "job").owner, second);
});

test("an assignment under tier A asks the operator and names the primary builder", t => {
  const s = studio(t);
  s.operator({ op: "tier", session: s.origin, tier: "A" });
  s.create("site", "deploy", { resources: ["website"] });
  const view = s.state.snapshot();
  assert.equal(taskOf(view, "site").pending, "assignment_approval");
  assert.deepEqual(view.approvals, [{
    id: "gate-site-1", taskId: "site", taskVersion: 1, revision: 1, kind: "assignment",
    action: "Assign “site”", requester: s.origin, target: "Builder " + s.builder.slice(0, 8),
    scope: ["deploy", "website"], tier: "A", requestedAt: start,
    impact: "The builder may accept it. Work that needs approval still asks again."
  }]);
  s.act("", "approve", "site", 1, note);
  assert.deepEqual(s.state.snapshot().approvals, view.approvals);
  s.state.invalidate();
  assert.deepEqual(s.state.snapshot().approvals, []);
});

test("a human check waits for the operator, also after the grants have ended", t => {
  const s = studio(t);
  s.accepted("site", "deploy");
  s.act("", "approve", "site", 3, note);
  s.act(keys.builder, "start", "site", 4);
  s.act(keys.builder, "report", "site", 5, note);
  const waiting = () => s.state.snapshot().approvals.map(({ id, kind, tier, requester, action }) =>
    ({ id, kind, tier, requester, action }));
  const request = { id: "gate-site-6", kind: "human_check", requester: s.builder,
    action: "Confirm the deploy result of “site”" };
  assert.deepEqual(waiting(), [{ ...request, tier: "B" }]);
  // The request keeps the tier of its sessions, as in the preview. The service
  // still accepts nothing from an ended session.
  s.advance(grantMs);
  assert.deepEqual(waiting(), [{ ...request, tier: "B" }]);
  assert.equal(taskOf(s.state.snapshot(), "site").pending, "human_check");
});

test("three tabs each get the same single delta from one rebuild per commit", t => {
  const s = studio(t);
  s.accepted("job");
  const miss = s.sql(() => s.state.snapshot());
  const tabs = [s.tab(), s.tab(), s.tab()];
  const lists = s.devices.lists;
  s.act(keys.builder, "start", "job", 3);
  const rebuild = s.sql(() => s.state.invalidate());
  assert.deepEqual(tabs.map(tab => tab.deltas.length), [1, 1, 1]);
  assert.equal(tabs[1]!.deltas[0], tabs[0]!.deltas[0]);
  assert.equal(tabs[2]!.deltas[0], tabs[0]!.deltas[0]);
  assert.equal(s.devices.lists, lists + 1);
  for (const tab of tabs) assert.deepEqual(tab.view, s.state.snapshot());
  // Policy, tasks, sessions and routes, plus three rule checks for the one
  // accepted task on a miss. A running task needs no rule check.
  assert.deepEqual({ miss, rebuild }, { miss: 7, rebuild: 4 });

  // A freeze is one more rebuild and one delta for each tab.
  s.operator({ op: "freeze", enabled: true });
  assert.equal(s.sql(() => s.state.invalidate()), 4);
  assert.deepEqual(tabs.map(tab => [tab.deltas.length, tab.view.frozen]), [[2, true], [2, true], [2, true]]);
  // A tab that left gets nothing more. Nothing changed means nothing is sent.
  tabs[2]!.stop();
  s.state.invalidate();
  s.act(keys.builder, "report", "job", 4, note);
  s.state.invalidate();
  assert.deepEqual(tabs.map(tab => tab.deltas.length), [3, 3, 2]);
  assert.equal(tabs[0]!.view.version, 4);
});

test("a cache hit runs no SQL, reads no provider and stamps the current clock", t => {
  const s = studio(t);
  s.accepted("job");
  const first = s.state.snapshot();
  const lists = s.devices.lists;
  s.advance(5_000);
  let again = first;
  assert.equal(s.sql(() => { again = s.state.snapshot(); }), 0);
  assert.equal(s.devices.lists, lists);
  assert.deepEqual(again, { ...first, now: start + 5_000 });
  // The cached rows are shared, so nobody can change them.
  assert.throws(() => { again.tasks[0]!.phase = "completed"; }, TypeError);
  assert.throws(() => { again.tasks.pop(); }, TypeError);
  assert.equal(s.state.snapshot().tasks[0]!.phase, "accepted");
});

test("without a listener a commit costs nothing until somebody reads", t => {
  const s = studio(t);
  s.accepted("job");
  assert.equal(s.state.snapshot().version, 1);
  s.act(keys.builder, "start", "job", 3);
  assert.equal(s.sql(() => s.state.invalidate()), 0);
  s.act(keys.builder, "report", "job", 4, note);
  assert.equal(s.sql(() => s.state.invalidate()), 0);
  assert.equal(s.timers.sets, 0);
  let view = s.state.snapshot();
  assert.equal(s.sql(() => { view = s.state.snapshot(); }), 0);
  assert.deepEqual([view.version, taskOf(view, "job").phase], [2, "verification"]);
  // A tab that subscribes first still starts from the current view.
  s.act(keys.issuer, "verify", "job", 5, note);
  s.state.invalidate();
  const tab = s.tab();
  assert.deepEqual([tab.view.version, taskOf(tab.view, "job").phase, tab.deltas.length], [3, "completed", 0]);
});

test("device, message and client changes invalidate the view by themselves", t => {
  const s = studio(t);
  const tab = s.tab();
  s.devices.rows = [machine("studio", true), machine("mobile", false)];
  s.devices.changed();
  assert.deepEqual(tab.view.machines.map(item => item.id), ["studio", "mobile"]);
  s.messages.rows.push(message("m1", start));
  s.messages.changed();
  assert.deepEqual(tab.view.messages.map(item => item.id), ["m1"]);
  s.clients.rows = s.clients.rows.filter(link => link.fingerprint !== keys.builder);
  s.clients.changed();
  assert.equal(find(tab.view.agents, s.builder).state, "offline");
  assert.deepEqual([tab.deltas.length, tab.view.version, tab.resyncs], [3, 4, 0]);
  // A provider that hands out its own rows keeps them unfrozen.
  s.devices.rows[1]!.connected = true;
  s.state.close();
  for (const source of [s.devices, s.messages, s.clients]) assert.equal(source.listeners.size, 0);
});

test("a rebuild that fails is never served as current and the next one catches up", t => {
  const s = studio(t);
  const tab = s.tab();
  const list = s.devices.list;
  s.devices.list = () => { throw Error("The device service stopped"); };
  s.create("job");
  // The caller that committed hears it. A provider signal has nobody to tell.
  assert.throws(() => s.state.invalidate(), /device service stopped/);
  s.devices.changed();
  assert.throws(() => s.state.snapshot(), /device service stopped/);
  assert.equal(tab.deltas.length, 0);
  s.devices.list = list;
  assert.deepEqual(s.state.snapshot().tasks.map(task => task.id), ["job"]);
  assert.deepEqual([tab.deltas.length, tab.resyncs], [1, 0]);
  assert.deepEqual(tab.view, s.state.snapshot());
});

test("one failing tab does not keep a delta from the others", t => {
  const s = studio(t);
  s.state.snapshot();
  s.state.onDelta(() => { throw Error("The socket is gone"); });
  const tab = s.tab();
  s.create("job");
  s.state.invalidate();
  assert.equal(tab.deltas.length, 1);
  assert.deepEqual(tab.view, s.state.snapshot());
});

test("expiry and overdue arrive through one deadline timer, never by polling", t => {
  const s = studio(t);
  s.create("slow", "edit", { timeoutMs: 60_000 });
  s.state.snapshot();
  // Nobody listens, so nothing waits.
  assert.equal(s.timers.waiting.size, 0);
  const tab = s.tab();
  assert.equal(s.timers.only().ms, 60_000);

  // A timer that fires early changes nothing and waits for the rest.
  s.advance(59_000);
  assert.equal(s.sql(() => s.timers.fire()), 6);
  assert.deepEqual([tab.deltas.length, s.timers.only().ms], [0, 1_000]);

  s.advance(1_000);
  s.timers.fire();
  assert.deepEqual([tab.deltas.length, taskOf(tab.view, "slow").overdue, tab.view.version], [1, true, 2]);
  assert.deepEqual(tab.deltas[0]!.upsert, { tasks: [taskOf(tab.view, "slow")] });
  // The next deadline is the end of the three sessions.
  assert.equal(s.timers.only().ms, grantMs - 60_000);

  s.advance(grantMs - 60_000);
  s.timers.fire();
  assert.equal(tab.deltas.length, 2);
  assert.deepEqual(tab.view.agents.map(agent => agent.state), ["expired", "expired", "offline"]);
  assert.equal(taskOf(tab.view, "slow").pending, "inactive_grant");
  assert.deepEqual(tab.view, s.state.snapshot());
  // Nothing else can change without a commit, so no timer is left.
  assert.equal(s.timers.waiting.size, 0);
  assert.equal(s.timers.sets, 3);
});

test("a reader after a missed deadline never gets the stale view, and close clears the timer", t => {
  const s = studio(t);
  s.create("slow", "edit", { timeoutMs: 60_000 });
  assert.equal(taskOf(s.state.snapshot(), "slow").overdue, false);
  s.advance(60_000);
  assert.equal(taskOf(s.state.snapshot(), "slow").overdue, true);

  const tab = s.tab();
  assert.equal(s.timers.only().ms, grantMs - 60_000);
  tab.stop();
  assert.equal(s.timers.waiting.size, 0);
  s.tab();
  assert.equal(s.timers.waiting.size, 1);
  s.state.close();
  assert.equal(s.timers.waiting.size, 0);
  s.state.invalidate();
  assert.equal(s.timers.waiting.size, 0);
});

test("out of order and missed deltas ask for a fresh snapshot, which always recovers", t => {
  const s = studio(t);
  const first = s.state.snapshot();
  const tab = s.tab();
  s.create("one");
  s.state.invalidate();
  s.create("two");
  s.state.invalidate();
  s.create("three");
  s.state.invalidate();
  const [one, two, three] = tab.deltas as [typeof tab.deltas[0], typeof tab.deltas[0], typeof tab.deltas[0]];
  assert.deepEqual([one.from, one.to, two.from, two.to, three.to], [1, 2, 2, 3, 4]);

  // Out of order: the second delta arrives first.
  assert.equal(applyDelta(first, two, s.clock()), null);
  // Missed: the second delta never arrives.
  const afterOne = applyDelta(first, one, s.clock())!;
  assert.equal(applyDelta(afterOne, three, s.clock()), null);
  // Repeated: the same delta arrives twice.
  assert.equal(applyDelta(afterOne, one, s.clock()), null);
  // In order they give exactly what a fresh snapshot gives.
  const inOrder = applyDelta(applyDelta(afterOne, two, s.clock())!, three, s.clock());
  assert.deepEqual(inOrder, s.state.snapshot());
  assert.deepEqual(s.state.snapshot().tasks.map(task => task.id), ["one", "two", "three"]);
});

test("a restarted service rebuilds the same view from the store and starts its version again", t => {
  const s = studio(t);
  s.accepted("job");
  s.act(keys.builder, "start", "job", 3);
  s.operator({ op: "route", from: "orchestrator", to: "reviewer", tier: "A" });
  s.create("next", "build", { resources: ["cache"], requires: ["job"] });
  const tab = s.tab();
  s.operator({ op: "freeze", enabled: true });
  s.state.invalidate();
  const before = s.state.snapshot();
  assert.equal(before.version, 2);

  assert.equal(s.restart(), 1);
  const after = s.state.snapshot();
  assert.equal(after.version, 1);
  assert.equal(after.policyVersion, before.policyVersion);
  // Only the task that was running changed: its outcome is now unknown.
  assert.deepEqual(after.tasks.map(task => [task.id, task.phase, task.version]),
    [["job", "uncertain", 5], ["next", "created", 1]]);
  assert.deepEqual({ ...after, tasks: [], agents: [], version: 0 }, { ...before, tasks: [], agents: [], version: 0 });
  assert.deepEqual(after.tasks[1], before.tasks[1]);
  assert.deepEqual(after.agents.map(agent => ({ ...agent, state: "" })), before.agents.map(agent => ({ ...agent, state: "" })));
  // The old provider is closed. A tab of it hears nothing and must reconnect.
  s.operator({ op: "freeze", enabled: false });
  s.state.invalidate();
  assert.equal(tab.deltas.length, 1);
  assert.equal(s.state.snapshot().frozen, false);
});

test("the view holds the open and closed limits and counts what it leaves out", t => {
  const s = world(t);
  s.grant(keys.issuer, "orchestrator");
  const total = limits.openTasks + limits.closedTasks;
  const names = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => "task" + (from + index));
  function add(from: number, count: number, close: boolean) {
    for (const id of names(from, from + count)) {
      s.advance(10);
      s.create(id);
      if (close) s.act("", "cancel", id, 1);
    }
  }
  // Exactly at the limits nothing is left out.
  add(0, limits.closedTasks, true);
  add(limits.closedTasks, limits.openTasks, false);
  let view = s.state.snapshot();
  assert.deepEqual(view.tasks.map(task => task.id), names(0, total));
  assert.deepEqual(view.omitted, { tasks: 0, messages: 0 });

  // The service refuses an open task past the limit, so the open ones can
  // never be the ones left out. Past the closed limit the oldest closed go.
  const extra = 3;
  assert.throws(() => s.create("task" + total), /capacity/);
  for (const id of names(limits.closedTasks, limits.closedTasks + extra)) {
    s.advance(10);
    s.act("", "cancel", id, 1);
  }
  add(total, extra, false);
  s.state.invalidate();
  // One statement reads the tasks, whatever their number. Each task that
  // is not sent yet adds two rule checks.
  assert.equal(s.sql(() => { view = s.state.snapshot(); }), 4 + 2 * limits.openTasks);
  assert.equal(view.tasks.length, total);
  assert.deepEqual(view.omitted, { tasks: extra, messages: 0 });
  assert.deepEqual(view.tasks.map(task => task.id), names(extra, total + extra));
  assert.deepEqual(view.tasks.filter(task => task.phase === "cancelled").map(task => task.id),
    names(extra, limits.closedTasks + extra));

  // Messages keep the newest up to their limit.
  s.messages.rows = Array.from({ length: limits.messages + 5 }, (_, index) => message("m" + index, start + index));
  s.messages.list = function () { return this.rows; };
  s.messages.changed();
  view = s.state.snapshot();
  assert.deepEqual([view.messages.length, view.messages[0]!.id, view.omitted.messages], [limits.messages, "m5", 5]);
});

test("two hundred work approvals look up their shared tier once", t => {
  const s = studio(t);
  for (let index = 0; index < limits.openTasks; index++) s.accepted("task" + index);
  s.operator({ op: "tier", session: s.builder, tier: "A" });
  let view = s.state.snapshot();
  s.state.invalidate();
  // The view, three rule checks for each task and three for the one pair.
  assert.equal(s.sql(() => { view = s.state.snapshot(); }), 5 + 3 * limits.openTasks + 3);
  assert.equal(view.approvals.length, limits.openTasks);
  assert.ok(view.approvals.every(item => item.tier === "A"));
});

test("name and pause come from the session source, asked once for each rebuild", t => {
  const known = new Map<string, { name: string | null; paused: boolean | null }>();
  const asked: string[][] = [];
  const s = studio(t, { sessionFacts: ids => { asked.push([...ids]); return known; } });
  s.accepted("job", "research");
  s.act(keys.builder, "start", "job", 3);
  s.operator({ op: "tier", session: s.origin, tier: "A" });
  s.create("next");
  const tab = s.tab();
  const label = "Builder " + s.builder.slice(0, 8);
  const builder = () => find(tab.view.agents, s.builder);
  // Nothing known: a label, and no claim of a pause.
  assert.deepEqual([builder().name, builder().state, builder().session!.paused], [label, "working", false]);
  known.set(s.builder, { name: null, paused: null });
  s.state.invalidate();
  assert.equal(tab.deltas.length, 0);
  known.set(s.builder, { name: "Moss", paused: true });
  s.state.invalidate();
  assert.deepEqual([builder().name, builder().state, builder().session!.paused], ["Moss", "paused", true]);
  assert.equal(tab.view.approvals[0]!.target, "Moss");
  assert.deepEqual(asked, Array(3).fill([s.origin, s.builder, s.reviewer]));
  // A revoked session that still owns work keeps its name.
  s.operator({ op: "revoke", session: s.builder });
  s.state.invalidate();
  assert.deepEqual([builder().name, builder().state, builder().session], ["Moss", "expired", null]);
});

test("a deadline between the snapshot and the subscription costs a tab no resync", t => {
  const s = studio(t);
  s.create("slow", "edit", { timeoutMs: 60_000 });
  const sent = s.state.snapshot();
  s.advance(60_000);
  const deltas: Parameters<Parameters<typeof s.state.onDelta>[0]>[0][] = [];
  s.state.onDelta(delta => deltas.push(delta));
  assert.deepEqual(deltas.map(delta => [delta.from, delta.to]), [[1, 2]]);
  assert.deepEqual(applyDelta(sent, deltas[0]!, s.clock()), s.state.snapshot());
});

test("a rebuild that fails in the timer is tried again after a growing, bounded wait", t => {
  const s = studio(t);
  s.create("slow", "edit", { timeoutMs: 60_000 });
  const tab = s.tab();
  const list = s.devices.list;
  s.devices.list = () => { throw Error("The device service stopped"); };
  s.advance(60_000);
  s.timers.fire();
  const waits: number[] = [];
  for (let round = 0; round < 8; round++) {
    waits.push(s.timers.only().ms);
    s.timers.fire();
  }
  assert.deepEqual(waits, [1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000]);
  assert.equal(tab.deltas.length, 0);
  s.devices.list = list;
  s.timers.fire();
  assert.equal(taskOf(tab.view, "slow").overdue, true);
  // Back to the one deadline.
  assert.equal(s.timers.only().ms, grantMs - 60_000);
});

test("a capability object of the message provider stays its own", t => {
  const s = studio(t);
  const shared = { available: true } as const;
  s.messages.capability = () => shared;
  assert.deepEqual(s.state.snapshot().agents[0]!.messaging, shared);
  assert.equal(Object.isFrozen(shared), false);
});

test("an approval request keeps the time it was made until it is a new request", t => {
  const s = studio(t);
  const view = () => {
    s.state.invalidate();
    return s.state.snapshot();
  };
  const asked = (id: string) => view().approvals.find(item => item.taskId === id)?.requestedAt;
  // Every step happens at its own time, and the task says that it changed.
  const step = (key: string, op: string, version: number, extra: object = {}, id = "site") => {
    s.advance(1_000);
    s.act(key, op, id, version, extra);
    assert.equal(taskOf(view(), id).changedAt, s.clock());
    return s.clock();
  };
  const other = s.grant(keys.second, "orchestrator");
  for (const session of [s.origin, s.builder, other]) s.operator({ op: "tier", session, tier: "A" });
  s.create("site", "push");
  assert.equal(asked("site"), start);
  // Another orchestrator changes the task, and the operator is still asked the same.
  step("", "transferOrigin", 1, { ...note, target: other });
  assert.equal(asked("site"), start);
  // A new instruction is a new request.
  const corrected = step(keys.second, "correct", 2, { instruction: "Shape the lake" });
  assert.equal(asked("site"), corrected);
  // A hold ends it. The answer to the hold asks again.
  step(keys.second, "block", 3, { evidence: "wait" });
  assert.equal(asked("site"), undefined);
  const resolved = step("", "resolve", 4, { evidence: "go on" });
  assert.equal(asked("site"), resolved);
  step("", "approve", 5, note);
  assert.equal(asked("site"), undefined);
  // Starting the work is another question than assigning it.
  step(keys.second, "deliver", 6);
  const accepted = step(keys.builder, "accept", 7);
  assert.equal(asked("site"), accepted);
  // The time comes from the journal, so a restart keeps it.
  s.advance(1_000);
  s.restart();
  assert.equal(asked("site"), accepted);
});

test("a request that comes back after its approval ended is a new request", t => {
  const s = studio(t);
  const asked = () => {
    s.state.invalidate();
    return s.state.snapshot().approvals.map(item => [item.kind, item.requestedAt]);
  };
  for (const session of [s.origin, s.builder]) s.operator({ op: "tier", session, tier: "A" });
  // Any change of the rules ends an approval, so the operator is asked again.
  const rules = () => s.operator({ op: "route", from: "reviewer", to: "builder", tier: "A" });
  s.create("site", "push");
  assert.deepEqual(asked(), [["assignment", start]]);
  s.advance(1_000);
  s.act("", "approve", "site", 1, note);
  const assigned = s.clock();
  assert.deepEqual(asked(), []);
  s.advance(1_000);
  rules();
  // The journal has no time for the change of the rules. The approval is the
  // last thing it knows, and the first request was answered before that.
  assert.deepEqual(asked(), [["assignment", assigned]]);
  s.act("", "approve", "site", 2, note);
  s.act(keys.issuer, "deliver", "site", 3);
  s.act(keys.builder, "accept", "site", 4);
  assert.deepEqual(asked(), [["work", s.clock()]]);
  s.advance(1_000);
  s.act("", "approve", "site", 5, note);
  const allowed = s.clock();
  assert.deepEqual(asked(), []);
  s.advance(1_000);
  rules();
  assert.deepEqual(asked(), [["work", allowed]]);
});

test("a chat that left the list keeps its name on what it wrote and did, and only there", t => {
  const names = new Map<string, { name: string | null; paused: boolean | null }>();
  const s = studio(t, { sessionFacts: ids => new Map(ids.flatMap(id => names.has(id) ? [[id, names.get(id)!]] : [])) });
  names.set(s.builder, { name: "Moss", paused: null }).set(s.reviewer, { name: "Iris", paused: null });
  s.accepted("job");
  s.messages.rows.push({ ...message("said", start), sender: s.builder });
  s.messages.changed();
  const tab = s.tab();
  // Listed, so its name is with the agent.
  assert.deepEqual(tab.view.past, []);
  s.operator({ op: "revoke", session: s.builder });
  s.operator({ op: "revoke", session: s.reviewer });
  s.state.invalidate();
  assert.deepEqual(tab.view.past, []);
  s.operator({ op: "supersede", id: "job", version: find(tab.view.tasks, "job").version, opId: "gone", evidence: "Not needed." });
  s.state.invalidate();
  // It arrives in the update that drops the agent. The reviewer is named by nothing.
  assert.equal(tab.view.agents.some(agent => agent.id === s.builder), false);
  assert.deepEqual(tab.view.past, [{ id: s.builder, name: "Moss" }]);
  assert.deepEqual(s.state.snapshot().past, tab.view.past);
  assert.equal(tab.resyncs, 0);
  s.restart();
  assert.deepEqual(s.state.snapshot().past, [{ id: s.builder, name: "Moss" }]);
});

test("a page of the history names the agents in it, and a name says when it was of another computer", t => {
  const names = new Map<string, { name: string | null; paused: boolean | null; machine?: string }>();
  const s = studio(t, { sessionFacts: ids => new Map(ids.flatMap(id => names.has(id) ? [[id, names.get(id)!]] : [])) });
  s.accepted("job");
  s.operator({ op: "supersede", id: "job", version: 3, opId: "gone", evidence: "Not needed." });
  // Nobody has a name, so nothing is said about it.
  assert.equal("names" in s.state.history({}), false);
  const host = s.state.snapshot().machines.find(row => row.host)!.id;
  names.set(s.builder, { name: "Moss", paused: null, machine: "laptop" }).set(s.origin, { name: "Fable", paused: null, machine: host });
  assert.deepEqual(s.state.history({ taskId: "job" }).names!.toSorted((a, b) => a.name.localeCompare(b.name)),
    [{ id: s.origin, name: "Fable" }, { id: s.builder, name: "Moss" }]);
  s.operator({ op: "revoke", session: s.builder });
  s.state.invalidate();
  assert.deepEqual(s.state.snapshot().past, [{ id: s.builder, name: "Moss", machine: "laptop" }]);
  // Only of the entries on this page, and of who gets a message.
  assert.equal("names" in s.state.history({ limit: 1 }), false);
});
