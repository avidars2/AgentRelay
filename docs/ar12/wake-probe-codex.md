# AR12.1 · Codex wake probe

Run on 2026-12-24, macOS on Apple silicon, ChatGPT login. Issue #58. Kit:
[tests/ar12-probe/codex](../../tests/ar12-probe/codex/README.md).

**An idle Codex chat was woken by `codex queue`, with nothing typed, in every
try where it had not been stopped.** A chat that was stopped with Esc did not
wake (#5). Waking worked in the plain terminal client, on a shared server and on
a private stdio app server, which is how the extension runs Codex. The builder
of this kit did not try the VS Code panel. The owner and the orchestrator did
later the same day, and **the panel chat woke**: see
[First run in the real panel](#first-run-in-the-real-panel).

A wake counts only when `calls.jsonl` shows the chat's own `inbox` call after
the trigger. The call also carries `turn_trigger: "queue"` in `_meta`, which
typed text does not: that was `"user"` in the terminal and `"composer"` in the
panel. A program should test for `queue` and never for `user`.

## What was run

Client "extension" is the binary inside extension 26.1218.51550,
0.180.0-alpha.5.1. Model `gpt-6-luna` ("fast and affordable") at effort low,
sandbox read-only, approvals never, the probe's tools approved by
`default_tools_approval_mode`. Apps, plugins, `notify` and the user's other MCP
servers were off for these runs. The kit turns those servers off only when
`AR12_DENY_MCP` names them, and warns when it is empty.

| # | Client and mode | Scenario | Woken | Seconds to inbox |
| --- | --- | --- | --- | --- |
| 1 | extension, terminal, `--no-daemon` | join | gives `_meta.threadId` | |
| 2 | same | idle 75 s, queue | yes | 8.7 |
| 3 | same | second time, 18 s later | yes | 11.5 |
| 4 | same | queue while a turn runs | yes, as its own turn right after that turn ended | 24.3 |
| 5 | same | turn stopped with Esc, then queue | **no** in 50 s | |
| 6 | same | then the user sends "Say OK." | the queued notice runs right after that turn | 2.6 after the user's turn began |
| 7 | same | idle 10 min 40 s, queue | yes | 2.4 |
| 8 | extension, terminal on our own app server (`--remote unix://`) | idle 57 s, plain `codex queue` | yes | 4.2 |
| 9 | same | `codex queue --remote unix://` the same socket | yes | 1.3 |
| 10 | extension, private stdio app server, one subscribed client, project config | idle 58 s, queue | yes | 7.5 |
| 11 | CLI 0.179.0, terminal, `--no-daemon` | idle 55 s, queue | yes | 8.4 |

The plain command woke an idle chat in 2.4 to 11.5 seconds. That fits a look
at the queue every 10 seconds. The 1.3 seconds of #9 need `--remote` to the
server that holds the thread, here one that the tester had started.

**Turns spent:** 17 model turns, one of them stopped. The panel run came
later and is not counted: at least five more, the join and four wakes.

**Thread id.** `_meta.threadId` and `_meta["x-codex-turn-metadata"].thread_id`
were both present and equal. `CODEX_THREAD_ID` was not in the MCP server's
environment.

**What the chat sees.** The notice appears as a normal user message
(`› AgentRelay: a message waits. ...`) and reaches the model with
`role: "user"`. Nothing marks it as coming from a program. This is why the
text must stay fixed.

## Cost

Tokens that Codex recorded for these threads. A real chat with apps, plugins
and a longer history pays for that context as well.

| Turn | Model calls | Input | Of it cached | Output |
| --- | --- | --- | --- | --- |
| Wake, message read | 2 | 24,750 to 26,554 | all but 112 to 160 | 35 |
| Empty poll, typed | 2 | 25,261 | all but 112 | 41 |
| Wake that finds nothing | 2 | 25,751 | all but 124 | 40 |
| Join | 3 | 36,346 to 36,420 | about 33,700 | 99 to 127 |

A wake costs the same as an empty poll. An idle chat spends nothing. How
much of a plan one turn uses is unknown.

## Limits

- **After Stop** the notice waits in the queue and starts only after the
  user's next turn. Waiting notices then run one after the other, so never
  queue a second notice for a chat that has not read its inbox. `wake.mjs`
  refuses while a message waits. That does not cover `--empty`, which leaves
  no message: do not repeat it before the chat has answered.
- **The thread must be loaded.** The
  [app server](https://learn.chatgpt.com/docs/app-server) unloads a thread
  once its last client has left and it was idle for 60 seconds
  (`thread_unload_delay_secs`). Whether the panel leaves a thread when another
  chat is shown is unknown. Users report wakes that stop after about three
  hours in the desktop app
  ([61773](https://github.com/openai/codex/issues/61773)).
- **`codex queue` succeeds even if nothing is woken.** Only the inbox call is
  proof. `--resume` was not used: it fails while another process holds the
  thread ([63991](https://github.com/openai/codex/issues/63991)).
- **The user's daemon.** `codex queue` without `--remote` contacts the user's
  app-server daemon when one runs. In the test it only stored the message. A
  terminal started without `--no-daemon` joins that daemon. That was not
  tried, to leave the user's daemon alone.
- **Reports of an idle terminal that is not woken** were not reproduced.

## Adding context to a turn that happens anyway

Documented only, not run. [Hooks](https://learn.chatgpt.com/docs/hooks) work
from a trusted project's `.codex/hooks.json` and need the user's trust review.

- `UserPromptSubmit`, `SessionStart`, `PreToolUse` and `PostToolUse` can return
  `additionalContext`, which reaches the model as developer context. That can
  say "a message waits" with no extra turn, and not as the user's words.
- `Stop` can return `decision: "block"` with a reason, and the chat goes on
  with that reason as a new prompt. That can read the inbox before the chat
  goes idle.
- A background hook (`async`) that ends while no turn runs waits for the next
  user turn. "Finishing a background hook doesn't start a new turn." So Codex
  has no hook that wakes an idle chat.

## VS Code panel phase, about five minutes

**No user-level change is needed.** The app server of the extension's own
binary loaded the probe from a project file, once `~/.codex/config.toml`
trusts the repository above it. That was checked with `config/read` and the
server's start, without a model turn.

Orchestrator, before:

```sh
export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$PATH"
node tests/ar12-probe/codex/panel-config.mjs   # --force overwrites an existing config
```

It writes `ignored/ar12/ws-codex/.codex/config.toml`, with absolute paths:

```toml
[mcp_servers.agentrelay-probe]
command = "<absolute path of node>"
args = ["<repository>/tests/ar12-probe/server.mjs"]
default_tools_approval_mode = "approve"

[mcp_servers.agentrelay-probe.env]
AR12_PROBE_DIR = "<repository>/ignored/ar12/probe-codex"
```

Owner:

1. In VS Code, File, New Window, then Open Folder:
   `<repository>/ignored/ar12/ws-codex`. Trust it if asked. A new window is
   needed so that the installed extension is the one that runs: a window that
   was open before an update keeps the older one.
2. Open the Codex panel, start a new chat, choose the cheapest model and type:
   `Call the join tool of agentrelay-probe with label codex-panel, then stop.`
3. Leave the chat open and do not type.

Orchestrator, after a minute:

```sh
grep -l codex-panel ignored/ar12/probe-codex/chats/*.json   # gives <chat id>
node tests/ar12-probe/codex/wake.mjs <chat id>
```

`"woken":true` with `"turnTrigger":"queue"` is the proof. The owner should see
the notice and `RECEIVED` appear. Still to repeat: another chat shown in the
panel, the panel hidden, after Stop, after a window reload (the chat needs no
new join for `codex queue`, but its server has a new chat id).

If the tools do not appear in the chat, the fallback is the same
`[mcp_servers.agentrelay-probe]` table in `~/.codex/config.toml` and a restart
of the extension. That is a user-level change and needs the owner's yes.

### First run in the real panel

Run on 2026-12-24 by the owner and the orchestrator, after this report was
written. The Codex extension for VS Code, version 26.1218, with the app
server it starts itself, ChatGPT login. Nothing in the user's own settings
was changed: the extension loaded the probe server from the folder's
`.codex/config.toml`.

The chat joined and was left idle for 35 seconds. `codex queue` stored the
notice for its thread, and the chat called `inbox` 11.6 seconds later. Codex
recorded the turn's trigger as `queue`.

A second notice was queued after the chat had been idle for 10 minutes and
26 seconds. The chat called `inbox` 11.7 seconds later, again with the trigger
`queue`.

Two more followed. After about 90 idle minutes the chat called `inbox` 12.2
seconds after the notice, and after about 3 hours and 50 minutes 12.0 seconds
after it.

The chat had the user's other MCP servers available. The project file only
adds the probe, and `AR12_DENY_MCP` has no effect on the panel.

All four worked. This is the test kit in the real VS Code panel, not the built plugin and service.
Stop, a window reload and `/clear` in the panel are still not proven.

## Not established

In the panel: Stop, a window reload, `/clear`, and a thread that the panel no
longer shows. In a terminal: idle for hours. Anywhere: sleep of the computer. A
chat that was open before the server was configured: one user reports that a
running desktop chat does not see a new server.
