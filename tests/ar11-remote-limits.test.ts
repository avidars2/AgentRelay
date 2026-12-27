// #50, the table of moves after the owner's answers of 26 December. What a new task and a new
// instruction cost with a builder of tier C, "send anyway" from a remote browser, the places for
// messages from there, the minutes of a proof, and which proof a window may cover. The door is the
// one of createAccess, before the assembled service. Chats, passkey and credential store are simulated.
import "./no-store.js";
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { workKinds, type IntentBody, type Outcome, type Work, type WorkspaceView } from "../dashboard/src/contracts.js";
import type { ActionOrigin, SecretProof } from "../dashboard/src/live/contracts/service.js";
import { coveredMoves, factsOfView, remoteNeeds, remoteRefusalOf, ruleOf, type Facts, type Move, type ProofMove } from "../dashboard/src/shared/remote-role.js";
import { workOf } from "../dashboard/src/shared/remote-parts.js";
import { plainSent, stricterSent } from "../dashboard/src/shared/remote-view.js";
import { maskMark, secretAtTheMachine } from "../dashboard/src/shared/secret.js";
import { openPlaces } from "../src/dashboard/messages/afar.js";
import { MessageRefused } from "../src/dashboard/messages/index.js";
import { createMinutes } from "../src/dashboard/remote/minutes.js";
import { createRoleFacts } from "../src/dashboard/remote/role.js";
import { confirmed, refused, workspace } from "./ar4-actions-fixture.js";
import { assembled, hour } from "./ar4-assembly-fixture.js";
import { intent, setup } from "./ar4-messages-doubles.js";
import { doors, letters, refusal, secret, slow } from "./ar11-remote-view-kit.js";
import { joins } from "./ar12-machines-kit.js";
import { own } from "./ar12-own-kit.js";
import type { Service } from "./ar12-text-kit.js";

type Far = Awaited<ReturnType<typeof doors>>;
type Body = { kind: string; [field: string]: unknown };
const needsProof = refusal("This needs your passkey or password. This attempt did nothing.");
const changed = refusal("Something changed in the meantime. Look at the latest state, then try again. This attempt did nothing.");
const secretText = `The token is ${secret}.`, otherSecret = `ghp_${[...letters].reverse().join("")}`;
const free = (far: Far, body: Body) => far.door.submit(far.session, { value: JSON.parse(far.text(body)) as object }, () => {}, null);
async function prove(far: Far, body: Body) {
  const { action, given } = await far.proven(far.text(body));
  return far.act(action, given);
}
const ran = (answer: { status: number; body: object }, what = "") => {
  assert.equal(answer.status, 200, `${what} ${JSON.stringify(answer)}`);
  return confirmed(answer.body as Outcome);
};
const on = (f: Service, kind: string, taskId: string, more: object = {}): Body => ({ kind, taskId, taskVersion: f.row(taskId).version, ...more });
const correct = (f: Service, taskId: string) => on(f, "correct", taskId, { instruction: "Do something else" });
const tier = (f: Service, agentId: string, held: string) => f.submit({ kind: "tier", agentId, tier: held, confirmed: true });
const message = (to: object, text: string, extra: object = {}): Body => ({ kind: "message", to, text, taskId: null, replyTo: null, ackRequested: false, ...extra });
const toAgent = (id: string) => ({ kind: "agent", id });
const memory = (t: TestContext) => { const db = new DatabaseSync(":memory:"); t.after(() => { if (db.isOpen) db.close(); }); return db; };
const storeOf = (t: TestContext, f: Service) => { const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite")); t.after(() => db.close()); return db; };
const inside = (db: DatabaseSync, work: () => void) => { db.exec("BEGIN IMMEDIATE"); try { work(); } finally { db.exec("COMMIT"); } };

// The table.
// Written out by hand, so that a change of a cell shows here: covered by an earlier proof.
const [yes, no] = [true, false];
const cells: Record<ProofMove, boolean | "work"> = {
  freeze_off: yes, pause_off: yes, approve: "work", verify: "work", later_end: no, handoff_stopped: yes, handoff_looser: yes,
  correct_looser: yes, deliver_looser: yes, message_secret: no, resolve: yes, reconcile: yes, chain_resume: no, device_revoke: yes,
  no_end: no, tier_to_b: no, remove: yes
};
const byWork: Record<Work, boolean> = {
  research: yes, documentation: yes, edit: yes, build: yes, commit: yes, assign: yes, push: yes, merge: yes, security: yes,
  upload: no, spend: no, deploy: no, destructive: no
};
const known = (work: Work | null): Facts => ({ now: 1, endOf: () => 0, agentOf: id => ({ role: "builder", tier: id === "looser" ? "C" : id === "asking" ? "A" : "B" }), stoppedOf: () => true, limitOf: () => "B",
  taskOf: id => id === "nowhere" ? null : { version: 1, owner: id === "loose" ? "looser" : "old", hidden: false, work }, primaryOf: () => "looser", readersShown: () => true,
  elsewhere: () => "no", wakeOf: () => null, numberOf: () => null, restarts: () => undefined });
const costly: Record<ProofMove, object> = {
  freeze_off: { kind: "freeze", enabled: false }, pause_off: { kind: "pause", agentId: "a", paused: false }, approve: { kind: "decide", taskId: "t", approved: true },
  verify: { kind: "verify", taskId: "t" }, later_end: { kind: "session", agentId: "a", durationMs: 9 }, handoff_stopped: { kind: "handoff", taskId: "t", target: "new" },
  handoff_looser: { kind: "handoff", taskId: "t", target: "looser" }, correct_looser: { kind: "correct", taskId: "loose" }, deliver_looser: { kind: "deliver", taskId: "t" },
  message_secret: { kind: "message", to: toAgent("a"), taskId: "t", secretConfirmedFor: ["a"] }, resolve: { kind: "resolve", taskId: "t" }, reconcile: { kind: "reconcile", taskId: "t" },
  chain_resume: { kind: "chain_resume" }, device_revoke: { kind: "device", action: "revoke" },
  no_end: { kind: "session", agentId: "a", durationMs: null, noEndConfirmed: true }, tier_to_b: { kind: "tier", agentId: "asking", tier: "B" }, remove: { kind: "remove", agentId: "a", tasks: [] }
};

test("each move that costs a proof has its entry, for every kind of work", () => {
  assert.deepEqual(Object.keys(coveredMoves).sort(), (Object.keys(remoteNeeds) as Move[]).filter(move => remoteNeeds[move] === "proof").sort());
  // One that is left out does not compile.
  const { deliver_looser: _, ...short } = coveredMoves;
  // @ts-expect-error
  short satisfies Record<ProofMove, unknown>;
  for (const [move, body] of Object.entries(costly) as [ProofMove, IntentBody][]) for (const work of [...workKinds, null]) {
    const cell = cells[move], covered = cell !== "work" ? cell : work === null ? no : byWork[work];
    assert.deepEqual(ruleOf(body, known(work)), { move, need: "proof", covered }, `${move} ${work}`);
  }
  // Whatever costs no proof is not covered.
  for (const [body, move, need] of [[{ kind: "freeze", enabled: true }, "freeze_on", "nothing"], [{ kind: "remote_view", stricter: true }, "remote_view", "machine"],
    [{ kind: "verify", taskId: "nowhere" }, "verify_hidden", "machine"], [{ kind: "decide", taskId: "t", approved: false }, "deny", "nothing"]] as const) {
    assert.deepEqual(ruleOf(body as unknown as IntentBody, known("edit")), { move, need, covered: false });
  }
  // What it does not know is at the machine and not covered.
  for (const body of [{ kind: "launch" }, { kind: "toString" }, { kind: "__proto__" }, {}, { kind: "device", action: "launch" }, { kind: "device" }]) {
    const { need, covered } = ruleOf(body as unknown as IntentBody, known("edit"));
    assert.deepEqual([need, covered], ["machine", false], JSON.stringify(body));
  }
  // Also when the facts give the word of the store as it is.
  for (const word of ["launch", "Merge", "", "toString", "constructor", "__proto__", 1, true, undefined]) for (const move of ["approve", "verify"] as const) {
    assert.deepEqual(ruleOf(costly[move] as IntentBody, known(word as Work)), { move, need: "proof", covered: false }, `${move} ${String(word)}`);
  }
  // Nor is a tier that is none one that asks first.
  const odd: Facts = { ...known("edit"), agentOf: () => ({ role: "builder", tier: "D" as "C" }) };
  assert.deepEqual([costly.deliver_looser, costly.correct_looser].map(body => ruleOf(body as IntentBody, odd).need), ["proof", "proof"]);
  for (const word of ["Deploy", "deploy ", "", "toString", 3, null, undefined, ["deploy"]]) assert.equal(workOf(word), null);
  for (const work of workKinds) assert.equal(workOf(work), work);
});

test("both ways to confirm a result have the same rule, for the page and for the service, with every kind of work", slow, async t => {
  const f = await assembled(t);
  await f.team();
  const far = await doors(t, f, { sent: plainSent }), db = storeOf(t, f);
  const check = (taskId: string, expected: boolean, what: string) => {
    const both = (["decide", "verify"] as const).flatMap(kind => [far.role.facts(), factsOfView(plainSent.view(f.view()), far.clock())].map(facts =>
      ruleOf({ kind, taskId, approved: true } as unknown as IntentBody, facts)));
    for (const { move: _, ...rule } of both) assert.deepEqual(rule, { need: "proof", covered: expected }, what);
  };
  for (const work of workKinds) check(await f.create({ work, resources: ["site"] }), byWork[work], work);
  // A word that this version does not know, and none at all.
  const odd = await f.create();
  for (const change of ["json_set(snapshot, '$.work', 'launch')", "json_set(snapshot, '$.work', 7)", "json_remove(snapshot, '$.work')"]) {
    db.exec(`UPDATE task_history SET snapshot = ${change} WHERE task_id = '${odd}'`);
    f.app.state.invalidate();
    check(odd, no, change);
  }
});

// Tasks for a builder of tier C.
test("a task is sent for free only while the primary builder is known and has tier A or B", slow, async t => {
  const f = await assembled(t), lead = await f.peer(), one = await f.peer();
  await f.start(lead, "Fable", "orchestrator");
  const far = await doors(t, f), page = () => factsOfView(stricterSent.view(f.view()), far.clock());
  const move = (body: Body) => { const seen = [ruleOf(body as never, far.role.facts()), ruleOf(body as never, page())]; assert.deepEqual(seen[0], seen[1]); return seen[0]!.move; };
  const waiting = await f.create();
  // Nobody is the primary builder. Whoever becomes it would get the task.
  assert.equal(far.role.facts().primaryOf("builder"), null);
  assert.equal(move(on(f, "deliver", waiting)), "deliver_looser");
  assert.deepEqual(await free(far, on(f, "deliver", waiting)), needsProof);
  ran(await prove(far, on(f, "deliver", waiting)));
  const sable = await f.start(one, "Sable", "builder");
  for (const [held, expected] of [["A", "deliver"], ["B", "deliver"], ["C", "deliver_looser"]] as const) {
    if (f.agent("Sable").tier !== held) confirmed(await tier(f, sable, held));
    const taskId = await f.create();
    assert.equal(move(on(f, "deliver", taskId)), expected, held);
    if (held === "C") {
      assert.deepEqual(await free(far, on(f, "deliver", taskId)), needsProof);
      assert.equal(f.row(taskId).phase, "created");
      ran(await prove(far, on(f, "deliver", taskId)), held);
    } else ran(await free(far, on(f, "deliver", taskId)), held);
    assert.equal(f.row(taskId).phase, "delivered");
  }
  // The limits between roles bring it down to A now. That can be another one tomorrow.
  confirmed(await f.submit({ kind: "route", from: "orchestrator", to: "builder", tier: "A" }));
  assert.equal(move(on(f, "deliver", waiting)), "deliver_looser");
  confirmed(await f.submit({ kind: "route", from: "orchestrator", to: "builder", tier: "C" }));
  // Another builder of tier B is not the one that gets it.
  const moss = await f.start(await f.peer(), "Moss", "builder");
  assert.equal(move(on(f, "deliver", waiting)), "deliver_looser");
  // The other one has the role now, and the tier or the role changes after the touch.
  for (const change of [() => tier(f, moss, "C"), () => f.submit({ kind: "role", agentId: moss, role: "builder", primary: true })]) {
    const taskId = await f.create(), { action, given } = await far.proven(far.text(on(f, "deliver", taskId)));
    confirmed(await change());
    assert.deepEqual(await far.act(action, given), changed);
    assert.equal(f.row(taskId).phase, "created");
  }
  confirmed(await tier(f, moss, "B"));
  assert.equal(move(on(f, "deliver", waiting)), "deliver");
  // The page had it as free, and the tier or the primary builder is another one by now.
  const early = await f.create();
  for (const [change, back] of [[() => tier(f, moss, "C"), () => tier(f, moss, "B")],
    [() => f.submit({ kind: "role", agentId: sable, role: "builder", primary: true }), () => f.submit({ kind: "role", agentId: moss, role: "builder", primary: true })]] as const) {
    const body = on(f, "deliver", early), before = far.text(body);
    assert.equal(move(body), "deliver");
    confirmed(await change());
    assert.deepEqual(await far.act(JSON.parse(before), null), needsProof);
    assert.equal(f.row(early).phase, "created");
    confirmed(await back());
  }
  // Its working session has ended. It still has the role, and its tier with it.
  f.time.advance(3 * hour);
  f.app.state.invalidate();
  assert.equal(far.role.facts().endOf(moss)! <= far.clock(), true);
  assert.equal(move(on(f, "deliver", waiting)), "deliver");
  // Without access nobody has the role.
  confirmed(await f.submit({ kind: "revoke", agentId: moss }));
  assert.equal(move(on(f, "deliver", waiting)), "deliver_looser");
});

test("a new instruction costs a proof when the agent that has the task has tier C, is revoked or is not known", slow, async t => {
  const f = await assembled(t), lead = await f.peer(), one = await f.peer();
  await f.start(lead, "Fable", "orchestrator");
  const sable = await f.start(one, "Sable", "builder"), far = await doors(t, f);
  const page = () => factsOfView(stricterSent.view(f.view()), far.clock());
  const move = (taskId: string) => { const body = correct(f, taskId) as never, seen = [ruleOf(body, far.role.facts()), ruleOf(body, page())]; assert.deepEqual(seen[0], seen[1]); return seen[0]!.move; };
  const open = await f.create(), sent = await f.delivered(), taken = await f.running(one);
  for (const held of ["A", "B"]) {
    if (f.agent("Sable").tier !== held) confirmed(await tier(f, sable, held));
    assert.deepEqual([move(open), move(sent), move(taken)], ["correct", "correct", "correct"], held);
  }
  ran(await free(far, correct(f, taken)));
  // The page had it with tier B, and the tier is another one by now.
  const before = far.text(correct(f, taken));
  confirmed(await tier(f, sable, "C"));
  assert.deepEqual(await far.act(JSON.parse(before), null), needsProof);
  assert.deepEqual([move(open), move(sent), move(taken)], ["correct", "correct", "correct_looser"]);
  // What nobody has taken goes back, and has to be sent again with a proof.
  ran(await free(far, correct(f, sent)));
  assert.equal(f.row(sent).phase, "created");
  assert.deepEqual(await free(far, on(f, "deliver", sent)), needsProof);

  // One honest touch for one honest task is no way to give this builder others.
  const task = await f.create({ instruction: "Tidy the notes" });
  ran(await prove(far, on(f, "deliver", task)));
  assert.equal((await f.step(one, "accept", task)).phase, "accepted");
  assert.deepEqual(await free(far, correct(f, task)), needsProof);
  assert.equal(f.row(task).instruction, "Tidy the notes");
  const text = far.text(correct(f, task)), { action, given } = await far.proven(text);
  ran(await far.act(action, given));
  assert.equal(f.row(task).instruction, "Do something else");
  // Used, and for the version of then.
  assert.equal((await far.act(action, given)).status, 403);
  assert.deepEqual(await free(far, correct(f, task)), needsProof);

  // Ended counts by its tier. Without access nothing is known of it.
  f.time.advance(3 * hour);
  f.app.state.invalidate();
  assert.equal(move(taken), "correct_looser");
  confirmed(await f.submit({ kind: "session", agentId: sable, confirmed: true, durationMs: 2 * hour }));
  confirmed(await tier(f, sable, "B"));
  assert.equal(move(taken), "correct");
  confirmed(await f.submit({ kind: "revoke", agentId: sable }));
  assert.equal(f.row(taken).owner, sable);
  assert.equal(move(taken), "correct_looser");
  assert.equal(ruleOf({ kind: "correct", taskId: "nobody" } as never, far.role.facts()).move, "correct_looser");
});

test("a task sent for free to a builder of tier B still asks once the machine raises that builder to C", slow, async t => {
  const f = await assembled(t), builder = await f.peer();
  await f.start(await f.peer(), "Fable", "orchestrator", { tier: "C", confirmed: true });
  const builderId = await f.start(builder, "Sable", "builder"), far = await doors(t, f);
  const asks = async (id: string) => {
    assert.equal(f.row(id).pending, "work_approval");
    assert.equal((await f.step(builder, "start", id)).error, "approval_required");
    confirmed(await f.submit(on(f, "decide", id, { approvalId: `gate-${id}-${f.row(id).version}`, approved: true, note: "Checked" })));
    assert.equal((await f.step(builder, "start", id)).execute, true);
  };
  const taskId = await f.create({ work: "push" });
  ran(await free(far, on(f, "deliver", taskId)));
  await f.step(builder, "accept", taskId);
  assert.equal(f.row(taskId).pending, "work_approval");
  assert.equal((await f.step(builder, "start", taskId)).error, "approval_required");
  confirmed(await tier(f, builderId, "C"));
  await asks(taskId);
  // With a builder at C a remote browser can lower the tier itself, for free. Then the send is free
  // as well, and the owner may raise the builder again without knowing of the task.
  ran(await free(far, { kind: "tier", agentId: builderId, tier: "B", confirmed: false }));
  const next = await f.create({ work: "push" });
  ran(await free(far, on(f, "deliver", next)));
  await f.step(builder, "accept", next);
  assert.equal(f.row(next).pending, "work_approval");
  confirmed(await tier(f, builderId, "C"));
  await asks(next);
});

// "Send anyway" from afar.
test("a text that looks like a secret goes out with a proof for this text and these readers, and in no other way", slow, async t => {
  const f = await assembled(t), builderId = (await joins(f, "Sable", "builder")).id, leadId = (await joins(f, "Fable", "orchestrator")).id, db = storeOf(t, f);
  for (const sent of [plainSent, stricterSent]) {
    const far = await doors(t, f, { sent }), count = () => f.view().messages.length, before = count();
    const body = message(toAgent(builderId), secretText, { operationId: `relay:${sent === plainSent ? "plain" : "stricter"}`, secretConfirmedFor: [builderId] }), text = far.text(body);
    assert.deepEqual(await far.act(JSON.parse(text), null), needsProof);
    // Another text, other readers, another address. Each time the proof is gone with it.
    for (const other of [{ ...body, text: `The token is ${otherSecret}.` }, { ...body, secretConfirmedFor: [builderId, leadId] }, { ...body, to: toAgent(leadId), secretConfirmedFor: [leadId] }]) {
      const { action, given } = await far.proven(text);
      assert.equal((await far.act({ ...JSON.parse(text), ...other }, given)).status, 403);
      assert.equal((await far.act(action, given)).status, 403);
    }
    // The same text as another object, with a proof that nothing has used or replaced.
    const { given } = await far.proven(text);
    assert.equal((await far.act(JSON.parse(text), given)).status, 403);
    // Nothing that stands in the action counts as a proof.
    for (const more of [{ proven: { method: "passkey", at: 1 } }, { secretProven: true }, { covered: { method: "passkey", at: 1 } }]) {
      const forged = JSON.stringify({ ...JSON.parse(text), ...more });
      assert.equal(far.begin(forged).ok, false);
      assert.equal((await far.act(JSON.parse(forged), null)).status, 403);
      refused(await f.app.actions.submit(JSON.parse(forged), { transport: "relay", session: far.session.id }), "invalid");
    }
    assert.equal(count(), before);
    const done = await far.proven(text);
    ran(await far.act(done.action, done.given));
    assert.equal((await far.act(done.action, done.given)).status, 403);
    assert.equal(count(), before + 1);
    // The page at the machine shows it whole, and a remote browser what its view shows.
    const last = f.view().messages.at(-1)!;
    assert.deepEqual([last.text, last.secretConfirmed], [secretText, true]);
    assert.equal(sent.view(f.view()).messages.at(-1)!.text, sent === plainSent ? secretText : `The token is ${maskMark}.`);
    // The receipt names the proof and holds nothing of the text.
    const row = db.prepare("SELECT detail FROM dash_actions WHERE operation = ?").get(JSON.parse(text).operationId)!;
    assert.match(String(row.detail), /"proven":\{"method":"passkey"/);
    assert.ok(!JSON.stringify(row).includes(secret));
    // Without the confirmation it is refused as every such text, and a proof is not even asked for.
    assert.equal(refused((await free(far, message(toAgent(builderId), secretText))).body as Outcome, "invalid").message.includes("credential"), true);
  }
});

test("a reader whose name the browser does not get whole, one elsewhere and a role that nobody holds keep the confirmation at the machine", slow, async t => {
  const f = await assembled(t), builderId = (await joins(f, "Sable", "builder")).id, spare = (await joins(f, "Moss", "builder")).id, db = storeOf(t, f);
  const name = (text: string) => { db.prepare("UPDATE dash_sessions SET name = ? WHERE session = ?").run(text, builderId); f.app.state.invalidate(); };
  const to = (address: object, ...readers: string[]) => message(address, secretText, { secretConfirmedFor: readers });
  const cut = "Sa… [12 more characters are not shown]";
  for (const [sent, hides] of [[plainSent, false], [stricterSent, true]] as const) {
    const far = await doors(t, f, { sent });
    const move = (body: Body) => { const [a, b] = [far.role.facts(), factsOfView(sent.view(f.view()), far.clock())].map(facts => ruleOf(body as never, facts).move); assert.equal(a, b); return a; };
    for (const [text, hidden] of [["Sable", false], [secret.slice(0, 40), hides], [maskMark, true], [cut, true]] as const) {
      name(text);
      for (const address of [toAgent(builderId), { kind: "role", role: "builder" }, { kind: "group", ids: [spare, builderId] }]) {
        assert.equal(move(to(address, builderId)), hidden ? "message_secret_hidden" : "message_secret", `${text} ${address.kind}`);
        // A name decides nothing about a plain message.
        assert.equal(move(message(address, "Hello")), "message");
      }
      assert.equal(move(to(toAgent(spare), spare)), "message_secret");
    }
    const body = to(toAgent(builderId), builderId), told = refusal(remoteRefusalOf("message_secret_hidden")!);
    assert.match(told.body.message, /^Only at the machine\. The name of an agent that would read this message is hidden/);
    assert.deepEqual([await free(far, body), far.begin(far.text(body)).ok], [told, false]);
    name("Sable");
    // Another name in the store than in the view, and one that is empty.
    db.prepare("UPDATE dash_sessions SET name = 'Birch' WHERE session = ?").run(builderId);
    assert.equal(far.role.facts().readersShown({ kind: "agent", id: builderId }), false);
    assert.deepEqual(await free(far, body), told);
    name("Sable");
    const nameless = f.view().agents.map(item => item.id === builderId ? { ...item, name: "" } : item);
    assert.equal(factsOfView({ ...f.view(), agents: nameless }, far.clock()).readersShown({ kind: "agent", id: builderId }), false);
    // It is not in the view, or there is no view.
    const facts = (view: () => WorkspaceView) => createRoleFacts({ db, clock: far.clock, view, shown: { sent }, trusted: () => true, frozenAt: () => false, wakeOf: () => null, numberOf: () => null, restarts: () => undefined }).facts();
    const now = f.view();
    assert.equal(facts(() => now).readersShown({ kind: "agent", id: builderId }), true);
    assert.equal(facts(() => ({ ...now, agents: now.agents.filter(item => item.id !== builderId) })).readersShown({ kind: "agent", id: builderId }), false);
    assert.equal(facts(() => { throw Error("too large"); }).readersShown({ kind: "agent", id: builderId }), false);
    for (const [address, reader] of [[toAgent("nobody"), "nobody"], [{ kind: "role", role: "reviewer" }, "nobody"]] as const) {
      assert.equal(move(to(address, reader)), "message_elsewhere");
      assert.deepEqual(await free(far, to(address, reader)), refusal(remoteRefusalOf("message_elsewhere")!));
    }
  }
  // The role goes to another agent between the touch and the action.
  const far = await doors(t, f, { sent: plainSent }), text = far.text(to({ kind: "role", role: "builder" }, builderId)), { action, given } = await far.proven(text), count = f.view().messages.length;
  confirmed(await f.submit({ kind: "role", agentId: spare, role: "builder", primary: true }));
  assert.deepEqual(await far.act(action, given), changed);
  // Other readers than those that hold the role now: the proof is right, and the message service says no.
  refused((await prove(far, to({ kind: "role", role: "builder" }, builderId))).body as Outcome, "stale");
  assert.equal(f.view().messages.length, count);
});

test("a confirmed secret for a chat on another computer of the operator stays at the machine", slow, async t => {
  const { host, sable, irisThere } = await own(t), far = await doors(t, host, { sent: plainSent }), told = refusal(remoteRefusalOf("message_elsewhere")!);
  for (const [address, readers] of [[toAgent(irisThere), [irisThere]], [{ kind: "group", ids: [sable.id, irisThere] }, [sable.id, irisThere]]] as const) {
    const body = message(address, secretText, { secretConfirmedFor: readers });
    for (const facts of [far.role.facts(), factsOfView(plainSent.view(host.view()), far.clock())]) assert.equal(ruleOf(body as never, facts).move, "message_elsewhere");
    assert.deepEqual([await free(far, body), far.begin(far.text(body)).ok], [told, false]);
  }
  assert.equal(ruleOf(message(toAgent(sable.id), secretText, { secretConfirmedFor: [sable.id] }) as never, far.role.facts()).move, "message_secret");
});

test("the message service takes a confirmation from afar only with the value beside it, and keeps every other check", async t => {
  const f = setup(t, { elsewhere: new Set(["far"]), primaries: { builder: "sable" } }), yes: SecretProof = { secretProven: true };
  const rows = () => Number(f.db.prepare("SELECT COUNT(*) AS n FROM dash_messages").get()!.n);
  const send = (to: Parameters<typeof intent>[0], named: string[], readers: string[], proof?: unknown, operationId = "relay:one", text = secretText) =>
    f.provider.send(intent(to, text, { operationId, secretConfirmedFor: named }), readers, proof as SecretProof);
  const no = async (work: Promise<unknown>, code: string, words?: string) => {
    await assert.rejects(work, (error: unknown) => error instanceof MessageRefused && error.code === code && (!words || error.message === words));
    assert.equal(rows(), 0);
  };
  for (const proof of [undefined, null, {}, { secretProven: false }, { secretProven: "yes" }, { secretProven: 1 }, { proven: { method: "passkey", at: 1 } }]) await no(send("sable", ["sable"], ["sable"], proof), "forbidden", secretAtTheMachine);
  await no(send("far", ["far"], ["far"], yes), "forbidden");
  await no(send("sable", ["iris"], ["sable"], yes), "stale");
  await no(send({ kind: "role", role: "reviewer" }, ["sable"], ["next primary reviewer"], yes), "unavailable");
  assert.equal((await send("sable", ["sable"], ["sable"], yes)).length, 1);
  assert.equal(rows(), 1);
  // Under the same id only the same message. That one is answered from the store.
  await assert.rejects(send("sable", ["sable"], ["sable"], yes, "relay:one", `The token is ${otherSecret}.`), MessageRefused);
  await assert.rejects(send("sable", ["sable", "iris"], ["sable"], yes), MessageRefused);
  await send("sable", ["sable"], ["sable"]);
  assert.equal(rows(), 1);
});

test("the value goes by the proof of this very call, not by an earlier attempt and not by a covering proof", async t => {
  const heard: unknown[] = [];
  let answers = false;
  const f = workspace(t, { timeoutMs: 1_000, messages: { freeze() {}, async send(_message, to, proof) {
    heard.push(proof);
    if (!answers) throw Error("provider down");
    return to.map(agent => ({ agent, state: "queued" as const, reason: null }));
  } } });
  const note = { method: "passkey", at: 5 } as const, here = { transport: "local", session: "s" } as const, afar = { transport: "relay", session: "s" } as const;
  const submit = async (origin: object | undefined, operationId: string, more: object = { secretConfirmedFor: [f.builder] }) => {
    await f.actions.submit({ operationId, expectedVersion: 1, ...message(toAgent(f.builder), secretText, more) }, origin as ActionOrigin);
    return heard.splice(0);
  };
  const yes = [{ secretProven: true }], none = [undefined];
  assert.deepEqual(await submit({ ...afar, proven: note }, "relay:a"), yes);
  // The outcome was unknown. The next attempts are named after the first one in the receipt, and that is all.
  assert.deepEqual(await submit(afar, "relay:a"), none);
  assert.deepEqual(await submit(afar, "relay:b"), none);
  assert.deepEqual(await submit({ ...afar, proven: note }, "relay:b"), yes);
  for (const origin of [{ ...afar, covered: note }, { ...afar, proven: note, covered: note }, { ...afar, proven: null }]) assert.deepEqual(await submit(origin, "relay:c"), none, JSON.stringify(origin));
  assert.deepEqual(await submit({ ...afar, proven: note }, "relay:d", {}), none);
  assert.deepEqual([await submit({ ...here, proven: note }, "e"), await submit(here, "f"), await submit(undefined, "g")], [none, none, none]);
  answers = true;
  assert.deepEqual(await submit({ ...afar, proven: note }, "relay:b"), yes);
  // The first attempt had no proof and so cannot have sent it. The receipt names one that had it.
  assert.deepEqual(f.actions.audit(null, 1)[0]!.origin, { ...afar, proven: note });
  // Of two that had one, either can have sent it, and the first is named.
  for (const [id, first] of [["relay:h", { ...afar, proven: note }], ["relay:i", { ...afar, covered: note }], ["j", here]] as const) {
    answers = false;
    await submit(first, id);
    answers = true;
    await submit(id === "j" ? here : { ...afar, proven: { ...note, at: 9 } }, id);
    assert.deepEqual(f.actions.audit(null, 1)[0]!.origin, id === "relay:i" ? { ...afar, proven: { ...note, at: 9 } } : id === "j" ? here : first, id);
  }
  // Without a confirmation it is the first one, as before.
  answers = false;
  await submit(afar, "relay:k", {});
  answers = true;
  await submit({ ...afar, proven: note }, "relay:k", {});
  assert.deepEqual(f.actions.audit(null, 1)[0]!.origin, afar);
});

// The places.
const shows = (db: DatabaseSync, sql: string, ...values: SQLInputValue[]) => db.prepare(sql).get(...values);
test("the places start at ten, and whatever is missing or damaged later means one", t => {
  const db = memory(t), places = openPlaces(db);
  assert.deepEqual(places.now(), { places: 10 });
  assert.throws(() => places.set(5), /outside a transaction/);
  for (const count of [1, 50, 7]) { inside(db, () => places.set(count)); assert.deepEqual([places.now(), openPlaces(db).now()], [{ places: count }, { places: count }]); }
  for (const count of [0, 51, 1.5, -1, NaN]) assert.throws(() => inside(db, () => places.set(count)));
  assert.deepEqual(places.now(), { places: 7 });
  const few = { places: 1, damaged: true };
  for (const damage of ["UPDATE dash_text_afar SET places = 51", "UPDATE dash_text_afar SET places = 0", "UPDATE dash_text_afar SET places = 'many'", "UPDATE dash_text_afar SET places = 2.5",
    "UPDATE dash_text_afar SET places = 9223372036854775807", "DELETE FROM dash_text_afar", "DROP TABLE dash_text_afar; CREATE TABLE dash_text_afar (other TEXT)"]) {
    db.exec(damage);
    // Also after a start.
    assert.deepEqual([places.now(), openPlaces(db).now()], [few, few], damage);
    inside(db, () => places.set(9));
    assert.deepEqual([places.now(), openPlaces(db).now()], [{ places: 9 }, { places: 9 }], damage);
  }
  db.exec("DROP TABLE dash_text_afar");
  assert.deepEqual(places.now(), few);
  // A store that an earlier version made has every other table and not this one.
  assert.deepEqual(openPlaces(db).now(), { places: 10 });
  db.close();
  assert.deepEqual(places.now(), few);
});

test("as many messages from afar wait for one chat as there are places, and nobody else has fewer or more", async t => {
  const f = setup(t, { frozen: true });
  const state = async (operationId: string, to = "sable") => (await f.provider.send(intent(to, "Hello", { operationId }), [to]))[0]!.state;
  const set = (places: number) => inside(f.db, () => f.provider.setRemotePlaces(places));
  let n = 0;
  for (const [places, to] of [[1, "one"], [10, "ten"], [50, "fifty"]] as const) {
    set(places);
    assert.deepEqual(f.provider.remotePlaces(), { places, most: 50 });
    for (let i = 1; i <= places; i++) assert.equal(await state(`relay:${++n}`, to), "queued", `${places} ${i}`);
    assert.equal(await state(`relay:${++n}`, to), "failed");
    // The places of the machine are others, and so are those of another computer of the operator.
    assert.equal(await state(`here-${++n}`, to), "queued");
    for (let i = 1; i <= 11; i++) {
      const own = () => f.provider.writeOwn({ machine: "studio", id: `a${++n}`, reader: to, text: "Hello", replyTo: null, ackRequested: false, ageMs: 0 }, () => false);
      if (i <= 10) assert.doesNotThrow(own); else assert.throws(own, MessageRefused);
    }
  }
  // Fewer than wait: nothing is taken back, and none is added.
  set(1);
  assert.equal(Number(shows(f.db, "SELECT COUNT(*) AS n FROM dash_deliveries d JOIN dash_messages m ON m.seq = d.message WHERE d.agent = 'ten' AND d.state = 'queued' AND m.operation GLOB 'send:relay:*'")!.n), 10);
  assert.equal(await state(`relay:${++n}`, "ten"), "failed");
  // It is stored, and damage does not open more.
  assert.deepEqual(f.restart(true).provider.remotePlaces(), { places: 1, most: 50 });
});

test("one proof can still let go what waits for 21 chats with 50 places each", slow, async t => {
  const f = await assembled(t), builderId = (await joins(f, "Sable", "builder")).id, far = await doors(t, f), db = storeOf(t, f);
  confirmed(await f.submit({ kind: "remote_places", limit: 50, policyVersion: f.view().policyVersion }));
  ran(await free(far, message(toAgent(builderId), "The first")));
  // What the others would have, put in by hand: 20 more chats and the rest of this one.
  const { seq } = shows(db, "SELECT MAX(seq) AS seq FROM dash_messages")!;
  const copy = (table: string, set: Record<string, string>) => {
    const names = db.prepare(`PRAGMA table_info(${table})`).all().map(row => String(row.name));
    return `INSERT INTO ${table} (${names.join()}) SELECT ${names.map(name => set[name] ?? name).join()} FROM ${table}`;
  };
  const rows = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1049)";
  const from = (sql: string, where: string) => `${rows} ${sql}, n WHERE ${where}`;
  // Whether that worked is asked below, with the count of the service itself.
  db.exec(from(copy("dash_messages", { seq: `${seq} + i`, operation: "'send:relay:x' || i" }), `seq = ${seq}`));
  db.exec(from(copy("dash_deliveries", { message: `${seq} + i`, agent: "CASE WHEN i < 50 THEN agent ELSE 'chat' || (i / 50) END", state: "'queued'" }), `message = ${seq}`));
  f.app.state.invalidate();
  const resume = (waiting: number) => prove(far, { kind: "chain_resume", waiting });
  const { waiting } = shows(db, "SELECT COUNT(*) AS waiting FROM dash_deliveries d JOIN dash_messages m ON m.seq = d.message WHERE d.state = 'queued' AND m.operation GLOB 'send:relay:*'")!;
  assert.ok(Number(waiting) >= 1_049, String(waiting));
  assert.match(refused((await resume(1_000)).body as Outcome, "stale").message, new RegExp(`^${waiting} messages`));
  ran(await resume(Number(waiting)));
  assert.equal(far.begin(far.text({ kind: "chain_resume", waiting: 10_001 })).ok, false);
});

test("from ten places down to one while more wait, and the true number still lets them all go", slow, async t => {
  const f = await assembled(t), builderId = (await joins(f, "Sable", "builder")).id, far = await doors(t, f);
  confirmed(await f.submit({ kind: "freeze", enabled: true }));
  for (let i = 1; i <= 4; i++) ran(await free(far, message(toAgent(builderId), `Number ${i}`)));
  ran(await free(far, { kind: "remote_places", limit: 1 }));
  ran(await free(far, message(toAgent(builderId), "One too many")));
  assert.deepEqual(f.view().messages.slice(-2).map(item => item.deliveries[0]!.state), ["queued", "failed"]);
  refused((await prove(far, { kind: "chain_resume", waiting: 3 })).body as Outcome, "stale");
  ran(await prove(far, { kind: "chain_resume", waiting: 4 }));
});

// Both numbers, as actions.
test("both numbers go down from anywhere and up only at the machine, also when what is stored cannot be read", async t => {
  const path: { minutes?: ReturnType<typeof createMinutes>; places?: ReturnType<typeof openPlaces> } = {};
  const f = workspace(t, {
    messages: { freeze() {}, send: async () => [], remotePlaces: () => ({ ...path.places!.now(), most: 50 }), setRemotePlaces: count => path.places!.set(count) },
    remoteMinutes: { now: () => path.minutes!.now(), view: () => path.minutes!.view(), set: count => path.minutes!.set(count) }
  });
  path.minutes = createMinutes({ db: f.db });
  path.places = openPlaces(f.db);
  const origin = { transport: "relay", session: "s", proven: { method: "passkey", at: 1 } } as const;
  let n = 0;
  for (const [kind, field, now, first, most, least, table] of [
    ["remote_places", "limit", () => path.places!.now().places, 10, 50, 1, "dash_text_afar SET places"],
    ["remote_minutes", "minutes", () => path.minutes!.now().minutes, 5, 120, 0, "dash_remote_minutes SET minutes"]
  ] as const) {
    const body = (value: unknown, policyVersion = f.policy()) => ({ kind, [field]: value, policyVersion });
    const afar = (value: unknown, policyVersion?: number) => f.actions.submit({ operationId: `relay:n${++n}`, expectedVersion: 1, ...body(value, policyVersion) }, origin);
    const policy = f.policy();
    assert.equal(now(), first);
    // The action itself says no, whatever the rule at the door says, and also with a proof.
    assert.match(refused(await afar(first + 1), "forbidden").message, /only be turned down/);
    // Less counts also from a page that is out of date, and more does not.
    confirmed(await afar(first - 1, policy - 1));
    confirmed(await afar(first - 1));
    refused(await afar(first), "forbidden");
    refused(await f.submit(body(first, policy - 1)), "stale");
    assert.equal(now(), first - 1);
    const outcome = confirmed(await f.submit(body(most)));
    assert.equal(now(), most);
    assert.ok(f.actions.history({ limit: 5 }).entries.some(item => item.action === kind && item.summary === outcome.summary));
    assert.match(refused(await f.submit(body(most + 1)), "invalid").message, new RegExp(`at most ${most}`));
    for (const value of [-1, 1.5, "3", null, undefined, ...least ? [0] : []]) refused(await f.submit(body(value)), "invalid");
    confirmed(await afar(least));
    // What is stored says 1,000. What counts is the strictest number, and the one from afar is more than that.
    f.db.exec(`UPDATE ${table} = 1000`);
    assert.equal(now(), least);
    refused(await afar(least + 1), "forbidden");
    refused(await f.submit(body(least + 1, policy - 1)), "stale");
    // The same number again repairs it.
    confirmed(await afar(least));
    assert.equal(f.db.prepare(`SELECT ${table.split(" ")[2]} AS n FROM ${table.split(" ")[0]}`).get()!.n, least);
    assert.equal(f.policy(), policy);
    // A store that refuses the row changes nothing.
    f.db.exec(`CREATE TRIGGER refuse_${kind} BEFORE UPDATE ON ${table.split(" ")[0]} BEGIN SELECT RAISE(ABORT, 'SECRET'); END`);
    const before = f.stored();
    assert.equal(refused(await f.submit(body(most)), "failed").message, "The number could not be stored. Nothing changed.");
    assert.deepEqual([f.stored(), now()], [before, least]);
    // Nor does one that keeps another number than it was given.
    const [name, , column] = table.split(" ");
    f.db.exec(`DROP TRIGGER refuse_${kind}; CREATE TRIGGER other_${kind} AFTER UPDATE ON ${name} BEGIN UPDATE ${name} SET ${column} = 3; END`);
    assert.equal(refused(await f.submit(body(most)), "failed").message, "The number could not be stored. Nothing changed.");
    assert.deepEqual([f.stored(), now()], [before, least]);
    // A column of the wrong type is made anew, and then what the receipt says is so.
    f.db.exec(`DROP TABLE ${name}; CREATE TABLE ${name} (slot INTEGER PRIMARY KEY, ${column} TEXT, change TEXT); INSERT INTO ${name} VALUES (1, '7', '1')`);
    assert.equal(now(), least);
    confirmed(await f.submit(body(first)));
    assert.equal(now(), first);
  }
});

test("a repair makes any table right that has the wrong shape, or says that it did not", t => {
  const number = (value: number) => ({ value });
  for (const [name, columns, open] of [
    ["dash_text_afar", "places", (db: DatabaseSync) => { const it = openPlaces(db); return { set: it.set, now: () => { const { places, damaged } = it.now(); return { ...number(places), ...damaged && { damaged } }; } }; }],
    ["dash_remote_minutes", "minutes", (db: DatabaseSync) => { const it = createMinutes({ db }); return { set: it.set, now: () => { const { minutes, change } = it.now(); return { ...number(minutes), ...change === null && { damaged: true } }; } }; }]
  ] as const) {
    const more = columns === "minutes" ? ", change INTEGER" : "", rest = more && ", 4";
    for (const [what, shape, rows, damaged] of [
      ["text", `slot INTEGER PRIMARY KEY, ${columns} TEXT${more}`, `(1, '7'${rest})`, true],
      ["blob", `slot INTEGER PRIMARY KEY, ${columns} BLOB${more}`, `(1, x'07'${rest})`, true],
      ["a key of two columns", `slot INTEGER, ${columns} INTEGER${more}, other INTEGER DEFAULT 1, PRIMARY KEY (slot, other)`, `(1, 7${rest}, 1), (1, 8${rest}, 2)`, false],
      ["one more column that needs a value", `slot INTEGER PRIMARY KEY, ${columns} INTEGER${more}, other TEXT NOT NULL`, `(1, 7${rest}, 'x')`, false],
      ["no key and two rows", `slot INTEGER, ${columns} INTEGER${more}`, `(1, 7${rest}), (1, 1${rest})`, false],
      ["a second slot", `slot INTEGER PRIMARY KEY, ${columns} INTEGER${more}`, `(1, 7${rest}), (2, 1${rest})`, false]
    ] as const) for (const started of [false, true]) {
      const db = memory(t);
      let it = open(db);
      db.exec(`DROP TABLE ${name}; CREATE TABLE ${name} (${shape}); INSERT INTO ${name} VALUES ${rows}`);
      // Also when nobody has asked before the repair.
      if (started) it = open(db); else assert.equal(it.now().damaged === true, damaged, what);
      assert.doesNotThrow(() => inside(db, () => it.set(9)), `${name} ${what}`);
      assert.deepEqual([it.now(), open(db).now()], [number(9), number(9)], `${name} ${what}`);
      assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${name}`).get()!.n, 1, what);
      // Right now, so the next choice makes nothing anew.
      const { rootpage } = db.prepare("SELECT rootpage, sql FROM sqlite_master WHERE name = ?").get(name)!;
      db.exec(`CREATE TRIGGER stays AFTER UPDATE ON ${name} BEGIN SELECT 1; END`);
      inside(db, () => it.set(3));
      assert.deepEqual([it.now(), db.prepare("SELECT rootpage FROM sqlite_master WHERE name = ?").get(name)!.rootpage], [number(3), rootpage]);
      assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'stays'").get());
    }
    // Something that is no table cannot be repaired, and that is said.
    const db = memory(t), it = open(db);
    db.exec(`DROP TABLE ${name}; CREATE VIEW ${name} AS SELECT 1 AS slot, 7 AS ${columns}${more && ", 4 AS change"}`);
    assert.throws(() => inside(db, () => it.set(9)));
  }
});

test("the highest change that can be stored leaves room for the next choice, which gets a number that nobody was told", t => {
  const db = memory(t), minutes = createMinutes({ db }), told = new Set([minutes.now().change]);
  const choose = (count: number, what: string) => {
    assert.doesNotThrow(() => inside(db, () => minutes.set(count)), what);
    const now = minutes.now();
    assert.equal(now.minutes, count, what);
    assert.ok(now.change !== null && !told.has(now.change), `${what} ${now.change}`);
    told.add(now.change);
  };
  for (const count of [0, 5]) choose(count, "before");
  for (const change of ["1000000000000000", "999999999999999", "1000000000000001", "9223372036854775807"]) {
    db.exec(`UPDATE dash_remote_minutes SET change = ${change}`);
    told.add(minutes.now().change);
    for (const count of [0, 5, 5]) choose(count, change);
    assert.equal(createMinutes({ db }).now().minutes, 5);
  }
  // Damage that nobody has asked for before the repair.
  db.exec("UPDATE dash_remote_minutes SET change = 'x'");
  const next = createMinutes({ db });
  inside(db, () => next.set(5));
  assert.deepEqual([next.now().minutes, next.now().change === null], [5, false]);
});

test("each change of the minutes has a number of its own, so a time that a lower number ended does not come back", t => {
  const db = memory(t), minutes = createMinutes({ db }), set = (count: number) => inside(db, () => minutes.set(count));
  assert.deepEqual([minutes.now(), minutes.view()], [{ minutes: 5, change: 1 }, { minutes: 5, most: 120 }]);
  assert.throws(() => minutes.set(5), /outside a transaction/);
  for (const count of [121, -1, 2.5]) assert.throws(() => inside(db, () => minutes.set(count)));
  // As part 4 will ask it: begun under one change, and used under the one of now.
  const begin = () => { const { change } = minutes.now(); return () => { const now = minutes.now(); return now.change !== null && now.change === change && now.minutes > 0; }; };
  for (const back of [5, 7]) {
    const holds = begin();
    assert.equal(holds(), true);
    set(0);
    assert.equal(holds(), false);
    set(back);
    assert.equal(holds(), false, String(back));
    assert.equal(begin()(), true);
  }
  // Also for the same number.
  const same = begin();
  set(7);
  assert.equal(same(), false);
  assert.equal(createMinutes({ db }).now().change, minutes.now().change);
  const none = { minutes: 0, change: null, damaged: true };
  for (const damage of ["UPDATE dash_remote_minutes SET minutes = 121", "UPDATE dash_remote_minutes SET minutes = -1", "UPDATE dash_remote_minutes SET minutes = 'five'", "UPDATE dash_remote_minutes SET minutes = 1.5",
    "UPDATE dash_remote_minutes SET change = 0", "UPDATE dash_remote_minutes SET change = 'x'", "UPDATE dash_remote_minutes SET change = 9223372036854775807", "DELETE FROM dash_remote_minutes",
    "DROP TABLE dash_remote_minutes; CREATE TABLE dash_remote_minutes (slot INTEGER PRIMARY KEY, minutes INTEGER)", "DROP TABLE dash_remote_minutes"]) {
    set(5);
    const holds = begin(), { change } = minutes.now();
    db.exec(damage);
    assert.deepEqual([minutes.now(), minutes.view(), holds()], [none, { minutes: 0, most: 120, damaged: true }, false], damage);
    if (!damage.endsWith("DROP TABLE dash_remote_minutes")) assert.deepEqual(createMinutes({ db }).now(), none, damage);
    set(5);
    assert.deepEqual([minutes.now().minutes, minutes.now().change! > change!, holds()], [5, true, false], damage);
  }
});
