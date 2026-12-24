import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { roles, type Agent, type Role, type RolePrompt, type WorkspaceView } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Button, Chip, Empty, Facts, Field } from "../../components/ui";
import { elsewhere } from "../../shared/elsewhere";
import { defaultPrompts, defaultReminder, firstEvery, promptProblem, tidyPrompt } from "../../shared/role-prompts";
import { textChanges } from "../../shared/text-changes";
import { useDraft, useWorkspace } from "../../shared/workspace";
import { capital, hasActiveSession } from "./model";
import { wholeNumber } from "./reach";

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

type Draft = { text: string; base: string };
type ReminderDraft = { text: string; mode: Mode; every: string };
type Mode = "some" | "every" | "off";
const promptKey = (role: Role) => `role-prompt.${role}`;
const reminderKey = (role: Role) => `role-reminder.${role}`;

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
  const { changes, same } = textChanges(before, after);
  if (before === after) return <p>The text stays as it is.</p>;
  if (!changes.length) return <p>Only spaces or empty lines change.</p>;
  return <>
    <ul className="agent-diff" aria-label="Changed lines">{changes.map(({ kind, text }, index) => <li key={index} data-kind={kind}>
      <span className="agent-diff-kind">{kind === "removed" ? "Removed" : "Added"}</span>{" "}
      {kind === "removed" ? <del>{text}</del> : <ins>{text}</ins>}</li>)}</ul>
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

function EditPrompt({ role }: { role: Role }) {
  const [draft, setDraft] = useDraft<Draft | null>(promptKey(role), null);
  return <ActionDialog kind="role_prompt" title={`Edit the role prompt of the ${role}`} confirm="Save the role prompt" leave="Close"
    trigger="Edit the role prompt" triggerLabel={`Edit the role prompt of the ${role}`}
    impact={(seen, acted) => {
      const row = rowOf(seen, role);
      if (!row) return <NoPrompts />;
      const text = draft?.text ?? row.prompt;
      const tidy = tidyPrompt(text);
      return <div className="agent-prompt-edit">
        {draft && draft.base !== row.prompt && tidy !== row.prompt && !acted && <p className="callout" data-tone="warn">
          <strong>The role prompt changed since you began this text.</strong> Below, your text is compared with the one that holds now.</p>}
        <TextField what="role prompt" label="Role prompt" value={text} most={seen.rolePrompts!.bounds.prompt} rows={14}
          onChange={next => setDraft({ text: next, base: draft?.base ?? row.prompt })} />
        <section className="agent-preview" aria-label="What changes">
          <h3>What changes</h3>
          {tidy && <Changes before={row.prompt} after={tidy} />}
          <ul><Heard seen={seen} role={role} />
            <li>It changes no tier and no role communication limit.</li></ul>
        </section>
        {text !== row.prompt && <Button tone="quiet" onClick={() => setDraft(undefined)}>Discard what I wrote</Button>}
        <Outdated seen={seen} role={role} acted={acted} kept={draft !== null} />
      </div>;
    }}
    body={seen => {
      const row = rowOf(seen, role);
      const text = tidyPrompt(draft?.text ?? "");
      if (!row || !draft || text === row.prompt || promptProblem("role prompt", text)) return null;
      return { kind: "role_prompt", role, promptVersion: row.version, prompt: text === defaultPrompts[role] ? null : text,
        policyVersion: seen.policyVersion };
    }}
    onDone={outcome => { if (outcome.status === "confirmed") setDraft(undefined); }} />;
}

function RestorePrompt({ row }: { row: RolePrompt }) {
  const { can } = useWorkspace();
  const { role } = row;
  const [open, setOpen] = useState(false);
  const able = can("role_prompt");
  return <>
    <Button aria-haspopup="dialog" aria-label={`Restore the default role prompt of the ${role}`} onClick={() => setOpen(true)}
      gate={able.available && row.promptIsDefault ? { available: false, reason: "This is the default role prompt." } : able}>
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

const stored = (row: RolePrompt): ReminderDraft => ({ text: row.reminder,
  mode: row.every === null ? "off" : row.every === 1 ? "every" : "some", every: String(row.every && row.every > 1 ? row.every : firstEvery) });

// What the draft asks for, or null while it cannot be saved. Off keeps the stored
// text, so nothing in the field can stand in the way of turning the reminder off.
function wanted(row: RolePrompt, draft: ReminderDraft, most: number) {
  const every = draft.mode === "off" ? null : draft.mode === "every" ? 1 : wholeNumber(draft.every);
  const text = draft.mode === "off" ? row.reminder : tidyPrompt(draft.text);
  if (draft.mode !== "off" && (every === null || every > most || promptProblem("reminder", text))) return null;
  return { every, text, same: every === row.every && text === row.reminder };
}

function EditReminder({ role }: { role: Role }) {
  const [draft, setDraft] = useDraft<ReminderDraft | null>(reminderKey(role), null);
  const group = useId();
  return <ActionDialog kind="role_reminder" title={`Change the reminder of the ${role}`} confirm="Save the reminder" leave="Close"
    trigger="Change the reminder" triggerLabel={`Change the reminder of the ${role}`}
    impact={(seen, acted) => {
      const row = rowOf(seen, role);
      if (!row) return <NoPrompts />;
      const { bounds } = seen.rolePrompts!;
      const now = draft ?? stored(row);
      const set = (part: Partial<ReminderDraft>) => setDraft({ ...now, ...part });
      const next = wanted(row, now, bounds.mostEvery);
      const choice = (mode: Mode, label: string, hint: string) => <label className="agent-check">
        <input type="radio" name={group} checked={now.mode === mode} onChange={() => set({ mode })} />
        <span>{label}<span className="agent-hint">{hint}</span></span></label>;
      const chosen = now.mode === "some" ? wholeNumber(now.every) : 1;
      return <div className="agent-prompt-edit">
        <p>A chat hears its full role prompt when its working session starts, when the prompt, its role or its tier changes, and
          when its connector connects again. The reminder is a short text in between.</p>
        <fieldset className="agent-often">
          <legend>How often</legend>
          {choice("some", "Once in a number of messages", "Counted since the chat last heard the role prompt or the reminder.")}
          {now.mode === "some" && <Field label="Number of messages" hint={`A whole number from 1 to ${number(bounds.mostEvery)}.`}>
            <input inputMode="numeric" value={now.every} maxLength={6} required autoComplete="off"
              aria-invalid={chosen === null || chosen > bounds.mostEvery} onChange={event => set({ every: event.target.value })} /></Field>}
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
          {!next ? <p>{now.mode === "some" && (chosen === null || chosen > bounds.mostEvery)
            ? `Enter a whole number from 1 to ${number(bounds.mostEvery)}.` : "The reminder cannot be saved like this."}</p>
            : next.same ? <p>Nothing yet.</p> : <>
              <Facts rows={[["Now", often(row.every)], ["After", often(next.every)]]} />
              {next.every === null ? <p>The text is kept for when you turn the reminder on again.</p>
                : <Changes before={row.reminder} after={next.text} />}
              <ul><Heard seen={seen} role={role} reminder /></ul>
            </>}
        </section>
        {draft && <Button tone="quiet" onClick={() => setDraft(undefined)}>Discard my changes</Button>}
        <Outdated seen={seen} role={role} acted={acted} kept={draft !== null} />
      </div>;
    }}
    body={seen => {
      const row = rowOf(seen, role);
      const next = row && draft && wanted(row, draft, seen.rolePrompts!.bounds.mostEvery);
      if (!next || next.same) return null;
      const standard = next.text === row.reminder ? row.reminderIsDefault : next.text === defaultReminder(role);
      return { kind: "role_reminder", role, promptVersion: row.version, reminder: standard ? null : next.text, every: next.every,
        policyVersion: seen.policyVersion };
    }}
    onDone={outcome => { if (outcome.status === "confirmed") setDraft(undefined); }} />;
}

const DefaultChip = ({ standard }: { standard: boolean }) => <Chip tone={standard ? "neutral" : "active"}>{standard ? "Default" : "Edited"}</Chip>;

function PromptRow({ row }: { row: RolePrompt }) {
  const { role } = row;
  const [open, setOpen] = useState(false);
  const [asked, ask] = useAsked();
  const [draft] = useDraft<Draft | null>(promptKey(role), null);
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
      {draft && tidyPrompt(draft.text) !== row.prompt && <Chip tone="warn">Not saved yet</Chip>}</div>
    <details open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary ref={summary}>Read the role prompt<span className="sr-only"> of the {role}</span></summary>
      <pre className="agent-prompt-text">{row.prompt}</pre>
    </details>
    <div className="agent-row"><EditPrompt role={role} /><RestorePrompt row={row} /></div>
    <div className="agent-stack">
      <span><strong>Reminder:</strong> {often(row.every)}{row.every !== null && (row.reminderIsDefault ? ", default text" : ", your own text")}</span>
      {row.every !== null && <span className="text-muted">“{row.reminder}”</span>}
    </div>
    <div className="agent-row"><EditReminder role={role} />
      {reminder && !wanted(row, reminder, bounds.mostEvery)?.same && <Chip tone="warn">Not saved yet</Chip>}</div>
  </li>;
}

const NoPrompts = () => <Empty>This service has no role prompts. Tell each chat yourself what to do with a message.</Empty>;

// What the service tells the chats of each role. The one place where it is changed.
export function RolePrompts() {
  const { view } = useWorkspace();
  return <section className="agent-panel agent-prompts" aria-label="Role prompts">
    <h2>Role prompts</h2>
    {!view.rolePrompts ? <NoPrompts /> : <>
      <p>A role prompt tells a chat what its role does with a message it receives. A chat gets the one of its own role from
        the computer where it joined. Only you can change it.</p>
      <ul className="agent-plain">
        <li>It can make a chat answer or start work without a word from you in that chat.</li>
        <li>It gives no permission. The tier of the chat stays the ceiling. For a request in a message, the tier is an
          instruction to the chat that AgentRelay cannot enforce.</li>
        <li>It does not decide on every message. For one from a chat on another computer, or from a managed guest, the service
          tells the chat to show it to you and wait, whatever its role prompt says.</li>
        <li>A message stays what another chat wrote. The client of each chat still asks about edits and commands as you set
          it there.</li>
      </ul>
      <ul className="agent-prompt-list">{roles.map(role => rowOf(view, role)).map(row => row && <PromptRow key={row.role} row={row} />)}</ul>
    </>}
  </section>;
}
