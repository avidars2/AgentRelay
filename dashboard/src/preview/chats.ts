// Chats that joined through a connector (AR12): waking them, the limit of a
// chain of texts, and what the Simulate menu lets happen to them.
import type { Agent, IntentBody, WakeCount } from "../contracts";
import { refreshWaiting, send } from "./messages";
import { recordAuthority } from "./people";
import { derive, findAgent, isActive } from "./rules";
import { record } from "./tasks";
import { need, type State } from "./types";

type Body<K extends IntentBody["kind"]> = Extract<IntentBody, { kind: K }>;

const none = "No chat of this workspace has joined through a connector.";
const whole = (value: number, most: number) => Number.isInteger(value) && value >= 1 && value <= most;

export function checkLimit(state: State, perHour: number) {
  const { waking } = state.view;
  need(waking, "unavailable", none);
  need(whole(perHour, waking.mostPerHour), "invalid", `Choose between 1 and ${waking.mostPerHour} wakes an hour.`);
}

// These change no authority, so the policy version stays and approvals hold.
export function setWake(state: State, { agentId, enabled, perHour }: Body<"wake">) {
  checkLimit(state, perHour);
  const agent = findAgent(state.view, agentId);
  need(agent, "unknown_target", "That agent is not in this workspace.");
  need(agent.wake, "unavailable", `Waking does not apply to ${agent.name}.`);
  agent.wake = { enabled, perHour };
  // The operator decided again, so a refused wake is tried once more.
  state.refusedWakes = state.refusedWakes.filter(id => id !== agentId);
  return changed(state, "wake", enabled
    ? `${agent.name} may be woken up to ${perHour} ${perHour === 1 ? "time" : "times"} an hour.`
    : `${agent.name} is not woken any more. Its texts wait until the chat looks.`);
}

export function setWakeAll(state: State, { enabled }: Body<"wake_all">) {
  need(state.view.waking, "unavailable", none);
  state.view.waking.enabled = enabled;
  return changed(state, "wake_all", enabled ? "Turned waking on in the whole workspace. An agent that you turned off stays off."
    : "Turned waking off in the whole workspace. Texts wait until each chat looks.");
}

export function setChain(state: State, { limit }: Body<"chain">) {
  const { chains } = state.view;
  need(chains, "unavailable", none);
  need(whole(limit, chains.mostLimit), "invalid", `Choose between 1 and ${chains.mostLimit} texts.`);
  chains.limit = limit;
  return changed(state, "chain", `Agents may write ${limit} ${limit === 1 ? "text" : "texts"} to each other before they need you.`);
}

function changed(state: State, action: string, summary: string) {
  recordAuthority(state, action, summary, null);
  refreshWaiting(state);
  return summary;
}

// Every action of the operator starts all chains again.
export function restartChains(state: State) {
  state.handed = {};
  if (state.view.chains) state.view.chains.ended = [];
}

const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

function countWake({ view }: State, agent: Agent, outcome: WakeCount["outcome"]) {
  const route = agent.claims?.wake;
  if (!agent.wakes || !route || route === "none") return;
  const day = dayOf(view.now);
  agent.wakes.lastHour++;
  const row = agent.wakes.days.find(item => item.day === day && item.route === route && item.outcome === outcome);
  if (row) row.count++;
  else agent.wakes.days.unshift({ day, route, outcome, count: 1 });
}

// A text reached a chat, by a wake or because the chat looked by itself.
export function handedOver(state: State, messageId: string, agent: Agent, woken = true) {
  if (!agent.claims) return;
  if (woken) countWake(state, agent, "read");
  state.handed[agent.id] = Math.max(state.handed[agent.id] ?? 0, state.depths[messageId] ?? 0);
}

const lines = ["I finished my part. Can you check it?", "I looked at it. One file is still missing.",
  "I added the file. Please look again.", "That is right now. What is next?"];

// One agent writes to another. Without a route, or past the limit of the
// chain, the service refuses and nothing is sent.
export function textBetween(state: State, from: string, to: string) {
  const { view } = state;
  const sender = findAgent(view, from), receiver = findAgent(view, to);
  if (!isActive(view, sender) || !isActive(view, receiver) || from === to) return;
  if (!view.routes.some(rule => rule.from === sender.role && rule.to === receiver.role && rule.tier !== "A")) return;
  const replyTo = view.messages.findLast(item => item.sender === to &&
    item.deliveries.some(delivery => delivery.agent === from && delivery.state !== "queued"))?.id ?? null;
  const depth = (state.handed[from] ?? 0) + 1;
  if (view.chains && depth > view.chains.limit) {
    view.chains.ended = [{ at: view.now, sender: from, to: { kind: "agent", id: to }, replyTo },
      ...view.chains.ended.filter(item => item.sender !== from)];
    record(state, { actor: "service", category: "message", action: "chain_end", important: true,
      summary: `Refused a text from ${sender.name} to ${receiver.name}. Agents wrote ${view.chains.limit} ` +
        "to each other without an action of yours." });
    return;
  }
  send(state, from, { kind: "message", to: { kind: "agent", id: to }, text: lines[(depth - 1) % lines.length]!,
    taskId: null, replyTo, ackRequested: false });
  state.depths[view.messages.at(-1)!.id] = depth;
  derive(state);
}

const waitsFor = (state: State, id: string) =>
  state.view.messages.filter(message => message.deliveries.some(item => item.agent === id && item.state === "queued"));

// The client of the chat does not allow a wake. The text goes on waiting and
// the wake is not repeated.
export function refuseWake(state: State, id: string) {
  const agent = findAgent(state.view, id);
  if (!agent?.reach || agent.reach.reason !== null) return;
  if (!waitsFor(state, id).length) {
    const other = state.view.agents.find(item => item.id !== id && item.claims);
    if (other) textBetween(state, other.id, id);
  }
  if (!waitsFor(state, id).length) return;
  countWake(state, agent, "refused");
  state.refusedWakes.push(id);
  derive(state);
  refreshWaiting(state);
  state.view.version++;
}

// The operator asked the chat to look, so it reads everything that waits.
export function readWaiting(state: State, id: string) {
  const agent = findAgent(state.view, id);
  const waiting = waitsFor(state, id);
  if (!agent || !isActive(state.view, agent) || !waiting.length) return;
  for (const message of waiting) {
    message.deliveries = message.deliveries.map(item => item.agent === id && item.state === "queued"
      ? { ...item, state: "delivered", reason: null } : item);
    const entry = state.history.find(item => item.id === message.id);
    if (entry) entry.deliveries = structuredClone(message.deliveries);
    handedOver(state, message.id, agent, false);
  }
  state.refusedWakes = state.refusedWakes.filter(item => item !== id);
  derive(state);
  state.view.version++;
}
