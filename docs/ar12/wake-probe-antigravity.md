# AR12.1 · Antigravity wake probe

Run on 2026-12-24, macOS on Apple silicon, `agy` 1.6.4, Google sign-in. Issue
#58. Kit:
[tests/ar12-probe/antigravity](../../tests/ar12-probe/antigravity/README.md).

**An idle Antigravity terminal chat was woken with nothing typed.** The chat
starts one background MCP call that returns only when a message waits. The
turn ends, no model works, and the client itself starts a turn when the call
returns. This is a documented setting of an MCP tool, `background: "always"`
([MCP configuration](https://antigravity.google/docs/mcp)), and it works from
a file in one folder. The builder of this kit did not try the VS Code panel.
The owner and the orchestrator did later the same day, and **the panel chat
woke**: see [First run in the real panel](#first-run-in-the-real-panel).

## The route

`.agents/mcp_config.json` in the folder adds two servers: the probe and
`agentrelay-listen`. The second has one tool, `listen`, with
`background: "always"`, `eager: true` and `timeoutSeconds: -1`. It returns the
fixed notice and never the message. It finds its chat by
`_meta["antigravity.google/conversation_id"]`, which the client puts in every
call, so the model passes nothing. The chat is told once:

> Call join of agentrelay-probe with label X. Then call listen of
> agentrelay-listen (no arguments) and end your turn at once. Each time listen
> ends, call inbox of agentrelay-probe once, call listen again, and end your
> turn.

The notice reaches the model as the result of its own tool call and not as the
user's words, which is better than `codex queue`.

## What was run

Model `gemini-4-neon-low`, `--no-server`, `--mode plan`, `--settings` with
`useG1Credits: false`, deny rules for commands, files, URLs and the user's own
MCP server, and allow rules for the two probe servers. The kit denies the
user's servers only when `AR12_DENY_MCP` names them, and warns when it is
empty. Nothing under `~/.gemini` was edited. The folder was trusted for the
session only, with `trustedWorkspaces` in `--settings`.

| # | Scenario | Result | Seconds to inbox |
| --- | --- | --- | --- |
| 1 | join | `_meta` gives the conversation id | |
| 2 | probe `wait` in the background, message 13 s after the chat went idle | woken | 3.8 |
| 3 | `listen`, idle 43 s | woken | 4.1 |
| 4 | second time, 9 s after the chat went idle again | woken | 3.4 |
| 5 | user types "Say OK." while `listen` runs | normal turn, `listen` goes on | |
| 6 | `listen`, idle 10 min 35 s | woken | 4.8 |
| 7 | a turn is stopped with Esc, then a message | `listen` returned, chat **not woken** in 40 s | |
| 8 | then the user sends "Say OK." | the chat reads its inbox and listens again | 4 after the user's text |
| 9 | `/schedule` every minute, 2 iterations | both ran, the chat looked twice and found nothing | on the timer |
| 10 | `agentapi send-message <conversation> <notice>` as a plain command | refused: `ANTIGRAVITY_LS_ADDRESS is not set` | |
| 11 | `agy -p --conversation <id>` while the terminal has it open | a turn in a second process with its own probe server. The open terminal showed nothing | |
| 12 | headless `stream-json`, one process, two lines | two turns, join and inbox | |
| 13 | `agy server run` | stopped after 22 s, see below | |

An earlier version of `listen` wanted the chat id as an argument. The model
passed the wrong name and needed several calls, so the argument was removed.
The version in these runs also ended after 12 hours with "Nothing waits. Do
nothing." No run here reached that. It would probably have cost a turn and
left the chat deaf, so the limit was removed afterwards.

**Turns spent:** about 23 in our conversations. The panel run came later and
is not counted: at least five more, the join and four wakes.

### What the shared server did

Starting a shared server (`agy server run`) resumed four interrupted
conversations within seconds, two of which were not the test's. It was stopped
after 22 seconds. The server ran model turns in them, and the deny rules of the
test's session did not apply to them.

The changelog says that automatic resumption "runs only in headless server
modes". `agy server start` and `agy agentview` start the same kind of server.
The try was not repeated, the server script was removed from the kit, and no
prompt was sent through a shared server. A test chat that is ended while it
listens can be resumed in the same way later, so delete test conversations
with `agy conversations clean` and their ids.

**AgentRelay must never start a shared server on a user's computer.** The
kit's `start.sh` always passes `--no-server` and refuses other options.

## Cost

Tokens the client reported to its status line. "New" is input that was not
read from the cache.

| What | Model calls | New input | Cached input | Output |
| --- | --- | --- | --- | --- |
| Wake: read the inbox, listen again, stop (#4) | 3 | 7,455 | 41,415 | 130 |
| The same after 10 min idle (#6), less read from the cache | 3 | 22,071 | 31,341 | 142 |
| One scheduled look (#9) | 2 | about 4,400 | about 26,800 | about 100 |
| Empty poll, typed | 2 | 18,031 | 13,447 | 118 |
| Waiting | 0 | 0 | 0 | 0 |

`/schedule` every minute would be 60 looks an hour whether or not anything
waits. `listen` costs only when something does, or if it ends without a
message.

## Every way to start or feed a turn

Kind (a) starts a turn in an idle chat on an outside event. Kind (b) only adds
context to a turn that happens anyway. Kind (c) runs on a timer.

| Mechanism | Kind | Where | Folder scope | Evidence |
| --- | --- | --- | --- | --- |
| Background MCP tool call (`background: "always"`) | a | MCP page lists the App, CLI, IDE and the VS Code extension | yes, `.agents/mcp_config.json` | **run** in the CLI and four times in the VS Code panel |
| Background shell command that ends (`run_command`) | a | App and CLI changelogs speak of background-task wakeups | the chat starts it | read. Commands were denied here |
| `/schedule`, tool `schedule` | c. Cron, so at least 1 minute. A one-shot timer takes seconds | App, CLI, VS Code extension | in the chat | **run** in the CLI |
| [Hooks](https://antigravity.google/docs/hooks) `PreInvocation`, `PostInvocation` | b, `injectSteps` with a `systemMessage` | App, CLI, IDE and the VS Code extension | yes, `.agents/hooks.json` | read |
| Hook `Stop` with `decision: "continue"` | b, keeps a turn from ending. A hook that waits inside it holds the turn open | same | yes | read |
| [Sidecar](https://antigravity.google/docs/sidecars) with `agentapi send-message` | a | App only. The CLI, `--hub` and workspace plugins do not run sidecars | no, `~/.gemini/config/` | read |
| [Automation](https://antigravity.google/docs/commands/automation) | c | App | no, it is a sidecar | read |
| [SDK triggers](https://antigravity.google/docs/sdk/lifecycle) (`every`, `on_file_change`, own coroutine) | a | only an agent that our Python program owns | not an existing chat | read |
| `agy --input-format stream-json` | a | only a conversation that our program owns | not an existing chat | **run** |
| [Remote Control](https://antigravity.google/docs/remote-control/) | a human sends a prompt from a phone or the web and it streams into the open terminal | App and CLI, not the extension | no | read. Left off as ordered. No interface for a program is documented |
| `agy server`, `agy --server`, `agy agentview` | terminals share live state, a human types | CLI | no | started once, see above. No subcommand submits a prompt |
| [`agy --hub`](https://antigravity.google/docs/cli/hub) | a human types in a local web page | CLI | no | read. No API for a program is documented |
| Extension command that takes a prompt | none | VS Code | | read in the manifest of 1.14.0 |

**`agentapi`** needs `ANTIGRAVITY_LS_ADDRESS`, which no documentation page
names and which the runtime gives to its own children. Finding that address
from outside would mean an undocumented interface, so that try ended there.
The App route would need this file, which was **not** written:

```json
{ "description": "AgentRelay wake", "command": "node", "args": ["wake.js"], "restart_policy": "on-failure" }
```

at `~/.gemini/config/sidecars/agentrelay-wake/sidecar.json`, a `wake.js` that
runs `agentapi send-message <conversation> <fixed notice>`, and
`"sidecars": {"agentrelay-wake": {"enabled": true}}` in
`~/.gemini/config/config.json`. It serves the desktop App only.

**The extension's server.** Each VS Code window runs
`agy --hub --hub-port=<port> --app_data_dir=antigravity --add-dir=<folder>`
(seen in the process list). `agy server` keeps its state in
`~/.gemini/antigravity-cli`. So `agy --server` and `agy agentview` look at
another store, and nothing documented lets them see or drive a panel chat.
The builder did not test this or contact a running window. In the later panel
run the log of the probe shows no resumed conversation. It records only calls
to the probe, so it could not show one that did not call it.

## Limits

- **After Esc** the result waits for the user's next turn, as with Codex.
- **One listen, one wake.** The chat must call `listen` again each time. If the
  model forgets, the chat only answers on request. The service can see this: no
  `listen` call is open. A `PreInvocation` hook could remind it.
- **A restart ends it.** The client reports "All your background tasks have
  been stopped due to server restart". Then the chat needs one user turn.
- **Queued text in the App.** Its changelog says that background tasks can hold
  back a queued user message after a turn ends, with "Send Now" to release it.
  In the terminal, a typed message ran at once (#5). Check this in the panel.
- **Tools load late.** A chat that starts before the servers are ready gets
  `listen` as a lazy tool and must read a schema file first. Wait for both
  check marks in `/mcp`.
- **Plan mode.** `--mode plan` made the chat write a plan instead of calling
  the tool, until it was told that tools need no plan. The CLI also warns that
  "--mode plan has no effect while slash command expansion is disabled". Tries
  11 and 12 passed both options, so only the deny rules held there. The AR6
  guest in `src/neon.ts` passes both as well. Its code also requires that the
  client reports the `request-review` mode, and it denies MCP tools besides
  commands, files and URLs. Whether plan mode is active there is tracked in
  [issue #68](https://github.com/avidars2/AgentRelay/issues/68).

## VS Code panel phase, about five minutes

**No user-level change is needed.** The MCP page covers the extension and
documents `.agents/mcp_config.json` for the CLI and the IDE. It does not say
in so many words that the extension reads the folder file, but it did in the
run below.

Orchestrator, before:

```sh
export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$PATH"
node tests/ar12-probe/antigravity/setup.mjs   # --force overwrites an existing config
```

Owner:

1. In VS Code, File, New Window, then Open Folder:
   `<repository>/ignored/ar12/ws-agy`. Trust it if asked.
2. Open the Antigravity panel and wait half a minute for the servers. Start a
   new conversation with the cheapest Gemini model, not in plan mode, and type:
   `Call join of agentrelay-probe with label agy-panel, then inbox once. Then call listen of agentrelay-listen (no arguments) and end your turn at once. Each time listen ends, call inbox of agentrelay-probe once, call listen again, and end your turn.`
3. MCP tools ask by default. Allow `join`, `inbox` and `listen` for this
   conversation. Without that, a wake stops at a question.
4. Leave the chat open and do not type.

Orchestrator, after a minute:

```sh
grep -l agy-panel ignored/ar12/probe-agy/chats/*.json   # gives <chat id>
node tests/ar12-probe/antigravity/wake.mjs <chat id>
```

`"listening":true` and `"woken":true` are the proof. Do not type during the
wait: the log cannot tell a typed look at the inbox from a wake. Still to
repeat: a typed message while it listens, after Stop, with another
conversation shown, after a window reload.

If the tools do not appear, the one user-level change is to add the two
entries of `ignored/ar12/ws-agy/.agents/mcp_config.json` under `mcpServers` in
`~/.gemini/config/mcp_config.json`, beside what is there, and to reload the
window. That needs the owner's yes and adds both servers to every Antigravity
chat until it is removed.

### First run in the real panel

Run on 2026-12-24 by the owner and the orchestrator, after this report was
written. The Antigravity extension for VS Code, which runs `agy --hub` for
each window (agy 1.6.4), Google sign-in. Nothing in the user's own settings
was changed: the extension loaded both servers from the folder's
`.agents/mcp_config.json`.

The chat joined, called `inbox` once, called `listen`, and its turn ended.
41 seconds later a message was set to wait. `listen` returned, the client
started a turn, and the chat called `inbox` 3.5 seconds after the trigger.
It then called `listen` again by itself.

That second `listen` had waited for 13 minutes and 50 seconds when the next
message was set to wait. The chat called `inbox` 5.1 seconds after the
trigger, and listened again.

Two more followed. After about 90 minutes of listening the chat called `inbox`
3.5 seconds after the trigger, and after about 3 hours and 50 minutes 3.7
seconds after it.

The chat had the user's other MCP servers available, and the deny rules of
`session-settings.json` did not apply: they belong to `agy --settings`, which
only the terminal sessions get.

All four worked. This is the test kit in the real VS Code panel, not the built plugin and service.
Stop, a window reload and `/clear` in the panel are still not proven.

## Not established

In the panel: Stop, a window reload, `/clear`, and another conversation shown. In a
terminal: `listen` for hours. Anywhere: `listen` over sleep or a lost network. Whether a
background shell command wakes a chat. Hooks.
