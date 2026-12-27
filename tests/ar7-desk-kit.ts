// The desk for transfers on a made-up computer in a folder of its own: the real store, the real
// checks and child processes. Doubles: the clock, who the chats are, and the other computer.
import "./no-client.js";
import "./no-store.js";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { FolderUsers, Role, Tier } from "../dashboard/src/contracts.js";
import type { TransferSize } from "../dashboard/src/shared/transfer.js";
import { createDesk, type DecidedTransfer, type Denied, type DeskOptions } from "../src/dashboard/transfer/desk.js";
import { openTransferLimit } from "../src/dashboard/transfer/limit.js";
import { openNews } from "../src/dashboard/transfer/news.js";
import { createReader, type Reader } from "../src/dashboard/transfer/reader.js";
import { TaskService } from "../src/task-service.js";
import { computer, ownFolder } from "./ar7-kit.js";

export const every: FolderUsers = { kind: "every" };
export const only = (...roles: Role[]): FolderUsers => ({ kind: "named", roles, agents: [] });
export const denied = (answer: unknown) => {
  assert.ok(answer && typeof answer === "object" && "words" in answer, `not refused: ${JSON.stringify(answer)}`);
  return (answer as Denied).code;
};
export const minute = 60_000;

// withNews: the desk also stores the lines for its chats.
export function world(t: TestContext, withNews = false) {
  const root = ownFolder(t), made = computer(t, root), file = join(root, "tasks.sqlite");
  let db = new DatabaseSync(file), now = 1_000_000;
  let tasks = new TaskService(db, () => now);
  // The working sessions are real rows, because old requests are kept as long as their session is.
  const session = (key: string, role: Role) => String(tasks.operator({ op: "grant", fingerprint: key.padEnd(32, "0"), role, ttlMs: 7_200_000 }).session);
  const sable = session("a", "builder"), moss = session("b", "builder"), iris = session("c", "reviewer"), heron = session("d", "reviewer"), wren = session("e", "reviewer");
  const roles = new Map<string, Role>([[sable, "builder"], [moss, "builder"], [iris, "reviewer"]]);
  const readers = new Map<string, { role: Role; key: string; machine: string }>([[heron, { role: "reviewer", key: "k1", machine: "laptop" }], [wren, { role: "reviewer", key: "k2", machine: "laptop" }]]);
  const held = new Map<string, "paused" | "frozen" | "other">(), primary = new Map<Role, string>([["reviewer", heron]]);
  const control = { tier: "B" as Tier | null, takes: true, ready: true, tells: true, received: null as string | null };
  const offers: TransferSize[] = [], sent: DecidedTransfer[] = [], told: [string, string][] = [];
  const reader = createReader({ places: made.places });
  // Which chat got which message, and from whom.
  const handed = new Map<string, { to: string; sender: string }>();
  let limit = openTransferLimit(db);
  let looks = 0;
  const news = { count: 0 };
  // The one timer of the desk. Only a test lets it ring.
  let alarm: { run: () => void; at: number } | null = null;
  // Another answer than the disk gave, for what cannot be made in a folder of a test.
  type Look = Awaited<ReturnType<Reader["look"]>>;
  type List = Awaited<ReturnType<Reader["list"]>>;
  const swapped: { look: ((answer: Look, what: Parameters<Reader["look"]>[0]) => Promise<Look>) | null; list: ((answer: List) => List) | null } = { look: null, list: null };
  const counted = <A extends unknown[], R>(work: (...given: A) => R) => (...given: A) => { looks++; return work(...given); };
  const options = (): DeskOptions => ({
    db, tasks, news: withNews ? openNews(db) : undefined, clock: () => now, machine: () => "studio", places: made.places,
    // No function that opens a file is handed over, and none is asked for.
    disk: new Proxy({
      look: counted(async (...given: Parameters<Reader["look"]>) => { const answer = await reader.look(...given); return swapped.look?.(answer, given[0]) ?? answer; }),
      list: counted(async (...given: Parameters<Reader["list"]>) => { const answer = await reader.list(...given); return swapped.list?.(answer) ?? answer; }),
       survey: counted(reader.survey) }, {
      get(target, name) { assert.ok(name in target, `the desk asked for ${String(name)}`); return target[name as keyof typeof target]; } }),
    people: {
      chat: id => roles.has(id) ? { session: id, role: roles.get(id)! } : null,
      held: id => held.get(id) ?? null,
      reader: id => readers.has(id) ? { session: id, ...readers.get(id)! } : null,
      holder: role => primary.get(role) ?? null,
      limit: () => control.tier
    },
    port: { offer: async (_, size) => { offers.push(size); return control.takes; }, ready: () => control.ready, make(transfer) { assert.ok(db.isTransaction); sent.push(transfer); } },
    tell: (id, _, words) => { if (control.tells) told.push([id, words]); return control.tells; },
    limit, heard: (session, message) => handed.get(message)?.to === session ? handed.get(message)!.sender : null,
    received: () => control.received, changed() { news.count++; },
    timers: { set(run, ms) { alarm = { run, at: now + ms }; return alarm; }, clear() { alarm = null; } }
  });
  let desk = createDesk(options());
  t.after(() => { desk.close(); db.close(); });
  const file1 = (path: string) => ({ kind: "file" as const, path });
  return {
    ...made, sable, moss, iris, heron, wren, roles, readers, held, primary, control, offers, sent, told, swapped, handed, news,
    get tasks() { return tasks; }, get limit() { return limit; },
    // What slice 4 does with a transfer that was made.
    read: reader.read,
    get desk() { return desk; }, get db() { return db; }, get looks() { return looks; }, get now() { return now; },
    pass(ms: number) { now += ms; desk.review(); },
    // Time passes and nothing happens but what the timer of the desk does when it is due.
    ring(ms: number) { now += ms; if (alarm && alarm.at <= now) alarm.run(); },
    ask: (from: string, what: string | object, to = heron, reason: string | null = null, message: string | null = null) =>
      desk.ask(from, { what: typeof what === "string" ? file1(what) : what, to: { kind: "agent", id: to }, reason, message }),
    questions: () => desk.view().transferQuestions,
    async approve(path: string, users: FolderUsers = every, secrets = true) {
      const seen = await desk.actions.look(path);
      assert.equal(typeof seen, "function", JSON.stringify(seen));
      (seen as () => void)();
      const look = desk.view().folderLook!;
      assert.equal(await desk.actions.beforeAdd(look.id, look.path), null);
      const id = desk.actions.add(look.id, look.path, users, now);
      assert.equal(typeof id, "string", JSON.stringify(id));
      if (!secrets) assert.equal(desk.actions.setSecrets(id as string, 1, false, now), null);
      return id as string;
    },
    // The yes and the start, as the action and its follow-up do it.
    async allow(id: string, add: string | null = null) {
      const before = await desk.actions.beforeAllow(id, add);
      if (before) return before;
      const version = desk.view().transferQuestions.find(row => row.id === id)?.version ?? 1, done = tasks.batch(() => desk.actions.allow(id, version, add, now));
      return "words" in done ? done : desk.actions.begin(id);
    },
    // In a database step, as the action runs it.
    refuse: (id: string, silence = false) => tasks.batch(() => desk.actions.refuse(id, silence, now)),
    restart() {
      desk.close();
      db.close();
      db = new DatabaseSync(file);
      tasks = new TaskService(db, () => now);
      limit = openTransferLimit(db);
      desk = createDesk(options());
    }
  };
}
export type World = ReturnType<typeof world>;
