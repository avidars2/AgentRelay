import { lstatSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import "./store-journal.js";

// Each folder has the number of the process that made it in its name. A process removes its own
// when it ends, also after a failed test. One that was stopped cannot, because a handler for the
// signal would keep a test that loops for ever alive. A later process removes those folders.
const shape = /^ar1-p([1-9]\d{0,9})-[A-Za-z0-9]{6}$/;
const restMs = 10 * 60_000;
const running = (pid: number) => {
  // Only this answer says that no process has the number. Any other leaves the folder.
  try { process.kill(pid, 0); } catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; }
  return true;
};

// Removes the folders in parent that processes left which are gone. What it cannot judge stays,
// and so does every folder without a number: nobody can tell whose that is. The time is that
// of the last change in the folder itself. It keeps a folder that a child may still use, or
// that has just been made. Windows has no owner to compare, so nothing is removed there.
export function sweep(parent: string, { user = process.getuid?.(), now = Date.now(), alive = running } = {}) {
  if (user === undefined) return;
  let names: string[] = [];
  try { names = readdirSync(parent); } catch { /* Then nothing can be judged. */ }
  for (const name of names) try {
    const pid = Number(shape.exec(name)?.[1]);
    if (!pid) continue;
    // Not of what a link points at.
    const folder = join(parent, name), found = lstatSync(folder);
    if (!found.isDirectory() || found.uid !== user || now - found.mtimeMs < restMs || alive(pid)) continue;
    rmSync(folder, { recursive: true, force: true });
  } catch { /* Another process was faster, or it cannot be removed. */ }
}

const made = new Set<string>();
function removeAll() {
  for (const home of made) try { rmSync(home, { recursive: true, force: true }); } catch { /* A later run tries again. */ }
}

// Both supported Unix hosts have /tmp. Resolve the macOS symlink and
// keep room for the relay socket suffix even when TMPDIR is very long.
export function temporaryHome() {
  const parent = realpathSync("/tmp");
  if (!made.size) {
    process.once("exit", removeAll);
    sweep(parent);
  }
  const home = mkdtempSync(join(parent, `ar1-p${process.pid}-`));
  made.add(home);
  return home;
}
