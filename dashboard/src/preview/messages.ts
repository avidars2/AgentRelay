import type { Address, Agent, Delivery, Message, WorkspaceView } from "../contracts";
import { deliveryBarrier, findAgent } from "./rules";
import { findTask, nameOf, record } from "./tasks";
import { need, type State } from "./types";

export function recipients(state: State, to: Address): Agent[] {
  const { agents } = state.view;
  if (to.kind === "role") {
    // A role is an address for its primary session. An ended session still
    // holds the role, so its messages wait instead of going to somebody else.
    // A revoked one can never receive them, so somebody has to take over first.
    const primary = agents.find(agent => agent.role === to.role && agent.primary && agent.session);
    need(primary, "unavailable", `No agent is the primary ${to.role} now. Choose one first.`);
    return [primary];
  }
  const ids = to.kind === "agent" ? [to.id] : [...new Set(to.ids)];
  need(ids.length, "invalid", "Choose at least one agent.");
  return ids.map(id => {
    const agent = findAgent(state.view, id);
    need(agent, "unknown_target", "One of the chosen agents is not in this workspace.");
    return agent;
  });
}

// Results of the seeds are given. New messages start honestly: waiting, or refused.
export function send(state: State, sender: string, message: Omit<Message, "id" | "sender" | "at" | "deliveries">,
  given: Record<string, Delivery["state"]> = {}) {
  const { view } = state;
  if (message.taskId !== null) findTask(state, message.taskId);
  need(message.replyTo === null || view.messages.some(item => item.id === message.replyTo),
    "unknown_target", "The message that you answer is not in this view any more.");
  const deliveries = recipients(state, message.to).filter(agent => agent.id !== sender).map((agent): Delivery => {
    const barrier = deliveryBarrier(view, agent);
    const fixed = given[agent.id];
    if (fixed && fixed !== barrier?.state) return { agent: agent.id, state: fixed, reason:
      fixed === "failed" ? `${agent.name} refused the connection.`
      : fixed === "unknown" ? `The connection ended before ${agent.name} answered.` : null };
    return { agent: agent.id, ...barrier ?? { state: "queued", reason: null } };
  });
  need(deliveries.length, "invalid", "Choose somebody other than the sender.");
  const id = `m-${state.sequence + 1}`;
  view.messages.push({ ...structuredClone(message), id, sender, at: view.now, deliveries });
  const names = deliveries.map(item => nameOf(state, item.agent)).join(", ");
  const waiting = deliveries.filter(item => item.state === "queued").length;
  const refused = deliveries.filter(item => ["unsupported", "failed"].includes(item.state)).length;
  record(state, { id, actor: sender, category: "message", action: message.kind, summary: message.text,
    taskId: message.taskId, deliveries: structuredClone(deliveries), important: refused > 0 });
  return refused === deliveries.length ? `Recorded, but it cannot reach ${names}.`
    : `Recorded for ${names}. ${waiting} waiting to be sent${refused ? `, ${refused} cannot be reached` : ""}.`;
}

function settle(state: State, message: Message, deliveries: Delivery[]) {
  message.deliveries = deliveries;
  const entry = state.history.find(item => item.id === message.id);
  if (entry) entry.deliveries = structuredClone(deliveries);
}

// A role message belongs to the primary session of its role. While nobody is
// primary it waits, also when the agent that held it can be reached again. A
// revoked holder does not end the wait, because its successor takes this over.
function barrier(view: WorkspaceView, message: Message, agent: Agent): Pick<Delivery, "state" | "reason"> | null {
  if (message.to.kind === "role" && !(agent.primary && agent.session && agent.role === message.to.role)) {
    return { state: "queued", reason: `No agent is the primary ${message.to.role} now. It is sent after you choose one.` };
  }
  return deliveryBarrier(view, agent);
}

// Says why each waiting message waits, after the seeded facts changed.
export function refreshWaiting(state: State) {
  for (const message of state.view.messages) {
    settle(state, message, message.deliveries.map(item => item.state === "queued"
      ? { ...item, ...barrier(state.view, message, findAgent(state.view, item.agent)!) } : item));
  }
}

// Waiting messages to a role follow it to its new primary session. Returns
// how many moved. Each move is recorded, because the recipient changed.
export function followRole(state: State, next: Agent) {
  if (!next.primary) return 0;
  let moved = 0;
  for (const message of state.view.messages) {
    if (message.to.kind !== "role" || message.to.role !== next.role) continue;
    const from = message.deliveries.find(item => item.state === "queued" && item.agent !== next.id);
    if (!from) continue;
    settle(state, message, message.deliveries.map(item => item !== from ? item
      : { agent: next.id, ...deliveryBarrier(state.view, next) ?? { state: "queued", reason: null } }));
    record(state, { actor: "service", category: "message", action: "transfer", taskId: message.taskId,
      deliveries: structuredClone(message.deliveries), important: true,
      summary: `Moved a waiting message for the ${next.role} role from ${nameOf(state, from.agent)} to ${next.name}.` });
    moved++;
  }
  return moved;
}

// One message moves by one state. Returns false when all are at rest.
export function moveMessage(state: State): boolean {
  const { view } = state;
  for (const message of view.messages) {
    const moved = message.deliveries.map((item): Delivery => {
      const agent = findAgent(view, item.agent)!;
      if (item.state === "queued") {
        const waits = barrier(view, message, agent);
        return waits ? { ...item, ...waits } : { ...item, state: "delivered", reason: null };
      }
      const answers = item.state === "delivered" && message.ackRequested && state.moving.includes(message.id);
      return answers && !deliveryBarrier(view, agent) ? { ...item, state: "acknowledged" } : item;
    });
    if (JSON.stringify(moved) === JSON.stringify(message.deliveries)) continue;
    settle(state, message, moved);
    view.version++;
    return true;
  }
  return false;
}
