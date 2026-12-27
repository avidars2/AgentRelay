import { useState, type ReactNode } from "react";
import type { Agent, EndedChain, Message, WakeSetting, WakeTotal, WorkspaceView } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Button, Chip, Facts, Field, Unknown } from "../../components/ui";
import { elsewhere, notKnown, unlistedText, unsure } from "../../shared/elsewhere";
import { ago, clockFrom, clockOn, waitLimit } from "../../shared/format";
import { onOwn } from "../../shared/own";
import { runs } from "../../shared/session-end";
import { whyYoursWaits, yoursAtLimit } from "../../shared/own-text";
import { useWorkspace } from "../../shared/workspace";
import { standalone, useAgentActions, type FlowOf } from "./actions";
import { capital, count, findAgent, firstBlock } from "./model";
import { CodexPrograms, WakeProgram } from "./codex-program";
import { OwnRestarts } from "./own";
import { Gone, Outdated, TooHigh } from "./parts";
import { TextWait } from "./text-wait";
import { goThere, limitReached } from "../../shared/transfer-limit";
import { StoppedTransfers, TransferLimitRow } from "./transfer-limit";
import { Unattended, WorkNote } from "./unattended";
import {
  codexNote, lastHourText, refusals, saysItIs, sharedNote, showsWakes, takenText, unwakeable, visible, waitingCount, waitingTexts, wakeLines, wayText, whyEnded, wholeNumber, workUntil
} from "./reach";

export const WayChip = ({ agent }: { agent: Agent }) => agent.reach
  ? <Chip tone={agent.reach.way.startsWith("wakes") ? "ok" : "neutral"}>{capital(agent.reach.way)}</Chip>
  : <Unknown>Way not reported</Unknown>;

// Where a chat joined that another computer speaks for.
export const Elsewhere = ({ place, mine }: { place: string; mine: boolean }) =>
  <span className="agent-row"><Chip>{mine ? "On your other computer" : "On another computer"}</Chip><span>{place}</span></span>;
export const hereOnly = (place: string) => `Only messages of this computer. What else waits on ${place} is not known here.`;

// How a waiting text reaches this agent now, and why nothing can wake it.
export function ReachFacts({ agent }: { agent: Agent }) {
  const { view } = useWorkspace();
  const { reach, claims } = agent;
  return <span className="agent-stack">
    <WayChip agent={agent} />
    {reach && <span className="text-muted">{wayText[reach.way]}</span>}
    {reach?.reason && !agent.wakeShared && <span className="agent-why">{reach.yours ? "Not woken for messages of agents" : "Cannot be woken"}: {reach.reason} {yoursAtLimit(view, agent)}</span>}
    {reach && claims?.wake === "codex" && !agent.wakeShared && <span className="text-muted">{codexNote}</span>}
    <WakeProgram agent={agent} />
    {agent.wakeShared && <span className="agent-why">{sharedNote}</span>}
  </span>;
}

export function WakeFacts({ agent }: { agent: Agent }) {
  const { can, view } = useWorkspace();
  const { start } = useAgentActions();
  const { wake, wakes } = agent;
  const lines = wakeLines(wakes?.days ?? []);
  return <span className="agent-stack">
    {wake && <><span>{wake.enabled ? `On, up to ${count(wake.perHour, "wake-up")} an hour${
      view.waking && wake.perHour > view.waking.total.perHour ? `, but ${totalFirst(view.waking.total.perHour)}` : ""}` : "Off for this agent"}</span>
      <Button tone="quiet" gate={firstBlock(can("wake"), unsure(view, agent) ? { available: false, reason: notKnown } : { available: true })} aria-haspopup="dialog"
        onClick={() => start({ kind: "wake", agentId: agent.id })}>Change waking</Button></>}
    {wakes ? <>
      {showsWakes(view, agent) && <span>{lastHourText(wakes)}</span>}
      {view.waking && <span className="text-muted">{spentText(view.waking.total)}</span>}
      {lines.length > 0 ? <ul className="agent-wakes" aria-label={`Wake-ups of ${agent.name} by day`}>{lines.map(line => <li key={line.key}>
        <strong>{line.day}</strong> {line.total}: {line.detail} <span className="text-muted">through {line.route}</span></li>)}</ul>
        : <span className="text-muted">Not woken yet</span>}
    </> : <Unknown>Wake-ups not reported</Unknown>}
  </span>;
}

// What the workspace spent of its own limit, wherever wakes are counted.
const spentText = ({ lastHour, perHour }: WakeTotal) => `The whole workspace had ${lastHour} of its ${count(perHour, "wake-up")} in the last hour`;

const textsShown = 4;
const lapsedText = (total: number) => `${count(total, "message")} of other agents failed, because it did not read ${
  total === 1 ? "it" : "them"} in time`;
export function WaitingTexts({ agent }: { agent: Agent }) {
  const { view, go, nameOf } = useWorkspace();
  const texts = waitingTexts(view, agent.id);
  const writer = ({ sender, writtenOn }: Message) => sender !== "operator" ? nameOf(sender)
    : writtenOn === undefined ? "you" : `you, on ${nameOf(writtenOn)}`;
  const total = waitingCount(view, agent);
  const lapsed = agent.textsLapsed ? <span className="agent-why">{lapsedText(agent.textsLapsed)}</span> : null;
  const place = elsewhere(view, agent);
  const only = place !== null && <><span className="text-muted">{hereOnly(place)}</span>
    <span className="text-muted">A message waits here only until {place} has it, and fails after {waitLimit(view)} here. Once it
      waits on {place}, the time that is set there counts.</span></>;
  if (!total) return <span className="agent-stack"><span>None</span>{only}{lapsed}</span>;
  const more = total - Math.min(texts.length, textsShown);
  const mine = texts.filter(message => message.sender === "operator");
  // Those that this view leaves out as well.
  const unseen = Math.max(0, (agent.textsFromOwn ?? 0) - mine.filter(message => message.writtenOn !== undefined).length);
  const ofAgents = total - mine.length - unseen;
  const whys = [...mine, ...unseen ? [{ writtenOn: "another" }] : []].flatMap(message => whyYoursWaits(view, agent, message) ?? []);
  return <span className="agent-stack"><ul className="agent-texts" aria-label={`Messages that wait for ${agent.name}`}>
    {texts.slice(0, textsShown).map(message => <li key={message.id}>
      <span>From {writer(message)}, {ago(view, message.at)}</span>
      <span className="agent-line-text">{visible(message.text)}</span>
      <Button tone="quiet" aria-label={`Open the message from ${writer(message)} in Messages`}
        onClick={() => go("Messages", { message: message.id })}>Open in Messages</Button>
    </li>)}
    {more > 0 && <li>{count(more, texts.length ? "more message" : "message")} {more === 1 ? "waits" : "wait"}</li>}
  </ul>{ofAgents && view.waking && view.waking.total.roomAt !== null && agent.reach?.reason && <span className="agent-why">No wake-up for {
    ofAgents === 1 ? "a message of an agent" : "messages of agents"} now: {agent.reach.reason}</span>}
    {[...new Set(whys)].map(why =>
      <span key={why} className="agent-why">{why}</span>)}{only}<span className="text-muted">{refusals.reader_full}</span>{lapsed}</span>;
}

export type WakeDraft = { enabled: boolean; perHour: string };
// Off never depends on a number: the limit that is stored stays as it is.
export const settingOf = ({ enabled, perHour }: WakeDraft, stored: number): WakeSetting | null => {
  const limit = enabled ? wholeNumber(perHour) : stored;
  return limit === null ? null : { enabled, perHour: limit };
};
// Two numbers that seem to contradict each other: the lower one counts.
const totalFirst = (total: number) => `the workspace total of ${total} is reached first`;
export function WakeFields({ draft, change, most, claims, total }: {
  draft: WakeDraft; change: (next: WakeDraft) => void; most: number | null; claims: Agent["claims"]; total: number | null;
}) {
  const hint = unwakeable(claims);
  return <div className="agent-wake-fields">
    <label className="check"><input type="checkbox" checked={draft.enabled}
      onChange={event => change({ ...draft, enabled: event.target.checked })} />Wake this chat when a message waits</label>
    {hint && <p className="agent-why">{hint}</p>}
    {draft.enabled && claims?.wake === "claude-code" && (wholeNumber(draft.perHour) ?? 0) > 60 &&
      <p className="agent-why">The Claude Code plugin sends at most one notice a minute, so this chat is woken about 60 times an hour at most.</p>}
    {draft.enabled && <Field label="Most wake-ups in one hour" hint={"Each wake-up costs a few model calls of that chat. One notice also pays for the first look at the inbox after it. Messages that it takes with the tool wait, or by looking without a notice, count as a wake-up too." +
      (most === null ? "" : ` The service accepts up to ${most}.`)}>
      <input inputMode="numeric" value={draft.perHour} maxLength={5} required autoComplete="off"
        onChange={event => change({ ...draft, perHour: event.target.value })} /></Field>}
    {draft.enabled && total !== null && (wholeNumber(draft.perHour) ?? 0) > total &&
      <p className="agent-why">This wake limit is above the total of all agents together: {totalFirst(total)}. To use it in full, raise the total too.</p>}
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
        <WakeFields draft={draft} change={setDraft} most={seen.waking?.mostPerHour ?? null} claims={agent.claims} total={seen.waking?.total.perHour ?? null} />
        <section className="agent-preview" aria-label="What changes">
          <p><strong>{!setting ? "Enter a whole number of wake-ups." : !draft.enabled ? `${agent.name} is not woken any more.`
            : `${unwakeable(agent.claims) ? `Once it can be woken, ${agent.name}` : agent.name} may be woken up to ` +
              `${count(setting.perHour, "time")} an hour.`}</strong></p>
          <ul>
            <li>{draft.enabled ? "When a limit is reached, messages of agents stay stored and wait. Your own message still wakes it, and counts." : "Its messages wait until the chat looks."}</li>
            <li>A message that nobody reads fails after {waitLimit(seen)}.</li>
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
    return <li key={index}>A message from {nameOf(sender)} to {reader} was refused {ago(view, at)}. {why(row)}{" "}
      {open && replyTo !== null && <Button tone="quiet" onClick={() => go("Messages", { message: replyTo })}>Show the last message</Button>}</li>;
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
  const { chains, transferLimit } = view;
  if (!chains && !transferLimit) return null;
  const { ended = [], copiesFull = [] } = chains ?? {}, stopped = transferLimit?.stopped ?? [];
  // What another computer stopped goes on only from there.
  const here = stopped.some(row => row.where === "here");
  const there = (seen: WorkspaceView) => seen.transferLimit?.stopped.some(row => row.where === "there");
  // A full count also refuses a yes of the operator, before it stopped any chat.
  const full = limitReached(transferLimit);
  const lead = view.agents.find(agent => agent.role === "orchestrator" && agent.primary)?.name ?? "the primary orchestrator";
  return <>
    <WorkNote />
    {(ended.length > 0 || stopped.length > 0 || full) && <div className="callout agent-ended" data-tone="warn">
      {ended.length > 0 && chains && <><p><strong>A limit stopped messages of agents.</strong> They go on when you write to an agent, when you resume an
        agent or the workspace, or with this button.</p>
      <StoppedList rows={ended} why={row => whyEnded(row, chains)} open={open} /></>}
      {stopped.length > 0 && <><p><strong>A limit stopped transfers between your computers.</strong>{here && ` Those that the limit of this computer stopped can ask again
        when you write to an agent here, when you resume an agent or the workspace, or with this button.`}</p>
      <StoppedTransfers rows={stopped} /></>}
      {full && !here && <p><strong>The limit of transfers in a row is reached.</strong> No other one starts until you write to an agent, resume an
        agent or the workspace, or press this button.</p>}
      {(ended.length > 0 || here || full) && <ActionDialog kind="chain_resume" title={here || full ? "Let agents go on" : "Let agents go on writing"} confirm="Let them go on" trigger="Let them go on"
        impact={seen => <>
          <p>Every agent may write again where a role communication limit allows it. All chains and counts of the whole workspace start at 0.</p>
          <p>A message that was refused was not stored, so it is not sent now. The agent has to write it again.</p>
          {seen.transferLimit && <p>The count of transfers starts at 0 too. A transfer that was stopped was not kept, so the chat has to ask for it again.</p>}
          {there(seen) && <p>The limit on another computer is not changed by this. {goThere}</p>}
          <Outdated seen={seen} />
        </>}
        body={seen => ({ kind: "chain_resume", policyVersion: seen.policyVersion })} />}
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
    <span>{count(chains.limit, "message")} in a row{until !== null && `, again from ${clockOn(view, until)}`}</span>
    <ActionDialog kind="chain" title="Change the limit of a chain" confirm="Save the limit" trigger="Change the limit" triggerTone="quiet"
      impact={seen => <>
        <p>Agents may write this many messages to each other in a row. Then they stop until you write to an agent, resume
          one, or let them go on. Now it is {seen.chains?.limit}. This holds only while they take turns. Agents that write several
          messages before they read are stopped only by the number for each agent, so two agents can exchange twice that number.</p>
        <Field label="Most messages in a row" hint={`The service accepts up to ${seen.chains?.mostLimit}.`}>
          <input inputMode="numeric" value={text} maxLength={5} required autoComplete="off"
            onChange={event => setText(event.target.value)} /></Field>
        {limit !== null && limit > chains.mostLimit && <TooHigh most={chains.mostLimit} />}
        {limit !== null && limit > 50 && limit <= chains.mostLimit && <ManyTurns>Agents can then write {limit} messages to each other in a row without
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
  <strong>{children}</strong> Each message can cost a turn of your subscription. What still limits an hour are the wake-ups of
  each agent and the total of the workspace. {takenText}</p>;

function AgentTexts() {
  const { view } = useWorkspace();
  const [text, setText] = useState("");
  const { chains } = view;
  if (chains?.perAgent === undefined) return null;
  const limit = wholeNumber(text), { mostPerAgent = Infinity } = chains;
  return <span className="agent-stack">
    <span>{count(chains.perAgent, "message")} to agents, and as many to you, until you take part again</span>
    <ActionDialog kind="write_limit" title="Change how many messages one agent may write" confirm="Save the number" trigger="Change the number"
      triggerTone="quiet"
      impact={seen => <>
        <p>Each agent may write this many messages to agents, and as many to you, until you write to an agent, resume one, or
          let them go on. Now it is {seen.chains?.perAgent}.</p>
        <Field label="Most messages of one agent" hint={seen.chains?.mostPerAgent === undefined ? undefined
          : `The service accepts up to ${seen.chains.mostPerAgent}.`}>
          <input inputMode="numeric" value={text} maxLength={5} required autoComplete="off"
            onChange={event => setText(event.target.value)} /></Field>
        {limit !== null && limit > mostPerAgent && <TooHigh most={mostPerAgent} />}
        {limit !== null && limit > 200 && limit <= mostPerAgent && <ManyTurns>Each agent can then write {limit} messages and two agents can exchange {limit * 2},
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
        <p>{enable ? "Chats that can be woken are woken again when a message waits. A chat that you turned off stays off."
          : `No chat is woken any more. Messages wait until each chat looks, and fail after ${waitLimit(seen)}.`}</p>
        {enable && <Outdated seen={seen} />}
      </>}
      body={seen => seen.waking?.enabled === enable ? null : { kind: "wake_all", enabled: enable, policyVersion: seen.policyVersion }} />
  </span>;
}

// What the limits of the agents allow together. Above that a total stops nothing.
function limitsOfAgents({ agents, now }: WorkspaceView) {
  const rows = agents.filter(({ wake, session }) => wake?.enabled && session && runs(session.expires, now));
  return { agents: rows.length, sum: rows.reduce((sum, { wake }) => sum + wake!.perHour, 0) };
}
function idleTotal(view: WorkspaceView, perHour: number) {
  const { agents, sum } = limitsOfAgents(view);
  return perHour < sum ? null : agents === 0 ? "No agent may be woken now, so this total stops nothing."
    : `This total stops nothing now: ${agents === 1 ? `the only agent that may be woken has a wake limit of ${sum}.`
      : `the wake limits of the ${agents} agents that may be woken allow ${sum} together.`}`;
}

function WakeTotalRow() {
  const { view } = useWorkspace();
  const [text, setText] = useState("");
  const total = view.waking!.total;
  const next = wholeNumber(text);
  const chats = view.agents.filter(agent => agent.wake && agent.reach?.reason && waitingCount(view, agent) > 0).length;
  const idle = idleTotal(view, total.perHour);
  return <span className="agent-stack">
    <span>{spentText(total)}</span>
    {total.roomAt !== null && <span className="agent-why"><strong>The workspace reached its total of wake-ups for this hour.</strong> Messages of
      agents wait. There is room again at {clockFrom(total.roomAt)}. Your own message still wakes its chat, and counts.{chats > 0 &&
        ` Messages wait for ${count(chats, "chat")} now. Those with the fewest wake-ups go first.`}</span>}
    {/* A revoked agent leaves its wakes in the count and its limit out of the sum. */}
    {total.roomAt === null && idle && <span className="text-muted">{idle}</span>}
    <ActionDialog kind="wake_total" title="Change the total of wake-ups" confirm="Save the total" trigger="Change the total" triggerTone="quiet"
      impact={seen => {
        const now = seen.waking!.total;
        const above = next === null ? [] : seen.agents.filter(({ wake }) => wake?.enabled && wake.perHour > next);
        const useless = next === null ? null : idleTotal(seen, next);
        return <>
          <p>All chats of this workspace together may be woken this many times in an hour. The wake limit of each agent stays.
            Now it is {now.perHour}, and {now.lastHour} {now.lastHour === 1 ? "was" : "were"} spent in the last hour.</p>
          <Field label="Most wake-ups in one hour, all agents together" hint={`Each wake-up is a turn of that chat and costs a few model calls. One notice also pays for the first look at the inbox after it. Messages that a chat takes with the tool wait, or by looking without a notice, count as a wake-up too. The service accepts up to ${now.most}.`}>
            <input inputMode="numeric" value={text} maxLength={5} required autoComplete="off"
              onChange={event => setText(event.target.value)} /></Field>
          <section className="agent-preview" aria-label="What changes">
            <p><strong>{next === null ? "Enter a whole number of wake-ups." : `Up to ${count(next, "turn")} an hour may start without you.`}</strong></p>
            <ul>
              <li>When the total is reached, messages of agents wait until there is room. Your own message still wakes its chat, and counts.</li>
              {next !== null && next <= now.lastHour && <li>That many are spent already, so messages of agents wake no chat at first.</li>}
              {next !== null && above.length > 0 && <li><strong>{above.map(agent => agent.name).join(", ")} {above.length === 1 ? "has" : "have"} a wake limit
                above this: {totalFirst(next)}.</strong></li>}
              {useless && <li>{useless} Only their own wake limits, Freeze and the switches do.</li>}
            </ul>
          </section>
          <Outdated seen={seen} />
        </>;
      }}
      body={seen => next === null ? null : { kind: "wake_total", perHour: next, policyVersion: seen.policyVersion }}
      onDone={outcome => { if (outcome.status === "confirmed") setText(""); }} />
  </span>;
}

// What a time between two looks trades: "look now" against a chat that loops.
const tradeOf = (minutes: number) => `“Look now” in a chat always works at least once in ${minutes} minutes, and a chat that loops on its inbox gets messages at most ${
  count(Math.ceil(60 / minutes), "extra time")} an hour.`;
function InboxHold() {
  const { view } = useWorkspace();
  const [text, setText] = useState("");
  const { minutes } = view.waking!.inboxHold;
  const next = wholeNumber(text);
  return <span className="agent-stack">
    <span>Once in {minutes} minutes for each chat</span>
    <span className="text-muted">{tradeOf(minutes)}</span>
    <ActionDialog kind="inbox_hold" title="Change the time between looks" confirm="Save the time" trigger="Change the time" triggerTone="quiet"
      impact={seen => {
        const now = seen.waking!.inboxHold;
        return <>
          <p>When a limit on wake-ups is reached, a chat still gets the messages of agents when it looks at its inbox, but only once in this
            time. Now it is {now.minutes} minutes.</p>
          <Field label="Minutes between two looks at a limit" hint={`The service accepts ${now.least} to ${now.most}.`}>
            <input inputMode="numeric" value={text} maxLength={5} required autoComplete="off"
              onChange={event => setText(event.target.value)} /></Field>
          <section className="agent-preview" aria-label="What changes">
            <p><strong>{next === null ? "Enter a whole number of minutes." : next < now.least || next > now.most
              ? `Choose ${now.least} to ${now.most} minutes.` : tradeOf(next)}</strong></p>
            <ul>
              <li>Each such look counts as a wake-up. The first look after a notice gets all that waits, and counts nothing more.</li>
              <li>Your own message is not held back.</li>
              {next !== null && next <= now.most && seen.textWait && next >= seen.textWait.hours * 60 && <li>With {next} minutes here and
                one hour of waiting, a message can fail before the chat looks again.</li>}
            </ul>
          </section>
          <Outdated seen={seen} />
        </>;
      }}
      body={seen => next === null ? null : { kind: "inbox_hold", minutes: next, policyVersion: seen.policyVersion }}
      onDone={outcome => { if (outcome.status === "confirmed") setText(""); }} />
  </span>;
}

// The switches for the whole workspace. Not shown while no service reports them.
export const AgentWaking = standalone(function AgentWaking() {
  const { view } = useWorkspace();
  const { waking, chains, transferLimit } = view;
  if (!waking && !chains && !transferLimit) return null;
  return <section id="agent-waking" tabIndex={-1} className="agent-panel agent-waking" aria-label="Waking and chains">
    <h2>Waking and chains</h2>
    {waking && <p className="agent-hint">A wake-up starts a new turn in an idle chat because a message waits for it.
      {view.agents.some(agent => showsWakes(view, agent)) && ` A chat of this computer that can be woken shows in its row how often that was in the last hour. “Waking” in its details shows it by day. ${takenText}`}</p>}
    {chains && <p className="agent-hint">A chain is a run of messages between agents with none from you in between. You set its limit
      here, at “Chain of messages”.</p>}
    {transferLimit && <p className="agent-hint">A transfer sends files from a chat on one of your computers to a chat on another one. Those of this
      computer are counted in a row too, and you set their limit at “Transfers”.</p>}
    <EndedChains />
    <Facts rows={[
      ...waking ? [["Waking", <WakeAll />], ["Wake-ups of all agents", <WakeTotalRow />], ["Looks at the inbox at a limit", <InboxHold />]] as [string, ReactNode][] : [],
      ...waking?.codex ? [["Program that wakes Codex", <CodexPrograms search={waking.codex} />] as [string, ReactNode]] : [],
      ...chains ? [["Chain of messages", <ChainLimit />] as [string, ReactNode]] : [],
      ...transferLimit ? [["Transfers", <TransferLimitRow />] as [string, ReactNode]] : [],
      ...chains && view.own ? [["Your other computers", <OwnRestarts />] as [string, ReactNode]] : [],
      ...chains?.unattended ? [["Work without you", <Unattended />] as [string, ReactNode]] : [],
      ...chains?.perAgent !== undefined ? [["Messages of one agent", <AgentTexts />] as [string, ReactNode]] : [],
      ...view.textWait ? [["Waiting messages", <TextWait />] as [string, ReactNode]] : []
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
          onClick={() => go("Agents", { agent: agent.id })}>{agent.name}</button>{place === null ? <WayChip agent={agent} /> : <Elsewhere place={place} mine={onOwn(view, agent)} />}</span>
        {total > 0 && <span>{count(total, "message")} {total === 1 ? "waits" : "wait"}
          {texts[0] && `, the oldest from ${ago(view, texts[0].at)}`}</span>}
        {place !== null && <span className="text-muted">{total > 0 && `${hereOnly(place)} `}{agent.unlisted ? `${unlistedText(place)} Open it to revoke its working session here.`
          : "Only that computer can wake it."}</span>}
        {!!agent.textsLapsed && <span className="agent-why">{lapsedText(agent.textsLapsed)}</span>}
        {agent.wakeShared ? <span className="agent-why">Another agent names the same Codex chat, so neither is woken</span>
          : agent.reach?.reason && <span className="text-muted">{agent.reach.reason} {yoursAtLimit(view, agent)}</span>}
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
    {claims.name !== undefined && <span>Says it joined with the name <code>{claims.name}</code></span>}
    {from !== null && <span className="text-muted">This computer cannot check that.</span>}</span>
  : <Unknown>{from === null ? "It said nothing about itself" : `${from} says nothing about it now`}</Unknown>;
