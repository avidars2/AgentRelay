#!/bin/sh
# Starts one interactive Antigravity terminal session with the probe server.
#   start.sh <state-dir> [--force]     --force overwrites an existing config
# The session always has its own embedded server (--no-server). A shared server
# resumes the user's own conversations, so nothing here can ask for one: every
# other argument is refused and never reaches the client.
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
root=${AR12_ROOT:-$(cd "$here/../.." && pwd)/ignored/ar12}
usage() { echo "$1
usage: start.sh <state-dir> [--force]   (always --no-server, no other client options)" >&2; exit 2; }
state=${1:-}
case "$state" in ""|-*) usage "Give the state directory first." ;; esac
shift
force=
for arg in "$@"; do
  case "$arg" in
    --no-server) ;; # always on
    --force) force=--force ;;
    *) usage "Refused argument: $arg" ;;
  esac
done
model=${AGY_MODEL:-gemini-4-neon-low}
case "$model" in -*) usage "Refused AGY_MODEL: $model" ;; esac
case "$state" in /*) ;; *) state=$PWD/$state ;; esac
# Also proves that session-settings.json is the kit's own, with sharedServer off.
node "$here/antigravity/setup.mjs" $force
root=$(cd "$root" && pwd)
cd "$root/ws-agy"
exec python3 "$here/pty-session.py" "$state" -- "${AGY_BIN:-$HOME/.gemini/bin/agy}" --no-server \
  --model "$model" --mode plan --settings "$root/ws-agy/session-settings.json"
