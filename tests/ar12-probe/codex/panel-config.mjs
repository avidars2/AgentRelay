// Writes .codex/config.toml for the probe server into ignored/ar12/ws-codex,
// the folder that the VS Code panel phase opens. A project file: nothing under
// ~/.codex is written. Codex reads it only when the folder is trusted.
//   node panel-config.mjs [server.mjs] [--force]
// Without --force an existing config is not overwritten.
// The file only adds the probe: the panel chat keeps the user's other MCP servers.
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { root, writeConfigs } from "../common.mjs";

const args = process.argv.slice(2);
const server = resolve(args.find(arg => arg !== "--force") ?? join(dirname(fileURLToPath(import.meta.url)), "../server.mjs"));
writeConfigs(join(root, "ws-codex"), { ".codex/config.toml": `[mcp_servers.agentrelay-probe]
command = ${JSON.stringify(process.execPath)}
args = [${JSON.stringify(server)}]
default_tools_approval_mode = "approve"

[mcp_servers.agentrelay-probe.env]
AR12_PROBE_DIR = ${JSON.stringify(join(root, "probe-codex"))}
` }, args.includes("--force"));
console.error("Note: the panel chat can also use your other MCP servers. AR12_DENY_MCP has no effect here.");
