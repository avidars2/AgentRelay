#!/bin/sh
# Starts one interactive Codex terminal session with the probe server, for this
# run only. Nothing in ~/.codex is edited: every setting is a -c override.
#   start.sh <state-dir> [extra codex options, e.g. --remote unix:///path]
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
root=${AR12_ROOT:-$(cd "$here/../.." && pwd)/ignored/ar12}
codex=${CODEX_BIN:-$HOME/.vscode/extensions/openai.chatgpt-26.1218.51550-darwin-arm64/bin/macos-aarch64/codex}
state=$1; shift
mkdir -p "$root/ws-codex" "$root/probe-codex"
root=$(cd "$root" && pwd)
echo "target folder: $root/ws-codex"
# AR12_DENY_MCP names your own MCP servers to turn off, comma separated.
for name in $(echo "${AR12_DENY_MCP:-}" | tr , ' '); do set -- "$@" -c "mcp_servers.$name.enabled=false"; done
p=mcp_servers.agentrelay-probe
exec python3 "$here/pty-session.py" "$state" -- "$codex" "$@" --no-alt-screen \
  -C "$root/ws-codex" -s read-only -a never -m "${CODEX_MODEL:-gpt-6-luna}" \
  --disable apps --disable plugins \
  -c 'model_reasoning_effort="low"' -c 'notify=[]' \
  -c "$p.command=\"$(command -v node)\"" -c "$p.args=[\"$here/server.mjs\"]" \
  -c "$p.env={AR12_PROBE_DIR=\"$root/probe-codex\"}" \
  -c "$p.default_tools_approval_mode=\"approve\""
