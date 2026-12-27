import type { Address, Agent, Delivery, Message, Role, WorkspaceView } from "../contracts";
import { certainlyHere } from "../shared/elsewhere";
import { held } from "../shared/held";
import { sameReaders, secretEvidence, secretMoved, secretNeedsReader, secretOtherReaders, secretStaysHere, secretWaits } from "../shared/secret";
import { runs } from "../shared/session-end";
import { refuseWakes, wakeChat } from "./chats";
import { canAnswer, deliveryBarrier, findAgent, holderOf, hourMs, isActive, isClosed, isReachable, primaryOf, reportReach, derive } from "./rules";
import { findTask, nameOf, record } from "./tasks";
import { need, type State } from "./types";

// The rules of src/dashboard/messages: how old a waiting text may be when it
// leaves. The start value, which holds where the scenario has no setting.
export const maxHoldMs = 2 * 60 * 60_000;
const holdMs = ({ textWait }: WorkspaceView) => textWait ? textWait.hours * hourMs : maxHoldMs;
const tooOld = "Not sent. It waited longer than a message may wait. Send it again if it still applies.";
// Stands for the recipient while nobody holds a role. It is no agent id, so
// nothing can be delivered to it, and every list of recipients can show it.
const nextPrimary = (role: Role) => `next primary ${role}`;

// Ids, because a role that nobody holds has a recipient that is no agent yet.
function recipients(state: State, to: Address): string[] {
  // A role is an address for its primary session. The last holder keeps the
  // place of the next one in the record, but never receives the text.
  if (to.kind === "role") return [holderOf(state, to.role) ?? nextPrimary(to.role)];
  const ids = to.kind === "agent" ? [to.id] : [...new Set(to.ids)];
  need(ids.length, "invalid", "Choose at least one agent.");
  return ids.map(id => {
    const agent = findAgent(state.view, id);
    need(agent, "unknown_target", "One of the chosen agents is not in this workspace.");
    return agent.id;
  });
}

// Texts of one agent leave in order, one after the other.
const hasWaiting = (view: WorkspaceView, id: string) =>
  view.messages.some(message => message.deliveries.some(item => item.agent === id && item.state === "queued"));

// Results of the seeds are given. New messages start honestly: waiting, or refused.
export function send(state: State, sender: string, message: Omit<Message, "id" | "sender" | "at" | "deliveries">,
  given: Record<string, Delivery["state"]> = {}, named?: readonly string[], afar = false) {
  const { view } = state;
  if (message.taskId !== null) findTask(state, message.taskId);
  need(message.replyTo === null || view.messages.some(item => item.id === message.replyTo),
    "unknown_target", "The message that you answer is not in this view any more.");
  const deliveries = recipients(state, message.to).filter(id => id !== sender).map((id): Delivery => {
    const agent = findAgent(view, id);
    const barrier = barrierTo(view, message.to, agent, afar ? null : sender);
    const fixed = given[id];
    if (agent && fixed && fixed !== barrier?.state) return { agent: agent.id, state: fixed, reason:
      fixed === "failed" ? `${agent.name} refused the connection.`
      : fixed === "unknown" ? `The connection ended before ${agent.name} answered.` : null };
    return { agent: id, ...barrier ?? { state: "queued", reason: hasWaiting(view, id) ? held.busy : null } };
  });
  need(deliveries.length, "invalid", "Choose somebody other than the sender.");
  need(!message.secretConfirmed || !deliveries.some(item => isAwayFromHere(view, item.agent)), "forbidden", secretStaysHere);
  if (message.secretConfirmed && message.to.kind === "role") {
    need(primaryOf(view, message.to.role), "unavailable", secretNeedsReader(message.to.role));
  }
  need(!named || sameReaders(named, deliveries.map(item => item.agent)), "stale", secretOtherReaders);
  const id = `m-${state.sequence + 1}`;
  if (afar) state.afar.push(id);
  view.messages.push({ ...structuredClone(message), id, sender, at: view.now, deliveries });
  // Never the name of a former holder, because the text does not go there.
  const names = deliveries.map(({ agent }) => message.to.kind === "role" && !findAgent(view, agent)?.primary
    ? `the ${nextPrimary(message.to.role)}` : nameOf(state, agent)).join(", ");
  const waiting = deliveries.filter(item => item.state === "queued").length;
  const refused = deliveries.filter(item => ["unsupported", "failed"].includes(item.state)).length;
  record(state, { id, actor: sender, category: "message", action: message.kind, summary: message.text,
    taskId: message.taskId, deliveries: structuredClone(deliveries), important: refused > 0,
    ...message.secretConfirmed && { evidence: secretEvidence } });
  refuseWakes(state, deliveries, afar ? null : sender);
  return refused === deliveries.length ? `Recorded, but it cannot reach ${names}.`
    : `Recorded for ${names}. ${waiting} waiting to be sent${refused ? `, ${refused} cannot be reached` : ""}.`;
}

export function settle(state: State, message: Message, deliveries: Delivery[]) {
  message.deliveries = deliveries;
  const entry = state.history.find(item => item.id === message.id);
  if (entry) entry.deliveries = structuredClone(deliveries);
}

// A role message belongs to the working primary session of its role. Without
// one it waits, whether nobody holds the role, the holder lost its access or its
// session ended. Whoever is primary next gets it, never a former holder.
function barrierTo(view: WorkspaceView, to: Address, agent: Agent | undefined, sender: string | null): Pick<Delivery, "state" | "reason"> | null {
  if (to.kind !== "role") return deliveryBarrier(view, agent!, sender);
  if (!agent?.primary || agent.role !== to.role) {
    return { state: "queued", reason: `No agent is the primary ${to.role} now. It is sent after you choose one.` };
  }
  const { name } = agent;
  return isActive(view, agent) ? deliveryBarrier(view, agent, sender) : { state: "queued", reason:
    `The working session of ${name} has ended. It is sent after you extend it or choose another primary ${to.role}.` };
}

// The same for a text that waits already. An agent that cannot receive text now
// does not end its wait, because a new session or another primary still can.
function barrier({ view, afar, letGo }: Pick<State, "view" | "afar" | "letGo">, { id, to, sender, secretConfirmed }: Message, agent: Agent | undefined): Pick<Delivery, "state" | "reason"> | null {
  // It waits for the agent that was named, and for no other primary.
  if (secretConfirmed && to.kind === "role" && !(agent?.primary && agent.role === to.role && isActive(view, agent))) {
    return { state: "queued", reason: secretWaits(to.role) };
  }
  const stop = barrierTo(view, to, agent, afar.includes(id) && !letGo.includes(id) ? null : sender);
  return stop?.state !== "unsupported" ? stop : { state: "queued", reason: to.kind === "role" && !secretConfirmed
    ? `${stop.reason} This message waits for another primary ${to.role}.` : held.lost };
}

// An agent that is not on this computer for certain. The next one of a role is none yet.
function isAwayFromHere(view: WorkspaceView, id: string) {
  const agent = findAgent(view, id);
  return !!agent && !certainlyHere(view, agent);
}

// Fails every text that waited too long, and every confirmed secret whose reader is on another computer, before anything else can move or send
// it. Frozen time counts too. Returns whether there was one.
export function expireWaiting(state: State) {
  let expired = false;
  for (const message of state.view.messages) {
    const old = state.view.now - message.at > holdMs(state.view);
    const fails = (item: Delivery) => item.state === "queued" &&
      (old || (message.secretConfirmed && isAwayFromHere(state.view, item.agent)));
    if (!message.deliveries.some(fails)) continue;
    settle(state, message, message.deliveries.map(item => fails(item)
      ? { ...item, state: "failed", reason: old ? tooOld : secretStaysHere } : item));
    const entry = state.history.find(item => item.id === message.id);
    if (entry) entry.important = true;
    expired = true;
  }
  if (expired) {
    reportReach(state);
    state.view.version++;
  }
  return expired;
}

// The listing rule of overview() in src/task-service.ts: a chat stays only while something
// holds it. The waiting messages that only it could read or send fail, as in the service.
export function leaveList(state: State) {
  const { view } = state;
  const holders = new Set(view.tasks.filter(task => !isClosed(task)).flatMap(task => [task.owner, task.origin]));
  const gone = view.agents.filter(agent => !holders.has(agent.id) &&
    !(agent.session && (runs(agent.session.expires, view.now) || agent.primary || isReachable(view, agent))));
  if (!gone.length) return;
  const ids = new Set(gone.map(agent => agent.id));
  for (const message of view.messages) {
    const fails = (item: Delivery) => item.state === "queued" && (ids.has(message.sender) || (message.to.kind !== "role" && ids.has(item.agent)));
    if (message.deliveries.some(fails)) settle(state, message, message.deliveries.map(item => !fails(item) ? item
      : { ...item, state: "failed", reason: ids.has(message.sender) ? "Not sent. The access of its sender was revoked." : "Not sent. The working session of its reader is over for good. Send it to the new one if it still applies." }));
  }
  view.past = [...view.past ?? [], ...gone.map(({ id, name }) => ({ id, name }))];
  view.agents = view.agents.filter(agent => !ids.has(agent.id));
  state.unlisted = state.unlisted.filter(id => !ids.has(id));
  for (const id of ids) {
    delete state.away[id];
    delete state.copies[id];
  }
  view.version++;
  derive(state);
}

// Says why each waiting message waits, after the seeded facts changed.
export function refreshWaiting(state: State) {
  for (const message of state.view.messages) {
    settle(state, message, message.deliveries.map(item => item.state === "queued"
      ? { ...item, ...barrier(state, message, findAgent(state.view, item.agent)) } : item));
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
    // It was confirmed for the agent of then alone.
    if (message.secretConfirmed) {
      settle(state, message, message.deliveries.map(item => item !== from ? item : { ...item, state: "failed", reason: secretMoved }));
      const entry = state.history.find(item => item.id === message.id);
      if (entry) entry.important = true;
      continue;
    }
    // Its own text never comes back to it. Nobody else is left to receive it.
    if (message.sender === next.id) {
      settle(state, message, message.deliveries.map(item => item !== from ? item
        : { ...item, state: "failed", reason: "Not sent. The role moved to the chat that wrote this message." }));
      continue;
    }
    settle(state, message, message.deliveries.map(item => item !== from ? item
      : { agent: next.id, ...barrier(state, message, next) ?? { state: "queued", reason: null } }));
    record(state, { actor: "service", category: "message", action: "transfer", taskId: message.taskId,
      deliveries: structuredClone(message.deliveries), important: true,
      summary: `Moved a waiting message for the ${next.role} role${findAgent(state.view, from.agent) ? ` from ${nameOf(state, from.agent)}` : ""} to ${next.name}.` });
    moved++;
  }
  return moved;
}

// One message moves by one state. Returns false when all are at rest.
export function moveMessage(state: State): boolean {
  const { view } = state;
  if (expireWaiting(state)) return true;
  // One wake covers every text that waits for a chat, and the chat reads them all. As in the
  // service the one with the fewest wakes goes first, then the one whose text is older.
  const [woken] = view.messages.flatMap(message => message.deliveries.flatMap(item => {
    const agent = item.state === "queued" ? findAgent(view, item.agent) : undefined;
    return agent?.claims && !barrier(state, message, agent) ? agent : [];
  })).sort((a, b) => (a.wakes?.lastHour ?? 0) - (b.wakes?.lastHour ?? 0));
  if (woken) {
    wakeChat(state, woken);
    return true;
  }
  for (const message of view.messages) {
    const moved = message.deliveries.map((item): Delivery => {
      const agent = findAgent(view, item.agent);
      if (item.state === "queued") {
        const waits = barrier(state, message, agent);
        return waits ? { ...item, ...waits } : { ...item, state: "delivered", reason: null };
      }
      const answers = item.state === "delivered" && message.ackRequested && state.moving.includes(message.id);
      return answers && agent && canAnswer(view, agent) ? { ...item, state: "acknowledged" } : item;
    });
    if (JSON.stringify(moved) === JSON.stringify(message.deliveries)) continue;
    settle(state, message, moved);
    reportReach(state);
    view.version++;
    return true;
  }
  return false;
}
