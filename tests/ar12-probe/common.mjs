// Shared by the kit's scripts. server.mjs and claude/plugin stand alone, because
// make.mjs copies them to another folder.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function stop(text) { console.error(text); process.exit(1); }

// AR12_ROOT, or ignored/ar12 of the checkout that holds this file. Empty means not set.
export const root = resolve(process.env.AR12_ROOT || join(dirname(fileURLToPath(import.meta.url)), "../../ignored/ar12"));
// The path goes into TOML strings and into one shell command line.
if (/["\\$`\n]/.test(root)) stop("The state folder's path may not hold a quote, a backslash, $ or a line end.");

export const notice = "AgentRelay: a message waits. Call the inbox tool of agentrelay-probe.";
export const isId = id => /^[0-9a-f]{6}$/.test(id ?? "");
export const readLines = file => existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];
export const ownEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDE|CODEX|ANTIGRAVITY|AGY|VSCODE|AI_AGENT)/.test(key)));

// A number of at least 1, or stop: NaN would end the watching at once, after a paid turn.
export function count(text, normal) {
  if (text === undefined) return normal;
  return /^[1-9][0-9]{0,5}$/.test(text) ? Number(text) : stop(`Not a number from 1 to 999999: ${text}`);
}

// The chats that joined. Files that are not whole chat files are skipped.
export function joinedChats(dir) {
  if (!existsSync(join(dir, "chats"))) return [];
  return readdirSync(join(dir, "chats")).filter(name => isId(name.slice(0, -5)) && name.endsWith(".json")).flatMap(name => {
    try {
      const chat = JSON.parse(readFileSync(join(dir, "chats", name), "utf8"));
      return typeof chat?.joined === "string" && chat.id === name.slice(0, -5) ? [chat] : [];
    } catch { return []; }
  }).sort((a, b) => a.joined.localeCompare(b.joined));
}

export function setTrigger(dir, id, number) {
  mkdirSync(join(dir, "trigger"), { recursive: true, mode: 0o700 });
  const draft = join(dir, `.trigger-${id}`);
  writeFileSync(draft, String(number));
  renameSync(draft, join(dir, "trigger", id));
}

// The user's own MCP servers to turn off, from AR12_DENY_MCP.
export function denied() {
  const names = (process.env.AR12_DENY_MCP ?? "").split(",").filter(Boolean);
  for (const name of names) if (!/^[A-Za-z0-9_-]+$/.test(name)) stop(`AR12_DENY_MCP: not a server name: ${name}`);
  if (!names.length) console.error("Warning: AR12_DENY_MCP is empty, so this chat can use your other MCP servers.");
  return names;
}

// Writes files = { name: text } into folder. An existing file with other content
// may serve a live test, so without force nothing at all is written.
export function writeConfigs(folder, files, force) {
  console.log(`target folder: ${folder}`);
  const linked = Object.keys(files).flatMap(name => [folder, dirname(join(folder, name)), join(folder, name)])
    .find(path => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink());
  if (linked) stop(`Refused. This is a symbolic link: ${linked}`);
  const differs = Object.keys(files).filter(name => existsSync(join(folder, name)) && readFileSync(join(folder, name), "utf8") !== files[name]);
  if (differs.length && !force) stop(`Refused. These exist with other content: ${differs.join(", ")}\nGive --force to overwrite them, or set AR12_ROOT to another folder.`);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), text);
  }
}
