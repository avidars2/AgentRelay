// The view "Needs you" (#54): what waits for the operator, most pressing first, on one page for a phone. What
// stands on it is worked out in model.ts. Nothing here acts: it opens the dialogs of the full pages.
import { useMemo, useState, type ReactNode } from "react";
import { sections, type Agent, type Message, type Section, type WorkspaceView } from "../contracts";
import { Button } from "../components/ui";
import { GoOnFromAfar } from "../features/agents";
import { AgentActions } from "../features/agents/actions";
import { useDecision } from "../features/approvals/decision";
import { useTaskActions } from "../features/tasks/actions";
import { plainText } from "../shared/plain-text";
import { useWorkspace } from "../shared/workspace";
import { waiting } from "../shell/nav";
import { ItemCard, usePause, useTime } from "./item";
import { compact, compactTitle, type Compact, type Item } from "./model";

export function useCompact() {
  const { view, connection, asOf, currentAt } = useWorkspace(), online = connection.state === "online";
  return useMemo(() => compact(view, { online, asOf, currentAt }), [view, online, asOf, currentAt]);
}

export function NeedsYou() {
  // One dialog of each kind for the whole list, above it, so that it stays when its row goes away.
  const { dialog, ...decision } = useDecision(), task = useTaskActions("list");
  return <>
    <AgentActions><Parts decision={decision} startTask={task.start} /></AgentActions>
    {dialog}{task.dialog}
  </>;
}

function Parts(openers: Pick<Parameters<typeof ItemCard>[0], "decision" | "startTask">) {
  const { connection, go } = useWorkspace(), made = useCompact(), online = connection.state === "online";
  const { frozen, heading, items, limit, messages, olderFailures, paused, leftOut } = made;
  // "Extend" brings its dialog with it. So the row that he last pressed it in stays, out of sight, when its item goes.
  const [held, setHeld] = useState<{ item: Item; agent: Agent }>();
  const [older, setOlder] = useState(false);
  const { view } = useWorkspace();
  const isHeld = (item: Item) => item.alert.key === held?.item.alert.key;
  const rows = held && !items.some(isHeld) ? [...items, held.item] : items;
  const hold = (item: Item) => {
    const agent = view.agents.find(({ id }) => id === item.alert.target.selection.agent);
    if (item.kind === "session over" && agent) setHeld({ item, agent });
  };
  return <>
    {frozen && <section className="callout compact-part" data-tone="warn" aria-labelledby="compact-frozen">
      <h2 id="compact-frozen">Everything {online ? "is" : "was"} frozen</h2>
      <p>{frozenText(frozen)}</p>
      <div className="compact-acts"><Button onClick={() => go("Approvals")}>Open Approvals</Button></div>
    </section>}
    <div className="compact-part">
      {/* Said by itself when it changes, because the page has no bell here. */}
      <h1 aria-live="polite" className={heading ? undefined : "sr-only"}>{heading?.text ?? compactTitle}</h1>
      {heading?.asOf && <p className="text-muted">{heading.asOf}</p>}
      {leftOut && <p>{leftOutText(leftOut)} <Button tone="quiet" onClick={() => go("History")}>Open History</Button></p>}
      {rows.length > 0 && <ul className="compact-items" hidden={!items.length} aria-label="What needs you, most pressing first">{rows.map(item =>
        <li key={item.alert.key} hidden={!items.includes(item)} onClickCapture={() => hold(item)}>
          <ItemCard item={item} held={isHeld(item) ? view.agents.find(({ id }) => id === held!.agent.id) ?? held!.agent : null} {...openers} /></li>)}</ul>}
    </div>
    <Limit limit={limit} />
    {messages.shown.length > 0 && <Part title="Written to you">
      <ul className="compact-items">{messages.shown.map(message => <li key={message.id}><FromAgent message={message} /></li>)}</ul>
      {messages.more > 0 && <p>{messages.more === 1 ? "One more agent has" : `${messages.more} more agents have`} written to you.{" "}
        <Button tone="quiet" onClick={() => go("Messages")}>Open Messages</Button></p>}
    </Part>}
    {olderFailures.length > 0 && <section className="compact-part" aria-label="Failures older than a day">
      <p className="compact-line"><span>{some(olderFailures.length, "failure", "failures")} older than a day</span>
        <Button aria-expanded={older} aria-label={`${older ? "Hide" : "Show"} the failures older than a day`} onClick={() => setOlder(!older)}>{older ? "Hide" : "Show"}</Button></p>
      {older && <ul className="compact-items">{olderFailures.map(alert =>
        <li key={alert.key}><ItemCard item={{ kind: "failed", alert }} held={null} {...openers} /></li>)}</ul>}
    </section>}
    {paused.length > 0 && <ul className="compact-part" aria-label="Paused agents">{paused.map(agent => <Paused key={agent.id} agent={agent} />)}</ul>}
    <Pages />
  </>;
}

const some = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
const frozenText = ({ inFlight, held }: NonNullable<Compact["frozen"]>) =>
  `${inFlight ? `${some(inFlight, "task is", "tasks are")} in flight, not interrupted.` : "No task is in flight."} ${held ? `${some(held, "task is", "tasks are")} held back until you resume.` : "No task is held back."}`;
function leftOutText({ tasks, messages }: WorkspaceView["omitted"]) {
  const parts = [...tasks ? [some(tasks, "older task", "older tasks")] : [], ...messages ? [some(messages, "older message", "older messages")] : []];
  const missing = [...tasks ? ["an old failure"] : [], ...messages ? ["an old message"] : []];
  return `${parts.join(" and ")} ${tasks + messages === 1 ? "is" : "are"} left out of this view, so ${missing.join(" or ")} can be missing here.`;
}

const Part = ({ title, children }: { title: string; children: ReactNode }) =>
  <section className="compact-part" aria-label={title}><h2>{title}</h2>{children}</section>;

// Always drawn, so that its dialog stays when the limit goes away meanwhile.
function Limit({ limit }: { limit: Compact["limit"] }) {
  const { can } = useWorkspace(), { ended, waiting } = limit ?? { ended: 0, waiting: 0 };
  // The button and its sentence say this themselves when they know both numbers.
  const able = can("chain_resume").available;
  const says = ended === null ? "This page does not know whether a limit stopped messages of agents."
    : ended > 0 ? waiting === null || !able ? "A limit stopped messages of agents." : null
    : waiting === null && !able ? "This page does not know how many of your messages wait." : null;
  return <section className="compact-part" aria-label="Limit on messages" hidden={!limit}>
    {says && <p>{says}</p>}
    <div hidden={ended === null && waiting === 0}><GoOnFromAfar /></div>
  </section>;
}

const mostLetters = 240;
function FromAgent({ message }: { message: Message }) {
  const { nameOf, go } = useWorkspace(), time = useTime(), name = nameOf(message.sender);
  // What an agent wrote is data: plain text, and never more than fits on a phone.
  const text = plainText(message.text), letters = [...text], isLong = letters.length > mostLetters;
  const start = letters.slice(0, mostLetters).join("");
  return <>
    <h3>{name}{Number.isFinite(message.at) && <span className="text-muted">, {time(message.at)}</span>}</h3>
    <p className="compact-text">{isLong ? start.slice(0, Math.max(start.lastIndexOf(" "), mostLetters / 2)) : text}</p>
    {isLong && <p className="text-muted">The message goes on in Messages.</p>}
    <div className="compact-acts"><Button aria-label={`Open message from ${name}`} onClick={() => go("Messages", { message: message.id })}>Open message</Button></div>
  </>;
}

function Paused({ agent }: { agent: Agent }) {
  return <li className="compact-line"><span>{agent.name} is paused.</span>{usePause(agent).map(({ label, name, gate, run }) =>
    <Button key={label} gate={gate} aria-label={name} aria-haspopup="dialog" onClick={run}>{label}</Button>)}</li>;
}

// What the number of a page counts there. It is no alarm here: what needs him stands above, and a failed message
// between two agents, for one, is only counted.
const counted: Partial<Record<Section, (n: number) => string>> = {
  Approvals: n => `${n} waiting`, Tasks: n => `${n} on hold or to settle`,
  Messages: n => `${n} failed or not known`, Machines: n => `${n} where another key was shown`
};
// The way out, with the same names and counts as the navigation of the full pages.
function Pages() {
  const { view, go } = useWorkspace();
  return <nav className="compact-part" aria-label="Sections"><h2>All pages</h2>
    <div className="compact-pages">{sections.map(section => {
      const count = waiting(view, section);
      return <button key={section} type="button" className="nav-item" onClick={() => go(section)}><span>{section}</span>
        {count > 0 && <>{" "}<span className="text-muted">{counted[section]?.(count) ?? count}</span></>}</button>;
    })}</div></nav>;
}
