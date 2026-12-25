// Opt-in measurements of joined chats for docs/ar12/evidence.md, beside those of
// ar4-integration-measure.ts and counted in the same way. Build first, then:
//
//   node dist/tests/ar12-measure.js [idle seconds, default 60] [seconds of listening, default the same]
//
// Outside the *.test.js glob, because the numbers belong to one machine. The
// service and two built connectors run as programs of their own, in real time.
// The other chats are simulated here, and a small script stands in for Codex.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import type { TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { applicationData } from "../src/paths.js";
import { Identity } from "../src/wire.js";
import { place, type Tab } from "./ar4-host-support.js";
import { openService, operator } from "./ar4-integration-kit.js";
import type { Counters } from "./ar4-integration-service.js";
import { threadId } from "./ar12-connector-kit.js";
import { chat, opId, type Chat, type Service } from "./ar12-text-kit.js";
import { claudeHello, codexHello, fakeCodex } from "./ar12-wake-kit.js";
import { noStore } from "./helpers.js";
import { temporaryHome } from "./temp-home.js";

const seconds = Number(process.argv[2] ?? 60);
const listened = Number(process.argv[3] ?? seconds);
for (const value of [seconds, listened]) if (!Number.isInteger(value) || value < 1 || value > 3_600) throw Error("Seconds must be 1 to 3600");
const ends: (() => unknown)[] = [];
const cleanup = { after(run: () => unknown) { ends.push(run); } } as unknown as TestContext;
const home = realpathSync(temporaryHome());
ends.push(() => rmSync(home, { recursive: true, force: true }));
const stateDirectory = join(applicationData("darwin", {}, home), "ar3");
mkdirSync(stateDirectory, { recursive: true, mode: 0o700 });
const codex = fakeCodex(cleanup);
const service = await openService({ home, stateDirectory, assets: place(cleanup).assets, codex: codex.program });

const tabs: Tab[] = [];
const frames = () => tabs.reduce((sum, tab) => sum + tab.frames.length, 0);
type Row = { what: string; runs: number; "agent in B": number; "agent out B": number; "page out B": number; "page frames": number;
  sql: number; tx: number; "cpu ms": number; "wall ms": number };
const rows: Row[] = [];
const round = (value: number) => Math.round(value * 100) / 100;
const mean = (values: number[]) => round(values.reduce((sum, value) => sum + value, 0) / values.length);

// One row for each kind of step, with the mean of its runs, and the median of the
// time, because this machine does other work too. before: what a run
// needs first and does not count.
async function measure(what: string, runs: number, run: (index: number) => Promise<unknown>, before: (index: number) => Promise<unknown> = async () => {}) {
  const seen: Record<string, number[]> = {};
  for (let index = 0; index < runs; index++) {
    await before(index);
    await wait(100);
    const [start, sent, began] = [await service.counters(), frames(), performance.now()];
    await run(index);
    const ms = performance.now() - began;
    await wait(100);
    const end = await service.counters();
    const since = (key: keyof Counters) => end[key] - start[key];
    for (const [key, value] of Object.entries({ "agent in B": since("agentIn"), "agent out B": since("agentOut"), "page out B": since("bytesOut"),
      "page frames": frames() - sent, sql: since("sql"), tx: since("transactions"), "cpu ms": since("cpuUs") / 1000, "wall ms": ms })) {
      (seen[key] ??= []).push(value);
    }
  }
  const median = (values: number[]) => round([...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!);
  rows.push({ what, runs, ...Object.fromEntries(Object.entries(seen).map(([key, values]) => [key, (key === "wall ms" ? median : mean)(values)])) } as Row);
}

// The built connector with a simulated client.
async function connector(name: string, env: Record<string, string>, meta?: Record<string, unknown>) {
  const transport = new StdioClientTransport({ command: process.execPath, args: [...noStore(), resolve("dist/src/connector/main.js")], cwd: home,
    env: { HOME: home, ...env }, stderr: "ignore" });
  const client = new Client({ name, version: "1.2.3" });
  await client.connect(transport);
  ends.push(() => client.close());
  const call = async (tool: string) => {
    const result = await client.callTool({ name: tool, arguments: {}, ...(meta ? { _meta: meta } : {}) }, undefined, { timeout: 3_600_000 });
    return (result.content as [{ text: string }])[0].text;
  };
  const used = () => {
    const [rss, time] = execFileSync("ps", ["-o", "rss=,time=", "-p", String(transport.pid)], { encoding: "utf8" }).trim().split(/\s+/);
    return { rssMiB: round(Number(rss) / 1024), cpuS: time!.split(":").reduce((sum, part) => sum * 60 + Number(part), 0) };
  };
  return { call, used };
}

try {
  const as = await operator(service);
  const f = { stateDirectory } as unknown as Service;
  const grant = (fingerprint: string, name: string, role: string) =>
    as.act({ kind: "grant", clientId: fingerprint, name, role, tier: "B", confirmed: false, durationMs: 28_800_000 });
  const idOf = async (name: string) => (await service.view()).agents.find(item => item.name === name)!.id;
  // The look at the view for the version belongs to no step, as in the AR4 rows.
  let version = 0;
  const look = async () => { ({ version } = await service.view()); };
  const tell = async (to: string, text: string) => {
    const outcome = await as.post({ operationId: opId(), expectedVersion: version, kind: "message", to: { kind: "agent", id: to }, text,
      taskId: null, replyTo: null, ackRequested: false });
    assert.equal(outcome.status, "confirmed", JSON.stringify(outcome));
  };
  await measure("nothing, the cost of measuring itself", 5, () => Promise.resolve());
  tabs.push(await as.tab(), await as.tab(), await as.tab());
  await Promise.all(tabs.map(tab => tab.next()));

  const joined: Chat[] = [];
  await measure("a chat joins: key and `hello`", 5, async index => { joined.push(await chat(f, new Identity(), codexHello(`th_${index}`))); });
  for (const [index, who] of joined.entries()) await grant(who.fingerprint, `Codex ${index}`, "builder");
  const sable = await chat(f, new Identity(), { client: "other" });
  const iris = await chat(f, new Identity(), { client: "other" });
  const moss = await chat(f, new Identity(), claudeHello("session-moss"));
  await grant(sable.fingerprint, "Sable", "builder");
  await grant(iris.fingerprint, "Iris", "reviewer");
  await grant(moss.fingerprint, "Moss", "reviewer");
  for (const [from, to] of [["builder", "reviewer"], ["reviewer", "builder"]]) await as.act({ kind: "route", from, to, tier: "B" });

  await measure(`idle ${seconds} s, 8 joined chats, three tabs`, 1, () => wait(seconds * 1_000));

  // 200 characters, as in tests/ar12-text.test.ts.
  const text = "x".repeat(200);
  const [irisId, mossId] = [await idOf("Iris"), await idOf("Moss")];
  await measure("a text between agents is sent, its reader is not woken", 10,
    async () => { assert.equal((await sable.call("send", { opId: opId(), to: { agent: irisId }, text })).error, undefined); });
  await iris.reads();
  let message = "";
  const send = async () => { message = (await sable.call("send", { opId: opId(), to: { agent: irisId }, text })).message!; };
  await measure("its reader reads it with `inbox`", 10, async () => { assert.equal((await iris.reads()).length, 1); }, send);
  await measure("its reader acknowledges it", 5, async () => { assert.equal((await iris.call("acknowledge", { message })).error, undefined); },
    async () => { await send(); await iris.reads(); });
  await measure("an `inbox` that finds nothing", 10, async () => { assert.equal((await iris.reads()).length, 0); });

  // A wake, and the look that proves it.
  await measure("the operator's text, its reader is not woken", 10, () => tell(irisId, text), async () => { await iris.reads(); await look(); });
  await measure("the operator's text wakes a chat that listens", 10, async () => {
    const open = moss.start("wait", { handover: false });
    await tell(mossId, text);
    assert.equal((await open.answer()).end, "waiting");
  }, async () => { await moss.reads(); await look(); });
  await measure("the woken chat reads", 5, async () => { assert.equal((await moss.reads()).length, 1); }, async () => {
    await moss.reads();
    await look();
    const open = moss.start("wait", { handover: false });
    await tell(mossId, text);
    await open.answer();
  });
  const codexIds: string[] = [];
  for (const index of joined.keys()) codexIds.push(await idOf(`Codex ${index}`));
  // Each of these chats has only said hello, so none is taken for one in a turn.
  await measure("the operator's text wakes a Codex chat (the stand-in is started)", 5, async index => {
    await tell(codexIds[index]!, text);
    while (codex.runs().length <= index) await wait(1);
  }, look);
  assert.equal(codex.runs().length, 5);

  // The built connectors: one that only joined, two that listen later.
  const quiet = await connector("codex-mcp-client", {}, { threadId: threadId("quiet") });
  const listening = await connector("claude-code", { CLAUDE_CODE_SESSION_ID: "session-listens" });
  const hanging = await connector("antigravity-client", {}, { "antigravity.google/conversation_id": "conversation-hangs" });
  for (const [who, name] of [[quiet, "Quiet"], [listening, "Listening"], [hanging, "Hanging"]] as const) {
    await grant(String(JSON.parse(await who.call("join")).fingerprint), name, "reviewer");
  }
  // Moss does not listen any more. The page says so after ten seconds.
  await wait(12_000);
  await measure(`idle ${seconds} s, 11 joined chats, three of them with the built connector`, 1, () => wait(seconds * 1_000));
  // The plugin calls listen again each time that it ends. Antigravity holds one call.
  const uses: string[] = [];
  async function listens(what: string, who: typeof listening, again: boolean) {
    let over = false, calls = 0;
    void (async () => { do { calls++; await who.call("listen"); } while (again && !over); })().catch(() => {});
    await wait(1_000);
    const [start, first] = [who.used(), calls];
    await measure(`${listened} s, ${what}`, 1, () => wait(listened * 1_000));
    uses.push(`${what}: ${calls - first} new calls of listen, ${round(who.used().cpuS - start.cpuS)} s CPU of its connector, ${who.used().rssMiB} MiB resident.`);
    over = true;
  }
  await listens("one Claude Code chat with the plugin listens", listening, true);
  // Its last call ends, and the page says so after ten seconds.
  await wait(95_000);
  await listens("one Antigravity chat listens", hanging, false);

  console.log(`Node ${process.version}, ${process.platform} ${process.arch}. Means where runs is above 1, and the median for the time.`);
  const names = Object.keys(rows[0]!) as (keyof Row)[];
  console.log(`| ${names.join(" | ")} |\n|${names.map(() => " --- |").join("")}`);
  for (const row of rows) console.log(`| ${names.map(name => row[name]).join(" | ")} |`);
  for (const line of [...uses, `only joined: ${quiet.used().cpuS} s CPU since its start, ${quiet.used().rssMiB} MiB resident.`]) console.log(line);
  const { heap, rss, peakRss } = await service.counters();
  console.log(`Service: heap ${round(heap / 1_048_576)} MiB, resident ${round(rss / 1_048_576)} MiB, peak ${round(peakRss / 1_048_576)} MiB.`);
} finally {
  for (const tab of tabs) tab.socket.terminate();
  for (const end of ends.reverse()) await Promise.resolve(end()).catch(() => {});
  await service.stop();
}
process.exit();
