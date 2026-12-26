import type { WorkspaceView } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { waitsFromAfar } from "../../shared/from-afar";
import { useWorkspace } from "../../shared/workspace";
import { Outdated } from "./parts";

// From afar the service wants to be told how many waiting messages this lets through.
// It promises nothing of the machine: the same button lets none of them through there.
const noNumber = "This page does not know how many of your messages wait, so it cannot let them go on. Load the page again. If that does not help, go on at the machine.";
const nothing = "No limit has stopped an agent, and none of your messages from a remote browser waits.";
const written = (n: number, now = "") => n === 0 ? `None of the messages that you wrote in a remote browser waits${now}.`
  : `${n} ${n === 1 ? "message" : "messages"} that you wrote in a remote browser ${n === 1 ? "waits" : "wait"}${now}.`;

function whyNot(view: WorkspaceView) {
  if (!view.remote) return null;
  const waiting = waitsFromAfar(view);
  return waiting === null ? noNumber : waiting === 0 && !view.chains?.ended.length ? nothing : null;
}

// The only button that lets the agents go on that a limit has stopped. From a remote browser it
// also lets the messages wake their chats that he wrote there. The action names their number, the
// one that this dialog shows. With more than that the service does nothing.
export function LetGoOn() {
  const { view, can } = useWorkspace(), why = whyNot(view);
  return <ActionDialog kind="chain_resume" title="Let agents go on writing" confirm="Let them go on" trigger="Let them go on"
    blocked={why} triggerTold={why === noNumber && can("chain_resume").available ? "words" : undefined}
    impact={seen => {
      const waiting = seen.remote ? waitsFromAfar(seen) : null;
      return <>
        <p>{seen.frozen ? "Everything is frozen, and messages are held until you resume. After that every" : "Every"} agent may write again where a role communication limit allows it. All chains and counts of the whole workspace start at 0.</p>
        <p>A message that was refused was not stored, so it is not sent now. The agent has to write it again.</p>
        {waiting !== null && <p><strong>{written(waiting, " now")}</strong>{waiting > 0 && ` ${waiting === 1 ? "It" : "Each of them"} may then pass a limit on wake-ups once.
          ${waiting === 1 ? "It" : "Some"} can still wait after this, for example because the agent is paused, its chat is not connected or the chat takes messages only on
          request. What still waits stays in this number, and so does what you let go on before.`}</p>}
        <Outdated seen={seen} />
      </>;
    }}
    body={seen => {
      if (!seen.remote) return { kind: "chain_resume", policyVersion: seen.policyVersion };
      const waiting = waitsFromAfar(seen);
      return waiting === null ? null : { kind: "chain_resume", waiting, policyVersion: seen.policyVersion };
    }} />;
}

// Beside the box for a message, where a remote browser needs it: what he writes there starts no
// stopped chain. At the machine it does.
export function GoOnFromAfar() {
  const { view, can } = useWorkspace();
  if (!view.remote) return null;
  const waiting = waitsFromAfar(view), able = can("chain_resume"), why = able.available ? whyNot(view) : able.reason;
  return <div className="msg-go-on">
    {/* The button says this one in words by itself. */}
    {why !== noNumber && <p className="msg-from">{why ?? `${view.chains?.ended.length ? "A limit stopped messages of agents. " : ""}${written(waiting!)}`}</p>}
    <LetGoOn />
  </div>;
}
