// Transfers between two assembled services on this computer: the real sessions, marks, role limits, links, desks, received
// folders and child processes, with the rules of rules.ts. The program does not connect the running part yet, so this does it,
// in the way that the connecting step will. Each service has a made-up computer of its own. No client, no model.
import assert from "node:assert/strict";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { AssemblyOptions } from "../src/dashboard/assembly.js";
import { createDeviceProvider, type DeviceService, type TakeFiles } from "../src/dashboard/devices/index.js";
import type { TransferPort } from "../src/dashboard/transfer/desk.js";
import { createReader } from "../src/dashboard/transfer/reader.js";
import { createTransferRules } from "../src/dashboard/transfer/rules.js";
import { createRunning, type RunningOptions, type RunningTransfers } from "../src/dashboard/transfer/running.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { hour } from "./ar4-assembly-fixture.js";
import { loopback, memoryCredentials, until } from "./ar4-devices-kit.js";
import { computer, ownFolder } from "./ar7-kit.js";
import { meanwhile } from "./ar12-machines-kit.js";
import { mark, own, ownOf } from "./ar12-own-kit.js";
import type { Service } from "./ar12-text-kit.js";

const program = new URL("./ar7-received-child.js", import.meta.url);
export const over = ["arrived", "cancelled", "failed", "outcome_unknown"];

// Connections for files have to be taken before the start of the devices, which the assembly does first of all. So each service
// that starts here takes them, and hands them on to its running part, which comes later. The connecting step needs the same.
const takers = new WeakMap<DeviceService, TakeFiles>();
{
  const db = new DatabaseSync(":memory:"), some = createDeviceProvider({ db, self: { name: "Nobody", platform: "macOS" }, address: loopback, credentials: memoryCredentials().store, clock: () => 0 });
  const made = Object.getPrototypeOf(some) as DeviceService, { start } = made;
  some.close();
  db.close();
  made.start = function (this: DeviceService, ...what) {
    try { this.takeFiles(opened => { const take = takers.get(this); if (take) take(opened); else opened.socket.destroy(); }); } catch { /* It was started before. */ }
    this.takeFiles = take => { takers.set(this, take); };
    return start.apply(this, what);
  };
}

// One side: its made-up computer, and the running part of the service that runs now.
function side(t: TestContext) {
  const made = computer(t, ownFolder(t));
  made.put("users/me/Downloads/note.txt", "his own");
  // before: each piece that is sent. ready: whether something may start from here now, besides everything else.
  const control = { before: (_piece: Buffer, _at: number): void | Promise<void> => {}, ready: true };
  let running: RunningTransfers | undefined, rules: ReturnType<typeof createTransferRules>;
  // The desk of the service gets this before there is anything behind it.
  const port: Required<TransferPort> = {
    offer: async (...what) => running ? running.port.offer(...what) : false, ready: to => control.ready && (running?.port.ready(to) ?? false),
    make: what => running!.port.make(what), going: () => running?.port.going() ?? [], chats: () => running?.port.chats() ?? []
  };
  const files: NonNullable<AssemblyOptions["files"]> = { places: made.places, port, received: { program } };
  async function connect(f: Service, more: Pick<RunningOptions, "limits" | "talk" | "pieces" | "wire"> = {}) {
    const { app } = f, { devices, receives, files: desk, transferParts } = app, { own, chats, rules: grants, people, limit, received } = transferParts;
    // The same store as that of the service, because one step writes for the desk and for the running part.
    const { db } = app.tasks as unknown as { db: DatabaseSync }, reader = createReader({ places: made.places }), { clock, timers } = f.time;
    rules = createTransferRules({ devices, own, chats, rules: grants, people, receives, limit, clock, frozen: () => db.prepare("SELECT frozen FROM task_policy").get()!.frozen !== 0 });
    const mine = createRunning({
      db, tasks: app.tasks, clock, machine: () => devices.list().find(item => item.host)!.id, devices, received, limit, timers, ways: () => desk.ways,
      disk: { list: reader.list, read: (what, take, signal, ended) => reader.read(what, async (piece, at) => {
        await control.before(piece, at);
        if (!signal?.aborted) await take(piece, at);
      }, signal, ended) },
      ...rules, changed() { try { app.state.invalidate(); } catch { /* It stays marked. */ } }, free: () => desk.goOn(), ...more,
      // The tests ask more often in a minute than chats may.
      talk: { sizesOfChat: 1_000, sizes: 1_000, opens: 1_000, ...more.talk }
    });
    running = mine;
    // What followSessions() does after each commit, with the two calls that the connecting step adds.
    const { review } = desk;
    desk.review = () => { review(); mine.review(); desk.goOn(); };
    await mine.open();
  }
  return { made, files, control, connect, get running() { return running!; }, get rules() { return rules; }, async end() { const last = running; running = undefined; await last?.close(); } };
}

export type Between = Awaited<ReturnType<typeof between>>;
export async function between(t: TestContext, limits: { host?: Parameters<ReturnType<typeof side>["connect"]>[1]; away?: Parameters<ReturnType<typeof side>["connect"]>[1] } = {}) {
  const sides = { host: side(t), away: side(t) };
  const pair = await own(t, undefined, name => sides[name === "Studio" ? "host" : "away"].files), { host, away, hostId, awayId, sable, iris, irisThere, sableThere } = pair;
  // Registered last, so it runs first.
  t.after(() => Promise.all([sides.host.end(), sides.away.end()]));
  await sides.host.connect(host, limits.host);
  await sides.away.connect(away, limits.away);
  const both = [host, away] as Service[];
  const receive = async (enabled: boolean) => {
    const { path, proposed } = away.view().received!;
    confirmed(await away.submit({ kind: "receive_from", machineId: hostId, enabled, path: path ?? proposed }));
    await until(() => !away.view().received!.testing, "the test of the folder");
  };
  const store = (f: Service) => (f.app.tasks as unknown as { db: DatabaseSync }).db;
  const row = (f: Service, id: string) => store(f).prepare("SELECT * FROM dash_transfer_running WHERE id=?").get(id) ?? null;
  const line = (f: Service, id: string) => f.app.files.record.page().find(item => item.id === id);
  const said = (id: string) => both.map(f => { const its = row(f, id); return its && `${String(its.state)} ${String(its.reason)}`; });
  const it = {
    ...pair, sides, both, receive, store, row, line, said,
    // After he took a mark back. That ends both, and new ones are other ones.
    async markAgain() { await meanwhile(both, () => !ownOf(host, awayId).here && !ownOf(away, hostId).here, "the end of the old marks"); confirmed(await mark(host, awayId)); confirmed(await mark(away, hostId)); await it.linked(); },
    linked: () => meanwhile(both, () => host.app.transferParts.own.counts(awayId) && away.app.transferParts.own.counts(hostId), "both marks over the link"),
    // A folder on Studio that every chat there may send, with so many small files.
    async folder(count: number, name = "art") {
      for (let at = 0; at < count; at++) sides.host.made.put(`users/me/work/${name}/f${at}`, `${name} ${at}`);
      const path = join(sides.host.made.home, "work", name);
      confirmed(await host.submit({ kind: "folder_look", path }));
      confirmed(await host.submit({ kind: "folder_add", lookId: host.view().folderLook!.id, path, users: { kind: "every" } }));
      return path;
    },
    wish: (path: string, kind: "file" | "folder" = "folder", from = sable.id, to = irisThere) => host.app.files.ask(from, { what: { kind, path }, to: { kind: "agent", id: to }, reason: null }),
    async send(path: string, kind: "file" | "folder" = "folder") {
      const asked = await it.wish(path, kind);
      assert.ok(asked.ok, JSON.stringify(asked));
      return asked.id;
    },
    async allow(id: string) {
      const { version } = host.view().transferQuestions!.find(item => item.id === id)!;
      confirmed(await host.submit({ kind: "transfer_allow", questionId: id, questionVersion: version, add: null }));
    },
    // Runs once before the piece of this file goes.
    before(at: number, run: () => void | Promise<void>) {
      sides.host.control.before = async (_, now) => { if (now === at) { sides.host.control.before = () => {}; await run(); } };
    },
    // Until something holds, with both clocks going on and every part looking again.
    async until(check: () => unknown, what: string, id?: string) {
      try { await meanwhile(both, check, what); } catch (error) { throw new Error(`${(error as Error).message}: ${JSON.stringify(id && it.said(id))}`); }
    },
    becomes: (f: Service, id: string, state: string) => it.until(() => row(f, id)?.state === state, `${state} on ${f === host ? "Studio" : "Laptop"}`, id),
    ends: (id: string) => it.until(() => both.every(f => over.includes(String(row(f, id)?.state))), "the end on both sides", id),
    // The names in the received folder of Laptop that are no part.
    arrived() { const { path } = away.view().received!; return path && existsSync(path) ? readdirSync(path).filter(name => !name.startsWith(".")) : []; },
    clear() { for (const name of it.arrived()) rmSync(join(away.view().received!.path!, name), { recursive: true }); },
    counts: () => both.map(f => f.app.transferParts.limit.view().count),
    // As many as the limit allows were counted before. In a step of the caller.
    fill(f: Service) { const { limit } = f.app.transferParts; while (limit.count()); },
    setLimit: async (f: Service, limit: number) => { confirmed(await f.submit({ kind: "transfer_limit", limit })); },
    tier: async (f: Service, agentId: string, tier: "A" | "B" | "C") => { confirmed(await f.submit({ kind: "tier", agentId, tier, confirmed: tier === "C" })); },
    async restart(f: Service) {
      const its = f === host ? sides.host : sides.away;
      await its.end();
      await f.restart();
      await its.connect(f, f === host ? limits.host : limits.away);
    }
  };
  return Object.assign(it, { sable, iris, irisThere, sableThere, hour });
}
