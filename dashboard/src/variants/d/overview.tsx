import { ArrowRight } from "lucide-react";
import { useId, useRef, type ReactNode, type RefObject } from "react";
import type { HistoryEntry, Section, TaskView } from "../../contracts";
import { FrozenWork } from "../../features/approvals";
import { useMachineChoice } from "../../features/machines/focus";
import { columnOf, columns, pendingText, waitingOn } from "../../features/tasks/model";
import { Button, Chip, Progress, TaskChip, Unknown } from "../../components/ui";
import { agentStatus } from "../../shared/format";
import { useWorkspace } from "../../shared/workspace";
import { useMark } from "./mark";
import { age, count, gapText, isTime, least, trail, when, type Change, type Strip } from "./model";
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
    <time dateTime={isTime(entry.at) ? new Date(entry.at).toISOString() : undefined}>{when(view.now, entry.at)}</time>
    <span><b>{nameOf(entry.actor)}</b> {text(entry)}
      {entry.evidence && <small>{entry.evidence}</small>}</span></li>)}</ol>;
}

type Heading = RefObject<HTMLHeadingElement | null>;
function Bay({ title, hint, total = null, tone, heading, children }: {
  title: string; hint: string; total?: number | string | null; tone?: "unknown"; heading?: Heading; children: ReactNode;
}) {
  const id = useId();
  return <section className="d-bay" data-tone={tone} aria-labelledby={id}>
    <header><h2 id={id} ref={heading} tabIndex={heading && -1}>{title}{total !== null && <> <span className="d-total">{total}</span></>}</h2><p>{hint}</p></header>
    {children}
  </section>;
}

function StripRow({ strip }: { strip: Strip }) {
  const { view, go } = useWorkspace();
  const machines = useMachineChoice();
  const { fresh, elsewhere } = strip;
  const { task, machine } = strip.target.selection;
  const others = task ? [] : strip.tasks.map(item => item.title);
  if (others.length && elsewhere) others.push(`${count(elsewhere, "more task")} listed separately`);
  const open = openText[strip.target.section] ?? "Open";
  return <li className="d-strip" data-tone={strip.tone} data-fresh={fresh || undefined}>
    <div className="d-strip-side">
      <span>{strip.at === null ? <Unknown>Time not reported</Unknown>
        : `${strip.contact ? "Last contact " : ""}${age(view, strip.at)}`}</span>
      {fresh !== null && <span className="d-fresh">{fresh ? "Since your mark" : "Before your mark"}</span>}
    </div>
    <div className="d-strip-main">
      <Chip tone={strip.tone}>{strip.label}</Chip>
      <h3>{strip.title}</h3>
      {strip.detail && <p>{strip.detail}</p>}
      {others.length > 0 && <p className="d-with">{strip.shared}: {others.join(", ")}</p>}
      {strip.since.length > 0 && trail(strip.since).join() !== strip.label && <div className="d-strip-since">
        <span>After your mark:</span> <Trail entries={strip.since} /></div>}
    </div>
    <Button aria-label={`${open}: ${strip.title}`} onClick={() => machine ? machines.open(machine)
      : go(strip.target.section, strip.target.selection)}>
      {open} <ArrowRight aria-hidden="true" size={15} /></Button>
  </li>;
}

function ChangeRow({ change: { key, task, title, entries, at } }: { change: Change }) {
  const { view, go } = useWorkspace();
  return <li className="d-change">
    <div className="d-change-top">
      {task ? <button type="button" className="d-link" onClick={() => go("Tasks", { task: task.id })}>{title}</button>
        : <strong>{title}</strong>}
      {task && (task.phase === "running" && !task.hold && task.progress !== null
        ? <Progress value={task.progress} label={`Progress of ${title}`} /> : <TaskChip task={task} />)}
      <span className="d-time">{age(view, at)}</span>
    </div>
    {!entries.length ? <p className="d-note">The view shows something newer than your mark. No entry about it is loaded.</p>
    : <details><summary><Trail entries={entries} />
      <span className="sr-only">Show {count(entries.length, "entry", "entries")} for {title}</span></summary>
      <Lines entries={entries} /></details>}
    {key === "kind:device" && <p className="d-note">These entries name a machine only in words, so they are not
      matched to an item.</p>}
  </li>;
}

const quietShown = 7;
function Quiet({ tasks }: { tasks: TaskView[] }) {
  const { view, go, nameOf } = useWorkspace();
  const order = ["working", "checking", "queued", "unsent"];
  const sorted = tasks.toSorted((a, b) => order.indexOf(columnOf(a)) - order.indexOf(columnOf(b)) ||
    (a.priority ?? 4) - (b.priority ?? 4));
  // An owner that cannot go on now is part of the state of its task.
  const held = (task: TaskView) => {
    const owner = view.agents.find(agent => agent.id === task.owner);
    return owner && !["waiting", "working"].includes(owner.state) ? `Owner: ${agentStatus(owner).label.toLowerCase()}` : null;
  };
  const why = (task: TaskView) => {
    const waits = waitingOn(view, task).length;
    return task.pending ? pendingText[task.pending]
      : columnOf(task) === "checking" ? "Waits for a check"
      : waits ? `Waits for ${count(waits, "prerequisite")}` : columns.find(item => item.id === columnOf(task))!.name;
  };
  if (!sorted.length) return <p className="d-none">No other open task is in this view.</p>;
  return <>
    <ul className="d-quiet">{sorted.slice(0, quietShown).map(task => <li key={task.id}>
      <button type="button" className="d-link" onClick={() => go("Tasks", { task: task.id })}>{task.title}</button>
      <span className="text-muted">{task.owner ? nameOf(task.owner) : "No owner"}</span>
      <div>{task.phase === "running" ? <Progress value={task.progress} label={`Progress of ${task.title}`} />
        : <span className="text-muted">{why(task)}</span>}
        {held(task) && <Chip tone="warn">{held(task)}</Chip>}
        {task.overdue && <Chip tone="warn">Overdue</Chip>}</div>
    </li>)}</ul>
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
  return <dl className="d-facts">
    <dt>Agents</dt><dd>{[...states].map(([label, total]) => `${total} ${label.toLowerCase()}`).join(", ") || "None"}</dd>
    <dt>Machines</dt><dd>{paired.filter(machine => machine.connected).length} of {paired.length} paired connected
      {unsure > 0 && <>, <Unknown>{unsure} not known</Unknown></>}</dd>
    {failed > 0 && <><dt>Messages</dt><dd>{count(failed, "message")} from agents with a failed delivery</dd></>}
  </dl>;
}

// A count that leads to its list, for a list that starts below the fold.
function Jump({ to, children }: { to: Heading; children: ReactNode }) {
  return <button type="button" className="d-jump" onClick={() => {
    to.current?.scrollIntoView?.({ block: "start" });
    to.current?.focus({ preventScroll: true });
  }}>{children}</button>;
}

export function Overview() {
  const { view, connection, go } = useWorkspace();
  const { mark, since, gap, problem, briefing } = useMark();
  const { waits, unknown, changes, shownAbove, rest, unchanged } = briefing;
  const waiting = useRef<HTMLHeadingElement>(null), unsure = useRef<HTMLHeadingElement>(null);
  const { omitted } = view;
  const left = omitted.tasks + omitted.messages > 0;
  const total = since?.length ?? 0;
  const newer = !!changes?.length || [...waits, ...unknown].some(strip => strip.fresh);
  const why = mark && since && gap ? gapText[gap] : null;
  return <div className="d-brief">
    {connection.state !== "online" && <p role="status" className="callout" data-tone="unknown">
      <strong>This is the last view that arrived, from {when(view.now, view.now)}.</strong> What happened after it is
      not known.</p>}
    <div className="d-lede">
      <h1>{waits.length ? <Jump to={waiting}>{count(waits.length, "thing waits", "things wait")} for you.</Jump>
        : "Nothing is reported as waiting for you."}{" "}
        {unknown.length > 0 && <Jump to={unsure}><span>{count(unknown.length, "thing is", "things are")} not known.</span></Jump>}</h1>
      <p>{mark && since ? <>Since {when(view.now, mark.at)}, {total
        ? <><mark>{least(gap)}{count(total, "change")}</mark> {total === 1 ? "was" : "were"} recorded</>
        : gap === null ? "nothing was recorded" : "no change is loaded"} in {view.name}.
        {!total && newer && " The lists below show something newer that has no entry here."} {why}</>
        : <Unknown>{problem === null ? "Reading what changed." : "What changed while you were away is not known."}</Unknown>}</p>
      {left && <p className="d-note">This view leaves out {count(omitted.tasks, "older task")} and{" "}
        {count(omitted.messages, "older message")}, so the counts here do not cover them. Look for them in History.</p>}
    </div>
    <Tape />
    <div className="d-bays">
      <div>
        <Bay title="Waits for you" total={waits.length} heading={waiting}
          hint="Open decisions, failures, interruptions and warnings.">
          {waits.length ? <ul className="d-strips">{waits.map(strip => <StripRow key={strip.key} strip={strip} />)}</ul>
            : <p className="d-none">No decision, failure or interruption is reported as open.</p>}
        </Bay>
        <Bay title="Not known" total={unknown.length} tone="unknown" heading={unsure}
          hint="Not confirmed. Do not count it as done, and check before any retry.">
          {unknown.length ? <ul className="d-strips">{unknown.map(strip => <StripRow key={strip.key} strip={strip} />)}</ul>
            : <p className="d-none">No unknown outcome is reported.</p>}
        </Bay>
      </div>
      <div>
        <FrozenWork />
        <Bay title="Changed since your mark" total={changes && `${least(gap)}${changes.length}`}
          hint="After your mark, and not listed with an item under “Waits for you” or “Not known”.">
          {why && <p className="d-note">{why}</p>}
          {changes === null ? <p className="d-none"><Unknown>Not known. The recorded activity is not available.</Unknown></p>
            : changes.length ? <ul className="d-changes">{changes.map(change => <ChangeRow key={change.key} change={change} />)}</ul>
            : <p className="d-none">{gap !== null ? "No other change is loaded."
              : total || newer ? "No other change is recorded." : "Nothing is recorded after your mark."}</p>}
          {shownAbove > 0 && <p className="d-note">{count(shownAbove, "more change belongs", "more changes belong")} to
            items under “Waits for you” or “Not known” and {shownAbove === 1 ? "is" : "are"} shown there.</p>}
          <Button tone="quiet" className="d-more" onClick={() => go("History")}>Open history</Button>
        </Bay>
        <Bay title={unchanged ? "Nothing new" : "Other open work"} total={rest.length}
          hint={`${unchanged ? "No recorded change since your mark."
            : !mark || !since ? "Whether it changed is not known."
            : gap ? "No change is loaded, but the activity here is not complete, so it can have changed."
            : "No change is loaded, but this view leaves out older work and messages."} ${view.frozen
            ? "New work waits until you resume." : "No decision or failure is reported for it."}`}>
          <Quiet tasks={rest} />
        </Bay>
      </div>
      <Bay title="The workspace now" hint="As last reported."><Standing /></Bay>
    </div>
  </div>;
}
