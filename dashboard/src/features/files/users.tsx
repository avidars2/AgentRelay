// Who may send from an approved folder. Every chat is a choice of its own, never what is left
// when nothing is chosen.
import { useEffect, useId, useRef, useState } from "react";
import { roles, type FolderUsers } from "../../contracts";
import { chatName } from "../../shared/transfers";
import { useWorkspace } from "../../shared/workspace";
import { canBeNamed, list, mostChats } from "./model";

export type Choice = { every: boolean; roles: Extract<FolderUsers, { kind: "named" }>["roles"]; agents: string[] };
export const noChoice: Choice = { every: false, roles: [], agents: [] };
export const choiceOf = (users: FolderUsers): Choice => users.kind === "every" ? { ...noChoice, every: true } : { every: false, roles: users.roles, agents: users.agents };
// Null: nobody is chosen yet.
export const usersOf = (choice: Choice): FolderUsers | null => choice.every ? { kind: "every" }
  : choice.roles.length + choice.agents.length ? { kind: "named", roles: choice.roles, agents: choice.agents } : null;

// The service refuses the whole action when one named chat has no running session. So a chat whose
// session ends is taken out, and it stays out when it comes back.
export function useRunning(chosen: Choice, onChange: (next: Choice) => void) {
  const { view, nameOf } = useWorkspace();
  const [ended, setEnded] = useState<string[]>([]);
  // A chat can leave the list with its session, and then no view names it any more.
  const names = useRef(new Map<string, string>());
  for (const agent of view.agents) names.current.set(agent.id, nameOf(agent.id));
  const over = chosen.agents.filter(id => !view.agents.some(agent => agent.id === id && canBeNamed(view, agent)));
  const choice = over.length ? { ...chosen, agents: chosen.agents.filter(id => !over.includes(id)) } : chosen;
  useEffect(() => {
    if (!over.length) return;
    onChange(choice);
    setEnded(all => [...new Set([...all, ...over])]);
  });
  return { choice, ended: choice.every ? [] : [...new Set([...ended, ...over])].filter(id => !choice.agents.includes(id)).map(id => ({ id, name: names.current.get(id) ?? chatName(view, id, nameOf) })), forget: () => setEnded([]) };
}
export function Ended({ chats }: { chats: { id: string; name: string }[] }) {
  return chats.length ? <p className="callout" data-tone="warn">The working {chats.length === 1 ? "session" : "sessions"} of <bdi>{list(chats.map(chat => chat.name))}</bdi> ended,
    so {chats.length === 1 ? "it is" : "they are"} not chosen any more.</p> : null;
}

const flip = <T,>(all: T[], one: T) => all.includes(one) ? all.filter(item => item !== one) : [...all, one];
export function UsersField({ choice, onChange }: { choice: Choice; onChange: (next: Choice) => void }) {
  const { view, nameOf } = useWorkspace(), name = useId();
  const chats = view.agents.filter(agent => canBeNamed(view, agent));
  return <fieldset className="fi-users">
    <legend>Who may send from this folder</legend>
    <label className="check"><input type="radio" name={name} checked={!choice.every} onChange={() => onChange({ ...choice, every: false })} />Only these roles and chats</label>
    {!choice.every && <div className="fi-named">
      <div className="fi-boxes" role="group" aria-label="Roles">{roles.map(role => <label key={role} className="check">
        <input type="checkbox" checked={choice.roles.includes(role)} onChange={() => onChange({ ...choice, roles: flip(choice.roles, role) })} />{role}</label>)}</div>
      {chats.length > 0 && <div className="fi-boxes" role="group" aria-label="Chats">{chats.map(({ id }) => <label key={id} className="check">
        <input type="checkbox" checked={choice.agents.includes(id)} disabled={!choice.agents.includes(id) && choice.agents.length >= mostChats}
          onChange={() => onChange({ ...choice, agents: flip(choice.agents, id) })} />{nameOf(id)}</label>)}</div>}
      {choice.agents.length >= mostChats && <p>At most {mostChats} chats can be named.</p>}
      <p className="text-muted">A role is the better choice. A chat that joined without a name counts as a new one after it restarts.</p>
    </div>}
    <label className="check"><input type="radio" name={name} checked={choice.every} onChange={() => onChange({ ...choice, every: true })} />Every chat of this computer with a working session</label>
  </fieldset>;
}
