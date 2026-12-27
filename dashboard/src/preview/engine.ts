import { remoteViewSummary } from "../shared/remote-parts";
import { credentialRefusal, secretsIn } from "../shared/secret";
import {
  capability, roles, workKinds, type DenialCode, type Intent, type IntentBody, type Outcome
} from "../contracts";
import { noteMissing } from "../shared/decision";
import { mostClosed } from "../shared/removal";
import * as chats from "./chats";
import { expireWaiting, leaveList, moveMessage, send } from "./messages";
import { setRestarts } from "./own";
import * as people from "./people";
import { setRolePrompt, setRoleReminder } from "./role-prompts";
import { activeAgent, findAgent, isReachable, primaryOf } from "./rules";
import { advance, checkVersion, createTask, findTask, record, type Op } from "./tasks";
import { need, Refused, type State } from "./types";

const tiers = ["A", "B", "C"];
const noteLimit = 240;
const messageLimit = 1_600;
const resourceName = /^[a-z0-9][a-z0-9._-]{0,47}$/;
// Simulated time between an action and what follows it.
const actionTime = 1_000;
const stepTime = 5_000;

function note(text: unknown, what: string, limit = noteLimit) {
  need(typeof text === "string" && text.trim(), "invalid", `Enter ${what}.`);
  need(text.trim().length <= limit, "invalid", `Shorten ${what} to ${limit} characters.`);
  return text.trim();
}

// Bounds first, like the schema of the real service.
function validate(body: IntentBody): IntentBody {
  const roleOk = (role: unknown) => need(roles.some(item => item === role), "invalid", "Choose a listed role.");
  const tierOk = (tier: unknown) => need(tiers.some(item => item === tier), "invalid", "Choose tier A, B or C.");
  switch (body.kind) {
    case "decide":
      // decide() says which decision needs a note.
      return body.note?.trim() ? { ...body, note: note(body.note, "your note") } : { ...body, note: "" };
    case "message":
      if (body.to.kind === "role") roleOk(body.to.role);
      return { ...body, text: note(body.text, "a message", messageLimit) };
    case "create": {
      const { task } = body;
      need(workKinds.some(kind => kind === task.work), "invalid", "Choose a listed kind of work.");
      need([null, 1, 2, 3].includes(task.priority), "invalid", "Choose priority 1, 2 or 3.");
      for (const list of [task.requires, task.resources]) {
        need(list.length <= 8 && new Set(list).size === list.length && list.every(item => item.trim() && item.length <= 48),
          "invalid", "List up to 8 different names of up to 48 characters.");
      }
      need(task.resources.every(name => resourceName.test(name)), "invalid",
        "Resource names use small letters, numbers, dots, dashes and underscores. They start with a letter or number.");
      for (const label of [task.repository, task.milestone]) {
        need(label === null || (label.trim() && label.length <= 80), "invalid", "Shorten the repository or milestone name.");
      }
      return { ...body, task: { ...task, title: note(task.title, "a title", 120),
        instruction: note(task.instruction, "an instruction") } };
    }
    case "correct": return { ...body, instruction: note(body.instruction, "the new instruction") };
    case "verify": case "resolve": case "reconcile": case "handoff": case "retire":
      return { ...body, evidence: note(body.evidence, "what you checked") };
    case "replace":
      need(body.tasks.length <= 50, "invalid", "Move up to 50 tasks at once.");
      return { ...body, evidence: note(body.evidence, "why you replace this agent") };
    case "remove":
      need(body.tasks.length <= mostClosed, "invalid", "Close up to 50 tasks at once.");
      need(new Set(body.tasks.map(item => item.taskId)).size === body.tasks.length, "invalid", "A task is listed twice.");
      return body;
    case "grant":
      roleOk(body.role);
      tierOk(body.tier);
      return { ...body, name: note(body.name, "a name", 40) };
    case "role": roleOk(body.role); return body;
    case "tier": tierOk(body.tier); return body;
    case "route":
      roleOk(body.from);
      roleOk(body.to);
      if (body.tier !== null) tierOk(body.tier);
      return body;
    default: return body;
  }
}

function checkPolicy({ view }: State, seen: number) {
  need(seen === view.policyVersion, "stale",
    "The access rules changed after you opened this. Look at them and decide again.");
}

function decide(state: State, body: Extract<IntentBody, { kind: "decide" }>) {
  const task = findTask(state, body.taskId);
  checkVersion(task, body.taskVersion);
  checkPolicy(state, body.policyVersion);
  const approval = state.view.approvals.find(item => item.id === body.approvalId && item.taskId === task.id);
  need(approval, "unknown_target", "That approval is not waiting any more.");
  const check = approval.kind === "human_check", text = body.note ?? "";
  need(text || (body.approved && !check), "invalid", body.approved ? noteMissing.check : noteMissing.rejection);
  const op = !body.approved ? "block" : check ? "verify" : "approve";
  const summary = advance(state, "operator", op, task.id, task.version, { text });
  // The record is a block with the note. Only the answer calls it a rejection.
  return body.approved ? summary : `Rejected “${task.title}”. It is on hold until you resolve it.`;
}

const direct = { deliver: "deliver", correct: "correct", cancel: "cancel", interrupt: "interrupt", verify: "verify",
  resolve: "resolve", reconcile: "reconcile", handoff: "handoff" } as const satisfies Record<string, Op>;

// These only take authority away, so old rules never stop them.
const protective = (body: IntentBody) => body.kind === "revoke" ||
  (body.kind === "freeze" && body.enabled) || (body.kind === "pause" && body.paused) ||
  ((body.kind === "wake" || body.kind === "wake_all") && !body.enabled) || (body.kind === "remote_view" && body.stricter) ||
  body.kind === "remote_places" || body.kind === "remote_minutes";

// The start values and the highest ones of the service. Only more is refused as out of date.
function setRemote(state: State, body: Extract<IntentBody, { kind: "remote_places" | "remote_minutes" }>) {
  const { view } = state, isPlaces = body.kind === "remote_places";
  const asked = isPlaces ? body.limit : body.minutes, now = isPlaces ? view.remotePlaces?.places ?? 10 : view.remoteMinutes?.minutes ?? 5;
  const [least, most] = isPlaces ? [1, 50] : [0, 120];
  need(Number.isInteger(asked) && asked >= least && asked <= most, "invalid", `Choose at most ${most} ${isPlaces ? "messages" : "minutes"}.`);
  if (asked > now) checkPolicy(state, body.policyVersion);
  if (isPlaces) view.remotePlaces = { places: asked, most };
  else view.remoteMinutes = { minutes: asked, most };
  return people.recordAuthority(state, body.kind, isPlaces ? `Up to ${asked} ${asked === 1 ? "message" : "messages"} from remote browsers may wait for one chat. What waits already stays.`
    : asked === 0 ? "In a remote browser each proof counts for one action."
    : `In a remote browser one proof counts for most actions for ${asked} ${asked === 1 ? "minute" : "minutes"}.`, null);
}

// afar: from a remote browser. Then a message or a resume starts no chain that a limit has stopped.
function perform(state: State, body: IntentBody, afar: boolean): string {
  const { view } = state;
  // A decision checks its task first, so a closed task is called closed.
  if ("policyVersion" in body && body.kind !== "decide" && !protective(body)) checkPolicy(state, body.policyVersion);
  switch (body.kind) {
    case "freeze": {
      const summary = people.freeze(state, body);
      if (body.enabled) chats.endWindow(state);
      if (!body.enabled && !afar) chats.letGoOn(state);
      return summary;
    }
    case "decide": return decide(state, body);
    case "message": {
      const { kind: _, secretConfirmedFor, ...message } = body;
      const secret = secretsIn(body.text).length > 0;
      need(!secret || secretConfirmedFor, "invalid", credentialRefusal);
      const summary = send(state, "operator", { ...message, kind: "instruction", ...secret && { secretConfirmed: true as const } }, {}, secretConfirmedFor, afar);
      const sent = view.messages.at(-1)!;
      state.moving.push(sent.id);
      // A role that nobody holds is no agent yet.
      if (!afar && sent.deliveries.some(item => findAgent(view, item.agent))) chats.letGoOn(state);
      return summary;
    }
    case "create": return createTask(state, "operator", body.task);
    case "retire": return advance(state, "operator", body.outcome === "failed" ? "fail" : "supersede",
      body.taskId, body.taskVersion, { text: body.evidence });
    case "grant": return people.grant(state, body);
    case "role": return people.changeRole(state, body);
    case "replace": return people.replace(state, body);
    case "tier": case "route": {
      const summary = body.kind === "tier" ? people.changeTier(state, body) : people.changeRoute(state, body);
      if (body.kind === "tier") findAgent(view, body.agentId)!.tierFromAfar = afar;
      chats.failClosed(state);
      return summary;
    }
    case "pause": {
      const summary = people.pause(state, body);
      if (!body.paused && !afar) chats.letGoOn(state);
      return summary;
    }
    case "session": return people.extend(state, body);
    case "revoke": return people.revoke(state, body);
    case "remove": return people.remove(state, body);
    case "wake": return chats.setWake(state, body);
    case "wake_all": return chats.setWakeAll(state, body);
    case "wake_total": return chats.setWakeTotal(state, body);
    case "inbox_hold": return chats.setInboxHold(state, body);
    case "forget_folder": return chats.forgetFolder(state, body);
    case "chain": return chats.setChain(state, body);
    case "chain_resume": return chats.chainResume(state, body, afar);
    case "own_restarts": return people.recordAuthority(state, "own_restarts", setRestarts(state, body), null);
    case "unattended": return chats.setUnattended(state, body);
    case "write_limit": return chats.setWriteLimit(state, body);
    case "text_wait": return chats.setTextWait(state, body);
    case "role_prompt": return setRolePrompt(state, body);
    case "role_reminder": return setRoleReminder(state, body);
    case "remote_view":
      view.remoteView = { stricter: body.stricter };
      return people.recordAuthority(state, "remote_view", remoteViewSummary(body.stricter, false), null);
    case "remote_places": case "remote_minutes": return setRemote(state, body);
    case "device": return people.device(state, body);
    default:
      if (body.kind === "handoff" && state.away[body.target]) people.checkTaker(state, activeAgent(state.view, body.target), findTask(state, body.taskId));
      return advance(state, "operator", direct[body.kind], body.taskId, body.taskVersion, {
      text: "evidence" in body ? body.evidence : "instruction" in body ? body.instruction : "",
      ...("target" in body ? { target: body.target } : {}), ...("outcome" in body ? { outcome: body.outcome } : {})
    });
  }
}

// Key order must not make a retry look like a different action.
function fingerprint(value: unknown): string {
  return JSON.stringify(value, (_, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : 1)) : item);
}

// Tasks touched here may continue by themselves.
const touched = (body: IntentBody) => body.kind === "replace" ? body.tasks.map(item => item.taskId)
  : "taskVersion" in body ? [body.taskId] : [];

// Never changes its input. A refusal returns the same state.
export function apply(before: State, intent: Intent, afar = false): { state: State; outcome: Outcome } {
  const { operationId, expectedVersion: _, ...body } = intent;
  const denied = (code: DenialCode, message: string) => ({ state: before, outcome: { status: "denied", code, message } as const });
  if (typeof operationId !== "string" || !operationId || operationId.length > 100) return denied("invalid", "This action has no valid identity.");
  const request = fingerprint(body);
  const receipt = Object.hasOwn(before.receipts, operationId) ? before.receipts[operationId] : undefined;
  if (receipt) {
    return receipt.request === request
      ? { state: before, outcome: { status: "confirmed", duplicate: true, version: receipt.version, summary: receipt.summary } }
      : denied("op_conflict", "This action was already used for something else. Start it again.");
  }
  const state = structuredClone(before);
  state.view.now += actionTime;
  chats.closeWindow(state);
  expireWaiting(state);
  try {
    const able = capability(state.view, body.kind);
    // Keeping an identity, removing a mark or trust, and forgetting need no pairing. people.device refuses the rest.
    const answers = body.kind === "device" && (["disown", "revoke", "forget"].includes(body.action) || (body.action === "accept_change" && !!body.warning));
    need(able.available || answers, "unavailable", able.available ? "" : able.reason);
    const summary = perform(state, validate(body as IntentBody), afar);
    leaveList(state);
    // Closing a task can also trim it out of the view. Then nothing is left to follow.
    for (const id of touched(body as IntentBody)) {
      if (!state.following.includes(id) && state.view.tasks.some(task => task.id === id)) state.following.push(id);
    }
    const { version } = state.view;
    state.receipts[operationId] = { request, summary, version };
    return { state, outcome: { status: "confirmed", duplicate: false, version, summary } };
  } catch (error) {
    if (error instanceof Refused) return denied(error.code, error.message);
    return denied("failed", "The action could not be done. Nothing changed.");
  }
}

export const namesVersion = (intent: Intent) => "taskVersion" in intent || "policyVersion" in intent;

// Somebody else changes the target just before the action arrives.
export function changeTarget(before: State, intent: Intent): State {
  const state = structuredClone(before);
  const { view } = state;
  if ("taskId" in intent && intent.taskId && "taskVersion" in intent) {
    const task = view.tasks.find(item => item.id === intent.taskId);
    if (!task) return before;
    task.version++;
    task.changedAt = view.now;
    state.meta[task.id]!.lastAction = "touch";
    record(state, { actor: "operator", category: "task", action: "touch", taskId: task.id, revision: task.revision,
      taskVersion: task.version, summary: `“${task.title}” was changed from another window.` });
  } else if ("policyVersion" in intent) {
    people.authority(state, "touch", "The access rules were saved again from another window.");
  } else return before;
  return state;
}

function nextMove({ view }: State, id: string): [string | null | undefined, Op, string?] | null {
  const task = view.tasks.find(item => item.id === id);
  if (!task || task.hold) return null;
  switch (task.phase) {
    case "delivered": return [primaryOf(view, "builder")?.id, "accept"];
    case "correction": return [task.owner, "acknowledge"];
    case "accepted": return task.pending ? null : [task.owner, "start"];
    case "running": return task.progress === null ? [task.owner, "progress", "First part done."]
      : [task.owner, "report", "Finished. The local checks passed."];
    case "verification": return task.check === "self" ? [task.owner, "verify", "Read the result again. It is complete."]
      : task.check === "build" ? [task.origin, "verify", "The build opens and its checks passed."]
      : task.check === "independent" ? [primaryOf(view, "reviewer")?.id, "verify", "Reviewed without the author."] : null;
    default: return null;
  }
}

// The next simulated event, or null when nothing is left to happen. It never
// touches a seed, because only messages and tasks from new actions are watched.
export function step(before: State): { state: State; kind: "message" | "work" } | null {
  const state = structuredClone(before);
  state.view.now += stepTime;
  chats.closeWindow(state);
  leaveList(state);
  if (moveMessage(state)) return { state, kind: "message" };
  for (const id of state.following) {
    const [actor, op, text] = nextMove(state, id) ?? [];
    const agent = findAgent(state.view, actor ?? null);
    if (!op || !agent?.session || !isReachable(state.view, agent)) continue;
    try {
      advance(state, agent.id, op, id, findTask(state, id).version, { text, progress: 50 });
      leaveList(state);
      return { state, kind: "work" };
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
    }
  }
  return null;
}
