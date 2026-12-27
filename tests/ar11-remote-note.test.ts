// The note of a decision from a remote browser. An approval needs none and costs the same proof all the
// same, a rejection needs one and is free, and a confirmed result needs both. The door is the one of
// createAccess, before the assembled service. Chats, passkey and credential store are simulated.
import "./no-store.js";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { IntentBody, Outcome } from "../dashboard/src/contracts.js";
import { decisionCases, type DecisionCase } from "../dashboard/src/shared/decision-cases.test-support.js";
import { factsOfView, ruleOf } from "../dashboard/src/shared/remote-role.js";
import { plainSent, stricterSent } from "../dashboard/src/shared/remote-view.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { doors, refusal, secret, slow } from "./ar11-remote-view-kit.js";

type Body = { kind: string; [field: string]: unknown };
const needsProof = refusal("This needs your passkey or password. This attempt did nothing.");
const hidden = refusal("Only at the machine. Part of this request is hidden from a remote browser. Read it there. You can still reject it here. This attempt did nothing.");
const kinds = { assignment: "assignment", work: "work", check: "human_check" } as const;

async function setting(t: TestContext, sent = plainSent) {
  const f = await assembled(t), { builder } = await f.team(), far = await doors(t, f, { sent });
  // The approval of an assignment is asked for only when the limit between the roles is A.
  const limit = async (tier: string) => { confirmed(await f.submit({ kind: "route", from: "orchestrator", to: "builder", tier })); };
  // A task with a request of this kind that waits now.
  async function waiting(gate: DecisionCase["gate"], more: object = {}) {
    await limit(gate === "assignment" ? "A" : "B");
    const id = gate === "assignment" ? await f.create({ work: "edit", ...more }) : await f.delivered({ work: gate === "work" ? "push" : "deploy", ...more });
    if (gate !== "assignment") assert.equal((await f.step(builder, "accept", id)).phase, "accepted");
    if (gate === "check") {
      confirmed(await f.operate("decide", id, { approvalId: `gate-${id}-${f.row(id).version}`, approved: true }));
      assert.equal((await f.step(builder, "start", id)).execute, true);
      await f.step(builder, "report", id, { evidence: f.evidence });
    }
    assert.equal(f.view().approvals.find(item => item.taskId === id)?.kind, kinds[gate]);
    return id;
  }
  const decide = (id: string, approved: boolean, note?: string): Body => ({ kind: "decide", approvalId: `gate-${id}-${f.row(id).version}`, approved, ...note !== undefined && { note }, taskId: id, taskVersion: f.row(id).version });
  const free = (body: Body) => far.act(JSON.parse(far.text(body)) as object, null);
  const prove = async (body: Body) => { const { action, given } = await far.proven(far.text(body)); return far.act(action, given); };
  const rules = (body: Body) => [far.role.facts(), factsOfView(sent.view(f.view()), far.clock())].map(facts => ruleOf(body as unknown as IntentBody, facts));
  const waits = (id: string) => f.view().approvals.some(item => item.taskId === id);
  return { f, far, waiting, decide, free, prove, rules, waits };
}

for (const [name, sent] of [["plain", plainSent], ["stricter", stricterSent]] as const) {
  test(`with the ${name} view every decision costs the same whatever its note, and the service answers as at the machine`, slow, async t => {
    const { f, waiting, decide, free, prove, rules, waits } = await setting(t, sent);
    for (const item of decisionCases) {
      const { gate, approved, note, needs, refusal: words } = item, what = JSON.stringify(item), id = await waiting(gate), body = decide(id, approved, note);
      // The page and the service: the same move, the same need, and an earlier proof counts as with a note.
      const [service, page] = rules(body);
      assert.deepEqual(service, page, what);
      assert.deepEqual(service, rules(decide(id, approved, "Another note"))[0], what);
      assert.deepEqual([service!.move, service!.need], approved ? ["approve", "proof"] : ["deny", "nothing"], what);
      const { version } = f.row(id), same = () => assert.deepEqual([f.row(id).version, waits(id)], [version, true], what);
      if (needs === "proof") {
        assert.deepEqual(await free(body), needsProof, what);
        same();
      }
      const answer = await (needs === "proof" ? prove(body) : free(body));
      assert.equal(answer.status, 200, what);
      const outcome = answer.body as Outcome;
      if (words === null) {
        confirmed(outcome);
        const [entry] = (await f.history(`?taskId=${id}&limit=1`)).entries;
        assert.equal((entry as unknown as { evidence: string | null }).evidence, note?.trim() || null, what);
        assert.equal(waits(id), false, what);
      } else {
        assert.equal(refused(outcome, "invalid").message, words, what);
        same();
        // At the machine it is the same sentence.
        assert.equal(refused(await f.submit(body), "invalid").message, words, what);
        same();
        // The builder starts nothing else while a result of its own waits.
        if (gate === "check") confirmed(await f.submit(decide(id, true, "Opened the page.")));
      }
    }
  });
}

test("a proof for an approval with a note is none for the same one without it, and the other way round", slow, async t => {
  const { f, far, waiting, decide, waits } = await setting(t), id = await waiting("work"), { version } = f.row(id);
  const same = () => assert.deepEqual([f.row(id).version, waits(id)], [version, true]);
  for (const [asked, sent] of [["Looks right.", undefined], [undefined, "Looks right."]] as const) {
    const first = JSON.parse(far.text(decide(id, true, asked))) as Body, { note: _, ...bare } = first, other = { ...bare, ...sent !== undefined && { note: sent } };
    // The touch signs another text than the one that was asked for.
    const begun = far.begin(JSON.stringify(first));
    assert.equal((await far.touch(begun, JSON.stringify(other))).ok, false);
    // The touch is right, and another action goes to the door with it.
    const { given } = await far.proven(JSON.stringify(first));
    assert.equal((await far.act(other, given)).status, 403);
    same();
  }
  confirmed((await (async () => { const { action, given } = await far.proven(far.text(decide(id, true))); return far.act(action, given); })()).body as Outcome);
});

test("without a note a request with a hidden part is still approved only at the machine, and can be rejected", slow, async t => {
  const { f, far, waiting, decide, free } = await setting(t, stricterSent), id = await waiting("work", { instruction: `Use ${secret}` });
  for (const note of [undefined, "", "Looks right."]) {
    const body = decide(id, true, note);
    assert.deepEqual(await free(body), hidden);
    const begun = far.begin(far.text(body));
    assert.deepEqual([begun.ok, begun.send], [false, { type: "refused", ...hidden }]);
  }
  assert.equal(refused((await free(decide(id, false))).body as Outcome, "invalid").message, "Enter a reason for the rejection.");
  confirmed((await free(decide(id, false, "Rejected for now."))).body as Outcome);
  assert.deepEqual([f.row(id).hold, f.row(id).evidence], ["blocked", "Rejected for now."]);
});

test("the other way to confirm a result has no optional note: without one no proof is even asked for", slow, async t => {
  const { f, far, waiting } = await setting(t), id = await waiting("check");
  for (const more of [{}, { evidence: "" }, { evidence: "  " }]) {
    const body = far.text({ kind: "verify", taskId: id, taskVersion: f.row(id).version, ...more });
    assert.equal(far.begin(body).ok, false);
    assert.equal((await far.act(JSON.parse(body) as object, null)).status, 403);
    assert.equal(f.row(id).phase, "verification");
  }
});
