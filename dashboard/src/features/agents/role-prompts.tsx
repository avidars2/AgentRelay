import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { roles, type Agent, type Role, type RolePrompt, type WorkspaceView } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Button, Chip, Empty, Facts, Field } from "../../components/ui";
import { elsewhere } from "../../shared/elsewhere";
import { everyOf, promptKey, reminderKey, stored, type Often, type PromptDraft, type ReminderDraft } from "../../shared/role-prompt-drafts";
import { defaultPrompts, defaultReminder, promptProblem, tidyPrompt } from "../../shared/role-prompts";
import { plainText } from "../../shared/plain-text";
import { canCompare, textChanges } from "../../shared/text-changes";
import { AtMachine } from "../../components/at-machine";
import { useDraft, useWorkspace } from "../../shared/workspace";
import { capital, hasActiveSession } from "./model";

const rowOf = (view: WorkspaceView, role: Role) => view.rolePrompts?.prompts.find(row => row.role === role);
const number = (value: number) => value.toLocaleString("en-US");
const often = (every: number | null) => every === null ? "Off" : every === 1 ? "With every message" : `Once in ${number(every)} messages`;

// Set by a link from another place. The panel opens that prompt, moves there and clears it.
const useAsked = () => useDraft<Role | null>("role-prompt.show", null);

// Leads to the role prompt of one role. Nothing while the service has none.
export function RolePromptLink({ role, children }: { role: Role; children?: ReactNode }) {
  const { view, go } = useWorkspace();
  const [, ask] = useAsked();
  if (!rowOf(view, role)) return null;
  return <button type="button" className="agent-link" aria-label={children ? undefined : `Role prompt of the ${role}`}
    onClick={() => { ask(role); go("Agents"); }}>{children ?? "Role prompt"}</button>;
}

// Which role prompt this agent gets. Only a chat that joined gets one.
export function promptOf(view: WorkspaceView, agent: Agent): ReactNode {
  const place = elsewhere(view, agent);
  if (!view.rolePrompts) return null;
  if (place !== null) return <span className="text-muted">It gets its role prompt from {place}, not from here.</span>;
  return agent.kind === "client" && <RolePromptLink role={agent.role}>Read its role prompt</RolePromptLink>;
}

// The button goes with what it discards, so the keyboard moves to the first field.
function Discard({ children, onDiscard }: { children: string; onDiscard: () => void }) {
  return <Button tone="quiet" onClick={event => {
    event.currentTarget.closest("form")?.querySelector<HTMLElement>("textarea, input")?.focus();
    onDiscard();
  }}>{children}</Button>;
}
const Since = ({ what, children }: { what: string; children: ReactNode }) => <p className="callout" data-tone="warn">
  <strong>The {what} changed since you began.</strong> {children}</p>;

// Said when the row or the access rules are newer than what the dialog shows.
// acted: this dialog sent its action, so the change may be its own.
function Outdated({ seen, role, acted, kept = false }: { seen: WorkspaceView; role: Role; acted: boolean; kept?: boolean }) {
  const { view } = useWorkspace();
  const row = rowOf(view, role)?.version !== rowOf(seen, role)?.version;
  if (acted || !row && view.policyVersion === seen.policyVersion) return null;
  return <p className="callout" data-tone="warn" role="status">
    <strong>{row ? `The role prompt or the reminder of the ${role}` : "The access rules"} changed after you opened this.</strong> The
    service refuses a change that is built on the older state. Close this and open it again.{kept && " What you wrote stays."}
  </p>;
}

// Which chats a change is for, and when it reaches them.
function Heard({ seen, role, reminder = false }: { seen: WorkspaceView; role: Role; reminder?: boolean }) {
  const chats = seen.agents.filter(agent => agent.role === role && agent.kind === "client" && hasActiveSession(seen, agent));
  const names = chats.map(agent => agent.name).join(", ");
  return <>
    <li>{!chats.length ? `No ${role} that joined here through a connector has a working session now. It holds for the next one.`
      : reminder ? <>It holds for the next messages that are handed to <strong>{names}</strong>.</>
      : <><strong>{names}</strong> {chats.length === 1 ? "hears of it when it next checks its status, looks at its inbox or waits for messages"
        : "hear of it when they next check their status, look at their inbox or wait for messages"}. Until then the old one
        holds.</>}</li>
    {seen.frozen && <li>Everything is frozen. You can change this now. No message is handed over until you resume.{!reminder && " Until then a chat hears of it only when it checks its status."}</li>}
  </>;
}

function Changes({ before, after }: { before: string; after: string }) {
  if (before === after) return <p>The text stays as it is.</p>;
  if (!canCompare(before, after)) return <p>The changes are not listed, because one of the two texts is too long or has too many lines.</p>;
  const { changes, same } = textChanges(before, after);
  if (!changes.length) return <p>Only spaces or empty lines change.</p>;
  return <>
    <ul className="agent-diff" aria-label="Changed lines">{changes.map(({ kind, text }, index) => <li key={index} data-kind={kind}>
      <span className="agent-diff-kind">{kind === "removed" ? "Removed" : "Added"}</span>{" "}
      {kind === "removed" ? <del>{plainText(text)}</del> : <ins>{plainText(text)}</ins>}</li>)}</ul>
    <p className="text-muted">{same === 0 ? "No line stays as it is." : same === 1 ? "1 line stays as it is." : `${same} lines stay as they are.`}</p>
  </>;
}

// A text with its length and what is wrong with it, while it is written.
function TextField({ what, label, value, most, rows, onChange }: {
  what: "role prompt" | "reminder"; label: string; value: string; most: number; rows: number; onChange: (text: string) => void;
}) {
  const id = useId();
  const problem = promptProblem(what, value);
  return <div className="agent-write">
    <Field label={label}><textarea rows={rows} value={value} required aria-invalid={problem !== null}
      aria-describedby={`${id}-count ${id}-problem`} onChange={event => onChange(event.target.value)} /></Field>
    <p id={`${id}-count`} className="text-muted tabular-nums">{number(tidyPrompt(value).length)} of {number(most)} characters</p>
    <p id={`${id}-problem`} role="status" className="agent-why">{problem}</p>
  </div>;
}

const unsavedPrompt = (row: RolePrompt, draft: PromptDraft | null) =>
  !!draft && !draft.saved && tidyPrompt(draft.text) !== row.prompt;

function EditPrompt({ row: current }: { row: RolePrompt }) {
  const { role } = current;
  const { can } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useDraft<PromptDraft | null>(promptKey(role), null);
  // Not while it is open, or the field would change under the operator.
  const over = !open && draft !== null && !unsavedPrompt(current, draft);
  useEffect(() => { if (over) setDraft(undefined); }, [over]);
  return <>
    <Button aria-haspopup="dialog" aria-label={`Edit the role prompt of the ${role}`} told="group" gate={can("role_prompt")}
      onClick={() => setOpen(true)}>Edit the role prompt</Button>
    <ActionDialog kind="role_prompt" title={`Edit the role prompt of the ${role}`} confirm="Save the role prompt" leave="Close"
      open={open} onOpenChange={setOpen}
      impact={(seen, acted) => {
        const row = rowOf(seen, role);
        if (!row) return <NoPrompts />;
        const text = draft?.text ?? row.prompt;
        const tidy = tidyPrompt(text);
        return <div className="agent-prompt-edit">
          {draft && draft.base !== row.prompt && unsavedPrompt(row, draft) && !acted && <Since what="role prompt">Below, your text is
            compared with the one that holds now.</Since>}
          <TextField what="role prompt" label="Role prompt" value={text} most={seen.rolePrompts!.bounds.prompt} rows={14}
            onChange={next => setDraft({ text: next, base: draft?.base ?? row.prompt })} />
          <section className="agent-preview" aria-label="What changes">
            <h3>What changes</h3>
            {tidy && <Changes before={row.prompt} after={tidy} />}
            <ul><Heard seen={seen} role={role} />
              <li>It changes no tier and no role communication limit.</li></ul>
          </section>
          {text !== row.prompt && <Discard onDiscard={() => setDraft(undefined)}>Discard what I wrote</Discard>}
          <Outdated seen={seen} role={role} acted={acted} kept={draft !== null} />
        </div>;
      }}
      body={seen => {
        const row = rowOf(seen, role);
        const text = tidyPrompt(draft?.text ?? "");
        if (!row || !draft || text === row.prompt || promptProblem("role prompt", text)) return null;
        // Also when it is the default, which the service sees by itself. Null comes only from the dialog that restores
        // it, so the answer to this one is known as the save of this text.
        return { kind: "role_prompt", role, promptVersion: row.version, prompt: text, policyVersion: seen.policyVersion };
      }} />
  </>;
}

function RestorePrompt({ row }: { row: RolePrompt }) {
  const { can } = useWorkspace();
  const { role } = row;
  const [open, setOpen] = useState(false);
  const able = can("role_prompt");
  return <>
    <Button aria-haspopup="dialog" aria-label={`Restore the default role prompt of the ${role}`} onClick={() => setOpen(true)}
      told="group" gate={able.available && row.promptIsDefault ? { available: false, reason: "This is the default role prompt." } : able}>
      Restore the default</Button>
    <ActionDialog kind="role_prompt" title={`Restore the default role prompt of the ${role}`} confirm="Restore the default"
      open={open} onOpenChange={setOpen}
      impact={(seen, acted) => {
        const now = rowOf(seen, role);
        if (!now) return <NoPrompts />;
        if (now.promptIsDefault) return <p>The {role} has the default role prompt already. Nothing would change.</p>;
        return <div className="agent-prompt-edit">
          <p>The text you wrote is replaced and is not kept. Copy it first if you want to use it again.</p>
          <section className="agent-preview" aria-label="What changes">
            <h3>What changes</h3>
            <Changes before={now.prompt} after={defaultPrompts[role]} />
            <ul><Heard seen={seen} role={role} />
              <li>If an update of AgentRelay brings another default, this role gets it.</li></ul>
          </section>
          <Outdated seen={seen} role={role} acted={acted} />
        </div>;
      }}
      body={seen => {
        const now = rowOf(seen, role);
        return !now || now.promptIsDefault ? null
          : { kind: "role_prompt", role, promptVersion: now.version, prompt: null, policyVersion: seen.policyVersion };
      }} />
  </>;
}

// What the draft asks for. every: undefined while the number cannot be saved. rejected: the
// new text cannot be saved. Off then goes without it, so no text stands in its way.
function wanted(row: RolePrompt, draft: ReminderDraft | null, most: number) {
  const now = { ...stored(row), ...draft };
  const number = everyOf(now.mode, now.every);
  const every = number === undefined || number !== null && number > most ? undefined : number;
  const tidy = tidyPrompt(now.text);
  const rejected = tidy !== row.reminder && promptProblem("reminder", now.text) !== null;
  const text = rejected ? row.reminder : tidy;
  const same = every === row.every && text === row.reminder;
  return { now, every, text, rejected, same, ready: every !== undefined && !same && (!rejected || every === null),
    unsaved: !draft?.saved && (!same || rejected) };
}

function EditReminder({ row: current }: { row: RolePrompt }) {
  const { role } = current;
  const { view, can } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useDraft<ReminderDraft | null>(reminderKey(role), null);
  const over = !open && draft !== null && !wanted(current, draft, view.rolePrompts!.bounds.mostEvery).unsaved;
  useEffect(() => { if (over) setDraft(undefined); }, [over]);
  const group = useId();
  return <>
    <Button aria-haspopup="dialog" aria-label={`Change the reminder of the ${role}`} told="group" gate={can("role_reminder")}
      onClick={() => setOpen(true)}>Change the reminder</Button>
    <ActionDialog kind="role_reminder" title={`Change the reminder of the ${role}`} confirm="Save the reminder" leave="Close"
      open={open} onOpenChange={setOpen}
      impact={(seen, acted) => {
        const row = rowOf(seen, role);
        if (!row) return <NoPrompts />;
        const { bounds } = seen.rolePrompts!;
        const next = wanted(row, draft, bounds.mostEvery);
        const { now } = next;
        const range = `whole number from 1 to ${number(bounds.mostEvery)}.`;
        const set = ({ saved: _, ...part }: Partial<ReminderDraft>) => setDraft({ ...draft, ...part, saved: undefined,
          base: draft?.base ?? { text: row.reminder, every: row.every } });
        const choice = (mode: Often, label: string, hint: string) => <label className="agent-check">
          <input type="radio" name={group} checked={now.mode === mode} onChange={() => set({ mode })} />
          <span>{label}<span className="agent-hint">{hint}</span></span></label>;
        return <div className="agent-prompt-edit">
          {draft && (draft.base.text !== row.reminder || draft.base.every !== row.every) && next.unsaved && !acted &&
            <Since what="reminder">What you did not touch shows the current setting.</Since>}
          <p>A chat hears its full role prompt when its working session starts, when the prompt, its role or its tier changes, and
            when its connector connects again. The reminder is a short text in between.</p>
          <fieldset className="agent-often">
            <legend>How often</legend>
            {choice("some", "Once in a number of messages", "Counted since the chat last heard the role prompt or the reminder.")}
            {now.mode === "some" && <Field label="Number of messages" hint={`A ${range}`}>
              <input inputMode="numeric" value={now.every} maxLength={6} required autoComplete="off"
                aria-invalid={next.every === undefined} onChange={event => set({ every: event.target.value })} /></Field>}
            {choice("every", "With every message", "Messages that are handed over together get it once.")}
            {choice("off", "Off", "The chat hears only the full role prompt, at the moments above.")}
          </fieldset>
          <p className="text-muted">A weaker model or client may need the reminder more often. A strong one may need none.</p>
          {now.mode !== "off" && <>
            <TextField what="reminder" label="Reminder" value={now.text} most={bounds.reminder} rows={4} onChange={text => set({ text })} />
            {tidyPrompt(now.text) === defaultReminder(role) ? <p className="text-muted">This is the default text.</p>
              : <Button tone="quiet" onClick={() => set({ text: defaultReminder(role) })}>Use the default text</Button>}
          </>}
          <section className="agent-preview" aria-label="What changes">
            <h3>What changes</h3>
            {next.every === undefined ? <p>Enter a {range}</p>
              : next.rejected && next.every !== null ? <p>The reminder cannot be saved like this.</p>
              : next.same ? <p>Nothing yet.</p> : <>
                <Facts rows={[["Now", often(row.every)], ["After", often(next.every)]]} />
                <Changes before={row.reminder} after={next.text} />
                {next.every === null && <p>{next.rejected ? "The stored text" : "This text"} is kept for when you turn the reminder on again.</p>}
                <ul><Heard seen={seen} role={role} reminder /></ul>
              </>}
            {next.every === null && next.rejected && <p className="agent-why">The text you wrote is not saved with this. {promptProblem("reminder", now.text)} It
              stays here as a draft.</p>}
          </section>
          {next.unsaved && <Discard onDiscard={() => setDraft(undefined)}>Discard my changes</Discard>}
          <Outdated seen={seen} role={role} acted={acted} kept={draft !== null} />
        </div>;
      }}
      body={seen => {
        const row = rowOf(seen, role);
        const next = row && draft && wanted(row, draft, seen.rolePrompts!.bounds.mostEvery);
        if (!next || !next.ready || next.every === undefined) return null;
        const standard = next.text === row.reminder ? row.reminderIsDefault : next.text === defaultReminder(role);
        return { kind: "role_reminder", role, promptVersion: row.version, reminder: standard ? null : next.text, every: next.every,
          policyVersion: seen.policyVersion };
      }} />
  </>;
}

const DefaultChip = ({ standard }: { standard: boolean }) => <Chip tone={standard ? "neutral" : "active"}>{standard ? "Default" : "Edited"}</Chip>;

function PromptRow({ row }: { row: RolePrompt }) {
  const { role } = row;
  const [open, setOpen] = useState(false);
  const [asked, ask] = useAsked();
  const [draft] = useDraft<PromptDraft | null>(promptKey(role), null);
  const [reminder] = useDraft<ReminderDraft | null>(reminderKey(role), null);
  const { bounds } = useWorkspace().view.rolePrompts!;
  const summary = useRef<HTMLElement>(null);
  const heading = useId();
  useEffect(() => {
    if (asked !== role) return;
    setOpen(true);
    ask(undefined);
    summary.current?.focus({ preventScroll: true });
    summary.current?.scrollIntoView?.({ block: "start" });
  }, [asked, role, ask]);
  return <li className="agent-prompt" aria-labelledby={heading}>
    <div className="agent-row"><h3 id={heading}>{capital(role)}</h3><DefaultChip standard={row.promptIsDefault} />
      {unsavedPrompt(row, draft) && <Chip tone="warn">Not saved yet</Chip>}</div>
    <details open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary ref={summary}>Read the role prompt<span className="sr-only"> of the {role}</span></summary>
      <pre className="agent-prompt-text">{row.prompt}</pre>
    </details>
    <div className="agent-row"><EditPrompt row={row} /><RestorePrompt row={row} /></div>
    <div className="agent-stack">
      <span><strong>Reminder:</strong> {often(row.every)}{row.every !== null && (row.reminderIsDefault ? ", default text" : ", your own text")}</span>
      {row.every !== null && <span className="text-muted">“{row.reminder}”</span>}
    </div>
    <div className="agent-row"><EditReminder row={row} />
      {reminder && wanted(row, reminder, bounds.mostEvery).unsaved && <Chip tone="warn">Not saved yet</Chip>}</div>
  </li>;
}

const NoPrompts = () => <Empty>This service has no role prompts. Tell each chat yourself what to do with a message.</Empty>;

// What the service tells the chats of each role. The one place where it is changed.
export function RolePrompts() {
  const { view, can } = useWorkspace();
  return <section className="agent-panel agent-prompts" aria-label="Role prompts">
    <h2>Role prompts</h2>
    {!view.rolePrompts ? <NoPrompts /> : <>
      <p>A role prompt tells a chat what its role does with a message it receives. A chat gets the one of its own role from
        the computer where it joined. Only you can change it.</p>
      <ul className="agent-plain">
        <li>It asks a chat to answer or start work without a word from you in that chat. Whether the chat does so is up to its
          model.</li>
        <li>It gives no permission. For a request of an orchestrator the lowest of three holds: its tier, the tier of the
          chat that reads it, and the role communication limit between them. Spending and uploads always need you, at every tier.
          The service names the limit with the message. It is an instruction to the chat, and AgentRelay cannot enforce it.</li>
        <li>To let only the primary orchestrator give out work, say so in the role prompts of the builder and the reviewer too. They decide
          what those chats do with a request of a supporting orchestrator.</li>
        <li>It does not decide on every message. For one from a chat on another computer that is not marked
          as your own, or from a chat whose working session ended or was revoked, the service tells the chat to show it to you
          and wait, whatever its role prompt says.</li>
        <li>A message stays what another chat wrote. The client of each chat still asks about edits and commands as you set
          it there.</li>
      </ul>
      <AtMachine what="Changing them" gates={[can("role_prompt")]} />
      <ul className="agent-prompt-list">{roles.map(role => rowOf(view, role)).map(row => row && <PromptRow key={row.role} row={row} />)}</ul>
    </>}
  </section>;
}
