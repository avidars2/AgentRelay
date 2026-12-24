import { expect, test } from "vitest";
import type { IntentBody } from "../contracts";
import { seed } from "../fixtures";
import { fillCopies, readWaiting, refuseWake, textBetween, writeToOperator } from "./chats";
import { apply, step } from "./engine";
import type { State } from "./types";

const agent = (state: State, id: string) => state.view.agents.find(item => item.id === id)!;
const last = (state: State) => state.view.messages.at(-1)!;
const rules = (state: State) => ({ policyVersion: state.view.policyVersion });
let operation = 0;
function done(state: State, body: IntentBody) {
  const result = apply(state, { operationId: `c-${++operation}`, expectedVersion: state.view.version, ...body });
  expect(result.outcome).toMatchObject({ status: "confirmed" });
  return result.state;
}
function settled(state: State) {
  for (let next = step(state); next; next = step(state)) state = next.state;
  return state;
}

test("the scenario has one chat that wakes and one on request, and a client that says what it is", () => {
  const state = seed("Joined chats");
  expect(agent(state, "iris")).toMatchObject({ reach: { way: "wakes", reason: null }, textsWaiting: 0 });
  expect(agent(state, "sable")).toMatchObject({ textsWaiting: 1,
    reach: { way: "on request", reason: "Its connector named no way to wake it." } });
  expect(state.view.clients[0]!.claims).toMatchObject({ client: "antigravity", folder: "/work/map-tools", wake: "listen" });
});

test("other scenarios report nothing about chats, like a service that does not know them", () => {
  const { view } = seed("Normal day");
  expect(view.waking ?? view.chains).toBeUndefined();
  expect(view.agents.some(item => "reach" in item || "claims" in item || "wakes" in item)).toBe(false);
  expect(view.capabilities.wake).toMatchObject({ available: false });
});

test("a text wakes one chat and is counted, and waits for the other until it looks", () => {
  let state = seed("Joined chats");
  const read = () => agent(state, "iris").wakes!.days.find(item => item.outcome === "read")!.count;
  const before = read(), hour = agent(state, "iris").wakes!.lastHour;
  textBetween(state, "sable", "iris");
  expect(last(state)).toMatchObject({ sender: "sable", deliveries: [{ agent: "iris", state: "queued" }] });
  state = settled(state);
  expect(last(state).deliveries[0]!.state).toBe("delivered");
  expect(read()).toBe(before + 1);
  expect(agent(state, "iris").wakes!.lastHour).toBe(hour + 1);

  textBetween(state, "iris", "sable");
  state = settled(state);
  expect(last(state).deliveries[0]).toMatchObject({ state: "queued", reason: expect.stringContaining("until the chat looks") });
  expect(agent(state, "sable").textsWaiting).toBe(2);
  readWaiting(state, "sable");
  expect(last(state).deliveries[0]!.state).toBe("delivered");
  expect(agent(state, "sable")).toMatchObject({ textsWaiting: 0, wakes: { lastHour: 0, days: [] } });
});

test("a refused wake leaves the text waiting and is not repeated", () => {
  let state = seed("Joined chats");
  const refused = () => agent(state, "iris").wakes!.days.find(item => item.outcome === "refused")!.count;
  const before = refused();
  refuseWake(state, "iris");
  state = settled(state);
  expect(refused()).toBe(before + 1);
  expect(agent(state, "iris")).toMatchObject({ textsWaiting: 1,
    reach: { way: "on request", reason: "Its client did not allow the last wake." } });
  refuseWake(state, "iris");
  expect(refused()).toBe(before + 1);
  readWaiting(state, "iris");
  expect(agent(state, "iris")).toMatchObject({ textsWaiting: 0, reach: { way: "wakes", reason: null } });
});

test("the switches and the limit of an hour stop a wake with their reason", () => {
  const start = seed("Joined chats");
  const reason = (state: State) => agent(state, "iris").reach!.reason;
  const all = done(start, { kind: "wake_all", enabled: false, policyVersion: 1 });
  expect(reason(all)).toMatch(/whole workspace/);
  expect(reason(done(all, { kind: "wake_all", enabled: true, ...rules(all) }))).toBeNull();
  expect(reason(done(start, { kind: "wake", agentId: "iris", enabled: false, perHour: 5, policyVersion: 1 }))).toMatch(/this agent/);
  const few = done(start, { kind: "wake", agentId: "iris", enabled: true, perHour: 2, ...rules(start) });
  expect(reason(few)).toBe("It reached its limit of 2 wakes an hour.");
  expect(reason(done(few, { kind: "freeze", enabled: true, ...rules(few) }))).toMatch(/frozen/);
  // Approvals given before stay good, because no authority changed.
  expect(few.view.policyVersion).toBe(start.view.policyVersion);
});

function round(state: State, from: string, to: string) {
  textBetween(state, from, to);
  readWaiting(state, to);
}
const ended = (state: State) => state.view.chains!.ended;
// Three texts at a limit of two, so the last one is refused.
function stopped() {
  let state = seed("Joined chats");
  state = done(state, { kind: "chain", limit: 2, ...rules(state) });
  round(state, "sable", "iris");
  round(state, "iris", "sable");
  round(state, "sable", "iris");
  return state;
}

test("a look that the operator asked for is no wake", () => {
  const state = seed("Joined chats");
  const wakes = structuredClone(agent(state, "iris").wakes);
  textBetween(state, "sable", "iris");
  readWaiting(state, "iris");
  expect(last(state).deliveries[0]!.state).toBe("delivered");
  expect(agent(state, "iris").wakes).toEqual(wakes);
});

test("a chain ends at its limit, and nothing of the refused text is stored", () => {
  const state = stopped();
  const sent = state.view.messages.length;
  const row = { at: state.view.now, sender: "sable", to: { kind: "agent", id: "iris" }, replyTo: last(state).id, limit: "chain" };
  expect(ended(state)).toEqual([row]);
  // The first refusal is kept. The service writes nothing in the history for it.
  state.view.now += 1_000;
  textBetween(state, "sable", "iris");
  expect(ended(state)).toEqual([row]);
  expect(state.view.messages).toHaveLength(sent);
  expect(state.history.some(item => item.action === "chain_end")).toBe(false);
});

test("an unread text counts for the chain too", () => {
  let state = seed("Joined chats");
  state = done(state, { kind: "chain", limit: 1, ...rules(state) });
  textBetween(state, "sable", "iris");
  textBetween(state, "iris", "sable");
  expect(ended(state)).toMatchObject([{ sender: "iris", limit: "chain" }]);
});

test("only a text to an agent, a resume and the button start the chains again", () => {
  const to = (body: Partial<Extract<IntentBody, { kind: "message" }>>): IntentBody => ({ kind: "message", to: { kind: "agent", id: "flint" },
    text: "Go on", taskId: null, replyTo: null, ackRequested: false, ...body });
  const keep: ((state: State) => IntentBody)[] = [
    state => ({ kind: "tier", agentId: "flint", tier: "A", confirmed: false, ...rules(state) }),
    state => ({ kind: "wake", agentId: "iris", enabled: true, perHour: 9, ...rules(state) }),
    state => ({ kind: "wake_all", enabled: false, ...rules(state) }),
    state => ({ kind: "chain", limit: 1, ...rules(state) }),
    state => ({ kind: "pause", agentId: "flint", paused: true, ...rules(state) }),
    state => ({ kind: "session", agentId: "sable", confirmed: false, durationMs: 7_200_000, ...rules(state) })
  ];
  for (const body of keep) {
    const before = stopped();
    expect(ended(done(before, body(before))), body(before).kind).toHaveLength(1);
  }
  const paused = stopped();
  const frozen = done(paused, { kind: "freeze", enabled: true, ...rules(paused) });
  expect(ended(frozen)).toHaveLength(1);
  for (const [before, body] of [
    [stopped(), to({})], [stopped(), to({ to: { kind: "role", role: "builder" } })],
    [frozen, { kind: "freeze", enabled: false, ...rules(frozen) }],
    [paused, { kind: "pause", agentId: "flint", paused: false, ...rules(paused) }],
    [stopped(), { kind: "chain_resume", ...rules(paused) }],
    [stopped(), { kind: "chain", limit: 3, ...rules(paused) }]
  ] as [State, IntentBody][]) expect(ended(done(before, body)), body.kind).toEqual([]);
  const free = done(stopped(), { kind: "chain_resume", ...rules(paused) });
  const sent = free.view.messages.length;
  round(free, "sable", "iris");
  expect(free.view.messages).toHaveLength(sent + 1);
});

test("one agent may write only so many texts, to agents and to the operator apart", () => {
  const state = seed("Joined chats");
  state.view.chains!.perAgent = 2;
  for (let count = 0; count < 3; count++) textBetween(state, "sable", "iris");
  writeToOperator(state, "sable");
  expect(ended(state)).toMatchObject([{ to: { id: "iris" }, limit: "perAgent" }, { to: { id: "operator" }, limit: "perAgent" }]);
});

test("full copies end when the orchestrator reads, and not by the button", () => {
  let state = seed("Joined chats");
  fillCopies(state, "iris");
  expect(state.view.chains!.copiesFull).toMatchObject([{ sender: "rowan", to: { kind: "agent" } }]);
  expect(agent(state, "iris").textsWaiting).toBe(10);
  state = done(state, { kind: "chain_resume", ...rules(state) });
  expect(state.view.chains!.copiesFull).toHaveLength(1);
  readWaiting(state, "iris");
  expect(state.view.chains!.copiesFull).toEqual([]);
  expect(agent(state, "iris").textsWaiting).toBe(0);
});

test("closing a route or tier A fails the text that waits, and the writer goes on only with both", () => {
  for (const body of [{ kind: "route", from: "orchestrator", to: "builder", tier: null },
    { kind: "tier", agentId: "iris", tier: "A", confirmed: false }] as const) {
    const before = seed("Joined chats");
    const state = done(before, { ...body, ...rules(before) });
    const waited = state.view.messages.find(item => item.text === "Good. Which files did you change?")!;
    expect(waited.deliveries[0]).toMatchObject({ agent: "sable", state: "failed", reason: expect.stringContaining("access rules") });
    expect(agent(state, "sable").textsWaiting).toBe(0);
    const { version } = state.view;
    textBetween(state, "iris", "sable");
    expect(state.view.version).toBe(version);
  }
});

test("two agents that name one chat are both not woken", () => {
  const state = seed("Joined chats");
  for (const id of ["rowan", "moss"]) expect(agent(state, id)).toMatchObject({ wakeShared: true,
    reach: { way: "on request", reason: "Another agent names the same chat." } });
});

test("without a route no text is sent", () => {
  let state = seed("Joined chats");
  state = done(state, { kind: "route", from: "builder", to: "orchestrator", tier: null, ...rules(state) });
  const { version } = state.view;
  textBetween(state, "sable", "iris");
  expect(state.view.version).toBe(version);
});

test("a new session keeps the claims of its client and starts with the chosen waking", () => {
  const start = seed("Joined chats");
  const grant = { kind: "grant", clientId: start.view.clients[0]!.id, name: "Juniper", role: "builder", tier: "B",
    confirmed: false, durationMs: 7_200_000, ...rules(start) } as const;
  expect(agent(done(start, grant), "juniper")).toMatchObject({ wake: { enabled: true, perHour: 30 } });
  const state = done(start, { ...grant, wake: { enabled: false, perHour: 4 } });
  expect(agent(state, "juniper")).toMatchObject({ claims: { client: "antigravity" }, wake: { enabled: false, perHour: 4 },
    reach: { way: "on request", reason: "You turned waking off for this agent." } });
  const on = done(state, { kind: "wake", agentId: "juniper", enabled: true, perHour: 4, ...rules(state) });
  expect(agent(on, "juniper").reach).toEqual({ way: "wakes while it listens", reason: null });
  const gone = done(on, { kind: "revoke", agentId: "juniper", ...rules(on) });
  expect(gone.view.clients.at(-1)!.claims).toMatchObject({ client: "antigravity" });
});

test("a text that waited longer than two hours fails and is not counted as waiting", () => {
  const state = seed("Joined chats");
  state.view.now += 2 * 60 * 60_000;
  const next = step(state)!.state;
  expect(agent(next, "sable").textsWaiting).toBe(0);
  expect(last(next)).toMatchObject({ sender: "iris" });
});
