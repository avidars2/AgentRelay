// A stand-in for the Codex program, and chats that can be woken. No real
// client is started and no model answers.
import { nodeProgram } from "./no-client.js";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { TestContext } from "node:test";
import { notice } from "../src/connector/chat.js";
import { Identity } from "../src/wire.js";
import type { Report } from "../src/dashboard/wake/index.js";
import type { FindCodex } from "../src/dashboard/wake/programs.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { threadId } from "./ar12-connector-kit.js";
import { chat, opId, route, settle, type Chat, type Service } from "./ar12-text-kit.js";

export type Run = { args: string[]; env: Record<string, string> };

// The program may be in the middle of writing the last one.
const wholeLines = (file: string) => existsSync(file) ? readFileSync(file, "utf8").split("\n").slice(0, -1) : [];

// Until programs have started or ended. On a busy machine that takes seconds.
const started = (check: () => unknown, label: string) => until(check, label, 20_000);

// Notes how it was called, then ends as body says.
export function fakeCodex(t: TestContext, body = "") {
  const folder = mkdtempSync(join(tmpdir(), "ar-codex-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const [program, log] = [join(folder, "codex"), join(folder, "runs")];
  writeFileSync(program, `#!${nodeProgram}\nrequire("node:fs").appendFileSync(${JSON.stringify(log)}, ` +
    `JSON.stringify({ args: process.argv.slice(2), env: process.env }) + "\\n");\n${body}\n`, { mode: 0o700 });
  const runs = () => wholeLines(log).map(line => JSON.parse(line) as Run);
  return { program, runs, threads: () => runs().map(run => run.args[2]!),
    // Exactly this many, also a moment later.
    async ran(count: number) {
      if (count) await started(() => runs().length >= count, `${count} runs of the Codex stand-in`);
      await settle(150);
      const { length } = runs();
      if (length !== count) throw Error(`The Codex stand-in ran ${length} times, not ${count}`);
    } };
}

// Two chats with the same name are in the same thread.
export const codexHello = (name: string) => ({ client: "codex", wake: { route: "codex", thread: threadId(name) } });
export const claudeHello = (session: string) => ({ client: "claude-code", wake: { route: "claude-code", session } });
export const listenHello = { client: "antigravity", wake: { route: "listen" } };

export const reported = (f: Service, name: string) => f.agent(name) as unknown as Report;
// Until no call of a chat is recent any more. A Codex chat is not woken before.
export const quiet = (f: Service) => f.time.advance(20_000);
// Outcomes with their counts, over all days. The service keeps them by the calendar day of
// the computer, and the clock of a test can pass a midnight, depending on the time zone.
export function counts(f: Service, name: string) {
  const sums: Record<string, number> = {};
  for (const { route, outcome, count } of reported(f, name).wakes!.days) sums[`${route} ${outcome}`] = (sums[`${route} ${outcome}`] ?? 0) + count;
  return sums;
}
export const wayOf = (f: Service, name: string) => reported(f, name).reach!;

// The program of a chat that listens for it, as the connector does.
export function watch(who: Chat, fields: object = {}) { return who.start("wait", { handover: false, ...fields }); }

export async function desk(t: TestContext, body?: string, codex = fakeCodex(t, body), find?: FindCodex, asHome = false) {
  const f = await assembled(t, { codex: find ?? codex.program, asHome });
  const join = async (name: string, hello: object, role = "builder", extra: object = {}) => {
    const who = await chat(f, new Identity(), hello);
    return { who, id: await f.start(who, name, role, extra) };
  };
  return { f, codex, join };
}

// Quill, an agent that writes to the others and is never woken. The limits hold
// back the texts of agents, and none that the operator writes on the page.
export async function writer(f: Service) {
  const who = await chat(f);
  const id = await f.start(who, "Quill", "orchestrator", { durationMs: 8 * 3_600_000 });
  for (const role of ["builder", "reviewer"]) await route(f, "orchestrator", role);
  return { who, id, async writes(to: string, text: string) {
    const answer = await who.call("send", { opId: opId(), to: { agent: to }, text });
    assert.equal(answer.error, undefined, answer.message);
  } };
}

export function alive(pid: number) { try { process.kill(pid, 0); return true; } catch { return false; } }
// A launcher like that of the npm package: the real program is its child. Both
// hang, and note their numbers.
export function launcher(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), "ar-launcher-"));
  const log = join(folder, "pids");
  const note = `require("node:fs").appendFileSync(${JSON.stringify(log)}, process.pid + "\\n"); setInterval(() => {}, 1000);`;
  const codex = fakeCodex(t, `if (process.argv[3]) {
    require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(note)}], { stdio: "ignore" });
    ${note}
  }`);
  const pids = () => wholeLines(log).map(Number);
  t.after(() => {
    for (const pid of pids()) if (alive(pid)) process.kill(pid, "SIGKILL");
    rmSync(folder, { recursive: true, force: true });
  });
  return { codex, pids, living: () => pids().filter(alive),
    async both(wakes: number) { await started(() => pids().length === wakes * 2, "the launcher and its program"); },
    async gone() { await started(() => pids().every(pid => !alive(pid)), "the end of the launcher and its program"); } };
}

export type Result = { isError?: boolean; content: { type: string; text: string }[] };
type Hook = ($: object, e: object, next: (e: object) => unknown) => unknown;
export const says = (text: string, isError = false): Result => ({ isError, content: [{ type: "text", text }] });

// The parts of Claude Code that the mod of the plugin uses. Time passes only with
// tick(). Every client loads the file afresh, because the mod keeps its state in
// it. Never the client itself, and not its check whether it accepts the file. As in the
// client, a prompt that the mod submits does not pass through its own hook.
let clients = 0;
export async function modClient(listen: () => Promise<Result>, submit: () => Promise<object> = async () => ({ text: notice })) {
  const { register } = await import(`${resolve(import.meta.dirname, "../../plugins/agentrelay/hooks/register.js")}?${++clients}`) as
    { register(on: (event: string, hook: Hook) => void): void };
  const hooks = new Map<string, Hook>();
  register((event, hook) => { hooks.set(event, hook); });
  let run = () => {};
  const seen = { listens: [] as unknown[][], submits: [] as object[], server: true,
    connecting: undefined as undefined | (() => Promise<void>) };
  const $ = {
    clock: { every(ms: number, fn: () => void) { assert.equal(ms, 1000); run = fn; } },
    mcp: { async connect(name: string) {
      await seen.connecting?.();
      return { isConnected: seen.server, server: `plugin:agentrelay:${name}` };
    },
      call(...args: unknown[]) { seen.listens.push(args); return listen(); } },
    prompt: { submit(input: object) { seen.submits.push(input); return submit(); } }
  };
  const next = (e: object) => e;
  await hooks.get("session.start")!($, {}, next);
  return { seen, async tick(times = 1) { for (; times > 0; times--) { run(); await settle(1); } },
    prompt: (origin?: object) => hooks.get("prompt.submit")!($, { text: "Hi", ...origin && { origin } }, next),
    // The same hook with an event of the test's own.
    submitted: async (e: object, then: Parameters<Hook>[2]) => hooks.get("prompt.submit")!($, e, then),
    // The client shortens the conversation, or something keeps it from that.
    compact: (e: object = { trigger: "auto" }, skip?: string) => hooks.get("session.compact")!($, e, async () => skip ? { skip } : { messages: [] }) };
}
