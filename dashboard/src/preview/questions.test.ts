import { expect, test } from "vitest";
import type { Tier, WorkspaceView } from "../contracts";
import { seed } from "../fixtures";
import { askedBefore, asksAfterMove, moveText } from "../shared/asks";
import { changeRoute, changeTier, replace } from "./people";
import { derive } from "./rules";
import { advance, createTask } from "./tasks";
import type { State } from "./types";

// The rows of tests/task-questions.test.ts that the preview can show.
const id = "question";
function board(sender: Tier, builder: Tier) {
  const state = structuredClone(seed("Normal day"));
  const { view } = state;
  // Only the tasks of the test matter here.
  view.tasks = [];
  view.routes = [];
  const agent = (name: string) => view.agents.find(item => item.id === name)!;
  agent("iris").tier = sender;
  agent("flint").tier = builder;
  agent("moss").tier = "C";
  derive(state);
  const task = () => view.tasks.find(item => item.id === id)!;
  const go = (actor: string, op: Parameters<typeof advance>[2], more = {}) => advance(state, actor, op, id, task().version, { text: "Seen.", ...more });
  return {
    state, view, agent, task, go,
    make: (work: "push" | "edit" = "push") => createTask(state, "iris", { title: "Publish it", instruction: "Publish it.", work, repository: null,
      milestone: null, priority: null, requires: [], resources: [] }, id),
    taken(work?: "push" | "edit") { this.make(work); go("iris", "deliver"); go("flint", "accept"); },
    tier: (agentId: string, tier: Tier) => changeTier(state, { kind: "tier", agentId, tier, confirmed: true, policyVersion: view.policyVersion }),
    limit: (tier: Tier | null) => changeRoute(state, { kind: "route", from: "orchestrator", to: "builder", tier, policyVersion: view.policyVersion })
  };
}
type Board = ReturnType<typeof board>;
const rows: Record<string, [Tier, Tier, (f: Board) => void, string?, ("deliver" | "accept")?]> = {
  "the builder is raised": ["C", "B", f => { f.taken(); f.tier("flint", "C"); }],
  "the sender is raised": ["B", "C", f => { f.taken(); f.tier("iris", "C"); }],
  "the limit is removed": ["C", "C", f => { f.limit("B"); f.taken(); f.limit(null); }],
  "handed to a builder at C": ["C", "B", f => { f.taken(); f.go("operator", "handoff", { target: "moss" }); f.go("moss", "acknowledge"); }, "moss"],
  "the builder is replaced": ["C", "B", f => {
    f.taken();
    replace(f.state, { kind: "replace", agentId: "flint", replacementId: "moss", evidence: "Seen.", tasks: [{ taskId: id, taskVersion: f.task().version }], policyVersion: f.view.policyVersion });
    f.go("moss", "acknowledge");
  }, "moss"],
  "raised between the send and the acceptance": ["C", "B", f => { f.make(); f.go("iris", "deliver"); f.tier("flint", "C"); f.go("flint", "accept"); }],
  "rejected, raised, resolved": ["C", "B", f => { f.taken(); f.go("operator", "block"); f.tier("flint", "C"); f.go("operator", "resolve"); }],
  "an assignment made at A": ["A", "C", f => { f.make(); f.tier("iris", "C"); }, "iris", "deliver"],
  "made at C, lowered, raised": ["C", "C", f => { f.make(); f.tier("iris", "A"); f.tier("iris", "C"); }, "iris", "deliver"],
  "sent at C, lowered, raised": ["C", "C", f => { f.make(); f.go("iris", "deliver"); f.tier("iris", "A"); f.tier("iris", "C"); }, "flint", "accept"],
  "accepted at C, lowered, raised": ["C", "C", f => { f.taken(); f.tier("flint", "B"); f.tier("flint", "C"); }],
  "sent after the session of the builder ended": ["C", "C", f => {
    const { session } = f.agent("flint");
    const { expires } = session!;
    session!.expires = f.view.now;
    f.make();
    f.go("iris", "deliver");
    session!.expires = expires;
    f.go("flint", "accept");
  }],
  "accepted at C, lowered, corrected, raised": ["C", "C", f => { f.taken(); f.tier("flint", "B"); f.go("iris", "correct"); f.tier("flint", "C"); f.go("flint", "acknowledge"); }],
  "sent at B, corrected, its assignment kept, sent again at C": ["C", "B", f => {
    f.make();
    f.go("iris", "deliver");
    f.go("iris", "correct");
    f.tier("flint", "C");
    f.tier("iris", "A");
    f.tier("iris", "C");
    f.go("operator", "approve");
    f.go("iris", "deliver");
    f.go("flint", "accept");
  }],
  "accepted at C, a limit set and removed": ["C", "C", f => { f.taken(); f.limit("B"); f.limit(null); }],
  "accepted at C, lowered, handed on": ["C", "C", f => { f.taken(); f.tier("flint", "B"); f.go("operator", "handoff", { target: "moss" }); f.go("moss", "acknowledge"); }, "moss"],
  "approved while lowered, started, raised, nothing happened": ["C", "C", f => {
    f.taken();
    f.tier("flint", "B");
    f.go("operator", "approve");
    f.go("flint", "start");
    f.tier("flint", "C");
    f.go("operator", "interrupt");
    f.go("operator", "reconcile", { outcome: "no_effect" });
  }]
};
test.each(Object.entries(rows))("a waiting task still asks in the preview: %s", (_, [sender, builder, run, actor = "flint", last]) => {
  const op = last ?? "start";
  const f = board(sender, builder);
  run(f);
  const { pending } = f.task();
  expect(pending).toBe(op === "start" ? "work_approval" : "assignment_approval");
  expect(() => f.go(actor, op)).toThrow(/^Approve/);
  const before = op === "start" ? f.task().under!.work : f.task().under!.assign;
  expect(f.view.approvals.map(item => item.tier)).toEqual([before]);
  expect(askedBefore(f.view, f.task())).toBe(`A stricter tier applied to this task before (tier ${before}), so it still asks you.`);
  f.go("operator", "approve");
  f.go(actor, op);
});

test("work that never asked goes on, and a kept question is told in the history", () => {
  const f = board("C", "C");
  f.taken();
  expect(f.task()).toMatchObject({ pending: null, under: { assign: "C", work: "C" } });
  f.tier("flint", "B");
  // The tier of today asks, so there is nothing to explain.
  expect(askedBefore(f.view, f.task())).toBeNull();
  const still = "A task that waits for your approval, or needed it when it was sent, still asks.";
  expect(f.tier("flint", "C")).toBe(`Flint now works at tier C. ${still} Earlier approvals must be given again.`);
  expect(f.state.history.at(-2)).toMatchObject({ action: "keep", summary: "The question about “Publish it” stays open. Its push work still needs your approval before it starts." });
  expect(askedBefore(f.view, f.task())).not.toBeNull();
  expect(f.tier("flint", "B")).not.toContain(still);
  // A stricter tier ends no question, so it writes nothing.
  const { version } = f.task();
  f.tier("flint", "A");
  f.tier("iris", "B");
  expect(f.task().version).toBe(version);
  f.tier("iris", "C");
  f.tier("flint", "B");
  expect(askedBefore(f.view, f.task())).toBeNull();
  f.limit("B");
  expect(f.limit(null)).toContain(still);
  f.go("operator", "cancel");
  expect(f.task().under).toBeNull();
});

test("what a handoff dialog says is what happens, for each mix of tiers", () => {
  const tiers = ["A", "B", "C"] as const;
  for (const sent of tiers) for (const now of tiers) for (const next of tiers) for (const work of ["push", "edit"] as const) {
    const f = board("C", sent);
    f.make(work);
    f.go("iris", "deliver");
    f.go("flint", "accept");
    f.tier("flint", now);
    f.agent("moss").tier = next;
    const view = structuredClone(f.view) as WorkspaceView;
    const said = asksAfterMove(view, view.tasks[0]!, view.agents.find(agent => agent.id === "moss")!);
    f.go("operator", "handoff", { target: "moss" });
    f.go("moss", "acknowledge");
    expect([sent, now, next, work, said]).toEqual([sent, now, next, work, f.task().pending === "work_approval"]);
  }
});

test("a push sent at B asks a builder at C too, also while its own builder is still at B", () => {
  const f = board("C", "B");
  f.taken();
  expect(moveText(f.view, f.task(), f.agent("moss"))).toBe("Moss needs your approval before it starts this push work.");
  const free = board("C", "B");
  free.taken("edit");
  expect(moveText(free.view, free.task(), free.agent("moss"))).toBe("Moss may start this edit work without asking you.");
});

// Sable directs from now on. What was read before is compared with what then happens.
test("what the dialog for replacing an orchestrator says is what happens, for tasks nobody accepted and for accepted ones", () => {
  const tiers = ["A", "B", "C"] as const;
  for (const sender of tiers) for (const taker of tiers) for (const next of tiers) for (const work of ["push", "edit"] as const) for (const phase of ["created", "delivered", "accepted"] as const) {
    const f = board(sender, taker);
    const sable = f.agent("sable");
    sable.role = "orchestrator";
    sable.tier = next;
    sable.session = { expires: f.view.now + 3_600_000, paused: false };
    f.make(work);
    const steps = [["iris", "deliver"], ["flint", "accept"]] as const;
    const pass = (list: readonly (readonly [string, "deliver" | "accept"])[]) => {
      let asked = false;
      for (const [actor, op] of list) {
        if (f.task().pending === "assignment_approval") { asked = true; f.go("operator", "approve"); }
        f.go(actor === "iris" ? f.task().origin! : actor, op);
      }
      return asked;
    };
    const done = ["created", "delivered", "accepted"].indexOf(phase);
    pass(steps.slice(0, done));
    const said = moveText(structuredClone(f.view), structuredClone(f.task()), structuredClone(sable))!;
    f.go("operator", "transferOrigin", { target: "sable" });
    const assigning = pass(steps.slice(done));
    const works = f.task().pending === "work_approval";
    const at = [sender, taker, next, work, phase, said].join(" ");
    expect(said.startsWith("Its assignment needs your approval first."), at).toBe(assigning);
    if (said.includes("is decided when the task is sent.")) expect(phase, at).toBe("created");
    else expect(said.includes("The builder needs your approval before"), at).toBe(works);
  }
});

test("the dialog leaves a task alone whose attempt goes on, and one never sent without a builder is decided at the send", () => {
  const f = board("C", "C");
  f.agent("sable").role = "orchestrator";
  f.make();
  f.agent("flint").primary = false;
  expect(moveText(f.view, f.task(), f.agent("sable"))).toMatch(/^(Its assignment needs your approval first\. )?Whether the builder needs your approval to start this push work is decided when the task is sent\.$/);
  f.agent("flint").primary = true;
  f.go("iris", "deliver");
  f.go("flint", "accept");
  f.go("flint", "start");
  f.go("flint", "report");
  expect(f.task().phase).toBe("verification");
  expect(moveText(f.view, f.task(), f.agent("sable"))).toBeNull();
});
