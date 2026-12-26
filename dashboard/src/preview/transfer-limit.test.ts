import { expect, test } from "vitest";
import type { Intent, IntentBody } from "../contracts";
import { seed } from "../fixtures";
import { noYes } from "../shared/transfer-limit";
import { apply } from "./engine";
import { reachLimit } from "./received";
import { derive } from "./rules";
import type { State } from "./types";

let count = 0;
const run = (state: State, body: IntentBody) => apply(state, { ...body, operationId: `limit-${++count}`, expectedVersion: state.view.version } as Intent);
function done(state: State, body: IntentBody) {
  const result = run(state, body);
  expect(result.outcome).toMatchObject({ status: "confirmed" });
  return result.state;
}
const rules = (state: State) => ({ policyVersion: state.view.policyVersion });
const set = (state: State, limit: number): IntentBody => ({ kind: "transfer_limit", limit, ...rules(state) });
function full(...where: ("here" | "there")[]) {
  const state = seed("Your own computers");
  for (const one of where) reachLimit(state, one);
  derive(state);
  return state;
}
const limit = (state: State) => state.view.transferLimit!;

test("another number leaves the count, and a higher one clears only what this computer stopped", () => {
  const state = full("here", "there");
  expect(limit(state).stopped.map(item => item.where)).toEqual(["here", "here", "there"]);
  const lower = done(state, set(state, 50));
  expect(limit(lower)).toMatchObject({ limit: 50, count: 100, stopped: limit(state).stopped });
  const higher = done(state, set(state, 150));
  expect(limit(higher)).toMatchObject({ limit: 150, count: 100 });
  expect(limit(higher).stopped.map(item => item.where)).toEqual(["there"]);
});

test("only a whole number from 1 to 1,000 is taken, for the rules that were seen", () => {
  const state = full();
  for (const wrong of [0, -1, 1.5, 1_001]) expect(run(state, set(state, wrong)).outcome).toMatchObject({ status: "denied", code: "invalid", message: "Choose at most 1,000 transfers." });
  expect(run(state, { kind: "transfer_limit", limit: 5, policyVersion: 1 }).outcome).toMatchObject({ status: "denied", code: "stale" });
  for (const right of [1, 1_000]) expect(limit(done(state, set(state, right))).limit).toBe(right);
});

test.each<[string, (state: State) => State]>([
  ["the button", state => done(state, { kind: "chain_resume", ...rules(state) })],
  ["a message to an agent", state => done(state, { kind: "message", to: { kind: "agent", id: "iris" }, text: "Go on.", taskId: null, replyTo: null, ackRequested: false })],
  ["a resume of everything", state => {
    const frozen = done(state, { kind: "freeze", enabled: true, policyVersion: state.view.policyVersion });
    expect(limit(frozen).count).toBe(100);
    return done(frozen, { kind: "freeze", enabled: false, policyVersion: frozen.view.policyVersion });
  }]
])("the count starts again with %s", (_, act) => {
  expect(limit(act(full("here", "there")))).toMatchObject({ limit: 100, count: 0, stopped: [] });
});

test("at the limit a yes is refused and the question stays", () => {
  const state = full("here");
  const yes = (now: State): IntentBody => ({ kind: "transfer_allow", questionId: "question-river", questionVersion: 1, add: null, ...rules(now) });
  const result = run(state, yes(state));
  expect(result.outcome).toMatchObject({ status: "denied", code: "capacity", message: noYes });
  expect(result.state.view.transferQuestions).toEqual(state.view.transferQuestions);
  const again = done(state, { kind: "chain_resume", ...rules(state) });
  done(again, yes(again));
  // What another computer stopped says nothing about the count here.
  const there = full("there");
  done(there, yes(there));
});

test("a pair stands in the list once", () => {
  expect(limit(full("here", "here", "there", "there")).stopped).toHaveLength(3);
});

test("without this part the action is refused with its reason", () => {
  const state = seed("Joined chats");
  expect(state.view.transferLimit).toBeUndefined();
  expect(run(state, set(state, 5)).outcome).toMatchObject({ status: "denied", code: "unavailable", message: "Receiving files is not connected to this workspace service." });
});
