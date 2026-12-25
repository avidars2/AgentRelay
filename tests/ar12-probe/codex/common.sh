# Sourced by start.sh and server.sh, which set fail first. Sets here, root and
# codex, and turns the positional parameters into the options that switch off
# the servers named in AR12_DENY_MCP.
here=$(cd "$(dirname "$0")/.." && pwd)
root=${AR12_ROOT:-$(cd "$here/../.." && pwd)/ignored/ar12}
codex=${CODEX_BIN:-$HOME/.vscode/extensions/openai.chatgpt-26.1218.51550-darwin-arm64/bin/macos-aarch64/codex}
(umask 077; mkdir -p "$root/ws-codex" "$root/probe-codex")
root=$(cd "$root" && pwd)
case "$root$here" in *[\"\\\$\`]*) fail "A path holds a quote, a backslash or \$: $root" ;; esac
set -f
set --
for name in $(printf %s "${AR12_DENY_MCP:-}" | tr , ' '); do
  case "$name" in *[!A-Za-z0-9_-]*) fail "AR12_DENY_MCP: not a server name: $name" ;; esac
  set -- "$@" -c "mcp_servers.$name.enabled=false"
done
[ $# -gt 0 ] || echo "Warning: AR12_DENY_MCP is empty, so this chat can use your other MCP servers." >&2
