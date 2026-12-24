#!/bin/sh
# Starts one new interactive Codex terminal session with the probe server, for
# this run only. Nothing in ~/.codex is edited: every setting is a -c override.
#   start.sh <state-dir>                                 always --no-daemon
#   start.sh <state-dir> --remote unix:///<socket>       our own server (server.sh)
# Every other argument is refused: resume, fork or queue would reach threads of
# the user, and without --no-daemon the session joins the user's own daemon.
set -eu
fail() { echo "$1
usage: start.sh <state-dir> [--no-daemon | --remote unix:///<absolute socket>]" >&2; exit 2; }
state=${1:-}
case "$state" in ""|-*) fail "Give the state directory first." ;; esac
shift
case "$#:${1:-}" in
  0:|1:--no-daemon) mode=--no-daemon; socket= ;;
  2:--remote) mode=--remote; socket=$2
    case "$socket" in unix:///?*) ;; *) fail "Refused --remote $socket" ;; esac
    case "${socket#unix://}" in *[!A-Za-z0-9._/+-]*) fail "Refused --remote $socket" ;; esac ;;
  *) fail "Refused arguments: $*" ;;
esac
model=${CODEX_MODEL:-gpt-6-luna}
case "$model" in -*) fail "Refused CODEX_MODEL: $model" ;; esac
. "$(dirname "$0")/common.sh"
echo "target folder: $root/ws-codex"
p=mcp_servers.agentrelay-probe
exec python3 "$here/pty-session.py" "$state" -- "$codex" "$mode" ${socket:+"$socket"} --no-alt-screen \
  -C "$root/ws-codex" -s read-only -a never -m "$model" \
  --disable apps --disable plugins \
  -c 'model_reasoning_effort="low"' -c 'notify=[]' \
  -c "$p.command=\"$(command -v node)\"" -c "$p.args=[\"$here/server.mjs\"]" \
  -c "$p.env={AR12_PROBE_DIR=\"$root/probe-codex\"}" \
  -c "$p.default_tools_approval_mode=\"approve\"" "$@"
