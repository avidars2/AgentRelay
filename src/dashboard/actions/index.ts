import type { DatabaseSync } from "node:sqlite";
import type {
  Address, Capability, Delivery, Intent, IntentKind, Outcome, Role, Tier
} from "../../../dashboard/src/contracts.js";
import type {
  ActionOrigin, ActionProvider, DeviceProvider, MessageProvider, SecretProof, Transport
} from "../../../dashboard/src/live/contracts/service.js";
import type { OperatorConsole, TaskService } from "../../task-service.js";
import { nextPrimary } from "../messages/input.js";
import type { MessageService } from "../messages/index.js";
import { chain, chainResume, textWait, unattended, writeLimit } from "./chains.js";
import { backingOf, needsProof } from "./afar.js";
import { freeze, replace, revoke, role, route, tier } from "./authority.js";
import { openLedger, type Ledger } from "./ledger.js";
import { createActionHistory, type ActionHistory } from "./history.js";
import { barOf, checkHome, noOwn, ownRestarts, type OwnControls } from "./own.js";
import { noRemoval, remove } from "./remove.js";
import { noPrompts, rolePrompt, roleReminder, type RolePromptControls } from "./prompts.js";
import { noRemoteView, remoteMinutes, remotePlaces, remoteView, remoteViewNotFollowed, type MinuteControls, type PlaceControls, type RemoteViewControls } from "./remote-view.js";
import { command, explain, need, nothingChanged, refusalOf } from "./refusal.js";
import { commandIds, mayName, parseIntent, problemWith, requestDigest, taskIdFor } from "./schema.js";
import { extend, grant, noSessions, pause, type WorkingSessions } from "./sessions.js";
import { advance, create, decide, readTask, type Body, type Done } from "./tasks.js";
import { forgetFolder, inboxHold, noWaking, setWake, wake, wakeAll, wakeTotal, type WakeControls } from "./waking.js";

export { Refusal } from "./refusal.js";
export { approvalId } from "./tasks.js";
export type { AuditEntry } from "./ledger.js";
export type { WorkingSessions } from "./sessions.js";

export type Messaging = Pick<MessageProvider, "send" | "freeze"> & {
  // HOOK for #39, not in the shared contract yet. Called once after a commit
  // that gave a role another primary session, so the message provider can move
  // the queued deliveries that were addressed to that role. from is null when
  // nobody held the role, for example after its primary was made supporting.
  primaryChanged?(role: Role, from: string | null, to: string): void;
} & Partial<Pick<MessageService, "setTextLimit" | "letGoOn" | "letWaitingPass" | "tooOldAfter" | "followTextWait" | "letWork" | "waitingTexts" | "remotePlaces" | "setRemotePlaces">>;

export type ActionOptions = {
  // The one shared handle. The task service must use the same one.
  db: DatabaseSync;
  tasks: TaskService;
  // Called exactly once after each commit.
  invalidate(): void;
  // The version of the view that contains every committed change.
  viewVersion(): number;
  messages?: Messaging;
  devices?: Pick<DeviceProvider, "act" | "capability">;
  sessions?: WorkingSessions;
  waking?: WakeControls;
  // Other computers of the operator. See text/own.ts.
  own?: OwnControls;
  prompts?: RolePromptControls;
  // What a remote browser gets to see. See remote/shown.ts.
  remoteView?: RemoteViewControls;
  // For how long a proof counts there. See remote/minutes.ts.
  remoteMinutes?: MinuteControls;
  // Whether this agent is a chat on another machine. Such a one is never the primary
  // orchestrator. It gets tasks, and can be the primary builder, only while own says
  // so. Without it no agent is one.
  isRemoteChat?(agentId: string): boolean;
  // Whether the chat of this agent is connected now. Without it no chat can be removed.
  isConnected?(agentId: string): boolean;
  // How long a message or device action may take to answer.
  timeoutMs?: number;
};

type Delegated = Body<"message"> | Body<"device">;
type Local = Exclude<Intent, Delegated>;
// note: what to add to the summary when it fails. Absent: that the message service did not follow.
type Effect = { run: () => void; goesOn?: string | null; note?: string };

// Message and device actions that still wait for their provider.
const waitingLimit = 32;
const unsureLimit = 1_000;
const lookAgain = "Check what the current view shows, then retry this same action.";
const notFollowed = " The message service did not follow. Check Messages.";
const frozenAlready = "Everything is frozen already. Nothing changed.";
const reused = "This action was already used for something else. Start it again.";
const denied = (code: Extract<Outcome, { status: "denied" }>["code"], message: string): Outcome =>
  ({ status: "denied", code, message });

function recipients(tx: OperatorConsole, to: Address): string[] {
  if (to.kind === "agent") return [to.id];
  if (to.kind === "group") return [...new Set(to.ids)];
  // A role is an address for the session that holds it, also after that
  // session ended. While nobody does, the message waits for the next one.
  return [tx.holder(to.role) ?? nextPrimary(to.role)];
}

function sent(deliveries: Delivery[]) {
  const count = (states: Delivery["state"][]) => deliveries.filter(item => states.includes(item.state)).length;
  const refused = count(["unsupported", "failed"]);
  const total = `${deliveries.length} ${deliveries.length === 1 ? "recipient" : "recipients"}`;
  return refused === deliveries.length ? `Recorded, but it cannot reach ${total}.`
    : `Recorded for ${total}. ${count(["queued"])} waiting to be sent` +
      `${refused ? `, ${refused} cannot be reached` : ""}.`;
}


// Whether the operator gave a proof for this one confirmation of a text that looks like a secret. It
// goes by the connection that brought this call: not by an earlier attempt, not by the action or
// its id, and not by a proof that was given for something else.
function secretProof(intent: Body<"message">, origin?: ActionOrigin): SecretProof | undefined {
  return origin?.transport === "relay" && !!origin.proven && origin.covered === undefined && intent.secretConfirmedFor !== undefined
    ? { secretProven: true } : undefined;
}

// The actor is always the authenticated local operator. Nothing in the
// input names one, and the host only calls this for that operator.
export function createActionProvider(options: ActionOptions): Pick<ActionProvider, "capabilities"> & {
  // Without an origin only for callers inside the service and tests. The receipt then says
  // that the origin is not known. Nothing may take that for a local one.
  submit(input: unknown, origin?: ActionOrigin): Promise<Outcome>;
  audit: Ledger["page"]; history: ActionHistory;
  // For the view. Null when it cannot be read.
  lastTiers(agentIds: readonly string[]): ReturnType<Ledger["lastTiers"]> | null;
} {
  const { db, tasks, messages, devices, sessions, waking, own, prompts, remoteView: shown, remoteMinutes: proofTime, isRemoteChat = () => false, isConnected, timeoutMs = 10_000 } = options;
  if (devices && sessions?.guards && !sessions.guards(devices)) {
    throw Error("The device provider must come from guardDevices, or sessions could outlive the trust in their machine");
  }
  const ledger = openLedger(db);
  const taskBar = barOf(own, isRemoteChat);
  // A freeze or a pause also stops the reports of a chat on another computer.
  const alsoSilent = (done: Done, words: string): Done => ({ ...done, summary: `${done.summary} ${words}` });
  const isFrozen = db.prepare("SELECT frozen FROM task_policy");
  const storedLimit = db.prepare("SELECT tier FROM task_routes WHERE sender=? AND recipient=?");
  const limitOf = (from: Role, to: Role) => (storedLimit.get(from, to)?.tier ?? null) as Tier | null;
  const waiting = new Map<string, { request: string; answer: Promise<Outcome>; transport?: Transport }>();
  // Who first asked for an action whose outcome is unknown. In memory, the newest ones.
  const unsure = new Map<string, ActionOrigin | undefined>();
  // What the message service or the remote pages still owe a stored action, by operation, because it failed
  // then. A repeat of that action does it, and its receipt alone would not. In memory:
  // a start reads the freeze, the waiting time and the holders of the roles anyway.
  // goesOn: it only starts the chains again, for this agent or for nobody in particular.
  const owed = new Map<string, Effect>();
  // Whether the last stored freeze or resume came from a remote browser.
  let lastFromAfar = false;

  function capabilities() {
    const yes: Capability = { available: true };
    const noMessages: Capability = { available: false, reason: "Messaging is not connected to this workspace service." };
    const chains = messages?.setTextLimit && messages.letGoOn ? yes : noMessages;
    const windows = messages?.letWork ? yes : noMessages;
    const textWaits = messages?.setTextLimit && messages.tooOldAfter && messages.followTextWait ? yes : noMessages;
    const session: Capability = sessions ? yes : { available: false, reason: noSessions };
    const wakes: Capability = waking ? yes : { available: false, reason: noWaking };
    const prompting: Capability = prompts ? yes : { available: false, reason: noPrompts };
    let device: Capability = { available: false, reason: "Machine pairing is not connected to this workspace service." };
    try {
      if (devices) device = devices.capability();
    } catch {
      device = { available: false, reason: "Machine pairing did not answer." };
    }
    return {
      freeze: yes, decide: yes, create: yes, deliver: yes, correct: yes, cancel: yes, interrupt: yes,
      verify: yes, resolve: yes, reconcile: yes, handoff: yes, retire: yes, role: yes, replace: yes,
      tier: yes, route: yes, revoke: yes, remove: isConnected && messages?.waitingTexts ? yes : { available: false, reason: noRemoval },
      grant: session, pause: session, session,
      message: messages ? yes : noMessages, chain: chains, chain_resume: chains, unattended: windows, write_limit: chains, text_wait: textWaits,
      wake: wakes, wake_all: wakes, wake_total: wakes, inbox_hold: wakes, forget_folder: wakes,
      own_restarts: own ? yes : { available: false, reason: noOwn },
      role_prompt: prompting, role_reminder: prompting, remote_view: shown ? yes : { available: false, reason: noRemoteView },
      remote_places: messages?.remotePlaces && messages.setRemotePlaces ? yes : noMessages, remote_minutes: proofTime ? yes : { available: false, reason: noRemoteView }, device
    } satisfies Record<IntentKind, Capability>;
  }

  // A view that cannot say its version must not turn a commit into a failure.
  function confirmed(intent: Intent, summary: string, duplicate: boolean): Outcome {
    let version = intent.expectedVersion;
    try {
      version = options.viewVersion();
    } catch { /* keep the version that the operator saw */ }
    return { status: "confirmed", duplicate, version, summary };
  }

  // After a commit. A listener that fails cannot undo what was stored.
  function tell(listener: () => void) {
    try {
      listener();
      return true;
    } catch {
      return false;
    }
  }

  function refusal(error: unknown): Outcome {
    const refused = explain(error);
    if (refused) return denied(refused.code, refused.message);
    // The rollback itself failed, so nobody knows what was stored.
    return db.isTransaction ? { status: "unknown", message: `The workspace service met a problem. ${lookAgain}` }
      : denied("failed", nothingChanged);
  }

  function perform(tx: OperatorConsole, intent: Local, origin?: ActionOrigin): Done {
    const step = { tx, name: commandIds(intent.operationId) }, backing = backingOf(origin);
    switch (intent.kind) {
      case "freeze":
        // Together with the freeze, so that no crash leaves the window open.
        if (intent.enabled) messages?.letWork?.(null);
        return intent.enabled && own?.any() ? alsoSilent(freeze(step, intent), "Chats on another computer of yours cannot report before you resume.")
          : freeze(step, intent);
      case "decide": return decide(step, intent);
      case "create": return create(step, intent, taskIdFor(intent.operationId));
      case "role": {
        checkHome(own, intent.agentId, { role: intent.role, now: () => tx.session(intent.agentId)?.role });
        return role(step, intent, taskBar, isRemoteChat);
      }
      case "replace": return replace(step, intent, taskBar, isRemoteChat);
      case "tier": checkHome(own, intent.agentId, { tier: intent.tier }); return tier(step, intent, backing);
      case "route": return route(step, intent, limitOf);
      // In the same transaction, so a revoke never happened without being remembered.
      case "revoke": own?.refuse(intent.agentId); return revoke(step, intent);
      case "remove":
        need(backing !== "nothing", "forbidden", needsProof);
        return remove(step, intent, { isConnected: isConnected!, refuseReturn: agent => own?.refuse(agent),
          failing: messages!.waitingTexts!().ending.get(intent.agentId) ?? 0 });
      // capabilities() refused these three already when nothing is injected.
      case "grant": {
        need(!intent.wake || waking, "unavailable", noWaking);
        const paused = own?.pausedBefore(intent.clientId);
        const done = grant(step, intent, sessions!, db);
        if (paused) done.summary += " You had paused this chat before, and the pause ended with this start.";
        if (intent.wake) setWake(done.target!, intent.wake, waking!);
        need(own || !intent.keepHere, "unavailable", noOwn);
        if (own?.keep({ session: done.target!, key: intent.clientId, name: intent.name, keepHere: intent.keepHere })) {
          done.summary += " No other computer is told of it.";
        }
        return done;
      }
      case "own_restarts": return ownRestarts(step, intent, own!);
      case "session": checkHome(own, intent.agentId, { extend: true }); return extend(step, intent, sessions!, backing);
      case "pause": {
        const done = pause(step, intent, sessions!);
        // Not isRemoteChat(), which refuses an agent whose kind is not known. A pause always works.
        return intent.paused && own?.tasksTo(intent.agentId)?.ready === true
          ? { ...done, summary: "Paused the agent. It takes no new work, and it cannot report before you resume it." } : done;
      }
      // The same holds for these.
      case "chain": return chain(step, intent, messages!.setTextLimit!);
      // With a proof from a remote browser also for the messages from there that wait at this
      // moment. Not after the commit, because a repeat could then name later ones. The same action
      // at the machine leaves them waiting.
      case "chain_resume": return chainResume(step, intent, intent.operationId.startsWith("relay:") ? messages!.letWaitingPass : undefined);
      case "unattended": return unattended(step, intent, messages!.letWork!);
      case "write_limit": return writeLimit(step, intent, messages!.setTextLimit!);
      case "text_wait": return textWait(step, intent, messages as Required<Messaging>);
      case "wake": return wake(step, intent, waking!);
      case "wake_all": return wakeAll(step, intent, waking!);
      case "wake_total": return wakeTotal(step, intent, waking!);
      case "inbox_hold": return inboxHold(step, intent, waking!);
      case "forget_folder": return forgetFolder(step, intent, waking!);
      case "role_prompt": return rolePrompt(step, intent, prompts!);
      case "role_reminder": return roleReminder(step, intent, prompts!);
      case "remote_view": return remoteView(step, intent, shown!);
      case "remote_places": return remotePlaces(step, intent, messages as PlaceControls);
      case "remote_minutes": return remoteMinutes(step, intent, proofTime!);
      default: return advance(step, intent, taskBar);
    }
  }

  // What the message service or the remote pages do after the commit. A repeat can come after another action.
  // A freeze, the waiting time, a role and the view of remote browsers then go by what is stored. Chains have nothing
  // stored to go by, so forgive() drops what a later action has overtaken.
  // A resume from a remote browser starts no chain again that a limit has stopped. A freeze
  // from there says so too, because its repeat can turn out as a resume. The same for a
  // repeat at the machine, when the last one that was stored came from there. Both are asked:
  // a free repeat from there must never finish a resume of the machine that starts chains.
  function effectOf(intent: Local, primary: Done["primary"]): Effect | null {
    const fromAfar = intent.operationId.startsWith("relay:");
    switch (intent.kind) {
      case "freeze": return { run: () => messages?.freeze(isFrozen.get()!.frozen !== 0, ...fromAfar || lastFromAfar ? [true] : []) };
      // The operator takes part again: agents may write to each other from the start.
      case "chain_resume": return { run: () => messages!.letGoOn!(), goesOn: null };
      case "pause": return intent.paused || fromAfar ? null : { run: () => messages?.letGoOn?.(), goesOn: intent.agentId };
      case "text_wait": return { run: () => messages!.followTextWait!() };
      case "remote_view": return { run: () => shown!.changed(), note: remoteViewNotFollowed };
      case "remote_minutes": return { run: () => proofTime!.changed?.() };
      default: return primary ? { run: () => messages?.primaryChanged?.(primary.role, primary.from, primary.to) } : null;
    }
  }

  // The chains that an earlier action should have started again stay as they are now:
  // for this agent, or for all when none is named.
  function forgive(agentId?: string) {
    for (const [operationId, { goesOn }] of owed) {
      if (goesOn !== undefined && (agentId === undefined || goesOn === agentId)) owed.delete(operationId);
    }
  }

  // Returns what to add to the summary.
  function follow(operationId: string, effect: Effect | null): string {
    if (!effect) return "";
    if (tell(effect.run)) {
      owed.delete(operationId);
      if (effect.goesOn !== undefined) forgive();
    } else owed.set(operationId, effect);
    return owed.has(operationId) ? effect.note ?? notFollowed : "";
  }

  function local(intent: Local, request: string, origin?: ActionOrigin): Outcome {
    let done: Done;
    // A freeze from a remote browser while everything is frozen. No limit may refuse one, so each
    // could add a row. It leaves none, and everything else that a freeze does still happens.
    let again = false;
    try {
      done = tasks.batch(tx => {
        again = intent.kind === "freeze" && intent.enabled && intent.operationId.startsWith("relay:") && tx.policy().frozen;
        const result = perform(tx, intent, origin);
        if (!again) ledger.record(intent, request, tx.now, result, origin);
        return result;
      });
    } catch (error) {
      return refusal(error);
    }
    // Stopped again, or started again by this action. A resume of everything and work
    // without the operator start all chains.
    if (intent.kind === "freeze" || (intent.kind === "unattended" && intent.hours !== null)) forgive();
    if (intent.kind === "revoke" || intent.kind === "remove" || (intent.kind === "pause" && intent.paused)) forgive(intent.agentId);
    if (again) {
      // Without a receipt a repeat does all of this once more, so nothing is owed.
      const effect = effectOf(intent, undefined), note = !effect || tell(effect.run) ? "" : notFollowed;
      tell(() => options.invalidate());
      return confirmed(intent, frozenAlready + note, false);
    }
    if (intent.kind === "freeze") lastFromAfar = intent.operationId.startsWith("relay:");
    const summary = done.summary + follow(intent.operationId, effectOf(intent, done.primary));
    tell(() => options.invalidate());
    return confirmed(intent, summary, false);
  }

  // late: gets an answer that came after the deadline.
  function within<T>(work: () => Promise<T>, late: (answer: T) => void): Promise<T> {
    return new Promise((resolve, reject) => {
      let over = false;
      const timer = setTimeout(() => {
        over = true;
        reject(Error("No answer in time"));
      }, timeoutMs);
      Promise.resolve().then(work).then(answer => { if (over) late(answer); else resolve(answer); })
        .catch(reject).finally(() => clearTimeout(timer));
    });
  }

  // The provider acts first and the receipt follows, so both providers must
  // treat a repeated operationId as the same action.
  // origin: who is named in the receipt, which can be the first of several attempts. now: whose
  // connection brought this one.
  async function delegated(intent: Delegated, request: string, origin?: ActionOrigin, now?: ActionOrigin): Promise<Outcome> {
    const unknown = (who: string): Outcome => ({ status: "unknown", message: `${who} did not answer. ${lookAgain}` });
    if (intent.kind === "message") {
      let to: string[];
      try {
        to = tasks.batch(tx => {
          if (intent.taskId) readTask(tx, intent.taskId);
          return recipients(tx, intent.to);
        });
      } catch (error) {
        return refusal(error);
      }
      const finish = (deliveries: Delivery[]) => deliveries.length
        ? store(intent, request, { summary: sent(deliveries), target: null,
          result: { deliveries: deliveries.map(({ agent, state }) => ({ agent, state })) } }, false, [], origin)
        : denied("failed", "The message service recorded nothing. Nothing was sent.");
      try {
        return finish(await within(() => messages!.send(intent, to, secretProof(intent, now)), finish));
      } catch (error) {
        const refused = refusalOf(error);
        return refused ? denied(refused.code, refused.message) : unknown("The message service");
      }
    }
    // The provider ends these itself, so afterwards nobody could name them.
    const before = sessionsOn(intent);
    const finish = (outcome: Outcome) => outcome.status !== "confirmed" ? outcome
      : store(intent, request, { summary: outcome.summary, target: intent.machineId, result: {} }, outcome.duplicate, before, origin);
    try {
      return finish(await within(() => devices!.act(intent), finish));
    } catch {
      return unknown("Machine pairing");
    }
  }

  // The sessions that end when this machine loses its trust. To take trust away must
  // always work, also when they cannot be read.
  function sessionsOn(intent: Body<"device">): string[] {
    if (intent.action !== "revoke" || !sessions) return [];
    try {
      return tasks.batch(tx => sessions.onMachine(tx, intent.machineId));
    } catch {
      return [];
    }
  }

  // The receipt of something that a provider did. Also after the deadline: the operator
  // was told that the outcome is unknown, and the history then says what happened.
  function store(intent: Delegated, request: string, done: Done, duplicate: boolean, before: string[] = [], origin?: ActionOrigin): Outcome {
    let known;
    try {
      known = tasks.batch(tx => {
        // A repeat and an answer that came late can both arrive here.
        const receipt = ledger.find(intent.operationId);
        if (receipt) return receipt;
        if (intent.kind === "device" && intent.action === "revoke" && sessions) {
          const left = sessions.onMachine(tx, intent.machineId);
          for (const session of left) command(tx, { op: "revoke", session });
          if (left.length) done.summary += ` ${left.length} working ${left.length === 1 ? "session" : "sessions"} ended.`;
          done.result.ended = [...new Set([...before, ...left])];
        }
        ledger.record(intent, request, tx.now, done, origin);
        return null;
      });
    } catch {
      // It happened, but no receipt says so. A retry reaches the provider again.
      return { status: "unknown", message: `It was done, but the workspace service could not record it. ${lookAgain}` };
    }
    if (known) return known.request === request ? confirmed(intent, known.summary, true) : denied("op_conflict", reused);
    tell(() => options.invalidate());
    return confirmed(intent, done.summary, duplicate);
  }

  async function handle(input: unknown, origin?: ActionOrigin): Promise<Outcome> {
    const parsed = parseIntent(input);
    if ("problem" in parsed) return denied("invalid", parsed.problem);
    const { intent } = parsed;
    // Before anything is looked up, so the answer says nothing about what exists. The other
    // providers keep receipts by the same id, and this covers those too.
    if (!mayName(origin, intent.operationId)) return denied("invalid", problemWith("operationId"));
    const request = requestDigest(intent);
    // The receipt comes first, before any version or rule is checked.
    const receipt = ledger.find(intent.operationId);
    if (receipt) {
      if (receipt.request !== request) return denied("op_conflict", reused);
      const effect = owed.get(intent.operationId);
      if (!effect) return confirmed(intent, receipt.summary, true);
      const note = follow(intent.operationId, effect);
      tell(() => options.invalidate());
      return confirmed(intent, receipt.summary + note, true);
    }
    const able = capabilities()[intent.kind];
    // An answer to an identity warning goes to the provider in any case. To
    // keep the current key needs no credential store. It refuses the rest. To take
    // back the mark of an own computer needs none either. Trust can be taken away
    // and a machine forgotten at any time, also while pairing is off.
    const answers = intent.kind === "device" && !!devices &&
      (["disown", "revoke", "forget"].includes(intent.action) || (intent.action === "accept_change" && !!intent.warning));
    if (!answers && !able.available) return denied("unavailable", able.reason);
    if (intent.kind === "device" && ["revoke", "accept_change", "disown"].includes(intent.action) && !sessions) {
      return denied("unavailable", `Working sessions on that machine could not be ended. ${noSessions} Nothing changed.`);
    }
    if (intent.kind !== "message" && intent.kind !== "device") return local(intent, request, origin);

    const first = waiting.get(intent.operationId);
    if (first) {
      if (first.request !== request) return denied("op_conflict", reused);
      const outcome = await first.answer;
      return outcome.status === "confirmed" ? { ...outcome, duplicate: true } : outcome;
    }
    // Counted for each transport, so none can take the places of another.
    if ([...waiting.values()].filter(({ transport }) => transport === origin?.transport).length >= waitingLimit) {
      return denied("failed", "Too many actions wait for an answer. Nothing was sent. Try again in a moment.");
    }
    // The receipt names who asked first, also when a repeat brings the answer. But an attempt without
    // a proof cannot have sent a confirmed secret from afar, so then it names the one that had it.
    const same = `${intent.operationId} ${request}`, earlier = unsure.get(same);
    const by = !unsure.has(same) || (intent.kind === "message" && secretProof(intent, origin) && !secretProof(intent, earlier)) ? origin : earlier;
    const answer = delegated(intent, request, by, origin);
    waiting.set(intent.operationId, { request, answer, transport: origin?.transport });
    try {
      const outcome = await answer;
      if (outcome.status === "confirmed") unsure.delete(same);
      if (outcome.status === "unknown") {
        unsure.set(same, by);
        if (unsure.size > unsureLimit) unsure.delete(unsure.keys().next().value!);
      }
      return outcome;
    } finally {
      waiting.delete(intent.operationId);
    }
  }

  return {
    capabilities,
    audit: ledger.page,
    history: createActionHistory(ledger),
    lastTiers(agentIds) { try { return ledger.lastTiers(agentIds); } catch { return null; } },
    // Never rejects. A fault that nobody expected is reported as unknown.
    async submit(input, origin) {
      try {
        return await handle(input, origin);
      } catch {
        return { status: "unknown", message: `The workspace service met a problem. ${lookAgain}` };
      }
    }
  };
}
