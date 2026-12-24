#!/bin/sh
# A Codex app server of our own in the foreground, on a Unix socket, for the
# shared-server try. It is not the managed daemon of the user and leaves that
# one alone. End it with ctrl-c or kill.
#   server.sh <absolute socket path>     nothing else is accepted
set -eu
fail() { echo "$1
usage: server.sh <absolute socket path>" >&2; exit 2; }
[ $# -eq 1 ] || fail "Give the socket path and nothing else."
socket=$1
case "$socket" in /?*) ;; *) fail "Refused socket: $socket" ;; esac
case "$socket" in *[!A-Za-z0-9._/+-]*) fail "Refused socket: $socket" ;; esac
. "$(dirname "$0")/common.sh"
unset CODEX_COMPANION_SESSION_ID CODEX_THREAD_ID 2>/dev/null || true
cd "$root/ws-codex"
p=mcp_servers.agentrelay-probe
# The trust entry covers the probe's own empty folder, for this process only.
exec "$codex" app-server --listen "unix://$socket" --disable apps --disable plugins \
  -c "projects={\"$root/ws-codex\"={trust_level=\"trusted\"}}" -c 'notify=[]' \
  -c "$p.command=\"$(command -v node)\"" -c "$p.args=[\"$here/server.mjs\"]" \
  -c "$p.env={AR12_PROBE_DIR=\"$root/probe-codex\"}" \
  -c "$p.default_tools_approval_mode=\"approve\"" "$@"
