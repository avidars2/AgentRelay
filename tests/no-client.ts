// Keeps a test process away from the real clients of this computer. Import it before
// anything starts. From then on the home folder is a new empty one, and the PATH has one
// folder with nothing but a link to node. So a fault in the code under test, for example
// in the search for the Codex program, finds a stand-in or nothing, and never a real
// client. The folder of the running node will not do: package managers put clients there.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { delimiter, join } from "node:path";

// Beside the build and not in a temporary folder, because the service takes no node from those.
const root = mkdtempSync(join(realpathSync(join(import.meta.dirname, "..")), "test-home-"));
process.on("exit", () => rmSync(root, { recursive: true, force: true }));
const home = join(root, "home");
export const nodeFolder = join(root, "node");
const tools = join(root, "tools");
for (const folder of [home, nodeFolder, tools]) mkdirSync(folder);
if (process.platform === "win32") copyFileSync(process.execPath, join(nodeFolder, "node.exe"));
else symlinkSync(process.execPath, join(nodeFolder, "node"));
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
