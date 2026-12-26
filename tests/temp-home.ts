import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import "./store-journal.js";

// The folders of this process that nobody has removed yet, as far as it knows. A test removes
// its own when it ends. A run that was stopped before that left them behind, hundreds for a
// test that makes one in each turn of a loop.
const made = new Set<string>();
// Only what this process made, and by its exact name. A child that still writes there can make
// it fail. Then the rest of that folder stays, and no test fails for it.
function removeAll() {
  for (const home of made) try { rmSync(home, { recursive: true, force: true }); } catch { /* It stays. */ }
  made.clear();
}
// After the signal the process still ends by it, unless somebody else here listens too. One
// that never gives its turn back does not hear a signal any more. Only SIGKILL ends that.
const signals = ["SIGTERM", "SIGINT", "SIGHUP", "SIGALRM"] as const;
let watched = false;
function watch() {
  watched = true;
  process.once("exit", removeAll);
  for (const signal of signals) process.once(signal, () => {
    removeAll();
    if (!process.listenerCount(signal)) process.kill(process.pid, signal);
  });
}

// Both supported Unix hosts have /tmp. Resolve the macOS symlink and
// keep room for the relay socket suffix even when TMPDIR is very long.
export function temporaryHome() {
  if (!watched) watch();
  const home = mkdtempSync(join(realpathSync("/tmp"), "ar1-"));
  made.add(home);
  return home;
}
