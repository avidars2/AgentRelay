// Chats that joined on another paired computer. The service says which ones they
// are in the field kind. It can be absent for one for a short time, after a crash
// until the other computer is linked again, so absent never means this computer.
// elsewhere.test.ts compares the sentences with those of the service.
import type { Agent, Client, Role, TaskView, WorkspaceView } from "../contracts";

export const ownOperator = "This is a chat on another machine. Its own operator writes to it there. " +
  "Agents here can, where a role communication limit allows it.";

type Known = Pick<Client, "kind" | "machine" | "claims"> |
  Pick<Agent, "kind" | "machine" | "claims" | "messaging" | "takesTasks"> & Partial<Pick<Agent, "state" | "role">>;
const machineOf = (view: WorkspaceView, id: string | null) => view.machines.find(item => item.id === id);

// The name of the other computer. Null for every other agent and client, and
// when nothing shows which kind it is. The kind stays while the chat is away and
// after its access was revoked. Without it two things show a chat of another
// computer: what it says about itself, which a guest never does, and the reason
// above, which the service gives for such a chat alone.
export function elsewhere(view: WorkspaceView, agent: Known): string | null {
  const place = machineOf(view, agent.machine);
  if (agent.kind ? agent.kind !== "remote" : place?.host) return null;
  const said = "messaging" in agent && !agent.messaging.available && agent.messaging.reason === ownOperator;
  return agent.kind || said || (place && agent.claims) ? place?.name ?? "a computer that is not reported" : null;
}

// The rule of the service for a text that looks like it holds a secret: a chat that
// joined here, or a guest on this computer. Anything that is not known is not here.
export const certainlyHere = (view: WorkspaceView, agent: Pick<Agent, "kind" | "machine">) =>
  agent.kind === "client" || (agent.kind !== "remote" && machineOf(view, agent.machine)?.host === true);

// Nothing shows which kind it is, so the service may not know it either. A link to
// its computer is not enough: the list of its chats comes later and can leave this
// one out. The service settles the kind before it counts such a chat as connected,
// so one that is connected without a kind is a guest.
export function unsure(view: WorkspaceView, agent: Known) {
  const place = machineOf(view, agent.machine);
  const away = place?.connected !== true || ("state" in agent && agent.state === "offline");
  return !agent.kind && !place?.host && away && elsewhere(view, agent) === null;
}
export const notKnown = "It is not known now whether this chat joined on another computer. Look again once the chat is connected.";

export const noTasks = "Tasks do not go to a chat on another computer.";
// Such a chat is never primary in these roles. It can be primary reviewer.
export const onlySupporting: Partial<Record<Role, string>> = {
  orchestrator: "A chat on another computer can only be a supporting orchestrator here.",
  builder: "A chat on another computer can only be a supporting builder here. Tasks do not go there."
};
// A computer of the operator himself takes tasks, but not at any time.
export const olderThere = (place: string) => `${place} has an older AgentRelay, which takes no tasks. Update it there first.`;
export const notReady = (place: string) => `${place} is not connected, or has not said yet that both computers are your own. Try again when it has.`;
export const notListed = (place: string) => `${place} does not list this chat as a builder with a working session, so it could do no task. Start its working session there as a builder first.`;
export const ownerChecks = "Only the owner can check research and documentation, and a chat on another computer cannot do that. Give this task to a builder on this computer.";
const unlistedBuilder = (agent: Known) => "takesTasks" in agent && agent.takesTasks === false;
// Why an agent gets no task, this one, or not the primary place of a role. Null if it can.
export function taskBar(view: WorkspaceView, agent: Known, task?: Pick<TaskView, "check">) {
  const place = elsewhere(view, agent);
  if (place === null) return unsure(view, agent) ? notKnown : null;
  const own = machineOf(view, agent.machine)?.own;
  if (!own?.agreed) return noTasks;
  if (!own.counts || own.tasks === undefined) return notReady(place);
  if (!own.tasks) return olderThere(place);
  if (unlistedBuilder(agent) && "role" in agent && agent.role === "builder") return notListed(place);
  return task?.check === "self" ? ownerChecks : null;
}
export function primaryBar(view: WorkspaceView, agent: Known, role: Role) {
  const reason = onlySupporting[role];
  if (!reason) return null;
  const bar = taskBar(view, agent);
  const place = elsewhere(view, agent);
  if (place === null) return bar;
  // It has another role here now, and would be a builder after this.
  if (role === "builder" && !bar && unlistedBuilder(agent)) return notListed(place);
  return role === "orchestrator" || bar === noTasks ? reason : bar;
}
// What a view says about tasks of this computer and a chat of another one.
export const aboutTasks = (view: WorkspaceView, agent: Known) =>
  taskBar(view, agent) ?? "As a builder it can take tasks of this computer while the two are connected.";
// The session of such a chat always starts as supporting in these two roles.
export const startsAs = (view: WorkspaceView, agent: Known, role: Role) => primaryBar(view, agent, role) ??
  (onlySupporting[role] ? `A chat on another computer starts as a supporting ${role}. You can make it primary after that.` : null);
// Files do not cross, and each computer knows only what its own tasks reserve.
export const filesApart = (place: string) => `No files go to ${place} with a task. Each computer reserves files only for its own tasks, ` +
  "so tasks of the two can change the same files at the same time. Check that yourself.";
// Why builders are missing from a list of those who can take a task.
export const leftOut = (view: WorkspaceView, task?: TaskView) =>
  [...new Set(view.agents.flatMap(agent => agent.role === "builder" && agent.session && taskBar(view, agent, task) || []))]
    .map(reason => ` ${reason}`).join("");

// writable: the operator can write to it from here, as to a chat of his own computer.
export const roleTexts = (role: Role, place: string, writable = false) => `Messages that agents write to the role ${role} go to this chat on ${place}. ` +
  (writable ? "Yours go there too." : "Yours do not: you cannot write to it.");
// For a chat that its own computer does not list any more.
export const unlistedText = (place: string) =>
  `${place} does not list this chat any more, because its working session there is over. It does not come back under this name.`;
