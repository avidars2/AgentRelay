import type { Address, IntentBody, Role, Tier, WakeSetting, WorkspaceView } from "../contracts.js";
import { partsOf } from "./remote-parts.js";

// What a remote browser may do freely, with a proof, or only at the machine (#50). The service
// asks this with its stored facts and decides. The page asks it with the facts of its view to
// label its buttons, and that answer decides nothing.

// A proof: the passkey or the password of the operator, for this one action.
export type Need = "nothing" | "proof" | "machine";

// What is stored now. A missing fact never makes a move free.
export type Facts = {
  now: number;
  // When its working session ends. 0 once it was closed. Null: none is stored.
  endOf(agentId: string): number | null;
  // Null once its access was revoked.
  agentOf(agentId: string): { role: Role; tier: Tier } | null;
  // Paused here or at its home computer, ended, or on a machine that has no trust, is frozen or
  // cannot say whether it is. Null: not known.
  stoppedOf(agentId: string): boolean | null;
  // Null: no limit is stored.
  limitOf(from: Role, to: Role): Tier | null;
  // The newest version. hidden: a remote browser does not get every text whole that the approval
  // page shows. cut: one of them because the workspace is too full, and then hidden is true too.
  taskOf(taskId: string): { version: number; owner: string | null; hidden: boolean; cut?: boolean } | null;
  // Whether a message goes to another computer of the operator, where it could lift limits.
  // keeps_limits: it does, and that computer knows how to lift none. "yes" also when nothing
  // is known, and for a role that nobody holds.
  elsewhere(to: Address): "no" | "keeps_limits" | "yes";
  wakeOf(agentId: string): WakeSetting | null;
  numberOf(name: "wake_total" | "chain" | "write_limit"): number | null;
  // Null: without a limit. Undefined: not known.
  restarts(): number | null | undefined;
};

// A move is one kind of action in one direction. A move that no decision of the operator names
// is at the machine.
export const remoteNeeds = {
  freeze_on: "nothing", freeze_off: "proof",
  pause_on: "nothing", pause_off: "proof",
  deny: "nothing", approve: "proof", approve_hidden: "machine",
  later_end: "proof", earlier_end: "nothing", session_unknown: "machine",
  revoke: "nothing", create: "nothing", correct: "nothing", cancel: "nothing",
  handoff_same: "nothing", handoff_stopped: "proof", handoff_looser: "proof", handoff_unknown: "machine",
  // A message from afar lifts no limit here. On another computer of the operator it could, so
  // one to an agent there stays at the machine, and so does one to a role that nobody holds.
  message: "nothing", message_elsewhere: "machine", message_secret: "machine",
  grant: "machine", tier_higher: "machine", tier_lower: "nothing", route_looser: "machine", route_stricter: "nothing",
  role_primary: "machine", role_other: "machine", replace: "machine",
  deliver: "nothing", interrupt: "nothing", retire: "nothing",
  // verify must never be free. It runs the command that confirms the operator's own check, which
  // costs a proof as an approval. verify_hidden is there so that it is no way around approve_hidden.
  verify: "proof", verify_hidden: "machine",
  // To take back a hold can choose a version of the instruction or drop one. What happened outside
  // does not hang on a hidden text, so reconcile has no such move.
  resolve: "proof", resolve_hidden: "machine", reconcile: "proof",
  // Turning down is free. Whatever gives agents more is at the machine.
  wake_less: "nothing", wake_more: "machine", wake_all_off: "nothing", wake_all_on: "machine",
  wake_total_less: "nothing", wake_total_more: "machine", chain_shorter: "nothing", chain_longer: "machine",
  write_limit_less: "nothing", write_limit_more: "machine", own_restarts_less: "nothing", own_restarts_more: "machine",
  unattended_off: "nothing", unattended_on: "machine",
  // It also lets the messages from a remote browser that wait now pass the limits on wakes.
  chain_resume: "proof",
  inbox_hold: "machine", text_wait: "machine",
  forget_folder: "machine", role_prompt: "machine", role_reminder: "machine",
  // In both directions, also to the stricter view.
  remote_view: "machine",
  device_revoke: "proof", device_trust: "machine", device_forget: "machine", device_accept_change: "machine",
  device_own: "machine", device_disown: "machine"
} as const satisfies Record<string, Need>;
export type Move = keyof typeof remoteNeeds;

// The same value again counts as the stricter move, so a retry is judged like the first attempt.
const notMore = (asked: number, stored: number | null) => stored !== null && asked <= stored;

// No default, so a new kind stops the build. At run time a kind that is not known gives
// undefined, and whoever asks has to take that as "machine".
export function moveOf(body: IntentBody, facts: Facts): Move {
  // Whether a remote browser sees every text of the task. Not of one that is not known. The one
  // place for all moves that count as having read it.
  const isShown = (taskId: string) => facts.taskOf(taskId)?.hidden === false;
  switch (body.kind) {
    case "freeze": return body.enabled ? "freeze_on" : "freeze_off";
    case "pause": return body.paused ? "pause_on" : "pause_off";
    case "decide": return !body.approved ? "deny" : isShown(body.taskId) ? "approve" : "approve_hidden";
    case "verify": return isShown(body.taskId) ? "verify" : "verify_hidden";
    case "resolve": return isShown(body.taskId) ? "resolve" : "resolve_hidden";
    case "session": {
      const end = facts.agentOf(body.agentId) ? facts.endOf(body.agentId) : null;
      return end === null ? "session_unknown" : facts.now + body.durationMs > end ? "later_end" : "earlier_end";
    }
    case "handoff": {
      const owner = facts.taskOf(body.taskId)?.owner, target = facts.agentOf(body.target);
      if (!owner || target?.role !== "builder") return "handoff_unknown";
      const from = facts.agentOf(owner);
      // C is the loosest tier. Without the old owner nothing safe is left to compare with.
      if (from?.role !== "builder" || target.tier > from.tier) return "handoff_looser";
      // It starts work that was stopped, as resuming or extending would.
      return facts.stoppedOf(owner) === false ? "handoff_same" : "handoff_stopped";
    }
    case "message": return body.secretConfirmedFor !== undefined ? "message_secret"
      : facts.elsewhere(body.to) === "no" ? "message" : "message_elsewhere";
    case "tier": {
      const held = facts.agentOf(body.agentId);
      return held && body.tier <= held.tier ? "tier_lower" : "tier_higher";
    }
    case "route": {
      // Without a limit no message passes, as if it were stricter than A. For tasks it is the
      // other way round, as with C. Stricter is only what is not looser for either.
      const stored = facts.limitOf(body.from, body.to);
      return (body.tier === null ? stored === null || stored === "C" : body.tier <= (stored ?? "A")) ? "route_stricter" : "route_looser";
    }
    case "role": return body.primary ? "role_primary" : "role_other";
    case "wake": {
      // "Off" can carry a higher number, and that number is stored.
      const stored = facts.wakeOf(body.agentId);
      return stored && notMore(body.perHour, stored.perHour) && (!body.enabled || stored.enabled) ? "wake_less" : "wake_more";
    }
    case "wake_all": return body.enabled ? "wake_all_on" : "wake_all_off";
    case "wake_total": return notMore(body.perHour, facts.numberOf("wake_total")) ? "wake_total_less" : "wake_total_more";
    case "chain": return notMore(body.limit, facts.numberOf("chain")) ? "chain_shorter" : "chain_longer";
    case "write_limit": return notMore(body.limit, facts.numberOf("write_limit")) ? "write_limit_less" : "write_limit_more";
    case "own_restarts": {
      // Without a limit is the loosest value, so it counts as more, also when it is stored already.
      const stored = facts.restarts();
      return body.perHour !== null && stored !== undefined && (stored === null || body.perHour <= stored) ? "own_restarts_less" : "own_restarts_more";
    }
    case "unattended": return body.hours === null ? "unattended_off" : "unattended_on";
    case "device": return `device_${body.action}`;
    case "revoke": case "create": case "correct": case "cancel": case "grant": case "replace": case "deliver": case "interrupt":
    case "retire": case "reconcile": case "chain_resume": case "inbox_hold": case "text_wait":
    case "forget_folder": case "role_prompt": case "role_reminder": case "remote_view": return body.kind;
  }
}

// The same facts as far as a view has them. The view keeps the last role and tier of an agent
// whose access was revoked, and gives it no session. Here it counts as unknown, as in the store.
export function factsOfView(view: WorkspaceView, now: number): Facts {
  const agent = (id: string | undefined) => view.agents.find(item => item.id === id && item.session !== null);
  const place = (id: string | undefined) => {
    const kind = agent(id)?.kind;
    return kind === "guest" || kind === "client" ? "no" : "yes";
  };
  return {
    now,
    endOf(id) { const end = agent(id)?.session?.expires; return end === undefined ? null : end <= now ? 0 : end; },
    agentOf(id) { const held = agent(id); return held ? { role: held.role, tier: held.tier } : null; },
    stoppedOf(id) {
      const held = agent(id);
      if (!held?.session) return null;
      const machine = view.machines.find(item => item.id === held.machine);
      return held.session.expires <= now || held.session.paused || held.home?.paused === true ||
        // Of another computer only a plain "not frozen" counts. Until the view says it, that is not known.
        (held.machine !== null && !(machine && (machine.host ||
          (machine.trust === "paired" && machine.connected === true && machine.own?.frozen === false))));
    },
    limitOf: (from, to) => view.routes.find(rule => rule.from === from && rule.to === to)?.tier ?? null,
    taskOf(id) {
      const task = view.tasks.find(item => item.id === id);
      return task ? { version: task.version, owner: task.owner, ...partsOf(view, task) } : null;
    },
    // The view does not say which computer knows how to lift no limit.
    elsewhere(to) {
      if (to.kind === "agent") return place(to.id);
      if (to.kind === "group") return to.ids.every(id => place(id) === "no") ? "no" : "yes";
      // Nobody holds a role once the working session of its primary is over, as in the service.
      const holder = view.agents.find(item => item.primary && item.role === to.role);
      return holder?.session && holder.session.expires > now ? place(holder.id) : "yes";
    },
    wakeOf: id => agent(id)?.wake ?? null,
    numberOf: name => (name === "wake_total" ? view.waking?.total.perHour
      : name === "chain" ? view.chains?.limit : view.chains?.perAgent) ?? null,
    restarts: () => view.own?.restarts
  };
}

const tier = "It decides how much agents may do without asking you.", chat = "It decides which chat directs or takes the work.";
const limits = "These limits hold agents back while you are away.", more = `${limits} From a remote browser you can only turn them down.`;
const trust = "Trust in a computer is given and changed only there.";
const words = "They tell every chat with that role what to do.";
// Why a move is only at the machine, for the page. "There" is the machine.
export const whyMachine: Readonly<Partial<Record<Move, string>>> = {
  grant: "A new working session gives a chat access. Start it there.",
  tier_higher: tier, route_looser: tier,
  role_primary: chat, role_other: chat, replace: chat,
  session_unknown: "This agent has no working session here. A new one starts only there.",
  approve_hidden: "Part of this request is hidden from a remote browser. Read it there. You can still reject it here.",
  verify_hidden: "Part of this task is hidden from a remote browser. Read it there.",
  resolve_hidden: "Part of this task is hidden from a remote browser. Read both versions there.",
  message_secret: "A message that looks like it holds a secret is confirmed only there.",
  message_elsewhere: "This agent is on another computer, or it is not known where it is. A message from here could lift limits there.",
  handoff_unknown: "The task or the new owner is not known here any more.",
  device_trust: trust, device_forget: trust, device_accept_change: trust, device_own: trust, device_disown: trust,
  wake_more: more, wake_all_on: more, wake_total_more: more, chain_longer: more, write_limit_more: more,
  own_restarts_more: more, unattended_on: more,
  inbox_hold: limits, text_wait: limits, forget_folder: limits,
  role_prompt: words, role_reminder: words,
  remote_view: "What a remote browser gets to see is chosen there."
};
// In place of the sentence above when a text was cut. The page at the machine shows the same cut,
// so reading it there does not help.
const full = "This workspace is too full to show every text of it whole, there as well. Close tasks that are finished with, then look again.";
const whyCut: Readonly<Partial<Record<Move, string>>> = {
  approve_hidden: `${full} You can still reject it here.`, verify_hidden: full, resolve_hidden: full
};

// What a refused remote browser is told. Only these sentences leave the service, besides its
// general one. That one is for everything else: a page that is not signed in, an action that
// cannot be read, a proof that does not hold.
const nothing = "This attempt did nothing.";
// cut: of a move about a task, what taskOf() says of it.
export const machineOnly = (move: Move, cut = false) => {
  const why = (cut ? whyCut[move] : undefined) ?? whyMachine[move];
  return `Only at the machine.${why ? ` ${why}` : ""}`;
};
export const remoteProofNeeded = `This needs your passkey or password. ${nothing}`;
// A rule or the task is another one than the action names, or than the proof was given for.
export const changedMeanwhile = `Something changed in the meantime. Look at the latest state, then try again. ${nothing}`;
// Null for a move that is free: then something else was wrong, and nobody is told what.
export const remoteRefusalOf = (move: Move, cut = false): string | null => {
  const need: Need | undefined = remoteNeeds[move];
  return need === "machine" ? `${machineOnly(move, cut)} ${nothing}` : need === "proof" ? remoteProofNeeded : null;
};
const refusals: ReadonlySet<unknown> = new Set([changedMeanwhile, ...(Object.keys(remoteNeeds) as Move[]).flatMap(move => [false, true].flatMap(cut => remoteRefusalOf(move, cut) ?? []))]);
export const isRefusal = (text: unknown): text is string => refusals.has(text);
