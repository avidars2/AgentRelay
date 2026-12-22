import { spawnSync, execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";

const current = spawnSync("git", ["config", "--get", "core.hooksPath"], {
  encoding: "utf8"
});
const path = current.stdout?.trim();
if (current.status === 1) {
  const hooks = execFileSync("git", ["rev-parse", "--git-path", "hooks"],
    { encoding: "utf8" }).trim();
  if (existsSync(hooks) && readdirSync(hooks).some(file => !file.endsWith(".sample"))) {
    throw new Error("Existing hooks detected. Integrate manually before enabling.");
  }
} else if (current.status !== 0 || path !== ".githooks") {
  throw new Error("Review the existing Git hooks configuration before installing.");
}
execFileSync("git", ["config", "--local", "core.hooksPath", ".githooks"]);
console.log("Enabled AgentRelay hooks in this clone only.");
