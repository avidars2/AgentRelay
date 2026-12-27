// Every kind of commit reaches the view by itself, and the rules that hold
// where two providers meet.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createActionProvider } from "../src/dashboard/actions/index.js";
import { TaskService } from "../src/task-service.js";
import { assembled, minute } from "./ar4-assembly-fixture.js";
import { confirmed, keys, refused, sessionDouble, workspace } from "./ar4-actions-fixture.js";
import { station } from "./ar4-devices-kit.js";
import { chat } from "./ar12-text-kit.js";
import { receivingActions } from "./ar7-receiving-kit.js";
import { answers, folderActions, madeUp } from "./ar7-service-kit.js";

test("every action and every agent command reaches the view without being asked", { timeout: 60_000 }, async t => {
  // The fixture asks for a rebuild after each commit and fails if it shows news.
  const { places, game } = madeUp(t);
  const f = await assembled(t, { pairing: true, files: { places } });
  const laptop = await station(t, "Laptop").open();
  await f.pair(laptop);
  const { lead, leadId, builder, builderId } = await f.team();
  const spare = await f.peer();
  const spareId = await f.start(spare, "Moss", "builder");
  const agree = async (body: { kind: string; [field: string]: unknown }) => confirmed(await f.submit(body));
  const op = async (from: typeof lead, name: string, id: string, extra: object = {}) => {
    const answer = await f.step(from, name, id, extra);
    assert.equal(answer.error, undefined, `${name}: ${JSON.stringify(answer)}`);
  };
  const { evidence } = f;

  await agree({ kind: "freeze", enabled: true });
  await agree({ kind: "freeze", enabled: false });
  await agree({ kind: "route", from: "orchestrator", to: "builder", tier: "B" });
  await agree({ kind: "tier", agentId: spareId, tier: "A", confirmed: false });
  await agree({ kind: "role", agentId: spareId, role: "builder", primary: false });
  await agree({ kind: "pause", agentId: spareId, paused: true });
  await agree({ kind: "pause", agentId: spareId, paused: false });
  await agree({ kind: "chain", limit: 12 });
  await agree({ kind: "chain_resume" });
  await agree({ kind: "own_restarts", perHour: null });
  await agree({ kind: "unattended", hours: 2 });
  await agree({ kind: "unattended", hours: null });
  await agree({ kind: "write_limit", limit: 40 });
  await folderActions(f, game);
  await agree({ kind: "text_wait", hours: 3, failing: 0 });
  await agree({ kind: "text_wait", hours: 2, failing: 0 });
  await agree({ kind: "wake", agentId: spareId, enabled: true, perHour: 12 });
  await agree({ kind: "wake_all", enabled: false });
  await agree({ kind: "wake_all", enabled: true });
  await agree({ kind: "wake_total", perHour: 40 });
  await agree({ kind: "inbox_hold", minutes: 15 });
  await agree({ kind: "role_prompt", role: "builder", promptVersion: 1, prompt: "Build what the orchestrator asks for." });
  await agree({ kind: "role_reminder", role: "builder", promptVersion: 2, reminder: null, every: 5 });
  const visitor = await chat(f, undefined, { client: "other", folder: "/work/visitor" });
  const visitorId = await f.start(visitor, "Fern", "reviewer");
  await visitor.leave();
  await agree({ kind: "revoke", agentId: visitorId });
  await agree({ kind: "forget_folder", folder: "/work/visitor" });
  await agree({ kind: "session", agentId: spareId, confirmed: false, durationMs: 30 * minute });
  await agree({ kind: "message", to: { kind: "role", role: "reviewer" }, text: "Later", taskId: null, replyTo: null, ackRequested: false });

  // An agent's task from its creation to its end.
  assert.equal((await lead.call({ op: "create", opId: "c1", id: "c1", work: "edit", instruction: "Light it" })).error, undefined);
  await op(lead, "deliver", "c1");
  await op(builder, "accept", "c1");
  await op(lead, "correct", "c1", { instruction: "Light it less" });
  await op(builder, "acknowledge", "c1");
  await op(builder, "start", "c1");
  await op(builder, "report", "c1", { evidence });
  await op(lead, "verify", "c1", { evidence });
  assert.equal((await builder.call({ op: "usage", used: 5, limit: 10, unit: "turns", resetsAt: null })).error, undefined);
  assert.equal(f.agent("Sable").usage!.used, 5);

  // The operator's own path through the other actions.
  const first = await f.running(builder);
  confirmed(await f.operate("correct", first, { instruction: "Use the other lamp" }));
  confirmed(await f.operate("reconcile", first, { outcome: "no_effect", evidence }));
  confirmed(await f.operate("cancel", first));
  const second = await f.running(builder);
  await op(builder, "block", second, { evidence });
  confirmed(await f.operate("resolve", second, { evidence }));
  await op(builder, "conflict", second, { evidence });
  confirmed(await f.operate("resolve", second, { evidence }));
  confirmed(await f.operate("interrupt", second));
  confirmed(await f.operate("reconcile", second, { outcome: "no_effect", evidence }));
  confirmed(await f.operate("retire", second, { outcome: "failed", evidence }));
  const third = await f.running(builder);
  await op(builder, "interrupt", third);
  confirmed(await f.operate("reconcile", third, { outcome: "no_effect", evidence }));
  confirmed(await f.operate("handoff", third, { target: spareId, evidence }));
  await op(lead, "cancel", third);
  const fourth = await f.running(builder);
  await op(builder, "report", fourth, { evidence });
  confirmed(await f.operate("verify", fourth, { evidence }));
  const risky = await f.delivered({ work: "push" });
  await op(builder, "accept", risky);
  const approval = f.view().approvals[0]!;
  confirmed(await f.operate("decide", risky, { approvalId: approval.id, approved: true, note: "Go" }));

  await agree({ kind: "replace", agentId: builderId, replacementId: spareId, evidence, tasks: [] });
  await agree({ kind: "revoke", agentId: builderId });
  // The fixture checks nothing here, because the channel is already closed.
  await builder.closed;
  f.settled("a closed connection");
  lead.socket.destroy();
  while (f.app.sessions.isConnected(lead.fingerprint)) await new Promise(done => setImmediate(done));
  f.settled("a lost connection");
  assert.equal(f.view().agents.find(item => item.id === leadId)!.state, "offline");
  // A text that nobody took is given up after two hours, without any traffic.
  f.time.advance(121 * minute);
  f.settled("a text that waited too long");
  assert.equal(f.view().messages.at(-1)!.deliveries[0]!.state, "failed");
  // The builder that was revoked is on the list for the task that it still owns.
  await agree({ kind: "remove", agentId: builderId, failing: 0, tasks: [{ taskId: risky, taskVersion: f.row(risky).version }] });

  // Only a chat on this computer can raise a question, for one on another computer of the operator.
  for (const kind of (await answers(t)).committed) if (kind.startsWith("transfer_")) f.committed.add(kind);
  // A made-up home and two computers of the operator, and one of them takes files.
  for (const kind of (await receivingActions(t)).committed) if (kind.startsWith("receive") || kind === "transfer_limit") f.committed.add(kind);

  const kinds = Object.keys(f.app.actions.capabilities());
  const commands = ["create", "deliver", "accept", "start", "acknowledge", "correct", "cancel", "interrupt", "report", "verify",
    "conflict", "block", "usage"].map(name => `agent ${name}`);
  // Without a second computer no transfer goes on, so there is none to cancel here. ar7-connected.test.ts does it.
  assert.deepEqual([...kinds, ...commands].filter(kind => !f.committed.has(kind)), ["transfer_cancel"]);
});

test("access and machine actions are told in the history with the agent's name", async t => {
  const f = await assembled(t);
  const { builderId } = await f.team();
  for (const paused of [true, false]) confirmed(await f.submit({ kind: "pause", agentId: builderId, paused }));
  confirmed(await f.submit({ kind: "freeze", enabled: true }));
  const { entries } = await f.history();
  const told = entries.filter(item => item.id.startsWith("action-"));
  assert.deepEqual(told.map(item => item.action), ["freeze", "unpause", "pause", "grant", "grant"]);
  assert.match(told[1]!.summary, /^Sable: /);
  assert.ok(told.every(item => item.category === "authority" && item.actor === "operator"));
  const found = (await f.history("?search=paused")).entries;
  assert.deepEqual(found.map(item => item.action), ["pause"]);
  // Pages meet without a gap or a repeat.
  const seen: string[] = [];
  for (let cursor: string | null = ""; cursor !== null;) {
    const page = await f.history(`?limit=2${cursor && `&cursor=${encodeURIComponent(cursor)}`}`);
    seen.push(...page.entries.map(item => item.id));
    cursor = page.next;
  }
  assert.deepEqual(seen, entries.map(item => item.id));
});

test("a pause that the task service does not enforce is not confirmed", async t => {
  const f = workspace(t);
  const { sessions } = sessionDouble(() => f.db, {});
  // This task service was built without the check, so a pause would stop nothing.
  const actions = createActionProvider({ db: f.db, tasks: new TaskService(f.db, () => 1_000), sessions,
    viewVersion: () => 1, invalidate() {} });
  const before = f.stored();
  refused(await actions.submit({ operationId: "p", expectedVersion: 1, kind: "pause", agentId: f.builder, paused: true,
    policyVersion: f.policy() }), "failed");
  assert.equal(f.stored(), before);
});

test("trust is not removed or moved to another key while nobody could end the sessions of that machine", async t => {
  const asked: string[] = [];
  const f = workspace(t, { devices: {
    capability: () => ({ available: true }),
    async act({ action }) { asked.push(action); return { status: "confirmed", duplicate: false, version: 1, summary: "Did it." }; }
  } });
  const device = (action: string) => f.submit({ kind: "device", machineId: "laptop", action, fingerprint: null });
  for (const action of ["revoke", "accept_change"]) {
    assert.match(refused(await device(action), "unavailable").message, /Nothing changed/);
  }
  assert.deepEqual(asked, []);
  confirmed(await device("forget"));
});

test("a new session for a key is undone when the work of its old one was not settled", async t => {
  const f = workspace(t, {});
  const id = await f.running();
  f.advance(7_200_001);
  const { sessions } = sessionDouble(() => f.db, { laptop: keys.builder });
  const actions = createActionProvider({ db: f.db, tasks: new TaskService(f.db, () => 7_201_001, sessions.mayTakeWork), sessions,
    viewVersion: () => 1, invalidate() {} });
  const before = f.stored();
  refused(await actions.submit({ operationId: "g", expectedVersion: 1, kind: "grant", clientId: "laptop", name: "Sable",
    role: "builder", tier: "B", confirmed: false, durationMs: 7_200_000, policyVersion: f.policy() }), "failed");
  assert.equal(f.stored(), before);
  assert.equal(f.read(id).phase, "running");

  // The real sessions settle it first.
  const live = await assembled(t);
  const { builder } = await live.team();
  const running = await live.running(builder);
  live.time.advance(121 * minute);
  const next = await live.start(builder, "Sable again", "builder");
  assert.equal(live.row(running).phase, "uncertain");
  assert.equal(live.view().agents.filter(item => item.id === next).length, 1);
});
