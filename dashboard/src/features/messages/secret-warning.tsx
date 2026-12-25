import type { Address, WorkspaceView } from "../../contracts";
import { secretText } from "../../shared/secret";
import { useWorkspace } from "../../shared/workspace";
import { addressLabel, reach } from "./model";

// What the operator confirms: this text, this address, and whom it reaches now.
// Anything else needs a new tick.
export const secretChoice = (view: WorkspaceView, to: Address, text: string) =>
  JSON.stringify([to, text, reach(view, to).agents.map(agent => agent.id)]);

// Before a text of the operator that looks like it holds a secret is sent.
export function SecretWarning({ view, to, text, sure, changed, change }: {
  view: WorkspaceView; to: Address; text: string; sure: boolean;
  // Another agent gets it than when the dialog opened, or did in between.
  changed: boolean; change: (sure: boolean) => void;
}) {
  const { nameOf } = useWorkspace();
  const label = addressLabel(to, nameOf);
  const several = to.kind === "group";
  // Without an agent that has the role this warning is not shown, and nothing can be sent.
  const [holder] = reach(view, to).agents;
  const who = to.kind === "role" ? `${holder?.name}, the primary ${to.role}` : label;
  return <div className="callout msg-secret" data-tone="warn" role="group" aria-label="This message looks like it holds a secret">
    <strong>This message looks like it holds {secretText(text)}.</strong>
    <p>A message of an agent that looks like this is refused. You can send yours. If you do:</p>
    <ul>
      <li>It is stored on this computer as you wrote it. It stays readable on this page and in the history, and you cannot
        delete it there.</li>
      <li>It is handed to {several ? "the chats named above" : who}, and to no other chat.
        A chat gives what it reads to the provider of its model.</li>
      {to.kind === "role" && <li>If the role goes to another agent before {holder?.name} reads it, the message fails and nobody gets it.</li>}
      <li>{several ? "Each chat" : "The chat"} keeps it in its own conversation, and can pass it on. If it is a real key, replace it afterwards.</li>
      <li>The history says that you confirmed it.</li>
    </ul>
    {changed && <p role="status"><strong>Who gets this changed while this was open.</strong> Now
      it is {reach(view, to).agents.map(agent => agent.name).join(", ")}. A tick from before does not count.</p>}
    <label className="check"><input type="checkbox" checked={sure} onChange={event => change(event.target.checked)} />
      <span>Send exactly this message to {who}, with the part that looks like a secret.</span></label>
  </div>;
}
