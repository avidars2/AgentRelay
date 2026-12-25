// Other computers of the operator himself ("my own computer", #64). He marks each
// of two paired computers on the page of the other one. The service decides what
// that allows. These are only the words and what a view shows of it.
import type { Agent, Client, Machine, WorkspaceView } from "../contracts";
import { elsewhere } from "./elsewhere";
import type { Tone } from "./format";

export type OwnStatus = { label: string; tone: Tone; detail: string };

// Null when neither side says anything about a mark, or no pairing holds.
export function ownStatus({ name, own, trust, connected }: Machine): OwnStatus | null {
  if (!own || (trust !== "paired" && !own.here) || (!own.here && !own.there)) return null;
  if (!own.here) return { label: "Marked there only", tone: "warn",
    detail: `${name} says that its operator marked this computer as his own. That alone allows nothing here. ` +
      "Mark it here too only if you set that mark yourself." };
  // Another key was shown for it while it is not connected.
  if (trust !== "paired") return { label: "Marked here", tone: "warn",
    detail: `${name} is not trusted now, so your mark allows nothing. Decide about its key first, or remove the mark.` };
  if (own.counts) return { label: "Your own computer", tone: "ok",
    detail: "Marked on both. A chat with a working session on one computer is an agent on the other as well." +
      (own.tasks !== false ? "" : ` ${name} has an older AgentRelay, so its chats take no tasks.`) };
  if (own.there) return { label: "Marked on both", tone: "neutral", detail: "The two computers are still telling each other. It counts in a moment." };
  if (own.there === false) return { label: "Marked here only", tone: "warn",
    detail: `${name} has no mark for this computer, so nothing has changed. Open the dashboard on ${name}, go to Machines and mark this computer there too.` };
  // This computer listens to no other and calls none, as without --lan.
  if (connected === null) return { label: "Marked here", tone: "warn",
    detail: `This computer has no connection to other machines now, so the wider rights of ${name} do not work. ` +
      "They can come back when AgentRelay starts with --lan, unless you remove the mark or the trust." };
  return connected
    ? { label: "Marked here", tone: "warn", detail: `${name} has said nothing about its mark. It may have an older AgentRelay. Then the rules for any paired computer hold.` }
    : { label: "Marked here", tone: "neutral", detail: `${name} is not connected, so its side is not known now. Nothing passes until it is connected and says that it has the mark.` };
}

// Whether a chat lives on another computer that is the operator's as well: both
// marks were seen, also when it is not connected now. Whether he can write to an agent now is another question:
// agent.messaging says that.
export function onOwn(view: WorkspaceView, agent: Client | Agent): boolean {
  if (elsewhere(view, agent) === null) return false;
  return !!view.machines.find(item => item.id === agent.machine)?.own?.agreed;
}

// Those where both marks count now.
export const ownComputers = (view: WorkspaceView) => view.machines.filter(machine => machine.own?.counts);

// What home decides about such a session, and where to change it.
export const extendThere = (place: string) => `This working session comes from ${place}. Extend it there.`;
export const roleThere = (place: string) => `The role of this chat comes from ${place}. Change it there.`;
export const tierThere = (home: NonNullable<Agent["home"]>, place: string) =>
  `It has tier ${home.tier} on ${place}, so it cannot have more here. Raise it there first.`;

// Why a name that readsAsOperator is refused.
export const operatorName = "Choose another name. This one could be read as you, the operator.";

// The operator at another computer of his, as the reader of an answer.
const at = "operator@";
export const operatorAt = (id: string) => id.startsWith(at) ? id.slice(at.length) : null;
