// AR12.1 probe: write the plugin with ONE wake mechanism to a folder.
//   node make.mjs --out <folder> --probe <AR12_PROBE_DIR> --variant mod|rewake|monitor|none [--force]
// <folder> must be missing or empty. --force replaces a probe plugin that is there,
// which can serve a live chat. A folder that holds anything else is always refused.
// The result is complete: the server is copied into it. <folder> must be inside this
// checkout, because the server finds the MCP package in a node_modules above it.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const here = dirname(fileURLToPath(import.meta.url));
const { values } = parseArgs({ options: { out: { type: "string" }, probe: { type: "string" }, variant: { type: "string" }, force: { type: "boolean" } } });
const variants = ["mod", "rewake", "monitor", "none"];
if (!values.out || !values.probe || !variants.includes(values.variant)) {
  console.error("usage: node make.mjs --out <folder> --probe <dir> --variant " + variants.join("|") + " [--force]");
  process.exit(1);
}
const out = resolve(values.out);
const dir = resolve(values.probe);
const notice = "AgentRelay: a message waits. Call the inbox tool of agentrelay-probe.";
const json = (name, value) => writeFileSync(join(out, name), JSON.stringify(value, null, 2) + "\n");

console.log(`target folder: ${out}`);
if (existsSync(out) && readdirSync(out).length) {
  const own = [".claude-plugin/plugin.json", "hooks/register.js", "hooks/config.js", "hooks/hooks.json", "scripts/watch.mjs",
    "monitors/monitors.json", "server.mjs", ".mcp.json", "probe.json"];
  const other = readdirSync(out, { recursive: true, withFileTypes: true })
    .filter(entry => !entry.isDirectory() && !(entry.isFile() && own.includes(relative(out, join(entry.parentPath, entry.name)))));
  let name = null;
  try { name = JSON.parse(readFileSync(join(out, ".claude-plugin/plugin.json"), "utf8")).name; } catch { /* not a plugin */ }
  if (name !== "agentrelay-probe") { console.error("Refused. The folder is not empty and is not a probe plugin."); process.exit(1); }
  // The kit's own source folder has no probe.json.
  if (!existsSync(join(out, "probe.json"))) { console.error("Refused. This plugin was not written by make.mjs: it has no probe.json."); process.exit(1); }
  if (other.length) { console.error(`Refused. The folder holds a file that is not the kit's: ${relative(out, join(other[0].parentPath, other[0].name))}`); process.exit(1); }
  if (!values.force) { console.error("Refused. A probe plugin is there. Give --force to replace it."); process.exit(1); }
}
for (const name of ["hooks", "scripts", "monitors", "server.mjs", ".mcp.json", "probe.json"]) rmSync(join(out, name), { recursive: true, force: true });
for (const name of ["hooks", "monitors"]) mkdirSync(join(out, name), { recursive: true });
for (const name of ["chats", "trigger", "wakes"]) mkdirSync(join(dir, name), { recursive: true, mode: 0o700 });
cpSync(join(here, "plugin/.claude-plugin"), join(out, ".claude-plugin"), { recursive: true });
cpSync(join(here, "plugin/scripts"), join(out, "scripts"), { recursive: true });
cpSync(join(here, "../server.mjs"), join(out, "server.mjs"));
json("probe.json", { dir, notice, variant: values.variant });
json(".mcp.json", { mcpServers: { "agentrelay-probe": {
  command: process.execPath, args: ["${CLAUDE_PLUGIN_ROOT}/server.mjs"], env: { AR12_PROBE_DIR: dir, AR12_PROBE_LABEL: values.variant } } } });
if (values.variant === "mod") {
  cpSync(join(here, "plugin/hooks/register.js"), join(out, "hooks/register.js"));
  writeFileSync(join(out, "hooks/config.js"), `export const config = ${JSON.stringify({ dir, notice })}\n`);
  json("hooks/hooks.json", { modules: ["./register.js"] });
}
if (values.variant === "rewake") json("hooks/hooks.json", { hooks: { PostToolUse: [{
  matcher: "mcp__plugin_agentrelay-probe_agentrelay-probe__.*",
  hooks: [{ type: "command", command: process.execPath, args: ["${CLAUDE_PLUGIN_ROOT}/scripts/watch.mjs", "rewake"], asyncRewake: true, timeout: 604800 }] }] } });
if (values.variant === "monitor") json("monitors/monitors.json", [{
  name: "agentrelay-inbox", description: "AgentRelay message notices", command: `"${process.execPath}" "\${CLAUDE_PLUGIN_ROOT}/scripts/watch.mjs" monitor` }]);
console.log(`${values.variant} written to ${out}`);
