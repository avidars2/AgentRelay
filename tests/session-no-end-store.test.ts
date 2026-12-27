// A working session without an end in the store: the table of an older store, and every
// query and comparison that reads the end. No client, no model.
import "./no-client.js";
import "./no-store.js";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { runs, timerEnd } from "../dashboard/src/shared/session-end.js";
import { createWorkingSessions } from "../src/dashboard/sessions/index.js";
import { createTextLinks } from "../src/dashboard/text-links.js";
import { createTextRules } from "../src/dashboard/text/rules.js";
import { Authority, openEnds } from "../src/task-authority.js";
import { TaskService } from "../src/task-service.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { hour, live, minute } from "./ar4-sessions-fixture.js";

const now = 1_000_000;
const key = (letter: string) => letter.repeat(32);
const rowsOf = (db: DatabaseSync) => db.prepare("SELECT rowid AS at, * FROM task_grants ORDER BY rowid").all().map(row => ({ ...row }));
const schemaOf = (db: DatabaseSync) => db.prepare("PRAGMA schema_version").get()!.schema_version;
const triggersOf = (db: DatabaseSync) => db.prepare("SELECT name, sql FROM sqlite_schema WHERE type='trigger' AND tbl_name='task_grants'").all().map(row => ({ ...row }));

// The table and the trigger as they were at 2976367.
function older() {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE task_grants (
        session TEXT PRIMARY KEY, fingerprint TEXT UNIQUE NOT NULL,
        role TEXT NOT NULL, tier TEXT NOT NULL, expires INTEGER NOT NULL
      );
    CREATE TABLE dash_past_sessions (session TEXT PRIMARY KEY, role TEXT NOT NULL, tier TEXT NOT NULL);
    CREATE TRIGGER dash_past_session AFTER DELETE ON task_grants BEGIN
      INSERT OR REPLACE INTO dash_past_sessions VALUES (old.session, old.role, old.tier);
    END;
    INSERT INTO task_grants (rowid, session, fingerprint, role, tier, expires) VALUES
      (3, 'zeta', '${key("a")}', 'builder', 'C', ${now + hour}), (7, 'alpha', '${key("b")}', 'reviewer', 'B', 0),
      (9, 'mid', '${key("c")}', 'orchestrator', 'A', ${now - hour});`);
  return db;
}

test("the table of an older store takes no end after the start, and keeps its rows and its trigger", () => {
  const db = older();
  const rows = rowsOf(db), triggers = triggersOf(db);
  const authority = new Authority(db);
  assert.equal(authority.takesNoEnd, true);
  assert.deepEqual(rowsOf(db), rows, "also the order in which they began");
  assert.deepEqual(triggersOf(db), triggers);
  assert.equal(db.prepare("SELECT count(*) AS n FROM dash_past_sessions").get()!.n, 0, "nobody was revoked by it");
  authority.extend("zeta", null);
  assert.equal(authority.stored("zeta")!.expires, null);
  // The keys of the table still hold, and the trigger still works.
  assert.throws(() => db.exec(`INSERT INTO task_grants VALUES ('other', '${key("a")}', 'builder', 'B', 5)`), /UNIQUE/);
  assert.throws(() => db.exec(`INSERT INTO task_grants VALUES ('zeta', '${key("d")}', 'builder', 'B', 5)`), /UNIQUE/);
  assert.throws(() => db.exec(`INSERT INTO task_grants VALUES ('other', NULL, 'builder', 'B', 5)`), /NOT NULL/);
  authority.update("zeta");
  assert.deepEqual({ ...db.prepare("SELECT * FROM dash_past_sessions").get() }, { session: "zeta", role: "builder", tier: "C" });
});

test("a store that takes no end already is left alone", () => {
  for (const db of [older(), new DatabaseSync(":memory:")]) {
    new Authority(db).grant({ op: "grant", fingerprint: key("e"), role: "builder", tier: "B", ttlMs: hour }, now);
    const rows = rowsOf(db), schema = schemaOf(db);
    db.exec("CREATE TEMP TABLE writes (n)");
    const before = db.prepare("SELECT total_changes() AS n").get()!.n;
    assert.equal(openEnds(db), true);
    assert.equal(new Authority(db).takesNoEnd, true);
    assert.equal(schemaOf(db), schema);
    assert.equal(db.prepare("SELECT total_changes() AS n").get()!.n, before);
    assert.deepEqual(rowsOf(db), rows);
  }
});

test("when the table cannot be changed, it stays whole and no session without an end is stored", () => {
  for (const at of ["BEGIN IMMEDIATE", "CREATE TABLE task_grants_new", "CREATE TRIGGER", "COMMIT"]) {
    const db = older();
    const rows = rowsOf(db), triggers = triggersOf(db);
    const { exec } = DatabaseSync.prototype;
    db.exec = function (sql: string) {
      if (sql.startsWith(at)) throw Error("disk I/O error");
      return exec.call(this, sql);
    };
    assert.equal(openEnds(db), false, at);
    db.exec = exec;
    assert.equal(db.isTransaction, false);
    assert.deepEqual(rowsOf(db), rows, at);
    assert.deepEqual(triggersOf(db), triggers, at);
    assert.equal(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='task_grants_new'").get(), undefined);
  }
  // Something that is in the way stops it for good, and everything else goes on.
  const db = older();
  db.exec("CREATE TABLE task_grants_new (n)");
  const authority = new Authority(db);
  assert.equal(authority.takesNoEnd, false);
  assert.throws(() => authority.extend("zeta", null), { message: "old_store" });
  assert.equal(authority.stored("zeta")!.expires, now + hour);
  authority.extend("zeta", now + 2 * hour);
  assert.equal(authority.active("zeta", now).expires, now + 2 * hour);
  // The next start tries again.
  db.exec("DROP TABLE task_grants_new");
  assert.equal(new Authority(db).takesNoEnd, true);
});

test("each Authority on one store gives the same answer, and the work of a caller is never undone", () => {
  const db = older();
  db.exec("CREATE TABLE task_grants_new (n)");
  const first = new Authority(db);
  assert.equal(first.takesNoEnd, false);
  db.exec("DROP TABLE task_grants_new");
  const second = new Authority(db);
  assert.deepEqual([first.takesNoEnd, second.takesNoEnd], [true, true]);
  first.extend("zeta", null);
  // Somebody has a transaction open.
  const other = older();
  other.exec("BEGIN; UPDATE task_grants SET tier='A' WHERE session='zeta'");
  assert.equal(openEnds(other), false);
  assert.equal(other.isTransaction, true);
  other.exec("COMMIT");
  assert.equal(other.prepare("SELECT tier FROM task_grants WHERE session='zeta'").get()!.tier, "A");
  assert.equal(openEnds(other), true);
});

test("only null is no end: a number that is none is refused before it is stored", () => {
  const db = new DatabaseSync(":memory:"), authority = new Authority(db);
  const { session } = authority.grant({ op: "grant", fingerprint: key("a"), role: "builder", tier: "B", ttlMs: hour }, now);
  const before = rowsOf(db);
  for (const wrong of [NaN, Infinity, -Infinity, undefined, 1.5, -1, 2 ** 53] as number[]) {
    assert.throws(() => authority.extend(session, wrong), { message: "invalid" }, String(wrong));
    assert.throws(() => authority.grant({ op: "grant", fingerprint: key("b"), role: "builder", tier: "B", ttlMs: wrong - now }, now), { message: "invalid" }, String(wrong));
  }
  assert.deepEqual(rowsOf(db), before);
  authority.extend(session, null);
  assert.equal(authority.stored(session)!.expires, null);
});

test("a session without an end runs at any time, and only a new length ends it", () => {
  assert.deepEqual([null, 0, now, now + 1].map(end => runs(end, now)), [true, false, false, true]);
  assert.deepEqual([null, 5].map(timerEnd), [Infinity, 5]);
  const db = new DatabaseSync(":memory:");
  const authority = new Authority(db), tasks = new TaskService(db, () => now);
  createWorkingSessions({ db, clock: () => now, trusted: () => false }).close();
  const rules = createTextRules(db);
  const start = (letter: string, role: "orchestrator" | "builder" | "reviewer") =>
    authority.grant({ op: "grant", fingerprint: key(letter), role, tier: "B", ttlMs: hour }, now).session;
  const lead = start("a", "orchestrator"), builder = start("b", "builder");
  authority.extend(lead, null);
  const late = now + 90_000 * hour;
  assert.deepEqual(authority.closeEnded(late), [{ session: builder, expires: now + hour }]);
  assert.equal(authority.stored(lead)!.expires, null);
  assert.equal(authority.active(lead, late).session, lead);
  assert.equal(authority.authenticate(key("a"), late).session, lead);
  assert.equal(authority.activePrimary("orchestrator", late).session, lead);
  assert.deepEqual(authority.sessions(late).map(row => (row as { session?: string }).session), [lead]);
  // The key has a session, so another one is refused and this one stays.
  assert.throws(() => start("a", "builder"), { message: "already_paired" });
  // It holds the primary place, so a second one is supporting.
  assert.equal(authority.grant({ op: "grant", fingerprint: key("c"), role: "orchestrator", tier: "B", ttlMs: hour }, late).primary, false);
  assert.deepEqual(rules.active(late).map(row => row.session).includes(lead), true);
  assert.equal(rules.others("nobody", late).some(row => row.session === lead), true);
  assert.equal(rules.senderOf(lead, late, builder).lead, lead);
  assert.equal(rules.senderOf(lead, late, builder).orchestrators!.includes(lead), true);
  const seen = tasks.overview(now, { open: 5, closed: 5, connected: [] });
  assert.equal(seen.sessions.find(row => row.session === lead)!.expires, null);
  assert.equal(seen.deadline! < Infinity, true);
  authority.extend(lead, now + minute);
  assert.throws(() => authority.active(lead, now + minute), { message: "unpaired" });
  authority.extend(lead, null);
  authority.update(lead);
  assert.throws(() => authority.active(lead, now), { message: "unpaired" });
  assert.equal(rules.grantOf(lead), null);
});

test("the time of a session without an end wakes no timer, and an overview with nothing else has no deadline", () => {
  const db = new DatabaseSync(":memory:");
  const authority = new Authority(db), tasks = new TaskService(db, () => now);
  const { session } = authority.grant({ op: "grant", fingerprint: key("a"), role: "builder", tier: "B", ttlMs: hour }, now);
  authority.extend(session, null);
  assert.equal(tasks.overview(now, { open: 5, closed: 5, connected: [] }).deadline, null);
  // The text session of a guest, with one that ends beside it.
  const waits: number[] = [], ends = new Map<string, { expires: number | null }>([["a", { expires: null }]]);
  const links = createTextLinks({ clock: () => now, endOf: agent => ends.get(agent) ?? null, holdOf: () => null,
    timers: { set: (_run, ms) => waits.push(ms), clear() {} },
    transport: { attach: () => ({ hold() {}, close() {}, receive() {} }), close() {} } as never });
  links.attach("a", () => true);
  links.sweep();
  assert.deepEqual(waits, []);
  ends.set("b", { expires: now + minute });
  links.attach("b", () => true);
  assert.deepEqual(waits, [minute]);
});

test("through the real socket: it works on for years and over a restart, while the others end", async t => {
  const f = await live(t);
  const { lead, builder, leadId, builderId } = await f.pair();
  const authority = new Authority(f.service.db);
  for (const id of [leadId, builderId]) authority.extend(id, null);
  f.service.sessions.clock();
  const other = await f.peer();
  const otherId = await f.start(other, "reviewer");
  const id = await f.running(builder);
  refused(await f.submit(f.intent(builder.fingerprint, "builder")), "conflict");
  assert.equal(f.grantOf(builderId)!.expires, null);
  f.advance(20 * 365 * 24 * hour);
  assert.equal((await other.call({ op: "status" })).error, "unpaired");
  assert.equal(f.facts(otherId).state, "expired");
  assert.deepEqual([f.facts(builderId).state, f.facts(builderId).session], [null, { expires: null, paused: false }]);
  assert.equal(f.service.sessions.mayTakeWork(builderId), true);
  assert.equal((await f.step(builder, "report", id, { evidence: "done" })).error, undefined);
  // Nothing is left to wait for.
  assert.equal(f.waits.length, 0);
  // The clock goes back, and the service starts again.
  f.advance(-10 * 365 * 24 * hour);
  await f.restart();
  assert.equal(f.service.sessions.mayTakeWork(leadId), true);
  assert.equal(f.service.sessions.mayTakeWork(otherId), false);
  confirmed(await f.submit({ kind: "pause", agentId: builderId, paused: true }));
  assert.equal(f.service.sessions.mayTakeWork(builderId), false);
  confirmed(await f.submit({ kind: "revoke", agentId: builderId }));
  assert.equal(f.facts(builderId).session, null);
  assert.equal(f.service.sessions.mayTakeWork(builderId), false);
  assert.equal(lead.fingerprint.length > 0, true);
});

test("no query and no comparison reads the end of a grant without the helpers", () => {
  const files = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? files(join(folder, entry.name)) : /\.tsx?$/.test(entry.name) && !entry.name.includes(".test") ? [join(folder, entry.name)] : []);
  // The sign-in of the page, the first relay and the life of one message have ends of their own.
  const apart = /src\/(relay|store)\.ts$|dashboard\/host\/|messages\/(coordination|transport|provider)\.ts$|shared\/session-end\.ts$|dashboard\/src\/live\//;
  // Read by hand: a time that is a number there in any case, or a NULL that must not match.
  const known = ["session.expires <= tx.now + durationMs", "WHERE expires>0", "Number(row.expires) }))",
    'at: agent.session?.expires ?? null'];
  // Also read by hand, each with its file. None is the end of a working session. In browsers.ts, index.ts, window.ts and
  // the first two of proofs.ts it is the end of a browser's sign-in, in the third the one of a proof request, and in
  // add-browser-state.ts the one of a one-time link.
  const others: [string, string][] = [["remote/browsers.ts", "return session && session.expires > clock() && sessions.get(browser) === session && look(browser).signedIn"],
    ["remote/index.ts", "for (const [id, { session: old }] of sessions) if (old.expires <= wall) sessions.delete(id);"],
    ["remote/window.ts", "const left = ({ until, ends, session }: Window) => Math.min(until - clock(), session.expires - clock(), ends - steady());"],
    ["remote/proofs.ts", 'if (!session || session.id !== browser || !(session.expires > clock())) return refuse("not_signed_in");'],
    ["remote/proofs.ts", "const inTime = () => fresh() && (session === null || session.expires > clock());"],
    ["remote/proofs.ts", 'if (!wholeTime(expires - requestMs)) return refuse("not_now");'],
    ["settings/add-browser-state.ts", "if (life.expires !== shown.expires) life = { expires: shown.expires, until: performance.now() + Math.min(mostMs, shown.expires - Date.now()) };"],
    ["settings/add-browser-state.ts", "return Math.max(0, Math.ceil(Math.min(life.until - performance.now(), shown.expires - Date.now()) / 1_000));"]];
  const wrong = [...files("src"), ...files("dashboard/src")].filter(file => !apart.test(file.replaceAll("\\", "/"))).flatMap(file =>
    readFileSync(file, "utf8").split("\n").flatMap((line, at) =>
      /expires!?\)? *(<|>|-|\?\?)|Number\([a-z.]*expires\)/i.test(line.replace(/^\s*\/\/.*/, "").replace(/timerEnd\([^)]*\)/g, "")) &&
      !known.some(part => line.includes(part)) &&
      !others.some(([name, text]) => file.replaceAll("\\", "/").endsWith(name) && line.trim() === text) ? [`${file}:${at + 1} ${line.trim()}`] : []));
  assert.deepEqual(wrong, []);
});
