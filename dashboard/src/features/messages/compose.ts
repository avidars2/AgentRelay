import { useMemo } from "react";
import type { Message } from "../../contracts";
import { useDraft, useWorkspace } from "../../shared/workspace";
import { addressKey, complete, conversations, type Target } from "./model";

export type Draft = {
  // Where the operator last aimed. A selected message overrides it.
  to: Target;
  text: string;
  taskId: string | null;
  replyTo: string | null;
  ackRequested: boolean;
};
const blank: Draft = { to: { kind: "agent", id: "" }, text: "", taskId: null, replyTo: null, ackRequested: false };

// The one composer on a page. Reply moves focus to its text field.
export const textFieldId = "message-text";

// List, thread and composer always agree on one address. It follows the
// selected message, so a link from another section opens the right thread.
export function useCompose() {
  const { view, selection, select } = useWorkspace();
  const [draft, setDraft] = useDraft<Draft>("messages.compose", blank);
  const all = useMemo(() => conversations(view), [view]);
  const selected = view.messages.find(message => message.id === selection.message) ?? null;
  const target: Target = selected ? selected.to : draft.to;
  const address = selected ? selected.to : complete(target);
  const current = address ? all.find(item => item.key === addressKey(address)) ?? null : null;

  // Keeps the address the operator sees, so it stays when the selected
  // message later leaves the view.
  const write = (change: Partial<Draft>) => setDraft({ ...draft, to: target, ...change });
  function aim(next: Target, change: Partial<Draft> = {}) {
    const to = complete(next);
    const existing = to && all.find(item => item.key === addressKey(to));
    select({ message: existing ? existing.latest.id : null });
    write({ ...change, to: next });
  }
  // Answers go to the sender. A follow-up to your own message keeps its address.
  function reply(message: Message) {
    const linked = view.tasks.some(task => task.id === message.taskId);
    aim(message.sender === "operator" ? message.to : { kind: "agent", id: message.sender },
      { replyTo: message.id, taskId: linked ? message.taskId : draft.taskId });
    document.getElementById(textFieldId)?.focus();
  }
  const sent = () => write({ text: "", taskId: null, replyTo: null, ackRequested: false });
  return { draft, target, address, all, current, write, aim, reply, sent };
}
