import { ArrowRight } from "lucide-react";
import { useId, useMemo, type ReactNode } from "react";
import type { HistoryEntry, Section, TaskView } from "../../contracts";
import { FrozenWork } from "../../features/approvals";
import { useAlerts } from "../../features/notifications/bell";
import { columnOf, columns, pendingText, waitingOn } from "../../features/tasks/model";
import { Button, Chip, Progress, TaskChip, Unknown } from "../../components/ui";
import { ago, agentStatus } from "../../shared/format";
import { useWorkspace } from "../../shared/workspace";
import { useMark } from "./mark";
import { brief, count, trail, when, type Change, type Strip } from "./model";
import { Tape } from "./tape";

const openText: Partial<Record<Section, string>> = {
  Tasks: "Open task", Approvals: "Review", Agents: "See agent", Machines: "See machine", Messages: "See message"
};
const stepsShown = 5;

// The recorded steps in order. The newest ones matter most, so older ones fold.
export function Trail({ entries }: { entries: HistoryEntry[] }) {
  const steps = trail(entries);
  const hidden = Math.max(0, steps.length - stepsShown);
  return <span className="d-trail">{hidden > 0 && <span>{hidden} earlier</span>}
    {steps.slice(hidden).map((step, index) => <span key={index}>{step}</span>)}</span>;
}

export function Lines({ entries }: { entries: HistoryEntry[] }) {
  const { view, nameOf } = useWorkspace();
  // Many summaries already start with who did it.
  const text = ({ actor, summary }: HistoryEntry) => summary.startsWith(nameOf(actor) + " ")
    ? summary.slice(nameOf(actor).length + 1) : summary;
  return <ol className="d-lines">{entries.map(entry => <li key={entry.id}>
    <time dateTime={new Date(entry.at).toISOString()}>{when(view.now, entry.at)}</time>
    <span><b>{nameOf(entry.actor)}</b> {text(entry)}
      {entry.evidence && <small>{entry.evidence}</small>}</span></li>)}</ol>;
}

function Bay({ title, hint, total, tone, children }: {
  title: string; hint: string; total: number | null; tone?: "unknown"; children: ReactNode;
}) {
  const id = useId();
  return <section className="d-bay" data-tone={tone} aria-labelledby={id}>
    <header><h2 id={id}>{title}{total !== null && <> <span className="d-total">{total}</span></>}</h2><p>{hint}</p></header>
    {children}
  </section>;
}

function StripRow({ strip }: { strip: Strip }) {
  const { view, go } = useWorkspace();
  const { mark } = useMark();
  const fresh = mark && strip.at !== null ? strip.at > mark.at : null;
  const others = strip.target.selection.task ? [] : strip.tasks;
  const open = openText[strip.target.section] ?? "Open";
  return <li className="d-strip" data-tone={strip.tone} data-fresh={fresh || undefined}>
    <div className="d-strip-side">
      <span>{strip.at === null ? <Unknown>Time not reported</Unknown> : ago(view, strip.at)}</span>
      {fresh !== null && <span className="d-fresh">{fresh ? "Since your mark" : "Before your mark"}</span>}
    </div>
    <div className="d-strip-main">
      <Chip tone={strip.tone}>{strip.label}</Chip>
      <h3>{strip.title}</h3>
      {strip.detail && <p>{strip.detail}</p>}
      {others.length > 0 && <p className="d-with">{strip.shared}: {others.map(task => task.title).join(", ")}</p>}
      {strip.since.length > 0 && trail(strip.since).join() !== strip.label && <div className="d-strip-since">
        <span>After your mark:</span> <Trail entries={strip.since} /></div>}
    </div>
    <Button aria-label={`${open}: ${strip.title}`} onClick={() => go(strip.target.section, strip.target.selection)}>
      {open} <ArrowRight aria-hidden="true" size={15} /></Button>
  </li>;
}

function ChangeRow({ change: { task, title, entries } }: { change: Change }) {
  const { view, go } = useWorkspace();
  return <li className="d-change">
    <div className="d-change-top">
      {task ? <button type="button" className="d-link" onClick={() => go("Tasks", { task: task.id })}>{title}</button>
        : <strong>{title}</strong>}
      {task && (task.phase === "running" && !task.hold && task.progress !== null
        ? <Progress value={task.progress} label={`Progress of ${title}`} /> : <TaskChip task={task} />)}
      <span className="d-time">{ago(view, entries[0]!.at)}</span>
    </div>
    <details><summary><Trail entries={entries} />
      <span className="sr-only">Show {count(entries.length, "entry", "entries")} for {title}</span></summary>
      <Lines entries={entries} /></details>
  </li>;
}

const quietShown = 7;
function Quiet({ tasks }: { tasks: TaskView[] }) {
  const { view, go, nameOf } = useWorkspace();
  const order = ["working", "checking", "queued", "unsent"];
  const sorted = tasks.toSorted((a, b) => order.indexOf(columnOf(a)) - order.indexOf(columnOf(b)) ||
    (a.priority ?? 4) - (b.priority ?? 4));
  const why = (task: TaskView) => {
    const waits = waitingOn(view, task).length;
    return task.pending ? pendingText[task.pending]
      : columnOf(task) === "checking" ? "Waits for a check"
      : waits ? `Waits for ${count(waits, "prerequisite")}` : columns.find(item => item.id === columnOf(task))!.name;
  };
  if (!sorted.length) return <p className="d-none">No other open task.</p>;
  return <>
    <ul className="d-quiet">{sorted.slice(0, quietShown).map(task => <li key={task.id}>
      <button type="button" className="d-link" onClick={() => go("Tasks", { task: task.id })}>{task.title}</button>
      <span className="text-muted">{task.owner ? nameOf(task.owner) : "No owner"}</span>
      <div>{task.phase === "running" ? <Progress value={task.progress} label={`Progress of ${task.title}`} />
        : <span className="text-muted">{why(task)}</span>}
        {task.overdue && <Chip tone="warn">Overdue</Chip>}</div>
    </li>)}</ul>
    {sorted.some(task => task.overdue) && <p className="d-note">Overdue: no change for longer than the task allows.</p>}
    {sorted.length > quietShown && <Button tone="quiet" className="d-more" onClick={() => go("Tasks")}>
      {sorted.length - quietShown} more in Tasks</Button>}
  </>;
}

// The rest of the workspace in a few words, all from the last report.
function Standing() {
  const { view } = useWorkspace();
  const states = new Map<string, number>();
  for (const agent of view.agents) states.set(agentStatus(agent).label, (states.get(agentStatus(agent).label) ?? 0) + 1);
  const paired = view.machines.filter(machine => machine.trust === "paired");
  const unsure = paired.filter(machine => machine.connected === null).length;
  const failed = view.messages.filter(message => message.sender !== "operator" &&
    message.deliveries.some(item => item.state === "failed")).length;
  const { omitted } = view;
  return <dl className="d-facts">
    <dt>Agents</dt><dd>{[...states].map(([label, total]) => `${total} ${label.toLowerCase()}`).join(", ") || "None"}</dd>
    <dt>Machines</dt><dd>{paired.filter(machine => machine.connected).length} of {paired.length} paired connected
      {unsure > 0 && <>, <Unknown>{unsure} not known</Unknown></>}</dd>
    {failed > 0 && <><dt>Messages</dt><dd>{count(failed, "message")} between agents did not arrive everywhere.
      The sender can repeat {failed === 1 ? "it" : "them"}.</dd></>}
    {omitted.tasks + omitted.messages > 0 && <><dt>Left out</dt><dd>{count(omitted.tasks, "older task")} and
      {" "}{count(omitted.messages, "older message")}. History has them.</dd></>}
  </dl>;
}

export function Overview() {
  const { view, connection, go } = useWorkspace();
  const { alerts } = useAlerts();
  const { mark, since, complete, old, problem } = useMark();
  const { waits, unknown, changes, shownAbove, quiet } = useMemo(() => brief(view, alerts, since), [view, alerts, since]);
  const total = since?.length ?? 0;
  return <div className="d-brief">
    {connection.state !== "online" && <p role="status" className="callout" data-tone="unknown">
      <strong>This is the last view that arrived, from {when(view.now, view.now)}.</strong> What happened after it is
      not known.</p>}
    <div className="d-lede">
      <h1>{waits.length ? `${count(waits.length, "thing waits", "things wait")} for you.` : "Nothing is recorded as waiting for you."}{" "}
        {unknown.length > 0 && <span>{count(unknown.length, "thing is", "things are")} not known.</span>}</h1>
      <p>{mark && since ? <>Since {when(view.now, mark.at)}, {total === 0 ? "nothing was" : <>
        <mark>{complete ? "" : "at least "}{count(total, "change")}</mark> {total === 1 ? "was" : "were"}</>} recorded
        in {view.name}.</>
        : <Unknown>{problem === null ? "Reading what changed." : "What changed while you were away is not known."}</Unknown>}</p>
    </div>
    <Tape />
    <div className="d-bays">
      <div>
        <Bay title="Waits for you" total={waits.length} hint="Open decisions, failures and interruptions, most pressing first.">
          {waits.length ? <ul className="d-strips">{waits.map(strip => <StripRow key={strip.key} strip={strip} />)}</ul>
            : <p className="d-none">No decision, failure or interruption is open.</p>}
        </Bay>
        <Bay title="Not known" total={unknown.length} tone="unknown"
          hint="It may have happened, or not. Do not count it as done, and check before any retry.">
          {unknown.length ? <ul className="d-strips">{unknown.map(strip => <StripRow key={strip.key} strip={strip} />)}</ul>
            : <p className="d-none">No unknown outcome is reported.</p>}
        </Bay>
      </div>
      <div>
        <FrozenWork />
        <Bay title="Changed since your mark" total={changes && changes.length}
          hint="It asks nothing of you now.">
          {old && <p className="d-note">This list was loaded earlier and may be old.</p>}
          {changes === null ? <p className="d-none"><Unknown>Not known. The recorded activity is not available.</Unknown></p>
            : changes.length ? <ul className="d-changes">{changes.map(change => <ChangeRow key={change.key} change={change} />)}</ul>
            : <p className="d-none">{total ? "Nothing else changed." : "Nothing is recorded after your mark."}</p>}
          {shownAbove > 0 && <p className="d-note">{count(shownAbove, "more change belongs", "more changes belong")} to
            items under “Waits for you” or “Not known” and {shownAbove === 1 ? "is" : "are"} shown there.</p>}
          <Button tone="quiet" className="d-more" onClick={() => go("History")}>Open history</Button>
        </Bay>
        <Bay title={changes ? "Nothing new" : "Asks nothing of you"} total={quiet.length}
          hint={`${changes ? "No recorded change since your mark. " : ""}As last reported, ${view.frozen
            ? "new work waits until you resume." : "this goes on or waits its turn without you."}`}>
          <Quiet tasks={quiet} />
          <Standing />
        </Bay>
      </div>
    </div>
  </div>;
}
