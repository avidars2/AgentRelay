// Writes the Claude Code plugin into one folder, with the absolute paths of
// this checkout and of the Node that runs this. Changes no setting.
//   node plugins/install.mjs --out <project>/.claude/skills/agentrelay
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const refuse = message => { console.error(message); process.exit(1); };
const { values } = parseArgs({ options: { out: { type: "string" } } });
if (!values.out) refuse("Give --out and the folder for the plugin, for example <project>/.claude/skills/agentrelay");
const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(values.out);
// Where a path really leads, also when its last parts do not exist yet.
const real = path => existsSync(path) || dirname(path) === path ? realpathSync.native(path)
  : isLink(path) ? real(resolve(real(dirname(path)), readlinkSync(path))) : join(real(dirname(path)), basename(path));
const inside = (path, folder) => { const way = relative(folder.toLowerCase(), path.toLowerCase()); return way !== ".." && !way.startsWith(".." + sep) && resolve(way) !== way; };
const within = (path, folder) => { const way = relative(folder, path); return way !== "" && way !== ".." && !way.startsWith(".." + sep) && !isAbsolute(way); };
const isLink = path => { try { return lstatSync(path).isSymbolicLink(); } catch { return false; } };
for (const name of [".claude", ".codex", ".gemini"]) {
  const folder = join(homedir(), name);
  // The last one: a link in the settings of the user leads here, as with dotfiles.
  if (inside(out, folder) || inside(real(out), real(folder)) || real(join(folder, "skills", basename(out))) === real(out)) refuse("Refused. That folder belongs to the settings of the whole user. Choose one inside a project.");
}
if ([process.cwd(), parse(out).root].some(folder => real(out) === real(folder))) refuse("Refused. The plugin needs a folder of its own. Name one inside the project, for example .claude/skills/agentrelay.");
// The project: the folder that holds .claude/skills/agentrelay, else the folder of this call. Else nobody knows it, and no folder
// may be a link but the first one of the path. The system has links there, such as /tmp.
const { root } = parse(out);
const top = join(root, relative(root, out).split(sep)[0]);
const usual = join(".claude", "skills", "agentrelay");
const project = out.toLowerCase().endsWith(sep + usual) ? resolve(out, "../../..") : inside(out, process.cwd()) ? process.cwd() : top === out ? root : top;
const steps = relative(project, out).split(sep);
const way = steps.map((_, index) => join(project, ...steps.slice(0, index + 1)));
const sources = [".claude-plugin", "hooks"];
const parts = [".mcp.json", ".gitignore", ...sources.flatMap(name =>
  [name, ...readdirSync(join(here, "agentrelay", name), { recursive: true }).map(file => join(name, file))])];
if ([...way, ...parts.map(part => join(out, part))].some(isLink)) refuse("Refused. That folder, a folder on the way to it, or a file in it is a link to another place.");
if (!within(real(out), real(project))) refuse("Refused. That folder is really outside the project folder.");
const connector = join(here, "../dist/src/connector/main.js");
if (!existsSync(connector)) refuse("Build AgentRelay first: npm ci, then npm run build.");
if (existsSync(out) && readdirSync(out).length) {
  let name = null;
  try { ({ name } = JSON.parse(readFileSync(join(out, ".claude-plugin/plugin.json"), "utf8"))); } catch { /* No plugin. */ }
  if (name !== "agentrelay") refuse("Refused. That folder holds something else.");
}
mkdirSync(out, { recursive: true });
for (const part of sources) cpSync(join(here, "agentrelay", part), join(out, part), { recursive: true });
writeFileSync(join(out, ".mcp.json"), JSON.stringify({ mcpServers: { agentrelay: { command: process.execPath, args: [connector] } } }, null, 2) + "\n");
// Git then leaves the folder out, this file too. One that is there already stays as it is.
if (!existsSync(join(out, ".gitignore"))) writeFileSync(join(out, ".gitignore"), "*\n");
console.log("The plugin was written. It holds paths of this computer, so do not commit it. To undo, delete the folder:\n  " + out);
