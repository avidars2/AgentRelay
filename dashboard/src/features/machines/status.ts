// Four separate facts about a machine: discovered, paired, connected and
// authorized. None of them implies another, so each has its own wording.
import type { Agent, Machine, WorkSession, WorkspaceView } from "../../contracts";
import { ago, isOpen, sessionLeft, type Tone } from "../../shared/format";
import { isConnected } from "../../shared/removal";
import { runs, timerEnd } from "../../shared/session-end";

export type Status = { label: string; tone: Tone; detail: string };

export const presetLabel = (ms: number) =>
  ms < 3_600_000 ? `${ms / 60_000} minutes` : ms < 172_800_000 ? `${ms / 3_600_000} hours` : `${ms / 86_400_000} days`;

// The service answers searches on the network from its start with pairing on until it ends.
// It never finds itself, and the page does not hear whether its answers get through.
const self: Status = { label: "This computer", tone: "neutral",
  detail: "It does not look for itself. Other computers can find it only while pairing is on." };
export const discovery = (machine: Machine): Status => machine.host ? self : machine.discovered
  ? { label: "Discovered", tone: "neutral",
      detail: "Advertises AgentRelay on the local network. Discovery alone grants no access." }
  : { label: "Not discovered", tone: "neutral", detail: "Does not advertise on the local network now." };

const trustText: Record<Machine["trust"], Status> = {
  unpaired: { label: "Not paired", tone: "neutral", detail: "You have not approved this machine. It cannot connect." },
  paired: { label: "Paired", tone: "ok",
    detail: "You approved this machine to connect. Trust never grants or renews a working session." },
  changed: { label: "Identity changed", tone: "warn",
    detail: "It presents a different identity than the one you trusted. It needs fresh approval." },
  revoked: { label: "Trust removed", tone: "neutral",
    detail: "You removed trust. It must be forgotten and paired again to return." }
};
// "changed" has two causes. Another key was shown, or the service could not
// confirm its stored approval. Both can be true at once.
//   again      no other key is known. The same key needs a fresh approval.
//   new        another key was shown. Keep the trusted one or accept that one.
//   returned   as new, but the machine shows its trusted key again and still
//              cannot connect. Its approval was not confirmed.
//   different  another key is shown now, and there is no approval left to keep.
export type IdentityCase = "none" | "again" | "new" | "returned" | "different";
export function identityCase({ trust, fingerprint, presentedFingerprint, identityWarning }: Machine): IdentityCase {
  const other = presentedFingerprint !== null && presentedFingerprint !== fingerprint;
  if (identityWarning) return trust === "changed" && fingerprint !== null && presentedFingerprint === fingerprint ? "returned" : "new";
  return trust !== "changed" ? "none" : other ? "different" : "again";
}
// The service lists its own computer as paired, but nobody ever approved that one.
const own: Status = { label: "No approval needed", tone: "ok", detail: "It runs this workspace, so nobody had to approve it." };
export const trust = (machine: Machine): Status => machine.host ? own : !["again", "returned"].includes(identityCase(machine)) ? trustText[machine.trust]
  : { label: "Needs approval again", tone: "warn",
      detail: "The stored approval could not be confirmed. It cannot connect until you compare and approve it again." };
// What waits for the operator about the identity. Null when nothing does.
export function identity(machine: Machine): Status | null {
  const now = identityCase(machine);
  if (now === "none") return null;
  if (now === "returned") return { label: "Another key was shown", tone: "warn", detail: "It was refused. The trusted key is back, but its approval must be given again." };
  return machine.trust === "changed" ? trust(machine)
    : { label: "Another key was shown", tone: "warn", detail: "It was refused, and the approved connection goes on." };
}

// Only a paired machine is expected to be reachable, so only it can be offline.
// An open warning does not end the approval, so such a machine is expected too.
const expected = (machine: Machine) => machine.trust === "paired" || machine.identityWarning !== null;
export const connection = (machine: Machine): Status => machine.connected === null
  ? { label: "Connection unknown", tone: "unknown", detail: "The service did not report whether it is connected." }
  : machine.connected
    ? { label: "Connected", tone: "ok", detail: "Reachable now. Being connected never renews a working session." }
    : { label: "Not connected", tone: expected(machine) ? "danger" : "neutral",
        detail: expected(machine) ? "Not reachable now. Working session clocks keep running while it is away."
          : "Not reachable now." };

// Why no trust can be given on this computer now, in the words of the service. Null
// when it can, and when the service says nothing about it. Taking trust away and
// forgetting a machine always work.
export function trustStop({ capabilities: { device } }: WorkspaceView) {
  return device && !device.available ? device.reason : null;
}

// Whether this computer has no connection to other machines at all, so none of them
// hears of a change here.
export const closedOff = (view: WorkspaceView, machine: Machine) => trustStop(view) !== null && machine.connected === null;

export type SessionState = "none" | "expired" | "paused" | "active";
export const sessionState = (view: WorkspaceView, session: WorkSession | null): SessionState =>
  !session ? "none" : !runs(session.expires, view.now) ? "expired" : session.paused ? "paused" : "active";

// The shortest preset. Less time than this is worth a look.
const soon = 1_800_000;
export function sessionClock(view: WorkspaceView, session: WorkSession | null): Pick<Status, "label" | "tone"> {
  switch (sessionState(view, session)) {
    case "none": return { label: "No working session", tone: "neutral" };
    case "expired": return { label: `Working session expired ${ago(view, session!.expires)}`, tone: "warn" };
    case "paused": return { label: `Paused, ${session!.expires === null ? "no end" : sessionLeft(view, session!.expires)}`, tone: "warn" };
    // Neutral, so that one without an end stands out from those with a time.
    default: return { label: sessionLeft(view, session!.expires), tone: session!.expires === null ? "neutral"
      : timerEnd(session!.expires) - view.now < soon ? "warn" : "ok" };
  }
}

export const agentsOn = (view: WorkspaceView, machineId: string) =>
  view.agents.filter(agent => agent.machine === machineId);
export const openTasksOf = (view: WorkspaceView, agent: Agent) =>
  view.tasks.filter(task => task.owner === agent.id && isOpen(task));
export const directedTasksOf = (view: WorkspaceView, agent: Agent) =>
  view.tasks.filter(task => task.origin === agent.id && isOpen(task));

const several = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const joined = (parts: string[]) => parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
// Why the service lists this agent: the rule of overview() in src/task-service.ts, as
// far as the view shows it. A chat with none of these leaves the list by itself. An
// agent whose session is over reads as expired while it is connected, and as offline
// while it is not. Null: the view shows no reason.
export function whyListed(view: WorkspaceView, agent: Agent): string | null {
  const running = sessionState(view, agent.session) === "active" || sessionState(view, agent.session) === "paused";
  const owned = openTasksOf(view, agent).length, directed = directedTasksOf(view, agent).length;
  const parts = [
    ...running ? [agent.session!.expires === null ? "it has a working session without an end" : "its working session still runs"] : [],
    ...isConnected(agent) ? ["it is connected now"] : [],
    ...agent.primary ? [`it holds the place of primary ${agent.role}`] : [],
    ...owned ? [`it owns ${several(owned, "open task")}`] : [],
    ...directed ? [`it directs ${several(directed, "open task")}`] : [],
    ...agent.transfersOpen ? [`it takes part in ${several(agent.transfersOpen, "transfer")} of files that ${agent.transfersOpen === 1 ? "is" : "are"} not over`] : []
  ];
  return parts.length ? `It is on the list because ${joined(parts)}.` : null;
}

// Authorized means a working session exists for an agent on this machine.
export function authorization(view: WorkspaceView, machine: Machine): Status {
  const states = agentsOn(view, machine.id).map(agent => sessionState(view, agent.session));
  const parts = (["active", "paused", "expired"] as const)
    .map(state => [states.filter(item => item === state).length, state] as const)
    .filter(([count]) => count > 0);
  const detail = "Each agent needs its own working session. It ends by its time, unless it has no end, whatever the connection.";
  if (!parts.length) return { label: "No working session", tone: "neutral", detail };
  return { label: parts.map(([count, state]) => `${count} ${state}`).join(", "),
    tone: parts.every(([, state]) => state === "active") ? "ok" : "warn", detail };
}
