import { Play, Snowflake } from "lucide-react";
import { useState } from "react";
import type { WorkspaceView } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Button } from "../../components/ui";
import { ownComputers } from "../../shared/own";
import { useWorkspace } from "../../shared/workspace";
import { waitingCount } from "../agents/reach";
import { count, splitWork } from "./model";
import { approvalsEnd, Outdated, WorkList } from "./parts";

const names = (view: WorkspaceView, key: "inFlight" | "held") =>
  splitWork(view)[key].map(task => task.title).join(", ");

// The texts that wait in this view, whatever holds them. A role that has no
// primary now is a reader too, and is not in the list of agents.
function waitingText(view: WorkspaceView) {
  const rows = view.agents.map(agent => ({ name: agent.name, texts: waitingCount(view, agent) })).filter(row => row.texts > 0);
  const known = new Set(view.agents.map(agent => agent.id));
  const others = view.messages.flatMap(message => message.deliveries)
    .filter(item => item.state === "queued" && !known.has(item.agent)).length;
  return [...rows.map(row => `${row.texts} for ${row.name}`), ...others ? [`${others} for a reader that is not listed`] : []].join(", ");
}

function FreezeImpact({ seen }: { seen: WorkspaceView }) {
  const { inFlight, held } = splitWork(seen);
  return <>
    <ul>
      <li><strong>New dispatch stops.</strong> Nothing is offered, accepted, started or handed over
        until you resume.{held.length > 0 && ` ${count(held.length, "open task")} will be held back.`}</li>
      <li><strong>Messages and wake-ups stop too.</strong> No message is handed to an agent and no chat is woken until you
        resume. New messages wait, and one that waits too long fails.</li>
      <li><strong>Reporting still works.</strong> Agents can report progress and results, and you
        can check them.{ownComputers(seen).length > 0 && " Chats on your other computers cannot report before you resume, and the chats here get no answer about tasks there."}</li>
      <li><strong>Work in flight is not interrupted.</strong>{" "}
        {inFlight.length ? `The freeze leaves ${count(inFlight.length, "task")} in flight as ${inFlight.length === 1 ? "it is" : "they are"}: ${names(seen, "inFlight")}.`
          : "Nothing is in flight now."}{" "}
        A freeze does not stop processes outside AgentRelay.</li>
      {!!seen.chains?.unattended?.until && seen.chains.unattended.until > seen.now &&
        <li>The time in which agents may work without you ends. A resume does not bring it back.</li>}
      <li>{approvalsEnd}</li>
    </ul>
    <p className="text-muted">It stays frozen until you resume.</p>
  </>;
}

function ResumeImpact({ seen }: { seen: WorkspaceView }) {
  const { inFlight, held } = splitWork(seen);
  const texts = waitingText(seen);
  return <>
    <ul>
      <li><strong>Dispatch starts again.</strong>{" "}
        {held.length ? `The freeze no longer holds back ${count(held.length, "task")}: ${names(seen, "held")}.`
          : "No task is held back now."}</li>
      <li><strong>Messages go out again.</strong>{" "}
        {texts ? `Waiting now: ${texts}. Each goes out unless something else holds it, for example a pause.`
          : "This page knows of no message that waits."}
        {seen.waking && (seen.waking.enabled ? " Chats can be woken for them again."
          : " Waking stays off for the whole workspace.")}</li>
      {seen.remote && seen.chains && <li><strong>Agents that a limit has stopped stay stopped.</strong> A resume from a remote browser does not
        let them go on.</li>}
      <li>A task that is on hold or needs your approval still waits for your decision.</li>
      <li>{inFlight.length ? `The freeze did not stop ${count(inFlight.length, "task")} in flight.`
        : "Nothing is in flight now."}</li>
    </ul>
    <Outdated seen={seen} />
  </>;
}

// One control for both directions, so focus returns to it after either.
export function FreezeSwitch() {
  const { view, can } = useWorkspace();
  // Set when the dialog opens. It stays about that one action while the view changes.
  const [action, setAction] = useState<"freeze" | "resume" | null>(null);
  const resume = action === "resume";
  // Turning freeze on is never stale. Resuming names the rules the operator saw.
  const body = (seen: WorkspaceView) =>
    ({ kind: "freeze", enabled: !resume, policyVersion: seen.policyVersion }) as const;
  return <>
    <Button tone={view.frozen ? "primary" : "danger"} gate={can("freeze", false, { kind: "freeze", enabled: !view.frozen, policyVersion: view.policyVersion })} aria-haspopup="dialog"
      aria-label={view.frozen ? "Resume work" : undefined} onClick={() => setAction(view.frozen ? "resume" : "freeze")}>
      {view.frozen ? <><Play aria-hidden="true" size={14} className="ap-wide" />
          <span>Resume<span className="ap-wide"> work</span></span></>
        : <><Snowflake aria-hidden="true" size={14} /> Freeze all</>}
    </Button>
    <ActionDialog kind="freeze" open={action !== null} onOpenChange={open => { if (!open) setAction(null); }}
      title={resume ? "Resume work" : "Freeze all"} confirm={resume ? "Resume work" : "Freeze all"}
      tone={resume ? "primary" : "danger"} body={body}
      impact={seen => resume ? <ResumeImpact seen={seen} /> : <FreezeImpact seen={seen} />} />
  </>;
}

// Global: Freeze all, or the frozen state with Resume. Always in the shell bar.
export function FreezeControl() {
  const { view, go } = useWorkspace();
  const { inFlight, held } = splitWork(view);
  return <span className="ap-freeze">
    {view.frozen && <button type="button" className="ap-flag" onClick={() => go("Approvals")}
      aria-label={`Frozen. ${count(inFlight.length, "task")} in flight, ${held.length} held back. Show them.`}>
      <Snowflake aria-hidden="true" size={14} className="ap-wide" /> Frozen
      <span className="ap-wide">· {inFlight.length} in flight · {held.length} held back</span></button>}
    <FreezeSwitch />
  </span>;
}

// Shown only while frozen: what goes on and what waits. The answer to a
// resume must outlive this, so the way out is the control that stays.
export function FrozenWork() {
  const { view } = useWorkspace();
  if (!view.frozen) return null;
  const { inFlight, held } = splitWork(view);
  return <section className="callout ap-frozen" data-tone="warn" aria-label="Frozen work">
    <h2 className="ap-heading"><Snowflake aria-hidden="true" size={16} /> Everything is frozen</h2>
    <p>No new work is offered, accepted or started, no message is handed over and no chat is woken. Agents can still report, and work in flight
      is not interrupted.{ownComputers(view).length > 0 && " Chats on your other computers cannot report before you resume."} It stays frozen until you choose Resume work.</p>
    <div className="ap-split">
      <WorkList title="In flight, not interrupted" tasks={inFlight} empty="Nothing is in flight." />
      <WorkList title="Held back until you resume" tasks={held} empty="No task is held back." />
    </div>
  </section>;
}
