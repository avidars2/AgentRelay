# AR12 · Waking an idle chat

How AgentRelay starts a turn in a chat when a text waits for it. Issue
[#62](https://github.com/avidars2/AgentRelay/issues/62),
[AR12 brief](../milestones/AR12.md). The code is in `src/dashboard/wake/`
and `plugins/agentrelay/`.

**Tried with real clients on 2026-12-24 in terminal sessions, not in the VS Code
panel.** Codex 0.180.0-alpha.5.1 and Antigravity 1.6.4 woke. In Claude Code 2.1.358 the
plugin did not load, and a patched copy of it woke the chat but also spent turns with no
text waiting. [What was seen](#what-was-seen) has the details. Both faults are
fixed since, and **the fix is tested with simulated clients only**. What a real client
still has to show is [at the end](#to-be-tried).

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
- **An open `listen` lasts through all of that but the end of the session, and through a
  stop of the service.** It is told of nothing meanwhile. When a text waits after it,
  it ends with one notice. See [connector.md](connector.md#tools).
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

- uses it only for the agent that named it, and only when it has the form of an id, five
  groups of hex digits. Codex also takes the name of a session there, which is no proof,
- wakes neither of two agents that name one thread, also after one of them left,
- wakes no thread that two keys with access named first since the service started,
  also when one of them has named another one since. Revoke the agent that is false or
  old, for example the one from before a resume, and the other is woken,
- after a start, wakes no Codex chat before every agent with a running session
  has said `hello` again or its session has ended, but for ten minutes at most. The
  connector of a chat that is still open is back within five. The dashboard says how many
  minutes are left,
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
the service is back, or up to ten when another agent has not said `hello` yet. After those ten minutes
an agent that is still away is no longer waited for. If it named the same thread before the start, the
service does not know that until it says `hello`. A new call of `listen` tries once at once. The connector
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
model. It submits only when the answer is exactly the notice. Any other answer is dropped,
and nothing is shown or started for it. After a call of six seconds or more the next one follows
at once. After a shorter one the mod waits at least five seconds. It submits at most once a minute, and never again after a
submit that failed, because that may have started a turn. While a notice waits for
its minute, the plugin does not listen, and the dashboard may say so. After Stop
the client refuses the prompt, and the mod submits it once more after the user's
next prompt, but not when the notice is an hour old. It cannot know whether the operator froze
the workspace or turned waking off in between. It reads no environment, writes no
file and logs nothing.

**An idle chat with the plugin makes one short call about every 80 seconds, with no
model.** Claude Code moves a tool call to the background after two minutes, and the end of such a
call starts a model turn. So `listen` ends by itself after 80 seconds there, and after 90 at most when
the service does not answer. The mod gives up a call after 95 seconds, and the next one makes
the connector end the old one. The mod waits for two at most. **A connector process that hangs or was
stopped can end none.** Claude Code then answers the mod itself after two minutes and keeps the call in the
background, where its end can still start a turn. After such an answer the mod makes no call for five
minutes, so that it leaves about 14 such calls in an hour and not 38. A submit is no
tool call and may wait for the end of a long turn. The mod goes on listening meanwhile and
submits no second notice before the first is through.

**Between two calls** no text is lost. The service keeps it, and the next `listen` ends with
the notice at once. One gap stays, only with a low `CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT`: the client
then gives up the call and tells nobody. A text that arrives before the next call has reached the
connector ends the abandoned one, and nobody is told of it before the chat calls `inbox` or
a newer text arrives.

**How to see that the plugin is loaded.** The dashboard says "wakes" for the chat, a few
seconds after its session has started. When it says "The AgentRelay plugin does not listen in this chat
now" for longer than that, Claude Code may have refused the plugin. **The chat shows nothing of
that**, and `join` works all the same. The reason is in the debug log of the client. Start it
with `claude --debug`, or with `--debug-file <path>`, and look for a line such as:

> hooks module agentrelay@skills-dir failed to load: … register.js:75: $ is passed to "tick",
> which is not a function declared at the top of this file

`claude plugin validate <checkout>/plugins/agentrelay` finds the same without a session and
without a model. It accepts the plugin as it is now, in 2.1.358, and refuses the one before.

`plugins/install.mjs` writes only into a folder of a project. It refuses the user's
own `.claude`, `.codex` and `.gemini` folders, and a folder or file that is a link.

## Known points

- When listening ends for good, because the session ended, the agent was revoked, its key is
  that of a guest or another conversation of the window called `join`, the open `listen` of an
  Antigravity chat returns too, and that starts a turn. It happens once for each open
  `listen`. It is not counted as a wake.
- `dash_wakes`, the table of all wakes, is never shortened. An agent can add at most
  60 wakes an hour and one refusal for each text.
- The plugin may submit a notice for a text that the chat has read meanwhile, for example
  while the notice waited for its minute. That costs one turn that finds nothing, and
  the wake counts as read.
- **Two texts during one long turn of Claude Code can give two notices, and the second finds
  nothing.** The mod listens while its first notice waits for the end of the turn, so it hears of the second
  text and submits another notice a minute later, although one `inbox` call read both. That costs one
  turn. It could be avoided if `$.prompt.submit` resolves when the turn starts, which nobody has seen yet.
- **There is no limit for the whole workspace.** Each agent has its own. Ten agents
  with the first setting may have 300 wakes an hour together.

## What was seen

On 2026-12-24 with the code before the last fixes, in terminal sessions on macOS. The seconds
are from the text to the `inbox` call.

| | Claude Code 2.1.358, patched plugin | Codex 0.180.0-alpha.5.1 | Antigravity 1.6.4 |
| --- | --- | --- | --- |
| Idle for about a minute or less | 0.9 | 10.4 | 5.1 |
| Idle for about ten minutes | 0.8, with a limit of 60 s for a call | 4.4 | 3.5 |
| A text of another chat | 0.7 | 6.6 | 5.2 |
| Waking off, two texts, waking on | One wake | One wake | One wake |
| Freeze and pause | No turn, then one wake | No turn, then one wake | **Each ended `listen`, one turn, and no wake after it** |
| Restart of the service | Woke | Woke, once two agents that were away had been revoked | **Ended `listen`, one turn.** A wake after it was not tried |
| Turns with no text | **One about every 127 s** | None | The ended calls above |

- **Claude Code did not load the plugin as it was**, because the mod gave its API object to
  functions inside another one. The tester moved them to the top of the file in a copy.
- The turns with no text came from `listen` calls that Claude Code had moved to the background
  after 120 s. With `CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT=60000` there were none.
- After Esc in Claude Code the client refused the notice. One came after the user's next line.
- Only the addressed one of two Claude Code chats woke.

## How long a client holds a tool call

| Client | Known | What the connector does |
| --- | --- | --- |
| Claude Code | To the background after 120 s, and its end starts a turn. By its documentation it fails after 30 minutes without an answer | `listen` ends after 80 s, `wait` after 45 |
| Codex | The model gets control back after about 31 s and the call stays open. Its end starts no turn | `wait` ends after 25 s. `listen` answers at once |
| Antigravity | With `timeoutSeconds` -1 and `background`, `listen` was open for almost 14 minutes. A longer limit is not known | `listen` has no end of its own, `wait` ends after 45 s |
| Any other | Nothing | As in Claude Code |

Every other call ends after at most 55 seconds, whatever the service does.

## To be tried

**Claude Code**, in a terminal and in the VS Code panel. Start with the first two, in this order:

1. The plugin of this checkout loads without a patch. The dashboard says "wakes" a few seconds after
   the session starts, and `join` answers `"client":"claude-code"`.
2. **The joined chat stays idle for ten minutes with default settings and no text. No turn starts**, and
   the debug log has no call of `listen` that lasts longer than 90 seconds.
3. Then a text wakes it. Also one that is sent in the moment between two calls, and one after an hour and
   after a night.
4. Freeze, pause and a restart of the service: no turn, and one wake after each when a text waits.
5. With `CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT` set to one minute the chat is still woken.
6. Stop, then a text: nothing starts until the user writes. Then one notice.
7. A window reload and a resume: the chat listens again after `join`. After `/clear` the
   conversation on the screen is woken, as the same agent.
8. A text during a turn of several minutes starts one more turn, not several.
9. The question before `inbox`, when it is not allowed.
10. The computer sleeps for more than two minutes during an open `listen`. If the two minutes of the client count
    the sleep, its call may go to the background on waking, before the connector ends it. That would be one
    turn for each sleep.

**Codex**, in the VS Code panel, and in a terminal what was not tried there:

1. `codex` from the PATH and the program inside the extension both reach a chat of the panel.
2. An idle chat wakes after hours, after a reload and after Stop.
3. After a restart of the service with one agent away, a chat is woken after ten minutes at most.
4. `listen` answers at once, and the chat goes on with the rest of the request.
5. Two chats: only the addressed thread wakes.
6. Windows: `--codex` with the `.exe`, without a shell.

**Antigravity**, in a terminal and in the panel:

1. **Freeze, pause and a restart of the service: `listen` stays open and no turn starts.** A text that waits
   after it wakes the chat once.
2. `listen` for hours.
3. After a restart of the chat it is shown as "at the next turn".
