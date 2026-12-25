import type { Address, Agent, Delivery, Message, Role, WorkspaceView } from "../../contracts";
import { usedUp, waitLimit, type Tone } from "../../shared/format";
import { elsewhere } from "../../shared/elsewhere";
import { busyBefore, endedOf, held } from "../../shared/held";
import { recipientOf } from "../../shared/recipient";
import { reachOfYours } from "../../shared/own-text";

// One conversation per address. A group is the same in any order.
export const addressKey = (to: Address) =>
  to.kind === "agent" ? `agent:${to.id}` : to.kind === "role" ? `role:${to.role}`
    : `group:${JSON.stringify([...new Set(to.ids)].sort())}`;

export type Conversation = { key: string; to: Address; messages: Message[]; latest: Message };

// Messages oldest first, conversations newest first.
export function conversations(view: WorkspaceView): Conversation[] {
  const found = new Map<string, Message[]>();
  for (const message of view.messages.toSorted((a, b) => a.at - b.at)) {
    const key = addressKey(message.to);
    found.set(key, [...found.get(key) ?? [], message]);
  }
  return [...found].map(([key, messages]) => {
    const latest = messages.at(-1)!;
    return { key, to: latest.to, messages, latest };
  }).sort((a, b) => b.latest.at - a.latest.at);
}

// What the composer holds while an address is still being chosen.
export type Target =
  | { kind: "agent"; id: string }
  | { kind: "role"; role: Role | "" }
  | { kind: "group"; ids: string[] };

// Null while incomplete. One agent is a direct message, never a group.
export function complete(target: Target): Address | null {
  if (target.kind === "agent") return target.id ? target : null;
  if (target.kind === "role") return target.role ? { kind: "role", role: target.role } : null;
  return new Set(target.ids).size > 1 ? target : null;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function addressLabel(to: Address, nameOf: (id: string) => string) {
  return to.kind === "agent" ? nameOf(to.id) : to.kind === "role" ? `${capital(to.role)} role`
    : [...new Set(to.ids)].map(nameOf).join(", ");
}

// Who a message would reach as this view reports it. The service decides
// again when it sends. A role reaches only its primary session, and an agent
// whose access was revoked holds no role. Nobody for a role is no refusal: the
// message waits for the next primary.
export function reach(view: WorkspaceView, to: Address): { agents: Agent[]; missing: string[] } {
  if (to.kind === "role") {
    const primary = view.agents.find(agent => agent.role === to.role && agent.primary && agent.session);
    return { agents: primary ? [primary] : [], missing: [] };
  }
  const ids = to.kind === "agent" ? [to.id] : [...new Set(to.ids)];
  const agents = ids.flatMap(id => view.agents.find(agent => agent.id === id) ?? []);
  return { agents, missing: ids.filter(id => !agents.some(agent => agent.id === id)) };
}

// Why an agent cannot be reached now, in the order of the service. Null means
// that nothing known stops it. never: a message would be refused or fail.
// Otherwise it waits.
const holdLimit = (view: WorkspaceView) => ` If it still waits after ${waitLimit(view)}, it fails and is not sent.`;
export type Barrier = { never: boolean; short: string; text: string };
export function barrier(view: WorkspaceView, agent: Agent): Barrier | null {
  const { session, messaging } = agent;
  // Once another computer has the message, the time that is set there counts.
  const place = elsewhere(view, agent);
  const limit = place === null ? holdLimit(view) : ` If it waits too long, it fails. Once ${place} has it, the time that is set there counts.`;
  if (!messaging.available) {
    return { never: true, short: "cannot receive messages", text: `Cannot receive messages. ${messaging.reason}` };
  }
  if (!session) {
    return { never: true, short: "no working session",
      text: "Cannot receive messages. It no longer has a working session." };
  }
  if (session.expires <= view.now) {
    return { never: true, short: "working session ended", text: `Cannot receive messages. ${endedOf(agent)}` };
  }
  const waits = (short: string, reason: string) => ({ never: false, short: `${short}, a message waits`,
    text: `A message waits. ${reason}${limit}` });
  if (view.frozen) return waits("everything is frozen", held.frozen);
  if (session.paused) {
    return { never: false, short: "paused, a message waits", text: "Paused, so a message waits until you resume it." + limit };
  }
  if (agent.home?.paused) return waits("paused on its own computer", "This agent is paused on its own computer. It reads the message after you resume it there.");
  if (usedUp(agent)) {
    return { never: false, short: "usage used up, a message waits",
      text: "Its usage is used up, so a message waits until its client reports that there is some again." + limit };
  }
  const machine = view.machines.find(item => item.id === agent.machine);
  if (machine && !machine.host && machine.trust !== "paired") return waits("machine not trusted", held.untrusted);
  if (machine?.connected === false) return waits("not connected", held.offline);
  // Where the chat takes a text by itself and at once, nothing has to be said.
  // This is about a text of the operator, which no limit on wakes holds back.
  const reach = reachOfYours(agent);
  if (reach?.way === "on request") {
    return { never: false, short: "on request, a message waits", text: (reach.reason ? `${reach.reason} ` : "") +
      `A message waits until the chat looks at its inbox. You can ask it to.${limit}` };
  }
  if (reach?.way === "at the next turn") {
    return { never: false, short: "a message waits for its next turn",
      text: `A message waits until its next turn starts. You do not have to ask it.${limit}` };
  }
  // Texts leave in order, so what holds an earlier one holds the next one too.
  // Only its result says so: the view has no field for either case.
  const earlier = new Set(view.messages.flatMap(message => message.deliveries)
    .flatMap(item => item.agent === agent.id && item.state === "queued" ? item.reason ?? [] : []));
  return earlier.has(held.frozenThere) ? waits("its machine is frozen", held.frozenThere)
    : [held.sent, held.busy, busyBefore].some(reason => earlier.has(reason)) ? waits("an earlier message is not answered yet", held.busy) : null;
}

// Why a message to a role waits, and for whom. Null while its primary works.
export function roleWait(view: WorkspaceView, role: Role): string | null {
  const [primary] = reach(view, { kind: "role", role }).agents;
  if (primary && primary.session!.expires > view.now) return null;
  // Such a chat never takes that place, so it does not end the wait.
  const other = role !== "reviewer" && view.agents.some(agent => agent.role === role && agent.session && elsewhere(view, agent) !== null);
  return (primary ? `The working session of ${primary.name} has ended. A message waits until you extend it or another ` +
      `chat becomes primary ${role}.` : `No chat is the primary ${role} now. A message waits for the next one.`) +
    (other ? ` A chat on another computer does not count: this computer needs a primary ${role} of its own.` : "") + holdLimit(view);
}

export function recipientLabel(view: WorkspaceView, to: Address, delivery: Delivery, nameOf: (id: string) => string) {
  const who = recipientOf(view, to, delivery);
  return to.kind !== "role" || who === "agent" ? nameOf(delivery.agent)
    : who === "next" ? `Next primary ${to.role}` : `${capital(to.role)} role`;
}

// An operator message is always marked as human, whatever its kind.
export function kindText({ sender, kind }: Pick<Message, "sender" | "kind">) {
  if (sender === "operator") return `Human ${kind}`;
  return kind === "instruction" ? "Agent instruction" : capital(kind);
}

const states: Record<Delivery["state"], [label: string, tone: Tone]> = {
  queued: ["Waiting to be sent", "neutral"], delivered: ["Delivered", "neutral"],
  acknowledged: ["Acknowledged", "active"], accepted: ["Accepted", "ok"], failed: ["Failed", "danger"],
  unsupported: ["Cannot receive", "warn"], unknown: ["Outcome unknown", "unknown"]
};

// Only accepted means the recipient took it on. Every other state says so.
export function deliveryText({ state, reason }: Pick<Delivery, "state" | "reason">, ackRequested: boolean) {
  const [label, tone] = states[state];
  const meaning = state === "queued" ? "Not sent yet."
    : state === "delivered" ? ackRequested ? "Received. No acknowledgment yet." : "Received. This is not acceptance."
    : state === "acknowledged" ? "Confirmed receipt. This is not acceptance."
    : state === "accepted" ? "Took it on." : null;
  return { label, tone, detail: reason ?? meaning };
}

// How often the operator sent exactly this text to this address in the view.
export const countSent = (view: WorkspaceView, text: string, to: Address) => view.messages.filter(message =>
  message.sender === "operator" && message.writtenOn === undefined && message.text === text && addressKey(message.to) === addressKey(to)).length;

export const attention = ["failed", "unknown", "unsupported", "queued"] as const;
export const attentionText: Record<typeof attention[number], [label: string, tone: Tone]> = {
  failed: ["failed", "danger"], unknown: ["unknown", "unknown"],
  unsupported: ["cannot receive", "warn"], queued: ["waiting", "neutral"]
};
export const countDeliveries = (messages: Message[], state: Delivery["state"]) =>
  messages.reduce((sum, message) => sum + message.deliveries.filter(item => item.state === state).length, 0);

// One line of plain text for lists and quotes.
export function excerpt(text: string, limit = 90) {
  const line = text.replace(/\s+/g, " ").trim();
  return plainText(line.length > limit ? line.slice(0, limit - 1).trimEnd() + "…" : line);
}

// The text of a message as it can be read. Characters that show nothing or turn the
// direction around are drawn as escapes, as in the connector, or the operator would read
// something else than the chat does. Lines and tabs stay, and so do whole emoji.
const hidden = /(?!\n|\t|\r\n|(?<=\p{Emoji})\ufe0f|(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}]\ufe0f?)\u200d(?=\p{Extended_Pictographic}))[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029]/gu;
export const plainText = (text: string) => text.replace(hidden,
  found => found.split("").map(unit => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0")).join(""));
