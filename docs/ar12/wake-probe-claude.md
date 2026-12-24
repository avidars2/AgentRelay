# AR12.1 · Waking an idle Claude Code chat

Tested on 2026-12-24 on macOS for
[issue #58](https://github.com/avidars2/AgentRelay/issues/58). The kit is in
[tests/ar12-probe/claude](../../tests/ar12-probe/claude/README.md).

**Result.** A local program can make an idle Claude Code chat start a turn
and call an MCP tool, with nothing typed. Three supported mechanisms did it
in the terminal. Two of them did it in the bundled program of the VS Code
extension, driven over the same kind of JSON stream that the extension uses.
The builder of this kit tested no chat in the real VS Code panel. The owner
and the orchestrator ran [those steps](#in-the-vs-code-panel) later the same
day, and **the panel chat woke**: see
[First run in the real panel](#first-run-in-the-real-panel).

## What was run

- Terminal: `claude` 2.1.345, sessions A, B and C, one per variant, all open
  in the same folder. Plugin loaded with `--plugin-dir`.
- Terminal: the program bundled with extension 2.1.357, session D, plugin
  loaded from the folder's `.claude/skills/`.
- Panel-like host: the same bundled 2.1.357 with
  `--input-format stream-json --output-format stream-json`, stdin kept open,
  sessions E and F, plugin loaded from the folder. The extension passes
  more options than these, so this is close to the panel and not the panel.
- Sign-in: the subscription login the client already had. No API key.
- Model: Claude Haiku 5.5. Turns with a model call: **37** of about 40.
  The panel run came later and is not counted: at least five more, the
  join and four wakes.
- A wake counts only as an `inbox` call in `calls.jsonl` that returned the
  message. The drivers recorded what they typed.

## Results

Seconds from the trigger file to the `inbox` call. One run for each cell.

| Scenario | A mod | B `asyncRewake` hook | C plugin monitor |
| --- | --- | --- | --- |
| Terminal, idle for at least 60 s | 1.4 | 1.4 | 2.7 |
| Two triggers, the first | 1.0 | 1.2 | 1.6 |
| Two triggers, the second, 4 s later | 0.8 | 0.9 | 1.4 |
| Trigger while a turn ran (about 6 s left) | 8.4, a turn of its own afterwards | 9.1, inside the running turn | **No call.** The model saw the notice and left it |
| Idle for 11 minutes | 2.3 | 1.3 | 2.0 |
| Esc during a turn, then trigger | No turn. Refused by the client | **A turn started**, no `inbox` call | **A turn started**, no `inbox` call |
| Then the user writes "Say OK." | Woke by itself after that turn | No wake | Not run |
| Other chats in the same folder | Only the addressed one woke | the same | the same |
| Plugin from the folder, terminal 2.1.357 | 1.3 | Not run | Does not load, per the documentation |
| Panel-like host 2.1.357, idle for about 80 s | 2.5 | 1.8 | Not run. Documented as interactive only |
| Panel-like host, stop, trigger, user writes | Refused, then woke after the user's text | Not run | Not run |

In each pair the first message was read before the second trigger came. Two
triggers before the chat reads leave one file, so they count as one message.

## What a wake and a poll cost

From the transcripts of the test sessions. A turn that calls one tool is two
model requests, and each reads the whole context from the cache. These chats
held about 50,000 tokens, most of it the user's own instructions, skills and
tool lists.

| Turn | Requests | Input | Output | Cache read | Cache write |
| --- | --- | --- | --- | --- | --- |
| Wake by mod, first in the chat | 2 | 6 | 465 to 532 | 92,435 to 97,703 | 234 to 328 |
| Wake by mod, later ones | 2 | 6 | 88 to 176 | 98,995 to 102,261 | 233 to 321 |
| Wake by hook | 2 | 6 | 147 to 465 | 91,244 to 97,176 | 442 to 525 |
| Wake by monitor | 2 to 3 | 6 to 8 | 183 to 685 | 92,998 to 136,357 | 440 to 846 |
| Wake by mod, panel-like host | 2 to 3 | 6 to 8 | 60 to 439 | 72,261 to 105,111 | 236 to 580 |
| **Empty poll**, nothing waits | 2 | 4 | 82 | 102,907 | 142 |
| Turn after Esc that did nothing (hook, monitor) | 1 | 4 | 93 to 404 | 49,007 to 49,067 | 489 to 612 |

An empty poll costs the same as a wake. A chat of this size that polls every
5 minutes would make 288 turns a day and read about 30 million tokens from
the cache for nothing. That is a calculation from one measured poll. Cost
grows with the length of the chat. The mod's own look at the trigger file
once a second uses no model.

The cache still held after 11 minutes. The documentation gives a
subscription's main conversation one hour. A wake after a longer pause
should write the whole context again, which was not measured.

## Recommendation

Use the mod.

- It names itself. The chat reads "The agentrelay-probe plugin sent a
  message", not the user's words, and not "Stop hook blocking error", which
  is how the hook's text arrives.
- It respects Stop. The client answers `the session was stopped and nobody
  has sent input since` and spends nothing. The mod keeps the trigger and
  submits again after the user's next text. The hook and the monitor start a
  turn after Stop, which spends usage and reads nothing. The plan says that
  Claude Code refuses a wake after Stop. **That is true only for the mod.**
- It gets a result it can report: started or dropped, with the reason.
- It loads from a folder without an install.

Keep the hook as a second choice. It ends after one wake and is armed again
only by the next call of a probe tool, so a notice that the model ignores
leaves the chat without a waker. Do not use the monitor: plugins in a
project folder do not get one.

**Limits of the mod.** It needs a session that is open, Claude Code 2.1.287
or later, and mods not turned off by `disableAllHooks`, `--safe-mode` or an
organization. It learns its chat's id from the result of a tool call, so
after a window reload or a resume it knows nothing until the chat calls
`join` or `inbox` again. The client gives its MCP server the variable
`CLAUDE_CODE_SESSION_ID`, so the connector can match by session instead.
That was seen in the environment and not built. A mod is code with the
user's permissions, which the install guide has to say.

## In the VS Code panel

**Run, four wakes, see [below](#first-run-in-the-real-panel).** The folder
`<repository>/ignored/ar12/ws-claude` holds the mod variant in
`.claude/skills/agentrelay-probe/`, written by `make.mjs`. Nothing under
`~/.claude` is changed, no marketplace is added and mods need no opt-in.

No script writes the folder's `.claude/settings.json`, which allows the three
probe tools. Write it by hand:

```json
{ "permissions": { "allow": [
  "mcp__plugin_agentrelay-probe_agentrelay-probe__join",
  "mcp__plugin_agentrelay-probe_agentrelay-probe__inbox",
  "mcp__plugin_agentrelay-probe_agentrelay-probe__wait"
] } }
```

1. **Owner.** In VS Code, File > New Window, then File > Open Folder, and
   choose the folder above. It must be the opened folder itself: a plugin is
   not looked for in parent folders or subfolders.
2. **Owner.** Open a new Claude Code chat there, choose Haiku and send:
   `Call the join tool of agentrelay-probe once and do nothing else.`
   The chat answers with an id of six characters. Then do not touch it.
3. **Orchestrator**, after a minute:

   ```sh
   cd <repository>
   export AR12_PROBE_DIR=$PWD/ignored/ar12/probe-vscode
   node tests/ar12-probe/trigger.mjs list      # the chat, entry point claude-vscode expected
   node tests/ar12-probe/trigger.mjs last 1
   sleep 15; node tests/ar12-probe/trigger.mjs result
   ```

4. **Read it.** `inbox after N s` is a wake. The panel shows a turn that
   nobody typed, ending in RECEIVED. `NO inbox call` is a failure: read
   `probe-vscode/wakes/mod-<id>.json`. No such file means that the mod did
   not load. `dropped` gives the client's reason.
5. **Optional.** Wait 10 minutes and trigger 2. Then press Stop during a
   turn, trigger 3, expect no turn, write anything, expect the wake.

**Prompts to expect.** VS Code may ask whether to trust the authors of the
folder. The extension may ask `Trust this folder in Claude Code?`. That
trust belongs to the whole repository, so it probably does not ask when the
repository is already trusted in the terminal. The terminal asked once to
approve the MCP server. The panel-like host connected it without asking.

**Reload.** None for a new window. In a window that already had the folder
open, start a new chat. If the plugin is missing, run Developer: Reload
Window.

**For the hook variant**, write it over the mod and open a new chat. `--force`
replaces the plugin that is there, so first end every chat that uses it:

```sh
node tests/ar12-probe/claude/make.mjs --variant rewake --force \
  --out ignored/ar12/ws-claude/.claude/skills/agentrelay-probe \
  --probe ignored/ar12/probe-vscode
```

**To undo**, delete `ws-claude/.claude`. If the server was approved in a
terminal, also remove `plugin:agentrelay-probe:agentrelay-probe` from
`.claude/settings.local.json` in the repository root, where the client puts
it.

### First run in the real panel

Run on 2026-12-24 by the owner and the orchestrator, after this report was
written. VS Code extension 2.1.357, subscription sign-in, the `mod` variant
loaded from the folder's `.claude/skills/`. The probe's server was started by
the panel with `CLAUDE_CODE_ENTRYPOINT=claude-vscode`.

| Idle before the trigger | Seconds to the inbox call |
| --- | --- |
| 52 s | 2.4 |
| 10 min 30 s | 1.2 |
| about 80 min | 3.3 |
| about 3.5 hours, about 5 hours after joining | 1.6 |

The chat had the user's other MCP servers available.

All four worked. This is the test kit in the real VS Code panel, not the built plugin and service.
Stop, a window reload and `/clear` in the panel are still not proven.

## Seen on the way

- "join the AgentRelay probe" was not always one step. The chats read the
  repository's `CLAUDE.md`, and three of six tried to read the build log
  before or beside joining. Hence the longer line in step 2.
- Approving the MCP server in session D made the client create
  `.claude/settings.local.json` in the repository root. It held only that
  approval and was deleted after the test.
- The client gives MCP servers and monitors a variable named
  `CLAUDE_CODE_MESSAGING_TOKEN`. The connector must never log its
  environment. Of variables that start with `CLAUDE`, `CODEX`, `ANTIGRAVITY`,
  `AGY`, `GEMINI` or `VSCODE` the probe logs the names. It logs the values of
  these six only: `CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_CODE_SESSION_ID`,
  `CLAUDECODE`, `CODEX_THREAD_ID`, `TERM_PROGRAM` and `AR12_PROBE_LABEL`.
- The first version of the monitor script kept running after its client was
  killed. It now ends when any process above it ends, checked with a stand-in
  client, not with Claude Code.

## Not established

In the panel: Stop, a window reload, `/clear` and a second chat. In a terminal: idle
for hours or past the one-hour cache. Anywhere: sleep of the computer, a
resumed chat, a chat that was open before the install, other models, Windows,
and how often a model ignores a notice. Each cell above is one run.
