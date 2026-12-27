// Text between chats of two paired machines (#64). Each operator gives a chat of
// the other machine a working session here, as for a guest. So each machine knows
// both chats and asks its own rules, and a text needs the consent of both. The
// text waits in the service of its reader's machine, which alone hands it over,
// and only while the link works: until then the sender's machine can stop it.
// What the other machine says is a claim. It can speak for its own chats only.
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import type { DatabaseSync } from "node:sqlite";
import type { Claims as ShownClaims, Role } from "../../../dashboard/src/contracts.js";
import { runs, type End } from "../../../dashboard/src/shared/session-end.js";
import type { DeviceService } from "../devices/index.js";
import { longestHoldMs, MessageRefused, none, TextRefused, type MessageService, type Timers } from "../messages/index.js";
import { hasCredential } from "../messages/redact.js";
import { createTables, lapsed, lapsedOnce } from "../messages/store.js";
import type { Barrier, Outbound, Route, RouteRefusal, Submission, TextTransport, TransportEvent } from "../messages/transport.js";
import {
  chatFrame, chatKey, chatName, deepest, folderLength, framesPerMinute, isChatFrame, maxChats, maxChatsHere, maxListed, maxOpen, paces,
  type CarriedCode, type ChatFrame, type FrameOf
} from "./chat-frames.js";
import type { Stop } from "./client-frames.js";
import { limiter, pacer } from "./frames.js";
import type { OwnComputers } from "./own.js";
import type { OwnTasks } from "./own-tasks.js";
import { isOwnFrame, machineOfOperator, operatorAt, ownFrame, ownTextsPerHour, type OwnText } from "./own-frames.js";
import type { Kinds } from "./router.js";
import type { TextRules } from "./rules.js";

// Waits before a list is sent again that nobody confirmed. A machine that never
// answers has an older AgentRelay, so then it ends. Otherwise the last one repeats.
const again = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000];
// How often a text may turn out not to have arrived before it fails.
const mostReturns = 5;
// How long the names of carried texts are kept, for late outcomes and replies.
const keepMs = longestHoldMs + 24 * 60 * 60_000;
// How long after it was written a text may still get an outcome from there. The
// limit of that machine counts for a text that it holds, and nobody here knows it.
const openMs = longestHoldMs + 60 * 60_000;

const reasons = {
  operator: "This is a chat on another machine. Its own operator writes to it there. Agents here can, where a role communication limit allows it.",
  relay: "Only a chat that joined on this machine can write to a chat on another one.",
  copy: "A copy never leaves this machine. The orchestrator is a chat on another one.",
  away: "The machine of this chat is not connected now. The message is sent when it is. Until then the limit of this machine says how long it may wait.",
  silent: "The machine of this chat has not said that it takes messages for chats. It may be starting, or have an older AgentRelay.",
  crowded: "Too many messages are open on that machine. This one is sent when some have been read.",
  waiting: "It waits on the machine of this chat until the chat looks for its messages. The limit of that machine says how long it may wait there.",
  lost: "The link to the machine of this chat was lost. It is not known whether the chat got the message. That machine is asked again when it is back.",
  cutOff: "The connection of this chat ended while the message was handed over there. It is not known whether the chat got it.",
  never: "Not sent. The machine of this chat did not take the message.",
  linkHeld: "The machine of its sender is not connected now. It is handed over when it is.",
  frozenThere: "The machine of its sender is frozen. It is handed over after its operator resumes.",
  heldThere: "The machine of its sender holds this message back now.",
  recalled: "Not handed over. The machine of its sender took this message back.",
  // Between two computers of one operator. See own.ts.
  kept: "The operator keeps this chat on its own computer. It cannot write to a chat on another one.",
  unsaid: "The other computer has not said over this link that both are your own. The message is sent when it has.",
  unsaidThere: "The computer of its sender has not said over this link that both are your own. It is handed over when it has.",
  frozenBack: "This computer or the other one is frozen. The answer goes there after a resume.",
  fromAfar: "Not sent. You wrote it in a remote browser, and this agent is on another computer, where it could lift limits. Write it at the machine.",
  nameless: "Not sent. It is not known any more which message of yours from the other computer this answers. You can read it here.",
  readerOver: "Not handed over. The working session of this chat has ended on its own computer.",
  notOwn: "Not sent. That computer is not marked as your own any more.",
  senderGone: "Not sent. The access of its sender was revoked."
};
// Two of them are read back from stored rows. Those of an earlier version hold these words,
// so they stay as they were. Nothing new is written with them.
const once = {
  cutOff: "The connection of this chat ended while the text was handed over there. It is not known whether the chat got it.",
  recalled: "Not handed over. The machine of its sender took this text back."
};
// What this machine says for each code of the other one.
const refused: Record<CarriedCode, string> = {
  no_session: "the operator there has not started a working session for the sender.",
  expired: "the working session of the sender has ended there.",
  paused: "the sender is paused there.",
  usage: "the usage of the sender is used up there.",
  untrusted: "this machine is not trusted there now.",
  unknown_agent: "this chat has no working session there any more.",
  no_route: "no role communication limit there lets the sender write to this chat.",
  route_tier: "tier A does not let the sender write to this chat there.",
  chain_ended: "agents have written too many messages in a row without the operator there, who has to take part.",
  write_limit: "the sender has written too many messages without the operator there, who has to take part.",
  reader_full: "too many messages already wait for this chat there.",
  copy_full: "the orchestrator there has too many unread copies.",
  credential: "the message looks like it holds a password or token.",
  invalid: "that machine does not accept this message.",
  recalled: "it was taken back.",
  old: "it waited longer than the limit of that machine allows. Send it again if it still applies.",
  withdrawn: "the operator there withdrew it.",
  own_limit: "as many messages of yours from this computer as it takes in an hour came there. Send it again later.",
  closed: "the access rules there no longer let the sender write to this chat, or its working session is over."
};
// The parts of a path, so that two ways to write one folder are the same. For a comparison
// only. Windows takes a path in any case, with \\?\ or \\.\ in front and with dots and
// spaces behind a name, and Git Bash writes C:\ as /c/. Not known here: the short form of
// a name, such as NAME~1, which only the system can tell.
function partsOf(names: string[], platform: NodeJS.Platform) {
  const windows = platform === "win32";
  let parts = windows ? names.map(name => name.toLowerCase()) : names;
  if (windows) {
    if (/^[?.]$/.test(parts[0] ?? "")) parts = parts.slice(parts[1] === "unc" ? 2 : 1);
    parts = parts.map((part, index) => index === 0 && /^[a-z]$/.test(part) ? part + ":" : part);
  }
  // Above a drive, or a server and its share, Windows goes no further up.
  const top = !windows ? 0 : /^[a-z]:$/.test(parts[0] ?? "") ? 1 : 2;
  const way: string[] = [];
  for (const part of parts) {
    if (part === "..") { if (way.length > top) way.pop(); }
    else if (part !== ".") way.push(windows ? part.replace(/[. ]+$/, "") : part);
  }
  return way.join("/");
}
// Only the last name of the path. The others can name a person or a customer,
// and for the home folder itself also the last one names the person.
export function folderOf(path: string, platform = process.platform, home = homedir()) {
  const names = (text: string) => text.split(/[\\/]/).filter(Boolean);
  const last = names(path).at(-1);
  // On macOS and Linux a path that ends in a dot gives the dot, which names nobody.
  const whole = (text: string) => platform !== "win32" && /^\.\.?$/.test(last!) ? names(text).join("/") : partsOf(names(text), platform);
  if (!last || whole(path) === whole(home)) return null;
  // A cut must not leave half a character.
  return last.slice(0, folderLength).replace(/[\uD800-\uDBFF]$/, "") || null;
}
const explain = (code: CarriedCode) => `Not handed over on the machine of this chat: ${refused[code]}`;

type Entry = { key: string; connected: boolean; claims: Omit<ShownClaims, "wake"> | null; disconnect?: () => void };
type Want = "go" | "hold" | "recall";
type Peer = {
  // The approved key at the time when the link came up.
  fingerprint: string;
  // Its chats, by the name that it gives them, and all that it named last. One
  // for which there was no place here is only in the second.
  chats: Map<string, Entry>;
  told: FrameOf<"chat_list">["chats"];
  // Whether its state arrived over this link, so its freeze and holds are known.
  current: boolean;
  // Whether it sent any of these frames over this link.
  spoke: boolean;
  seen: string | null; listed: string | null;
  // Its texts, as it named them last.
  out: Map<string, Want>;
  // Texts of it that were refused here. Nothing of them is stored.
  refused: Map<string, CarriedCode>;
  // What it holds back: pairs of sender and reader, and senders for the copies.
  held: Set<string>;
  list: Sent; state: Sent;
  // The texts of the state that was sent last.
  named: Set<string>;
  returns: Map<string, number>;
  // A text left, so the state gets a new name also when nothing in it changed.
  due: boolean; planned: boolean;
};
// The last content of one frame of this machine. The timer runs until it is
// confirmed, and first until it may leave.
type Sent = { content: string; rev: string; tries: number; timer?: unknown };
type OpenText = { id: string; message: number; agent: string; state: string; reason: string | null; sender: string; at: number; role: Role | null };

const token = () => randomUUID().replaceAll("-", "");
const nothing = (): Sent => ({ content: "", rev: token(), tries: 0 });

export function createMachineChats({ db, devices, rules, kinds, own, ownTasks, stopOf, standingOf, primary, frozen, ownClaims, isConnected, connect, together,
  changed, clock, timers }: {
  db: DatabaseSync;
  devices: DeviceService;
  rules: TextRules;
  kinds: Kinds;
  // Which machine is the operator's own as well, and what that changes.
  own: OwnComputers;
  // Task commands between such machines. Absent: none is taken.
  ownTasks?: OwnTasks;
  // Why an agent gets no text and can send none now, by the rules here.
  stopOf(agent: string): Stop | null;
  // What sessions, routes, tiers and pauses here say about a stored text.
  standingOf(route: Route): Barrier | null;
  primary(role: Role): string | null;
  frozen(): boolean;
  // What connected chats of this machine say about themselves, by key.
  ownClaims(): ReadonlyMap<string, ShownClaims>;
  isConnected(key: string): boolean;
  // Lists a chat of another machine for the operator. See sessions.connect.
  connect(link: { fingerprint: string; machine: string; remoteChat: true; end(): void }): () => void;
  // Connections that come and go in here give one notice, after all of them.
  together(work: () => void): void;
  // Something that the rules or the view depend on has changed.
  changed(): void;
  clock: () => number;
  timers: Timers;
}) {
  createTables(db);
  // id is the one name of a text on the link. It never says how many there are.
  db.exec(`CREATE TABLE IF NOT EXISTS dash_link_chats (session TEXT PRIMARY KEY, machine TEXT NOT NULL, chat TEXT NOT NULL) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS dash_link_out (id TEXT PRIMARY KEY, machine TEXT NOT NULL, peer TEXT NOT NULL, message INTEGER NOT NULL,
      agent TEXT NOT NULL, at INTEGER NOT NULL, UNIQUE (message, agent)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS dash_link_in (machine TEXT NOT NULL, id TEXT NOT NULL, message INTEGER NOT NULL, reader TEXT NOT NULL,
      at INTEGER NOT NULL, PRIMARY KEY (machine, id)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS dash_link_in_message ON dash_link_in (message);`);
  const remotes = new Map(db.prepare("SELECT session, machine, chat FROM dash_link_chats").all()
    .map(row => [String(row.session), { machine: String(row.machine), chat: String(row.chat) }]));
  const addRemote = db.prepare("INSERT OR IGNORE INTO dash_link_chats VALUES (?, ?, ?)");
  const grants = db.prepare("SELECT session, fingerprint, expires FROM task_grants ORDER BY session");
  const idOf = db.prepare("SELECT id FROM dash_link_out WHERE message = ? AND agent = ? AND machine = ? AND peer = ?");
  const addOut = db.prepare("INSERT OR REPLACE INTO dash_link_out VALUES (?, ?, ?, ?, ?, ?)");
  const forgetOut = db.prepare("DELETE FROM dash_link_out WHERE id = ?");
  const addIn = db.prepare("INSERT OR IGNORE INTO dash_link_in VALUES (?, ?, ?, ?, ?)");
  // The name is also a part of the operation that stored the text. See take().
  const restore = db.prepare(`INSERT OR IGNORE INTO dash_link_in
    SELECT c.machine, substr(m.operation, length('post:' || m.sender || ':link:') + 1), m.seq, d.agent, m.at
    FROM dash_link_chats c JOIN dash_messages m ON m.sender = c.session JOIN dash_deliveries d ON d.message = m.seq AND d.copy = 0
    WHERE m.at >= ? AND m.operation LIKE 'post:' || m.sender || ':link:%'
      AND NOT EXISTS (SELECT 1 FROM dash_link_in l WHERE l.message = m.seq)`);
  // The same for texts of the operator from another computer of his.
  const restoreOwn = db.prepare(`INSERT OR IGNORE INTO dash_link_in
    SELECT substr(m.operation, 5, 32), substr(m.operation, 38), m.seq, d.agent, m.at
    FROM dash_messages m JOIN dash_deliveries d ON d.message = m.seq
    WHERE m.at >= ? AND m.operation LIKE 'own:%' AND NOT EXISTS (SELECT 1 FROM dash_link_in l WHERE l.message = m.seq)`);
  // Not those of his texts: a chat can answer one as long as it has a session, and
  // the answer must name the text on both computers. One that failed was never read, and
  // without access nobody answers.
  const prune = (["out", "in"] as const).map(way => db.prepare(`DELETE FROM dash_link_${way} AS l WHERE at < ?
    AND NOT EXISTS (SELECT 1 FROM dash_messages m JOIN dash_deliveries d ON d.message = m.seq AND d.agent = l.${way === "out" ? "agent" : "reader"}
      JOIN task_grants g ON g.session = d.agent WHERE m.seq = l.message AND m.sender = 'operator' AND d.state NOT IN ('failed', 'unsupported', 'withdrawn'))`));
  // The other machine is done with these: only a late confirmation can still come.
  // They take no place there, whatever it says how many of them.
  const over = `(d.state = 'delivered' OR (d.state = 'unknown' AND d.reason IN ('${reasons.cutOff}', '${once.cutOff}')))`;
  // Texts of this machine whose outcome can still change. Open ones come first, then
  // the newest of those that only a confirmation is missing for.
  const openTexts = db.prepare(`SELECT l.id, l.message, l.agent, d.state, d.reason, m.sender, m.at,
      CASE WHEN json_extract(m.address, '$.kind') = 'role' THEN json_extract(m.address, '$.role') END AS role
    FROM dash_link_out l JOIN dash_deliveries d ON d.message = l.message AND d.agent = l.agent AND d.request = 'chat:' || l.id
      JOIN dash_messages m ON m.seq = l.message
    WHERE l.machine = ? AND l.peer = ? AND d.state IN ('sent', 'unknown', 'delivered') AND m.at >= ?
    ORDER BY ${over}, CASE WHEN ${over} THEN -l.message ELSE l.message END LIMIT ${maxListed}`);
  // By the time it was written, as above. One that is not listed any more takes no place.
  const countOpen = db.prepare(`SELECT COUNT(*) AS total FROM dash_link_out l JOIN dash_deliveries d ON d.message = l.message
    AND d.agent = l.agent AND d.request = 'chat:' || l.id JOIN dash_messages m ON m.seq = l.message
    WHERE l.machine = ? AND d.state IN ('sent', 'unknown') AND NOT ${over} AND m.at >= ?`);
  // What he wrote on that computer and was stored here, by the time it arrived. The time
  // when it was written is a claim. These names outlast an hour, whatever became of it.
  const ownSince = db.prepare(`SELECT COUNT(*) AS total FROM dash_link_in l JOIN dash_messages m ON m.seq = l.message
    WHERE l.machine = ? AND l.at > ? AND m.sender = 'operator'`);
  const known = db.prepare("SELECT 1 FROM dash_link_in WHERE machine = ? AND id = ?");
  // Texts of that machine here: all that it named, or those that wait.
  const arrived = `SELECT l.id, l.message, l.reader, d.state, d.reason, m.sender FROM dash_link_in l
    JOIN dash_deliveries d ON d.message = l.message AND d.agent = l.reader JOIN dash_messages m ON m.seq = l.message WHERE l.machine = ?`;
  type Arrived = { id: string; message: number; reader: string; state: string; reason: string | null; sender: string };
  const named = db.prepare(`${arrived} AND l.id IN (SELECT value FROM json_each(?))`);
  const waitingHere = db.prepare(`${arrived} AND d.state = 'queued'`);
  const inOf = db.prepare("SELECT id FROM dash_link_in WHERE machine = ? AND message = ?");
  const outOf = db.prepare(`SELECT l.message, l.agent, m.sender FROM dash_link_out l JOIN dash_messages m ON m.seq = l.message
    WHERE l.id = ? AND l.machine = ? AND l.peer = ?`);

  const peers = new Map<string, Peer>();
  // Both outlast a link, so that a new one does not start a new minute.
  const limits = new Map<string, Record<ChatFrame["op"], () => boolean>>();
  const pacers = new Map<string, Record<"list" | "state", ReturnType<typeof pacer>>>();
  const listeners = new Set<(event: TransportEvent) => void>();
  // Agents whose waiting text could not leave, with the reason then.
  const blocked = new Map<string, string>();
  let messages: MessageService | undefined;
  let stopListening = () => {};
  let syncing = false;
  let closed = false;

  // Nobody waits for these. What could not be stored is asked for again.
  function emit(event: TransportEvent) {
    for (const listener of [...listeners]) {
      try { listener(event); } catch { /* The next state of the other machine says it again. */ }
    }
  }
  const outcome = (id: string, rest: { state: "delivered" } | { state: "acknowledged" | "returned" } | { state: "waiting" | "failed" | "unknown"; reason: string }) =>
    emit({ type: "outcome", request: `chat:${id}`, ...rest, ...rest.state === "delivered" && { reply: null } } as TransportEvent);

  // ---- Lists that are sent until they are confirmed

  function paceOf(machine: string) {
    let pace = pacers.get(machine);
    if (!pace) {
      const of = (kind: "list" | "state") => pacer(paces[kind].atOnce, paces[kind].everyMs, clock);
      pacers.set(machine, pace = { list: of("list"), state: of("state") });
    }
    return pace;
  }
  function say(machine: string, peer: Peer, kind: "list" | "state", ask: boolean) {
    const { rev, content } = peer[kind];
    paceOf(machine)[kind].left();
    const body = JSON.parse(content) as object;
    devices.send(machine, kind === "list" ? { op: "chat_list", rev, ...body }
      : { op: "chat_state", rev, seen: peer.seen, listed: peer.listed, ask, ...body });
  }
  function repeat(machine: string, peer: Peer, kind: "list" | "state") {
    const sent = peer[kind];
    // Too many left just now. What is newest then leaves when one may.
    const wait = paceOf(machine)[kind].wait();
    if (!wait) say(machine, peer, kind, true);
    if (!wait && !peer.spoke && sent.tries >= again.length) return;
    later(machine, peer, sent, wait || again[Math.min(sent.tries++, again.length - 1)]!, () => repeat(machine, peer, kind));
  }
  function later(machine: string, peer: Peer, sent: Sent, ms: number, run: () => void) {
    sent.timer = timers.set(() => {
      sent.timer = undefined;
      if (peers.get(machine) === peer && !closed) run();
    }, ms);
  }
  // An answer asks for none, or each frame would bring another one for ever.
  function answer(machine: string, peer: Peer) {
    const wait = paceOf(machine).state.wait();
    if (!wait) say(machine, peer, "state", false);
    // One that is planned already is an answer as well.
    else if (peer.state.timer === undefined) later(machine, peer, peer.state, wait, () => answer(machine, peer));
  }
  // Sends what is new until it is confirmed. False when nothing is.
  function put(machine: string, peer: Peer, kind: "list" | "state", content: object, force = false) {
    const text = JSON.stringify(content);
    const sent = peer[kind];
    if (text === sent.content && !force) return false;
    if (sent.timer !== undefined) timers.clear(sent.timer);
    Object.assign(sent, { content: text, rev: token(), tries: 0 });
    repeat(machine, peer, kind);
    return true;
  }
  function confirm(sent: Sent, rev: string | null) {
    if (rev !== sent.rev) return;
    if (sent.timer !== undefined) timers.clear(sent.timer);
    sent.timer = undefined;
  }

  // ---- The chats of this machine, for the other one

  const chatsOf = (machine: string) => [...remotes].filter(([, chat]) => chat.machine === machine).map(([session]) => session);
  // One that the operator keeps here is not named to any machine.
  const isOwn = (session: string) => kinds.of(session) === "client" && !own.isKept(session);
  function ownChats(machine: string) {
    const claims = ownClaims();
    const now = clock();
    return grants.all().filter(row => isOwn(String(row.session))).map(row => {
      const connected = runs(row.expires as End, now) && isConnected(String(row.fingerprint));
      const said = connected ? claims.get(String(row.fingerprint)) : undefined;
      return { chat: chatName(String(row.session), machine), connected,
        claims: said ? { client: said.client, version: said.version, folder: said.folder === null ? null : folderOf(said.folder) } : null };
    }).sort((a, b) => Number(b.connected) - Number(a.connected)).slice(0, maxChats);
  }
  function ownSession(machine: string, chat: string) {
    const row = grants.all().find(({ session }) => isOwn(String(session)) && chatName(String(session), machine) === chat);
    return row ? rules.grantOf(String(row.session)) : null;
  }

  // ---- Texts of this machine

  // A chat of another machine, or the operator there, as the reader of an answer.
  function whereIs(agent: string): { machine: string; chat: string | null } | null {
    const machine = machineOfOperator(agent);
    return machine === null ? remotes.get(agent) ?? null : { machine, chat: null };
  }
  const stopAt = (agent: string): Pick<Stop, "reason"> | null => {
    const machine = machineOfOperator(agent);
    if (machine === null) return stopOf(agent);
    return frozen() || isFrozen(machine) ? { reason: reasons.frozenBack } : null;
  };
  // What the rules say about a text that goes to another machine.
  function barrierOf(route: Route): Barrier | null {
    const reason = never(route.sender, route.agent, route.copy);
    if (reason !== null) return { state: "failed", reason };
    if (machineOfOperator(route.agent) === null) return standingOf(route);
    // The operator needs no route, and the answer is on the page here already.
    return rules.grantOf(route.sender) ? null : { state: "failed", reason: reasons.senderGone };
  }

  const mine = (machine: string, peer: Peer) =>
    openTexts.all(machine, peer.fingerprint, clock() - openMs) as OpenText[];

  // What the rules here say now about a text that waits on the other machine. The
  // limit of that machine says how old it may be, up to the most that any has.
  function verdict({ sender, agent, role, at }: OpenText): { want: Want; reason?: string; moved?: boolean } {
    // The role has another holder, or none. The text goes on waiting for that one.
    if (role !== null && primary(role) !== agent) return { want: "recall", moved: true };
    if (clock() - at > longestHoldMs) return { want: "recall", reason: lapsed };
    const barrier = barrierOf({ sender, agent, copy: false, role });
    if (barrier?.state === "failed") return { want: "recall", reason: barrier.reason };
    return { want: barrier || stopAt(agent) ? "hold" : "go" };
  }

  // sender: null when only the way to that machine is asked for.
  function whyNot(agent: string, sender: string | null = null): string | null {
    const stop = stopAt(agent);
    if (stop) return stop.reason;
    const { machine } = whereIs(agent)!;
    const peer = peers.get(machine);
    if (!peer?.current) return peer ? reasons.silent : reasons.away;
    // Its rules may be those of an own computer only while it says so. And it must
    // know the session of the sender, or it would refuse the text for good.
    if (own.agreed(machine) && (!own.counts(machine) || (sender !== null && sender !== "operator" && !own.told(machine, sender)))) return reasons.unsaid;
    return Number(countOpen.get(machine, clock() - openMs)!.total) >= maxOpen ? reasons.crowded : null;
  }

  // Why this text can never go to a chat of another machine, whatever the routes say.
  function never(sender: string, agent: string, copy: boolean) {
    const isOwnComputer = own.agreed(whereIs(agent)?.machine ?? "");
    if (machineOfOperator(agent) !== null && !isOwnComputer) return reasons.notOwn;
    if (sender === "operator") return isOwnComputer ? null : reasons.operator;
    return copy ? reasons.copy : own.isKept(sender) ? reasons.kept : isOwn(sender) ? null : reasons.relay;
  }

  const transport: TextTransport = {
    refusal(agent): RouteRefusal | null {
      const stop = machineOfOperator(agent) === null ? stopOf(agent) : null;
      return stop?.code === "expired" ? { state: "unsupported", reason: stop.reason } : null;
    },
    // Whether it would be a copy is not known here. barrier() decides that.
    senderRefusal(sender, agent) {
      const reason = never(sender, agent, false);
      return reason === null ? null : { state: "unsupported", reason };
    },
    barrier: barrierOf,
    submit({ delivery, agent, sender, copy, text }: Outbound): Submission {
      const refusal = never(sender, agent, copy);
      if (refusal !== null) return { state: "unsupported", reason: refusal };
      // The rule for a remote browser refuses it for a chat of another computer, but a role can
      // move while it waits. It would leave as his text, and start chains and wake chats there.
      // It does not wait, because nothing would ever release it.
      if (sender === "operator" && messages?.read(delivery.split(":")[0]!)?.fromAfar) return { state: "unsupported", reason: reasons.fromAfar };
      const why = whyNot(agent, sender);
      const wait = (reason: string): Submission => {
        blocked.set(agent, reason);
        return { state: "deferred", reason };
      };
      if (why !== null) return wait(why);
      const { machine, chat } = whereIs(agent)!;
      const peer = peers.get(machine)!;
      const name = delivery.split(":")[0]!;
      const message = Number(name.slice(2));
      const { ackRequested, replyTo, at } = messages!.read(name)!;
      const answered = replyTo === null ? undefined : inOf.get(machine, Number(replyTo.slice(2)));
      // The other computer takes an answer only with the name of his text.
      if (chat === null && !answered) return { state: "unsupported", reason: reasons.nameless };
      // The same text keeps its name, so the other machine knows it again.
      const id = String(idOf.get(message, agent, machine, peer.fingerprint)?.id ?? token());
      for (const old of prune) old.run(clock() - keepMs);
      addOut.run(id, machine, peer.fingerprint, message, agent, clock());
      const rest = { id, text, ageMs: Math.max(0, clock() - at), ack: ackRequested,
        replyTo: answered ? String(answered.id) : null };
      const byOperator = sender === "operator";
      const frame: ChatFrame | OwnText = byOperator || chat === null
        ? { op: "own_text", v: 1, ...rest, from: byOperator ? null : chatName(sender, machine), to: chat }
        : { op: "chat_text", ...rest, from: chatName(sender, machine), to: chat, depth: Math.min(deepest, Math.max(1, messages!.depthOf(name))) };
      if (!devices.send(machine, frame)) return wait(reasons.away);
      peer.due = true;
      plan(machine, peer);
      return { state: "submitted", request: `chat:${id}` };
    },
    // Each text asks for the stored freeze.
    freeze() {},
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    }
  };

  // What the other machine says about texts of this one. It counts only for texts
  // that went to it, and a receipt is never taken back.
  function settle(machine: string, peer: Peer, frame: FrameOf<"chat_state">) {
    const open = new Map(mine(machine, peer).map(text => [text.id, text]));
    const free = new Set<string>();
    const back = (text: OpenText, forget: boolean) => {
      outcome(text.id, { state: "returned" });
      // It was refused under this name there, so it needs another one.
      if (forget) forgetOut.run(text.id);
      free.add(text.agent);
    };
    for (const { id, state, code } of frame.in) {
      const text = open.get(id);
      if (!text) continue;
      open.delete(id);
      peer.returns.delete(id);
      if (state === "waiting") outcome(id, { state, reason: reasons.waiting });
      else if (state === "delivered" || state === "acknowledged") outcome(id, { state });
      else if (state === "unknown") outcome(id, { state, reason: reasons.cutOff });
      else {
        const { reason, moved } = code === "recalled" ? verdict(text) : {} as ReturnType<typeof verdict>;
        if (moved) back(text, true);
        else outcome(id, { state: "failed", reason: reason ?? (code === "expired" && text.sender === "operator" ? reasons.readerOver : explain(code ?? "invalid")) });
      }
    }
    // It confirmed the list that names these, and does not have them.
    if (frame.seen === peer.state.rev) for (const text of open.values()) {
      if (!peer.named.has(text.id) || text.state === "delivered") continue;
      const { want, reason, moved } = verdict(text);
      const times = (peer.returns.get(text.id) ?? 0) + 1;
      peer.returns.set(text.id, times);
      if (want === "recall" && !moved) outcome(text.id, { state: "failed", reason: reason! });
      else if (times > mostReturns) outcome(text.id, { state: "failed", reason: reasons.never });
      else back(text, false);
    }
    for (const agent of free) emit({ type: "route", agent });
  }

  // ---- Texts of the other machine

  // Why this machine takes no text of an agent now. null: ask again later.
  function admission(machine: string, peer: Peer, frame: FrameOf<"chat_text">): CarriedCode | null | { sender: string; reader: string } {
    // Until it has said on this link whose computer it is, nobody knows which rules hold.
    if (own.agreed(machine) && !own.hears(machine)) return null;
    const sender = rules.grantOfKey(chatKey(machine, peer.fingerprint, frame.from));
    if (!sender || kinds.of(sender.session) !== "remote") return "no_session";
    const stop = stopOf(sender.session);
    // Both know of a freeze. The text goes on waiting where it was written.
    if (stop) return stop.code === "frozen" ? null : stop.code;
    const reader = ownSession(machine, frame.to);
    if (!reader) return "unknown_agent";
    const denied = rules.denial(sender, reader.role, reader.session);
    if (denied) return denied.code;
    return hasCredential(frame.text) ? "credential" : { sender: sender.session, reader: reader.session };
  }

  function take(machine: string, peer: Peer, frame: FrameOf<"chat_text">) {
    const { text, ageMs, depth, ack } = frame;
    admitText(machine, peer, frame.id, () => {
      const admitted = admission(machine, peer, frame);
      if (admitted === null || typeof admitted === "string") return admitted;
      const { sender, reader } = admitted;
      // Nobody can leave a chain by going through the other machine: a text is
      // deeper than any that a chat there was sent from here, whatever it says.
      const heard = messages!.heardBy(chatsOf(machine));
      // One that is older than texts may be here is stored, and fails at once.
      const { id } = messages!.write({ operationId: `link:${frame.id}`, sender, kind: "coordination", to: { kind: "agent", id: reader },
        text, taskId: null, replyTo: answers(machine, peer, frame.replyTo, sender, reader), ackRequested: ack },
        () => [reader], { ageMs: Math.min(ageMs, openMs), heard, reported: depth - 1 });
      return { message: id, reader };
    });
  }
  // The text of this machine that one of the other machine answers, if it is one
  // that this reader wrote and that sender got.
  function answers(machine: string, peer: Peer, name: string | null, sender: string, reader: string) {
    const first = name === null ? undefined : outOf.get(name, machine, peer.fingerprint);
    return first && first.agent === sender && first.sender === reader ? `m-${first.message}` : null;
  }

  // A text of the operator, from another computer of his to a chat here, or the
  // answer of a chat there to a text that he wrote here. Nothing else gets his name.
  function takeOwn(machine: string, peer: Peer, frame: OwnText) {
    const { id, from, to, text, ack } = frame;
    admitText(machine, peer, id, () => {
      if (!own.hears(machine)) return null;
      if (hasCredential(text)) return "credential";
      const ageMs = Math.min(frame.ageMs, openMs);
      if (to !== null) {
        const session = ownSession(machine, to);
        if (!session) return "unknown_agent";
        // Stored, it would take none of the ten places, so nothing would limit them.
        if (!runs(session.expires, clock())) return "expired";
        // Nor would one that fails at once because it is too old here.
        if (ageMs >= messages!.textWait().hours * 3_600_000) return "old";
        // One that fails or is taken back leaves its place free and stays stored.
        if (Number(ownSince.get(machine, clock() - 60 * 60_000)!.total) >= ownTextsPerHour) return "own_limit";
        const reader = session.session;
        // The answer of a chat here went to him there, under the name of the operator there.
        const { id: message } = messages!.writeOwn({ machine, id, reader, text, ackRequested: ack, ageMs,
          replyTo: answers(machine, peer, frame.replyTo, operatorAt(machine), reader) },
        // One that cannot reach its reader now restarts nothing and uses nothing up.
        message => stopOf(reader) === null && arrival({ sender: "operator", agent: reader, copy: false, role: null, origin: machine }) === null &&
          own.lift(message, "restart"));
        return { message, reader };
      }
      const sender = rules.grantOfKey(chatKey(machine, peer.fingerprint, from!))?.session;
      if (!sender || kinds.of(sender) !== "remote") return "no_session";
      const stop = stopOf(sender);
      if (stop) return stop.code === "frozen" ? null : stop.code;
      const replyTo = answers(machine, peer, frame.replyTo, sender, "operator");
      if (replyTo === null) return "invalid";
      const { id: message } = messages!.write({ operationId: `link:${id}`, sender, kind: "message", to: { kind: "agent", id: "operator" },
        text, taskId: null, replyTo, ackRequested: ack }, () => ["operator"], { ageMs, heard: none, reported: 0 });
      return { message, reader: "operator" };
    });
  }

  // Stores a text once under its name on the link, or why it was refused. null: ask
  // again later.
  function admitText(machine: string, peer: Peer, id: string, store: () => CarriedCode | null | { message: string; reader: string }) {
    if (peer.refused.has(id) || known.get(machine, id)) return;
    let code: CarriedCode;
    try {
      const stored = store();
      if (stored === null) return;
      if (typeof stored === "string") code = stored;
      else {
        for (const old of prune) old.run(clock() - keepMs);
        addIn.run(machine, id, Number(stored.message.slice(2)), stored.reader, clock());
        return;
      }
    } catch (error) {
      // A store that failed took nothing, or knows the text by its name next time.
      if (!(error instanceof MessageRefused)) return;
      code = error instanceof TextRefused ? error.refusal : "invalid";
    }
    if (peer.refused.size >= maxListed) peer.refused.delete(peer.refused.keys().next().value!);
    peer.refused.set(id, code);
  }

  // Takes back what the other machine does not name any more, and what it asks for.
  function follow(machine: string, peer: Peer) {
    peer.held.clear();
    for (const { id, message, reader, sender } of waitingHere.all(machine) as Arrived[]) {
      const want = peer.out.get(id) ?? "recall";
      if (want === "recall") messages!.recall(`m-${message}`, reader, reasons.recalled);
      else if (want === "hold") peer.held.add(sender).add(`${sender} ${reader}`);
    }
    for (const id of peer.refused.keys()) if (!peer.out.has(id)) peer.refused.delete(id);
  }

  // What keeps a text of a chat on another machine from its reader here, besides
  // the rules here. Null for a text that was written on this machine.
  function arrival({ sender, agent, copy, origin }: Route): Barrier | null {
    const from = origin ? { machine: origin } : remotes.get(sender);
    if (!from) return null;
    if (origin && !own.agreed(origin)) return { state: "failed", reason: reasons.notOwn };
    const peer = peers.get(from.machine);
    const reason = !peer?.current ? reasons.linkHeld : isFrozen(from.machine) ? reasons.frozenThere
      : own.agreed(from.machine) && !own.hears(from.machine) ? reasons.unsaidThere
      : peer.held.has(copy ? sender : `${sender} ${agent}`) ? reasons.heldThere : null;
    return reason === null ? null : { state: "held", reason };
  }

  function stateOf(machine: string, peer: Peer) {
    const texts = mine(machine, peer);
    const found = new Map((peer.out.size ? named.all(machine, JSON.stringify([...peer.out.keys()])) as Arrived[] : []).map(row => [row.id, row]));
    const say = (id: string): FrameOf<"chat_state">["in"] => {
      const code = peer.refused.get(id);
      if (code) return [{ id, state: "failed", code }];
      const row = found.get(id);
      if (!row) return [];
      switch (row.state) {
        case "queued": case "sent": return [{ id, state: "waiting", code: null }];
        case "delivered": case "acknowledged": case "unknown": return [{ id, state: row.state, code: null }];
        case "accepted": return [{ id, state: "acknowledged", code: null }];
        case "withdrawn": return [{ id, state: "failed", code: "withdrawn" }];
        default: return [{ id, state: "failed", code: row.reason === reasons.recalled || row.reason === once.recalled ? "recalled"
          : row.reason === lapsed || row.reason === lapsedOnce ? "old" : "closed" }];
      }
    };
    return { frozen: frozen(), out: texts.map(text => ({ id: text.id, want: text.state === "delivered" ? "go" as const : verdict(text).want })),
      in: [...peer.out.keys()].flatMap(say) };
  }

  // One state for all that happens now, sent after it is stored.
  function plan(machine: string, peer: Peer) {
    if (peer.planned || closed) return;
    peer.planned = true;
    queueMicrotask(() => {
      peer.planned = false;
      if (closed || peers.get(machine) !== peer) return;
      try { flush(machine, peer, false); } catch { /* The next change or question sends it. */ }
    });
  }
  function flush(machine: string, peer: Peer, asked: boolean) {
    const chats = ownChats(machine);
    const state = stateOf(machine, peer);
    // Nothing is said to a machine while there is nothing to say. One whose
    // chats had a session here may not know that this service is a new one.
    if (!chats.length && !state.out.length && !peer.spoke && !peer.list.content && !chatsOf(machine).length) return;
    if (chats.length || peer.list.content) put(machine, peer, "list", { chats });
    peer.named = new Set(state.out.map(({ id }) => id));
    const force = peer.due;
    peer.due = false;
    if (!put(machine, peer, "state", state, force) && asked) answer(machine, peer);
  }

  // ---- The chats of the other machine

  // This session is of that chat of another machine from now on.
  function adopt(session: string, machine: string, chat: string) {
    addRemote.run(session, machine, chat);
    remotes.set(session, { machine, chat });
    kinds.settle(session, "remote");
    // Home can give a chat a new session at any time. That alone is no new count.
    if (own.homeOf(session)) messages?.countOn(session, chatsOf(machine).filter(earlier => {
      const grant = rules.grantOf(earlier);
      return !grant || !runs(grant.expires, clock());
    }));
    // Text for its role may have waited until this was known.
    emit({ type: "route", agent: session });
  }

  function relist(machine: string, peer: Peer) {
    if (!devices.proven(machine) || devices.list().find(item => item.id === machine)?.fingerprint !== peer.fingerprint) return;
    for (const [chat, entry] of peer.chats) {
      const grant = rules.grantOfKey(entry.key);
      if (grant && kinds.of(grant.session) === null) adopt(grant.session, machine, chat);
      if (!entry.connected) {
        entry.disconnect?.();
        entry.disconnect = undefined;
      } else if (!entry.disconnect) {
        // end is called when its session or the trust in its machine was revoked.
        entry.disconnect = connect({ fingerprint: entry.key, machine, remoteChat: true, end: () => { entry.disconnect = undefined; } });
      }
    }
  }

  function roster(machine: string, peer: Peer, { rev, chats }: FrameOf<"chat_list">) {
    peer.listed = rev;
    peer.told = chats;
    for (const [chat, entry] of [...peer.chats]) {
      if (chats.some(item => item.chat === chat)) continue;
      peer.chats.delete(chat);
      entry.disconnect?.();
    }
    place(machine, peer);
    placeAll();
  }
  function place(machine: string, peer: Peer) {
    for (const { chat, connected, claims } of peer.told) {
      const entry = peer.chats.get(chat);
      if (entry) Object.assign(entry, { connected, claims });
      else if ([...peers.values()].reduce((sum, item) => sum + item.chats.size, 0) < maxChatsHere) {
        peer.chats.set(chat, { key: chatKey(machine, peer.fingerprint, chat), connected, claims });
      }
    }
    relist(machine, peer);
  }
  // A place may be free now for a chat that found none.
  function placeAll() {
    for (const [machine, peer] of peers) if (peer.told.length > peer.chats.size) place(machine, peer);
  }

  let isFrozen = (_machine: string) => false;

  // Call after each commit that may have changed a session, a route, a tier, a
  // pause, the freeze or trust, and when a chat here came or went.
  function sync() {
    if (closed || syncing || !messages) return;
    syncing = true;
    try {
      own.sync();
      ownTasks?.sync();
      for (const [machine, peer] of [...peers]) {
        relist(machine, peer);
        plan(machine, peer);
      }
      for (const [agent, reason] of [...blocked]) {
        if (whyNot(agent) === reason) continue;
        blocked.delete(agent);
        emit({ type: "route", agent });
      }
    } catch { /* The next change looks again, and each text asks the rules itself. */ } finally {
      syncing = false;
    }
  }

  return {
    transport, arrival, sync, adopt,
    // The machine of a chat that joined on another one, or null.
    machineOf: (agent: string) => remotes.get(agent)?.machine ?? null,
    chatOf: (agent: string) => remotes.get(agent) ?? null,
    // The sessions of the chats of that machine here that still have access.
    sessionsOf: (machine: string) => chatsOf(machine).filter(session => rules.grantOf(session)),
    // Whether the machine of this chat is linked and does not name it any more. A
    // full list may leave chats out, so then nobody knows.
    unlisted(agent: string) {
      const chat = remotes.get(agent);
      const peer = chat && peers.get(chat.machine);
      return !!peer && peer.listed !== null && peer.told.length < maxChats && !peer.told.some(item => item.chat === chat!.chat);
    },
    // The message service and the freeze of other machines exist later.
    begin(service: MessageService, freezeOf: (machine: string) => boolean) {
      messages = service;
      isFrozen = freezeOf;
      stopListening = service.onChange(() => { for (const [machine, peer] of peers) if (peer.spoke) plan(machine, peer); });
      // A crash can leave a text without its name, and then its machine could
      // not take it back.
      restore.run(clock() - openMs);
      restoreOwn.run(clock() - openMs);
      own.restore();
      for (const agent of remotes.keys()) kinds.settle(agent, "remote");
      // Texts that waited when the last service ended.
      for (const agent of remotes.keys()) if (rules.grantOf(agent)) blocked.set(agent, "");
      for (const { id } of devices.list()) if (own.agreed(id)) blocked.set(operatorAt(id), "");
    },

    // The link to a trusted machine works.
    up(machine: string) {
      const { fingerprint } = devices.list().find(item => item.id === machine)!;
      const peer: Peer = { fingerprint: fingerprint!, chats: new Map(), told: [], current: false, spoke: false, seen: null, listed: null, out: new Map(),
        refused: new Map(), held: new Set(), list: nothing(), state: nothing(), named: new Set(), returns: new Map(), due: false, planned: false };
      peers.set(machine, peer);
      // First, so that machine knows whose computer this is before it gets a text.
      own.up(machine, peer.fingerprint);
      plan(machine, peer);
    },

    // The link is gone, or the trust. What the chats there got is not known now.
    down(machine: string) {
      const peer = peers.get(machine);
      if (!peer) return;
      peers.delete(machine);
      own.down(machine);
      ownTasks?.down(machine);
      for (const { timer } of [peer.list, peer.state]) if (timer !== undefined) timers.clear(timer);
      together(() => {
        for (const entry of peer.chats.values()) entry.disconnect?.();
        placeAll();
        // What it listed is not known any more, also without a connected chat.
        changed();
      });
      for (const { id, state } of mine(machine, peer)) if (state === "sent") outcome(id, { state: "unknown", reason: reasons.lost });
    },

    // One frame of a trusted machine. False when it is none of these. freeze()
    // takes what it says about its own freeze.
    receive(machine: string, body: unknown, freeze: (enabled: boolean) => void) {
      if (isOwnFrame(body)) {
        const from = peers.get(machine);
        if (!from || !messages || closed || !own.admits(machine, body.op)) return true;
        if (body.op === "own_state") own.receive(machine, body);
        else {
          const parsed = ownFrame.safeParse(body);
          if (!parsed.success || parsed.data.op === "own_state") return true;
          if (parsed.data.op === "own_text") takeOwn(machine, from, parsed.data);
          else ownTasks?.receive(machine, parsed.data);
        }
        return true;
      }
      if (!isChatFrame(body)) return false;
      const peer = peers.get(machine);
      let admit = limits.get(machine);
      if (!admit) {
        const of = (op: ChatFrame["op"]) => limiter(framesPerMinute[op], clock);
        limits.set(machine, admit = { chat_list: of("chat_list"), chat_text: of("chat_text"), chat_state: of("chat_state") });
      }
      const parsed = admit[(body as { op: ChatFrame["op"] }).op]() ? chatFrame.safeParse(body) : null;
      // Before the link is known here nothing is taken. It is sent again.
      if (!parsed?.success || !peer || !messages || closed) return true;
      const frame = parsed.data;
      peer.spoke = true;
      if (frame.op === "chat_text") {
        take(machine, peer, frame);
        return true;
      }
      if (frame.op === "chat_list") {
        // A repeat says nothing new.
        if (frame.rev !== peer.listed) together(() => {
          roster(machine, peer, frame);
          changed();
        });
        flush(machine, peer, true);
        return true;
      }
      const news = !peer.current || frame.rev !== peer.seen;
      peer.seen = frame.rev;
      confirm(peer.list, frame.listed);
      // Its list was confirmed over a link that a new one replaced unnoticed.
      if (frame.ask && peer.list.content && frame.listed !== peer.list.rev && peer.list.timer === undefined) {
        peer.list.tries = 0;
        repeat(machine, peer, "list");
      }
      if (news) {
        peer.current = true;
        peer.out = new Map(frame.out.map(({ id, want }) => [id, want]));
        follow(machine, peer);
      }
      // After what it holds or takes back. The end of its freeze hands over the rest.
      freeze(frame.frozen);
      settle(machine, peer, frame);
      confirm(peer.state, frame.seen);
      if (news) changed();
      // A place there may be free again.
      else sync();
      if (frame.ask) flush(machine, peer, true);
      else plan(machine, peer);
      return true;
    },

    // What the chats of other machines say about themselves, by the key here.
    claims: (): [string, ShownClaims][] => [...peers.values()].flatMap(({ chats }) => [...chats.values()]
      .flatMap(({ key, claims }): [string, ShownClaims][] => claims ? [[key, { ...claims, wake: "none" }]] : [])),

    close() {
      closed = true;
      ownTasks?.close();
      own.close();
      stopListening();
      for (const { list, state } of peers.values()) for (const { timer } of [list, state]) if (timer !== undefined) timers.clear(timer);
      peers.clear();
    }
  };
}
export type MachineChats = ReturnType<typeof createMachineChats>;
