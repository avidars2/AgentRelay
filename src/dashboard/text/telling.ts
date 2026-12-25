// What a chat is told about its own role, and when. The full role prompt comes with
// the first answer of a connection and again after a change. In between, a short
// reminder comes with every Nth message handed over. Nothing is stored: a new
// connection may be a chat that forgot everything, so it is told everything.
import { roles, type Role, type Tier } from "../../../dashboard/src/contracts.js";
import { needsApproval, workKinds } from "../../task-policy.js";
import type { RolePart } from "./client-frames.js";
import type { RolePrompts } from "./role-prompts.js";
import type { Placed } from "./rules.js";

// key: what this connection was last told in full. since: messages handed over
// after that, or after the last reminder.
// prompt: its words then. replaced: this connection was told other words before.
// place: what it was told about its place. moved: it was told another one before.
export type Told = { key: string | null; since: number; prompt: string | null; replaced: boolean; place: string | null; moved: boolean };
export const nothingTold = (): Told => ({ key: null, since: 0, prompt: null, replaced: false, place: null, moved: false });

// A chat keeps following a sentence that it was told once, also when the prompt of now
// leaves it out. It stays with the prompt from the first change on, so that a chat
// that lost the answer with the change still hears it.
const replaces = "This role prompt replaces every role prompt that you were told before. Whatever an earlier one asked for and this one does not no longer holds.";

// The same for its place. A chat that became the primary one read what it is now, held it
// against the earlier words and went on as before.
const moves = " Your place has changed since you connected. This replaces what you were told about it before, so work by it from now on.";

// A chat that joined before it had a session was told that it has none, and small
// models repeated that. No other answer says in words that this is over. It stays with every full
// prompt, so that a chat that lost the first one still hears it.
const started = "You have a working session now. The operator has started it, so no tool is refused any more for lack of one. If an earlier answer said that you have none, it is out of date, so do not repeat it.";

// A task to spend or upload never starts without a profile, at any tier. A request in a
// message has no such check, so the words name the operator also where the tier does not.
const always = "Spending and uploads always need the operator.";

export function tierMeans(tier: Tier) {
  const asks = workKinds.filter(kind => needsApproval(tier, kind));
  return asks.length === workKinds.length ? "Ask the operator before any work."
    : `Ask the operator before work of these kinds: ${asks.join(", ")}.${asks.includes("spend") && asks.includes("upload") ? "" : ` ${always}`}`;
}

// Which place it has in its role. A replaced orchestrator that nobody told went on as the
// primary one. The default prompt of an orchestrator says that it directs, so for a
// supporting one these words come first.
const standing = (role: Role, leads: boolean) => leads ? `You are the primary ${role} of this workspace.`
  : `You are a supporting ${role} here and not the primary one.${role === "orchestrator" ? " This comes before your role prompt: you do not direct the work here, " +
    "and every chat but the primary orchestrator is told not to start work that you ask for, unless its role prompt says otherwise." : ""}`;

// The most that goes with a full prompt: the role, its tier and place, and the fixed words above.
export const wordsBytes = 1_500;

export function createTelling(prompts: Pick<RolePrompts, "of">) {
  const about = ({ role, tier, leads }: Placed) => ({ name: role, tier, tierMeans: tierMeans(tier), standing: standing(role, !!leads) });
  const keyOf = ({ session, role, tier, leads }: Placed, prompt: string) => JSON.stringify([session, role, tier, leads, prompt]);

  return {
    // The chat asked for it, or has lost an answer.
    full(state: Told, grant: Placed): RolePart {
      const { prompt } = prompts.of(grant.role);
      state.key = keyOf(grant, prompt);
      state.since = 0;
      state.replaced ||= state.prompt !== null && state.prompt !== prompt;
      state.prompt = prompt;
      const told = about(grant);
      state.moved ||= state.place !== null && state.place !== told.standing;
      state.place = told.standing;
      return { ...told, standing: told.standing + (state.moved ? moves : ""), workingSession: started, prompt, ...state.replaced && { replaces } };
    },
    // Whether every full prompt takes no more than these bytes, whatever goes with it.
    within: (bytes: number) => roles.every(role => Buffer.byteLength(JSON.stringify(prompts.of(role).prompt)) + wordsBytes <= bytes),
    // The full prompt that the next answer brings, or null. Changes nothing.
    planned(state: Told, grant: Placed, repeat: boolean): RolePart | null {
      return repeat ? this.full({ ...state }, grant) : this.due({ ...state }, grant);
    },
    // For an answer that hands no message over: the full prompt when it is due, else null.
    due(state: Told, grant: Placed): RolePart | null {
      return state.key === keyOf(grant, prompts.of(grant.role).prompt) ? null : this.full(state, grant);
    },
    // What goes with an answer that hands over this many messages, or null.
    next(state: Told, grant: Placed, handed: number): RolePart | null {
      const { reminder, every } = prompts.of(grant.role);
      const full = this.due(state, grant);
      if (full) return full;
      state.since += handed;
      if (!handed || every === null || state.since < every) return null;
      state.since = 0;
      return { ...about(grant), reminder };
    }
  };
}
