# Wake probe for Claude Code (AR12.1)

A plugin that joins a chat to the stand-in server `../server.mjs` and wakes
it when `trigger/<id>` appears. Results and the VS Code steps are in
[wake-probe-claude.md](../../../docs/ar12/wake-probe-claude.md).

| Variant | How it wakes | How it finds its chat |
| --- | --- | --- |
| `mod` | `plugin/hooks/register.js` calls `$.prompt.submit` | the id in the result of the chat's own `join` or `inbox` call |
| `rewake` | `plugin/scripts/watch.mjs`, a `PostToolUse` hook with `asyncRewake`, ends with code 2 | the same, from the hook's input |
| `monitor` | the same script as a plugin monitor prints a line | the joined chat whose server has the same client process above it |
| `none` | no waker | |

All three say one fixed notice and never what the trigger holds.

```sh
P=/absolute/path/probe-state            # calls.jsonl, chats/, trigger/, wakes/
K=/new/folder/inside/this/checkout      # the server needs a node_modules above it
node tests/ar12-probe/claude/make.mjs --out $K --probe $P --variant mod

# one terminal session, no change to any settings
claude --model haiku --plugin-dir $K
# or for one folder, also in the VS Code panel: --out <folder>/.claude/skills/agentrelay-probe

# in the chat: Call the join tool of agentrelay-probe once and do nothing else.
export AR12_PROBE_DIR=$P
node tests/ar12-probe/trigger.mjs list
node tests/ar12-probe/trigger.mjs last 1     # or <id> <number>
node tests/ar12-probe/trigger.mjs result     # seconds from trigger to inbox call
```

A wake is proven only by an `inbox` call in `calls.jsonl` after the trigger.
`make.mjs` writes one variant at a time, into a missing or empty folder.
`--force` replaces a probe plugin that is there, also one that a live chat
uses. It refuses a folder that holds anything else.
