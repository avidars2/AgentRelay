import { useMemo } from "react";
import type { Message } from "../../contracts";
import { useDraft, useWorkspace } from "../../shared/workspace";
import { addressKey, complete, conversations, type Target } from "./model";

export type Draft = {
  // Where the message goes.
  to: Target;
  // The selected message that this address was last set against. A draft
  // without text follows a selection made after it, also from another section.
  seen: string | null;
  text: string;
  taskId: string | null;
  replyTo: string | null;
  ackRequested: boolean;
  // A send of this text that got no answer, with how many such messages the
  // view held before it. One more means that it arrived.
  attempt: { text: string; key: string; had: number } | null;
};
const blank: Draft = {
  to: { kind: "agent", id: "" }, seen: null, text: "", taskId: null, replyTo: null, ackRequested: false, attempt: null
};

// The one composer on a page. Reply moves focus to its text field.
export const textFieldId = "message-text";

// The thread shows the conversation of the selected message, so a link from
// another section opens it. The composer follows a newly opened conversation
// only while no addressed message is being written. Reading never re-addresses one.
export function useCompose() {
  const { view, selection, select } = useWorkspace();
  const [draft, setDraft] = useDraft<Draft>("messages.compose", blank);
  const all = useMemo(() => conversations(view), [view]);
  const selected = view.messages.find(message => message.id === selection.message) ?? null;
  // Text or a reply link with a recipient. Without a recipient nothing can be lost.
  const held = (draft.text.trim() !== "" || draft.replyTo !== null) && complete(draft.to) !== null;
  const follows = selected !== null && !held && draft.seen !== selected.id;
  const target: Target = follows ? selected.to : draft.to;
  const address = follows ? selected.to : complete(target);
  const shown = selected ? selected.to : address;
  const current = shown ? all.find(item => item.key === addressKey(shown)) ?? null : null;

  // Keeps the address the operator sees, so it stays when the selected
  // message later leaves the view.
  const write = (change: Partial<Draft>) =>
    setDraft({ ...draft, to: target, seen: selection.message, ...change });
  // Shows a conversation. A draft that is not held is addressed to it.
  function read(message: Message) {
    select({ message: message.id });
    if (!held) write({ to: message.to, seen: message.id });
  }
  // Addresses the draft on purpose and shows that conversation.
  function aim(next: Target, change: Partial<Draft> = {}) {
    const to = complete(next);
    const existing = to && all.find(item => item.key === addressKey(to));
    const seen = existing ? existing.latest.id : null;
    select({ message: seen });
    write({ ...change, to: next, seen });
  }
  // Answers go to the sender. A follow-up to your own message keeps its address.
  function reply(message: Message) {
    const linked = view.tasks.some(task => task.id === message.taskId);
    aim(message.sender === "operator" ? message.to : { kind: "agent", id: message.sender },
      { replyTo: message.id, taskId: linked ? message.taskId : draft.taskId });
    document.getElementById(textFieldId)?.focus();
  }
  // Clears what was sent and shows the conversation that it went to.
  function sent() {
    const apart = selected !== null && address !== null && addressKey(selected.to) !== addressKey(address);
    if (apart) select({ message: null });
    write({ text: "", taskId: null, replyTo: null, ackRequested: false, attempt: null,
      seen: apart ? null : selection.message });
  }
  return { draft, target, address, shown, all, current, write, read, aim, reply, sent };
}
