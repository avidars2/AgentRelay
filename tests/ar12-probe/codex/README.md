# Codex wake probe

Results and the VS Code panel steps: [wake-probe-codex.md](../../../docs/ar12/wake-probe-codex.md).
Needs Node 24.19.0 and Python 3. State goes to `ignored/ar12` of this
checkout (`AR12_ROOT` changes it). Nothing here edits `~/.codex`.

| File | What it does |
| --- | --- |
| `start.sh <state-dir> --no-daemon` | Starts one terminal chat in a pseudo terminal of ours, read-only, with the probe server as `-c` overrides |
| `server.sh <socket>` | Our own app server on a Unix socket. Then `start.sh <state-dir> --remote unix://<socket>` |
| `panel-config.mjs [server.mjs] [--force]` | Writes `ws-codex/.codex/config.toml`, the project file for the panel phase. Refuses to change an existing one without `--force` |
| `panel-like.mjs [minutes]` | A private app server on stdio with one thread, as the extension runs it |
| `wake.mjs <chat id>` | Leaves a message, runs `codex queue`, times the chat's own `inbox` call |
| `usage.mjs <chat id>` | Tokens per turn, from the session file of that chat only |

```sh
D=$(mktemp -d)
tests/ar12-probe/codex/start.sh $D/s1 --no-daemon &
python3 tests/ar12-probe/pty-session.py $D/s1 --screen     # look before typing
python3 tests/ar12-probe/pty-session.py $D/s1 --send "Call the join tool of agentrelay-probe with label test, then stop."
python3 tests/ar12-probe/pty-session.py $D/s1 --key enter
node tests/ar12-probe/codex/wake.mjs <chat id from probe-codex/chats>
kill $(cat $D/s1/pid)
```

Look at the screen before typing. A trust question or an update question can
be open, and typed keys would answer it. `typed.jsonl` in the state directory
holds everything that was typed. `CODEX_BIN` and `CODEX_MODEL` choose others.

`AR12_DENY_MCP` is empty by default. Name your own MCP servers there, comma
separated, to turn them off for the session. Name only servers that your Codex
config has.
