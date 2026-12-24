// Chats that joined through a connector (AR12): waking them, the limit of a
// chain of texts, and what the Simulate menu lets happen to them.
import type { Agent, EndedChain, IntentBody, WakeCount, WorkspaceView } from "../contracts";
import { refreshWaiting, send, settle } from "./messages";
import { recordAuthority } from "./people";
import { derive, findAgent, isActive } from "./rules";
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
  need(whole(limit, chains.mostLimit), "invalid", `Choose at most ${chains.mostLimit} texts for a chain.`);
  // Whoever the lower limit had stopped may go on now.
  if (limit > chains.limit) chains.ended = chains.ended.filter(item => item.limit === "perAgent");
  chains.limit = limit;
  return recordAuthority(state, "chain", `Agents may write ${limit} ${limit === 1 ? "text" : "texts"} in a row without you.`, null);
}

export function chainResume(state: State) {
  letGoOn(state);
  return recordAuthority(state, "chain_resume", "Agents may go on writing to each other. All chains start again.", null);
}

function changed(state: State, action: string, summary: string) {
  recordAuthority(state, action, summary, null);
  refreshWaiting(state);
  return summary;
}

// Only three things do this: a text of the operator to an agent, a resume, and
// the action chain_resume. A text that still waits counts as a new start.
export function letGoOn(state: State) {
  for (const count of ["depths", "handed", "written", "answered"] as const) state[count] = {};
  if (state.view.chains) state.view.chains.ended = [];
}

const mayWrite = ({ routes }: WorkspaceView, from: Agent, to: Agent) => from.tier !== "A" &&
  routes.some(rule => rule.from === from.role && rule.to === to.role && rule.tier !== "A");

// A waiting text that the rules forbid now fails at once. Only where chats have
// joined: the other scenarios show guests, whose texts take another way.
export function failClosed(state: State) {
  const { view } = state;
  if (!view.chains) return;
  for (const message of view.messages) {
    const sender = findAgent(view, message.sender);
    if (!sender) continue;
    settle(state, message, message.deliveries.map(item => {
      const reader = findAgent(view, item.agent);
      return item.state !== "queued" || !reader || mayWrite(view, sender, reader) ? item
        : { ...item, state: "failed", reason: "Not sent. The access rules no longer let its sender write to this agent." };
    }));
  }
  derive(state);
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

// The service refused a text because of a limit. The first one is kept.
function stop({ view }: State, row: EndedChain) {
  const key = ({ sender, to, limit }: EndedChain) => JSON.stringify([sender, to, limit]);
  if (view.chains!.ended.some(item => key(item) === key(row))) return;
  view.chains!.ended.push(row);
  view.version++;
}

// One agent writes to another. Without a route or past a limit the service
// refuses, and nothing is sent.
export function textBetween(state: State, from: string, to: string) {
  const { view } = state;
  const sender = findAgent(view, from), receiver = findAgent(view, to);
  if (!isActive(view, sender) || !isActive(view, receiver) || from === to || !mayWrite(view, sender, receiver)) return;
  if (view.frozen || sender.session!.paused) return;
  const replyTo = view.messages.findLast(item => item.sender === to &&
    item.deliveries.some(delivery => delivery.agent === from && delivery.state !== "queued"))?.id ?? null;
  // A text that waits for the sender counts too, whether it was read or not.
  const depth = 1 + Math.max(state.handed[from] ?? 0, ...waitsFor(state, from).map(item => state.depths[item.id] ?? 0));
  const { chains } = view, written = state.written[from] ?? 0;
  if (chains && (depth > chains.limit || written >= chains.perAgent!)) {
    return stop(state, { at: view.now, sender: from, to: { kind: "agent", id: to }, replyTo,
      limit: depth > chains.limit ? "chain" : "perAgent" });
  }
  send(state, from, { kind: "message", to: { kind: "agent", id: to }, text: lines[(depth - 1) % lines.length]!,
    taskId: null, replyTo, ackRequested: false });
  state.depths[view.messages.at(-1)!.id] = depth;
  state.written[from] = written + 1;
  derive(state);
}

// It answers the operator again and again, until the service refuses. The
// view keeps only the newest messages, so the texts themselves are left out.
export function writeToOperator(state: State, id: string) {
  const { view } = state;
  if (!view.chains || !isActive(view, findAgent(view, id))) return;
  state.answered[id] = view.chains.perAgent!;
  stop(state, { at: view.now, sender: id, to: { kind: "agent", id: "operator" }, replyTo: null, limit: "perAgent" });
}

// The orchestrator does not look at its copies, and another agent that wants to
// write to an agent is refused.
export function fillCopies(state: State, id: string) {
  const { view } = state;
  const reader = findAgent(view, id);
  if (!view.chains || !isActive(view, reader)) return;
  const pair = view.agents.filter(item => item.id !== id && isActive(view, item)).flatMap(from => view.agents
    .filter(to => to.id !== id && to.id !== from.id && isActive(view, to) && mayWrite(view, from, to)).map(to => ({ from, to })))[0];
  if (!pair) return;
  state.copies[id] = mostCopies;
  view.chains.copiesFull = [{ at: view.now, sender: pair.from.id, to: { kind: "agent", id: pair.to.id }, replyTo: null }];
  if (!state.refusedWakes.includes(id)) state.refusedWakes.push(id);
  derive(state);
  refreshWaiting(state);
  view.version++;
}
// Unread copies of the texts of one agent that the service keeps.
const mostCopies = 10;

const waitsFor = (state: State, id: string) =>
  state.view.messages.filter(message => message.deliveries.some(item => item.agent === id && item.state === "queued"));

// The client of the chat does not allow a wake. The text goes on waiting and
// the wake is not repeated.
export function refuseWake(state: State, id: string) {
  const agent = findAgent(state.view, id);
  if (!agent?.reach || agent.reach.reason !== null) return;
  if (!waitsFor(state, id).length) {
    const other = state.view.agents.find(item => item.id !== id && item.claims && isActive(state.view, item) &&
      mayWrite(state.view, item, agent));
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
  if (!agent || !isActive(state.view, agent) || !(waiting.length || state.copies[id])) return;
  delete state.copies[id];
  // The copies have a place again once the orchestrator has read.
  if (state.view.chains && agent.primary && agent.role === "orchestrator") state.view.chains.copiesFull = [];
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
