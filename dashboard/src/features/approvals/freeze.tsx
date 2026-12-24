import { Play, Snowflake } from "lucide-react";
import { useState } from "react";
import type { WorkspaceView } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Button } from "../../components/ui";
import { useWorkspace } from "../../shared/workspace";
import { count, splitWork } from "./model";
import { approvalsEnd, Outdated, WorkList } from "./parts";

const names = (view: WorkspaceView, key: "inFlight" | "held") =>
  splitWork(view)[key].map(task => task.title).join(", ");

function FreezeImpact({ seen }: { seen: WorkspaceView }) {
  const { inFlight, held } = splitWork(seen);
  return <>
    <ul>
      <li><strong>New dispatch stops.</strong> Nothing is offered, accepted, started or handed over
        until you resume.{held.length > 0 && ` ${count(held.length, "open task")} will be held back.`}</li>
      <li><strong>Reporting still works.</strong> Agents can report progress and results, and you
        can check them.</li>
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
  return <>
    <ul>
      <li><strong>Dispatch starts again.</strong>{" "}
        {held.length ? `The freeze no longer holds back ${count(held.length, "task")}: ${names(seen, "held")}.`
          : "Nothing is held back now."}</li>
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
    <Button tone={view.frozen ? "primary" : "danger"} gate={can("freeze")} aria-haspopup="dialog"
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
    <p>No new work is offered, accepted or started. Agents can still report, and work in flight
      is not interrupted. It stays frozen until you choose Resume work.</p>
    <div className="ap-split">
      <WorkList title="In flight, not interrupted" tasks={inFlight} empty="Nothing is in flight." />
      <WorkList title="Held back until you resume" tasks={held} empty="Nothing is held back." />
    </div>
  </section>;
}
