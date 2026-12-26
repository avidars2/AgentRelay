// #62. Wakes an idle chat when a text waits for it, through its client's own
// way. A wake is the fixed notice and nothing else. Two kinds of way:
// - Codex: the service starts `codex queue` for the thread of that agent.
// - Claude Code and Antigravity: the chat's side holds a wait open that hands
//   nothing over, and the service ends it. It cannot reach a chat without one.
// Rules for both: one wake for each text, a limit for each hour, one for each
// agent and one for all of them together, which a text of the operator passes, and one
// from another computer of his only so often in an hour (own.ts), the
// switches of the operator, and none while something stops the agent. A wake that is
// refused leaves its text waiting. When it is allowed again, one wake covers all of them.
import type { DatabaseSync } from "node:sqlite";
import type { Agent, CodexProgram, Reach, WakeRoute, Wakes, WakeSetting, WorkspaceView } from "../../../dashboard/src/contracts.js";
import type { MessageService, Timers } from "../messages/index.js";
import type { Stop, StopCode } from "../text/client-frames.js";
import type { ClientTransport } from "../text/client-transport.js";
import type { createClientCalls } from "../text/clients.js";
import type { OwnComputers } from "../text/own.js";
import type { Kinds } from "../text/router.js";
import { codexQueue } from "./codex.js";
import { plain, startOf, type FindCodex, type Found, type Place } from "./programs.js";
import { holdLimits, openWakeStore, wakeLimits, type CountedRoute } from "./store.js";

export { holdLimits, totalLimits, wakeLimits } from "./store.js";
export type Waking = NonNullable<WorkspaceView["waking"]>;
export type Report = { reach: Reach | null; wake: WakeSetting | null; wakes?: Wakes; wakeProgram?: Agent["wakeProgram"] };
type Chats = Pick<ReturnType<typeof createClientCalls>, "chats" | "prod" | "hand" | "workplaces" | "anyToWake" | "unsettledUntil" | "mayReturnUntil">;
// One look at the inbox. takes: whether it may have this text. count: call it with
// the texts that it got. until: when a look gets the texts that were held back, or
// null when none was.
export type Look = { takes(text: string): boolean; count(taken: readonly string[]): void; until: string | null };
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
  ignored: "This chat did not read its last two wake-ups. It gets no further notice before it looks at its inbox itself.",
  program: "The Codex program could not be started on this computer.",
  noProgram: "No Codex program that AgentRelay may start was found on this computer. Install Codex, or name its program " +
    "when you start the dashboard.",
  launcher: "No Codex program that AgentRelay may start was found on this computer. The launcher of npm is there, and AgentRelay does not start it. " +
    "Under Waking and chains on the page you see what to do.",
  inFolder: "The Codex program, or the one that runs it, is in a folder where a chat works or has worked, so AgentRelay does not start it. " +
    "Under Waking and chains on the page you see which folder. Name another program when you start the dashboard, or look at this one and remove the folder there.",
  runner: "AgentRelay does not start the Codex program or what runs it. Under Waking and chains on the page you see why.",
  none: "Its connector named no way to wake it.",
  plugin: "The AgentRelay plugin does not listen in this chat now.",
  listen: "This chat does not listen now."
};
// The time of day on this computer, up to the full minute, so it is never too early.
const clockOf = (at: number) => new Date(Math.ceil(at / minuteMs) * minuteMs)
  .toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
// Texts are numbered in the order in which they were stored.
const minutesTo = (at: number, now: number) => Math.ceil((at - now) / minuteMs);
function unsettled(until: number, now: number) {
  const left = minutesTo(until, now);
  return "After its start, the service wakes no Codex chat before every agent with an active working session has connected again, " +
    `but it waits ten minutes at most. ${left} ${left === 1 ? "minute is" : "minutes are"} left.`;
}

export function createWakes({ db, clock, timers, messages, own, transport, kinds, stopOf, chats, codex, nameOf, changed }: {
  db: DatabaseSync;
  clock: () => number;
  timers: Timers;
  messages: Pick<MessageService, "waiting" | "waitingFor" | "waitingFromOperator" | "waitingFromOwn" | "onChange">;
  // How often his messages from another computer may still pass a limit.
  own: Pick<OwnComputers, "mayWake" | "hasWoken" | "woken" | "lift" | "notWoken" | "roomAt">;
  transport: Pick<ClientTransport, "onWaiting">;
  kinds: Pick<Kinds, "of">;
  stopOf(agent: string): Stop | null;
  // The calls of connected chats. Null while the service still starts.
  chats(): Chats | null;
  // The program that the operator named, or how to find one. Absent: this
  // service never starts Codex.
  codex?: string | FindCodex;
  // The name of an agent, also of one whose access was revoked.
  nameOf(agent: string): string | null;
  // Something that report() or waking() tells has changed.
  changed(): void;
}) {
  const store = openWakeStore(db);
  // What was found, and when it was last looked for.
  let found: Found = { programs: [], refused: [] };
  let lookedAt = 0;
  // How each program is started, with the folders of chats in startedWith. Every rebuild
  // of the view asks. find() forgets it, also right before a start.
  const started = new Map<string, ReturnType<typeof startOf>>();
  let startedWith = "";
  // The Codex programs that still run, by agent.
  const running = new Map<string, () => void>();
  // Those that could not be started, and until when they are not tried again.
  const broken = new Map<string, number>();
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
  // The limits on wakes. They hold back texts of agents only. See barred().
  function overLimit(agent: string): string | null {
    const { perHour } = store.setting(agent);
    if (store.lastHour(agent, clock()) >= perHour) return `It had ${perHour} ${perHour === 1 ? "wake-up" : "wake-ups"} in the last hour, which is its wake limit.`;
    const total = store.total(clock());
    return total.roomAt === null ? null
      : `The whole workspace had ${total.lastHour} ${total.lastHour === 1 ? "wake-up" : "wake-ups"} in the last hour, and its limit is ${total.perHour}. ` +
        `There is room again at ${clockOf(total.roomAt)}.`;
  }
  // Texts of the operator that no wake was asked for yet. A limit does not hold them
  // back. One that was asked for lifts nothing, so no later text of an agent and no
  // new listen of the chat can use it.
  const ownTexts = (agent: string) => store.fresh(agent, messages.waitingFromOperator(agent), ["refused"]).length > 0;
  // What passes a limit now: a text of the operator, or null. pays: the message from
  // another computer of his that lifts it, which uses up one of its lifts. Whoever goes on calls
  // use() with it.
  type Pass = { pays: string | null };
  function passOf(agent: string, fresh: boolean): Pass | null {
    if (fresh ? ownTexts(agent) : messages.waitingFromOperator(agent).length) return { pays: null };
    const from = messages.waitingFromOwn(agent);
    const pays = from.length ? own.mayWake(fresh ? store.fresh(agent, from, ["refused"]) : from) : null;
    return pays === null ? null : { pays };
  }
  // The answer of lift() cannot be no: passOf() has asked, and nothing else runs in between.
  const use = (pass: Pass | null) => { if (pass && pass.pays !== null) own.lift(pass.pays, "wake"); };
  // The reason of a limit, for all texts that wait. One of his from another computer that
  // can still lift it waits only because there is no lift left.
  function limitReason(agent: string, limit: string, fresh = false) {
    const from = messages.waitingFromOwn(agent);
    const at = (fresh ? store.fresh(agent, from, ["refused"]) : from).some(message => !own.hasWoken(message)) ? own.roomAt() : null;
    return at === null ? limit : `${limit} Your messages from your other computers have lifted limits here as often as you allow in one hour. ` +
      `The next one can at ${clockOf(at)}.`;
  }
  // The pass for a wait that may take texts now, by agent, until it takes the first one.
  const passes = new Map<string, Pass>();
  // Why no new one may start for the texts that wait, or what lifts the limit for it.
  function barred(agent: string, chat: Chat): { reason: string } | { reason: null; pass: Pass | null } {
    const reason = stopped(agent, chat);
    if (reason) return { reason };
    const limit = overLimit(agent);
    const pass = limit === null ? null : passOf(agent, true);
    return limit && !pass ? { reason: limitReason(agent, limit, true) } : { reason: null, pass };
  }
  // Notices that nobody reads would collect in Codex and run one after another.
  function codexBarred(agent: string, chat: Chat, places: readonly Place[]) {
    if (chat.contested) return reasons.contested;
    if (store.ignored(agent) >= mostIgnored) return reasons.ignored;
    const choice = programFor(chat, places);
    return typeof choice === "string" ? choice : clock() < (broken.get(choice.program.program) ?? 0) ? reasons.program : null;
  }

  // Where chats work now, and where they said before that they do.
  const working = (): Place[] => chats()?.workplaces() ?? [];
  const placesNow = () => [...working(), ...store.folders()];
  // Looks for the programs again. They can move with an update.
  function find() {
    const before = JSON.stringify(found);
    lookedAt = clock();
    started.clear();
    if (typeof codex === "string") found = { programs: [{ program: codex, from: "named", version: null }], refused: [], path: process.env.PATH ?? "" };
    else if (codex) try { found = codex(); } catch { found = { programs: [], refused: [] }; }
    if (JSON.stringify(found) !== before) changed();
  }
  // The program that wakes this chat, or why there is none. The version that the
  // chat says only chooses between those that were found. Without one that fits,
  // the first is used, and the page says so. One that is blocked gives way.
  function programFor({ version }: Chat, places: readonly Place[]): { program: CodexProgram; path: string; fits: boolean; insteadOf?: string } | string {
    if (!found.programs.length) return codex === undefined ? reasons.program : found.refused.some(item => item.launcher) ? reasons.launcher : reasons.noProgram;
    const fits = (program: CodexProgram) => version !== null && program.version === version;
    let reason = reasons.runner;
    const inOrder = [...found.programs.filter(fits), ...found.programs.filter(program => !fits(program))];
    for (const program of inOrder) {
      const start = starts(program, places);
      if ("path" in start) return { program, path: start.path, fits: fits(program), ...program !== inOrder[0] && { insteadOf: inOrder[0]!.program } };
      if ("places" in start) reason = reasons.inFolder;
    }
    return reason;
  }
  function starts(program: CodexProgram, places: readonly Place[]) {
    // Only for the folders of now, or it would grow with every chat that comes and goes.
    const at = JSON.stringify(places), key = JSON.stringify(program);
    if (at !== startedWith) started.clear();
    startedWith = at;
    let start = started.get(key);
    if (!start) started.set(key, start = startOf(program.program, found.path ?? process.env.PATH ?? "", places, { named: program.from === "named", ...found.written && { written: found.written } }));
    return start;
  }

  // What the page shows of it.
  function searched(): NonNullable<Waking["codex"]> {
    const places = placesNow();
    const all = found.programs.map(program => ({ program, start: starts(program, places) }));
    // A found one was refused by the search already. This is for a named one.
    const refused = all.flatMap(({ program: { program, from }, start }) => "why" in start ? [{ program, from, why: start.why }] : []);
    const folders = foldersOf(all.flatMap(({ start }) => "places" in start ? start.places : []));
    const blockedBy = (places: Place[]) => [...new Set(places.map(({ folder }) => folders.get(plain(folder))!.folder))];
    return { programs: all.flatMap(({ program, start }) => "why" in start ? [] : [{ ...program, ..."places" in start && { blockedBy: blockedBy(start.places) } }]),
      refused: [...found.refused, ...refused], ...found.unchecked && { unchecked: true as const }, ...folders.size && { folders: [...folders.values()] } };
  }
  // The folders that keep a program from being started, each with its chats.
  function foldersOf(places: readonly Place[]) {
    const rows = new Map<string, { folder: string; agents: Set<string> }>();
    for (const { agent, folder } of places) {
      const row = rows.get(plain(folder)) ?? { folder, agents: new Set() };
      row.agents.add(agent);
      rows.set(plain(folder), row);
    }
    const now = new Set(working().map(({ folder }) => plain(folder)));
    return new Map([...rows].map(([key, { folder, agents }]) => [key, { folder, here: now.has(key), chats: [...agents].map(id => ({ id, name: nameOf(id) })) }]));
  }

  // Counted once for each text, whatever the reason becomes later.
  function refuse(agent: string, route: CountedRoute, texts: string[], reason: string) {
    const news = store.fresh(agent, texts, []);
    if (!news.length) return;
    store.add({ agent, route, outcome: "refused", reason, at: clock() }, news);
    changed();
  }

  function ask(agent: string, route: WakeRoute, texts: string[], pass: Pass | null) {
    use(pass);
    // Stored first. After a crash in between the wake is missing, never doubled.
    const seq = store.add({ agent, route, outcome: "asked", reason: null, at: clock() }, texts);
    plan();
    changed();
    return seq;
  }

  function wakeCodex(agent: string, thread: string, texts: string[], { program, path }: { program: CodexProgram; path: string }, pass: Pass | null) {
    const seq = ask(agent, "codex", texts, pass);
    // At most one program for each agent.
    running.get(agent)?.();
    running.delete(agent);
    // Both of these run in an event of the program. Nobody catches a fault there, and it
    // would end the service.
    const notStarted = () => {
      if (closed) return;
      broken.set(program.program, clock() + tryAgainMs);
      running.delete(agent);
      takeBack();
    };
    let refused = false, pays = pass?.pays ?? null;
    // Until all of it is stored the wake stays counted and a lift of a limit used up, and it
    // is tried again. Otherwise nothing would look at these texts again.
    function takeBack() {
      if (closed) return;
      try {
        if (!refused) {
          // The chat may have looked meanwhile. Then the wake is spent, and its lift too.
          if (!store.refuse(seq, reasons.program)) pays = null;
          refused = true;
        }
        if (pays !== null) own.notWoken(pays);
      } catch { timers.set(takeBack, minuteMs); }
      plan();
      try { changed(); } catch { /* The next change shows it. */ }
      // It spent nothing, so another agent may have its place in the total.
      soon();
    }
    // It stays counted and is not asked again, because nobody knows what the program did.
    const failed = () => {
      if (closed) return;
      try {
        store.fail(seq);
        changed();
      } catch { /* The page does not say it then. */ }
    };
    const askCodex = codexQueue(program.program, process.env, undefined, path);
    try { running.set(agent, askCodex(thread, notStarted, failed)); } catch { notStarted(); }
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
    if (clock() - lookedAt >= minuteMs && [...now.values()].some(({ route }) => route === "codex")) find();
    quietAt = null;
    // When the workspace has less room than agents that wait, a text of the operator
    // goes first, because it is not held back and takes room. Then those with the
    // fewest wakes in the last hour, then the one whose text is older: waiting()
    // names them by their oldest text, and a sort keeps that order.
    const names = [...messages.waiting().keys()];
    const { perHour, lastHour } = store.total(clock());
    const tight = perHour - lastHour < names.length;
    const waiting = names.map(agent => ({ agent, had: tight && ownTexts(agent) ? -1 : store.lastHour(agent, clock()) }))
      .sort((a, b) => a.had - b.had);
    inOrder = true;
    try { for (const { agent } of waiting) lookAt(agent, now, calls); } finally { inOrder = false; }
    plan();
  }
  function lookAt(agent: string, now: ReturnType<Chats["chats"]>, calls: Chats) {
    const chat = now.get(agent);
    if (kinds.of(agent) !== "client" || !chat) return;
    // A chat in a turn that holds a wait open gets them there, as today also with
    // waking turned off. Only the limits hold for it. See mayHand().
    if (calls.hand(agent)) return;
    // An open wait is asked itself. See tell(). Its end starts no turn in Codex.
    if ((chat.route !== "codex" && calls.prod(agent)) || chat.route === "none") return;
    const texts = messages.waitingFor(agent);
    if (!store.fresh(agent, texts, ["refused"]).length) return;
    const bar = barred(agent, chat);
    const reason = bar.reason ?? (chat.route === "codex" ? codexBarred(agent, chat, placesNow()) : null);
    if (reason) refuse(agent, chat.route, texts, reason);
    // A second notice would only queue behind the first one.
    else if (chat.thread !== null && chat.unsettled === null && !store.isOpen(agent, clock())) {
      const free = chat.calledAt === null ? 0 : chat.calledAt + quietMs;
      if (free > clock()) quietAt = Math.min(quietAt ?? free, free);
      else {
        // Checked again right before it is started.
        find();
        const choice = programFor(chat, placesNow());
        if (typeof choice === "string") refuse(agent, chat.route, texts, choice);
        else wakeCodex(agent, chat.thread, texts, choice, bar.reason === null ? bar.pass : null);
      }
    }
    // Nobody tells when a program is installed.
    if (chat.route === "codex" && typeof programFor(chat, placesNow()) === "string") quietAt = Math.min(quietAt ?? Infinity, clock() + tryAgainMs);
  }
  // Several reasons at once need one look.
  function soon() {
    if (queued || closed) return;
    queued = true;
    queueMicrotask(() => { try { review(); } catch { /* The next change looks again. */ } });
  }

  // One timer, for the next moment that changes something without a commit. Throws nothing,
  // because a fault in a timer would end the service.
  function plan() {
    if (timer !== undefined) timers.clear(timer);
    timer = undefined;
    if (closed) return;
    const now = clock();
    let due: number[];
    try {
      const hold = chats()?.unsettledUntil() ?? null;
      // The reason names the minutes that are left, so each one changes the view.
      const minute = hold === null ? null : hold - (minutesTo(hold, now) - 1) * minuteMs;
      due = [store.nextEnd(now), minute, quietAt, ...[...broken.values()].filter(at => at > now)]
        .filter(at => at !== null);
    } catch { due = [now + minuteMs]; } // The store cannot be read now.
    if (due.length) timer = timers.set(tick, Math.max(1, Math.min(...due) - now));
  }
  function tick() {
    timer = undefined;
    // This is the look that it stands for. review() does not get to it when no chat is
    // left to wake, and a time that has passed would set the next timer at once, again and again.
    if (quietAt !== null && quietAt <= clock()) quietAt = null;
    try {
      store.lapse(clock());
      review();
    } catch { /* The next change looks again. */ }
    plan();
    changed();
  }

  if (codex !== undefined) find();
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
      const route = chat.route === "claude-code" ? chat.route : "listen";
      const texts = messages.waitingFor(agent);
      if (!texts.length || !store.fresh(agent, texts, !again ? ["refused"] : route === "listen" ? ["refused", "looked", "asked"] : ["refused", "looked"]).length) {
        return false;
      }
      // Several may hear of a text at once, for example after a freeze. The order
      // of review() decides who gets the room that is left. It asks this wait again.
      if (!again && !inOrder) { soon(); return false; }
      const bar = barred(agent, chat);
      if (bar.reason !== null) refuse(agent, route, texts, bar.reason);
      else ask(agent, route, texts, bar.pass);
      return bar.reason === null;
    },
    // Whether an open wait of this agent may be handed what waits now. The two
    // limits bound every way that starts or prolongs a turn without the user, so
    // they hold here too, and here too not for a text of the operator. first: the
    // chat calls it just now. Otherwise review() decides who gets the room.
    mayHand(agent: string, first: boolean): boolean {
      if (closed) return false;
      if (!first && !inOrder) { soon(); return false; }
      const texts = messages.waitingFor(agent);
      if (!texts.length) return false;
      passes.delete(agent);
      const limit = overLimit(agent);
      if (!limit) return true;
      const pass = passOf(agent, false);
      if (pass) passes.set(agent, pass);
      else refuse(agent, "wait", texts, limitReason(agent, limit));
      return pass !== null;
    },
    // A text that comes while the wait is open. When not, review() decides.
    hasRoom(agent: string) {
      const room = !closed && !db.isTransaction && overLimit(agent) === null;
      if (room) passes.delete(agent);
      return room;
    },
    // The wait hands texts over. Stored before the answer leaves. The change of its
    // texts, which follows, is announced by the messages.
    count(agent: string) {
      use(passes.get(agent) ?? null);
      passes.delete(agent);
      store.handed(agent, clock(), "wait");
      plan();
    },
    // The chat looks at its inbox. The first call that hands texts over uses up every wake
    // before it. When that is a look, it may have all that waits by then, and costs nothing more. So does what a wake was
    // asked for, always, with the texts before it. Any other look that takes a text
    // counts like a wake. At a limit such texts are handed over only once in a
    // while, and always beside a text of the operator.
    look(agent: string): Look {
      const texts = messages.waitingFor(agent);
      const paid = texts.length ? store.paid(agent, clock()) : { wake: null, rest: new Set<string>() };
      const alone = new Set(!texts.length || paid.wake !== null ? []
        : store.fresh(agent, texts, ["refused"]).filter(text => !paid.rest.has(text)));
      const reached = alone.size ? overLimit(agent) : null;
      const pass = reached === null ? null : passOf(agent, false);
      const limit = pass ? null : reached;
      const until = limit ? store.extraAt(agent) : 0;
      const rest = until > clock() ? new Set(texts.slice(texts.findLastIndex(text => !alone.has(text)) + 1)) : new Set<string>();
      if (rest.size) refuse(agent, "inbox", [...rest], limitReason(agent, limit!));
      return {
        takes: text => !rest.has(text),
        count(taken) {
          if (paid.wake !== null && taken.length) return store.pay(agent, paid.wake, texts.filter(text => !taken.includes(text)), clock());
          if (!taken.some(text => alone.has(text))) return;
          use(pass);
          store.handed(agent, clock(), "inbox", limit !== null && until <= clock());
          plan();
        },
        until: rest.size ? clockOf(until) : null
      };
    },
    keepFolder: store.keepFolder,
    // Whether a limit holds back what waits for this agent.
    limited: (agent: string) => overLimit(agent) !== null && passOf(agent, false) === null,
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
    setHold: store.setHold,
    // Whose folder it was, or why it stays.
    dropFolder(folder: string): { agent: string } | { until: string } | "here" | "unknown" {
      const same = (item: Place) => plain(item.folder) === plain(folder);
      const kept = store.folders().filter(same);
      if (working().some(same)) return "here";
      if (!kept.length) return "unknown";
      // Its chat can go on working for a while before it connects again.
      const until = Math.max(0, ...kept.map(({ agent }) => chats()?.mayReturnUntil(agent) ?? 0));
      if (until) return { until: clockOf(until) };
      store.dropFolder(folder);
      return kept[0]!;
    },

    // Whether a chat was woken for a message already, so that it lifts no limit any more.
    // Asked once for each view, and the store only when such a message waits.
    hadWake(): (agent: string, message: string) => boolean {
      let woken: Set<string> | undefined;
      return (agent, message) => (woken ??= own.woken()).has(message) || !store.fresh(agent, [message], ["refused"]).length;
    },

    // As they are stored now. Null: nothing here wakes this agent.
    settingOf: (agent: string) => kinds.of(agent) === "client" ? store.setting(agent) : null,
    totalPerHour: () => store.total(clock()).perHour,

    // For the view.
    waking: (): Waking => ({ enabled: store.all(), perHour: wakeLimits.first, mostPerHour: wakeLimits.most, total: store.total(clock()),
      inboxHold: { minutes: store.hold(), least: holdLimits.least, most: holdLimits.most },
      ...codex !== undefined && { codex: searched() } }),
    // One look at the connections for all agents of a view.
    report(): (agent: string) => Report {
      const now = chats()?.chats();
      let known: Place[] | undefined;
      const places = () => known ??= placesNow();
      function reachOf(agent: string): Reach {
        const chat = now?.get(agent);
        const never = (reason: string): Reach => ({ way: "on request", reason });
        if (!chat) return never(reasons.away);
        // Whatever else stops it, that stays so.
        if (chat.route === "none") return never(reasons.none);
        const stop = stopped(agent, chat);
        if (stop) return never(stop);
        const limit = overLimit(agent);
        return limit ? { ...never(limit), yours: wayOf(agent, chat) } : wayOf(agent, chat);
      }
      // As if no limit was reached.
      function wayOf(agent: string, chat: Chat): Reach {
        const never = (reason: string): Reach => ({ way: "on request", reason });
        switch (chat.route) {
          case "none": return never(reasons.none);
          case "codex": {
            const why = codexBarred(agent, chat, places()) ?? (chat.unsettled === null ? null : unsettled(chat.unsettled, clock()));
            return why ? never(why) : { way: "wakes", reason: null };
          }
          case "claude-code": return chat.listening ? { way: "wakes", reason: null } : never(reasons.plugin);
          case "listen": return chat.listening ? { way: "wakes while it listens", reason: null }
            : { way: "at the next turn", reason: reasons.listen };
        }
      }
      function programOf(agent: string): Pick<Report, "wakeProgram"> {
        const chat = now?.get(agent);
        const choice = chat?.route === "codex" ? programFor(chat, places()) : "";
        if (typeof choice === "string") return {};
        const { program: { program, from }, fits, insteadOf } = choice;
        return { wakeProgram: { program, from, fits, ...insteadOf !== undefined && { insteadOf } } };
      }
      return agent => kinds.of(agent) !== "client" ? { reach: null, wake: null }
        : { reach: reachOf(agent), wake: store.setting(agent), ...programOf(agent), wakes: { lastHour: store.lastHour(agent, clock()), days: store.days(agent) } };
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
