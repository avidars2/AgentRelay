// #62. Wakes an idle chat when a text waits for it, through its client's own
// way. A wake is the fixed notice and nothing else. Two kinds of way:
// - Codex: the service starts `codex queue` for the thread of that agent.
// - Claude Code and Antigravity: the chat's side holds a wait open that hands
//   nothing over, and the service ends it. It cannot reach a chat without one.
// Rules for both: one wake for each text, a limit for each hour, one for each
// agent and one for all of them together, the switches of the operator, and none while something stops the agent. A wake that is refused
// leaves its text waiting. When it is allowed again, one wake covers all of them.
import type { DatabaseSync } from "node:sqlite";
import type { Reach, WakeRoute, Wakes, WakeSetting, WorkspaceView } from "../../../dashboard/src/contracts.js";
import type { MessageService, Timers } from "../messages/index.js";
import type { Stop, StopCode } from "../text/client-frames.js";
import type { ClientTransport } from "../text/client-transport.js";
import type { createClientCalls } from "../text/clients.js";
import type { Kinds } from "../text/router.js";
import type { AskCodex } from "./codex.js";
import { openWakeStore, wakeLimits } from "./store.js";

export { totalLimits, wakeLimits } from "./store.js";
export type Waking = NonNullable<WorkspaceView["waking"]>;
export type Report = { reach: Reach | null; wake: WakeSetting | null; wakes?: Wakes };
type Chats = Pick<ReturnType<typeof createClientCalls>, "chats" | "prod" | "anyToWake" | "unsettledUntil">;
type Chat = NonNullable<ReturnType<ReturnType<Chats["chats"]>["get"]>>;

// A program that could not be started is not tried again before this.
const tryAgainMs = 10 * 60_000;
// A Codex chat whose connector called this recently is in a turn. A notice would
// queue behind that turn, although the chat reads its texts within it.
const quietMs = 20_000;
// Codex wakes in a row that a chat may leave unread.
const mostIgnored = 2;
const minuteMs = 60_000;
const stops: Record<StopCode, string> = {
  expired: "The working session of this agent has ended.", frozen: "Everything is frozen, or the machine of this agent.",
  paused: "This agent is paused.", usage: "This agent has used up its usage.",
  untrusted: "The machine of this agent is not trusted now."
};
const reasons = {
  away: "This chat is not connected. After a restart of the service it connects again by itself within a few minutes, while its client runs. If it does not, ask the chat to call status.",
  all: "You turned waking off for the whole workspace.",
  agent: "You turned waking off for this agent.",
  shared: "Another agent named the same chat, so nobody knows whose it is.",
  contested: "It is not clear whose chat this is. Another agent has named it too, or this agent named another chat before. " +
    "Revoke the access of the agent that is false or old.",
  ignored: "This chat did not read its last two wakes. It gets no further notice before it looks at its inbox itself.",
  program: "The Codex program could not be started on this computer.",
  none: "Its connector named no way to wake it.",
  plugin: "The AgentRelay plugin does not listen in this chat now.",
  listen: "This chat does not listen now."
};
// The time of day on this computer, up to the full minute, so it is never too early.
const clockOf = (at: number) => new Date(Math.ceil(at / minuteMs) * minuteMs)
  .toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const minutesTo = (at: number, now: number) => Math.ceil((at - now) / minuteMs);
function unsettled(until: number, now: number) {
  const left = minutesTo(until, now);
  return "After its start, the service wakes no Codex chat before every agent with a running session has connected again, " +
    `but it waits ten minutes at most. ${left} ${left === 1 ? "minute is" : "minutes are"} left.`;
}

export function createWakes({ db, clock, timers, messages, transport, kinds, stopOf, chats, askCodex, changed }: {
  db: DatabaseSync;
  clock: () => number;
  timers: Timers;
  messages: Pick<MessageService, "waiting" | "waitingFor" | "onChange">;
  transport: Pick<ClientTransport, "onWaiting">;
  kinds: Pick<Kinds, "of">;
  stopOf(agent: string): Stop | null;
  // The calls of connected chats. Null while the service still starts.
  chats(): Chats | null;
  // Absent: this service never starts Codex.
  askCodex?: AskCodex;
  // Something that report() or waking() tells has changed.
  changed(): void;
}) {
  const store = openWakeStore(db);
  // The Codex programs that still run, by agent.
  const running = new Map<string, () => void>();
  let brokenUntil = 0;
  // When the first Codex chat in a turn, with a text that waits, may be woken.
  let quietAt: number | null = null;
  let timer: unknown;
  let queued = false;
  // Set while review() asks the open waits in their order.
  let inOrder = false;
  let closed = false;

  // Why no wake of this agent may go on now, or null.
  function stopped(agent: string, { shared }: Chat): string | null {
    const stop = stopOf(agent);
    if (stop) return stops[stop.code];
    if (!store.all()) return reasons.all;
    if (!store.setting(agent).enabled) return reasons.agent;
    return shared ? reasons.shared : null;
  }
  // Why no new one may start.
  function barred(agent: string, chat: Chat): string | null {
    const reason = stopped(agent, chat);
    if (reason) return reason;
    const { perHour } = store.setting(agent);
    if (store.lastHour(agent, clock()) >= perHour) return `It had ${perHour} ${perHour === 1 ? "wake" : "wakes"} in the last hour, which is its limit.`;
    const total = store.total(clock());
    return total.roomAt === null ? null
      : `The whole workspace had ${total.lastHour} ${total.lastHour === 1 ? "wake" : "wakes"} in the last hour, and its limit is ${total.perHour}. ` +
        `There is room again at ${clockOf(total.roomAt)}.`;
  }
  // Notices that nobody reads would collect in Codex and run one after another.
  const codexBarred = (agent: string, { contested }: Chat) => contested ? reasons.contested
    : store.ignored(agent) >= mostIgnored ? reasons.ignored : !askCodex || clock() < brokenUntil ? reasons.program : null;

  // Counted once for each text, whatever the reason becomes later.
  function refuse(agent: string, route: WakeRoute, texts: string[], reason: string) {
    const news = store.fresh(agent, texts, []);
    if (!news.length) return;
    store.add({ agent, route, outcome: "refused", reason, at: clock() }, news);
    changed();
  }

  function ask(agent: string, route: WakeRoute, texts: string[]) {
    // Stored first. After a crash in between the wake is missing, never doubled.
    const seq = store.add({ agent, route, outcome: "asked", reason: null, at: clock() }, texts);
    plan();
    changed();
    return seq;
  }

  function wakeCodex(agent: string, thread: string, texts: string[]) {
    const seq = ask(agent, "codex", texts);
    // At most one program for each agent.
    running.get(agent)?.();
    running.delete(agent);
    const notStarted = () => {
      if (closed) return;
      brokenUntil = clock() + tryAgainMs;
      running.delete(agent);
      store.refuse(seq, reasons.program);
      plan();
      changed();
      // It spent nothing, so another agent may have its place in the total.
      soon();
    };
    try { running.set(agent, askCodex!(thread, notStarted)); } catch { notStarted(); }
  }

  // Looks at every text that waits. Called after anything that may have
  // changed whether an agent may be woken. Outside a transaction.
  function review() {
    queued = false;
    const calls = chats();
    if (closed || !calls || (!running.size && !calls.anyToWake())) return;
    const now = calls.chats();
    for (const [agent, end] of running) {
      const chat = now.get(agent);
      if (chat && !stopped(agent, chat)) continue;
      running.delete(agent);
      end();
    }
    quietAt = null;
    // When the workspace has less room than agents that wait, those with the
    // fewest wakes in the last hour go first, then the one whose text is older:
    // waiting() names them by their oldest text, and a sort keeps that order.
    const waiting = [...messages.waiting().keys()].map(agent => ({ agent, had: store.lastHour(agent, clock()) }))
      .sort((a, b) => a.had - b.had);
    inOrder = true;
    try { for (const { agent } of waiting) lookAt(agent, now, calls); } finally { inOrder = false; }
    plan();
  }
  function lookAt(agent: string, now: ReturnType<Chats["chats"]>, calls: Chats) {
    const chat = now.get(agent);
    if (kinds.of(agent) !== "client" || !chat) return;
    // An open wait is asked itself. See tell(). Its end starts no turn in Codex.
    if ((chat.route !== "codex" && calls.prod(agent)) || chat.route === "none") return;
    const texts = messages.waitingFor(agent);
    if (!store.fresh(agent, texts, ["refused"]).length) return;
    const reason = barred(agent, chat) ?? (chat.route === "codex" ? codexBarred(agent, chat) : null);
    if (reason) refuse(agent, chat.route, texts, reason);
    // A second notice would only queue behind the first one.
    else if (chat.thread !== null && chat.unsettled === null && !store.isOpen(agent, clock())) {
      const free = chat.calledAt === null ? 0 : chat.calledAt + quietMs;
      if (free > clock()) quietAt = Math.min(quietAt ?? free, free);
      else wakeCodex(agent, chat.thread, texts);
    }
  }
  // Several reasons at once need one look.
  function soon() {
    if (queued || closed) return;
    queued = true;
    queueMicrotask(() => { try { review(); } catch { /* The next change looks again. */ } });
  }

  // One timer, for the next moment that changes something without a commit.
  function plan() {
    if (timer !== undefined) timers.clear(timer);
    timer = undefined;
    if (closed) return;
    const now = clock();
    const hold = chats()?.unsettledUntil() ?? null;
    // The reason names the minutes that are left, so each one changes the view.
    const minute = hold === null ? null : hold - (minutesTo(hold, now) - 1) * minuteMs;
    const due = [store.nextEnd(now), minute, brokenUntil > now ? brokenUntil : null, quietAt]
      .filter(at => at !== null);
    if (due.length) timer = timers.set(tick, Math.max(1, Math.min(...due) - now));
  }
  function tick() {
    timer = undefined;
    try {
      store.lapse(clock());
      review();
    } catch { /* The next change looks again. */ }
    plan();
    changed();
  }

  // What the last service asked for and nobody read in time.
  store.lapse(clock());
  const listening = [messages.onChange(soon), transport.onWaiting(soon)];

  return {
    // Whether the open wait of this agent may say now that a text waits. If so
    // that is a wake, and it is counted. again: the chat itself starts to
    // listen, so it may hear once more of what it has not read. The plugin of
    // Claude Code starts by itself, so there a look at the inbox must lie between.
    tell(agent: string, again: boolean): boolean {
      const chat = chats()?.chats().get(agent);
      // Codex starts no turn when a tool call ends. It has its own way.
      if (closed || !chat || chat.route === "codex") return false;
      // Several may hear of a text at once, for example after a freeze. The order
      // of review() decides who gets the room that is left. It asks this wait again.
      if (!again && !inOrder) { soon(); return false; }
      const route = chat.route === "claude-code" ? chat.route : "listen";
      const texts = messages.waitingFor(agent);
      if (!store.fresh(agent, texts, !again ? ["refused"] : route === "listen" ? ["refused", "looked", "asked"] : ["refused", "looked"]).length) {
        return false;
      }
      const reason = barred(agent, chat);
      if (reason) refuse(agent, route, texts, reason);
      else ask(agent, route, texts);
      return !reason;
    },
    // The chat called its inbox itself. The only proof that a wake worked.
    read(agent: string) {
      if (!store.read(agent)) return;
      changed();
      soon();
    },
    review: soon,

    // For the operator's actions, inside their transaction.
    // Only the machine where a chat joined can wake it.
    applies: (agent: string) => !["guest", "remote"].includes(kinds.of(agent)!),
    set: store.set,
    setAll: store.setAll,
    setTotal: store.setTotal,

    // For the view.
    waking: (): Waking => ({ enabled: store.all(), perHour: wakeLimits.first, mostPerHour: wakeLimits.most, total: store.total(clock()) }),
    // One look at the connections for all agents of a view.
    report(): (agent: string) => Report {
      const now = chats()?.chats();
      function reachOf(agent: string): Reach {
        const chat = now?.get(agent);
        const never = (reason: string): Reach => ({ way: "on request", reason });
        if (!chat) return never(reasons.away);
        // Whatever else stops it, that stays so.
        if (chat.route === "none") return never(reasons.none);
        const reason = barred(agent, chat);
        if (reason) return never(reason);
        switch (chat.route) {
          case "codex": {
            const why = codexBarred(agent, chat) ?? (chat.unsettled === null ? null : unsettled(chat.unsettled, clock()));
            return why ? never(why) : { way: "wakes", reason: null };
          }
          case "claude-code": return chat.listening ? { way: "wakes", reason: null } : never(reasons.plugin);
          case "listen": return chat.listening ? { way: "wakes while it listens", reason: null }
            : { way: "at the next turn", reason: reasons.listen };
        }
      }
      return agent => kinds.of(agent) !== "client" ? { reach: null, wake: null }
        : { reach: reachOf(agent), wake: store.setting(agent), wakes: { lastHour: store.lastHour(agent, clock()), days: store.days(agent) } };
    },
    history: store.history,

    close() {
      closed = true;
      if (timer !== undefined) timers.clear(timer);
      for (const stop of listening) stop();
      for (const end of running.values()) end();
      running.clear();
    }
  };
}
export type WakeService = ReturnType<typeof createWakes>;
