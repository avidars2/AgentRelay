import { useRef } from "react";
import { roles, type Address, type Agent, type Role, type WorkspaceView } from "../../contracts";
import { AgentChip, Field } from "../../components/ui";
import { useWorkspace } from "../../shared/workspace";
import { reachOfYours } from "../../shared/own-text";
import { barrier, reach, roleWait, type Target } from "./model";

const kinds: [Target["kind"], string][] = [["agent", "One agent"], ["role", "A role"], ["group", "A group"]];
type Kept = { ids: string[]; role: Role | "" };
const ofKind = (kind: Target["kind"], { ids, role }: Kept): Target =>
  kind === "agent" ? { kind, id: ids.length === 1 ? ids[0]! : "" } : kind === "role" ? { kind, role } : { kind, ids };

export function AddressFields({ target, aim }: { target: Target; aim: (next: Target) => void }) {
  const { view, nameOf } = useWorkspace();
  // Every agent stays listed, but never as if a message would reach it.
  const limit = (agent: Agent) => {
    const stop = barrier(view, agent);
    return stop ? ` (${stop.short})` : "";
  };
  // What was chosen under another kind comes back. Arrow keys pass through
  // every kind on the way, so the choice must survive that too.
  const kept = useRef<Kept>({ ids: [], role: "" });
  function change(kind: Target["kind"]) {
    if (target.kind === "role") kept.current.role = target.role;
    else kept.current.ids = target.kind === "agent" ? [target.id].filter(Boolean) : target.ids;
    aim(ofKind(kind, kept.current));
  }
  return <>
    <fieldset className="msg-choice">
      <legend>Send to</legend>
      {kinds.map(([kind, label]) => <label key={kind} className="check">
        <input type="radio" name="message-address" checked={target.kind === kind}
          onChange={() => change(kind)} />{label}</label>)}
    </fieldset>
    {target.kind === "agent" && <Field label="Agent">
      <select value={target.id} onChange={event => aim({ kind: "agent", id: event.target.value })}>
        <option value="">Choose an agent</option>
        {view.agents.map(agent => <option key={agent.id} value={agent.id}>
          {agent.name}, {agent.role}{limit(agent)}</option>)}
        {target.id && !view.agents.some(agent => agent.id === target.id) &&
          <option value={target.id}>{nameOf(target.id)} (not in this workspace)</option>}
      </select></Field>}
    {target.kind === "role" && <Field label="Role" hint="A role reaches only its primary chat. Without one the message waits for the next.">
      <select value={target.role}
        onChange={event => aim({ kind: "role", role: roles.find(role => role === event.target.value) ?? "" })}>
        <option value="">Choose a role</option>
        {roles.map(role => {
          const [primary] = reach(view, { kind: "role", role }).agents;
          return <option key={role} value={role}>
            {role}, {primary ? `primary chat ${primary.name}${roleWait(view, role)
              ? " (working session ended, a message waits)" : limit(primary)}` : "no primary chat"}</option>;
        })}
      </select></Field>}
    {target.kind === "group" && <fieldset className="msg-choice">
      <legend>Agents in the group</legend>
      {view.agents.map(agent => <label key={agent.id} className="check">
        <input type="checkbox" checked={target.ids.includes(agent.id)}
          onChange={event => aim({ kind: "group", ids: event.target.checked
            ? [...target.ids, agent.id] : target.ids.filter(id => id !== agent.id) })} />
        {agent.name}, {agent.role}{limit(agent)}</label>)}
      {target.ids.filter(id => !view.agents.some(agent => agent.id === id)).map(id => <label key={id} className="check">
        <input type="checkbox" checked
          onChange={() => aim({ kind: "group", ids: target.ids.filter(item => item !== id) })} />
        {nameOf(id)} (not in this workspace)</label>)}
    </fieldset>}
  </>;
}

// Each agent a message would reach, with what is known about it now.
export function Reach({ view, to }: { view: WorkspaceView; to: Address }) {
  const { nameOf } = useWorkspace();
  const { agents, missing } = reach(view, to);
  const wait = to.kind === "role" ? roleWait(view, to.role) : null;
  return <ul className="msg-reach" aria-label="Who gets it">
    {agents.map(agent => <li key={agent.id}><strong>{agent.name}</strong><AgentChip agent={agent} />
      {agent.reach && <span className="text-muted">Messages reach it: {reachOfYours(agent)!.way}</span>}
      {!wait && barrier(view, agent) && <span className="msg-warn">{barrier(view, agent)!.text}</span>}</li>)}
    {missing.map(id => <li key={id}><strong>{nameOf(id)}</strong>
      <span className="msg-warn">Not in this workspace now.</span></li>)}
    {wait && <li><span className="msg-warn">{wait}</span></li>}
  </ul>;
}
