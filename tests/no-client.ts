// Keeps a test process away from the real clients of this computer. Import it before
// anything starts. From then on the home folder is a new empty one, and the PATH has one
// folder with nothing but a link to node. So a fault in the code under test, for example
// in the search for the Codex program, finds a stand-in or nothing, and never a real
// client. The folder of the running node will not do: package managers put clients there.
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";

// Beside the build and not in a temporary folder, because the service takes no node from those.
const root = mkdtempSync(join(realpathSync(join(import.meta.dirname, "..")), "test-home-"));
process.on("exit", () => rmSync(root, { recursive: true, force: true }));
const home = join(root, "home");
export const nodeFolder = join(root, "node");
for (const folder of [home, nodeFolder]) mkdirSync(folder);
if (process.platform === "win32") copyFileSync(process.execPath, join(nodeFolder, "node.exe"));
else symlinkSync(process.execPath, join(nodeFolder, "node"));
Object.assign(process.env, { HOME: home, USERPROFILE: home, PATH: nodeFolder });
delete process.env.CODEX_HOME;
