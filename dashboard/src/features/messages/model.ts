import type { Address, Agent, Delivery, Message, Role, WorkspaceView } from "../../contracts";
import type { Tone } from "../../shared/format";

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

// Why an agent cannot be reached now. Null means that nothing known stops it.
// never: a message would be refused or fail. Otherwise it waits.
export type Barrier = { never: boolean; short: string; text: string };
export function barrier(view: WorkspaceView, { session, messaging }: Agent): Barrier | null {
  if (!messaging.available) {
    return { never: true, short: "cannot receive messages", text: `Cannot receive messages. ${messaging.reason}` };
  }
  if (!session) {
    return { never: true, short: "no working session",
      text: "Cannot receive messages. It no longer has a working session." };
  }
  return session.expires > view.now ? null : { never: false, short: "session ended, a message waits",
    text: "Not reachable now. Its working session has ended, so a message waits until you extend it." };
}

// Why a message to a role waits, and for whom. Null while its primary works.
export function roleWait(view: WorkspaceView, role: Role): string | null {
  const [primary] = reach(view, { kind: "role", role }).agents;
  if (primary && primary.session!.expires > view.now) return null;
  return (primary ? `The working session of ${primary.name} has ended. A message waits until you extend it or another ` +
      `session becomes primary ${role}.` : `No session is the primary ${role} now. A message waits for the next one.`) +
    " If it still waits after two hours, it fails and is not sent.";
}

// Who a result is about. A text that waits for a role goes to its next primary,
// so a former holder is never named as the one who will get it.
export function recipientLabel(view: WorkspaceView, to: Address, { agent, state }: Delivery, nameOf: (id: string) => string) {
  if (to.kind !== "role") return nameOf(agent);
  return state === "queued" && !reach(view, to).agents.some(item => item.id === agent)
    ? `Next primary ${to.role}` : capital(nameOf(agent));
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
  message.sender === "operator" && message.text === text && addressKey(message.to) === addressKey(to)).length;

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
  return line.length > limit ? line.slice(0, limit - 1).trimEnd() + "…" : line;
}
