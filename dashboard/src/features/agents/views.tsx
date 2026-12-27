import { ReturnButton, ReturnOffer } from "./return-flow";
import { roles, type Client, type Role } from "../../contracts";
import { Button, Chip, Empty, Unknown } from "../../components/ui";
import { elsewhere } from "../../shared/elsewhere";
import { onOwn } from "../../shared/own";
import { ago } from "../../shared/format";
import { useWorkspace } from "../../shared/workspace";
import { standalone, useAgentActions } from "./actions";
import { AgentCard, useDrop, useUnconfirmed } from "./card";
import { AtMachine } from "../../components/at-machine";
import { isAtMachine } from "../../shared/from-afar";
import { ClaimFacts, Elsewhere } from "./chats";
import { RolePromptLink } from "./role-prompts";
import { byRank, capital, findAgent, firstBlock, hierarchy, mayLead, position, whoDirects, type Branch } from "./model";

// One position of a role. Dropping an agent here opens the role preview.
function Position({ role, primary }: { role: Role; primary: boolean }) {
  const { view, select } = useWorkspace();
  const { start, dragging } = useAgentActions();
  const dragged = findAgent(view, dragging);
  const drop = useDrop(!!dragged && !(dragged.role === role && dragged.primary === primary) &&
    (!primary || mayLead(view, dragged, role)),
    () => start({ kind: "role", agentId: dragged!.id, role, primary }));
  const holders = view.agents.filter(agent => agent.role === role && agent.primary === primary);
  return <div className="agent-position" role="group" aria-label={position(role, primary)} {...drop}>
    <span className="agent-position-name">{primary ? "Primary" : "Supporting"}</span>
    {holders.map(agent => <button key={agent.id} type="button" className="agent-link"
      onClick={() => select({ agent: agent.id })}>{agent.name}</button>)}
    {!holders.length && (primary ? <Chip tone="warn">No primary</Chip>
      : <span className="text-muted">None</span>)}
  </div>;
}

// Who holds each role. Also the places to drop an agent on.
export const AgentRoles = standalone(function AgentRoles() {
  const { can } = useWorkspace();
  const role = can("role");
  return <section className="agent-panel" aria-label="Roles">
    <h2>Roles</h2>
    <div className="agent-roles">
      {roles.map(role => <div key={role} className="agent-role-cell">
        <h3>{capital(role)}</h3>
        <Position role={role} primary />
        <Position role={role} primary={false} />
        <RolePromptLink role={role} />
      </div>)}
    </div>
    {isAtMachine(role) ? <AtMachine what="Changing roles" gates={[role]} /> : <p className="agent-hint">Drag an agent onto a position to change its role, or onto another agent of
      the same role to replace that one. The actions menu of each agent does the same without dragging.
      Nothing changes before you confirm the preview.</p>}
  </section>;
});

// Points from the rows to the section that AgentWaking shows below them.
function WakingHint() {
  const { view } = useWorkspace();
  const { waking, chains } = view;
  if (!waking && !chains) return null;
  const single = waking && view.agents.some(agent => agent.wake && elsewhere(view, agent) === null);
  return <p className="agent-hint">“Waking and chains”, further down this page, says what {waking && chains ? "a wake-up and a chain are"
    : waking ? "a wake-up is" : "a chain is"}. You set the limits for the whole workspace there.{single &&
      " The wake limit of one agent is in its details, under “Waking”."}</p>;
}

function Tree({ branches, boss }: { branches: Branch[]; boss?: string }) {
  return <ul className="agent-tree">
    {branches.map(({ agent, reports }) => {
      const top = agent.role === "orchestrator" && agent.primary;
      return <li key={agent.id}>
        {!boss && !top && <Unknown>Reporting line not reported</Unknown>}
        <AgentCard agent={agent} note={boss ? `reports to ${boss}` : top ? "top of the hierarchy" : undefined} />
        {reports.length > 0 && <Tree branches={reports} boss={agent.name} />}
      </li>;
    })}
  </ul>;
}

// Directed delegation: each agent sits under the one that directs its work.
export const AgentHierarchy = standalone(function AgentHierarchy() {
  const { view } = useWorkspace();
  if (!view.agents.length) return <Empty>No agent has a working session in this workspace.</Empty>;
  return <section className="agent-panel" aria-label="Delegation hierarchy">
    <h2>Delegation hierarchy</h2>
    <p className="agent-hint">Tasks go from each agent to the ones below it.{view.rolePrompts && ` ${whoDirects}`}</p>
    <WakingHint />
    <Tree branches={hierarchy(view)} />
  </section>;
});

export const AgentList = standalone(function AgentList() {
  const { view } = useWorkspace();
  if (!view.agents.length) return <Empty>No agent has a working session in this workspace.</Empty>;
  return <section className="agent-panel" aria-label="Agent list">
    <h2>Agent list</h2>
    <WakingHint />
    <ul className="agent-list">
      {[...view.agents].sort(byRank).map(agent => <li key={agent.id}><AgentCard agent={agent} detail /></li>)}
    </ul>
  </section>;
});

function Waiting({ client }: { client: Client }) {
  const { view, can } = useWorkspace();
  const { start } = useAgentActions();
  const unconfirmed = useUnconfirmed().has(client.id);
  const machine = view.machines.find(item => item.id === client.machine);
  const place = elsewhere(view, client);
  // A session never stands in for trust in the machine.
  const trusted = !machine || machine.trust === "paired" ? { available: true } as const
    : { available: false, reason: `Trust ${machine.name} in Machines before you start a working session on it.` };
  return <li className="agent-client">
    <span><code>{client.fingerprint}</code> on {machine ? machine.name : <Unknown>a machine that is not reported</Unknown>}</span>
    <span className="text-muted">
      {client.connectedAt === null ? "Connection time not reported" : `Connected ${ago(view, client.connectedAt)}`}
    </span>
    {client.claims !== undefined && <span className="agent-claims"><ClaimFacts claims={client.claims} from={place} /></span>}
    {place !== null && <Elsewhere place={place} mine={onOwn(view, client)} />}
    {unconfirmed && <Chip tone="unknown">Unconfirmed change</Chip>}
    <ReturnOffer client={client} />
    <ReturnButton client={client} gate={firstBlock(can("grant"), trusted)} />
    <Button gate={firstBlock(can("grant"), trusted)} told="group" aria-haspopup="dialog"
      aria-label={`Start a working session for client ${client.fingerprint}`}
      onClick={() => start({ kind: "grant", clientId: client.id })}>Start a working session</Button>
  </li>;
}

// Connected programs that may not do anything yet.
export const AgentClients = standalone(function AgentClients() {
  const { view, can } = useWorkspace();
  return <section className="agent-panel" aria-label="Clients without a working session">
    <h2>Connected without a working session</h2>
    {view.clients.length > 0 && <AtMachine what="Starting a working session" gates={[can("grant")]} />}
    {view.clients.length
      ? <><p className="agent-hint">These clients are connected but have no role, tier or work until
          you start a working session for them. A client leaves this list when its chat closes.</p>
          <ul className="agent-list">{view.clients.map(client => <Waiting key={client.id} client={client} />)}</ul></>
      : <Empty>No connected client waits for a working session.</Empty>}
  </section>;
});
