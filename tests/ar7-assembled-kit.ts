// Transfers between two assembled services on this computer: the real sessions, marks, role limits, links, desks, received
// folders and child processes, connected by the assembly alone. Each service has a made-up computer of its own. No client, no model.
import assert from "node:assert/strict";
import { existsSync, readdirSync, rmSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { AssemblyOptions } from "../src/dashboard/assembly.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { hour } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { computer, ownFolder } from "./ar7-kit.js";
import { meanwhile } from "./ar12-machines-kit.js";
import { mark, own, ownOf } from "./ar12-own-kit.js";
import type { Service } from "./ar12-text-kit.js";

const program = new URL("./ar7-received-child.js", import.meta.url);
export const over = ["arrived", "cancelled", "failed", "outcome_unknown"];

// One side: its made-up computer, and what a test changes between the parts of the service that runs now.
type Limits = NonNullable<NonNullable<AssemblyOptions["files"]>["running"]>;
function side(t: TestContext, limits: Limits = {}) {
  const made = computer(t, ownFolder(t));
  made.put("users/me/Downloads/note.txt", "his own");
  // before: each piece that is sent. looks: how often this computer looked at files for a wish. ready: whether something may start from here now, besides everything else.
  const control = { before: (_piece: Buffer, _at: number): void | Promise<void> => {}, ready: true, looks: 0 };
  let parts: Service["app"]["transferParts"];
  const files: NonNullable<AssemblyOptions["files"]> = {
    places: made.places, received: { program },
    // The tests ask more often in a minute than chats may.
    running: { ...limits, talk: { sizesOfChat: 1_000, sizes: 1_000, opens: 1_000, ...limits.talk } },
    reader: real => ({ ...real, look: (...what) => { control.looks++; return real.look(...what); }, read: (what, take, signal, ended) => real.read(what, async (piece, at) => {
      await control.before(piece, at);
      if (!signal?.aborted) await take(piece, at);
    }, signal, ended) })
  };
  // After each start of the service.
  function connect(f: Service) {
    parts = f.app.transferParts;
    const { port } = parts.running, { ready } = port;
    port.ready = (...what) => control.ready && ready(...what);
  }
  return { made, files, control, connect, get running() { return parts.running; }, get rules() { return parts.transferRules; } };
}

export type Between = Awaited<ReturnType<typeof between>>;
export async function between(t: TestContext, limits: { host?: Limits; away?: Limits } = {}) {
  const sides = { host: side(t, limits.host), away: side(t, limits.away) };
  const pair = await own(t, undefined, name => sides[name === "Studio" ? "host" : "away"].files), { host, away, hostId, awayId, sable, iris, irisThere, sableThere } = pair;
  sides.host.connect(host);
  sides.away.connect(away);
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
      await f.restart();
      (f === host ? sides.host : sides.away).connect(f);
    }
  };
  return Object.assign(it, { sable, iris, irisThere, sableThere, hour });
}
