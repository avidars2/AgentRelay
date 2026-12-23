// Opt-in measurements of the composed service for docs/ar4/verification.md.
// Build first, then:
//
//   node dist/tests/ar4-integration-measure.js [idle seconds, default 60]
//
// Outside the *.test.js glob, because the numbers belong to one machine. The
// service runs in a process of its own. Clients and agents are in this one.
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { WorkspaceView } from "../dashboard/src/contracts.js";
import { paths } from "../dashboard/src/live/contracts/wire.js";
import { openService, operator, team, workspaceDirectory } from "./ar4-integration-kit.js";
import type { Counters } from "./ar4-integration-service.js";
import { call, type Tab } from "./ar4-host-support.js";

const seconds = Number(process.argv[2] ?? 60);
if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3_600) throw Error("Idle seconds must be 1 to 3600");
const place = workspaceDirectory();
const started = performance.now();
let service = await openService(place);
const rows: Record<string, string | number>[] = [];
let tabs: Tab[] = [];
const kib = (bytes: number) => Math.round(bytes / 102.4) / 10;
const mib = (bytes: number) => Math.round(bytes / 104_857.6) / 10;
const frames = () => tabs.reduce((sum, tab) => sum + tab.frames.length, 0);

// times: how many equal steps ran, so that a row can show one of them.
function record(what: string, before: Counters, after: Counters, sent: number, ms: number, times = 1) {
  const each = (key: keyof Counters) => Math.round((after[key] - before[key]) / times * 100) / 100;
  rows.push({ what, times, http: each("http"), "in B": each("bytesIn"), "out B": each("bytesOut"),
    frames: Math.round(sent / times * 100) / 100, sql: each("sql"), tx: each("transactions"),
    "cpu ms": Math.round(each("cpuUs") / 10) / 100, "wall ms": Math.round(ms / times * 100) / 100,
    "heap MiB": mib(after.heap), "rss MiB": mib(after.rss) });
}
async function measure<T>(what: string, run: () => Promise<T>, times = 1): Promise<T> {
  await wait(50);
  const before = await service.counters();
  const sent = frames();
  const start = performance.now();
  const result = await run();
  const ms = performance.now() - start;
  // The last frames and closing connections are still on their way.
  await wait(50);
  record(what, before, await service.counters(), frames() - sent, ms, times);
  return result;
}
const settledTo = async (version: number) => {
  for (const tab of tabs) {
    while (!tab.frames.some(frame => frame.type === "delta" ? frame.delta.to >= version
      : frame.type === "snapshot" && frame.view.version >= version)) await tab.next();
  }
};

try {
  const ready = await service.counters();
  rows.push({ what: "start of the process, empty store", times: 1, http: 0, "in B": 0, "out B": 0, frames: 0,
    sql: ready.sql, tx: ready.transactions, "cpu ms": Math.round(ready.cpuUs / 1_000),
    "wall ms": Math.round(performance.now() - started), "heap MiB": mib(ready.heap), "rss MiB": mib(ready.rss) });

  let one = await operator(service);
  const two = await operator(service);
  const { builder } = await team(place.stateDirectory, one);
  await measure("nothing, the cost of measuring itself", () => Promise.resolve());
  await measure(`idle ${seconds} s, no tab, 2 agents`, () => wait(seconds * 1_000));

  const newTask = (index: number, extra: object = {}) => ({ kind: "create", task: { title: `Task ${index}`,
    instruction: "Synthetic work for a measurement", work: "edit", repository: "AgentRelayTest", milestone: null,
    priority: null, requires: [], resources: [], ...extra } });
  for (let index = 0; index < 40; index++) await one.act(newTask(index));
  const view = () => service.view();
  const snapshotBytes = async () => Buffer.byteLength(JSON.stringify(await view()));
  const seeded = await snapshotBytes();

  // What a page does after its files are there: link, check, socket, snapshot.
  await service.newLink();
  await measure("sign in, the link for a proof", async () => {
    const reply = await call(service, paths.session, { method: "POST", body: JSON.stringify({ token: service.launch().split("#launch=")[1] }),
      headers: { "content-type": "application/json", origin: service.origin } });
    assert.equal(reply.status, 200);
  });
  await measure("event socket of one tab, snapshot of 40 tasks", async () => { tabs.push(await one.tab()); await tabs[0]!.next(); });
  await measure(`idle ${seconds} s, one tab`, () => wait(seconds * 1_000));
  tabs.push(await one.tab(), await two.tab());
  for (const tab of tabs.slice(1)) await tab.next();
  await measure(`idle ${seconds} s, three tabs`, () => wait(seconds * 1_000));

  // The first of each kind also warms the code up, so it is not measured.
  async function action(what: string, bodies: ((view: WorkspaceView) => { kind: string; [field: string]: unknown })[]) {
    const run = async (body: (typeof bodies)[number], seen: WorkspaceView) => {
      const outcome = await one.post(one.intent(seen, body(seen)));
      assert.equal(outcome.status, "confirmed", JSON.stringify(outcome));
      if (outcome.status === "confirmed") await settledTo(outcome.version);
    };
    await run(bodies[0]!, await view());
    for (const body of bodies.slice(1)) {
      const seen = await view();
      await measure(what, () => run(body, seen));
    }
  }
  // Rows of one kind become one row with the mean.
  const kinds = [
    ["create", [...Array(11)].map((_, index) => () => newTask(100 + index))],
    ["deliver", [...Array(11)].map((_, index) => (seen: WorkspaceView) => {
      const task = seen.tasks.find(item => item.title === `Task ${index}`)!;
      return { kind: "deliver", taskId: task.id, taskVersion: task.version };
    })],
    ["message to one agent without a text session", [...Array(6)].map(() => (seen: WorkspaceView) => ({ kind: "message", taskId: null, replyTo: null,
      ackRequested: false, to: { kind: "agent", id: seen.agents.find(item => item.role === "builder")!.id }, text: "Synthetic text" }))],
    ["freeze or resume", [...Array(11)].map((_, index) => () => ({ kind: "freeze", enabled: index % 2 === 0 }))]
  ] as const;
  for (const [name, bodies] of kinds) {
    const first = rows.length;
    await action(name, [...bodies]);
    const mine = rows.splice(first);
    const mean = (key: string) => Math.round(mine.reduce((sum, row) => sum + Number(row[key]), 0) / mine.length * 100) / 100;
    rows.push({ ...mine.at(-1)!, what: `${name}, three tabs`, times: mine.length,
      ...Object.fromEntries(["http", "in B", "out B", "frames", "sql", "tx", "cpu ms", "wall ms"].map(key => [key, mean(key)])) });
  }
  if ((await view()).frozen) await one.act({ kind: "freeze", enabled: false });

  const task = (await view()).tasks.find(item => item.title === "Task 1")!;
  let version = task.version;
  for (const [op, extra] of [["accept", {}], ["start", {}], ["report", { evidence: "synthetic-evidence" }]] as const) {
    await measure(`agent ${op}, three tabs`, async () => {
      const answer = await builder.call({ op, id: task.id, version, opId: `measured-${op}`, ...extra });
      assert.equal(answer.error, undefined, JSON.stringify(answer));
      version = Number(answer.version ?? version + 1);
    });
  }
  version = (await view()).tasks.find(item => item.id === task.id)!.version;
  const verify = one.intent(await view(), { kind: "verify", taskId: task.id, taskVersion: version, evidence: "Checked" });
  await measure("verify, three tabs", async () => { assert.equal((await one.post(verify)).status, "confirmed"); });
  await measure("the same verify again (replay)", async () => {
    const outcome = await one.post(verify);
    assert.ok(outcome.status === "confirmed" && outcome.duplicate);
  });
  const stale = one.intent(await view(), { kind: "deliver", taskId: task.id, taskVersion: 1 });
  await measure("a denied action", async () => { assert.equal((await one.post(stale)).status, "denied"); });
  await measure("history, one page of 8", async () => { assert.equal((await one.history("?limit=8")).json().entries.length, 8); });

  // A lost socket: one check of the session, one socket, one snapshot.
  await measure("reconnect of one tab", async () => {
    tabs[0]!.socket.terminate();
    assert.equal((await call(service, paths.session, { headers: one.session.read })).status, 200);
    const back = await one.tab();
    await back.next();
    // Its earlier frames stay counted.
    back.frames.unshift(...tabs[0]!.frames);
    tabs[0] = back;
  });
  await measure("resync of one tab", async () => {
    const { length } = tabs[1]!.frames;
    tabs[1]!.socket.send('{"type":"resync"}');
    while (tabs[1]!.frames.length === length) await wait(1);
  });
  await measure("batch: 100 creates, one after the other, three tabs", async () => {
    const seen = await view();
    for (let index = 0; index < 100; index++) {
      assert.equal((await one.post(one.intent(seen, newTask(200 + index)))).status, "confirmed");
    }
  }, 100);
  const chosen = (await view()).tasks.filter(item => item.phase === "created").slice(0, 96);
  await measure("batch: 96 delivers, 16 at a time, three tabs", async () => {
    const seen = await view();
    for (let from = 0; from < chosen.length; from += 16) {
      const results = await Promise.all(chosen.slice(from, from + 16).map(item =>
        one.post(one.intent(seen, { kind: "deliver", taskId: item.id, taskVersion: item.version }))));
      assert.ok(results.every(outcome => outcome.status === "confirmed"), JSON.stringify(results));
    }
  }, chosen.length);
  const full = await view();
  const after = await service.counters();
  const last = await snapshotBytes();

  for (const tab of tabs) tab.socket.terminate();
  tabs = [];
  await service.stop();
  const store = statSync(join(place.stateDirectory, "tasks.sqlite")).size;
  const again = performance.now();
  service = await openService(place);
  const restarted = await service.counters();
  rows.push({ what: `start again, ${full.tasks.length} tasks`, times: 1, http: 0, "in B": 0, "out B": 0, frames: 0,
    sql: restarted.sql, tx: restarted.transactions, "cpu ms": Math.round(restarted.cpuUs / 1_000),
    "wall ms": Math.round(performance.now() - again), "heap MiB": mib(restarted.heap), "rss MiB": mib(restarted.rss) });
  one = await operator(service);
  assert.equal((await service.view()).tasks.length, full.tasks.length);

  console.log(`Node ${process.version}, ${process.platform} ${process.arch}. Means where times is above 1.`);
  const names = Object.keys(rows[0]!);
  console.log(`| ${names.join(" | ")} |\n|${names.map(() => " --- |").join("")}`);
  for (const row of rows) console.log(`| ${names.map(name => row[name]).join(" | ")} |`);
  console.log(`Snapshot: ${kib(seeded)} KiB with 40 tasks, ${kib(last)} KiB with ${full.tasks.length} tasks. ` +
    `Store: ${kib(store)} KiB. Peak RSS of the measured process: ${mib(after.peakRss)} MiB.`);
} finally {
  for (const tab of tabs) tab.socket.terminate();
  await service.stop();
  place.remove();
}
process.exit();
