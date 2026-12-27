import { ArrowRight } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import {
  roles, type Agent, type Capability, type Role, type RouteRule, type Tier, type WorkspaceView
} from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { AgentChip, Button, Empty, Facts, Field } from "../../components/ui";
import { clockOn, left, tierText } from "../../shared/format";
import { elsewhere } from "../../shared/elsewhere";
import { textRule } from "../../shared/limits";
import { tierThere } from "../../shared/own";
import { noEndPledge } from "../../shared/no-end";
import { runs } from "../../shared/session-end";
import { useWorkspace } from "../../shared/workspace";
import { RolePromptLink } from "../agents/role-prompts";
import { asks, capital, defaultTier, matrix, roleText, tierNames, tiers } from "./model";
import { approvalsEnd, Outdated, stillAsks, TierChoice } from "./parts";

const tierLine = (tier: Tier | null) => tier ? `Tier ${tier} · ${tierText[tier]}` : "No limit";
const sameRoute = (from: Role, to: Role) => (rule: RouteRule) => rule.from === from && rule.to === to;

function TierGuide() {
  return <>
    <dl className="ap-guide">{tiers.map(tier => <div key={tier}>
      <dt>Tier {tier} · {tierNames[tier]}{tier === defaultTier && " (default)"}</dt>
      <dd>{tierText[tier]}</dd>
    </div>)}</dl>
    <details className="ap-matrix">
      <summary>What each tier asks about</summary>
      <table className="ap-table">
        <thead><tr><th scope="col">Work</th>
          {tiers.map(tier => <th key={tier} scope="col">Tier {tier}</th>)}</tr></thead>
        <tbody>{matrix.map(row => <tr key={row.label}>
          <th scope="row">{row.label}</th>
          {tiers.map(tier => row.noProfile || asks(tier, row.work[0]!)
            ? <td key={tier}><strong>Asks you</strong></td>
            : <td key={tier} className="text-muted">Allowed</td>)}
        </tr>)}</tbody>
      </table>
      <p className="text-muted">A task to upload or spend does not start at any tier, because no profile for it can be
        set up yet.</p>
      <p className="text-muted">Messages and reports never need approval. Only you change these
        permissions. The restrictions of each client still apply at every tier.</p>
    </details>
  </>;
}

// Its own computer sets the most for a session that comes from there.
const above = ({ home }: Agent, tier: Tier) => !!home && tier > home.tier;
// It has tier A because its own computer says so. The operator can still make tier A his own choice here.
const canKeep = (agent: Agent) => agent.tier === "A" && !!agent.home && !agent.home.lowered;
const nothingNew = (agent: Agent, tier: Tier) => agent.tier === tier && !(tier === "A" && canKeep(agent));
// keep: from the offer to keep tier A.
type TierChange = { agentId: string; name: string; tier: Tier; keep?: true };

function AgentTiers() {
  const { view, selection, can } = useWorkspace();
  const [change, setChange] = useState<TierChange | null>(null);
  const heading = useId();
  const marked = useRef<HTMLTableCellElement>(null);
  const mounted = useRef(false);
  // Another section links here with an agent selected. That link is gone with
  // its section, so focus is free to move. Navigation that keeps focus only
  // marks the row and leaves the page where it is.
  useEffect(() => {
    const cell = marked.current;
    const free = document.activeElement === document.body;
    if (!cell || (!mounted.current && !free)) return;
    cell.scrollIntoView?.({ block: "nearest" });
    if (free) cell.focus({ preventScroll: true });
  }, [selection.agent]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const toC = change?.tier === "C";
  const able = can("tier");
  // The service refuses a tier for a session that lost its access.
  const tierGate = (agent: Agent): Capability => able.available && !agent.session ? { available: false,
    reason: `${agent.name} no longer has access. Start a new working session for it first.` } : able;
  return <section aria-labelledby={heading} className="ap-block">
    <h2 id={heading} className="ap-heading">Permission tiers</h2>
    <p className="text-muted">A tier decides when an agent must ask you before it acts. Changing a tier
      applies to each next operation. Work in flight is not interrupted.</p>
    <TierGuide />
    {view.agents.length === 0 ? <Empty>No agent has a working session in this workspace.</Empty>
      : <table className="ap-table">
        <thead><tr><th scope="col">Agent</th><th scope="col">Role</th><th scope="col">Status</th>
          <th scope="col">Asks you</th><th scope="col">Tier</th></tr></thead>
        <tbody>{view.agents.map(agent => {
          const selected = agent.id === selection.agent;
          return <tr key={agent.id} aria-current={selected ? "true" : undefined}>
            <th scope="row" tabIndex={-1} ref={selected ? marked : undefined}>{agent.name}</th>
            <td>{roleText(agent)}</td>
            <td><AgentChip agent={agent} /></td>
            <td>{tierText[agent.tier]}</td>
            <td><TierChoice label={`Tier of ${agent.name}`} current={agent.tier} gate={tierGate(agent)}
              onPick={tier => setChange({ agentId: agent.id, name: agent.name, tier })} />
              {canKeep(agent) && <div><Button tone="quiet" gate={tierGate(agent)} aria-haspopup="dialog" aria-label={`Keep at tier A here: ${agent.name}`}
                onClick={() => setChange({ agentId: agent.id, name: agent.name, tier: "A", keep: true })}>Keep at tier A here</Button></div>}
              {agent.home?.lowered && <p className="text-muted">Tier A is your own choice here.</p>}</td>
          </tr>;
        })}</tbody>
      </table>}
    <ActionDialog kind="tier" open={change !== null} onOpenChange={open => { if (!open) setChange(null); }}
      title={change?.keep ? `Keep ${change.name} at tier A here` : `Change ${change?.name} to tier ${change?.tier}`}
      confirm={change?.keep ? "Keep at tier A here" : `Set tier ${change?.tier}`} leave={change?.keep && "Cancel"}
      tone={toC ? "danger" : "primary"}
      acknowledge={toC ? `I confirm that ${change.name} may work at tier C and ask only before upload, spend, deploy or destructive work.`
        : undefined}
      acknowledgeAlso={seen => toC && seen.agents.find(item => item.id === change.agentId)?.session?.expires === null ? noEndPledge(change.name) : undefined}
      impact={seen => change && <TierImpact seen={seen} change={change} />}
      body={(seen, { confirmed, also }) => {
        const agent = seen.agents.find(item => item.id === change?.agentId);
        return change && agent && !nothingNew(agent, change.tier) && !above(agent, change.tier) ? { kind: "tier", agentId: agent.id, tier: change.tier,
          confirmed: toC && confirmed, ...also && { noEndConfirmed: true as const }, policyVersion: seen.policyVersion } : null;
      }} />
  </section>;
}

function TierImpact({ seen, change }: { seen: WorkspaceView; change: TierChange }) {
  const agent = seen.agents.find(item => item.id === change.agentId);
  if (!agent) return <p className="callout" data-tone="warn">{change.name} is no longer in this workspace.</p>;
  if (nothingNew(agent, change.tier)) return <p className="callout" data-tone="warn">
    {agent.name} already works at tier {change.tier}{agent.home?.lowered && ", and that is your own choice here"}. There is nothing to change.</p>;
  if (above(agent, change.tier)) return <p className="callout" data-tone="warn">
    {tierThere(agent.home!, elsewhere(seen, agent) ?? "its own computer")}</p>;
  if (agent.tier === change.tier) {
    const place = elsewhere(seen, agent) ?? "its own computer";
    return <>
      <Facts rows={[
        ["Agent", `${agent.name}, ${roleText(agent)}`],
        ["Now", `${tierLine("A")}, as on ${place}`],
        ["After", `${tierLine("A")}, your own choice here`]
      ]} />
      <ul>
        <li>{agent.name} stays at tier A here, also when it gets a higher tier on {place}. {place} is not told of this.</li>
        <li>If its working session on {place} ends or is revoked and you start a new one there, the chat comes here without this
          choice. Extending it keeps the choice.</li>
        <li>You can choose another tier here later, up to the one that it has on {place}.</li>
        <li>{approvalsEnd}</li>
      </ul>
      <Outdated seen={seen} />
    </>;
  }
  // A limit narrower than the new tier keeps deciding for that route.
  const limits = seen.routes.filter(rule =>
    (rule.from === agent.role || rule.to === agent.role) && rule.tier < change.tier);
  return <>
    <Facts rows={[
      ["Agent", `${agent.name}, ${roleText(agent)}`],
      ["Now", tierLine(agent.tier)],
      ["After", tierLine(change.tier)]
    ]} />
    <ul>
      <li>{agent.name} asks you {change.tier > agent.tier ? "less" : "more"} often, from its next operation on.
        Work in flight is not interrupted.</li>
      {change.tier === "C" && agent.session && runs(agent.session.expires, seen.now) && <li>{agent.session.expires === null
        ? "The working session has no end, so tier C does not end by itself."
        : `The working session has ${left(seen, agent.session.expires)} and ends ${clockOn(seen, agent.session.expires)}. Tier C ends with it, unless you extend it.`}</li>}
      {change.tier === "A" && <li>{agent.name} may then write no messages to other agents. One of its messages that still
        waits fails at once.</li>}
      {agent.tier === "A" && <li>{agent.name} may then write messages to other agents where a role communication limit with
        tier B or C allows it.</li>}
      {limits.map(rule => <li key={rule.from + rule.to}>
        Work from {rule.from} to {rule.to} stays limited to tier {rule.tier}.</li>)}
      {change.tier > agent.tier && <li>{stillAsks}</li>}
      <li>{approvalsEnd}</li>
      <li>The restrictions of the client itself still apply.</li>
    </ul>
    <Outdated seen={seen} />
  </>;
}

type RouteChange = { from: Role; to: Role; tier: Tier | null };

function RouteLimits() {
  const { view, can } = useWorkspace();
  const [change, setChange] = useState<RouteChange | null>(null);
  const [from, setFrom] = useState<Role>("orchestrator");
  const [to, setTo] = useState<Role>("builder");
  const [tier, setTier] = useState<Tier>("A");
  const heading = useId();
  const textHint = useId();
  const able = can("route");
  const taken = view.routes.some(sameRoute(from, to));
  const pair = change ? `from ${change.from} to ${change.to}` : "";
  const roleField = (label: string, value: Role, set: (role: Role) => void) =>
    <Field label={label}><select value={value} onChange={event => set(event.target.value as Role)}>
      {roles.map(role => <option key={role} value={role}>{capital(role)}</option>)}</select></Field>;
  return <section aria-labelledby={heading} className="ap-block">
    <h2 id={heading} className="ap-heading">Role communication limits</h2>
    <p className="text-muted">A limit caps the tier for work that one role sends to another. The narrowest
      of the sender’s tier, the recipient’s tier and the limit applies.</p>
    <p className="text-muted"><strong>For messages between two agents, a limit is also the permission.</strong> An agent
      may write to another only when there is a role communication limit from its role to the other role, with tier B or C. Without
      one no message goes, and a reply needs one in the other direction. Tier A refuses messages, as the tier of the limit and
      as the tier of the writer.</p>
    {view.rolePrompts && <p className="text-muted">A role prompt tells the chats of a role what to do with
      messages they receive. <RolePromptLink role="orchestrator">Show the role prompts in Agents</RolePromptLink></p>}
    {view.routes.length === 0 ? <Empty>No role communication limits. For tasks the tiers of the agents decide. No message passes
      between agents.</Empty>
      : <table className="ap-table">
        <thead><tr><th scope="col">From, to</th><th scope="col">Asks you</th><th scope="col">Limit</th>
          <th scope="col"><span className="sr-only">Remove</span></th></tr></thead>
        <tbody>{view.routes.map(rule => <tr key={rule.from + rule.to}>
          <th scope="row">{capital(rule.from)} <ArrowRight aria-hidden="true" size={14} className="ap-arrow" />
            <span className="sr-only">to</span> {capital(rule.to)}</th>
          <td>{tierText[rule.tier]}</td>
          <td><TierChoice label={`Limit from ${rule.from} to ${rule.to}`} current={rule.tier} gate={able}
            onPick={next => setChange({ from: rule.from, to: rule.to, tier: next })} /></td>
          <td><Button tone="quiet" gate={able} aria-label={`Remove the limit from ${rule.from} to ${rule.to}`}
            onClick={() => setChange({ from: rule.from, to: rule.to, tier: null })}>Remove</Button></td>
        </tr>)}</tbody>
      </table>}
    <OwnLimits />
    <fieldset className="ap-add">
      <legend className="ap-label">Add a limit</legend>
      {roleField("From role", from, setFrom)}
      {roleField("To role", to, setTo)}
      <Field label="Limit"><select value={tier} aria-describedby={tier === "A" && !taken ? textHint : undefined} onChange={event => setTier(event.target.value as Tier)}>
        {tiers.map(item => <option key={item} value={item}>Tier {item}</option>)}</select></Field>
      <Button aria-haspopup="dialog" onClick={() => setChange({ from, to, tier })}
        gate={able.available && taken
          ? { available: false, reason: "That direction already has a role communication limit. Change it in the list." } : able}>
        Add limit</Button>
      {!taken && <p className="text-muted">{tier === "A" && <strong id={textHint}>Tier A refuses messages between agents. For
        messages choose tier B or C.</strong>} With this limit: {textRule(from, to, tier)}</p>}
      {taken && <p className="text-muted">That direction already has a role communication limit. Change it in the list.</p>}
    </fieldset>
    <ActionDialog kind="route" open={change !== null} onOpenChange={open => { if (!open) setChange(null); }}
      title={change?.tier ? `Limit work ${pair} to tier ${change.tier}` : `Remove the limit ${pair}`}
      confirm={change?.tier ? `Set limit to tier ${change.tier}` : "Remove limit"}
      tone={change?.tier ? "primary" : "danger"}
      impact={seen => change && <RouteImpact seen={seen} change={change} />}
      body={seen => {
        const current = change && seen.routes.find(sameRoute(change.from, change.to));
        return change && (current?.tier ?? null) !== change.tier
          ? { kind: "route", ...change, policyVersion: seen.policyVersion } : null;
      }} />
  </section>;
}

function RouteImpact({ seen, change }: { seen: WorkspaceView; change: RouteChange }) {
  const { nameOf } = useWorkspace();
  const now = seen.routes.find(sameRoute(change.from, change.to))?.tier ?? null;
  if (now === change.tier) return <p className="callout" data-tone="warn">
    {now ? `This direction already has a role communication limit with tier ${now}.` : "There is no role communication limit in this direction."} There
    is nothing to change.</p>;
  return <>
    <Facts rows={[
      ["Direction", `Work from ${change.from} to ${change.to}`],
      ["Now", tierLine(now)],
      ["After", tierLine(change.tier)]
    ]} />
    <ul>
      <li>{change.tier ? "The narrowest of the sender’s tier, the recipient’s tier and this limit applies."
        : "Only the tiers of the sender and the recipient decide then."} Work in flight is not interrupted.</li>
      <li><strong>Messages:</strong> {textRule(change.from, change.to, change.tier)}{" "}
        {change.tier === null || change.tier === "A" ? "One that still waits there fails at once."
          : change.from !== change.to && "The way back needs a limit of its own."}</li>
      {change.tier !== null && change.tier !== "A" ? theirs(seen, change).filter(rule => rule.tier < change.tier!).map(({ machine, tier }) => <li key={machine}>
        <strong>{nameOf(machine)} has a stricter limit for this direction, tier {tier}.</strong> For messages between its chats and the chats
        here the stricter one counts, {tier === "A" ? "so none pass until you change it there."
          : `so they pass with tier ${tier} until you change it there.`}</li>)
        : theirs(seen, change).filter(rule => rule.tier !== "A").map(({ machine, tier }) => <li key={machine}>
        {nameOf(machine)} has a limit of its own for this direction, tier {tier}. {change.tier === null ? "It still lets messages pass between its chats and the chats here."
          : "Tier A here stops those messages too, because the stricter one counts."}</li>)}
      {now && (change.tier ?? "C") > now && <li>{stillAsks}</li>}
      <li>{approvalsEnd}</li>
    </ul>
    <Outdated seen={seen} />
  </>;
}

const theirs = (view: WorkspaceView, { from, to }: Pick<RouteRule, "from" | "to">) =>
  view.own?.routes.filter(rule => rule.from === from && rule.to === to) ?? [];

// What another computer of the operator lets pass. It is changed there.
function OwnLimits() {
  const { view, nameOf } = useWorkspace();
  const routes = view.own?.routes ?? [];
  if (!routes.length) return null;
  return <div>
    <h3 className="ap-label">Limits on your other computers</h3>
    <p className="text-muted">They count for messages between a chat there and a chat here. One limit is enough, on either computer. Where both
      have one, the stricter counts. Change these on that computer.</p>
    <ul>{routes.map(({ machine, from, to, tier }) => <li key={machine + from + to}>
      {nameOf(machine)}: {from} to {to}, tier {tier}</li>)}</ul>
  </div>;
}

// Each agent's tier with what it asks about, and the limits between roles.
// The agent in selection.agent is marked.
export function PermissionsPanel() {
  return <div className="ap-permissions"><AgentTiers /><RouteLimits /></div>;
}
