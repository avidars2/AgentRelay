import { useState, type ReactNode } from "react";
import type { Agent, WakeSetting } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Button, Chip, Facts, Field, Unknown } from "../../components/ui";
import { ago } from "../../shared/format";
import { useWorkspace } from "../../shared/workspace";
import { standalone, useAgentActions, type FlowOf } from "./actions";
import { capital, count, findAgent } from "./model";
import { Gone, Outdated } from "./parts";
import { codexNote, saysItIs, waitingCount, waitingTexts, wakeLines, wayText, wholeNumber } from "./reach";

export const WayChip = ({ agent }: { agent: Agent }) => agent.reach
  ? <Chip tone={agent.reach.way.startsWith("wakes") ? "ok" : "neutral"}>{capital(agent.reach.way)}</Chip>
  : <Unknown>Way not reported</Unknown>;

// How a waiting text reaches this agent now, and why nothing can wake it.
export function ReachFacts({ agent }: { agent: Agent }) {
  const { reach, claims } = agent;
  return <span className="agent-stack">
    <WayChip agent={agent} />
    {reach && <span className="text-muted">{wayText[reach.way]}</span>}
    {reach?.reason && <span className="agent-why">Cannot be woken: {reach.reason}</span>}
    {reach && claims?.wake === "codex" && <span className="text-muted">{codexNote}</span>}
  </span>;
}

export function WakeFacts({ agent }: { agent: Agent }) {
  const { can } = useWorkspace();
  const { start } = useAgentActions();
  const { wake, wakes } = agent;
  const lines = wakeLines(wakes?.days ?? []);
  return <span className="agent-stack">
    {wake && <><span>{wake.enabled ? `On, up to ${count(wake.perHour, "wake")} an hour` : "Off for this agent"}</span>
      <Button tone="quiet" gate={can("wake")} aria-haspopup="dialog"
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
export function WaitingTexts({ agent }: { agent: Agent }) {
  const { view, go, nameOf } = useWorkspace();
  const texts = waitingTexts(view, agent.id);
  const total = waitingCount(view, agent);
  if (!total) return <span>None</span>;
  const more = total - Math.min(texts.length, textsShown);
  return <ul className="agent-texts" aria-label={`Texts that wait for ${agent.name}`}>
    {texts.slice(0, textsShown).map(message => <li key={message.id}>
      <span>From {message.sender === "operator" ? "you" : nameOf(message.sender)}, {ago(view, message.at)}</span>
      <span className="agent-line-text">{message.text}</span>
      <Button tone="quiet" aria-label={`Open the text from ${message.sender === "operator" ? "you" : nameOf(message.sender)} in Messages`}
        onClick={() => go("Messages", { message: message.id })}>Open in Messages</Button>
    </li>)}
    {more > 0 && <li>{count(more, "more text")} {more === 1 ? "waits" : "wait"}</li>}
  </ul>;
}

export type WakeDraft = { enabled: boolean; perHour: string };
export const settingOf = ({ enabled, perHour }: WakeDraft): WakeSetting | null => {
  const limit = wholeNumber(perHour);
  return limit === null ? null : { enabled, perHour: limit };
};
export function WakeFields({ draft, change, most }: {
  draft: WakeDraft; change: (next: WakeDraft) => void; most: number | null;
}) {
  return <div className="agent-wake-fields">
    <label className="check"><input type="checkbox" checked={draft.enabled}
      onChange={event => change({ ...draft, enabled: event.target.checked })} />Wake this chat when a text waits</label>
    <Field label="Most wakes in one hour" hint={"Each wake costs a few model calls of that chat." +
      (most === null ? "" : ` The service accepts up to ${most}.`)}>
      <input inputMode="numeric" value={draft.perHour} maxLength={5} required autoComplete="off"
        onChange={event => change({ ...draft, perHour: event.target.value })} /></Field>
  </div>;
}

export function WakeFlow({ action, ...flow }: FlowOf<"wake">) {
  const { view } = useWorkspace();
  const now = findAgent(view, action.agentId)?.wake;
  const [draft, setDraft] = useState<WakeDraft>({ enabled: now?.enabled ?? true, perHour: String(now?.perHour ?? "") });
  const setting = settingOf(draft);
  const name = findAgent(view, action.agentId)?.name ?? "this agent";
  return <ActionDialog kind="wake" title={`Change waking of ${name}`} confirm="Save waking" {...flow}
    impact={seen => {
      const agent = findAgent(seen, action.agentId);
      if (!agent?.wake) return <Gone />;
      return <>
        <WakeFields draft={draft} change={setDraft} most={seen.waking?.mostPerHour ?? null} />
        <section className="agent-preview" aria-label="What changes">
          <p><strong>{!setting ? "Enter a whole number of wakes." : draft.enabled
            ? `${agent.name} may be woken up to ${count(setting.perHour, "time")} an hour.`
            : `${agent.name} is not woken any more.`}</strong></p>
          <ul>
            <li>{draft.enabled ? "A text that waits longer because of the limit stays stored." : "Its texts wait until the chat looks."}</li>
            <li>A text that nobody reads fails after two hours.</li>
            {draft.enabled && seen.waking && !seen.waking.enabled && <li>Waking is off for the whole workspace, so it is not woken before you turn that on.</li>}
          </ul>
        </section>
        <Outdated seen={seen} />
      </>;
    }}
    body={seen => {
      const agent = findAgent(seen, action.agentId);
      return agent?.wake && setting ? { kind: "wake", agentId: agent.id, ...setting, policyVersion: seen.policyVersion } : null;
    }} />;
}

// Texts between agents that the limit of a chain stopped.
export function EndedChains({ open = true }: { open?: boolean }) {
  const { view, go, nameOf } = useWorkspace();
  const ended = view.chains?.ended ?? [];
  if (!ended.length) return null;
  return <div className="callout" data-tone="warn" role="status">
    <strong>{count(ended.length, "chain")} of texts between agents ended.</strong> They reached the limit
    of {view.chains!.limit}. Any action of yours here starts all chains again, for example an answer.
    <ul className="agent-plain">{ended.map(({ sender, to, at, replyTo }) => <li key={`${sender} ${at}`}>
      A text from {nameOf(sender)} to {to.kind === "agent" ? nameOf(to.id) : to.kind === "role" ? `the ${to.role} role`
        : to.ids.map(nameOf).join(", ")} was refused {ago(view, at)}.{" "}
      {open && replyTo !== null && <Button tone="quiet" onClick={() => go("Messages", { message: replyTo })}>Show the last text</Button>}
    </li>)}</ul>
  </div>;
}

function ChainLimit() {
  const { view } = useWorkspace();
  const [text, setText] = useState("");
  const { chains } = view;
  if (!chains) return null;
  const limit = wholeNumber(text);
  return <span className="agent-stack">
    <span>{count(chains.limit, "text")} in a row</span>
    <ActionDialog kind="chain" title="Change the limit of a chain" confirm="Save the limit" trigger="Change the limit" triggerTone="quiet"
      impact={seen => <>
        <p>Agents may write this many texts to each other in a row. Then they need an action of yours. Now
          it is {seen.chains?.limit}.</p>
        <Field label="Most texts in a row" hint={`The service accepts up to ${seen.chains?.mostLimit}.`}>
          <input inputMode="numeric" value={text} maxLength={5} required autoComplete="off"
            onChange={event => setText(event.target.value)} /></Field>
        <Outdated seen={seen} />
      </>}
      body={seen => limit === null ? null : { kind: "chain", limit, policyVersion: seen.policyVersion }}
      onDone={outcome => { if (outcome.status === "confirmed") setText(""); }} />
  </span>;
}

// The switches for the whole workspace. Not shown while no service reports them.
export const AgentWaking = standalone(function AgentWaking() {
  const { view } = useWorkspace();
  const { waking, chains } = view;
  if (!waking && !chains) return null;
  const on = !!waking?.enabled;
  return <section className="agent-panel agent-waking" aria-label="Waking and chains">
    <h2>Waking and chains</h2>
    <EndedChains />
    <Facts rows={[
      ...waking ? [["Waking", <span className="agent-stack">
        <span>{on ? "On for the whole workspace" : "Off for the whole workspace"}</span>
        <ActionDialog kind="wake_all" title={on ? "Turn waking off for all" : "Turn waking on for all"}
          confirm={on ? "Turn waking off" : "Turn waking on"} trigger={on ? "Turn waking off for all" : "Turn waking on for all"}
          triggerTone="quiet" impact={seen => <>
            <p>{on ? "No chat is woken any more. Texts wait until each chat looks, and fail after two hours."
              : "Chats that can be woken are woken again when a text waits. A chat that you turned off stays off."}</p>
            <Outdated seen={seen} />
          </>}
          body={seen => ({ kind: "wake_all", enabled: !on, policyVersion: seen.policyVersion })} />
      </span>] as [string, ReactNode]] : [],
      ...chains ? [["Chain of texts", <ChainLimit />] as [string, ReactNode]] : []
    ]} />
  </section>;
});

// For an overview: each chat that joined, how text reaches it and what waits.
export function AgentChats() {
  const { view, go } = useWorkspace();
  const chats = view.agents.filter(agent => agent.claims || agent.wake);
  if (!chats.length) return null;
  return <section className="agent-chats" aria-label="Chats that joined">
    <h2>Chats that joined</h2>
    <EndedChains open={false} />
    <ul>{chats.map(agent => {
      const texts = waitingTexts(view, agent.id), total = waitingCount(view, agent);
      return <li key={agent.id}>
        <span className="agent-row"><button type="button" className="agent-link"
          onClick={() => go("Agents", { agent: agent.id })}>{agent.name}</button><WayChip agent={agent} /></span>
        {total > 0 && <span>{count(total, "text")} {total === 1 ? "waits" : "wait"}
          {texts[0] && `, the oldest from ${ago(view, texts[0].at)}`}</span>}
        {agent.reach?.reason && <span className="text-muted">{agent.reach.reason}</span>}
      </li>;
    })}</ul>
  </section>;
}

export const ClaimFacts = ({ claims }: { claims: Agent["claims"] }) => claims
  ? <span className="agent-stack"><span>{saysItIs(claims)}</span>
    {claims.folder === null ? <Unknown>Folder not said</Unknown>
      : <span>Says it works in <code>{claims.folder}</code></span>}</span>
  : <Unknown>It said nothing about itself</Unknown>;
