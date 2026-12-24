# Antigravity wake probe

Results and the VS Code panel steps:
[wake-probe-antigravity.md](../../../docs/ar12/wake-probe-antigravity.md).
Needs Node 24.19.0 and Python 3. State goes to `ignored/ar12` of this checkout
(`AR12_ROOT` changes it). Nothing here edits `~/.gemini`.

| File | What it does |
| --- | --- |
| `setup.mjs` | Writes `ws-agy/.agents/mcp_config.json` (this folder only) and the settings for `agy --settings` (this session only). Refuses to change an existing config without `--force` |
| `listen.mjs` | MCP server with one tool, `listen`, that returns when a message waits. The client runs it in the background and wakes the chat with its result |
| `start.sh <state-dir> [--force]` | Runs `setup.mjs`, then starts one terminal chat in a pseudo terminal of ours, always with `--no-server`. It refuses every other option |
| `wake.mjs <chat id>` | Leaves a message and times the chat's own `inbox` call. Sends the client nothing |
| `usage-line.mjs` | Status line command that records the tokens the client reports |
| `own-conversation.mjs` | Headless try for a conversation that our program owns. Runs `setup.mjs` first |

**Do not start `agy server` or `agy agentview` for a test.** A shared server
resumes every conversation that an earlier stop interrupted, also those of the
user, and runs model turns in them. See the results.

```sh
D=$(mktemp -d)
tests/ar12-probe/antigravity/start.sh $D/s1 &
python3 tests/ar12-probe/pty-session.py $D/s1 --send "/mcp"   # wait until both servers show a check mark
python3 tests/ar12-probe/pty-session.py $D/s1 --key enter
python3 tests/ar12-probe/pty-session.py $D/s1 --key esc
python3 tests/ar12-probe/pty-session.py $D/s1 --send "<the join text from the results page>"
python3 tests/ar12-probe/pty-session.py $D/s1 --key enter
node tests/ar12-probe/antigravity/wake.mjs <chat id from probe-agy/chats>
kill $(cat $D/s1/pid)
```

`listen` has no time limit. If it ever returns without a message, because the
client cancelled or restarted it, the chat has stopped listening and a new
message does not wake it. Ask the chat to call `listen` again. `wake.mjs`
then shows `"listening":false`, unless the server of `listen` was killed
before it could log its end.

`AR12_DENY_MCP` is empty by default. Name your own other MCP servers there,
comma separated, so that the session denies them. Use the same value for
`setup.mjs` and `start.sh`, because it is part of the config. Both warn when it
is empty. `AGY_BIN` and `AGY_MODEL` choose others.
