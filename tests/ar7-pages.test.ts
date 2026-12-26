// The pages of the record of transfers (AR7, slice 5b): how they are cut, and who gets them.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { limits, paths, proofHeader } from "../dashboard/src/live/contracts/wire.js";
import { recordPage, type TransferFilePage, type TransferLinePage } from "../dashboard/src/shared/transfer-record.js";
import { listDigest } from "../src/dashboard/transfer/contract.js";
import { fitting, recordPages } from "../src/dashboard/transfer/pages.js";
import { openRecord } from "../src/dashboard/transfer/record.js";
import { TaskService } from "../src/task-service.js";
import { until } from "./ar4-devices-kit.js";
import { call, json } from "./ar4-host-support.js";
import { ownFolder } from "./ar7-kit.js";
import { sending } from "./ar7-service-kit.js";

const long = { timeout: 120_000 };
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, key = (n: number) => ({ machine: "studio", id: id(n) });
// The longest that a name and a path can be, of a character that is written as its number.
const hidden = "\u200b", badName = hidden.repeat(255), badPath = `/${hidden.repeat(4_095)}`;

function store(t: TestContext) {
  const db = new DatabaseSync(join(ownFolder(t), "tasks.sqlite"));
  new TaskService(db, () => 1);
  t.after(() => db.close());
  const record = openRecord(db, () => "studio");
  const step = (run: () => void) => { db.exec("BEGIN IMMEDIATE"); run(); db.exec("COMMIT"); };
  const add = (n: number, path = "/work/river.png") => step(() => { record.add({ ...key(n), from: "sable", to: { chat: "heron", machine: "laptop" }, kind: "files", state: "asked",
    by: null, path, files: 1, bytes: 5, digest: listDigest([]), words: null }, n); });
  return { record, step, add, pages: recordPages(record) };
}
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

test("the lines of the record come in pages without a gap, newest first", t => {
  const f = store(t);
  assert.deepEqual(f.pages.lines({}), { lines: [], next: null, cleared: [] });
  for (let n = 1; n <= 100; n++) f.add(n);
  const first = f.pages.lines({}), second = f.pages.lines({ before: first.next! });
  assert.deepEqual([first.lines.length, second.lines.length, second.next], [50, 50, null]);
  assert.deepEqual([...first.lines, ...second.lines].map(line => line.id), Array.from({ length: 100 }, (_, at) => id(100 - at)));
  const small = f.pages.lines({ before: 4, limit: 2 });
  assert.deepEqual([small.lines.map(line => line.seq), small.next], [[3, 2], 2]);
  f.step(() => { f.record.move(key(100), "cancelled", 500); f.record.clear(600); });
  assert.deepEqual(f.pages.lines({}).cleared, [{ at: 600, lines: 1 }]);
});

test("no answer is larger than one tab takes, and the rest comes with the next page", t => {
  const f = store(t), rows = 60;
  for (let n = 1; n <= 50; n++) f.add(n, badPath);
  f.step(() => f.record.list(key(1), Array.from({ length: rows }, (_, n) => ({ kind: "file", parts: [String(n), badName], bytes: 1 })), Array.from({ length: rows }, () => badPath)));
  let seen: number[] = [], pages = 0;
  for (let next: number | null = null; pages === 0 || next !== null; pages++) {
    const page = f.pages.lines(next === null ? {} : { before: next });
    assert.ok(bytes(page) < limits.frameBytes, String(bytes(page)));
    seen.push(...page.lines.map(line => line.seq));
    next = page.next;
  }
  assert.ok(pages > 1);
  assert.deepEqual(seen, Array.from({ length: 50 }, (_, at) => 50 - at));
  seen = []; pages = 0;
  for (let from: number | null = 0; from !== null; pages++) {
    const page: TransferFilePage = f.pages.files({ ...key(1), from });
    assert.ok(bytes(page) < limits.frameBytes, String(bytes(page)));
    seen.push(...page.rows.map(row => row.n));
    from = page.next;
  }
  assert.ok(pages > 1);
  assert.deepEqual(seen, Array.from({ length: rows }, (_, at) => at));
  // One row that is too large alone still comes, or the pages would never end.
  assert.deepEqual([fitting(["long", "long"], 1), fitting([], 1), fitting(["a", "b", "c"], 8)], [["long"], [], ["a", "b"]]);
});

test("the files of a transfer come in pages of 500", t => {
  const f = store(t);
  f.add(1);
  f.step(() => f.record.list(key(1), Array.from({ length: 1_000 }, (_, n) => ({ kind: "file", parts: [`f${n}`], bytes: n }))));
  const first = f.pages.files(key(1)), second = f.pages.files({ ...key(1), from: first.next! });
  assert.deepEqual([first.line!.id, first.line!.rows, second.line], [id(1), 1_000, first.line]);
  assert.deepEqual([first.rows.length, first.next, second.rows.length, second.next, second.rows[0]!.n], [500, 500, 500, null, 500]);
  assert.deepEqual(f.pages.files(key(2)), { line: null, rows: [], next: null });
  // The host has its own number, because it names nothing of a transfer.
  assert.equal(limits.transferPage, recordPage.lines);
  assert.deepEqual(f.pages.files({ ...key(1), from: 5_000 }), { line: first.line, rows: [], next: null });
});

test("what was left out comes with the first page of its files, and never makes an answer too large", t => {
  const f = store(t), left = [{ parts: ["Game", "way"], reason: "link" as const }, { parts: ["Game", ".git"], reason: "git_pointer" as const }];
  const rows = Array.from({ length: 1_000 }, (_, n) => ({ kind: "file" as const, parts: [badName, `f${n}`], bytes: n }));
  f.add(1);
  f.add(2);
  f.step(() => { f.record.list(key(1), rows, null, left); f.record.list(key(2), rows, null, Array.from({ length: 1_000 }, (_, n) => ({ parts: [badName, `l${n}`], reason: "link" as const }))); });
  const first = f.pages.files(key(1));
  assert.deepEqual([first.left, Object.hasOwn(f.pages.files({ ...key(1), from: first.next! }), "left")], [left, false]);
  const long = f.pages.files(key(2));
  assert.ok(long.left!.length > 0 && long.left!.length < 1_000 && long.rows.length > 0 && long.next, String(long.left!.length));
  assert.ok(bytes(long) < limits.frameBytes, String(bytes(long)));
  assert.doesNotMatch(JSON.stringify(long.left), /\u200b/);
});

test("only the signed-in page at the machine reads the record", long, async t => {
  const f = await sending(t), { host, sable } = f;
  const asked = await f.question(f.put("users/me/work/art/river.png")), machine = host.app.files.record.page()[0]!.machine;
  const get = (path: string, headers: Record<string, string> = host.session.read) => call(host.app, path, { headers });
  const files = `${paths.transferFiles}?machine=${machine}&id=${asked.id}`;
  const lines = await get(paths.transfers), list = await get(files);
  assert.deepEqual([lines.status, list.status, lines.headers["cache-control"]], [200, 200, "no-store"]);
  assert.deepEqual((lines.json() as TransferLinePage).lines.map(line => [line.id, line.state]), [[asked.id, "asked"]]);
  assert.deepEqual((list.json() as TransferFilePage).rows.map(row => row.name), [["river.png"]]);
  assert.deepEqual((await get(`${files.replace(asked.id, id(9))}`)).json(), { line: null, rows: [], next: null });
  // Without the session, without the proof, with another proof, from elsewhere, and written instead of read.
  const { [proofHeader]: _, ...bare } = host.session.read;
  for (const path of [paths.transfers, files]) {
    for (const headers of [{}, bare, { ...bare, [proofHeader]: "made-up" }, { ...host.session.read, origin: "https://relay.example" }, { ...host.session.read, host: "relay.example" }]) {
      const reply = await get(path, headers as Record<string, string>);
      assert.ok([401, 403, 421].includes(reply.status), `${path} ${JSON.stringify(headers)}: ${reply.status}`);
      assert.doesNotMatch(reply.text, /river/);
    }
    for (const method of ["POST", "PUT", "DELETE"]) assert.equal((await call(host.app, path, { ...json({}, host.session.write), method })).status, 405, method);
  }
  for (const query of ["?limit=0", "?limit=51", "?limit=1&limit=1", "?limit=1.5", "?limit=", "?before=-1", "?before=01", "?before=abc", "?before=9999999999999999", "?chat=sable", "?__proto__=1", `?before=1&${"&".repeat(2_048)}`]) {
    assert.equal((await get(paths.transfers + query)).status, 400, query);
  }
  for (const query of ["", `?machine=${machine}`, `?id=${asked.id}`, `?machine=${machine}&id=river`, `?machine=${machine}&id=${asked.id}&id=${asked.id}`, `?machine=..%2F&id=${asked.id}`,
    `?machine=${"m".repeat(101)}&id=${asked.id}`, `?machine=${machine}&id=${asked.id}&from=-1`]) assert.equal((await get(paths.transferFiles + query)).status, 400, query);
  // Only the exact paths, and no command of a chat or a guest.
  for (const path of [`${paths.transfers}/`, `${paths.transfers}/${asked.id}`, `${paths.transferFiles}/x`]) assert.notEqual((await get(path)).status, 200, path);
  const guest = await host.peer();
  for (const op of ["transfers", "transfer_files", "pages", "lines"]) {
    assert.ok((await sable.call(op, { machine, transfer: asked.id })).error, op);
    assert.ok((await guest.call({ op, machine, transfer: asked.id })).error, op);
  }
  // The page of the other computer has a record of its own.
  assert.deepEqual((await call(f.away.app, paths.transfers, { headers: f.away.session.read })).json(), { lines: [], next: null, cleared: [] });
});

test("the view has a bare number that changes with the record, and nothing else of it", long, async t => {
  const f = await sending(t), { host, away, sable, iris } = f, heard: unknown[] = [];
  away.app.devices.onMessage((_, body) => { heard.push(body); });
  const before = host.view().recordVersion!, there = away.view().recordVersion!;
  const asked = await f.question(f.put("users/me/work/art/river.png")), now = host.view().recordVersion!, line = host.app.files.record.page()[0]!;
  for (const version of [before, there, now]) assert.ok(Number.isSafeInteger(version) && version >= 0);
  assert.ok(now > before);
  // The question has its own field. No other one knows the transfer, its files or what became of it.
  const { transferQuestions, ...rest } = host.view();
  assert.equal(transferQuestions!.length, 1);
  for (const view of [rest, away.view()]) for (const word of [asked.id, "river", line.digest, "factsFrom", "saidBy", "wordsOfChat"]) assert.ok(!JSON.stringify(view).includes(word), word);
  // Neither the other computer nor a chat gets the number.
  await sable.call("send", { opId: "v1", to: { agent: f.irisThere }, text: "Hello" });
  await until(() => away.view().messages.length === 1, "the message");
  const told = JSON.stringify([heard, sable.frames, iris.frames, await sable.call("directory"), await iris.call("inbox")]);
  for (const word of ["recordVersion", String(host.view().recordVersion), String(there)]) assert.ok(!told.includes(word), word);
  assert.equal(away.view().recordVersion, there);
});

test("the pages go from the desk to the host and nowhere else", () => {
  const text = (file: string) => readFileSync(join("src", file), "utf8").replace(/\/\/.*/g, "");
  const all = readdirSync("src", { recursive: true, encoding: "utf8" }).filter(file => file.endsWith(".ts"));
  assert.deepEqual(all.filter(file => /recordPages\(|\.pages\b/.test(text(file))).sort(), [join("dashboard", "assembly.ts"), join("dashboard", "transfer", "desk.ts"), join("dashboard", "transfer", "pages.ts")]);
  assert.equal(text(join("dashboard", "assembly.ts")).match(/\.pages\b/g)!.length, 1);
});

test("two computers can use one id, and each has its own files", t => {
  const f = store(t), rows = (name: string) => [{ kind: "file" as const, parts: [name], bytes: 5 }], far = { machine: "laptop", id: id(1) };
  f.add(1);
  f.step(() => {
    f.record.add({ ...far, from: "heron", to: { chat: "sable", machine: "studio" }, kind: "files", state: "offered", by: null, path: null, files: 1, bytes: 5, digest: listDigest([]), words: null }, 2);
    f.record.list(key(1), rows("mine.txt"), null, [{ parts: ["way"], reason: "link" }]);
    f.record.list(far, rows("theirs.txt"));
  });
  const [mine, theirs] = [f.pages.files(key(1)), f.pages.files(far)];
  assert.deepEqual([mine.rows.map(row => row.name), theirs.rows.map(row => row.name)], [[["mine.txt"]], [["theirs.txt"]]]);
  assert.deepEqual([mine.line!.machine, theirs.line!.machine, mine.left?.length ?? 0, theirs.left?.length ?? 0], ["studio", "laptop", 1, 0]);
});
