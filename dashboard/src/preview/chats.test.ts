import { expect, test } from "vitest";
import type { IntentBody } from "../contracts";
import { seed } from "../fixtures";
import { readWaiting, refuseWake, textBetween } from "./chats";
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
  const before = read();
  textBetween(state, "sable", "iris");
  expect(last(state)).toMatchObject({ sender: "sable", deliveries: [{ agent: "iris", state: "queued" }] });
  state = settled(state);
  expect(last(state).deliveries[0]!.state).toBe("delivered");
  expect(read()).toBe(before + 1);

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

test("a chain ends at its limit, and any action of the operator starts it again", () => {
  let state = seed("Joined chats");
  state = done(state, { kind: "chain", limit: 2, ...rules(state) });
  const round = (from: string, to: string) => {
    textBetween(state, from, to);
    readWaiting(state, to);
  };
  round("sable", "iris");
  round("iris", "sable");
  const sent = state.view.messages.length;
  round("sable", "iris");
  expect(state.view.messages).toHaveLength(sent);
  expect(state.view.chains!.ended).toEqual([{ at: state.view.now, sender: "sable", to: { kind: "agent", id: "iris" },
    replyTo: state.view.messages.at(-1)!.id }]);
  state = done(state, { kind: "wake", agentId: "iris", enabled: true, perHour: 9, ...rules(state) });
  expect(state.view.chains!.ended).toEqual([]);
  round("sable", "iris");
  expect(state.view.messages).toHaveLength(sent + 1);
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
