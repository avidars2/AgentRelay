// Keeps this process away from the credential store of this computer. The macOS tool is
// started by its full path, so neither an empty PATH nor another home folder does that.
// Import it, or give it to a child with noStore() of helpers.ts, which loads it first.
// From then on the program of the store is never started: whoever asks is told that there
// is no such entry, and the process ends with exit code 9, so the test fails.
// With ?log=FILE every such call is written there instead, for a test that reads it. With
// &all no program is started at all, and every place where the process listens is written
// down too. What it does not stop: a child of this process that starts the tool itself.
import child from "node:child_process";
import { EventEmitter } from "node:events";
import { appendFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { Server } from "node:net";
import { PassThrough } from "node:stream";

const { searchParams } = new URL(import.meta.url);
const log = searchParams.get("log"), all = searchParams.has("all");
// PowerShell also checks private folders on Windows. Only the scripts of the store have this word,
// and all four of them do, the one that deletes too.
const ofStore = (call: string[]) => /(^|\/)security(\s|$)/.test(call[0]!) || call.some(part => part.includes("DataProtectionScope"));

let asked = false;
function note(what: string[]) {
  if (log) appendFileSync(log, JSON.stringify(what) + "\n");
  else asked = true;
}
process.on("exit", () => {
  if (!asked) return;
  console.error("The credential store of this computer was asked for in a test. The program was not started.");
  process.exitCode = 9;
});

const programs = child as unknown as Record<string, (...args: unknown[]) => unknown>;
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) {
  const real = programs[name]!;
  programs[name] = (...args) => {
    const call = [String(args[0]), ...(Array.isArray(args[1]) ? args[1].map(String) : [])];
    if (!all && !ofStore(call)) return real(...args);
    note(name === "spawn" ? call : [name, ...call]);
    if (name !== "spawn") throw Error("Not in this test");
    const made = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() });
    setImmediate(() => made.emit("close", 44));
    return made;
  };
}
syncBuiltinESMExports();
if (((await import("node:child_process")).spawn as unknown) !== programs.spawn) process.exit(9);

if (all) {
  const listen = Server.prototype.listen as (...args: unknown[]) => Server;
  Server.prototype.listen = function (this: Server, ...args: unknown[]) {
    const [at, host] = args as [string | { path?: string; host?: string } | undefined, unknown];
    note(["listen", typeof at === "string" || (typeof at === "object" && at?.path) ? "socket"
      : (typeof at === "object" && at?.host) || (typeof host === "string" ? host : "every address")]);
    return listen.apply(this, args);
  } as typeof Server.prototype.listen;
}
