#!/bin/sh
# A Codex app server of our own in the foreground, on a Unix socket, for the
# shared-server try. It is not the managed daemon of the user and leaves that
# one alone. End it with ctrl-c or kill.   server.sh <socket path>
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
root=${AR12_ROOT:-$(cd "$here/../.." && pwd)/ignored/ar12}
codex=${CODEX_BIN:-$HOME/.vscode/extensions/openai.chatgpt-26.1218.51550-darwin-arm64/bin/macos-aarch64/codex}
unset CODEX_COMPANION_SESSION_ID CODEX_THREAD_ID 2>/dev/null || true
socket=$1; shift
cd "$root/ws-codex"
root=$(cd .. && pwd)
# AR12_DENY_MCP names your own MCP servers to turn off, comma separated.
for name in $(echo "${AR12_DENY_MCP:-}" | tr , ' '); do set -- "$@" -c "mcp_servers.$name.enabled=false"; done
p=mcp_servers.agentrelay-probe
# The trust entry covers the probe's own empty folder, for this process only.
exec "$codex" app-server --listen "unix://$socket" --disable apps --disable plugins \
  -c "projects={\"$root/ws-codex\"={trust_level=\"trusted\"}}" -c 'notify=[]' \
  -c "$p.command=\"$(command -v node)\"" -c "$p.args=[\"$here/server.mjs\"]" \
  -c "$p.env={AR12_PROBE_DIR=\"$root/probe-codex\"}" \
  -c "$p.default_tools_approval_mode=\"approve\"" "$@"
