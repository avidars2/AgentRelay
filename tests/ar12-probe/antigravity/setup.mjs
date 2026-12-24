// Writes the two files that one probe run needs, both in ignored/ar12/ws-agy:
//   .agents/mcp_config.json   the two probe servers, for this folder only
//   session-settings.json     for agy --settings, which is never saved
// Nothing under ~/.gemini is written.
//   node setup.mjs [--force]  without --force an existing config is not overwritten
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { root, writeConfigs } from "../common.mjs";

const folder = join(root, "ws-agy");
const here = dirname(fileURLToPath(import.meta.url));
const server = resolve(here, "../server.mjs");
const files = {};
const save = (name, value) => { files[name] = JSON.stringify(value, null, 2) + "\n"; };
const env = { AR12_PROBE_DIR: join(root, "probe-agy") };
save(".agents/mcp_config.json", { mcpServers: {
  "agentrelay-probe": { command: process.execPath, args: [server], env,
    // Eager, because a lazy tool makes the agent read a schema file, which is denied.
    // wait runs in the background: the turn ends, and the result wakes the chat.
    tools: { join: { eager: true }, inbox: { eager: true }, wait: { eager: true, background: "always" } } },
  "agentrelay-listen": { command: process.execPath, args: [join(here, "listen.mjs")], env,
    timeoutSeconds: -1, tools: { listen: { eager: true, background: "always" } } }
} });
// Deny goes before allow, so mcp(*) cannot be denied here. Name each other
// server of yours in AR12_DENY_MCP, comma separated. Default: none.
const others = (process.env.AR12_DENY_MCP ?? "").split(",").filter(Boolean);
save("session-settings.json", {
  useG1Credits: false, sharedServer: "off", trustedWorkspaces: [folder],
  statusLine: { command: `"${process.execPath}" "${join(here, "usage-line.mjs")}" "${join(root, "probe-agy")}"` },
  permissions: {
    allow: ["mcp(agentrelay-probe/*)", "mcp(agentrelay-listen/*)"],
    deny: ["command(*)", "read_file(*)", "write_file(*)", "read_url(*)", "execute_url(*)", ...others.map(name => `mcp(${name}/*)`)]
  }
});
writeConfigs(folder, files, process.argv.includes("--force"));
mkdirSync(join(root, "probe-agy"), { recursive: true });
