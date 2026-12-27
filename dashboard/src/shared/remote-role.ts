import type { Address, IntentBody, Role, Tier, WakeSetting, Work, WorkspaceView } from "../contracts.js";
import { areReadersShown, partsOf, workOf } from "./remote-parts.js";
import { runs, timerEnd } from "./session-end.js";

// What a remote browser may do freely, with a proof, or only at the machine (#50). The service
// asks this with its stored facts and decides. The page asks it with the facts of its view to
// label its buttons, and that answer decides nothing.

// A proof: the passkey or the password of the operator, for this one action.
export type Need = "nothing" | "proof" | "machine";

// What is stored now. A missing fact never makes a move free.
export type Facts = {
  now: number;
  // When its working session ends. Infinity: it has no end. 0 once it was closed. Null: none is stored.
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
  // work: null for a word that is no kind of work. Whoever wrote the task chose it.
  taskOf(taskId: string): { version: number; owner: string | null; hidden: boolean; cut?: boolean; work: Work | null } | null;
  // Who holds the role, also after the end of its working session. Null: nobody, or not known.
  primaryOf(role: Role): string | null;
  // Whether a remote browser gets the name of everybody who would read a message to this address
  // whole. False also for one that it does not get at all, and for a role that nobody holds.
  readersShown(to: Address): boolean;
  // Whether a message goes to another computer of the operator, where it could lift limits.
  // keeps_limits: it does, and that computer knows how to lift none. "yes" also when nothing
  // is known, and for a role that nobody holds.
  elsewhere(to: Address): "no" | "keeps_limits" | "yes";
  wakeOf(agentId: string): WakeSetting | null;
  // The value that counts, never one that was only stored.
  numberOf(name: "wake_total" | "chain" | "write_limit" | "remote_places" | "remote_minutes"): number | null;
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
  // Takes the end of a working session away, or starts one again without an end. The other one is a
  // length beside the word that confirms no end. The page sends no such thing.
  no_end: "proof", no_end_mixed: "machine",
  // Closes tasks, fails messages, and cannot be taken back.
  remove: "proof",
  revoke: "nothing", create: "nothing", cancel: "nothing",
  // looser: the agent that has the task, or gets it, does nearly all without asking, or is not known.
  // A new instruction is as good as a new task, so it costs the same.
  correct: "nothing", correct_looser: "proof", deliver: "nothing", deliver_looser: "proof",
  handoff_same: "nothing", handoff_stopped: "proof", handoff_looser: "proof", handoff_unknown: "machine",
  // A message from afar lifts no limit here. On another computer of the operator it could, so
  // one to an agent there stays at the machine, and so does one to a role that nobody holds.
  message: "nothing", message_elsewhere: "machine",
  // The operator has confirmed who may read a text that looks like a secret. He has to be able to
  // read their names where he does it.
  message_secret: "proof", message_secret_hidden: "machine",
  grant: "machine", tier_higher: "machine", tier_to_b: "proof", tier_lower: "nothing", route_looser: "machine", route_stricter: "nothing",
  role_primary: "machine", role_other: "machine", replace: "machine",
  interrupt: "nothing", retire: "nothing",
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
  // How many messages from remote browsers may wait for one chat, and how long one proof counts.
  remote_places_less: "nothing", remote_places_more: "machine", remote_minutes_less: "nothing", remote_minutes_more: "machine",
  device_revoke: "proof", device_trust: "machine", device_forget: "machine", device_accept_change: "machine",
  device_own: "machine", device_disown: "machine"
} as const satisfies Record<string, Need>;
export type Move = keyof typeof remoteNeeds;
export type ProofMove = { [M in Move]: (typeof remoteNeeds)[M] extends "proof" ? M : never }[Move];

// Whether a proof for something else, given in the same browser some minutes ago, is enough.
// by_work: the kind of work of the task decides, see below. Coming back with a one-time key is no
// action and has no entry. The owner decided that no earlier proof covers it.
type Covered = boolean | "by_work";
// One entry for each move that costs a proof. One that is missing, or one too many, stops the build.
export const coveredMoves = {
  freeze_off: true, pause_off: true,
  // Two ways to confirm the same result, so both have the same rule.
  approve: "by_work", verify: "by_work",
  // After each of these a deploy has to be approved again before it starts, or its result confirmed.
  resolve: true, reconcile: true, handoff_stopped: true, handoff_looser: true,
  correct_looser: true, deliver_looser: true,
  // It only takes away.
  device_revoke: true,
  // It ends work that nobody goes on with, and gives no agent more.
  remove: true,
  later_end: false, no_end: false, tier_to_b: false,
  // The owner decided this one. With it covered, whoever has the open phone could write and lift the limits in turn.
  chain_resume: false,
  // What was sent cannot be taken back.
  message_secret: false
} as const satisfies Record<ProofMove, Covered>;

// For by_work. A kind that has no entry stops the build, and at run time only one that says true is
// covered. That a merge is covered is a decision of the owner. The service starts no spend and no upload.
const coveredWork = {
  research: true, documentation: true, edit: true, build: true, commit: true, assign: true, push: true, merge: true, security: true,
  upload: false, spend: false, deploy: false, destructive: false
} as const satisfies Record<Work, boolean>;

// The same value again counts as the stricter move, so a retry is judged like the first attempt.
const notMore = (asked: number, stored: number | null) => stored !== null && asked <= stored;

// No default, so a new kind stops the build. At run time a kind that is not known gives
// undefined, and whoever asks has to take that as "machine".
export function moveOf(body: IntentBody, facts: Facts): Move {
  // Tier C asks only before a deploy or destructive work. This is the tier of the agent itself.
  // What the other limits make of it can be more tomorrow.
  const asksFirst = (agentId: string | null) => {
    const held = agentId === null ? null : facts.agentOf(agentId);
    return held !== null && (held.tier === "A" || held.tier === "B");
  };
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
      if (body.durationMs !== null && body.noEndConfirmed !== undefined) return "no_end_mixed";
      // Also for one that has none already, so a retry is judged like the first attempt.
      if (body.durationMs === null) return end === null ? "session_unknown" : "no_end";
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
    case "message": return facts.elsewhere(body.to) !== "no" ? "message_elsewhere"
      : body.secretConfirmedFor === undefined ? "message"
      : facts.readersShown(body.to) === true ? "message_secret" : "message_secret_hidden";
    // Whoever takes the role next would get it, when nobody has it now.
    case "deliver": return asksFirst(facts.primaryOf("builder")) ? "deliver" : "deliver_looser";
    case "correct": {
      const task = facts.taskOf(body.taskId);
      // Without an owner it has to be sent again.
      return task && (task.owner === null || asksFirst(task.owner)) ? "correct" : "correct_looser";
    }
    case "tier": {
      // The word belongs to tier C without an end. With it, whatever it says, no change counts as a lower tier.
      if (body.noEndConfirmed !== undefined) return "tier_higher";
      const held = facts.agentOf(body.agentId);
      if (!held) return "tier_higher";
      // The one raise from afar, by the tier that is stored. To tier C none goes.
      return body.tier <= held.tier ? "tier_lower" : held.tier === "A" && body.tier === "B" ? "tier_to_b" : "tier_higher";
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
    case "remote_places": return notMore(body.limit, facts.numberOf("remote_places")) ? "remote_places_less" : "remote_places_more";
    case "remote_minutes": return notMore(body.minutes, facts.numberOf("remote_minutes")) ? "remote_minutes_less" : "remote_minutes_more";
    case "own_restarts": {
      // Without a limit is the loosest value, so it counts as more, also when it is stored already.
      const stored = facts.restarts();
      return body.perHour !== null && stored !== undefined && (stored === null || body.perHour <= stored) ? "own_restarts_less" : "own_restarts_more";
    }
    case "unattended": return body.hours === null ? "unattended_off" : "unattended_on";
    case "device": return `device_${body.action}`;
    case "revoke": case "remove": case "create": case "cancel": case "grant": case "replace": case "interrupt":
    case "retire": case "reconcile": case "chain_resume": case "inbox_hold": case "text_wait":
    case "forget_folder": case "role_prompt": case "role_reminder": case "remote_view": return body.kind;
  }
}

// All that the page and the service have to know of an action. They ask this one function.
// covered is false for a move that costs no proof. An action that is not known is at the machine.
export type Rule = { move: Move; need: Need; covered: boolean };
export function ruleOf(body: IntentBody, facts: Facts): Rule {
  const move = moveOf(body, facts), need: Need = (remoteNeeds as Partial<Record<Move, Need>>)[move] ?? "machine";
  const covered = (coveredMoves as Partial<Record<Move, Covered>>)[move] ?? false;
  if (covered !== "by_work") return { move, need, covered };
  const work = "taskId" in body && body.taskId !== null ? facts.taskOf(body.taskId)?.work ?? null : null;
  return { move, need, covered: work !== null && coveredWork[work] === true };
}

// The same facts as far as a view has them. The view keeps the last role and tier of an agent
// whose access was revoked, and gives it no session. Here it counts as unknown, as in the store.
export function factsOfView(view: WorkspaceView, now: number): Facts {
  const agent = (id: string | undefined) => view.agents.find(item => item.id === id && item.session !== null);
  const place = (id: string | undefined) => {
    const kind = agent(id)?.kind;
    return kind === "guest" || kind === "client" ? "no" : "yes";
  };
  // Nobody holds a role once the working session of its primary is over, as in the service.
  const holderOf = (role: Role) => view.agents.find(item => item.primary && item.role === role);
  const readerOf = (role: Role) => { const holder = holderOf(role); return holder?.session && runs(holder.session.expires, now) ? holder.id : undefined; };
  return {
    now,
    endOf(id) { const end = agent(id)?.session?.expires; return end === undefined ? null : runs(end, now) ? timerEnd(end) : 0; },
    agentOf(id) { const held = agent(id); return held ? { role: held.role, tier: held.tier } : null; },
    stoppedOf(id) {
      const held = agent(id);
      if (!held?.session) return null;
      const machine = view.machines.find(item => item.id === held.machine);
      return !runs(held.session.expires, now) || held.session.paused || held.home?.paused === true ||
        // Of another computer only a plain "not frozen" counts. Until the view says it, that is not known.
        (held.machine !== null && !(machine && (machine.host ||
          (machine.trust === "paired" && machine.connected === true && machine.own?.frozen === false))));
    },
    limitOf: (from, to) => view.routes.find(rule => rule.from === from && rule.to === to)?.tier ?? null,
    taskOf(id) {
      const task = view.tasks.find(item => item.id === id);
      return task ? { version: task.version, owner: task.owner, ...partsOf(view, task), work: workOf(task.work) } : null;
    },
    // The view does not say which computer knows how to lift no limit.
    elsewhere(to) {
      if (to.kind === "agent") return place(to.id);
      if (to.kind === "group") return to.ids.every(id => place(id) === "no") ? "no" : "yes";
      return place(readerOf(to.role));
    },
    primaryOf: role => holderOf(role)?.id ?? null,
    readersShown: to => areReadersShown(view, to.kind === "agent" ? [to.id] : to.kind === "group" ? to.ids : [readerOf(to.role)]),
    wakeOf: id => agent(id)?.wake ?? null,
    numberOf: name => (name === "wake_total" ? view.waking?.total.perHour
      : name === "chain" ? view.chains?.limit : name === "write_limit" ? view.chains?.perAgent
      : name === "remote_places" ? view.remotePlaces?.places : view.remoteMinutes?.minutes) ?? null,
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
  no_end_mixed: "It gives a working session a length and confirms at once that it has no end.",
  approve_hidden: "Part of this request is hidden from a remote browser. Read it there. You can still reject it here.",
  verify_hidden: "Part of this task is hidden from a remote browser. Read it there.",
  resolve_hidden: "Part of this task is hidden from a remote browser. Read both versions there.",
  message_secret_hidden: "The name of an agent that would read this message is hidden from a remote browser. Confirm it there.",
  message_elsewhere: "It would go to an agent on another computer, or to nobody who is known now. A message from here could lift limits there.",
  handoff_unknown: "The task or the new owner is not known here any more.",
  device_trust: trust, device_forget: trust, device_accept_change: trust, device_own: trust, device_disown: trust,
  wake_more: more, wake_all_on: more, wake_total_more: more, chain_longer: more, write_limit_more: more,
  own_restarts_more: more, unattended_on: more,
  inbox_hold: limits, text_wait: limits, forget_folder: limits,
  role_prompt: words, role_reminder: words,
  remote_places_more: more, remote_minutes_more: "How long one proof counts can only be turned down from a remote browser.",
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
