// Keeps a test process away from the real clients of this computer. Import it before
// anything starts. From then on the home folder is a new empty one, and the PATH has one
// folder with nothing but node. So a search that takes in too much of the PATH
// or of the home folder finds a stand-in or nothing, and no real client. The folder of the
// running node will not do for that: package managers put clients there.
// What it does not stop: code that looks beside process.execPath, which is still the real
// node, code that asks the system for the home folder of the user, and a path written into
// the code. ar12-wake-programs.test.ts holds that the wake code names neither of the first two.
import { chmodSync, copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync } from "node:fs";
import { delimiter, join } from "node:path";
import { refusalOf } from "../src/dashboard/wake/programs.js";

// Beside the build and not in a temporary folder, because the service takes no node from those.
const place = realpathSync(join(import.meta.dirname, "..")), prefix = "test-home-";
// Nobody may need it any more, and a failure to delete fails no test: Windows keeps a program
// that still runs, and another process may be deleting the same folder.
const drop = (folder: string) => { try { rmSync(folder, { recursive: true, force: true }); } catch { /* A later run tries again. */ } };
// A process that was killed leaves its folder behind. Nothing here runs for a day, so an older
// one belongs to no process that still runs. The time is that of the last change in the folder
// itself, so it is never earlier than the start of its process.
for (const entry of readdirSync(place, { withFileTypes: true })) if (entry.isDirectory() && entry.name.startsWith(prefix)) {
  const folder = join(place, entry.name);
  try { if (Date.now() - statSync(folder).mtimeMs > 24 * 3_600_000) drop(folder); } catch { /* It is gone already. */ }
}
const root = mkdtempSync(join(place, prefix));
process.on("exit", () => drop(root));
const home = join(root, "home");
export const nodeFolder = join(root, "node");
const tools = join(root, "tools");
for (const folder of [home, nodeFolder, tools]) mkdirSync(folder);
const node = join(nodeFolder, process.platform === "win32" ? "node.exe" : "node");
// The service starts no script whose node somebody else could change. On a Linux runner of
// GitHub the running node is in such a place, because everybody may write to a folder above it.
// There the tests take the same file under a second name in the folder here, or a copy of it.
const open = process.platform !== "win32" && refusalOf(process.execPath) !== null;
function second() {
  try { linkSync(process.execPath, node); } catch { /* It is on another disk, or the system does not allow it. */ }
  if (existsSync(node) && refusalOf(node) === null) return;
  rmSync(node, { force: true });
  copyFileSync(process.execPath, node);
  chmodSync(node, 0o755);
}
if (process.platform === "win32") copyFileSync(process.execPath, node);
else if (open) second();
else symlinkSync(process.execPath, node);
// The node for the first line of a script that the service is to start.
export const nodeProgram = open ? node : process.execPath;
// The PATH for a child that needs Git or Python: node, links to those two and nothing else.
// Without links, on Windows, it is that of the user.
const before = process.env.PATH ?? "";
if (process.platform !== "win32") for (const name of ["git", "python3"]) {
  const found = before.split(delimiter).map(folder => join(folder, name)).find(existsSync);
  if (found) symlinkSync(found, join(tools, name));
}
export const toolsPath = process.platform === "win32" ? before : [nodeFolder, tools].join(delimiter);
Object.assign(process.env, { HOME: home, USERPROFILE: home, PATH: nodeFolder });
delete process.env.CODEX_HOME;
