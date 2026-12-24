# AR12 · Waking an idle chat

For the install and for a chat that is not woken, start with the [guide](guide.md).

How AgentRelay starts a turn in a chat when a text waits for it. Issue
[#62](https://github.com/avidars2/AgentRelay/issues/62),
[AR12 brief](../milestones/AR12.md). The code is in `src/dashboard/wake/`
and `plugins/agentrelay/`.

**Tested with simulated clients only.** What a real client has to show is
[at the end](#to-be-tried).

## What a wake is

One fixed sentence, `notice` in `src/connector/chat.ts`:

> AgentRelay: a message waits. Call the inbox tool of agentrelay.

No sender, no text and no id is in it. The chat then reads with `inbox`.

| Route | How | Shown as |
| --- | --- | --- |
| Codex | The service starts `codex queue --thread <thread> --message <notice>`, without a shell, for at most 15 seconds, with a short list of environment variables. Its open `listen` is never used, because its end starts no turn there | wakes |
| Claude Code | A mod in the plugin holds the connector's `listen` open and submits the notice with `$.prompt.submit` | wakes, while the plugin listens |
| Antigravity | The chat itself holds `listen` open. Its end starts a turn | wakes while it listens, otherwise at the next turn |

A chat whose client is not known can hold `listen` open too. That counts as the
last route and follows the same rules, but the dashboard promises nothing for it.

## Rules

- **One wake for each text.** One wake covers every text that waits. A text
  that was asked for and not read is not asked for again, also after a restart.
  Only a chat that itself calls `listen` again may hear of it once more. No text
  is told of more than twice.
- **Codex gets no second notice behind one that nobody has read.** It would only
  queue. A later text waits until the chat looks or an hour has passed.
- **No wake for a Codex chat in a turn.** While its connector has made a call in
  the last 20 seconds, the notice would queue behind that turn, and the chat reads
  its texts within it anyway. The service looks again after that.
- **No third notice for a Codex chat that left two in a row unread.** Notices would
  collect in Codex and run one after another at the user's next turn. The chat is
  woken again after it has called `inbox` itself. The dashboard gives this as the reason.
- **One Codex program for each agent.** It runs in a process group of its own. The
  whole group ends after 15 seconds, at the next wake of that agent, when the agent may no
  longer be woken, and when the service stops. A launcher that ends before its program leaves
  that running, because the service then takes both for ended. The launcher of the npm package waits
  for its program.
- **Limit.** 30 wakes in any 60 minutes for each agent at first. The operator can
  set 1 to 60 for each agent. A wake costs the chat a turn of two or three model
  calls and covers all texts, so more than one a minute would only spend usage.
- **Switches.** Waking can be turned off for one agent and for the workspace.
- **None** while everything is frozen, or the agent is paused, has used up its
  usage, is on a machine without trust, or has no running session.
- **Never a chat that is in doubt.** See below.
- **Only by the machine where the chat joined.** A text from a chat of a paired machine
  wakes its reader like any other, within the reader's limit and switches there, and
  not while the sender's machine holds it or has taken it back. The notice does not
  say where the text comes from. A chat of another machine cannot be woken from here,
  and a wake setting for it is refused. Its claims never name a target.
- A refused wake leaves its text waiting, and the agent shows the reason. When it
  is allowed again and a text still waits, there is one wake for all of them.
- A wake never lifts a limit on writing. `chain_ended` and `write_limit` stay.

## Outcomes

Each wake is stored with its agent, day, route and outcome, and is in the history.

| Outcome | Meaning |
| --- | --- |
| `asked` | The notice was sent, or handed to the open `listen`. This proves nothing |
| `read` | The chat called `inbox` afterwards. A `wait`, a new `listen` and `inbox` with `repeat` do not count |
| `unread` | It did not within an hour. A later look does not change that |
| `refused` | A rule, a switch or a limit forbade it, or the Codex program could not be started. Counted once for each text. It spends nothing of the limit |

The wake is stored before it is sent. After a crash in between it is missing, never
doubled. A Codex program that could not be started is tried again after 10 minutes. One that
ran and failed is not, because nobody knows what it did.

An `inbox` answer holds ten texts at most, and `waiting` in it says how many still
wait. Those may not be announced again, so the chat has to call `inbox` until
nothing waits.

## Whose chat it is

The thread of Codex is a claim of the agent. So the service

- uses it only for the agent that named it, and checks its form again,
- wakes neither of two agents that name one thread, also after one of them left,
- wakes no thread that two keys with access named first since the service started,
  also when one of them has named another one since. Revoke the agent that is false or
  old, for example the one from before a resume, and the other is woken,
- after a start, wakes no Codex chat before every agent with a running session
  has said `hello` again or its session has ended. One chat that was closed for good
  therefore holds back all Codex wakes until its session ends or you revoke it,
- remembers the first thread that each key named. The key of a chat depends on its
  thread, also when it has a name, so a connector never names two with one key. Only
  the first thread of a key is woken for it. A later one is not woken for that key,
  and this does not hold back the agent whose thread it is.

Claude Code and Antigravity are reached only over the agent's own connection, never
by an id. A wrong claim there cannot reach another chat, so none of these rules
applies to them. Two agents that name one Claude Code session are both woken, each over its own
connection.

**What remains.** An agent can name any Codex thread that no other agent has named, at any
time and without a restart, also a private chat that never joined. It then stands
alone and can have that chat woken, within its limits. It has to know the thread
id, which AgentRelay shows to no agent. A program that can read such ids can
probably run `codex queue` itself. The other chat would get the fixed notice and
nothing else, and the wakes are shown under the agent that named it.

**After a restart of the service** no chat is connected, and the dashboard says so.
The connector of a chat that had joined connects again by itself while its client runs. It tries after
5 seconds, then after twice as long each time, up to 5 minutes. No model and no
tool call is needed. So an idle Codex chat can be out of reach for up to 5 minutes after
the service is back, or longer when another agent has not said `hello` yet. The connector
tries only every 5 minutes after the service has refused its key three times in a row, for example
because the same conversation is open in another window. It stops for good when the key belongs to a managed guest, when the
access of its agent was revoked, or when its client has gone. A tool that the chat calls may
still connect after that.

**One window of Claude Code is one agent.** After `/clear` or an in-app `/resume` the
conversation on the screen is still that agent, with its session and tier, and it is
the one that is woken. Whether that stays is for the owner to decide.

**After `/clear` in Antigravity** the connector still belongs to the earlier conversation, which
may go on listening without being seen. When the new conversation calls `join`, that is refused, and the connector
ends the `listen` of the earlier one and takes no new one for it. This costs one
last turn there. No other tool does this, because a helper of the same conversation may call tools with
an id of its own. Only a restart of the client lets the new conversation join. Until it calls
`join`, the earlier one goes on being woken.

## The plugin

The mod calls `listen` through `$.mcp`, which asks for no permission and uses no
model. It submits only when the answer is exactly the notice. After anything else
it waits at least five seconds. It submits at most once a minute, and never again after a
submit that failed, because that may have started a turn. While a notice waits for
its minute, the plugin does not listen, and the dashboard may say so. After Stop
the client refuses the prompt, and the mod submits it once more after the user's
next prompt, but not when the notice is an hour old. It cannot know whether the operator froze
the workspace or turned waking off in between. It reads no environment, writes no
file and logs nothing.

Claude Code fails a tool call after 30 minutes without an answer, by its
documentation. Whether that counts for `$.mcp.call`, whether that call has another
limit, and whether the server is told, is not documented. So `listen` ends by itself after
20 minutes in Claude Code, and a new call takes over from an open one.

**The gap that stays.** With a low `CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT` the client gives up
the call and tells nobody. The mod then calls again on its next tick, after about a
second. A text that arrives in that second ends the abandoned call, and nobody is told of
it before the chat calls `inbox` or a newer text arrives.

`plugins/install.mjs` writes only into a folder of a project. It refuses the user's
own `.claude`, `.codex` and `.gemini` folders, and a folder or file that is a link.

## Known points

- When listening ends for another reason, such as a freeze, a pause or the end of the
  session, the open `listen` of an Antigravity chat returns too, and that starts a
  turn. It happens once for each open `listen`. It is not counted as a wake.
- `dash_wakes`, the table of all wakes, is never shortened. An agent can add at most
  60 wakes an hour and one refusal for each text.
- The plugin may submit a notice for a text that the chat has read meanwhile, for example
  while the notice waited for its minute. That costs one turn that finds nothing, and
  the wake counts as read.
- **There is no limit for the whole workspace.** Each agent has its own. Ten agents
  with the first setting may have 300 wakes an hour together.

## To be tried

**Claude Code**, in a terminal and in the VS Code panel:

1. The plugin loads, its server is listed, and `join` answers `"client":"claude-code"`.
2. The dashboard shows "wakes" a few seconds after the session starts.
3. An idle chat reads a text without a hand on it, also after an hour and after a night.
4. `$.mcp.call` stays open for 20 minutes. If it is cut off earlier, note when, and
   whether the connector gets a cancel.
5. With `CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT` set to one minute: does the call fail, and
   does the connector get a cancel? The chat must be woken after that too.
6. Stop, then a text: nothing starts until the user writes. Then one notice.
7. A window reload and a resume: the chat listens again after `join`. After `/clear` the
   conversation on the screen is woken, as the same agent.
8. A text during a long turn starts one more turn, not several.
9. The question before `inbox`, when it is not allowed.
10. Two chats in one window: only the addressed one wakes.

**Codex**, in a terminal and in the VS Code panel:

1. `codex` from the PATH and the program inside the extension both reach a chat of the panel.
2. The program works with the short list of variables. A proxy variable is not passed on.
3. An idle chat wakes, also after hours, after a reload and after Stop.
4. A text during a turn starts one turn after it.
5. Two chats: only the addressed thread wakes.
6. The service restarts while the chat is idle. It connects again by itself and is woken.
7. A `wait` ends after 25 seconds, before Codex lets go of it. `listen` answers at once.
8. Windows: `--codex` with the `.exe`, without a shell.

**Antigravity**: a chat with `listen` in the background wakes, listens again and
is shown as "wakes while it listens". After a restart of the chat it is shown as
"at the next turn". After `/clear`, `join` in the new conversation is refused with the
advice to restart, and the earlier one stops listening. Note whether its subagents call tools
with another conversation id.
