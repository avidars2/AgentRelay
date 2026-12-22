import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const revision = process.argv[2];
if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error("Expected an outgoing commit ID.");
if (!process.version.startsWith("v24.19.")) throw new Error("Use Node 24.19.x.");
// Keep builds away from the active adapter. Resolve installed packages
// through the parent checkout and run only the snapshot being pushed.
mkdirSync("ignored", { recursive: true });
const directory = mkdtempSync(resolve("ignored", "push-"));
try {
  const archive = execFileSync("git", ["archive", "--format=tar", revision],
    { maxBuffer: 64 * 1024 * 1024 });
  execFileSync("tar", ["-xf", "-", "-C", directory], { input: archive });
  const env = { ...process.env };
  const localVariables = execFileSync("git", ["rev-parse", "--local-env-vars"],
    { encoding: "utf8" });
  for (const name of localVariables.trim().split("\n")) delete env[name];
  for (const [command, args] of [
    ["npm", ["run", "typecheck"]],
    ["npm", ["test"]]
  ]) {
    execFileSync(command, args, { cwd: directory, stdio: "inherit", env });
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
