// A stand-in for the Codex program, and chats that can be woken. No real
// client is started and no model answers.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { Identity } from "../src/wire.js";
import type { Report } from "../src/dashboard/wake/index.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { chat, settle, type Chat, type Service } from "./ar12-text-kit.js";

export type Run = { args: string[]; env: Record<string, string> };

// Notes how it was called, then ends as body says.
export function fakeCodex(t: TestContext, body = "") {
  const folder = mkdtempSync(join(tmpdir(), "ar-codex-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const [program, log] = [join(folder, "codex"), join(folder, "runs")];
  writeFileSync(program, `#!${process.execPath}\nrequire("node:fs").appendFileSync(${JSON.stringify(log)}, ` +
    `JSON.stringify({ args: process.argv.slice(2), env: process.env }) + "\\n");\n${body}\n`, { mode: 0o700 });
  const runs = () => existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line) as Run) : [];
  return { program, runs, threads: () => runs().map(run => run.args[2]!),
    // Exactly this many, also a moment later.
    async ran(count: number) {
      if (count) await until(() => runs().length >= count, `${count} runs of the Codex stand-in`);
      await settle(150);
      const { length } = runs();
      if (length !== count) throw Error(`The Codex stand-in ran ${length} times, not ${count}`);
    } };
}

export const codexHello = (thread: string) => ({ client: "codex", wake: { route: "codex", thread } });
export const claudeHello = (session: string) => ({ client: "claude-code", wake: { route: "claude-code", session } });
export const listenHello = { client: "antigravity", wake: { route: "listen" } };

export const reported = (f: Service, name: string) => f.agent(name) as unknown as Report;
// Outcomes with their counts, for the one day of a test.
export const counts = (f: Service, name: string) =>
  Object.fromEntries(reported(f, name).wakes!.days.map(({ route, outcome, count }) => [`${route} ${outcome}`, count]));
export const wayOf = (f: Service, name: string) => reported(f, name).reach!;

// The program of a chat that listens for it, as the connector does.
export function watch(who: Chat, fields: object = {}) { return who.start("wait", { handover: false, ...fields }); }

export async function desk(t: TestContext, body?: string) {
  const codex = fakeCodex(t, body);
  const f = await assembled(t, { codex: codex.program });
  const join = async (name: string, hello: object, role = "builder", extra: object = {}) => {
    const who = await chat(f, new Identity(), hello);
    return { who, id: await f.start(who, name, role, extra) };
  };
  return { f, codex, join };
}
