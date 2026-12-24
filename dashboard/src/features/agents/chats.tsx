import { useState, type ReactNode } from "react";
import type { Agent, EndedChain, WakeSetting } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Button, Chip, Facts, Field, Unknown } from "../../components/ui";
import { elsewhere, notKnown, unlistedText, unsure } from "../../shared/elsewhere";
import { ago, clockOn, waitLimit } from "../../shared/format";
import { useWorkspace } from "../../shared/workspace";
import { standalone, useAgentActions, type FlowOf } from "./actions";
import { capital, count, findAgent, firstBlock } from "./model";
import { Gone, Outdated } from "./parts";
import { TextWait } from "./text-wait";
import { Unattended, WorkNote } from "./unattended";
import {
  codexNote, refusals, saysItIs, sharedNote, unwakeable, visible, waitingCount, waitingTexts, wakeLines, wayText, whyEnded, wholeNumber, workUntil
} from "./reach";

export const WayChip = ({ agent }: { agent: Agent }) => agent.reach
  ? <Chip tone={agent.reach.way.startsWith("wakes") ? "ok" : "neutral"}>{capital(agent.reach.way)}</Chip>
  : <Unknown>Way not reported</Unknown>;

// Where a chat joined that another computer speaks for.
export const Elsewhere = ({ place }: { place: string }) =>
  <span className="agent-row"><Chip>On another computer</Chip><span>{place}</span></span>;
export const hereOnly = (place: string) => `Only texts of this computer. What else waits on ${place} is not known here.`;

// How a waiting text reaches this agent now, and why nothing can wake it.
export function ReachFacts({ agent }: { agent: Agent }) {
  const { reach, claims } = agent;
  return <span className="agent-stack">
    <WayChip agent={agent} />
    {reach && <span className="text-muted">{wayText[reach.way]}</span>}
    {reach?.reason && !agent.wakeShared && <span className="agent-why">Cannot be woken: {reach.reason}</span>}
    {reach && claims?.wake === "codex" && !agent.wakeShared && <span className="text-muted">{codexNote}</span>}
    {agent.wakeShared && <span className="agent-why">{sharedNote}</span>}
  </span>;
}

export function WakeFacts({ agent }: { agent: Agent }) {
  const { can, view } = useWorkspace();
  const { start } = useAgentActions();
  const { wake, wakes } = agent;
  const lines = wakeLines(wakes?.days ?? []);
  return <span className="agent-stack">
    {wake && <><span>{wake.enabled ? `On, up to ${count(wake.perHour, "wake")} an hour` : "Off for this agent"}</span>
      <Button tone="quiet" gate={firstBlock(can("wake"), unsure(view, agent) ? { available: false, reason: notKnown } : { available: true })} aria-haspopup="dialog"
        onClick={() => start({ kind: "wake", agentId: agent.id })}>Change waking</Button></>}
    {wakes ? <>
      <span>{count(wakes.lastHour, "wake")} in the last hour</span>
      {lines.length > 0 ? <ul className="agent-wakes" aria-label={`Wakes of ${agent.name} by day`}>{lines.map(line => <li key={line.key}>
        <strong>{line.day}</strong> {line.total}: {line.detail} <span className="text-muted">through {line.route}</span></li>)}</ul>
        : <span className="text-muted">Not woken yet</span>}
    </> : <Unknown>Wakes not reported</Unknown>}
  </span>;
}

const textsShown = 4;
const lapsedText = (total: number) => `${count(total, "text")} of other agents failed, because it did not read ${
  total === 1 ? "it" : "them"} in time`;
export function WaitingTexts({ agent }: { agent: Agent }) {
  const { view, go, nameOf } = useWorkspace();
  const texts = waitingTexts(view, agent.id);
  const total = waitingCount(view, agent);
  const lapsed = agent.textsLapsed ? <span className="agent-why">{lapsedText(agent.textsLapsed)}</span> : null;
  const place = elsewhere(view, agent);
  const only = place !== null && <><span className="text-muted">{hereOnly(place)}</span>
    <span className="text-muted">A text waits here only until {place} has it, and fails after {waitLimit(view)} here. Once it
      waits on {place}, the time that is set there counts.</span></>;
  if (!total) return <span className="agent-stack"><span>None</span>{only}{lapsed}</span>;
  const more = total - Math.min(texts.length, textsShown);
  return <span className="agent-stack"><ul className="agent-texts" aria-label={`Texts that wait for ${agent.name}`}>
    {texts.slice(0, textsShown).map(message => <li key={message.id}>
      <span>From {message.sender === "operator" ? "you" : nameOf(message.sender)}, {ago(view, message.at)}</span>
      <span className="agent-line-text">{visible(message.text)}</span>
      <Button tone="quiet" aria-label={`Open the text from ${message.sender === "operator" ? "you" : nameOf(message.sender)} in Messages`}
        onClick={() => go("Messages", { message: message.id })}>Open in Messages</Button>
    </li>)}
    {more > 0 && <li>{count(more, texts.length ? "more text" : "text")} {more === 1 ? "waits" : "wait"}</li>}
  </ul>{only}<span className="text-muted">{refusals.reader_full}</span>{lapsed}</span>;
}

export type WakeDraft = { enabled: boolean; perHour: string };
// Off never depends on a number: the limit that is stored stays as it is.
export const settingOf = ({ enabled, perHour }: WakeDraft, stored: number): WakeSetting | null => {
  const limit = enabled ? wholeNumber(perHour) : stored;
  return limit === null ? null : { enabled, perHour: limit };
};
export function WakeFields({ draft, change, most, claims }: {
  draft: WakeDraft; change: (next: WakeDraft) => void; most: number | null; claims: Agent["claims"];
}) {
  const hint = unwakeable(claims);
  return <div className="agent-wake-fields">
    <label className="check"><input type="checkbox" checked={draft.enabled}
      onChange={event => change({ ...draft, enabled: event.target.checked })} />Wake this chat when a text waits</label>
    {hint && <p className="agent-why">{hint}</p>}
    {draft.enabled && <Field label="Most wakes in one hour" hint={"Each wake costs a few model calls of that chat." +
      (most === null ? "" : ` The service accepts up to ${most}.`)}>
      <input inputMode="numeric" value={draft.perHour} maxLength={5} required autoComplete="off"
        onChange={event => change({ ...draft, perHour: event.target.value })} /></Field>}
  </div>;
}

export function WakeFlow({ action, ...flow }: FlowOf<"wake">) {
  const { view } = useWorkspace();
  const now = findAgent(view, action.agentId)?.wake;
  const [draft, setDraft] = useState<WakeDraft>({ enabled: now?.enabled ?? true, perHour: String(now?.perHour ?? "") });
  const name = findAgent(view, action.agentId)?.name ?? "this agent";
  return <ActionDialog kind="wake" title={`Change waking of ${name}`} confirm="Save waking" {...flow}
    impact={seen => {
      const agent = findAgent(seen, action.agentId);
      if (!agent) return <Gone />;
      if (!agent.wake) return <p className="callout" data-tone="warn">Waking does not apply to {agent.name} now.</p>;
      const setting = settingOf(draft, agent.wake.perHour);
      return <>
        <WakeFields draft={draft} change={setDraft} most={seen.waking?.mostPerHour ?? null} claims={agent.claims} />
        <section className="agent-preview" aria-label="What changes">
          <p><strong>{!setting ? "Enter a whole number of wakes." : !draft.enabled ? `${agent.name} is not woken any more.`
            : `${unwakeable(agent.claims) ? `Once it can be woken, ${agent.name}` : agent.name} may be woken up to ` +
              `${count(setting.perHour, "time")} an hour.`}</strong></p>
          <ul>
            <li>{draft.enabled ? "A text that waits longer because of the limit stays stored." : "Its texts wait until the chat looks."}</li>
            <li>A text that nobody reads fails after {waitLimit(seen)}.</li>
            {draft.enabled && agent.wakeShared && <li>{sharedNote}</li>}
            {draft.enabled && seen.waking && !seen.waking.enabled && <li>Waking is off for the whole workspace, so it is not woken before you turn that on.</li>}
          </ul>
        </section>
        {/* Turning off only takes something away, so the service never refuses it as out of date. */}
        {draft.enabled && <Outdated seen={seen} />}
      </>;
    }}
    body={seen => {
      const agent = findAgent(seen, action.agentId);
      const setting = agent?.wake && settingOf(draft, agent.wake.perHour);
      return setting ? { kind: "wake", agentId: action.agentId, ...setting, policyVersion: seen.policyVersion } : null;
    }} />;
}

const rowsShown = 4;
type Stopped = Omit<EndedChain, "limit">;
function StoppedList({ rows, why, open }: { rows: Stopped[]; why: (row: Stopped) => string; open: boolean }) {
  const { view, go, nameOf } = useWorkspace();
  const line = (row: Stopped, index: number) => {
    const { sender, to, at, replyTo } = row;
    const reader = to.kind === "role" ? `the ${to.role} role` : (to.kind === "agent" ? [to.id] : to.ids)
      .map(id => id === "operator" ? "you" : nameOf(id)).join(", ");
    return <li key={index}>A text from {nameOf(sender)} to {reader} was refused {ago(view, at)}. {why(row)}{" "}
      {open && replyTo !== null && <Button tone="quiet" onClick={() => go("Messages", { message: replyTo })}>Show the last text</Button>}</li>;
  };
  return <>
    <ul className="agent-plain">{rows.slice(0, rowsShown).map(line)}</ul>
    {rows.length > rowsShown && <details className="agent-more"><summary>{rows.length - rowsShown} more</summary>
      <ul className="agent-plain">{rows.slice(rowsShown).map(line)}</ul></details>}
  </>;
}

// Texts of agents that a limit stopped, and the only button that lets them go
// on. Unread copies of the orchestrator are another matter: only reading helps.
export function EndedChains({ open = true }: { open?: boolean }) {
  const { view } = useWorkspace();
  const { chains } = view;
  if (!chains) return null;
  const { ended, copiesFull = [] } = chains;
  const lead = view.agents.find(agent => agent.role === "orchestrator" && agent.primary)?.name ?? "the primary orchestrator";
  return <>
    <WorkNote />
    {ended.length > 0 && <div className="callout agent-ended" data-tone="warn">
      <p><strong>A limit stopped texts of agents.</strong> They go on when you write to an agent, when you resume an
        agent or the workspace, or with this button.</p>
      <StoppedList rows={ended} why={row => whyEnded(row, chains)} open={open} />
      <ActionDialog kind="chain_resume" title="Let agents go on writing" confirm="Let them go on" trigger="Let them go on"
        impact={seen => <>
          <p>Every agent may write again where a route allows it. All chains and counts of the whole workspace start at 0.</p>
          <p>A text that was refused was not stored, so it is not sent now. The agent has to write it again.</p>
          <Outdated seen={seen} />
        </>}
        body={seen => ({ kind: "chain_resume", policyVersion: seen.policyVersion })} />
    </div>}
    {copiesFull.length > 0 && <div className="callout agent-ended" data-tone="warn">
      <p><strong>Too many unread copies wait for {lead}.</strong> These agents can write only to {lead} until {lead} reads
        some, or until the copies are {waitLimit(view)} old. Ask that chat to look at its inbox. “Let them go on” does not change this.</p>
      <StoppedList rows={copiesFull} why={() => refusals.copy_full(lead)} open={open} />
    </div>}
  </>;
}

function ChainLimit() {
  const { view } = useWorkspace();
  const [text, setText] = useState("");
  const { chains } = view;
  if (!chains) return null;
  const limit = wholeNumber(text), until = workUntil(view);
  return <span className="agent-stack">
    <span>{count(chains.limit, "text")} in a row{until !== null && `, again from ${clockOn(view, until)}`}</span>
    <ActionDialog kind="chain" title="Change the limit of a chain" confirm="Save the limit" trigger="Change the limit" triggerTone="quiet"
      impact={seen => <>
        <p>Agents may write this many texts to each other in a row. Then they stop until you write to an agent, resume
          one, or let them go on. Now it is {seen.chains?.limit}. This holds only while they take turns. Agents that write several
          texts before they read are stopped only by the number for each agent, so two agents can exchange twice that number.</p>
        <Field label="Most texts in a row" hint={`The service accepts up to ${seen.chains?.mostLimit}.`}>
          <input inputMode="numeric" value={text} maxLength={5} required autoComplete="off"
            onChange={event => setText(event.target.value)} /></Field>
        {limit !== null && limit > 50 && <ManyTurns>Agents can then write {limit} texts to each other in a row without
          you.</ManyTurns>}
        <p>A higher limit also lets the agents go on that the old one had stopped.</p>
        <Outdated seen={seen} />
      </>}
      body={seen => limit === null ? null : { kind: "chain", limit, policyVersion: seen.policyVersion }}
      onDone={outcome => { if (outcome.status === "confirmed") setText(""); }} />
  </span>;
}

// Beside a limit that is meant for work without the operator.
const ManyTurns = ({ children }: { children: ReactNode }) => <p className="callout" data-tone="warn" role="status">
  <strong>{children}</strong> Each text can cost a turn of your subscription. What still limits an hour are the wakes of
  each agent and the total of the workspace. Texts that a chat takes with
  the wait tool, without ending its turn, count as a wake too. What it takes with the inbox tool by itself does not.</p>;

function AgentTexts() {
  const { view } = useWorkspace();
  const [text, setText] = useState("");
  const { chains } = view;
  if (chains?.perAgent === undefined) return null;
  const limit = wholeNumber(text);
  return <span className="agent-stack">
    <span>{count(chains.perAgent, "text")} to agents, and as many to you, until you take part again</span>
    <ActionDialog kind="write_limit" title="Change how many texts one agent may write" confirm="Save the number" trigger="Change the number"
      triggerTone="quiet"
      impact={seen => <>
        <p>Each agent may write this many texts to agents, and as many to you, until you write to an agent, resume one, or
          let them go on. Now it is {seen.chains?.perAgent}.</p>
        <Field label="Most texts of one agent" hint={seen.chains?.mostPerAgent === undefined ? undefined
          : `The service accepts up to ${seen.chains.mostPerAgent}.`}>
          <input inputMode="numeric" value={text} maxLength={5} required autoComplete="off"
            onChange={event => setText(event.target.value)} /></Field>
        {limit !== null && limit > 200 && <ManyTurns>Each agent can then write {limit} texts and two agents can exchange {limit * 2},
          without you.</ManyTurns>}
        <p>A higher number also lets the agents go on that the old one had stopped. The limit of a chain stays as it is.</p>
        <Outdated seen={seen} />
      </>}
      body={seen => limit === null ? null : { kind: "write_limit", limit, policyVersion: seen.policyVersion }}
      onDone={outcome => { if (outcome.status === "confirmed") setText(""); }} />
  </span>;
}

function WakeAll() {
  const { view, can } = useWorkspace();
  const now = !!view.waking?.enabled;
  // Fixed when the dialog opens. Another tab can switch it meanwhile, and then a
  // confirm must still do what the button said.
  const [enable, setEnable] = useState(!now);
  const [open, setOpen] = useState(false);
  const words = (to: boolean) => `Turn waking ${to ? "on" : "off"}`;
  return <span className="agent-stack">
    <span>{now ? "On for the whole workspace" : "Off for the whole workspace"}</span>
    <Button tone="quiet" gate={can("wake_all")} aria-haspopup="dialog"
      onClick={() => { setEnable(!now); setOpen(true); }}>{words(!now)} for all</Button>
    <ActionDialog kind="wake_all" title={`${words(enable)} for all`} confirm={words(enable)} open={open} onOpenChange={setOpen}
      impact={seen => seen.waking?.enabled === enable ? <p>Waking is already {enable ? "on" : "off"}. Nothing would change.</p> : <>
        <p>{enable ? "Chats that can be woken are woken again when a text waits. A chat that you turned off stays off."
          : `No chat is woken any more. Texts wait until each chat looks, and fail after ${waitLimit(seen)}.`}</p>
        {enable && <Outdated seen={seen} />}
      </>}
      body={seen => seen.waking?.enabled === enable ? null : { kind: "wake_all", enabled: enable, policyVersion: seen.policyVersion }} />
  </span>;
}

// The switches for the whole workspace. Not shown while no service reports them.
export const AgentWaking = standalone(function AgentWaking() {
  const { view } = useWorkspace();
  const { waking, chains } = view;
  if (!waking && !chains) return null;
  return <section className="agent-panel agent-waking" aria-label="Waking and chains">
    <h2>Waking and chains</h2>
    <EndedChains />
    <Facts rows={[
      ...waking ? [["Waking", <WakeAll />] as [string, ReactNode]] : [],
      ...chains ? [["Chain of texts", <ChainLimit />] as [string, ReactNode]] : [],
      ...chains?.unattended ? [["Work without you", <Unattended />] as [string, ReactNode]] : [],
      ...chains?.perAgent !== undefined ? [["Texts of one agent", <AgentTexts />] as [string, ReactNode]] : [],
      ...view.textWait ? [["Waiting texts", <TextWait />] as [string, ReactNode]] : []
    ]} />
  </section>;
});

// For an overview: each chat that joined, how text reaches it and what waits.
export function AgentChats() {
  const { view, go } = useWorkspace();
  const chats = view.agents.filter(agent => agent.claims || agent.wake || agent.session && elsewhere(view, agent));
  if (!chats.length) return null;
  return <section className="agent-chats" aria-label="Chats that joined">
    <h2>Chats that joined</h2>
    <EndedChains open={false} />
    <ul>{chats.map(agent => {
      const texts = waitingTexts(view, agent.id), total = waitingCount(view, agent), place = elsewhere(view, agent);
      return <li key={agent.id}>
        <span className="agent-row"><button type="button" className="agent-link"
          onClick={() => go("Agents", { agent: agent.id })}>{agent.name}</button>{place === null ? <WayChip agent={agent} /> : <Elsewhere place={place} />}</span>
        {total > 0 && <span>{count(total, "text")} {total === 1 ? "waits" : "wait"}
          {texts[0] && `, the oldest from ${ago(view, texts[0].at)}`}</span>}
        {place !== null && <span className="text-muted">{total > 0 && `${hereOnly(place)} `}{agent.unlisted ? `${unlistedText(place)} Open it to revoke its session here.`
          : "Only that computer can wake it."}</span>}
        {!!agent.textsLapsed && <span className="agent-why">{lapsedText(agent.textsLapsed)}</span>}
        {agent.wakeShared ? <span className="agent-why">Another agent names the same Codex chat, so neither is woken</span>
          : agent.reach?.reason && <span className="text-muted">{agent.reach.reason}</span>}
      </li>;
    })}</ul>
  </section>;
}

// from: the other computer, for a chat that joined there. All of this is then
// the word of that computer, which sends only the last name of the folder.
export const ClaimFacts = ({ claims, from = null }: { claims: Agent["claims"]; from?: string | null }) => claims
  ? <span className="agent-stack"><span>{saysItIs(claims, from)}</span>
    {claims.folder === null ? <Unknown>Folder not said</Unknown>
      : <span>{from === null ? "Says it works in" : `${from} says it works in a folder named`} <code>{visible(claims.folder)}</code></span>}
    {from !== null && <span className="text-muted">This computer cannot check that.</span>}</span>
  : <Unknown>{from === null ? "It said nothing about itself" : `${from} says nothing about it now`}</Unknown>;
