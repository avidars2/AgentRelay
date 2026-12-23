import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createHost, defaults, type Host } from "./dashboard/host/index.js";
import { createPlaceholderProviders } from "./dashboard/host/placeholders.js";

// The live launch of the operator dashboard. Explicit: nothing else starts
// it and it opens no browser. It never reads stdin. Stop it with a signal.

// The final assembly replaces the placeholders here with the real state and
// action providers over the shared workspace store.
function assemble(stateDirectory: string, port: number): Promise<Host> {
  const clock = Date.now;
  const { state, actions } = createPlaceholderProviders(clock);
  return createHost({
    state, actions, clock, port, stateDirectory,
    assets: fileURLToPath(new URL("../../dashboard/dist", import.meta.url))
  });
}

function refuse(message: string): never {
  console.error(message);
  process.exit(1);
}

process.umask(0o077);
let demo = false;
let port = 0;
try {
  const { values } = parseArgs({ options: { demo: { type: "boolean" }, port: { type: "string" } } });
  demo = values.demo ?? false;
  port = Number(values.port ?? 0);
} catch {
  refuse("Usage: npm run dashboard -- --demo [--port NUMBER]");
}
if (!demo) {
  refuse("The live dashboard is not assembled yet. Its real state and action providers arrive in a " +
    "later step. Use --demo to start the host with in-memory placeholders and no workspace data.");
}
// The sign-in link must reach the operator's terminal, never a pipe or a file.
if (!process.stdout.isTTY) refuse("Run this in a terminal. The sign-in link is shown only there.");

// Placeholders keep nothing, so the demo locks a directory of its own.
const stateDirectory = mkdtempSync(join(tmpdir(), "agentrelay-demo-"));
const host = await assemble(stateDirectory, port).catch(error => {
  rmSync(stateDirectory, { recursive: true, force: true });
  refuse(error instanceof Error ? error.message : "The dashboard could not start.");
});
// npm passes on a Ctrl+C that the terminal already delivered. A repeated
// signal must not end the process before the host has stopped.
let stopping = false;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    host.stop().finally(() => rmSync(stateDirectory, { recursive: true, force: true }));
  });
}
console.log("AgentRelay dashboard with placeholder data. No real workspace is connected.");
console.log(`Open this link once, within ${defaults.launchMs / 60_000} minutes:\n  ${host.launch()}`);
console.log("Stop with Ctrl+C.");
