// The names of chats in a sentence. The page, the bell and the words for an action read them here, so a chat looks the same in all of them.
import { readsAsOperator, type PastName, type WorkspaceView } from "../contracts";

// A session from before the rule for names can still have one that reads like him.
// And a name can hold the words that mark one that left.
export const agentName = (name: string) => readsAsOperator(name) || /no longer listed/i.test(name) ? `Agent “${name}”` : name;

// One that left the list. It says so, because another chat can have the same name now.
export function pastName(view: WorkspaceView, learned: readonly PastName[], id: string | null, withPlace = false) {
  const of = (item: PastName) => item.id === id, past = view.past?.find(of) ?? learned.find(of);
  const place = withPlace && past?.machine && view.machines.find(item => item.id === past.machine)?.name;
  return past && `${agentName(past.name)}${place ? ` on ${place}` : ""} (no longer listed)`;
}
// A chat of this view, on the list or not. Undefined: the view does not know it.
export function chatIn(view: WorkspaceView, id: string | null) {
  const agent = view.agents.find(item => item.id === id);
  return agent ? agentName(agent.name) : pastName(view, [], id);
}
