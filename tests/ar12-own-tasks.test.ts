// Tasks and the primary builder across two computers of one operator (#64, part B):
// the twins of ar12-machines-tasks.test.ts with both marks. Simulated chats only.
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { confirmed } from "./ar4-actions-fixture.js";
import { hour } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { across, cut, freeze, joins, lied, listed, meanwhile } from "./ar12-machines-kit.js";
import { appears, mark, markBoth, ownOf, unmark } from "./ar12-own-kit.js";
import { asks, boards, computers, does, eventually, makePrimary, ready, wire } from "./ar12-own-tasks-kit.js";
import { chat, settle, type Service } from "./ar12-text-kit.js";

const slow = { timeout: 60_000 };
const denied = (code: string, message: string) => ({ status: "denied", code, message });
const seen = (f: Service, id: string) => ({ taskId: id, taskVersion: f.row(id).version });
const noTasks = "Tasks do not go to a chat on another computer.";

test("a chat of the operator's other computer is primary builder and takes a task through to its result", slow, async t => {
  const { host, away, hostId, awayId, heron, heronThere } = await boards(t);
  const [there, back] = [wire(away), wire(host)];
  assert.equal(host.agent("Heron").primary, false);
  await makePrimary(host, heronThere);
  await until(() => away.agent("Heron").worksAt?.[0]?.primary, "the place on its own page");
  const id = await host.delivered({ title: "Paint the fence" });
  const list = await asks(heron, hostId, { op: "list" }) as unknown as { tasks: { id: string; phase: string }[]; frozen: boolean };
  assert.deepEqual([list.tasks.map(item => [item.id, item.phase]), list.frozen], [[[id, "delivered"]], false]);
  assert.deepEqual(await asks(heron, hostId, { op: "status" }), { role: "builder", tier: "B", primary: true, frozen: false });
  // Nobody has it yet.
  const offered = await asks(heron, hostId, { op: "read", id }) as unknown as { job: Record<string, unknown> };
  assert.equal(offered.job.owner, null);
  assert.equal((await does(host, heron, hostId, "accept", id)).phase, "accepted");
  const { job, held } = await asks(heron, hostId, { op: "read", id }) as unknown as { job: Record<string, unknown>; held: string[] };
  assert.deepEqual([job.owner, job.title, job.phase, held], ["you", "Paint the fence", "accepted", []]);
  const started = await does(host, heron, hostId, "start", id);
  assert.deepEqual([started.execute, started.duplicate, started.phase], [true, false, "running"]);
  assert.equal(host.agent("Heron").state, "working");
  await until(() => away.agent("Heron").worksAt?.[0]?.running === 1, "the work on its own page");
  assert.deepEqual(away.agent("Heron").worksAt, [{ machine: hostId, tasks: 1, running: 1, primary: true, paused: false }]);
  assert.deepEqual(away.view().tasks, []);
  const [board] = await computers(heron);
  assert.deepEqual([board!.name, board!.ready, board!.tasks, board!.running, board!.primary], ["Studio", true, 1, 1, true]);
  assert.equal((await does(host, heron, hostId, "report", id, { evidence: "The fence is green." })).phase, "verification");
  assert.deepEqual([host.row(id).report, host.row(id).owner], ["The fence is green.", heronThere]);
  // The result is checked on the computer of the task only.
  confirmed(await host.operate("verify", id, { evidence: "Looked at it." }));
  await until(() => away.agent("Heron").worksAt?.[0]?.tasks === 0, "the end of the work");
  // No session, key or time of day of either computer was on the link.
  const crossed = JSON.stringify([...there.sent, ...back.sent].filter(frame => ["own_task", "own_answer"].includes(frame.op!)));
  for (const secret of [heron.id, heronThere, heron.fingerprint, host.agent("Fable").id, host.agent("Sable").id, "expires", "changedAt"]) {
    assert.equal(crossed.includes(secret), false, secret);
  }
  assert.equal(ownOf(host, awayId).tasks, true);
  host.settled("a task of another computer");
  away.settled("a task of another computer");
});

test("a task is handed over and a builder is replaced across the two computers, and directing stays", slow, async t => {
  const { host, away, hostId, sable, fable, heron, heronThere } = await boards(t);
  const take = async () => {
    const id = await host.delivered();
    sable.raw({ op: "accept", id, version: host.row(id).version, opId: `take-${id}`.slice(0, 40) });
    await until(() => host.row(id).phase === "accepted", "the task to be taken");
    return id;
  };
  const [first, second] = [await take(), await take()];
  confirmed(await host.operate("handoff", first, { target: heronThere, evidence: "Moves on." }));
  assert.deepEqual([host.row(first).owner, host.row(first).phase], [heronThere, "correction"]);
  assert.equal((await does(host, heron, hostId, "acknowledge", first)).phase, "accepted");
  // One that it does not own, it can neither read nor move.
  assert.equal((await asks(heron, hostId, { op: "read", id: second })).error, "forbidden");
  assert.equal((await does(host, heron, hostId, "start", second)).error, "forbidden");
  // Handed back, and then with the place.
  confirmed(await host.operate("handoff", first, { target: sable.id, evidence: "Back." }));
  confirmed(await host.submit({ kind: "replace", agentId: sable.id, replacementId: heronThere, evidence: "Moves on.", tasks: [seen(host, first), seen(host, second)] }));
  assert.deepEqual([host.agent("Heron").primary, host.row(first).owner, host.row(second).owner], [true, heronThere, heronThere]);
  // Its page at home names no task. It says how many there are.
  await until(() => away.agent("Heron").worksAt?.[0]?.tasks === 2, "both tasks");
  // The place of the orchestrator, and what it directs, do not move there.
  const moss = await joins(away, "Moss", "orchestrator");
  const mossThere = (await appears(host, "Moss")).id;
  await ready({ hostId }, heron);
  const onlySupporting = denied("forbidden", "A chat on another computer can only be a supporting orchestrator here.");
  assert.deepEqual(await host.submit({ kind: "role", agentId: mossThere, role: "orchestrator", primary: true }), onlySupporting);
  assert.deepEqual(await host.submit({ kind: "replace", agentId: fable.id, replacementId: mossThere, evidence: "Moves on.", tasks: [] }), onlySupporting);
  assert.equal((await host.operate("handoff", first, { target: mossThere, evidence: "Moves on." })).status, "denied");
  assert.equal(host.row(first).owner, heronThere);
  const otto = await joins(host, "Otto", "orchestrator");
  confirmed(await host.submit({ kind: "role", agentId: otto.id, role: "orchestrator", primary: true }));
  assert.deepEqual(await host.submit({ kind: "replace", agentId: fable.id, replacementId: mossThere, evidence: "Moves on.", tasks: [seen(host, first)] }),
    denied("forbidden", "A chat on another computer cannot direct tasks here."));
  assert.equal((await asks(moss, hostId, { op: "list" })).error, "not_builder");
  // A primary reviewer has a place there, and no work.
  await joins(away, "Iris", "reviewer");
  const irisThere = (await appears(host, "Iris")).id;
  confirmed(await host.submit({ kind: "role", agentId: irisThere, role: "reviewer", primary: true }));
  assert.equal(host.agent("Iris").primary, true);
  confirmed(await host.submit({ kind: "pause", agentId: irisThere, paused: true }));
  await until(() => away.agent("Iris").worksAt, "what it has there");
  assert.deepEqual(away.agent("Iris").worksAt, [{ machine: hostId, tasks: 0, running: 0, primary: false, paused: true }]);
  // The reason that no waiting lifts comes first, also while the link is down.
  await away.stop();
  await until(() => host.agent("Moss").state === "offline", "the chat to be away");
  assert.deepEqual(await host.submit({ kind: "replace", agentId: fable.id, replacementId: mossThere, evidence: "Moves on.", tasks: [seen(host, first)] }),
    denied("forbidden", "A chat on another computer cannot direct tasks here."));
});

test("a tier that the other computer lowers and raises again keeps the question, and the stored tiers do not cross", slow, async t => {
  const { host, away, hostId, heron, heronThere } = await boards(t);
  const [there, back] = [wire(away), wire(host)];
  await makePrimary(host, heronThere);
  const id = await host.delivered();
  assert.equal((await does(host, heron, hostId, "accept", id)).phase, "accepted");
  const set = async (tier: "A" | "B") => {
    confirmed(await away.submit({ kind: "tier", agentId: heron.id, tier, confirmed: false }));
    await until(() => host.agent("Heron").tier === tier, `tier ${tier}`);
  };
  await set("A");
  assert.equal(host.row(id).pending, "work_approval");
  await set("B");
  assert.deepEqual([host.row(id).pending, host.row(id).under], ["work_approval", { assign: "B", work: "A" }]);
  assert.equal((await does(host, heron, hostId, "start", id)).error, "approval_required");
  await asks(heron, hostId, { op: "read", id });
  assert.equal(JSON.stringify([...there.sent, ...back.sent]).includes('"under"'), false);
});

test("without both marks no task crosses, whichever mark is missing", slow, async t => {
  const pair = await across(t);
  const { host, away, hostId, awayId } = pair;
  await joins(host, "Fable", "orchestrator");
  const heron = await joins(away, "Heron", "builder");
  await until(() => listed(host, "Heron"), "the chat");
  const heronThere = await host.start({ fingerprint: listed(host, "Heron")!.id }, "Heron", "builder");
  const refused = async () => {
    assert.deepEqual(await computers(heron), []);
    assert.equal((await asks(heron, hostId, { op: "list" })).error, "not_own");
    assert.deepEqual(await host.submit({ kind: "role", agentId: heronThere, role: "builder", primary: true }),
      denied("forbidden", "A chat on another computer can only be a supporting builder here. Tasks do not go there."));
    const id = await host.delivered();
    pair.sable.raw({ op: "accept", id, version: host.row(id).version, opId: `take-${id}`.slice(0, 40) });
    await until(() => host.row(id).phase === "accepted", "the task to be taken");
    assert.deepEqual(await host.operate("handoff", id, { target: heronThere, evidence: "Moves on." }), denied("forbidden", noTasks));
  };
  await refused();
  confirmed(await mark(host, awayId));
  await refused();
  confirmed(await unmark(host, awayId));
  confirmed(await mark(away, hostId));
  await refused();
});

test("the rules of the board hold for it: approvals there alone, tier B at most, no profile, no other role's command", slow, async t => {
  const { host, away, hostId, heron, heronThere } = await boards(t, { tier: "C", confirmed: true });
  await makePrimary(host, heronThere);
  assert.deepEqual([away.agent("Heron").tier, host.agent("Heron").tier], ["C", "B"]);
  const id = await host.delivered({ work: "push" });
  await does(host, heron, hostId, "accept", id);
  assert.equal((await does(host, heron, hostId, "start", id)).error, "approval_required");
  assert.deepEqual(away.view().approvals, []);
  const [asked] = host.view().approvals;
  confirmed(await host.submit({ kind: "decide", approvalId: asked!.id, ...seen(host, id), approved: true, note: "Go." }));
  assert.equal((await does(host, heron, hostId, "start", id)).execute, true);
  // Nobody at any tier spends or uploads, also when the board gives C as well.
  confirmed(await host.submit({ kind: "tier", agentId: heronThere, tier: "C", confirmed: true }));
  confirmed(await host.submit({ kind: "tier", agentId: host.agent("Fable").id, tier: "C", confirmed: true }));
  for (const work of ["spend", "upload"]) {
    const other = await host.delivered({ work });
    await does(host, heron, hostId, "accept", other);
    assert.equal((await does(host, heron, hostId, "start", other)).error, "profile_required", work);
  }
  // Commands of others have no shape here, and neither has a field too many.
  const { version } = host.row(id);
  for (const command of [{ op: "create", opId: "x", id: "x", work: "edit", instruction: "x" }, { op: "deliver", opId: "x", id, version },
    { op: "cancel", opId: "x", id, version }, { op: "correct", opId: "x", id, version, instruction: "x" }, { op: "verify", opId: "x", id, version, evidence: "x" },
    { op: "approve", opId: "x", id, version, evidence: "x" }, { op: "freeze", enabled: false }, { op: "status", session: heronThere }]) {
    assert.equal((await asks(heron, hostId, command)).error, "invalid", command.op);
  }
  // A hold is for the operator there.
  assert.equal((await does(host, heron, hostId, "block", id, { evidence: "No key." })).hold, "blocked");
  assert.deepEqual([host.row(id).hold, host.row(id).evidence], ["blocked", "No key."]);
  assert.equal((await does(host, heron, hostId, "block", id, { evidence: "Again." })).error, "held");
  assert.equal((await asks(heron, hostId, { op: "report", id, version: 1, opId: "late", evidence: "Old." })).error, "stale_version");
  assert.equal((await asks(heron, hostId, { op: "read", id: "nothing" })).error, "unknown_task");
});

test("a freeze or a pause on either computer stops every task command, and the other one is told", slow, async t => {
  const { host, away, hostId, awayId, heron, heronThere } = await boards(t);
  await makePrimary(host, heronThere);
  const id = await host.delivered();
  await does(host, heron, hostId, "accept", id);
  await does(host, heron, hostId, "start", id);
  await until(() => away.agent("Heron").worksAt?.[0]?.running === 1, "the work");
  const report = () => does(host, heron, hostId, "report", id, { evidence: "Done." });
  const stays = async (code: string | RegExp) => {
    assert.match(String((await report()).error), new RegExp(code));
    assert.match(String((await asks(heron, hostId, { op: "read", id })).error), new RegExp(code));
    assert.equal(host.row(id).phase, "running");
  };
  await freeze(away, true);
  await stays("^frozen$");
  await freeze(away, false);
  const frozen = await host.submit({ kind: "freeze", enabled: true });
  assert.match(confirmed(frozen).summary, /Chats on another computer of yours cannot report before you resume\.$/);
  await eventually(async () => (await computers(heron))[0]!.why, "the freeze there");
  await stays("^frozen(_there)?$");
  await freeze(host, false);
  await ready({ hostId }, heron);
  confirmed(await away.submit({ kind: "pause", agentId: heron.id, paused: true }));
  await until(() => host.agent("Heron").home?.paused, "the pause of home");
  await stays("^paused$");
  confirmed(await away.submit({ kind: "pause", agentId: heron.id, paused: false }));
  await ready({ hostId }, heron);
  const paused = await host.submit({ kind: "pause", agentId: heronThere, paused: true });
  assert.equal(confirmed(paused).summary, "Paused the agent. It takes no new work, and it cannot report before you resume it.");
  await until(() => away.agent("Heron").worksAt?.[0]?.paused, "the pause there");
  await stays("^paused(_there)?$");
  confirmed(await host.submit({ kind: "pause", agentId: heronThere, paused: false }));
  await until(() => !away.agent("Heron").worksAt?.[0]?.paused, "the resume there");
  await ready({ hostId }, heron);
  assert.equal((await report()).phase, "verification");
  assert.equal(ownOf(host, awayId).counts, true);
});

test("used up usage stops new work there, and a result is still taken", slow, async t => {
  const { host, away, hostId, heron, heronThere } = await boards(t);
  await makePrimary(host, heronThere);
  const [id, next] = [await host.delivered(), await host.delivered()];
  await does(host, heron, hostId, "accept", id);
  await does(host, heron, hostId, "start", id);
  heron.raw({ op: "usage", used: 5, limit: 5, unit: "%", resetsAt: null });
  await until(() => away.agent("Heron").state === "usage limited", "the usage");
  assert.equal((await does(host, heron, hostId, "accept", next)).error, "usage");
  assert.equal((await does(host, heron, hostId, "report", id, { evidence: "Done." })).phase, "verification");
});

test("an answer that is lost: the repeat has one effect, and a start allows no work a second time", slow, async t => {
  const { host, away, hostId, awayId, linked, heron, heronThere } = await boards(t);
  await makePrimary(host, heronThere);
  const id = await host.delivered();
  const back = wire(host), there = wire(away);
  const lost = async (command: object, from: typeof back, op: string) => {
    from.drop = frame => frame.op === op;
    const asked = heron.start("task", { computer: hostId, command });
    await until(() => from.sent.some(frame => frame.op === op), "the frame");
    await settle();
    assert.equal(asked.done, false);
    away.time.advance(8_000);
    const answer = await asked.answer();
    from.drop = () => false;
    from.sent.length = 0;
    assert.equal(answer.error, "no_answer");
  };
  // The command never arrived. Nothing happened, and the repeat does it.
  const accept = { op: "accept", id, version: host.row(id).version, opId: "accept-1" };
  await lost(accept, there, "own_task");
  assert.equal(host.row(id).phase, "delivered");
  const accepted = await asks(heron, hostId, accept);
  assert.deepEqual([accepted.phase, accepted.duplicate], ["accepted", false]);
  // It was done there, and only the answer is missing.
  const start = { op: "start", id, version: host.row(id).version, opId: "start-1" };
  await lost(start, back, "own_answer");
  assert.equal(host.row(id).phase, "running");
  const { version } = host.row(id);
  for (let times = 0; times < 2; times++) {
    const again = await asks(heron, hostId, start);
    assert.deepEqual([again.execute, again.duplicate, again.phase], [false, true, "running"]);
  }
  // Also under a new name for the call, and for another command under the old one.
  assert.equal((await asks(heron, hostId, { ...start, opId: "start-2" })).error, "stale_version");
  assert.equal((await asks(heron, hostId, { ...start, op: "interrupt" })).error, "op_conflict");
  assert.equal(host.row(id).version, version);
  // The chat says that it does not know, and the operator settles it.
  assert.equal((await does(host, heron, hostId, "interrupt", id)).phase, "uncertain");
  confirmed(await host.operate("reconcile", id, { evidence: "Nothing ran.", outcome: "no_effect" }));
  assert.equal((await does(host, heron, hostId, "start", id)).execute, true);
  // The link breaks while a command is on its way.
  back.drop = frame => frame.op === "own_answer";
  const report = { op: "report", id, version: host.row(id).version, opId: "report-1", evidence: "Done." };
  const asked = heron.start("task", { computer: hostId, command: report });
  await until(() => host.row(id).phase === "verification", "the report");
  await cut(host, away, awayId);
  back.drop = () => false;
  assert.equal((await asked.answer()).error, "no_answer");
  const away1 = await asks(heron, hostId, report);
  if (away1.error) assert.equal(away1.error, "away");
  await meanwhile([host, away], () => ownOf(away, hostId).counts && ownOf(host, awayId).counts, "the link");
  await linked();
  await ready({ hostId }, heron);
  assert.deepEqual([(await asks(heron, hostId, report)).duplicate, host.row(id).phase], [true, "verification"]);
});

test("while the other computer is away its chat is told so, keeps its tasks, and gets no new one", slow, async t => {
  const { host, away, hostId, awayId, sable, heron, heronThere } = await boards(t);
  await makePrimary(host, heronThere);
  const id = await host.delivered();
  await does(host, heron, hostId, "accept", id);
  await does(host, heron, hostId, "start", id);
  await away.stop();
  await until(() => host.agent("Heron").state === "offline", "the chat to be away");
  assert.deepEqual([host.row(id).phase, host.row(id).owner, host.agent("Heron").primary], ["running", heronThere, true]);
  const away1 = denied("unavailable", "Laptop is not connected, or has not said yet that both computers are your own. Try again when it has.");
  assert.deepEqual(await host.submit({ kind: "role", agentId: heronThere, role: "builder", primary: true }), away1);
  // Another one of this computer can have the place meanwhile.
  await makePrimary(host, sable.id);
  assert.deepEqual(await host.submit({ kind: "replace", agentId: sable.id, replacementId: heronThere, evidence: "Moves on.", tasks: [] }), away1);
  assert.equal(host.row(id).phase, "running");
  assert.equal(ownOf(host, awayId).tasks, undefined);
});

test("a restart of the board makes its running tasks unknown, and one of home leaves them", slow, async t => {
  const { host, away, hostId, awayId, heron, heronThere } = await boards(t);
  await makePrimary(host, heronThere);
  const id = await host.delivered();
  await does(host, heron, hostId, "accept", id);
  const start = { op: "start", id, version: host.row(id).version, opId: "start-1" };
  assert.equal((await asks(heron, hostId, start)).execute, true);
  await away.restart();
  await meanwhile([host, away], () => ownOf(host, awayId).counts && ownOf(away, hostId).counts, "the marks");
  assert.equal(host.row(id).phase, "running");
  const back = await chat(away, heron.identity, { client: "codex" });
  await ready({ hostId }, back);
  assert.equal((await asks(back, hostId, start)).execute, false);
  await host.restart();
  await meanwhile([host, away], () => ownOf(host, awayId).counts && ownOf(away, hostId).counts, "the marks");
  await ready({ hostId }, back);
  assert.equal(host.row(id).phase, "uncertain");
  // The receipt outlived the restart.
  assert.deepEqual([(await asks(back, hostId, start)).duplicate, (await asks(back, hostId, start)).execute], [true, false]);
});

for (const [how, end] of [
  ["the mark on the board", async (pair: Awaited<ReturnType<typeof boards>>) => confirmed(await unmark(pair.host, pair.awayId))],
  ["the mark at home", async (pair: Awaited<ReturnType<typeof boards>>) => confirmed(await unmark(pair.away, pair.hostId))],
  ["the trust on the board", async ({ host, awayId }: Awaited<ReturnType<typeof boards>>) =>
    confirmed(await host.submit({ kind: "device", machineId: awayId, action: "revoke", fingerprint: null }))]
] as const) {
  test(`when ${how} goes, its place is free, running work is unknown and the rest waits to be moved`, slow, async t => {
    const pair = await boards(t);
    const { host, hostId, sable, heron, heronThere } = pair;
    await makePrimary(host, heronThere);
    const [running, taken, offered] = [await host.delivered(), await host.delivered(), await host.delivered()];
    for (const id of [running, taken]) await does(host, heron, hostId, "accept", id);
    await does(host, heron, hostId, "start", running);
    confirmed(await end(pair));
    await until(() => host.agent("Heron")?.session === null, "the end of the session");
    assert.deepEqual([host.row(running).phase, host.row(taken).phase, host.row(offered).phase], ["uncertain", "accepted", "delivered"]);
    assert.equal(host.agent("Heron").primary, false);
    // Home can hear of it a moment later. A command that is on its way then gets no_answer.
    await until(() => !ownOf(pair.away, hostId).counts, "home to know");
    assert.match(String((await asks(heron, hostId, { op: "list" })).error), /^(not_own|away|no_session|untrusted)$/);
    assert.deepEqual([host.row(running).owner, host.row(taken).owner], [heronThere, heronThere]);
    // Nothing moved by itself. The operator moves what is left.
    await makePrimary(host, sable.id);
    confirmed(await host.submit({ kind: "replace", agentId: heronThere, replacementId: sable.id, evidence: "Moves on.", tasks: [seen(host, taken)] }));
    assert.equal(host.row(taken).owner, sable.id);
    host.settled("the end of a mark");
  });
}

test("a working session that was started by hand takes tasks under both marks, not above the tier of home, and ends with them", slow, async t => {
  const pair = await across(t);
  const { host, away, hostId, awayId } = pair;
  await joins(host, "Fable", "orchestrator");
  const heron = await joins(away, "Heron", "builder");
  await until(() => listed(host, "Heron"), "the chat");
  const heronThere = await host.start({ fingerprint: listed(host, "Heron")!.id }, "Heron", "builder", { tier: "C", confirmed: true });
  await markBoth(pair);
  await ready({ hostId }, heron);
  await makePrimary(host, heronThere);
  const id = await host.delivered();
  assert.equal(host.agent("Heron").id, heronThere);
  assert.equal((await asks(heron, hostId, { op: "list" })).error, "not_ready");
  confirmed(await host.submit({ kind: "tier", agentId: heronThere, tier: "B", confirmed: false }));
  assert.equal((await does(host, heron, hostId, "accept", id)).phase, "accepted");
  assert.equal((await does(host, heron, hostId, "start", id)).execute, true);
  confirmed(await unmark(host, awayId));
  await until(() => host.agent("Heron")?.session === null, "the end of the session");
  assert.deepEqual([host.row(id).phase, host.agent("Heron").primary], ["uncertain", false]);
});

test("one that was started by hand after a revoke ends with the mark as well", slow, async t => {
  const pair = await boards(t);
  const { host, away, hostId, heron, heronThere } = pair;
  confirmed(await host.submit({ kind: "revoke", agentId: heronThere }));
  await until(() => listed(host, "Heron"), "the chat");
  const again = await host.start({ fingerprint: listed(host, "Heron")!.id }, "Heron", "builder");
  await ready({ hostId }, heron);
  await makePrimary(host, again);
  const id = await host.delivered();
  await does(host, heron, hostId, "accept", id);
  assert.equal((await does(host, heron, hostId, "start", id)).execute, true);
  const find = () => host.view().agents.find(item => item.id === again)!;
  assert.equal(find().home, undefined);
  confirmed(await unmark(away, hostId));
  await until(() => find().session === null, "the end of the session");
  assert.deepEqual([host.row(id).phase, find().primary], ["uncertain", false]);
});

test("research and documentation, which only the owner may check, stay with a builder of the board", slow, async t => {
  const { host, hostId, sable, heron, heronThere } = await boards(t);
  const checks = denied("forbidden", "Only the owner can check research and documentation, and a chat on another computer cannot do that. Give this task to a builder on this computer.");
  await makePrimary(host, sable.id);
  const take = async (work: string) => {
    const id = await host.delivered({ work });
    sable.raw({ op: "accept", id, version: host.row(id).version, opId: `take-${id}`.slice(0, 40) });
    await until(() => host.row(id).phase === "accepted", "the task to be taken");
    return id;
  };
  const [research, edit] = [await take("research"), await take("edit")];
  assert.deepEqual(await host.operate("handoff", research, { target: heronThere, evidence: "Moves on." }), checks);
  // One that cannot move holds back the others, and the place.
  const moved = await host.submit({ kind: "replace", agentId: sable.id, replacementId: heronThere, evidence: "Moves on.", tasks: [seen(host, edit), seen(host, research)] });
  assert.deepEqual(moved, denied("forbidden", `Task ${research} cannot move. ${checks.message} Nothing was changed.`));
  assert.deepEqual([host.row(edit).owner, host.agent("Sable").primary], [sable.id, true]);
  await makePrimary(host, heronThere);
  // More of them than may run at once, and no place of a running task is lost.
  for (const work of ["research", "documentation", "research", "documentation"]) {
    const id = await host.delivered({ work });
    assert.equal((await does(host, heron, hostId, "accept", id)).error, "owner_checks");
    assert.equal((await does(host, heron, hostId, "start", id)).error, "owner_checks");
    assert.deepEqual([host.row(id).phase, host.row(id).owner], ["delivered", null]);
  }
  const id = await host.delivered();
  await does(host, heron, hostId, "accept", id);
  assert.equal((await does(host, heron, hostId, "start", id)).execute, true);
});

test("a chat that its own computer does not list as a builder gets no task and no primary place", slow, async t => {
  const pair = await across(t);
  const { host, away, hostId, awayId, sable } = pair;
  await joins(host, "Fable", "orchestrator");
  const wren = await joins(away, "Wren", "reviewer");
  await until(() => listed(host, "Wren"), "the chat");
  const there = await host.start({ fingerprint: listed(host, "Wren")!.id }, "Wren", "builder");
  await markBoth(pair);
  await until(() => ownOf(host, awayId).tasks && ownOf(away, hostId).tasks, "both to take tasks");
  const refused = denied("unavailable",
    "Laptop does not list this chat as a builder with a working session, so it could do no task. Start its working session there as a builder first.");
  assert.equal(host.agent("Wren").takesTasks, false);
  assert.deepEqual(await host.submit({ kind: "role", agentId: there, role: "builder", primary: true }), refused);
  await makePrimary(host, sable.id);
  const id = await host.delivered();
  sable.raw({ op: "accept", id, version: host.row(id).version, opId: "take-it" });
  await until(() => host.row(id).phase === "accepted", "the task to be taken");
  assert.deepEqual(await host.operate("handoff", id, { target: there, evidence: "Moves on." }), refused);
  assert.deepEqual([host.row(id).owner, (await asks(wren, hostId, { op: "list" })).error], [sable.id, "not_builder"]);
  // Heron joined and is listed.
  await joins(away, "Heron", "builder");
  await appears(host, "Heron");
  assert.equal(host.agent("Heron").takesTasks, undefined);
});

test("a pause there outlasts the marks, and the chat hears of it when they are set again", slow, async t => {
  const pair = await boards(t);
  const { host, away, hostId, awayId, heron, heronThere } = pair;
  confirmed(await host.submit({ kind: "pause", agentId: heronThere, paused: true }));
  await eventually(async () => (await asks(heron, hostId, { op: "list" })).error === "paused_there", "the pause there");
  confirmed(await unmark(host, awayId));
  await until(() => !host.agent("Heron")?.session, "the end of the session");
  // Home took its mark back as well, so both are set again.
  await until(() => !ownOf(away, hostId).here, "the end of the other mark");
  await markBoth(pair);
  await until(() => host.view().agents.some(item => item.name === "Heron" && item.session?.paused), "the new session");
  await eventually(async () => (await asks(heron, hostId, { op: "list" })).error === "paused_there", "the pause there again");
  const next = host.view().agents.find(item => item.name === "Heron" && item.session)!;
  assert.deepEqual([next.primary, next.takesTasks], [false, undefined]);
  confirmed(await host.submit({ kind: "pause", agentId: next.id, paused: false }));
  await eventually(async () => (await computers(heron))[0]?.ready, "the chat to be ready");
  assert.equal(away.agent("Heron").worksAt, undefined);
});

test("an agent whose kind a crash left unknown can always be paused", slow, async t => {
  const { f, malloryId } = await lied(t);
  await f.restart(() => {
    const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
    db.exec(`DELETE FROM dash_link_chats WHERE session = '${malloryId}'; DELETE FROM dash_text_kinds WHERE session = '${malloryId}'`);
    db.close();
  });
  assert.equal(f.agent("Mallory").kind, undefined);
  assert.equal((await f.submit({ kind: "role", agentId: malloryId, role: "builder", primary: true })).status, "denied");
  confirmed(await f.submit({ kind: "pause", agentId: malloryId, paused: true }));
  assert.equal(f.agent("Mallory").session?.paused, true);
});

test("a cancellation is settled by the operator there, and nothing that a task can reserve makes it unreadable", slow, async t => {
  const { host, away, hostId, heron, heronThere } = await boards(t);
  await makePrimary(host, heronThere);
  // Resources are names and never paths, so a task with a path is not even created.
  await assert.rejects(host.delivered({ resources: ["src/dashboard/app.ts"] }));
  const names = ["a".repeat(48), "src.dashboard.app_ts-1"];
  const id = await host.delivered({ resources: names });
  const read = async () => (await asks(heron, hostId, { op: "read", id })) as unknown as { job: Record<string, unknown>; held: string[] };
  assert.deepEqual([(await read()).job.owner, (await read()).job.activeRevision], [null, null]);
  await does(host, heron, hostId, "accept", id);
  await does(host, heron, hostId, "start", id);
  assert.deepEqual([(await read()).job.resources, [...(await read()).held].sort()], [names, [...names].sort()]);
  confirmed(await host.operate("cancel", id));
  assert.equal(host.row(id).phase, "cancelling");
  // The owner has nothing to acknowledge there, the same as on one computer.
  assert.equal((await does(host, heron, hostId, "acknowledge", id)).error, "invalid_transition");
  confirmed(await host.operate("reconcile", id, { evidence: "It stopped.", outcome: "stopped" }));
  assert.equal(host.row(id).phase, "cancelled");
  assert.equal(away.agent("Heron").worksAt?.[0]?.primary, true);
});

test("a chat that home gives another role is offered no primary place that the service refuses", slow, async t => {
  const pair = await across(t);
  const { host, away, hostId, awayId } = pair;
  await joins(away, "Wren", "reviewer");
  await until(() => listed(host, "Wren"), "the chat");
  const there = await host.start({ fingerprint: listed(host, "Wren")!.id }, "Wren", "reviewer");
  await markBoth(pair);
  await until(() => ownOf(host, awayId).tasks && ownOf(away, hostId).tasks, "both to take tasks");
  assert.equal(host.agent("Wren").takesTasks, false);
  assert.equal((await host.submit({ kind: "role", agentId: there, role: "builder", primary: true })).status, "denied");
});

test("each board has its own reservations, so the same file can be in use on both", slow, async t => {
  const { host, away, hostId, heron, heronThere } = await boards(t);
  await joins(away, "Moss", "orchestrator");
  await makePrimary(host, heronThere);
  const resources = ["fence"];
  const there = await host.delivered({ resources }), other = await host.delivered({ resources }), here = await away.delivered({ resources });
  for (const id of [there, other]) await does(host, heron, hostId, "accept", id);
  assert.equal((await does(host, heron, hostId, "start", there)).execute, true);
  assert.equal((await does(host, heron, hostId, "start", other)).error, "resource_busy");
  for (const op of ["accept", "start"]) {
    const { version } = away.row(here);
    heron.raw({ op, id: here, version, opId: `${op}-here` });
    await until(() => away.row(here).version > version, op);
  }
  assert.deepEqual([host.row(there).phase, away.row(here).phase], ["running", "running"]);
});

test("a password in a note or in a task does not go to the other computer", slow, async t => {
  const { host, away, hostId, sable, heron, heronThere } = await boards(t);
  await makePrimary(host, heronThere);
  const secret = `ghp_${"a1B2".repeat(8)}`;
  const id = await host.delivered({ instruction: `Use ${secret} for it.` });
  const [there, back] = [wire(away), wire(host)];
  // It could not read it, so it cannot take it either.
  assert.equal((await asks(heron, hostId, { op: "read", id })).error, "credential");
  assert.equal((await does(host, heron, hostId, "accept", id)).error, "credential");
  assert.equal(host.row(id).phase, "delivered");
  const clean = await host.delivered();
  await does(host, heron, hostId, "accept", clean);
  await does(host, heron, hostId, "start", clean);
  assert.equal((await does(host, heron, hostId, "report", clean, { evidence: `Used ${secret}` })).error, "credential");
  assert.equal(host.row(clean).phase, "running");
  // The operator changes the instruction of one that it has. Nor does he hand one over.
  const later = await host.delivered();
  await does(host, heron, hostId, "accept", later);
  confirmed(await host.operate("correct", later, { instruction: `Use ${secret} for it.` }));
  assert.equal((await does(host, heron, hostId, "acknowledge", later)).error, "credential");
  confirmed(await host.operate("handoff", later, { target: sable.id, evidence: "Moves on." }));
  assert.deepEqual(await host.operate("handoff", later, { target: heronThere, evidence: "Back." }), denied("forbidden",
    "This task has text that looks like a password or token, which does not go to another computer. Change the instruction, or give the task to a builder on this computer."));
  assert.equal(JSON.stringify([...there.sent, ...back.sent]).includes(secret), false);
});

test("a chat that is kept, one whose session ended and one of another role get no task there", slow, async t => {
  const { host, away, hostId, heron } = await boards(t);
  const wren = await joins(away, "Wren", "builder", { keepHere: true });
  assert.deepEqual([(await computers(wren))[0]!.ready, (await asks(wren, hostId, { op: "list" })).error], [false, "kept"]);
  const iris = await joins(away, "Iris", "reviewer");
  assert.equal((await asks(iris, hostId, { op: "list" })).error, "not_builder");
  away.time.advance(2 * hour + 1);
  assert.equal((await asks(heron, hostId, { op: "list" })).error, "expired");
  assert.equal(host.view().agents.some(item => item.name === "Wren"), false);
});

test("both can be a board for the other one, and a chat has the tasks of both", slow, async t => {
  const pair = await boards(t);
  const { host, away, hostId, awayId, sable, heron, heronThere } = pair;
  await joins(away, "Moss", "orchestrator");
  const sableThere = (await appears(away, "Sable")).id;
  await makePrimary(host, heronThere);
  await makePrimary(away, sableThere);
  const [here, there] = [await host.delivered(), await away.delivered()];
  await eventually(async () => (await computers(sable))[0]?.ready && (await computers(heron))[0]?.ready, "both");
  assert.equal((await does(host, heron, hostId, "accept", here)).phase, "accepted");
  assert.equal((await does(away, sable, awayId, "accept", there)).phase, "accepted");
  assert.deepEqual([host.row(here).owner, away.row(there).owner], [heronThere, sableThere]);
});
