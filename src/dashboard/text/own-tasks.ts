// Tasks of one computer for a chat of another one of the same operator (#64). A task
// stays on the computer where it was created, here called its board. The chat's own
// computer, its home, passes on the commands of a builder and nothing else. The board
// puts each one to its task service under the key that it knows this chat by, so every
// rule for a builder of its own holds. Nothing is kept or sent again here: after a lost
// answer the chat repeats its call, and the receipt of the task service gives one effect.
// Home decides itself whether its chat may go on: what the board answers never gives a
// chat more than one start, and nothing at all to one that was stopped meanwhile.
import { randomUUID } from "node:crypto";
import type { Machine } from "../../../dashboard/src/contracts.js";
import { runs } from "../../../dashboard/src/shared/session-end.js";
import { Denied } from "../../protocol.js";
import type { TaskService } from "../../task-service.js";
import type { DeviceService } from "../devices/index.js";
import type { Timers } from "../messages/index.js";
import { hasCredential } from "../messages/redact.js";
import { chatName } from "./chat-frames.js";
import type { Stop, StopCode } from "./client-frames.js";
import { limiter } from "./frames.js";
import type { OwnComputers } from "./own.js";
import type { OwnAnswer, OwnTask } from "./own-frames.js";
import type { Kinds } from "./router.js";
import type { Grant, TextRules } from "./rules.js";
import { barredFrom, outward, shapeOf, taskCodes, textsIn, type BuilderCommand, type TaskCode, type TaskJob } from "./task-frames.js";

// Commands of this computer for one other in a minute, below what that one reads.
export const commandsPerMinute = 60;
// Commands of one chat that wait for an answer.
export const openPerChat = 4;
// Shorter than a connector waits for its service, so the chat gets this answer.
export const answerWithinMs = 8_000;
// Starts of one chat that home remembers, so that none allows work twice.
export const startsKept = 200;

// Why a command did not leave, or that nobody knows what became of it.
type HomeCode = "not_own" | "away" | "older_service" | "paused_there" | "frozen_there" | "kept" | "usage" | "busy" | "rate" | "no_answer";
export type TaskRefusal = TaskCode | HomeCode;
// The words for the chat are always those of its own service.
const reasons: Record<TaskRefusal, string> = {
  not_own: "This is no other computer of the operator. Both computers must be marked as his own.",
  away: "That computer is not connected now, or has not said over this link that both are the operator's own. Nothing was sent. Try again later.",
  older_service: "That computer has an older AgentRelay, which takes no task commands. Nothing was sent.",
  not_ready: "The two computers do not agree yet on the role, tier or pause of this chat. Nothing was done. Try again in a moment. If it stays so, tell the user.",
  paused_there: "The operator paused this agent on that computer. Nothing was sent.",
  frozen_there: "That computer is frozen. Nothing was sent.",
  kept: "The operator keeps this chat on its own computer. It gets no task of another one.",
  usage: "This agent reported that its usage is used up. It takes no new work until it reports that there is some again.",
  busy: "Too many task commands of this chat wait for an answer. Nothing was sent.",
  rate: "Too many task commands for that computer in this minute. Nothing was sent.",
  no_answer: "That computer did not answer.",
  invalid: "That computer does not accept this command as written.",
  no_session: "This chat has no working session on that computer.",
  expired: "The working session of this agent has ended. The operator can extend it on this computer.",
  frozen: "The operator froze one of the two computers. No task command passes until it is resumed.",
  paused: "The operator paused this agent. No task command passes until it is resumed.",
  untrusted: "The other computer does not trust this one now.",
  not_builder: "Only a builder has tasks on another computer. This agent is none, here or there.",
  credential: "A text of this command or of the task looks like it holds a password or token. It does not go to another computer. Tell the user, who can change the task or give it to a builder on its own computer.",
  owner_checks: "Only the owner can check research and documentation, and that does not work from another computer. Nothing was done. Tell the user, who can give the task to a builder on its own computer.",
  forbidden: "This agent may not do that with this task.",
  held: "The task is on hold. The operator has to resolve that on its computer.",
  terminal: "The task is closed.",
  stale_version: "The task has changed. Read it again and use its version.",
  approval_required: "The operator has to approve this first, on the computer of the task.",
  profile_required: "There is no profile for this kind of work, so no agent can start it.",
  prerequisite: "A task that this one needs is not done.",
  capacity: "As many tasks as that computer allows are running already.",
  resource_busy: "Another task on that computer uses a file or resource that this one needs.",
  invalid_transition: "The task is not in a state for this.",
  op_conflict: "This opId was already used for another command.",
  unknown_task: "There is no such task on that computer.",
  unknown_version: "The task has no such version.",
  failed: "That computer met a problem."
};
const refusal = (error: TaskRefusal, reason = reasons[error]) => ({ error, reason });
// not_builder for an orchestrator, which has tasks, only not there.
const directsHere = "An orchestrator has its tasks on its own computer. Call task_list without computer to see them. " +
  "A builder on that other computer can get one of them: an offered task when it is the primary builder on this computer, or one that the operator hands to it. " +
  "It sees the task when it calls task_list with the id of this computer.";
// The board may have done it, so for the chat this is no answer either.
const stopped = () => refusal("no_answer", "While the command was on its way, this agent or one of the two computers was stopped, the two were no longer both marked, " +
  "its role or tier changed, or its usage was used up. Do no work because of it.");
const lookedAt: Partial<Record<StopCode, TaskCode>> = { expired: "expired", frozen: "frozen", paused: "paused", untrusted: "untrusted" };
const newWork = ["accept", "start", "acknowledge"];
const closed = ["cancelled", "completed", "failed", "superseded"];
// Where each change leads. The board says the same again for a repeat.
const phaseAfter: Partial<Record<BuilderCommand["op"], string>> = { accept: "accepted", start: "running", acknowledge: "accepted", report: "verification", interrupt: "uncertain" };
// Whether a result can be the answer to this command, and not to another one.
function fits(command: BuilderCommand, result: Record<string, unknown>) {
  if (command.op === "read") return !command.version || (result.job as { version: number }).version === command.version;
  if (!("opId" in command)) return true;
  if (result.id !== command.id || result.version !== command.version + 1) return false;
  if (newWork.includes(command.op) && result.hold !== null) return false;
  if (command.op === "block" || command.op === "conflict") {
    return result.hold === (command.op === "block" ? "blocked" : "conflict") && !closed.includes(String(result.phase));
  }
  return result.phase === phaseAfter[command.op];
}

export type TaskResult = { task: Record<string, unknown> } | { error: TaskRefusal; reason: string };
// A computer whose tasks this chat can ask for. why: that it cannot now.
export type Board = { id: Machine["id"]; name: string; ready: boolean; why?: string; tasks?: number; running?: number; primary?: boolean };

export function createOwnTasks({ devices, tasks, rules, kinds, own, chatOf, stopOf, isFrozen, clock, timers }: {
  devices: Pick<DeviceService, "send">;
  tasks: Pick<TaskService, "request">;
  rules: Pick<TextRules, "grantOf" | "grantOfKey">;
  kinds: Pick<Kinds, "of">;
  own: Pick<OwnComputers, "hears" | "isKept" | "keyOf" | "grantFrom" | "whyNotThere" | "peers" | "workThere">;
  chatOf(session: string): { machine: string; chat: string } | null;
  // Why an agent takes no part now, by the rules here. It knows of a freeze there.
  stopOf(agent: string): Stop | null;
  isFrozen(machine: string): boolean;
  clock: () => number;
  timers: Timers;
}) {
  // ---- The board: commands of chats of other computers

  // Whether a chat of another computer could never read or never finish this task.
  function barTo(key: string, id: string): TaskCode | null {
    let job: TaskJob;
    try {
      ({ job } = tasks.request(key, { op: "read", id }) as { job: TaskJob });
    } catch { return null; } // The command itself is refused for the same reason.
    return barredFrom(job);
  }

  // Throws nothing. What was not stored is refused, and what was has a receipt.
  function act(machine: string, { from, command }: OwnTask): Pick<OwnAnswer, "error" | "result"> {
    const no = (error: TaskCode) => ({ error, result: null });
    const key = own.keyOf(machine, from);
    const grant = key === null ? null : rules.grantOfKey(key);
    // The name leads to a key that only this computer's link of now can have.
    if (!key || !grant || kinds.of(grant.session) !== "remote" || chatOf(grant.session)?.machine !== machine) return no("no_session");
    const home = own.grantFrom(machine, from);
    if (!home) return no("no_session");
    if (!home.left || !runs(grant.expires, clock())) return no("expired");
    const stop = stopOf(grant.session);
    if (stop) return no(lookedAt[stop.code] ?? "paused");
    if (home.paused) return no("paused");
    if (grant.role !== "builder" || home.role !== "builder") return no("not_builder");
    // Home lowered it, and that is not done here yet. Or the operator here gave more.
    if (grant.tier > home.tier) return no("not_ready");
    if (textsIn(command).some(hasCredential)) return no("credential");
    if (newWork.includes(command.op)) {
      const bar = barTo(key, (command as { id: string }).id);
      if (bar) return no(bar);
    }
    let result: Record<string, unknown>;
    try {
      result = tasks.request(key, command);
    } catch (error) {
      if (!(error instanceof Denied)) return no("failed");
      if (error.message === "unpaired") return no("no_session");
      return no(taskCodes.find(code => code === error.message) ?? "forbidden");
    }
    try {
      const shown = outward(command.op, result, grant.session, clock());
      return textsIn(shown).some(hasCredential) ? no("credential") : { error: null, result: shown };
    } catch { return no("failed"); }
  }

  // ---- Home: commands of chats of this computer

  type Open = { machine: string; session: string; command: BuilderCommand; again: boolean; timer: unknown; done(result: TaskResult): void };
  const open = new Map<string, Open>();
  // These outlast a link, so that a new one does not start a new minute.
  const limits = new Map<string, () => boolean>();

  // The opId of each start that left, for each chat and board. Not over a restart: a board
  // that lies can offer the same work under another name anyway.
  const started = new Map<string, Set<string>>();
  const startOf = (machine: string, opId: string) => `${machine} ${opId}`;
  function remember(session: string, start: string) {
    const known = started.get(session) ?? new Set();
    started.set(session, known.add(start));
    if (known.size > startsKept) known.delete(known.values().next().value!);
  }

  function finish(id: string, result: TaskResult) {
    const call = open.get(id);
    if (!call) return;
    open.delete(id);
    timers.clear(call.timer);
    call.done(result);
  }

  function whyNot(self: Grant, machine: string, command: BuilderCommand | null): TaskRefusal | null {
    if (own.isKept(self.session)) return "kept";
    if (self.role !== "builder") return "not_builder";
    const stop = stopOf(self.session);
    // Used up usage stops new work alone, as for a task of this computer.
    if (stop && (stop.code !== "usage" || (command && newWork.includes(command.op)))) return stop.code;
    const there = own.whyNotThere(machine, self.session);
    return there ?? (isFrozen(machine) ? "frozen_there" : null);
  }

  // The words for it. A builder gets tasks only between two computers of the operator, so
  // an orchestrator that names another machine, or none, does not read of one.
  const reasonFor = ({ role }: Grant, machine: string, why: TaskRefusal) =>
    why === "not_builder" && role === "orchestrator" && own.peers().some(({ id }) => id === machine) ? directsHere : reasons[why];

  // Whether its own computer would not let the command go any more. A freeze or a pause
  // here counts at once, also for what is on its way.
  function stoppedMeanwhile({ machine, session, command }: Open) {
    const self = rules.grantOf(session);
    return !self || whyNot(self, machine, command) !== null;
  }

  function heard(machine: string, { id, error, result }: OwnAnswer) {
    const call = open.get(id);
    if (call?.machine !== machine) return;
    const { command, session } = call;
    // First, because a chat that was stopped gets nothing of the answer.
    if (stoppedMeanwhile(call)) return finish(id, stopped());
    if (error !== null) {
      // It was refused, so the same start can be tried again. After "failed" nobody knows.
      if (command.op === "start" && error !== "failed" && !call.again) started.get(session)?.delete(startOf(machine, command.opId));
      return finish(id, refusal(error));
    }
    const parsed = shapeOf(command.op).safeParse(result);
    if (!parsed.success) return finish(id, refusal("failed"));
    const task: Record<string, unknown> = parsed.data;
    if (!fits(command, task)) return finish(id, refusal("failed"));
    if (textsIn(task).some(hasCredential)) return finish(id, refusal("credential"));
    if ("execute" in task) {
      // Only the first try of a start allows the work, whatever the board says later.
      if (call.again) task.duplicate = true;
      task.execute = task.execute === true && command.op === "start" && task.duplicate === false;
    }
    finish(id, { task });
  }

  return {
    // For the connector: where this chat can ask for tasks besides here.
    computers: (self: Grant): Board[] => own.peers().map(({ id, name }) => {
      const why = whyNot(self, id, null), work = own.workThere(id, self.session);
      return { id, name, ready: why === null, ...why !== null && { why: reasonFor(self, id, why) },
        ...work && (work.tasks || work.primary) && { tasks: work.tasks, running: work.running, primary: work.primary } };
    }),

    // Passes one command on. Either answers at once why not, or calls done once later.
    ask(self: Grant, machine: string, command: BuilderCommand, done: (result: TaskResult) => void): TaskResult | null {
      const why = whyNot(self, machine, command);
      if (why) return refusal(why, reasonFor(self, machine, why));
      if (textsIn(command).some(hasCredential)) return refusal("credential");
      if ([...open.values()].filter(call => call.session === self.session).length >= openPerChat) return refusal("busy");
      let admit = limits.get(machine);
      if (!admit) limits.set(machine, admit = limiter(commandsPerMinute, clock));
      if (!admit()) return refusal("rate");
      const id = randomUUID().replaceAll("-", "");
      const frame: OwnTask = { op: "own_task", v: 1, id, from: chatName(self.session, machine), command };
      if (!devices.send(machine, frame)) return refusal("away");
      const start = command.op === "start" ? startOf(machine, command.opId) : null;
      const again = start !== null && started.get(self.session)?.has(start) === true;
      if (start !== null) remember(self.session, start);
      open.set(id, { machine, session: self.session, command, again, done,
        timer: timers.set(() => finish(id, refusal("no_answer")), answerWithinMs) });
      return null;
    },

    // One valid frame of that computer, within its limit.
    receive(machine: string, frame: OwnTask | OwnAnswer) {
      // Without both marks nothing is even answered.
      if (!own.hears(machine)) return;
      if (frame.op === "own_answer") return heard(machine, frame);
      // An answer that is lost is asked for again by the chat.
      devices.send(machine, { op: "own_answer", v: 1, id: frame.id, ...act(machine, frame) } satisfies OwnAnswer);
    },

    // The link is gone. What it carried is not known.
    down(machine: string) {
      for (const [id, call] of [...open]) if (call.machine === machine) finish(id, refusal("no_answer"));
    },
    // Call after each change of a mark, a session, a role, a tier, a pause or a freeze.
    sync() {
      for (const [id, call] of [...open]) if (stoppedMeanwhile(call)) finish(id, stopped());
      for (const session of started.keys()) if (!rules.grantOf(session)) started.delete(session);
    },
    close() {
      for (const { timer } of open.values()) timers.clear(timer);
      open.clear();
    }
  };
}
export type OwnTasks = ReturnType<typeof createOwnTasks>;
