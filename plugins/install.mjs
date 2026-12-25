// Writes the Claude Code plugin into one folder, with the absolute paths of
// this checkout and of the Node that runs this. Changes no setting.
//   node plugins/install.mjs --out <project>/.claude/skills/agentrelay
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const refuse = message => { console.error(message); process.exit(1); };
const { values } = parseArgs({ options: { out: { type: "string" } } });
if (!values.out) refuse("Give --out and the folder for the plugin, for example <project>/.claude/skills/agentrelay");
const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(values.out);
// Where a path really leads, also when its last parts do not exist yet.
const real = path => existsSync(path) || dirname(path) === path ? realpathSync.native(path) : join(real(dirname(path)), basename(path));
const inside = (path, folder) => { const way = relative(folder.toLowerCase(), path.toLowerCase()); return way !== ".." && !way.startsWith(".." + sep) && resolve(way) !== way; };
const isLink = path => { try { return lstatSync(path).isSymbolicLink(); } catch { return false; } };
for (const name of [".claude", ".codex", ".gemini"]) {
  const folder = join(homedir(), name);
  if (inside(out, folder) || inside(real(out), real(folder))) refuse("Refused. That folder belongs to the settings of the whole user. Choose one inside a project.");
}
const parts = ["", ".claude-plugin", ".claude-plugin/plugin.json", "hooks", "hooks/hooks.json", "hooks/register.js", ".mcp.json"];
if (parts.some(part => isLink(join(out, part)))) refuse("Refused. That folder, or a file in it, is a link to another place.");
const connector = join(here, "../dist/src/connector/main.js");
if (!existsSync(connector)) refuse("Build AgentRelay first: npm ci, then npm run build.");
if (existsSync(out) && readdirSync(out).length) {
  let name = null;
  try { ({ name } = JSON.parse(readFileSync(join(out, ".claude-plugin/plugin.json"), "utf8"))); } catch { /* No plugin. */ }
  if (name !== "agentrelay") refuse("Refused. That folder holds something else.");
}
mkdirSync(out, { recursive: true });
for (const part of [".claude-plugin", "hooks"]) cpSync(join(here, "agentrelay", part), join(out, part), { recursive: true });
writeFileSync(join(out, ".mcp.json"), JSON.stringify({ mcpServers: { agentrelay: { command: process.execPath, args: [connector] } } }, null, 2) + "\n");
console.log("The plugin was written. It holds paths of this computer, so do not commit it. To undo, delete the folder:\n  " + out);
