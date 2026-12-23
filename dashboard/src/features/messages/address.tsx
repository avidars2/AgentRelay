import { roles, type Address, type WorkspaceView } from "../../contracts";
import { AgentChip, Field } from "../../components/ui";
import { useWorkspace } from "../../shared/workspace";
import { reach, type Target } from "./model";

const kinds: [Target["kind"], string][] = [["agent", "One agent"], ["role", "A role"], ["group", "A group"]];
// Keeps one chosen agent when changing between direct and group.
function ofKind(kind: Target["kind"], from: Target): Target {
  const ids = from.kind === "agent" ? [from.id].filter(Boolean) : from.kind === "group" ? from.ids : [];
  return kind === "agent" ? { kind, id: ids.length === 1 ? ids[0]! : "" }
    : kind === "role" ? { kind, role: "" } : { kind, ids };
}

export function AddressFields({ target, aim }: { target: Target; aim: (next: Target) => void }) {
  const { view, nameOf } = useWorkspace();
  const cannot = (available: boolean) => available ? "" : " (cannot receive messages)";
  return <>
    <fieldset className="msg-choice">
      <legend>Send to</legend>
      {kinds.map(([kind, label]) => <label key={kind} className="check">
        <input type="radio" name="message-address" checked={target.kind === kind}
          onChange={() => aim(ofKind(kind, target))} />{label}</label>)}
    </fieldset>
    {target.kind === "agent" && <Field label="Agent">
      <select value={target.id} onChange={event => aim({ kind: "agent", id: event.target.value })}>
        <option value="">Choose an agent</option>
        {view.agents.map(agent => <option key={agent.id} value={agent.id}>
          {agent.name}, {agent.role}{cannot(agent.messaging.available)}</option>)}
        {target.id && !view.agents.some(agent => agent.id === target.id) &&
          <option value={target.id}>{nameOf(target.id)} (not in this workspace)</option>}
      </select></Field>}
    {target.kind === "role" && <Field label="Role" hint="A role reaches only its primary session.">
      <select value={target.role}
        onChange={event => aim({ kind: "role", role: roles.find(role => role === event.target.value) ?? "" })}>
        <option value="">Choose a role</option>
        {roles.map(role => {
          const primary = view.agents.find(agent => agent.role === role && agent.primary);
          return <option key={role} value={role}>
            {role}, {primary ? `primary session ${primary.name}` : "no primary session"}</option>;
        })}
      </select></Field>}
    {target.kind === "group" && <fieldset className="msg-choice">
      <legend>Agents in the group</legend>
      {view.agents.map(agent => <label key={agent.id} className="check">
        <input type="checkbox" checked={target.ids.includes(agent.id)}
          onChange={event => aim({ kind: "group", ids: event.target.checked
            ? [...target.ids, agent.id] : target.ids.filter(id => id !== agent.id) })} />
        {agent.name}, {agent.role}{cannot(agent.messaging.available)}</label>)}
    </fieldset>}
  </>;
}

// Each agent a message would reach, with what is known about it now.
export function Reach({ view, to }: { view: WorkspaceView; to: Address }) {
  const { nameOf } = useWorkspace();
  const { agents, missing } = reach(view, to);
  return <ul className="msg-reach" aria-label="Who gets it">
    {agents.map(agent => <li key={agent.id}><strong>{agent.name}</strong><AgentChip agent={agent} />
      {!agent.messaging.available &&
        <span className="msg-warn">Cannot receive messages. {agent.messaging.reason}</span>}</li>)}
    {missing.map(id => <li key={id}><strong>{nameOf(id)}</strong>
      <span className="msg-warn">Not in this workspace now.</span></li>)}
    {to.kind === "role" && !agents.length &&
      <li><span className="msg-warn">No session is the primary {to.role} now.</span></li>}
  </ul>;
}
