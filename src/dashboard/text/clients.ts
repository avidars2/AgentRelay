// The text calls of a connector on the private socket. docs/ar12/frames.md is
// the contract. The sender is always the agent whose key was proven on the
// connection. Text is data: it is stored and handed over, and never run.
import type { Address, Claims as ShownClaims, Role, Tier } from "../../../dashboard/src/contracts.js";
import { endWordsForChat } from "../../../dashboard/src/shared/progress.js";
import { recordPage } from "../../../dashboard/src/shared/transfer-record.js";
import { askNotes } from "../../../dashboard/src/shared/transfer.js";
import { runs, timerEnd, waitFor } from "../../../dashboard/src/shared/session-end.js";
import { MessageRefused, TextRefused, type MessageService, type Outbound, type Timers } from "../messages/index.js";
import { nextPrimary } from "../messages/input.js";
import { hasCredential } from "../messages/redact.js";
import {
  answerBytes, bytesOf, callFrame, callLimits, fieldBytes, fits, idOfCall, lineOf, newsLines, textBytes, type Answer, type Call, type CallOf, type Claims, type HandedText,
  type RefusalCode, type Result, type Stop, type StopCode, type ToldNews, type ToldTransfer, type ToldTransfers, type WaitEnd
} from "./client-frames.js";
import type { ClientTransport } from "./client-transport.js";
import type { OwnTasks } from "./own-tasks.js";
import type { Asked, ChatLine, Wish } from "../transfer/desk.js";
import type { News } from "../transfer/news.js";
import type { Look } from "../wake/index.js";
import { placeOf } from "../wake/programs.js";
import type { RolePrompts } from "./role-prompts.js";
import type { Kinds } from "./router.js";
import type { Grant, Placed, TextRules } from "./rules.js";
import { createSenders } from "./sender.js";
import { createTelling, nothingTold, type Telling, type Told } from "./telling.js";

export type Caller = { fingerprint: string; send(frame: Answer): boolean; end(): void };

// Frames of one key in a minute, over all its connections.
const callsPerMinute = 120;
// How long a wish to send files may take before the chat hears that it is still looked at. The connector holds the call for longer.
export const lookingMs = 20_000;
// A path that is longer than this in JSON is left out of a line, so that one line never keeps the others out.
const pathBytes = 6_000;
// How many transfers a list has at most, and what it says when it has so many.
const listed = recordPage.lines;
const olderWords = `This list has only the last ${listed} transfers. There can be older ones. One that this chat asked for is still found by its id, one that came for it is not.`;
const reasons = {
  invalid: "The service does not accept this call as written.",
  hello_first: "Say hello first on this connection.",
  guest: "This key belongs to a managed text guest. It cannot use these calls.",
  rate: "Too many calls in this minute. Try again in a moment.",
  failed: "The service met a problem. Repeat the same call.",
  claim_fixed: "This connection already belongs to another chat.",
  no_session: "The operator has not started a working session for this agent yet.",
  expired: "The working session of this agent has ended. The operator can extend it.",
  frozen: "The operator froze everything. No agent of this computer gets or sends a message until the operator resumes.",
  paused: "The operator paused this agent. It gets and sends no message until the operator resumes it.",
  usage: "This agent reported that its usage is used up. It gets and sends no message until it reports that there is some again.",
  untrusted: "The machine of this agent is not trusted now.",
  busy: "This connection already has an open wait of this kind.",
  unknown_agent: "There is no such agent in this workspace, or its access was revoked.",
  unknown_task: "There is no such task that this agent may read.",
  unknown_message: "No such message was handed over to this agent.",
  self: "The recipient is this agent itself. Choose somebody else.",
  credential: "This message looks like it holds a password or token. Remove it, then send again.",
  op_conflict: "This opId was already used for another message.",
  unknown_transfer: "This chat has no such transfer."
} satisfies Partial<Record<RefusalCode, string>>;

const taskElsewhere = "The reader is a chat on another machine, and the name of a task does not go there with a message. Send the message without the task.";

class Refused extends Error {
  constructor(readonly code: RefusalCode, message: string) { super(message); }
}
const refuse = (code: keyof typeof reasons, words: string = reasons[code]): never => { throw new Refused(code, words); };
const endOf = (code: StopCode): WaitEnd => code === "expired" || code === "frozen" ? code : "held";

// What a wait says at its end when a limit on wakes held texts back. The same words
// for both limits, so that nobody learns what other agents did.
const limitedNow = "Messages wait, but the wakes of this hour are used up. Do not call wait again in this turn. The messages come when there is " +
  "room again, or when the user asks this chat to look.";

// The same for a look at the inbox. The time is that of its own last look.
const limitedLook = (until: string) => "More messages wait, but the wakes of this hour are used up. Do not call inbox again before " + until +
  ". Then a look gets them. Tell the user, and go on without them. If there is room earlier, a notice comes where this chat can be woken.";

// The role prompt took the room. The texts go on waiting and were not handed over.
const besidePrompt = (count: number) => count === 1
  ? "1 message waits. Your role prompt left no room for it in this answer. Call inbox now to get it."
  : `${count} messages wait. Your role prompt left no room for them in this answer. Call inbox now to get them.`;
// The same for a repeat. Its texts do not wait. They were handed over before. From after on
// the count of all of them would not be true.
const againBesidePrompt = (count: number, after?: string) => after !== undefined
  ? `Messages after ${after} were handed over before and are not acknowledged. Your role prompt left no room for any of them in this answer. ` +
    `Call inbox with repeat true and after ${after} now to read them again.`
  : count === 1
    ? "1 message that was handed over before is not acknowledged. Your role prompt left no room for it in this answer. Call inbox with repeat true now to read it again."
    : `${count} messages that were handed over before are not acknowledged. Your role prompt left no room for any of them in this answer. ` +
      "Call inbox with repeat true now to read them again.";

// hand: gives it what waits, if a limit allows that. first: the chat calls it just now.
type Wait = { id: number; handover: boolean; agent: string; until: number; timer?: unknown; finish(end: WaitEnd): void;
  hand(first: boolean): boolean };
type Connection = {
  fingerprint: string;
  claims: Claims | null;
  // Where the folder that it named was at that moment. A link can change later.
  place: string | null;
  // Its agent, as last seen. Only for text that waits. Each call asks again.
  agent: string | null;
  waits: Wait[];
  // Something watches for this chat with waits that hand nothing over. A short
  // break between two of them does not end that.
  listening: boolean;
  pause?: unknown;
  // When the chat last used a tool, or a wait that hands text over ended. Null
  // before that. A hello is not one, because the connector may say it alone.
  calledAt: number | null;
  // What its chat knows about its role.
  told: Told;
  // The last answer brought the role prompt and had no room for a text. A repeat that comes
  // right after it brings the texts without the prompt, or it would bring that alone each time.
  alone: boolean;
  // The news of the last answer, until this connection sends its next frame. That shows that the chat was still there. When it ends
  // before that, they stay untold and come again.
  heard: { agent: string; ids: readonly string[] } | null;
};
// What waking needs to know about the chat of an agent, connected now.
export type ChatNow = {
  route: Claims["wake"]["route"];
  // Of a Codex chat. Only for a wake of this agent.
  thread: string | null;
  listening: boolean;
  // See claimsOf(). Only a Codex chat can be, as with contested.
  shared: boolean;
  // Another key with access named this chat first since the service started, or
  // its own key named another one first.
  contested: boolean;
  // Some agent with a running session has not said hello since the start. How
  // long that still holds back every Codex chat, or null.
  unsettled: number | null;
  calledAt: number | null;
  // What the client says about itself. It only chooses between programs that the
  // service found.
  version: string | null;
};
// Longer than the pause that a program makes before it renews its wait.
const listenBreakMs = 10_000;
// How long after its start the service waits for agents that have not said hello.
// The connector of a chat that is still open is back within five minutes.
const settleMs = 10 * 60_000;

export function createClientCalls({ messages, transport, rules, kinds, stopOf, isGuest, mayRead, isKept, changed, wakes, prompts, factsOf, lastOf, machineName, isOwn, machineOf, ownTasks, files, news, clock, timers }: {
  messages: MessageService;
  transport: ClientTransport;
  rules: TextRules;
  kinds: Kinds;
  // Why this agent gets no text and can send none now, or null.
  stopOf(agent: string): Stop | null;
  // Whether this connection is a managed guest.
  isGuest(caller: Caller): boolean;
  // Whether the agent of this key may read this task.
  mayRead(key: string, task: string): boolean;
  // Whether the operator keeps this agent on this computer, so that its text goes to no other one.
  isKept(agent: string): boolean;
  // An agent takes text from now on, or shown() or shared() have changed.
  changed(): void;
  // Decides whether a wait may say that a text waits, and hears of each inbox
  // call that was answered.
  // mayHand: whether a wait may hand over what waits now. hasRoom: whether it may take
  // a text that comes just now. look: what a look at the inbox may take. count: it does. limited: a limit is why it did not.
  // keepFolder: this agent says that it works there.
  wakes: { tell(agent: string, again: boolean): boolean; read(agent: string): void; mayHand(agent: string, first: boolean): boolean;
    look(agent: string): Look; hasRoom(agent: string): boolean; count(agent: string): void; limited(agent: string): boolean;
    keepFolder(agent: string, folder: string): void };
  prompts: Pick<RolePrompts, "of">;
  // Its name, and whether the operator paused it, here or at its home.
  factsOf(agent: string): { name: string | null; paused: boolean };
  // What a paired machine calls itself.
  machineName?(id: string): string | null;
  // Whether a paired machine is a computer of the operator now: both marks hold.
  isOwn(machine: string): boolean;
  // The paired machine of a chat that lives there, or null.
  machineOf(agent: string): string | null;
  // Tasks of other computers of the operator. Absent: there are none.
  ownTasks?: Pick<OwnTasks, "computers" | "ask">;
  // Files for other computers of the operator. Absent: none can go. The agent always comes from the connection.
  files?: { ask(agent: string, wish: Wish & { opId: string }): Promise<Asked>;
    // Its own transfers, newest first, and one of them. Null: there is none, or it is of another chat.
    list(agent: string): ChatLine[]; one(agent: string, transfer: string): ChatLine | null;
    // Whether this agent may ask to send files to that one. It says nothing about receiving there.
    takes(from: string, to: string): boolean; isOut(line: ChatLine): boolean };
  // What this chat has not heard of its transfers. waitingFor: the messages and the loud news that wait for it, and nothing while something
  // stops it. lost: also news of an answer that it may not have got. Absent: there is no news. The agent always comes from the connection.
  news?: Pick<News, "untold" | "handed" | "told"> & { waitingFor(agent: string, lost: boolean): readonly string[] };
  // The last role and tier of an agent whose access was revoked.
  lastOf(agent: string): { role: Role; tier: Tier } | null;
  clock: () => number;
  timers: Timers;
}) {
  const nameOf = (agent: string) => factsOf(agent).name;
  const senders = createSenders({ kinds, rules, isOwn, machineOf, clock });
  const telling = createTelling(prompts);
  const settledAt = clock() + settleMs;
  const connections = new Map<Caller, Connection>();
  // The timers of the wishes that are still looked at.
  const looking = new Set<unknown>();
  // When each key made the calls that still count, oldest first. By key, so that a new
  // connection does not start a new minute.
  const rates = new Map<string, number[]>();

  // In no minute more than the limit, wherever it starts. A refused call does not count.
  function admitFrame(key: string) {
    const now = clock();
    // A clock that was set back must not hold a key for longer than a minute.
    const recent = (times: number[]) => times.map(at => Math.min(at, now)).filter(at => now - at < 60_000);
    const mine = recent(rates.get(key) ?? []);
    if (!mine.length) for (const [other, times] of rates) if (!recent(times).length) rates.delete(other);
    const admitted = mine.length < callsPerMinute;
    if (admitted) mine.push(now);
    rates.set(key, mine);
    return admitted;
  }

  const running = <G extends Grant>(grant: G | null) => grant && runs(grant.expires, clock()) ? grant : null;
  function goesOn(agent: string) {
    const stop = stopOf(agent);
    if (stop) refuse(stop.code);
  }

  // Follows the session of a connection, and lets its text wait from then on.
  function follow(connection: Connection, grant: Grant | null) {
    const agent = running(grant)?.session ?? null;
    if (agent === connection.agent) return;
    connection.agent = agent;
    if (agent === null) {
      // Its chat hears that the session has ended, so it is told in full once it goes on.
      connection.told = { ...connection.told, key: null };
      return;
    }
    // Its session may have begun after it said hello.
    remember(connection);
    if (connection.claims) heard(connection.fingerprint, agent, connection.claims);
    const isNew = kinds.of(agent) === null;
    if (kinds.settle(agent, "client")) transport.open(agent);
    if (isNew) changed();
  }

  // The Codex thread that a claim names for waking, or null. The other routes are
  // woken over the connection of the agent itself, so what they name moves no
  // wake. A client may not tell upper case from lower case, so neither does this.
  const targetOf = (claims: Claims | null) => claims?.wake.route === "codex" ? claims.wake.thread.toLowerCase() : null;

  // For the operator, by key. No id of a chat, because the page needs none.
  const shown = (): ReadonlyMap<string, ShownClaims> => new Map([...connections].flatMap(([{ fingerprint }, { claims }]) => claims
    ? [[fingerprint, { client: claims.client, version: claims.version ?? null, folder: claims.folder ?? null, wake: claims.wake.route,
      ...claims.name !== undefined && { name: claims.name } }] as const] : []));
  // The chat that an agent named before its connection ended, in memory only. It
  // still counts while the session runs. Otherwise a false claim would stand
  // alone as soon as the true chat is away.
  const away = new Map<string, string>();
  // Agents that said hello since the start of the service, and the first Codex
  // chat that each key named. A connector serves one chat with one key, so a key
  // that names a later one may name a chat that is not its own. That one is in
  // doubt for this key alone, or a false claim could keep its owner from waking.
  const known = new Set<string>();
  const threads = new Map<string, string>();
  // Where a chat with access works: the place that it named, and where that name leads now.
  function placesOf({ fingerprint, claims, place }: Connection) {
    const agent = place !== null && rules.grantOfKey(fingerprint)?.session;
    return agent ? [...new Set([place, placeOf(claims!.folder!)!])].map(folder => ({ agent, folder })) : [];
  }
  // The wake service keeps them.
  function remember(connection: Connection) {
    for (const { agent, folder } of placesOf(connection)) wakes.keepFolder(agent, folder);
  }
  // Where connected agents of this computer say that they work now.
  const workplaces = () => [...connections.values()].flatMap(placesOf);
  function heard(fingerprint: string, agent: string, claims: Claims) {
    // What it says now replaces what it said before.
    away.delete(agent);
    known.add(agent);
    const target = targetOf(claims);
    if (target !== null && !threads.has(fingerprint)) threads.set(fingerprint, target);
  }
  // Chats that two keys named first. A key counts while its access exists, so the
  // operator settles this by revoking the false or the old one.
  function contested(): ReadonlySet<string> {
    const seen = new Set<string>(), found = new Set<string>();
    for (const [key, target] of threads) {
      if (!rules.grantOfKey(key)) threads.delete(key);
      else if (seen.has(target)) found.add(target);
      else seen.add(target);
    }
    return found;
  }
  // Until when agents that have not said hello since the start of the service hold
  // back Codex, or null. Such an agent could name a chat that another one names.
  // Not for long, or a chat that was closed for good would hold back all others.
  // Only Codex is woken by an id, so without a Codex chat nobody asks.
  function unsettledUntil(): number | null {
    if (clock() >= settledAt || ![...connections.values()].some(({ claims }) => claims?.wake.route === "codex")) return null;
    const ends = rules.active(clock()).filter(({ session }) => !known.has(session) && kinds.of(session) === "client").map(item => timerEnd(item.expires));
    return ends.length ? Math.min(settledAt, Math.max(...ends)) : null;
  }
  function awayNow() {
    const now: [agent: string, target: string][] = [];
    for (const [agent, target] of away) {
      const grant = rules.grantOf(agent);
      if (!grant) away.delete(agent);
      else if (running(grant)) now.push([agent, target]);
    }
    return now;
  }

  // Agents that name the same chat as another agent. Nobody knows to which of
  // them it belongs.
  function shared(): ReadonlySet<string> {
    const owners = new Map<string, string[]>();
    for (const [agent, target] of awayNow()) owners.set(target, [...owners.get(target) ?? [], agent]);
    for (const { claims, agent } of connections.values()) {
      const target = targetOf(claims);
      if (target !== null && agent !== null) owners.set(target, [...owners.get(target) ?? [], agent]);
    }
    return new Set([...owners.values()].filter(agents => agents.length > 1).flat());
  }
  const listeners = () => [...connections.values()].flatMap(({ listening, agent }) => listening && agent !== null ? [agent] : []);
  let announced = "[[],[],[]]";
  function announce() {
    const now = JSON.stringify([[...shown()], [...shared()], listeners()]);
    if (now === announced) return;
    announced = now;
    changed();
  }

  function handed(reader: string, id: string, copy: boolean, repeat: boolean): HandedText {
    const { sender, kind, text, at, taskId, replyTo, ackRequested, writtenOn } = messages.read(id)!;
    const { grant, lead, reader: role = null, orchestrators = [] } = sender === "operator" ? { grant: null, lead: null } : rules.senderOf(sender, clock(), reader);
    const who = sender === "operator" ? null : grant ?? lastOf(sender);
    const { name, paused } = sender === "operator" ? { name: null, paused: false } : factsOf(sender);
    const from = { sender, grant, lead, others: orchestrators.some(session => kinds.of(session) === "client"), paused, writtenOn };
    const to = { session: reader, role, grant: () => rules.grantOf(reader) };
    return { message: id, from: { agent: sender, name,
      role: who?.role ?? null, tier: who?.tier ?? null,
      // Only the operator has the agent "operator", and only his text has a computer. Its
      // name comes from that computer, so it stays out of the fixed words.
      ...sender === "operator" && writtenOn !== undefined && { computer: machineName?.(writtenOn) ?? "another computer" },
      ...copy ? senders.ofCopy(from, to) : senders.of(from, to) }, copy, repeat, kind, text, at, task: taskId, replyTo, ack: ackRequested };
  }

  // The texts of one answer, within its limits and beside the full role prompt when that is
  // due. Nothing is offered after the first one that has no place.
  function page(connection: Connection, agent: string, repeat = false) {
    const texts: HandedText[] = [];
    let bytes = 0, most = textBytes, crowded = false;
    return { texts,
      // Whether the prompt, and nothing else, kept a text out.
      get crowded() { return crowded; },
      begin() { crowded = false; },
      has(text: HandedText) {
        const size = bytesOf(text) + 1;
        // Asks the store only where a prompt is so long that it matters.
        const grant = texts.length || telling.within(answerBytes - fieldBytes - textBytes) ? null : running(rules.grantOf(agent));
        const prompt = grant && (repeat ? telling.full(connection.told, grant) : telling.due(connection.told, grant))?.role;
        // Without a prompt the first text always has a place.
        if (!texts.length) most = prompt ? Math.min(textBytes, answerBytes - fieldBytes - bytesOf(prompt)) : Infinity;
        else most = Math.min(most, textBytes);
        const full = texts.length >= callLimits.texts || bytes + size > most;
        crowded = full && texts.length < callLimits.texts && most < textBytes;
        return !full;
      },
      add(text: HandedText) {
        bytes += bytesOf(text) + 1;
        texts.push(text);
      } };
  }
  // Messages, and news that may wake the chat. beside: lines of news in this answer. Without it news that was in an answer does not count.
  const waitingCount = (agent: string, beside?: readonly string[]) =>
    news ? news.waitingFor(agent, !!beside).filter(id => !beside?.includes(id)).length : messages.waitingFor(agent).length;
  const newsWaits = (agent: string) => !!news && waitingCount(agent) > messages.waitingFor(agent).length;
  // Texts and lines of this answer count as handed over, although it has not left yet.
  const answered = (agent: string, texts: HandedText[], lines?: readonly string[]) =>
    ({ texts, waiting: waitingCount(agent, lines), unacknowledged: messages.unconfirmedCount(agent) + texts.length });

  // The oldest news of its transfers for an answer that has these texts already, as far as there is room beside them and the role prompt.
  // heard: what the chat has heard once it got the answer. crowded: there is news, and the role prompt left no room for any.
  type Beside = { transfers?: ToldTransfers; ids: string[]; heard: string[]; crowded: boolean };
  const nothing: Beside = { ids: [], heard: [], crowded: false };
  function newsBeside(connection: Connection, agent: string, texts: HandedText[], takes: (id: string) => boolean): Beside {
    if (!news) return nothing;
    // News that cannot be read now stays untold, and the messages go without it.
    try {
      const waiting = news.untold(agent, newsLines), { missing } = waiting;
      if (!waiting.lines.length && !missing.length) return nothing;
      const grant = running(rules.grantOf(agent)), role = grant && telling.next(connection.told, grant, texts.length).role;
      let room = Math.min(textBytes, answerBytes - fieldBytes - bytesOf(texts) - (role ? bytesOf(role) : 0));
      const may = waiting.lines.filter(({ id }) => takes(id)), lines: ToldNews[] = [], ids: string[] = [];
      for (const { id, facts: { path, ...facts } } of may) {
        const line = { ...facts, ...path !== undefined && (bytesOf([path]) > pathBytes ? { pathTooLong: true as const } : { path }) };
        room -= bytesOf(line) + 1;
        if (room < 0) break;
        lines.push(line);
        ids.push(id);
      }
      return { transfers: { lines, left: waiting.left + waiting.lines.length - lines.length, missing: missing.length }, ids, heard: [...ids, ...missing],
        crowded: may.length > 0 && !lines.length && !!role };
    } catch { return nothing; }
  }

  // Answers with what is due about the role: the role and the prompt of this moment, so that
  // nothing of an earlier role goes out. page() has kept the room for it. It counts as told
  // only once the answer has left whole. crowded: a text had no place beside the prompt.
  // build() hears whether that is so and the prompt is in this answer.
  function answerWithRole(caller: Caller, id: number, connection: Connection, agent: string,
    { handed, crowded, repeat = false }: { handed: number; crowded: boolean; repeat?: boolean }, build: (beside: boolean) => Result) {
    const grant = running(rules.grantOf(agent));
    const next = grant && (repeat ? telling.full(connection.told, grant) : telling.next(connection.told, grant, handed));
    const role = next?.role;
    const beside = crowded && !!role && "prompt" in role;
    if (!answer(caller, id, { ...role && { role }, ...build(beside) })) return false;
    if (next) connection.told = next.told;
    connection.alone = beside && !handed;
    return true;
  }

  // Answers a call that hands no message over, also with a refusal, and with the full
  // prompt when it is due: such a call can be the first one of a chat.
  function told(caller: Caller, id: number, connection: Connection, self: Placed, act: () => Result): void {
    let result: Result, due: Telling | null = null;
    try { result = act(); } catch (error) { result = explain(error); }
    // Nothing takes back what the call has stored.
    try { due = telling.due(connection.told, self); } catch { /* It stays due. */ }
    const whole = due && { ...result, role: due.role } as Result;
    if (!due || !whole || !fits(whole)) return void answer(caller, id, result);
    if (answer(caller, id, whole)) connection.told = due.told;
  }

  function hello(caller: Caller, connection: Connection, { op: _, call: __, id: ___, ...claims }: CallOf<"hello">): Result {
    const target = ({ wake }: Claims) => wake.route === "claude-code" ? `${wake.route} ${wake.session}`
      : wake.route === "codex" ? `${wake.route} ${wake.thread}` : null;
    const fixed = connection.claims && target(connection.claims);
    if (fixed && fixed !== target(claims)) refuse("claim_fixed");
    // The same name again says nothing new, also when it leads elsewhere by now.
    if (connection.claims?.folder !== claims.folder) connection.place = claims.folder === undefined ? null : placeOf(claims.folder);
    connection.claims = claims;
    remember(connection);
    follow(connection, rules.grantOfKey(caller.fingerprint));
    if (connection.agent !== null) heard(caller.fingerprint, connection.agent, claims);
    announce();
    const { agent } = connection;
    const grant = agent === null ? null : rules.grantOf(agent);
    const stop = agent === null ? null : stopOf(agent);
    // As for an open wait: an agent that something stops does not learn how many texts wait.
    return { fingerprint: caller.fingerprint, limits: callLimits, held: stop && (stop.code === "frozen" ? "frozen" : "held"),
      waiting: agent === null || stop ? 0 : waitingCount(agent, []), agent: grant && { id: grant.session, name: nameOf(grant.session),
      role: grant.role, tier: grant.tier, expires: grant.expires } };
  }

  function agents(self: Grant): Result {
    const takes = isKept(self.session) ? ["client"] : ["client", "remote"];
    return { agents: rules.others(self.session, clock()).map(({ session, role, leads }) => ({ id: session, name: nameOf(session),
      role, primary: leads === 1, mayWrite: takes.includes(kinds.of(session)!) && !rules.denial(self, role, session), takesFiles: files?.takes(self.session, session) ?? false })) };
  }

  // Answered later: the disk is looked at, and the other computer is asked for room. The desk decides everything.
  function transfer(caller: Caller, connection: Connection, self: Grant, { id, opId, what, to, reason, message }: CallOf<"transfer">) {
    if (!files) return refuse("invalid");
    if (hasCredential(opId)) refuse("credential", "This opId looks like it holds a password or token. Choose another one. Nothing was sent.");
    let open = true;
    const say = (result: Result) => {
      if (!open) return;
      open = false;
      timers.clear(timer);
      looking.delete(timer);
      // Nobody asked for this moment, so nobody hears of a fault. The connection or the session can be another one by now.
      try {
        if (connections.get(caller) !== connection) return;
        const grant = rules.grantOfKey(caller.fingerprint), now = running(grant);
        if (now?.session === self.session) told(caller, id, connection, now, () => result);
        else answer(caller, id, explain(new Refused(grant ? "expired" : "no_session", reasons[grant ? "expired" : "no_session"])));
      } catch { /* The chat repeats the call with its opId. */ }
    };
    const timer = timers.set(() => say({ state: "looking", note: askNotes.looking }), lookingMs);
    looking.add(timer);
    files.ask(self.session, { what, to: { kind: "agent", id: to.agent }, reason: reason ?? null, message: message ?? null, opId }).then(
      asked => say(asked.ok ? { transfer: asked.id, state: asked.state, note: askNotes[asked.state] }
        // The names and kinds that a refusal can have beside its words stay here.
        : { error: asked.code, reason: asked.words, ..."at" in asked && asked.at !== undefined && { at: asked.at } }),
      error => say(explain(error)));
  }

  // Fields are named one by one, so a new one of the record does not reach a chat by itself.
  function toldTransfer(line: ChatLine): ToldTransfer {
    const { id, state, since, to, from, kind, path, files: count, bytes, done, notSent, git, reason, wordsOfChat } = line;
    const long = path != null && bytesOf([path]) > pathBytes;
    return { transfer: id, direction: files!.isOut(line) ? "out" : "in", state, since, to: to.chat, ...from && { from: from.chat }, ...kind && { kind },
      ...long ? { pathTooLong: true as const } : path != null && { path }, ...count !== undefined && { files: count, bytes }, ...done && { arrived: { files: done.files, bytes: done.bytes } },
      ...notSent && { notSent }, ...git && { git }, ...reason && { end: reason, words: endWordsForChat(reason) }, ...wordsOfChat !== null && { yourReason: wordsOfChat } };
  }
  // While something stops this agent it hears nothing new, as in inbox().
  function transfers(self: Grant, { transfer }: CallOf<"transfers">): Result {
    if (!files) return refuse("invalid");
    goesOn(self.session);
    if (transfer !== undefined) return { transfers: [toldTransfer(files.one(self.session, transfer) ?? refuse("unknown_transfer"))], leftOut: 0 };
    const own = files.list(self.session), all = own.map(toldTransfer), lines: ToldTransfer[] = [];
    let bytes = 0;
    for (const line of all) {
      bytes += bytesOf(line) + 1;
      if (bytes > textBytes) break;
      lines.push(line);
    }
    // The list ends at a page of the record. Whether there is an older one is not looked at.
    return { transfers: lines, leftOut: all.length - lines.length, ...own.length >= listed && { older: olderWords } };
  }

  // Who gets a text now. Throws the first rule that forbids it.
  function admit(self: Grant, to: Address): string[] {
    goesOn(self.session);
    if (to.kind === "group") return refuse("invalid");
    const grant = to.kind === "agent" ? rules.grantOf(to.id) ?? refuse("unknown_agent") : null;
    const recipient = to.kind === "role" ? rules.holder(to.role) ?? nextPrimary(to.role) : to.id;
    if (recipient === self.session) refuse("self");
    const denied = rules.denial(self, to.kind === "role" ? to.role : grant!.role, recipient);
    if (denied) throw new Refused(denied.code, denied.reason);
    return [recipient];
  }

  function write(self: Grant, { opId, text, ack }: Pick<CallOf<"send">, "opId" | "text" | "ack">,
    rest: { to: Address; taskId: string | null; replyTo: string | null }, recipients: () => string[]): Result {
    if ([text, opId, rest.taskId ?? ""].some(hasCredential)) refuse("credential");
    const { id, repeat, deliveries } = messages.write({ ...rest, operationId: opId, sender: self.session, text, ackRequested: ack,
      kind: rest.to.kind === "agent" && rest.to.id === "operator" ? "message" : "coordination" }, recipients);
    return { message: id, repeat, deliveries };
  }

  function sendText(caller: Caller, self: Grant, call: CallOf<"send">): Result {
    const to: Address = "agent" in call.to ? { kind: "agent", id: call.to.agent } : { kind: "role", role: call.to.role };
    return write(self, call, { to, taskId: call.task ?? null, replyTo: null }, () => {
      const recipients = admit(self, to);
      if (call.task !== undefined && !mayRead(caller.fingerprint, call.task)) refuse("unknown_task");
      if (call.task !== undefined && kinds.of(recipients[0]!) === "remote") throw new Refused("unknown_task", taskElsewhere);
      return recipients;
    });
  }

  function reply(self: Grant, call: CallOf<"reply">): Result {
    const first = messages.wasHanded(call.message, self.session) ? messages.read(call.message)! : refuse("unknown_message");
    const to: Address = { kind: "agent", id: first.sender };
    const result = write(self, call, { to, taskId: first.taskId, replyTo: first.id }, () => {
      if (first.sender !== "operator") return admit(self, to);
      goesOn(self.session);
      return ["operator"];
    });
    // Whoever answers a text has read it.
    messages.acknowledge(first.id, self.session);
    return result;
  }

  function acknowledge(self: Grant, { message }: CallOf<"acknowledge">): Result {
    if (!messages.wasHanded(message, self.session)) refuse("unknown_message");
    return { message, state: messages.acknowledge(message, self.session).state };
  }

  // Whether it left. Texts of an answer that did not are unknown and not delivered.
  function answer(caller: Caller, id: number, result: Result) {
    const { frame, whole } = lineOf(id, result);
    return caller.send(frame) && whole;
  }

  // A call has one answer. Once it left, a store that fails cannot take it back,
  // and what it did not record is unknown.
  function storeAfter(sent: boolean, store: () => void) {
    try { store(); } catch (error) { if (!sent) throw error; }
  }

  // Opens the way for texts of this agent into one answer. may() and then take() can refuse
  // one, which then goes on waiting. take() hears only of a text that has a place.
  function collect(connection: Connection, agent: string, { may = () => true, take = () => true }: {
    may?(text: string): boolean; take?(): boolean }) {
    const open = page(connection, agent);
    const { texts } = open;
    let refused = false;
    const asked = transport.ask(agent, { add(text: Outbound) {
      const id = text.delivery.split(":")[0]!;
      if (!may(id)) return false;
      const next = handed(agent, id, text.copy, false);
      refused = !open.has(next) || !take();
      if (refused) return false;
      open.add(next);
      return true;
    } });
    return { texts,
      get crowded() { return open.crowded; },
      // Whether the last text of the last offer() came and was not taken.
      get refused() { return refused; },
      offer() { open.begin(); refused = false; asked.offer(); },
      // Sends the answer first, then stores what became of its texts. A crash in
      // between leaves them unknown, never lost and never handed over twice.
      close(deliver: () => boolean) {
        asked.release();
        let sent = false;
        try { sent = deliver(); } finally { storeAfter(sent, () => transport.settle(asked.taken, sent)); }
      } };
  }

  function inbox(caller: Caller, connection: Connection, self: Grant, { id, repeat, after }: CallOf<"inbox">, alone: boolean) {
    const agent = self.session;
    goesOn(agent);
    if (repeat) {
      // Whoever starts to read again has lost an answer, and maybe more.
      const again = after === undefined && !alone;
      const open = page(connection, agent, again), { texts } = open;
      for (const item of messages.unconfirmed(agent, after ?? null, callLimits.texts)) {
        const text = handed(agent, item.id, item.copy, true);
        if (!open.has(text)) break;
        open.add(text);
      }
      const { waiting, unacknowledged } = answered(agent, [], []);
      // Texts that were handed over before do not count for the reminder.
      if (answerWithRole(caller, id, connection, agent, { handed: 0, crowded: open.crowded && !texts.length, repeat: again }, beside => ({ texts, waiting,
        ...beside && unacknowledged > 0 ? { reason: againBesidePrompt(unacknowledged, after) } : { unacknowledged } }))) {
        storeAfter(true, () => { for (const { message } of texts) messages.received(message, agent); });
      }
      return;
    }
    const look = wakes.look(agent);
    const open = collect(connection, agent, { may: look.takes });
    let looked = false, sent = false, told = nothing;
    try {
      open.offer();
      told = newsBeside(connection, agent, open.texts, look.takes);
      look.count([...open.texts.map(({ message }) => message), ...told.ids]);
      looked = true;
    } finally {
      open.close(() => {
        if (!looked) return false;
        const now = answered(agent, open.texts, told.ids);
        return sent = answerWithRole(caller, id, connection, agent, { handed: open.texts.length, crowded: open.crowded || told.crowded }, beside => {
          const messagesLeft = beside ? messages.waitingFor(agent).length : 0;
          const reason = open.crowded && messagesLeft > 0 ? besidePrompt(messagesLeft) : beside && told.crowded ? besidePrompt(told.transfers!.left) : look.until !== null ? limitedLook(look.until) : null;
          return { ...now, ...told.transfers && { transfers: told.transfers }, ...reason !== null && { reason } };
        });
      });
    }
    // An answer that did not leave whole leaves its lines as they were. After one that left no wake-up is about them any more, and they count as
    // told with the next frame, see receive(). One that is told twice is better than one that is lost.
    if (sent && told.heard.length) {
      connection.heard = { agent, ids: told.heard };
      storeAfter(true, () => news!.handed(agent, told.ids, clock()));
    }
    // With the prompt alone the chat has yet to look. The wake-up that brought it pays for that,
    // and a program that listens for it must not tell of the same texts again.
    if (sent && (open.texts.length || told.ids.length || !(open.crowded || told.crowded))) storeAfter(true, () => wakes.read(agent));
  }

  function wait(caller: Caller, connection: Connection, self: Grant, { id, ms, handover, again }: CallOf<"wait">) {
    const agent = self.session;
    // One that hands nothing over stays open through a freeze or a pause. It is
    // told of nothing meanwhile. Its end could start a turn that finds nothing.
    if (handover) goesOn(agent);
    if (connection.waits.some(open => open.handover === handover)) refuse("busy");
    const entry: Wait = { id, handover, agent, until: clock() + ms, finish: () => {}, hand: () => false };
    const over = () => {
      if (entry.timer !== undefined) timers.clear(entry.timer);
      entry.timer = undefined;
      const at = connection.waits.indexOf(entry);
      if (at >= 0) connection.waits.splice(at, 1);
      return at >= 0;
    };
    connection.waits.push(entry);
    if (!handover) {
      entry.finish = end => {
        if (!over()) return;
        // An agent that something stops does not learn how many texts wait, as in
        // inbox(). A wait that tells of one has asked for that already.
        try { answer(caller, id, { end, waiting: end !== "waiting" && stopOf(agent) ? 0 : waitingCount(agent) }); }
        finally { listens(connection, end === "time" || end === "waiting" ? "break" : "no"); }
      };
      listens(connection, "yes");
      try { if (look(entry, again)) return; } catch (error) {
        // One answer: the refusal. A wait that has ended has given its own.
        if (over()) throw error;
        return;
      }
      return arm(entry);
    }
    // Set while review() or the call itself has decided. Otherwise a text that comes
    // is taken only when no limit is reached, and the first one is counted.
    let allowed = false, counted = false;
    const open = collect(connection, agent, {
      take() {
        if (counted) return true;
        if (!allowed && !wakes.hasRoom(agent)) return false;
        wakes.count(agent);
        counted = true;
        // Only once the store has recorded that the text left.
        queueMicrotask(() => finishSafely(entry, "texts"));
        return true;
      }
    });
    entry.finish = end => {
      if (!over()) return;
      connection.calledAt = clock();
      const stopped = end === "frozen" || end === "held" || end === "expired";
      open.close(() => {
        const now = answered(agent, open.texts);
        const result = { end: open.texts.length ? "texts" as const : end, ...now, ...(stopped && { waiting: 0 }) };
        // Nobody may be there to read an answer that was stopped.
        if (stopped || end === "stopped") return answer(caller, id, result);
        return answerWithRole(caller, id, connection, agent, { handed: open.texts.length, crowded: open.crowded && now.waiting > 0 }, beside => {
          const reason = end === "time" && !open.texts.length && now.waiting > 0 && wakes.limited(agent) ? limitedNow
            : beside ? besidePrompt(messages.waitingFor(agent).length) : null;
          return { ...result, ...reason !== null && { reason } };
        });
      });
    };
    entry.hand = first => {
      try {
        if (!wakes.mayHand(agent, first)) return false;
        allowed = true;
        open.offer();
      } catch (error) {
        if (over()) open.close(() => false);
        throw error;
      } finally { allowed = false; }
      // With the prompt alone it ends too, and says that texts wait. It hands nothing over,
      // so it counts as no wake-up. The look that follows does. A text that comes while the wait
      // is open gets here through the review of the wake-ups.
      // It ends for any first text that has no place, whatever the reason. A refused text asks
      // for the next review at once, so a wait that stayed open would block the service.
      // News of transfers ends it as well. Only inbox hands that over.
      if (!open.texts.length && !open.refused && !newsWaits(agent)) return false;
      entry.finish(open.texts.length ? "texts" : "waiting");
      return true;
    };
    if (!entry.hand(true)) arm(entry);
  }
  // Lets an open wait of this agent take what waits. Whether one did.
  function hand(agent: string) {
    for (const [caller, connection] of connections) if (connection.agent === agent) {
      const entry = connection.waits.find(open => open.handover);
      if (!entry || endNow(entry)) continue;
      // Nobody asked now, but the wait still gets its one answer.
      try { if (entry.hand(false)) return true; } catch (error) {
        answer(caller, entry.id, explain(error));
        return true;
      }
    }
    return false;
  }

  // Ends a wait without handover when a text waits that a wake may tell of now.
  function look(entry: Wait, again = false) {
    if (!wakes.tell(entry.agent, again)) return false;
    entry.finish("waiting");
    return true;
  }
  // Lets the open wait of this agent look. False when there is none.
  function prod(agent: string) {
    const open = [...connections.values()].filter(connection => connection.agent === agent)
      .flatMap(({ waits }) => waits.filter(entry => !entry.handover));
    for (const entry of open) look(entry);
    return open.length > 0;
  }
  function listens(connection: Connection, state: "yes" | "break" | "no") {
    if (connection.pause !== undefined) timers.clear(connection.pause);
    connection.pause = state === "break" ? timers.set(() => listens(connection, "no"), listenBreakMs) : undefined;
    connection.listening = state !== "no";
    try { announce(); } catch { /* The view is rebuilt later. A wait still gets its one answer. */ }
  }

  // Nobody asked for these, so nobody hears of a fault. The wait is over in
  // any case, and the text that it took is unknown.
  function finishSafely(entry: Wait, end: WaitEnd) {
    try { entry.finish(end); } catch { /* A late answer becomes unknown by itself. */ }
  }

  // Why this open wait has to end now, or null.
  function endNow({ agent, handover }: Wait): WaitEnd | null {
    if (!handover) return running(rules.grantOf(agent)) ? null : "expired";
    const stop = stopOf(agent);
    return stop && endOf(stop.code);
  }
  // One timer for each open wait: its own end, or that of the session.
  function arm(entry: Wait) {
    const grant = rules.grantOf(entry.agent);
    entry.timer = timers.set(() => {
      entry.timer = undefined;
      const end = endNow(entry);
      if (end) finishSafely(entry, end);
      else if (clock() >= entry.until) finishSafely(entry, "time");
      // The session was extended.
      else arm(entry);
    }, waitFor(entry.until, grant ? grant.expires : 0, clock()));
  }

  function stop(connection: Connection, { wait }: CallOf<"stop">): Result {
    const open = connection.waits.filter(entry => wait === undefined || entry.id === wait);
    for (const entry of open) entry.finish("stopped");
    return { stopped: open.length > 0 };
  }

  // The answer, or nothing when the call answers itself.
  function run(caller: Caller, connection: Connection, call: Call): Result | void {
    const grant = rules.grantOfKey(caller.fingerprint);
    if (isGuest(caller) || (grant && kinds.of(grant.session) === "guest")) refuse("guest");
    if (call.call === "hello") return hello(caller, connection, call);
    if (!connection.claims) refuse("hello_first");
    if (call.call === "stop") return stop(connection, call);
    connection.calledAt = clock();
    follow(connection, grant);
    // A program that waits for its chat does that by itself. It is no call of the chat.
    const { alone } = connection;
    if (call.call !== "wait" || call.handover) connection.alone = false;
    const self = running(grant) ?? refuse(grant ? "expired" : "no_session");
    switch (call.call) {
      case "agents": return told(caller, call.id, connection, self, () => agents(self));
      case "send": return told(caller, call.id, connection, self, () => sendText(caller, self, call));
      case "role": {
        const { role, told } = telling.full(connection.told, self);
        if (answer(caller, call.id, { role })) connection.told = told;
        return;
      }
      case "inbox": return inbox(caller, connection, self, call, alone);
      case "wait": return void wait(caller, connection, self, call);
      case "reply": return told(caller, call.id, connection, self, () => reply(self, call));
      case "acknowledge": return told(caller, call.id, connection, self, () => acknowledge(self, call));
      case "computers": return { computers: ownTasks?.computers(self) ?? [] };
      // Mostly answered later, when the other computer has.
      case "task": return !ownTasks ? refuse("invalid")
        : ownTasks.ask(self, call.computer, call.command, result => { answer(caller, call.id, result); }) ?? undefined;
      case "transfer": return transfer(caller, connection, self, call);
      case "transfers": return told(caller, call.id, connection, self, () => transfers(self, call));
    }
  }

  function explain(error: unknown): Extract<Result, { error: unknown }> {
    if (error instanceof Refused) return { error: error.code, reason: error.message };
    if (error instanceof TextRefused) return { error: error.refusal, reason: error.message };
    if (error instanceof MessageRefused) {
      return error.code === "op_conflict" ? { error: "op_conflict", reason: reasons.op_conflict } : { error: "invalid", reason: error.message };
    }
    return { error: "failed", reason: reasons.failed };
  }

  const stopListening = transport.onWaiting(prod);

  // SEAM for #62. What a connected agent with a running session says about
  // itself, or null. Claims of that agent. Use them for this agent only. Null
  // also while another agent with a running session names the same Codex chat, or did
  // when its connection ended: a wake for one could then start a turn of the
  // other. A restart of the service forgets who is away. See unsettledUntil().
  function claimsOf(agent: string): Claims | null {
    let own: Claims | null = null;
    const others = new Set(awayNow().filter(([session]) => session !== agent).map(([, target]) => target));
    for (const [caller, { claims }] of connections) {
      const session = claims && running(rules.grantOfKey(caller.fingerprint))?.session;
      if (!session) continue;
      const target = targetOf(claims);
      if (session === agent) own = claims;
      else if (target !== null) others.add(target);
    }
    const target = targetOf(own);
    return target !== null && others.has(target) ? null : own;
  }

  return {
    // One call of an authenticated client. Throws for one that cannot be
    // answered, and the caller then ends the connection.
    receive(caller: Caller, input: object) {
      const id = idOfCall(input);
      let connection = connections.get(caller);
      if (!connection) {
        connection = { fingerprint: caller.fingerprint, claims: null, place: null, agent: null, waits: [], listening: false, calledAt: null,
          told: nothingTold(), alone: false, heard: null };
        connections.set(caller, connection);
      }
      const { heard } = connection;
      connection.heard = null;
      if (heard) storeAfter(true, () => news!.told(heard.agent, heard.ids, clock()));
      let result: Result | void;
      try {
        if (!admitFrame(caller.fingerprint)) refuse("rate");
        const call = callFrame.safeParse(input);
        result = run(caller, connection, call.success ? call.data : refuse("invalid"));
      } catch (error) {
        result = explain(error);
      }
      if (result) answer(caller, id, result);
    },

    // Whether this connection takes part as a client.
    has: (caller: Caller) => !!connections.get(caller)?.claims,

    // The connection is gone. Nothing is handed over for its waits.
    left(caller: Caller) {
      const connection = connections.get(caller);
      connections.delete(caller);
      if (!connection) return;
      const { claims } = connection;
      // Also when its session has ended. The operator can extend it.
      const agent = claims && rules.grantOfKey(caller.fingerprint)?.session;
      if (agent) {
        heard(caller.fingerprint, agent, claims);
        const target = targetOf(claims);
        if (target !== null) away.set(agent, target);
        // A link that it named may lead elsewhere by now.
        try { remember(connection); } catch { /* It was stored when the chat said it. */ }
      }
      for (const entry of [...connection.waits]) finishSafely(entry, "stopped");
      if (connection.pause !== undefined) timers.clear(connection.pause);
      announce();
    },

    // Call after each commit that may have changed a session, a hold or the
    // freeze. Outside a transaction.
    sweep() {
      for (const [caller, connection] of [...connections]) {
        if (!connection.claims) continue;
        for (const entry of [...connection.waits]) {
          const end = endNow(entry);
          if (end) finishSafely(entry, end);
        }
        try { follow(connection, rules.grantOfKey(caller.fingerprint)); } catch { /* The next call follows it again. */ }
      }
      announce();
      // Texts that the rules of now forbid fail before anybody is told of them.
      try { messages.review(sender => !rules.grantOf(sender)); } catch { /* Each handover asks the rules again. */ }
      transport.sweep();
    },

    claimsOf, unsettledUntil, prod, hand, workplaces,
    // Until when an agent with access that has not said hello since the start of the
    // service may still be on its way back, or 0.
    mayReturnUntil: (agent: string) => clock() < settledAt && !known.has(agent) && rules.grantOf(agent) ? settledAt : 0,
    // Whether a wake could reach any connected chat. Costs no look at the store.
    anyToWake: () => [...connections.values()].some(({ claims, listening, waits }) => listening || waits.length > 0 || (claims !== null && claims.wake.route !== "none")),
    // The chats of all connected agents with a stored session, also an ended one.
    chats(): ReadonlyMap<string, ChatNow> {
      const all = [...connections.values()].flatMap(({ fingerprint, claims, listening, calledAt }) => {
        const grant = claims && rules.grantOfKey(fingerprint);
        return grant ? [{ fingerprint, grant, claims, listening, calledAt, target: targetOf(claims) }] : [];
      });
      // The rule of claimsOf(), with one look at the store for each connection.
      const named = [...all.flatMap(({ grant, target }) => running(grant) && target !== null ? [[grant.session, target] as const] : []), ...awayNow()];
      const unsettled = unsettledUntil();
      const doubtful = contested();
      return new Map(all.map(({ fingerprint, grant, claims, listening, calledAt, target }): [string, ChatNow] => [grant.session, {
        route: claims.wake.route, thread: claims.wake.route === "codex" ? claims.wake.thread : null, listening, unsettled, calledAt,
        version: claims.version ?? null,
        shared: target !== null && named.some(([agent, other]) => other === target && agent !== grant.session),
        contested: target !== null && (doubtful.has(target) || (threads.get(fingerprint) ?? target) !== target)
      }]));
    },
    // For the view.
    shown, shared,

    close() {
      stopListening();
      for (const timer of looking) timers.clear(timer);
      looking.clear();
      for (const connection of connections.values()) {
        for (const entry of [...connection.waits]) finishSafely(entry, "stopped");
        if (connection.pause !== undefined) timers.clear(connection.pause);
      }
      connections.clear();
    }
  };
}
