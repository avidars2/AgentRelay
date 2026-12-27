// Two whole computers of one operator on this one, as far as transfers need them: real keys and TLS on
// loopback, the real desk, record, child processes and received folder, each with a store of its own. Doubles:
// the clocks, who the chats are, and the rules of the receiving side. ar7-assembled-kit.ts has the real ones.
import assert from "node:assert/strict";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";
import type { FolderUsers, Tier } from "../dashboard/src/contracts.js";
import type { TransferAsk } from "../dashboard/src/shared/transfer.js";
import { createDesk, type Desk, type People } from "../src/dashboard/transfer/desk.js";
import { openTransferLimit, type TransferLimits } from "../src/dashboard/transfer/limit.js";
import { createReader } from "../src/dashboard/transfer/reader.js";
import { createReceivedDesk, type ReceivedDesk } from "../src/dashboard/transfer/received-desk.js";
import { createReceived, type Received, type ReceivedOptions } from "../src/dashboard/transfer/received.js";
import { openNews, type News } from "../src/dashboard/transfer/news.js";
import { createRunning, type RunningOptions, type RunningTransfers } from "../src/dashboard/transfer/running.js";
import type { Host } from "../src/dashboard/transfer/talk.js";
import { TaskService } from "../src/task-service.js";
import { linked, station, until, type Station } from "./ar4-devices-kit.js";
import { computer, ownFolder } from "./ar7-kit.js";
import { nobody, receiver } from "./ar7-received-kit.js";
import { linkFrom } from "./ar7-talk-kit.js";

export const long = { timeout: 120_000 }, minute = 60_000, day = 86_400_000;
// A clock that a test moves, with the one timer that a part has.
function alarms(now: () => number) {
  const all = new Map<number, { run: () => void; at: number }>();
  let last = 0;
  return {
    all, set(run: () => void, ms: number) { all.set(++last, { run, at: now() + ms }); return last; }, clear(handle: unknown) { all.delete(handle as number); },
    due() { for (const [key, { run, at }] of [...all]) if (at <= now()) { all.delete(key); run(); } }
  };
}

export type SiteOptions = Pick<RunningOptions, "limits" | "talk" | "wire" | "pieces"> & { received?: Partial<ReceivedOptions>; news?: boolean };
export async function site(t: TestContext, name: string, more: SiteOptions = {}) {
  // Registered first, so nothing works any more when the folders go.
  let end = async () => {};
  t.after(() => end());
  const self = station(t, name), made = computer(t, ownFolder(t)), inbox = receiver(t), timers = alarms(() => self.clock.now);
  const { received: folder = {}, news: withNews = false, ...given } = more;
  // The other computer and the chat there that gets everything.
  const peer = { machine: "", chat: crypto.randomUUID(), key: "k1", names: {} as Record<string, string> };
  const control = {
    tier: "B" as Tier | null, held: null as ReturnType<People["held"]>, chat: true, counts: true,
    takes: null as ReturnType<Host["takes"]>, may: null as ReturnType<Host["may"]>,
    // Before each piece that is sent, and after each word of the rules on the side that receives.
    before: (_piece: Buffer, _at: number): void | Promise<void> => {}, asked: (_again: boolean): void => {}, free: (_machine: string): void => {},
    // Before a sent folder is listed again.
    listing: (): void | Promise<void> => {},
    // Another answer of the received folder.
    finish: null as Received["finish"] | null
  };
  // Which files were read, and what the desk and this told the page.
  const read: string[] = [], seen = { changed: 0, progress: 0, lists: 0 };
  let sable = "", tasks!: TaskService, received!: Received, desk!: Desk, running!: RunningTransfers, limit!: TransferLimits, folderDesk!: ReceivedDesk, news: News | undefined;
  const reader = createReader({ places: made.places });
  self.prepare = (db: DatabaseSync) => {
    tasks = new TaskService(db, () => self.clock.now);
    sable ||= String(tasks.operator({ op: "grant", fingerprint: "a".repeat(32), role: "builder", ttlMs: 7_200_000 }).session);
    received = createReceived({ db, places: inbox.places, nearby: () => nobody, clock: () => self.clock.now, program: new URL("./ar7-received-child.js", import.meta.url), ...folder });
  };
  function build() {
    self.create();
    const { db } = self, finish = received.finish;
    received.finish = (...what) => (control.finish ?? finish)(...what);
    limit = openTransferLimit(db);
    news = withNews ? openNews(db) : undefined;
    running = createRunning({
      limit, news, db, tasks, clock: () => self.clock.now, machine: () => self.id, devices: self.devices, received, timers, ways: () => desk.ways,
      disk: {
        list: async (...what) => { seen.lists++; await control.listing(); return reader.list(...what); },
        read: (files, take, signal, ended) => reader.read(files, async (piece, at) => {
          await control.before(piece, at);
          if (!signal?.aborted) await take(piece, at);
        }, signal, async (file, at) => { read.push(files[at]!.real.split("/").at(-1)!); await ended?.(file, at); })
      },
      rules: {
        counts: machine => control.counts && self.devices.proven(machine) && !!self.row(machine)?.connected,
        takes: (_, again) => { control.asked(again); return control.takes === "limit" && again ? null : control.takes; }, may: () => control.may
      },
      names: {
        there: session => peer.names[session] ?? null,
        mine: name => peer.names[sable] === name ? sable : null, theirs: (name, machine) => machine === peer.machine && peer.names[peer.chat] === name ? peer.chat : null
      },
      changed() { seen.changed++; }, progress() { seen.progress++; }, free: machine => { control.free(machine); void startAll(); }, ...given
    });
    // The page of the received folder, as slice 5c will connect it.
    folderDesk = createReceivedDesk({ received, places: inbox.places, clock: () => self.clock.now, accepted: key => desk.accepted(key), transfers: running.unnamed, changed() {} });
    desk = createDesk({
      limit, news, db, tasks, clock: () => self.clock.now, machine: () => self.id, places: made.places, disk: reader, port: running.port, changed() {},
      people: {
        chat: id => id === sable && control.chat ? { session: sable, role: "builder" } : null, held: () => control.held,
        reader: id => id === peer.chat ? { session: id, role: "reviewer", key: peer.key, machine: peer.machine } : null,
        holder: () => peer.chat, limit: () => control.tier
      }
    });
  }
  const waiting = new Set<string>();
  // What waits for its turn starts when a place is free, as the assembled program will do it.
  async function startAll() { for (const id of [...waiting]) if (await desk.begin(id) !== "waiting") waiting.delete(id); }
  // late: the links are up before the transfers are, which is the wrong order.
  const start = async (late?: () => Promise<void>) => {
    build();
    await desk.open();
    if (late) { await self.devices.start(); await late(); }
    await running.open();
    if (!late) await self.devices.start();
  };
  // A crash: the store is as it was at this moment, and nothing can write to it any more.
  const crash = async () => {
    if (self.db.isOpen) self.db.close();
    try { self.devices.close(); } catch { /* It is closed already. */ }
    self.timers.waiting.clear();
    timers.all.clear();
    desk.close();
    await running.close();
  };
  build();
  end = crash;
  const place = await received.choose(inbox.place);
  assert.ok(place.ok, JSON.stringify(place));
  await running.open();
  await self.devices.start();
  const it = Object.assign(self, {
    made, inbox, peer, control, read, seen, waiting, crash, begin: start, alarms: timers,
    // Ends the service as it should end, and starts it again on the same store.
    async stop() { desk.close(); await running.close(); self.shut(); timers.all.clear(); },
    async restart() { await it.stop(); await start(); }
  });
  Object.defineProperties(it, {
    desk: { get: () => desk }, running: { get: () => running }, tasks: { get: () => tasks }, inFolder: { get: () => received }, sable: { get: () => sable }, limit: { get: () => limit },
    folderDesk: { get: () => folderDesk }, news: { get: () => news }
  });
  return Object.assign(it as typeof it & { readonly desk: Desk; readonly running: RunningTransfers; readonly tasks: TaskService; readonly inFolder: Received; readonly sable: string; readonly limit: TransferLimits; readonly folderDesk: ReceivedDesk; readonly news: News | undefined }, {
    review() { desk.review(); running.review(); },
    pass(ms: number) { self.clock.now += ms; timers.due(); },
    view: () => running.view(),
    // The one transfer that this computer knows, for tests with one.
    one: () => { const all = running.view(); assert.equal(all.length, 1, JSON.stringify(all)); return all[0]!; },
    line: (id: string) => desk.record.page().find(line => line.id === id)!,
    stored: (id: string) => self.db.prepare("SELECT * FROM dash_transfer_running WHERE id=?").get(id) ?? null,
    toTell: () => self.db.prepare("SELECT other, id FROM dash_transfer_over").all().map(row => String(row.id)),
    parts: () => received.parts(),
    // As many transfers as the limit allows were counted before.
    fill() { limit.set(1); tasks.batch(() => { while (limit.count()); }); },
    async approve(path: string, users: FolderUsers = { kind: "every" }) {
      const seen = await desk.actions.look(path);
      assert.equal(typeof seen, "function", JSON.stringify(seen));
      (seen as () => void)();
      const id = desk.actions.add(desk.view().folderLook!.id, path, users, self.clock.now);
      assert.equal(typeof id, "string", JSON.stringify(id));
      return id as string;
    },
    async ask(what: string | TransferAsk) {
      const said = await desk.ask(sable, { what: typeof what === "string" ? { kind: "file", path: what } : what, to: { kind: "agent", id: peer.chat }, reason: null });
      assert.ok(said.ok, JSON.stringify(said));
      if (said.state === "waiting") waiting.add(said.id);
      return said;
    },
    async allow(id: string) {
      const { version } = desk.view().transferQuestions.find(row => row.id === id)!, done = tasks.batch(() => desk.actions.allow(id, version, null, self.clock.now));
      assert.ok("from" in done, JSON.stringify(done));
      const begun = await desk.begin(id);
      if (begun === "waiting") waiting.add(id);
      return begun;
    },
    refuse(id: string) { const done = tasks.batch(() => desk.actions.refuse(id, false, self.clock.now)); assert.ok("from" in done, JSON.stringify(done)); desk.review(); running.review(); },
    // As the action does it: in one step, and what follows after it.
    cancel(machine: string, id: string) {
      const denied = tasks.batch(tx => running.cancel.run(machine, id, tx.now));
      if (!denied) running.cancel.after(machine, id);
      return denied;
    }
  });
}
export type Site = Awaited<ReturnType<typeof site>>;

export async function sites(t: TestContext, one: SiteOptions = {}, other: SiteOptions = {}) {
  const a = await site(t, "Studio", one), b = await site(t, "Laptop", other);
  // The chat of a writes to that of b. Each computer has a session of its own for both, and a name for each that only the two know.
  const [one1, other1] = ["1".repeat(32), "2".repeat(32)];
  a.peer.machine = b.id;
  b.peer.machine = a.id;
  a.peer.names = { [a.sable]: one1, [a.peer.chat]: other1 };
  b.peer.names = { [b.peer.chat]: one1, [b.sable]: other1 };
  await linkFrom(b as Station, a as Station);
  return { a, b };
}
// The link of two that know each other. b goes to a.
export async function relinked(a: Site, b: Site) {
  await until(() => {
    if (a.row(b.id)?.connected && b.row(a.id)?.connected) return true;
    for (const { timers } of [a, b]) timers.fire();
    return false;
  }, "the link again", 15_000);
  await linked(a as Station, b as Station);
}
export const ends = ["arrived", "cancelled", "failed", "outcome_unknown"];
// Says where the transfer stands when the wait comes to nothing.
export async function waits(one: Site, id: string, check: () => unknown, what: string) {
  try { await until(check, what, 20_000); } catch (error) {
    const { lists: _, offered: __, ...row } = one.stored(id) ?? {};
    throw new Error(`${(error as Error).message}: ${JSON.stringify([row, one.running.talk.channels().length, one.parts().map(part => [part.state, part.done])])}`);
  }
}
export const done = (one: Site, id: string) => waits(one, id, () => ends.includes(String(one.stored(id)?.state)), "the end");
// To the end on both sides, also when the first try after the break comes too early and another one is needed.
export async function through(a: Site, b: Site, id: string) {
  let last = Date.now();
  await waits(a, id, () => {
    if (Date.now() - last > 500) { last = Date.now(); for (const one of [a, b]) one.pass(10_000); }
    return [a, b].every(one => ends.includes(String(one.stored(id)?.state)));
  }, "the end on both sides");
}
export const stands = (one: Site, id: string, state: string) => waits(one, id, () => one.stored(id)?.state === state, state);
export { join, until };
export const files = (count: number) => Array.from({ length: count }, (_, at) => `f${at}`);
// A folder of small files that every chat of a may send, and the wish for it.
export async function folderOf(a: Site, count: number, name = "art") {
  for (const file of files(count)) a.made.put(`users/me/work/${name}/${file}`, `${name} ${file}`);
  const path = join(a.made.home, "work", name), entry = await a.approve(path);
  return { path, entry, ask: () => a.ask({ kind: "folder", path }) };
}
// Runs once, before the piece of the file with this number goes. It counts from where the connection began.
export function before(one: Site, at: number, run: () => void | Promise<void>) {
  one.control.before = async (_, now) => { if (now === at) { one.control.before = () => {}; await run(); } };
}
export const cut = (one: Site) => { for (const channel of one.running.talk.channels()) channel.wire.close(); };
// The next try after a break. The clocks of both go on together.
export async function goOn(a: Site, b: Site, id: string) {
  await stands(a, id, "paused");
  await stands(b, id, "paused");
  for (const one of [a, b]) one.pass(10_000);
}
