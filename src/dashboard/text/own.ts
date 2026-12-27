// "My own computer" (#64): two paired computers of one operator. He marks each on
// the page of the other one. While both marks hold, a chat that has a session at
// home gets one on the other computer as well, limits between roles count over
// the link in both directions, and his text crosses. Home decides about a chat: the
// other computer can only take away. Every other rule of a paired machine stays.
// What arrives here is still a claim, so each is bounded and can only ever make a
// supporting session of tier B. chats.ts carries the texts themselves.
import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { readsAsOperator, sessionPresets, type Agent, type Client, type Machine, type Role, type Tier, type WorkspaceView } from "../../../dashboard/src/contracts.js";
import { runs, timerEnd, type End } from "../../../dashboard/src/shared/session-end.js";
import { running } from "../../task-authority.js";
import type { OperatorConsole, TaskService } from "../../task-service.js";
import { NotSettled, type DeviceService } from "../devices/index.js";
import { longestHoldMs, type Timers } from "../messages/index.js";
import { chatKey, chatName, maxChats } from "./chat-frames.js";
import { limiter, pacer } from "./frames.js";
import { nameLength, ownFrame, ownFramesPerMinute, ownPace, type OwnFrame, type OwnState } from "./own-frames.js";
import type { TextRules } from "./rules.js";

// How often in an hour messages of the operator from another computer of his may lift a
// limit here: let the chains of agents start again, or wake a chat past the limits on
// wakes. null: without a limit.
export const restartLimits = { first: 15, most: 120 } as const;
const minuteMs = 60_000;
const hourMs = 60 * minuteMs;
// Nobody asks what a message lifted once it cannot wait any more. That is the longest
// time that the operator can set, and not the one of now: he can make it longer while
// the message waits, and what was forgotten by then would lift a limit again.
const keepLiftsMs = longestHoldMs + hourMs;
// Waits before a state is sent again that nobody confirmed. A computer that never
// answers has an older AgentRelay, so then it ends. Otherwise the last one repeats.
const again = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000];
// Changes in a minute by which another computer can give a chat more here. Each
// one ends approvals that were given before, so nobody may cause them without end.
// What takes something away uses one up as well, and never waits for one.
const changesPerMinute = 20;
// The longest session. The time never goes back while the service runs, but after a
// crash it can start before the time at which a session began. That one looks longer.
const longest = Math.max(...sessionPresets);
// Chats that one answer names. The history keeps all of it. See longest in actions/ledger.ts.
const mostNamed = 32;
// An end that moved less than this did not move: a frame needs time to arrive.
const driftMs = 30_000;

// What sessions/index.ts does for a session that another computer keeps.
export type MirroredSessions = {
  start(tx: OperatorConsole, request: { fingerprint: string; machine: string; name: string | null; role: Role; tier: Tier; ttlMs: number }): string;
  // null: no end, which is only for a store where takesNoEnd() is true.
  setEnd(session: string, expires: End): void;
  takesNoEnd(): boolean;
  setName(session: string, name: string | null): void;
  // For one that has just started.
  pause(session: string): void;
};
type Content = Pick<OwnState, "mark" | "yours" | "routes" | "work"> &
  { grants: (Omit<Grant, "left" | "noEnd"> & { expires: End })[] | null };
type Grant = NonNullable<OwnState["grants"]>[number];
type Link = {
  // The approved key at the time when the link came up.
  fingerprint: string;
  // Its last state over this link. applied: everything in it was done here.
  heard: OwnState | null; applied: boolean;
  // The last content sent, and the last one that it confirmed.
  sent: { content: string; rev: string; tries: number; timer?: unknown };
  confirmed: Content | null;
};
type Peer = { machine: string; mine: string; theirs: string; routes: string };
type Row = { key: string; machine: string; chat: string; session: string | null; tier: Tier; choice: Tier | null; home: Tier;
  paused: number; refused: number };
// What he set here for a chat that has no session here now.
type Aside = { key: string; machine: string; lowered: number; held: number };
// A chat whose session had less strict settings when the approval of its computer was lost
// than what was set aside for it before. tier and paused: of that session. loss: which loss.
type Differs = { key: string; machine: string; loss: string; name: string | null; tier: Tier; paused: number; lowered: number; held: number };
// The last choice for a chat of this computer, by its key. joined: the name it joined
// with. kept: 0 when he said otherwise for this key, which wins over its name.
type Kept = { key: string; session: string; name: string; joined: string | null; kept: number };

const token = () => randomUUID().replaceAll("-", "");
const plain = (name: string) => name.trim().toLowerCase();
const lower = (a: Tier, b: Tier): Tier => a < b ? a : b;
const article = (role: Role) => role === "orchestrator" ? `an ${role}` : `a ${role}`;

export function createOwnComputers({ db, devices, tasks, sessions, rules, sessionsOf, withoutEndOn, chatOf, isOwnChat, joinedAs, adopt, dropped, changed, clock, timers }: {
  db: DatabaseSync;
  devices: Pick<DeviceService, "list" | "proven" | "mark" | "marked" | "unmark" | "note" | "send">;
  tasks: Pick<TaskService, "batch" | "openOf">;
  sessions: MirroredSessions;
  rules: Pick<TextRules, "grantOf" | "grantOfKey">;
  // The sessions of the chats of a machine here, whoever started them.
  sessionsOf(machine: string): string[];
  // Every session without an end there, also one whose chat is not known after a crash.
  withoutEndOn(machine: string): string[];
  // The chat of another machine that has this session, whoever started it.
  chatOf(session: string): { machine: string; chat: string } | null;
  // Whether this session is of a chat that joined on this computer.
  isOwnChat(session: string): boolean;
  // The name that the chat with this key says it joined with. A claim.
  joinedAs(key: string): string | undefined;
  // Makes a session known as that chat of another machine. Repeating it is fine.
  adopt(session: string, machine: string, chat: string): void;
  // Closes the connections of sessions that ended.
  dropped(): void;
  // Something that the rules, waiting texts or the view depend on has changed.
  changed(): void;
  clock: () => number;
  timers: Timers;
}) {
  // peers: computers where both marks were seen, mine and theirs, with the limits
  // that it told last. chats: sessions here that home keeps. tier: what was set here
  // last. choice: what the operator set here instead. refused: he revoked it here.
  // aside: he lowered it to tier A here, or paused it, and it has no session here now.
  // differs: what he can choose when he approves the same key again. A row is only good for
  // the loss and the row of aside that it was written with. So the database itself drops it with
  // any write of that row, and when the approval or the key of the machine changes in any way.
  // That also holds while an earlier build of AgentRelay writes, which does not know the table.
  // kept: chats of this computer that no other one is told of, by their keys, so that
  // the choice is still known when such a chat gets a new session. lifts: messages from
  // there that lifted a limit, and when last. woke: it cannot wake past a limit again.
  // heard: when home last said what holds there, while it has a chat here without an end.
  db.exec(`CREATE TABLE IF NOT EXISTS dash_own_peers (machine TEXT PRIMARY KEY, mine TEXT NOT NULL, theirs TEXT NOT NULL, routes TEXT NOT NULL) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS dash_own_chats (key TEXT PRIMARY KEY, machine TEXT NOT NULL, chat TEXT NOT NULL, session TEXT UNIQUE, tier TEXT NOT NULL,
      choice TEXT, home TEXT NOT NULL, paused INTEGER NOT NULL, refused INTEGER NOT NULL) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS dash_own_aside (key TEXT PRIMARY KEY, machine TEXT NOT NULL, lowered INTEGER NOT NULL, held INTEGER NOT NULL) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS dash_own_differs (key TEXT PRIMARY KEY, machine TEXT NOT NULL, loss TEXT NOT NULL, name TEXT, tier TEXT NOT NULL, paused INTEGER NOT NULL,
      lowered INTEGER NOT NULL, held INTEGER NOT NULL) WITHOUT ROWID;
    CREATE TRIGGER IF NOT EXISTS dash_own_differs_dropped AFTER DELETE ON dash_own_aside BEGIN DELETE FROM dash_own_differs WHERE key = OLD.key; END;
    CREATE TRIGGER IF NOT EXISTS dash_own_differs_changed AFTER UPDATE ON dash_own_aside BEGIN DELETE FROM dash_own_differs WHERE key IN (OLD.key, NEW.key); END;
    CREATE TRIGGER IF NOT EXISTS dash_own_differs_replaced AFTER INSERT ON dash_own_aside BEGIN DELETE FROM dash_own_differs WHERE key = NEW.key; END;
    CREATE TRIGGER IF NOT EXISTS dash_own_differs_decided AFTER UPDATE ON dash_device_machines
      WHEN NOT (OLD.trust = 'changed' AND NEW.trust = 'changed' AND OLD.fingerprint = NEW.fingerprint)
      BEGIN DELETE FROM dash_own_differs WHERE machine = OLD.machine; END;
    CREATE TRIGGER IF NOT EXISTS dash_own_differs_forgotten AFTER DELETE ON dash_device_machines BEGIN DELETE FROM dash_own_differs WHERE machine = OLD.machine; END;
    CREATE TABLE IF NOT EXISTS dash_own_kept_keys (key TEXT PRIMARY KEY, session TEXT NOT NULL, name TEXT NOT NULL, joined TEXT, kept INTEGER NOT NULL) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS dash_own_lifts (message TEXT PRIMARY KEY, at INTEGER NOT NULL, woke INTEGER NOT NULL) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS dash_own_heard (machine TEXT PRIMARY KEY, at INTEGER NOT NULL) WITHOUT ROWID;
    CREATE TRIGGER IF NOT EXISTS dash_own_heard_dropped AFTER DELETE ON dash_own_chats
      WHEN NOT EXISTS (SELECT 1 FROM dash_own_chats WHERE machine = OLD.machine)
      BEGIN DELETE FROM dash_own_heard WHERE machine = OLD.machine; END;
    CREATE TABLE IF NOT EXISTS dash_own_settings (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), restarts INTEGER);`);
  db.prepare("INSERT OR IGNORE INTO dash_own_settings VALUES (1, ?)").run(restartLimits.first);
  const allPeers = db.prepare("SELECT * FROM dash_own_peers ORDER BY machine");
  const addPeer = db.prepare("INSERT OR REPLACE INTO dash_own_peers VALUES (?, ?, ?, '[]')");
  const setRoutes = db.prepare("UPDATE dash_own_peers SET routes = ? WHERE machine = ?");
  const dropPeer = db.prepare("DELETE FROM dash_own_peers WHERE machine = ?");
  const allRows = db.prepare("SELECT * FROM dash_own_chats ORDER BY key");
  const saveRow = db.prepare("INSERT OR REPLACE INTO dash_own_chats VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const dropRow = db.prepare("DELETE FROM dash_own_chats WHERE key = ?");
  const forgetChats = db.prepare("DELETE FROM dash_own_chats WHERE machine = ? AND refused = 0");
  const allKept = db.prepare("SELECT * FROM dash_own_kept_keys");
  const addKept = db.prepare("INSERT OR REPLACE INTO dash_own_kept_keys VALUES (?, ?, ?, ?, ?)");
  const dropKept = db.prepare("DELETE FROM dash_own_kept_keys WHERE key = ?");
  const forgetAll = ["dash_own_chats", "dash_own_aside"].map(table => db.prepare(`DELETE FROM ${table} WHERE machine = ?`));
  const allAside = db.prepare("SELECT * FROM dash_own_aside");
  const addAside = db.prepare("INSERT OR REPLACE INTO dash_own_aside VALUES (?, ?, ?, ?)");
  const dropAside = db.prepare("DELETE FROM dash_own_aside WHERE key = ?");
  const differsOn = db.prepare("SELECT * FROM dash_own_differs WHERE machine = ? ORDER BY name, key");
  const addDiffers = db.prepare("INSERT OR REPLACE INTO dash_own_differs VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  const keyOf = db.prepare("SELECT g.fingerprint, g.tier, g.expires, s.name FROM task_grants AS g LEFT JOIN dash_sessions AS s USING (session) WHERE session = ?");
  const pausedHere = db.prepare("SELECT 1 FROM dash_sessions WHERE session = ? AND paused = 1");
  const setting = db.prepare("SELECT restarts FROM dash_own_settings");
  const setSetting = db.prepare("UPDATE dash_own_settings SET restarts = ?");
  const forgetLifts = db.prepare("DELETE FROM dash_own_lifts WHERE at <= ?");
  const liftsSince = db.prepare("SELECT message, at FROM dash_own_lifts WHERE at > ? ORDER BY at, length(message), message");
  const wokeOf = db.prepare("SELECT 1 FROM dash_own_lifts WHERE message = ? AND woke = 1");
  const allWoken = db.prepare("SELECT message FROM dash_own_lifts WHERE woke = 1");
  const addLift = db.prepare("INSERT INTO dash_own_lifts VALUES (?, ?, ?) ON CONFLICT(message) DO UPDATE SET at = excluded.at, woke = max(woke, excluded.woke)");
  const forgetWoke = db.prepare("UPDATE dash_own_lifts SET woke = 0 WHERE message = ?");
  const endless = db.prepare(`SELECT c.machine, c.session, s.name, h.at FROM dash_own_chats AS c JOIN task_grants AS g USING (session)
    LEFT JOIN dash_sessions AS s USING (session) LEFT JOIN dash_own_heard AS h ON h.machine = c.machine WHERE g.expires IS NULL ORDER BY c.key`);
  const setHeard = db.prepare("INSERT OR REPLACE INTO dash_own_heard VALUES (?, ?)");
  // In the order in which the sessions began, so a new one never displaces another.
  const grants = db.prepare(`SELECT g.session, g.role, g.tier, g.expires, s.name, s.paused FROM task_grants AS g LEFT JOIN dash_sessions AS s USING (session)
    ORDER BY NOT ${running("g.expires")}, g.rowid`);
  const routes = db.prepare("SELECT sender AS \"from\", recipient AS \"to\", tier FROM task_routes ORDER BY sender, recipient");

  // The stored rows, asked for with each text and each view, so they are read only
  // after a change. stored() makes one, and reads them again also when it failed.
  type Facts = { peers: ReadonlyMap<string, Peer & { rules: OwnState["routes"] }>; rows: Row[]; bySession: ReadonlyMap<string | null, Row>; kept: Kept[]; aside: ReadonlyMap<string, Aside>; keptSessions: ReadonlySet<string>; restarts: number | null };
  let read: Facts | null = null;
  function facts(): Facts {
    if (read) return read;
    const rows = allRows.all() as Row[];
    const kept = allKept.all() as Kept[];
    return read = { peers: new Map((allPeers.all() as Peer[]).map(peer => [peer.machine, { ...peer, rules: JSON.parse(peer.routes) as OwnState["routes"] }])),
      rows, aside: new Map((allAside.all() as Aside[]).map(row => [row.key, row])), bySession: new Map(rows.map(row => [row.session, row])), kept, keptSessions: new Set(kept.filter(row => row.kept).map(row => row.session)), restarts: setting.get()!.restarts as number | null };
  }
  const rowOf = (session: string) => facts().bySession.get(session);
  // He set tier A here himself for a session that home keeps. A tier that is another one than
  // at the last look is his choice too. The rules of transfers and the page both ask this.
  const loweredHere = (session: string, row: Row) => {
    const now = rules.grantOf(session)?.tier;
    return (now === row.tier ? row.choice : now) === "A";
  };
  const isKept = (session: string) => facts().keptSessions.has(session);
  // Whether a chat without a session was kept: by the last choice for its own key, or by
  // that for a chat with the name it joined with, because a new conversation has a new key.
  function wasKept(key: string, joined: string | undefined) {
    const { kept } = facts();
    const own = kept.find(row => row.key === key);
    return own ? own.kept === 1 : joined !== undefined && kept.some(row => row.kept && [row.name, row.joined].includes(plain(joined)));
  }
  // Inside a transaction that may still be undone, so nothing is kept until it is over.
  function unsettled() {
    read = null;
    queueMicrotask(() => { read = null; });
  }
  function stored<T>(work: (tx: OperatorConsole) => T): T {
    try { return tasks.batch(work); } finally { read = null; }
  }

  // When each message last lifted a limit, oldest first. Every view asks, and only lift()
  // writes. Read again when the clock is before the time it was read: some that had left the
  // hour by then are in it again.
  let lifted: { readAt: number; uses: { message: string; at: number }[] } | null = null;
  function usesNow() {
    const now = clock();
    if (!lifted || now < lifted.readAt) {
      lifted = { readAt: now, uses: liftsSince.all(now - hourMs).map(row => ({ message: String(row.message), at: Number(row.at) })) };
    }
    return lifted.uses.filter(({ at }) => at > now - hourMs);
  }
  // When a message that lifted nothing in this hour may lift a limit again. null: now.
  function roomAt() {
    const most = facts().restarts;
    if (most === null) return null;
    const uses = usesNow();
    return uses.length < most ? null : uses[uses.length - most]!.at + hourMs;
  }
  // Tells everybody when there is room again: messages may wait for that.
  let roomTimer: unknown;
  function watchRoom() {
    if (roomTimer !== undefined) timers.clear(roomTimer);
    roomTimer = undefined;
    const at = closed ? null : roomAt();
    if (at !== null) roomTimer = timers.set(() => {
      roomTimer = undefined;
      watchRoom();
      changed();
    }, Math.max(1, at - clock()));
  }
  // One message is counted once in an hour, whatever it lifts. Its place holds only while
  // it is among as many of the newest as the number allows now, which may be lower than then.
  const hasWoken = (message: string) => wokeOf.get(message) !== undefined;
  function mayLift(message: string, wakes: boolean) {
    if (wakes && hasWoken(message)) return false;
    const most = facts().restarts;
    if (most === null) return true;
    const uses = usesNow();
    const place = uses.findIndex(use => use.message === message);
    return (place < 0 ? uses.length + 1 : uses.length - place) <= most;
  }

  const links = new Map<string, Link>();
  // These outlast a link, so that a new one does not start a new minute.
  const limits = new Map<string, { frames: Record<OwnFrame["op"], () => boolean>; changes: () => boolean; sooner: () => boolean; pace: ReturnType<typeof pacer> }>();
  let closed = false;
  let busy = false;

  function limitsOf(machine: string) {
    let found = limits.get(machine);
    if (!found) {
      const of = (op: OwnFrame["op"]) => limiter(ownFramesPerMinute[op], clock);
      found = { frames: { own_state: of("own_state"), own_text: of("own_text"), own_task: of("own_task"), own_answer: of("own_answer") },
        changes: limiter(changesPerMinute, clock), sooner: limiter(maxChats, clock), pace: pacer(ownPace.atOnce, ownPace.everyMs, clock) };
      limits.set(machine, found);
    }
    return found;
  }
  const nameOf = (machine: string) => devices.list().find(item => item.id === machine)?.name ?? "another computer";

  // ---- Whose computer it is

  // Both marks were seen, and nobody took one back since. The link may be down.
  function agreed(machine: string) {
    const peer = facts().peers.get(machine);
    return peer && peer.mine === devices.mark(machine) ? peer : null;
  }
  // The same, and the other computer said over the link of now that it has both.
  function matches(machine: string) {
    const peer = agreed(machine);
    const heard = links.get(machine)?.heard;
    return !!peer && heard?.mark === peer.theirs && heard.yours === peer.mine;
  }
  // And it said what holds there now, so what else it sends counts.
  const hears = (machine: string) => matches(machine) && links.get(machine)!.heard!.grants !== null;
  // It has confirmed that as well, so it takes what this one sends.
  function counts(machine: string) {
    const confirmed = links.get(machine)?.confirmed;
    const peer = agreed(machine);
    return hears(machine) && confirmed?.mark === peer!.mine && confirmed.yours === peer!.theirs && confirmed.grants !== null;
  }
  // Whether its home lists this chat as a builder whose working session still runs.
  function buildsAt(machine: string, chat: string) {
    const grant = links.get(machine)?.heard?.grants?.find(item => item.chat === chat);
    return !!grant && grant.role === "builder" && grant.left > 0;
  }
  // What that computer says now that a chat of this one has to do there.
  function workThere(machine: string, session: string) {
    if (!hears(machine)) return null;
    const chat = chatName(session, machine);
    return links.get(machine)!.heard!.work?.find(item => item.chat === chat) ?? null;
  }
  // Whether that computer knows of this session by now, if it is told of it at all.
  function told(machine: string, session: string) {
    const link = links.get(machine);
    if (!link?.sent.content) return true;
    const chat = chatName(session, machine);
    const has = (content: Content | null) => !!content?.grants?.some(item => item.chat === chat);
    return has(link.confirmed) || !has(JSON.parse(link.sent.content) as Content);
  }

  // ---- What this computer says

  // Without control and format characters, or the whole frame would be refused.
  const shownName = (name: unknown) => String(name ?? "").replace(/\p{C}/gu, "").slice(0, nameLength).replace(/\p{C}/gu, "").trim() || null;
  function contentFor(machine: string): Content {
    const holds = matches(machine);
    return { mark: devices.mark(machine), yours: links.get(machine)?.heard?.mark ?? null, grants: !holds ? null : grantsFor(machine),
      routes: !holds ? [] : routes.all() as OwnState["routes"], work: !holds ? [] : workFor(machine) };
  }
  function grantsFor(machine: string): NonNullable<Content["grants"]> {
    const now = clock();
    return grants.all(now).filter(row => isOwnChat(String(row.session)) && !isKept(String(row.session))).slice(0, maxChats)
        .map(row => ({ chat: chatName(String(row.session), machine), name: shownName(row.name), role: row.role as Role, tier: row.tier as Tier,
          expires: runs(row.expires as End, now) ? row.expires as End : 0, paused: row.paused === 1 }));
  }
  // What chats of that computer have to do here, for its page and for those chats. Only
  // those with something to say, so most changes here cause no frame.
  function workFor(machine: string): NonNullable<OwnState["work"]> {
    const here = sessionsOf(machine).flatMap(session => {
      const grant = rules.grantOf(session), of = chatOf(session);
      return grant && of ? [{ session, chat: of.chat, primary: grant.leads === 1 && grant.role === "builder" }] : [];
    });
    if (!here.length) return [];
    const open = tasks.openOf(here.map(({ session }) => session));
    return here.map(({ session, chat, primary }) => ({ chat, ...open.get(session) ?? { tasks: 0, running: 0 }, primary,
      paused: pausedHere.get(session) !== undefined })).filter(item => item.tasks || item.primary || item.paused).slice(0, maxChats);
  }
  function say(machine: string, link: Link, ask: boolean) {
    const { rev, content } = link.sent;
    limitsOf(machine).pace.left();
    const { grants, ...rest } = JSON.parse(content) as Content;
    const now = clock();
    devices.send(machine, { op: "own_state", v: 1, rev, seen: link.applied ? link.heard!.rev : null, ask, ...rest,
      grants: grants && grants.map(({ expires, ...grant }) => ({ ...grant, left: Math.min(longest, Math.max(0, timerEnd(expires) - now)), ...expires === null && { noEnd: true as const } })) } satisfies OwnState);
  }
  function later(machine: string, link: Link, ms: number, run: () => void) {
    if (link.sent.timer !== undefined) timers.clear(link.sent.timer);
    link.sent.timer = timers.set(() => {
      link.sent.timer = undefined;
      if (links.get(machine) === link && !closed) run();
    }, ms);
  }
  function repeat(machine: string, link: Link) {
    const wait = limitsOf(machine).pace.wait();
    if (!wait) say(machine, link, true);
    if (!wait && !link.heard && link.sent.tries >= again.length) return;
    later(machine, link, wait || again[Math.min(link.sent.tries++, again.length - 1)]!, () => repeat(machine, link));
  }
  // Nothing is said to a computer that is not marked and says nothing itself.
  function flush(machine: string, link: Link, asked: boolean) {
    const content = contentFor(machine);
    if (!content.mark && !link.heard && !link.sent.content) return;
    const text = JSON.stringify(content);
    if (text !== link.sent.content) {
      Object.assign(link.sent, { content: text, rev: token(), tries: 0 });
      repeat(machine, link);
    } else if (asked) {
      // An answer asks for none, or each frame would bring another one for ever.
      const wait = limitsOf(machine).pace.wait();
      if (!wait) say(machine, link, false);
      else if (link.sent.timer === undefined) later(machine, link, wait, () => flush(machine, link, true));
    }
  }

  // ---- What the other computer says

  const save = (row: Row) => {
    read = null;
    saveRow.run(row.key, row.machine, row.chat, row.session, row.tier, row.choice, row.home, row.paused, row.refused);
  };
  // Keeps what he set here for a chat whose session here ends, also for one that he started
  // himself. Call it before the revoke. Never a tier C: he confirms it again.
  // loss: the approval of its computer was lost, and what is stored for the chat counts as well.
  function setAside(machine: string, session: string, loss: string | null = null) {
    const grant = keyOf.get(session), row = rowOf(session);
    if (!grant) return;
    const before = loss ? facts().aside.get(String(grant.fingerprint)) : undefined;
    const lowered = (row && grant.tier === row.tier ? row.choice : grant.tier) === "A" || before?.lowered === 1;
    const paused = pausedHere.get(session) !== undefined, held = paused || before?.held === 1;
    // A session that has ended says nothing about now, and one that he revoked is over anyway.
    const differs = before && runs(grant.expires as End, clock()) && !revokedHere(before.key) &&
      ((before.lowered === 1 && grant.tier !== "A") || (before.held === 1 && !paused));
    read = null;
    // What he chose last counts.
    dropAside.run(grant.fingerprint!);
    if (lowered || held) addAside.run(grant.fingerprint!, machine, Number(lowered), Number(held));
    if (differs) addDiffers.run(before.key, machine, loss, shownName(grant.name), grant.tier!, Number(paused), before.lowered, before.held);
  }
  // What he can choose for the chats of this computer, and the version that his choice names.
  // Read each time, because the database drops rows by itself. While the approval counts there
  // is nothing to choose, so most views ask nothing.
  function differing(machine: string) {
    if (devices.proven(machine)) return null;
    const chats = differsOn.all(machine) as Differs[];
    return chats.length ? { chats, version: createHash("sha256").update(JSON.stringify(chats)).digest("hex") } : null;
  }
  const revokedHere = (key: string) => facts().rows.some(row => row.key === key && row.refused);
  const heldAside = (key: string) => facts().aside.get(key)?.held === 1 && !revokedHere(key);
  // Whether he had paused the chat with this key, so that a session that he starts for it now
  // ends that pause. A revoke ended it already. The page before the start and the history after it both ask this.
  function pausedBefore(key: string) {
    const last = rules.grantOfKey(key);
    return last ? pausedHere.get(last.session) !== undefined : heldAside(key);
  }
  // A revoke holds for the pairing that it was made under, and so does what is set aside. Without trust the operator
  // has to pair again, which only he can do, and that is a new start for its chats.
  function forgetUnpaired() {
    const machines = new Set([...facts().rows, ...facts().aside.values()].map(row => row.machine));
    if (!machines.size) return;
    const trust = new Map(devices.list().map(item => [item.id, item.trust]));
    for (const machine of machines) {
      if (!["paired", "changed"].includes(trust.get(machine) ?? "")) stored(() => { for (const forget of forgetAll) forget.run(machine); });
    }
  }

  // Ends what the mark gave to that computer, and the mark itself.
  function end(machine: string) {
    stored(tx => {
      const ids = [...new Set([...sessionsOf(machine), ...withoutEndOn(machine)])];
      for (const session of ids) setAside(machine, session);
      for (const session of ids) tx.run({ op: "revoke", session });
      forgetChats.run(machine);
      dropPeer.run(machine);
      devices.unmark(machine);
      devices.note(machine, `${nameOf(machine)} is not marked as your own computer there any more, so the mark ended here too.` +
        (ids.length ? ` ${ids.length} working ${ids.length === 1 ? "session" : "sessions"} of its chats ended.` : ""));
    });
    dropped();
  }

  function begin(machine: string, mine: string, theirs: string) {
    stored(() => {
      // Left over from an earlier mark. A chat that the operator revoked stays so.
      forgetChats.run(machine);
      addPeer.run(machine, mine, theirs);
      devices.note(machine, `${nameOf(machine)} and this computer are both marked as your own now.`);
    });
  }

  // Makes each session that home keeps known as that chat. After the transaction
  // that started it, and again at the start: a crash can come in between.
  function adoptAll() {
    for (const { session, machine, chat } of facts().rows) {
      if (session !== null && !chatOf(session) && rules.grantOf(session)) adopt(session, machine, chat);
    }
  }

  // Follows home. Returns false when something has to wait for the next minute.
  function apply(machine: string, link: Link, state: OwnState & { grants: Grant[] }) {
    const from = nameOf(machine);
    const { changes, sooner } = limitsOf(machine);
    let complete = true;
    // An old store here takes no such session. Then it has the longest time instead.
    const takesNoEnd = sessions.takesNoEnd();
    const may = () => {
      const free = changes();
      complete &&= free;
      return free;
    };
    stored(tx => {
      setRoutes.run(JSON.stringify(state.routes.map(({ from, to, tier }) => ({ from, to, tier }))), machine);
      const known = new Map(facts().rows.filter(row => row.machine === machine).map(row => [row.key, row]));
      const note = (name: string | null, what: string) => devices.note(machine, `${name ?? "A chat"}, from ${from}: ${what}`);
      const wanted = new Map(state.grants.map(grant => [chatKey(machine, link.fingerprint, grant.chat), grant]));
      for (const [key, row] of known) {
        // One that the operator revoked here is remembered, also while home does not
        // name it. Otherwise home could leave it out once to have it back.
        if (wanted.has(key) || row.refused) continue;
        // Its session at home is over for good, or it is kept there from now on.
        if (row.session !== null && rules.grantOf(row.session)) {
          // Home can name it again: a full list leaves chats out too.
          setAside(machine, row.session);
          changes();
          tx.run({ op: "revoke", session: row.session });
          note(null, "its working session ended here, because it ended there.");
        }
        dropRow.run(key);
      }
      for (const [key, grant] of wanted) {
        const { chat, role, left } = grant, noEnd = grant.noEnd === true && takesNoEnd;
        const refusedName = grant.name !== null && readsAsOperator(grant.name);
        const name = refusedName ? null : grant.name;
        const row = known.get(key);
        if (row?.refused) continue;
        // None yet, or one that ended with something else than a revoke of the operator.
        if (!row?.session || !rules.grantOf(row.session)) {
          const byHand = rules.grantOfKey(key);
          // The operator here started one himself. It is his while it lasts.
          if (left < 1_000 || (byHand && runs(byHand.expires, tx.now)) || !may()) continue;
          if (byHand) setAside(machine, byHand.session);
          const aside = facts().aside.get(key);
          const tier = lower(grant.tier, aside?.lowered ? "A" : "B");
          const session = sessions.start(tx, { fingerprint: key, machine, name, role, tier, ttlMs: left });
          if (noEnd) sessions.setEnd(session, null);
          if (aside?.held) sessions.pause(session);
          if (aside) dropAside.run(key);
          save({ key, machine, chat, session, tier, choice: aside?.lowered ? "A" : null, home: grant.tier, paused: Number(grant.paused), refused: 0 });
          note(name, `it has a working session here now, as supporting ${role}, tier ${tier}.${aside?.held ? " You had paused it here, so it is paused." : ""}${refusedName ? " Its name there is not used, because it could be read as the operator." : ""}`);
          continue;
        }
        const { session } = row;
        const here = rules.grantOf(session)!;
        const next: Row = { ...row, home: grant.tier, paused: Number(grant.paused) };
        const ended = !runs(here.expires, tx.now);
        // Its end was taken away just now.
        let endGone = false;
        if (!left && !ended) {
          changes();
          sessions.setEnd(session, tx.now);
        }
        else if (left && (ended || noEnd !== (here.expires === null) || (!noEnd && Math.abs(timerEnd(here.expires) - tx.now - left) > driftMs))) {
          // An earlier end can move again and again, so also that has a limit: 16 in a
          // minute for all chats of that computer together, on top of the changes.
          const free = changes() || (!ended && !noEnd && timerEnd(here.expires) > tx.now + left && sooner());
          complete &&= free;
          if (free) {
            sessions.setEnd(session, noEnd ? null : tx.now + left);
            endGone = noEnd;
          }
        }
        // What the operator here chose since the last look.
        if (here.tier !== row.tier) next.choice = here.tier;
        if (here.role !== role && runs(rules.grantOf(session)!.expires, tx.now) && may()) {
          tx.run({ op: "role", session, role, primary: false });
          // Tier C never follows a session into another role.
          if (next.choice === "C") next.choice = null;
          note(name, `it is ${article(role)} now, as there.`);
        }
        // Tier C counts here only while home gives it. After that it is asked for again.
        if (next.choice === "C" && grant.tier !== "C") next.choice = null;
        // He confirmed tier C for a session with an end. Without one he confirms both here.
        if (next.choice === "C" && endGone) {
          next.choice = null;
          note(name, `it has no end on ${from} now, so tier C has to be confirmed here again.`);
        }
        const tier = lower(next.choice ?? "B", grant.tier);
        const now = rules.grantOf(session)!.tier;
        if (tier !== now && (changes() || tier < now)) {
          tx.run({ op: "tier", session, tier });
          note(name, `it works at tier ${tier} here now.`);
        } else complete &&= tier === now;
        next.tier = rules.grantOf(session)!.tier;
        sessions.setName(session, name);
        save(next);
      }
    });
    adoptAll();
    dropped();
    return complete;
  }

  // Home alone ends a session without an end, and it may never say so: he removed the trust
  // there, or that computer is gone. So one here lasts for the longest time after home was
  // heard last. When home speaks again and still keeps it, apply() gives it back.
  let homeTimer: unknown;
  // lost: the machine whose link just ended, after it was heard. That can be in the middle of
  // other work, so then only the timer ends one.
  function watchHomes(lost?: { heard: string | null }) {
    if (homeTimer !== undefined) timers.clear(homeTimer);
    homeTimer = undefined;
    if (closed) return;
    let next: number | null = clock() + minuteMs, ended = false;
    // A store that is locked or full stops nothing else. Then this looks again in a minute.
    try { ({ next, ended } = lookAtHomes(lost)); } catch {}
    // An hour at most, also because a timer may stand still while the computer sleeps.
    if (next !== null) homeTimer = timers.set(() => {
      homeTimer = undefined;
      watchHomes();
    }, Math.min(hourMs, Math.max(1, next - clock())));
    if (ended) changed();
  }
  // Returns when to look again, or null.
  function lookAtHomes(lost?: { heard: string | null }) {
    const rows = endless.all() as { machine: string; session: string; name: string | null; at: number | null }[];
    if (!rows.length) return { next: null, ended: false };
    const now = clock();
    const over: typeof rows = [];
    let next = Infinity;
    for (const machine of new Set(rows.map(row => row.machine))) {
      const its = rows.filter(row => row.machine === machine);
      let at = its[0]!.at;
      const listens = hears(machine);
      // While it is heard, the time is stored once an hour, and once more when that ends.
      if (at === null || (listens && now - at >= hourMs) || (lost?.heard === machine && now - at < hourMs)) setHeard.run(machine, at = now);
      if (!lost && !listens && now - at >= longest) over.push(...its);
      else next = Math.min(next, at + (listens ? hourMs : longest));
    }
    if (over.length) {
      stored(tx => {
        for (const { machine, session, name } of over) {
          sessions.setEnd(session, tx.now);
          devices.note(machine, `${name ?? "A chat"}, from ${nameOf(machine)}: its working session here ended, because ${nameOf(machine)} was not heard for 7 days. ` +
            "It comes back when that computer is heard again and still keeps it.");
        }
      });
      dropped();
    }
    return { next: next < Infinity ? next : null, ended: over.length > 0 };
  }

  function hear(machine: string, link: Link, state: OwnState) {
    const before = agreed(machine);
    // Taken back there, or set again since: that one is another mark.
    if (before && state.mark !== before.theirs) end(machine);
    link.heard = state;
    link.applied = false;
    if (state.seen === link.sent.rev && link.sent.content) {
      if (link.sent.timer !== undefined) timers.clear(link.sent.timer);
      link.sent.timer = undefined;
      link.confirmed = JSON.parse(link.sent.content) as Content;
    }
    const mine = devices.mark(machine);
    if (mine !== null && state.mark !== null && state.yours === mine && !agreed(machine)) begin(machine, mine, state.mark);
    const { grants } = state;
    link.applied = grants !== null && hears(machine) ? apply(machine, link, { ...state, grants }) : true;
  }

  // Calls of changed() come back here through the services that follow it.
  function sync() {
    if (closed || busy) return;
    forgetUnpaired();
    for (const [machine, link] of links) flush(machine, link, false);
  }

  return {
    agreed: (machine: string) => agreed(machine) !== null, hears,
    // The numbers of both marks, for what holds only as long as these two do.
    marks(machine: string) { const peer = agreed(machine); return peer && { mine: peer.mine, theirs: peer.theirs }; },
    counts, told, sync,
    isKept,
    // At the start of the service, before anything arrives.
    restore() {
      // The task console takes a session away without the action here. Without a grant
      // for the session or its chat, a stored one was revoked. Those that went with a
      // mark or with trust are of a computer that is not agreed any more.
      for (const row of facts().rows) {
        if (row.session === null || rules.grantOf(row.session) || rules.grantOfKey(row.key) || !agreed(row.machine)) continue;
        stored(() => save({ ...row, session: null, choice: null, refused: 1 }));
      }
      adoptAll();
      watchRoom();
      watchHomes();
    },

    // The limit that another computer of the operator has for a text between these
    // two agents, one of which lives there. As told last, also while it is away.
    // The rule here and this one count together. See rules.ts.
    routeOf(machine: string, from: Role, to: Role): Tier | null {
      const peer = agreed(machine);
      return peer && (peer.rules.find(route => route.from === from && route.to === to)?.tier ?? null);
    },

    // ---- Tasks. See own-tasks.ts.
    // Who the chat with this name is here: bound to the key of the link of now.
    keyOf(machine: string, chat: string) {
      const link = links.get(machine);
      return link ? chatKey(machine, link.fingerprint, chat) : null;
    },
    // What its home said last over this link about that chat.
    grantFrom: (machine: string, chat: string) => links.get(machine)?.heard?.grants?.find(grant => grant.chat === chat) ?? null,
    // Why this chat can ask nothing there now, or null.
    whyNotThere(machine: string, session: string): "not_own" | "away" | "older_service" | "not_ready" | "paused_there" | null {
      if (!agreed(machine)) return "not_own";
      const link = links.get(machine);
      if (!link || !counts(machine)) return "away";
      if (!link.heard!.work) return "older_service";
      const chat = chatName(session, machine);
      const now = grantsFor(machine).find(item => item.chat === chat), there = link.confirmed!.grants!.find(item => item.chat === chat);
      // A change here that has not arrived could take away what the chat asks for.
      if (!now || !there || now.role !== there.role || now.tier !== there.tier || now.paused !== there.paused) return "not_ready";
      return link.heard!.work.find(item => item.chat === chat)?.paused ? "paused_there" : null;
    },
    // Whether a task may be given to this chat of another computer now. Null: that
    // computer is not one of the operator's.
    tasksTo(session: string): { name: string; ready: true | "older" | "away" | "unlisted" } | null {
      const { machine, chat } = chatOf(session) ?? {};
      if (!machine || !chat || !agreed(machine)) return null;
      return { name: nameOf(machine), ready: !counts(machine) ? "away" : !links.get(machine)!.heard!.work ? "older" : buildsAt(machine, chat) ? true : "unlisted" };
    },
    // Whether any other computer is the operator's now.
    any: () => [...facts().peers.keys()].some(machine => agreed(machine)),
    peers: () => [...facts().peers.keys()].filter(machine => agreed(machine)).map(machine => ({ id: machine, name: nameOf(machine) })),
    workThere,

    // One more frame of that computer in this minute.
    admits: (machine: string, op: OwnFrame["op"]) => limitsOf(machine).frames[op](),
    receive(machine: string, body: unknown) {
      const link = links.get(machine);
      if (!link || closed) return;
      const parsed = ownFrame.safeParse(body);
      if (!parsed.success || parsed.data.op !== "own_state") return;
      const state = parsed.data;
      // A repeat says nothing new, unless not all of it could be done.
      const news = state.rev !== link.heard?.rev || state.seen !== link.heard.seen || !link.applied;
      if (news) {
        busy = true;
        try { hear(machine, link, state); } finally { busy = false; }
        watchHomes();
      }
      flush(machine, link, state.ask);
      if (news) changed();
    },

    up(machine: string, fingerprint: string) {
      links.set(machine, { fingerprint, heard: null, applied: false, sent: { content: "", rev: token(), tries: 0 }, confirmed: null });
      flush(machine, links.get(machine)!, false);
    },
    down(machine: string) {
      const link = links.get(machine);
      if (link?.sent.timer !== undefined) timers.clear(link.sent.timer);
      const heard = hears(machine) ? machine : null;
      links.delete(machine);
      watchHomes({ heard });
    },

    // The first of these messages of the operator from another computer that may wake a
    // chat past a limit now, or null. Each one does so once.
    mayWake: (messages: readonly string[]) => messages.find(message => mayLift(message, true)) ?? null,
    // Whether it has done that already.
    hasWoken,
    // All of them, for a view.
    woken: () => new Set(allWoken.all().map(row => String(row.message))),
    // Lets this message lift a limit, and counts it. False when it may not. A later use
    // moves its time, so no hour ever has more uses than the limit.
    lift(message: string, by: "restart" | "wake") {
      if (!mayLift(message, by === "wake")) return false;
      lifted = null;
      forgetLifts.run(clock() - keepLiftsMs);
      addLift.run(message, clock(), Number(by === "wake"));
      watchRoom();
      return true;
    },
    // The program for that wake could not be started, so the message may wake once more.
    notWoken(message: string) { forgetWoke.run(message); },
    roomAt,

    // He removes the mark here, or the approval of that computer was lost, and these sessions
    // of its chats end with it. Inside the transaction that ends them. lost: he decided nothing.
    leave(machine: string, ids: string[], lost = false) {
      const loss = lost ? token() : null;
      for (const session of ids) setAside(machine, session, loss);
      unsettled();
      return ids;
    },
    // He approves the same key of that computer again and chose the settings of now, for the list
    // with this version. Inside the transaction of the approval, whose change of the machine
    // then ends the choice. It can only take away what an earlier session added to the settings
    // of now. Returns what to tell him.
    approved(machine: string, version: string) {
      const differs = differing(machine), { aside } = facts();
      if (differs?.version !== version) {
        throw new NotSettled(`The list of chats of ${nameOf(machine)} whose settings differ is no longer the one that you were shown. ` +
          "Nothing changed. Look at the machine and decide again.");
      }
      const told = differs.chats.map(({ key, name, tier, paused }) => {
        const lowered = aside.get(key)?.lowered && tier === "A" ? 1 : 0, held = aside.get(key)?.held && paused ? 1 : 0;
        dropAside.run(key);
        if (lowered || held) addAside.run(key, machine, lowered, held);
        return `${name ?? "a chat without a name"} (${lowered ? "tier A" : "tier B at most"}, ${held ? "paused" : "not paused"})`;
      });
      unsettled();
      const more = told.length - mostNamed;
      return ` You chose the current settings for ${told.length} ${told.length === 1 ? "chat" : "chats"}, and the stricter ones from before were dropped: ` +
        `${told.slice(0, mostNamed).join(", ")}${more > 0 ? ` and ${more} more` : ""}.`;
    },
    // For the operator's actions, inside their transaction.
    setRestarts(perHour: number | null) {
      setSetting.run(perHour);
      unsettled();
      queueMicrotask(watchRoom);
    },
    // A new session of a chat that joined here. Without a choice the last one goes on.
    // Returns whether the chat is kept on this computer.
    keep({ session, key, name, keepHere }: { session: string; key: string; name: string; keepHere?: boolean }) {
      const joined = joinedAs(key);
      const before = wasKept(key, joined);
      const keep = keepHere ?? before;
      // An earlier "no" for this key goes on as well, or the name would win next time.
      const said = facts().kept.some(row => row.key === key);
      // Only for this key. Anybody can say the name of a chat that is kept.
      dropKept.run(key);
      if (keep || said || before) addKept.run(key, session, plain(name), joined === undefined ? null : plain(joined), Number(keep));
      unsettled();
      return keep;
    },
    pausedBefore,
    // The operator revokes this session. When it is of a chat on another computer, that
    // chat gets none again from its home, whoever started this one and whether or not
    // the marks count now. Other ends of a session are no such decision.
    // He also removes one whose session is over, for example because its home ended it. That
    // chat stays out as well, unless another session of it runs here: that one is on the list,
    // and he has decided nothing about it. One that is over would come back when its home extends it.
    refuse(session: string) {
      const of = chatOf(session), grant = keyOf.get(session) ?? db.prepare("SELECT p.fingerprint, COALESCE(s.tier, 'A') AS tier FROM task_principals AS p LEFT JOIN dash_past_sessions AS s USING (session) WHERE session = ?").get(session);
      if (!of || !grant) return;
      const now = rules.grantOfKey(String(grant.fingerprint));
      if (now && now.session !== session && runs(now.expires, clock())) return;
      const tier = grant.tier as Tier;
      save({ key: String(grant.fingerprint), machine: of.machine, chat: of.chat, session: null, tier, choice: null, home: tier, paused: 0, refused: 1 });
      unsettled();
    },
    // Home decides about this session: its role and end, and the most of its tier. lowered: he set tier A here himself, so it is
    // no word of home, whatever home says since.
    homeOf(session: string): { name: string; machine: string; tier: Tier; lowered: boolean } | null {
      const row = rowOf(session);
      return row ? { name: nameOf(row.machine), machine: row.machine, tier: row.home, lowered: loweredHere(session, row) } : null;
    },
    // He set this tier here, inside the transaction of that. apply() sees a choice only by a tier that is another one than before,
    // and that misses a tier A for a chat that has tier A at home already.
    chose(session: string, tier: Tier) {
      const row = rowOf(session);
      if (!row) return;
      save({ ...row, tier, choice: tier });
      unsettled();
    },

    // For the view.
    machine(id: string): Machine["own"] {
      const heard = links.get(id)?.heard;
      const differs = differing(id);
      const chats = differs?.chats.map(({ name, tier, paused, lowered, held }) =>
        ({ name, before: { tierA: lowered === 1, paused: held === 1 }, now: { tier, paused: paused === 1 } }));
      return { here: devices.marked(id), agreed: agreed(id) !== null, there: heard ? heard.mark !== null : null, counts: hears(id),
        ...counts(id) && { tasks: !!heard!.work }, ...differs && chats && { differing: { version: differs.version, chats } } };
    },
    agent(session: string): Pick<Agent, "home" | "keptHere" | "worksAt" | "takesTasks"> {
      const row = rowOf(session);
      const worksAt = row || !isOwnChat(session) ? [] : [...links.keys()].flatMap(machine => {
        const work = workThere(machine, session);
        return work ? [{ machine, tasks: work.tasks, running: work.running, primary: work.primary, paused: work.paused }] : [];
      });
      const of = chatOf(session);
      const idle = of && counts(of.machine) && rules.grantOf(session) && !buildsAt(of.machine, of.chat);
      return { ...idle && { takesTasks: false as const }, ...row && { home: { tier: row.home, paused: row.paused === 1, ...loweredHere(session, row) && { lowered: true as const } } }, ...isKept(session) && { keptHere: true as const },
        ...worksAt.length && { worksAt } };
    },
    // For a client, which has no session. remote: it joined on another computer.
    client: (key: string, joined: string | undefined, remote: boolean): Pick<Client, "keptBefore" | "pausedBefore"> =>
      ({ ...!remote && wasKept(key, joined) && { keptBefore: true as const }, ...pausedBefore(key) && { pausedBefore: true as const } }),
    view: (): NonNullable<WorkspaceView["own"]> => ({ restarts: facts().restarts, mostRestarts: restartLimits.most, roomAt: roomAt(),
      routes: [...facts().peers.keys()].flatMap(machine => (agreed(machine)?.rules ?? []).map(route => ({ machine, ...route }))) }),

    close() {
      closed = true;
      watchRoom();
      watchHomes();
      for (const { sent } of links.values()) if (sent.timer !== undefined) timers.clear(sent.timer);
      links.clear();
    }
  };
}
export type OwnComputers = ReturnType<typeof createOwnComputers>;
