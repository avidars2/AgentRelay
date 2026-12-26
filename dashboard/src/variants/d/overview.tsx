import { ArrowRight } from "lucide-react";
import { useId, useRef, type ReactNode, type RefObject } from "react";
import type { HistoryEntry, Section, TaskView } from "../../contracts";
import { AgentChats } from "../../features/agents";
import { FrozenWork } from "../../features/approvals";
import { useMachineChoice } from "../../features/machines/focus";
import { columnOf, columns, waitingOn } from "../../features/tasks/model";
import { Button, Chip, GivenName, Progress, TaskChip, Unknown } from "../../components/ui";
import { agentStatus } from "../../shared/format";
import { useWorkspace } from "../../shared/workspace";
import { useMark } from "./mark";
import { age, gapText, isTime, trail, viewTime, when, type Change, type Strip } from "./model";
import { Tape } from "./tape";
import { words } from "./words";

const openText: Partial<Record<Section, string>> = {
  Tasks: words.openTask, Approvals: words.review, Agents: words.seeAgent, Machines: words.seeMachine, Messages: words.seeMessage, Files: words.openFiles
};
const stepsShown = 5;
const sides = { since: words.isSince, before: words.isBefore, new: words.isNew };
const timed = { own: (age: string) => age, change: words.lastChange, sent: words.sent, contact: words.lastContact };

// The recorded steps in order. The newest ones matter most, so older ones fold.
export function Trail({ entries }: { entries: HistoryEntry[] }) {
  const steps = trail(entries);
  const hidden = Math.max(0, steps.length - stepsShown);
  return <span className="d-trail">{hidden > 0 && <span>{words.earlierSteps(hidden)}</span>}
    {steps.slice(hidden).map((step, index) => <span key={index}>{step}</span>)}</span>;
}

export function Lines({ entries }: { entries: HistoryEntry[] }) {
  const { nameOf } = useWorkspace();
  const { view } = useMark();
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
  title: string; hint: ReactNode; total?: number | string | null; tone?: "unknown"; heading?: Heading; children: ReactNode;
}) {
  const id = useId();
  return <section className="d-bay" data-tone={tone} aria-labelledby={id}>
    <header><h2 id={id} ref={heading} tabIndex={heading && -1}>{title}{total !== null && <> <span className="d-total">{total}</span></>}</h2><p>{hint}</p></header>
    {children}
  </section>;
}

function StripRow({ strip }: { strip: Strip }) {
  const { connection, go } = useWorkspace();
  const { view } = useMark();
  const machines = useMachineChoice();
  const { side, at, elsewhere } = strip;
  const { task, machine } = strip.target.selection;
  const others = task ? [] : strip.tasks.map(item => item.title);
  if (others.length && elsewhere) others.push(words.elsewhere(elsewhere));
  const { section, selection } = strip.target;
  const open = selection.transfer ? words.seeTransfer : section === "Agents" && !selection.agent ? words.openAgents : openText[section] ?? words.openTask;
  return <li className="d-strip" data-tone={strip.tone} data-side={side ?? undefined}>
    <div className="d-strip-side">
      <span>{at === null || !isTime(at) ? <Unknown>{at === null ? words.timeNotReported : words.timeNotKnown}</Unknown>
        : timed[strip.time](age(view, at, connection.state === "online"))}</span>
      {side && <span className="d-side">{sides[side]}</span>}
    </div>
    <div className="d-strip-main">
      <Chip tone={strip.tone}>{strip.label}</Chip>
      <h3>{strip.title}</h3>
      {strip.given && <GivenName name={strip.given} />}
      {strip.detail && <p>{strip.detail}</p>}
      {others.length > 0 && <p className="d-with">{(strip.shared === "hold" ? words.onHold : words.openWork)(others.join(", "))}</p>}
      {strip.since.length > 0 && trail(strip.since).join() !== strip.label && <div className="d-strip-since">
        <span>{words.afterMark}</span> <Trail entries={strip.since} /></div>}
    </div>
    <Button aria-label={words.openNamed(open, strip.title)} onClick={() => machine ? machines.open(machine)
      : go(strip.target.section, strip.target.selection)}>
      {open} <ArrowRight aria-hidden="true" size={15} /></Button>
  </li>;
}

function ChangeRow({ change: { key, task, title, entries, at } }: { change: Change }) {
  const { connection, go } = useWorkspace();
  const { view } = useMark();
  return <li className="d-change">
    <div className="d-change-top">
      {task ? <button type="button" className="d-link" onClick={() => go("Tasks", { task: task.id })}>{title}</button>
        : <strong>{title}</strong>}
      {task && (task.phase === "running" && !task.hold && task.progress !== null
        ? <Progress value={task.progress} label={words.progressOf(title)} /> : <TaskChip task={task} />)}
      <span className="d-time">{age(view, at, connection.state === "online")}</span>
    </div>
    {!entries.length ? <p className="d-note">{words.noEntry}</p>
    : <details><summary><Trail entries={entries} />
      <span className="sr-only">{words.showEntries(entries.length, title)}</span></summary>
      <Lines entries={entries} /></details>}
    {key === "kind:device" && <p className="d-note">{words.deviceNote}</p>}
  </li>;
}

const quietShown = 7;
function Quiet({ tasks }: { tasks: TaskView[] }) {
  const { go, nameOf, ownerOf } = useWorkspace();
  const { view } = useMark();
  const order = ["working", "checking", "queued", "unsent"];
  const sorted = tasks.toSorted((a, b) => order.indexOf(columnOf(a)) - order.indexOf(columnOf(b)) ||
    (a.priority ?? 4) - (b.priority ?? 4));
  // An owner that cannot go on now is part of the state of its task.
  const held = (task: TaskView) => {
    const owner = view.agents.find(agent => agent.id === task.owner);
    return owner && !["waiting", "working"].includes(owner.state) ? words.ownerState(agentStatus(owner).label.toLowerCase()) : null;
  };
  const why = (task: TaskView) => {
    const waits = waitingOn(view, task).length;
    return waits && columnOf(task) !== "checking" ? words.prerequisites(waits) : columns.find(item => item.id === columnOf(task))!.name;
  };
  if (!sorted.length) return <p className="d-none">{words.noOther}</p>;
  return <>
    <ul className="d-quiet">{sorted.slice(0, quietShown).map(task => <li key={task.id}>
      <button type="button" className="d-link" onClick={() => go("Tasks", { task: task.id })}>{task.title}</button>
      <span className="text-muted">{task.owner ? ownerOf(task.owner) : words.noOwner}</span>
      <div>{task.phase === "running" ? <Progress value={task.progress} label={words.progressOf(task.title)} />
        : <span className="text-muted">{why(task)}</span>}
        {held(task) && <Chip tone="warn">{held(task)}</Chip>}
        {task.overdue && <Chip tone="warn">{words.overdue}</Chip>}</div>
    </li>)}</ul>
    {sorted.length > quietShown && <Button tone="quiet" className="d-more" onClick={() => go("Tasks")}>
      {words.moreTasks(sorted.length - quietShown)}</Button>}
  </>;
}

// The rest of the workspace in a few words, all from the last report.
function Standing() {
  const { view } = useMark();
  const states = new Map<string, number>();
  for (const agent of view.agents) states.set(agentStatus(agent).label, (states.get(agentStatus(agent).label) ?? 0) + 1);
  const paired = view.machines.filter(machine => machine.trust === "paired");
  const unsure = paired.filter(machine => machine.connected === null).length;
  const failed = view.messages.filter(message => message.sender !== "operator" &&
    message.deliveries.some(item => item.state === "failed")).length;
  return <dl className="d-facts">
    <dt>{words.agents}</dt><dd>{states.size ? words.states([...states].map(([label, total]) => `${total} ${label.toLowerCase()}`).join(", ")) : words.none}</dd>
    <dt>{words.machines}</dt><dd>{words.connected(paired.filter(machine => machine.connected).length, paired.length)}
      {unsure > 0 && <>, <Unknown>{words.notKnown(unsure)}</Unknown></>}</dd>
    {failed > 0 && <><dt>{words.messages}</dt><dd>{words.failed(failed)}</dd></>}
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
  const { connection, currentAt, go } = useWorkspace();
  const { view, mark, since, gap, problem, briefing } = useMark();
  const { waits, unknown, changes, shownAbove, rest, unchanged } = briefing;
  const waiting = useRef<HTMLHeadingElement>(null), unsure = useRef<HTMLHeadingElement>(null);
  const { omitted } = view;
  const left = omitted.tasks + omitted.messages > 0;
  const total = since?.length ?? 0;
  const has = (side: Strip["side"]) => [...waits, ...unknown].some(strip => strip.side === side);
  const newer = !!changes?.length || has("since"), appeared = has("new");
  const current = connection.state === "online";
  const whole = gap === null;
  const why = mark && since && gap && gap !== "missing" ? gapText[gap] : null;
  return <div className="d-brief">
    {!current && <p role="status" className="callout" data-tone="unknown">
      <strong>{words.lastView(currentAt === null ? null : viewTime(currentAt))}</strong> {words.lastViewAfter}</p>}
    <div className="d-lede">
      <h1>{waits.length ? <Jump to={waiting}>{words.thingsWait(waits.length, current)}</Jump>
        : words.nothingWaits(current)}{" "}
        {unknown.length > 0 && <Jump to={unsure}><span>{words.thingsUnknown(unknown.length, current)}</span></Jump>}</h1>
      <p>{mark && since ? <>{words.since(when(view.now, mark.at))}{total
        ? <><mark>{words.changes(whole, total)}</mark> {words.recordedIn(total, view.name)}</>
        : (whole ? words.nothingRecorded : words.noChangeLoaded)(view.name)} {!total && (newer ? words.newerBelow : appeared && words.newHere)} {why}</>
        : <Unknown>{problem === null ? words.reading : words.changesUnknown}</Unknown>}</p>
      {left && <p className="d-note">{words.leftOut(omitted.tasks, omitted.messages)}</p>}
    </div>
    <Tape />
    <div className="d-bays">
      <div>
        <Bay title={words.waits} total={waits.length} heading={waiting}
          hint={words.waitsHint}>
          {waits.length ? <ul className="d-strips">{waits.map(strip => <StripRow key={strip.key} strip={strip} />)}</ul>
            : <p className="d-none">{words.emptyList}</p>}
        </Bay>
        <Bay title={words.unknown} total={unknown.length} tone="unknown" heading={unsure}
          hint={words.unknownHint}>
          {unknown.length ? <ul className="d-strips">{unknown.map(strip => <StripRow key={strip.key} strip={strip} />)}</ul>
            : <p className="d-none">{words.emptyList}</p>}
        </Bay>
      </div>
      <div>
        <FrozenWork />
        <Bay title={words.changed} total={changes && words.total(whole, changes.length)}
          hint={words.changedHint}>
          {why && <p className="d-note">{why}</p>}
          {changes === null ? <p className="d-none"><Unknown>{words.changedUnknown}</Unknown></p>
            : changes.length ? <ul className="d-changes">{changes.map(change => <ChangeRow key={change.key} change={change} />)}</ul>
            : <p className="d-none">{!whole ? words.noOtherLoaded
              : total || newer || appeared ? words.noOtherRecorded : words.nothingAfter}</p>}
          {shownAbove > 0 && <p className="d-note">{words.above(shownAbove)}</p>}
          <Button tone="quiet" className="d-more" onClick={() => go("History")}>{words.openHistory}</Button>
        </Bay>
        <Bay title={unchanged ? words.nothingNew : words.otherWork} total={rest.length}
          hint={<>{unchanged ? words.unchanged : !mark || !since ? words.maybeUnknown
            : gap ? words.maybeGap : words.maybeLeftOut} {view.frozen && current && words.frozen}</>}>
          <Quiet tasks={rest} />
        </Bay>
        <AgentChats />
      </div>
      <Bay title={current ? words.workspace : words.workspaceThen} hint={words.asReported}><Standing /></Bay>
    </div>
  </div>;
}
