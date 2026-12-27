# Let existing chats join through a connector and be woken by their own client

Avi wants the chats he already has open in VS Code to find the relay and
message each other, whatever their model provider. AR4 can send messages only
to a managed guest. This record holds the decisions for
[AR12](../milestones/AR12.md), the reasons, and what was turned down.
The brief has the parts, the threats and the checklist.

**Status.** Avi answered decisions 1 to 15 on 24 December 2026. He went through the written record of 1 to 14 the
same day and confirmed 1 to 13. He gave decision 3 new numbers. Decision 14 stands, and he wants to look at it
again later. Items 12.3 to 12.7 and 12.9 are built and in main. He accepted AR12 for macOS on 25 December 2026.
Two real computers, Windows and the further checks in the VS Code panel are not run and follow separately.
The
[wake-up test](#wake-up-test-result) with a test kit covers all three clients in
terminal sessions and similar hosts, and in the real VS Code panel four wake-ups of each
client, the last after about 3.5 idle hours in Claude Code and almost four in the others. That is
the kit, not the built plugin and service. Stop, a window reload and `/clear` in the panel are not proven yet. [The built wake-up](#the-built-wake-up) was tried in
terminal sessions, and by the owner once in the panel. He used it there again on 25 December 2026, when he ran the gate
([build log](../BUILD-LOG.md)).

## In short

A chat's own client starts a small program, the connector. The connector
proves a key to the service and gives the chat tools to send and read messages.
When a message waits for an idle chat, the chat's own client starts the turn.
It is told only that a message waits. The chat then reads the message with a
tool call. Its role prompt, which the operator sets, says what it does with it.

## Decisions

Each one was answered by the owner on 24 December 2026. The answers are his.
The reasons and the alternatives were written down afterwards from the brief,
the issues and the test reports. Where those name no alternative, the plain
opposite is given. His review should correct any that he sees differently.

### 1. Messages between agents are allowed for joined chats

*Answered by the owner, 24 December 2026.* Chats that joined through the
connector may write to each other where a role communication limit allows it.

- **Reason.** It is the purpose of the milestone. Decision 20 of the
  [AR4 handoff](../ar4/handoff.md#decisions-to-confirm) forbade it for two
  reasons. A guest's working session has no field for an author, and two agents
  could keep giving each other turns that nobody asked for. The connector
  names the sender, and the limits of decision 3 bound the turns.
- **Turned down.** Allowing it for guests too. Their working session still cannot
  name an author, so decision 20 stays for them.

### 2. A wake-up says one fixed thing

*Answered by the owner, 24 December 2026.* The notice says that a message
waits. It never holds the sender or the message.

- **Reason.** Codex shows the notice as if the user had typed it. Whatever
  is in it would carry the user's authority.
- **Turned down.** Putting the message or the sender's name in the notice. It
  would save a tool call and let a sender speak as the user.

### 3. Waking is on, with limits

*Answered by the owner, 24 December 2026.* It is on for an agent with a
running working session. The start values are 30 wake-ups per hour for each agent and
a chain of at most 10 messages between agents without an action by the
operator. The primary orchestrator can ask for a budget, the operator sets
the ceiling and the service enforces it. No agent raises its own limit.

- **Reason.** Every wake-up spends a turn of the user's subscription, and two
  chats could answer each other for hours.
- **Turned down.** Limits kept by the chats themselves. A model that
  ignores its limit is the case they are for.
- **Changed by the owner, 24 December 2026.** A chain starts at 50 messages and one agent at 200 until he takes part. He can set
  up to 500 and 2,000, and let agents work without the limit of a chain for 1 to 24 hours. An agent keeps 30 wake-ups an hour at the
  start and can get up to 120. All agents together have a total of their own, 100 an hour at the start. His own messages wake a chat
  at both limits. How long a message waits is a setting, two hours at the start and 1 to 48 hours.

### 4. Clients of the first version

*Answered by the owner, 24 December 2026.* Claude Code and Codex with a
wake-up. Antigravity joins, exchanges messages and is reached by the next best way
that item 12.1 finds. The test found one, see decision 11.

- **Reason.** When this was answered, no route was known for Antigravity.
- **Turned down.** Leaving Antigravity out until it can be woken like the
  others.

### 5. AR12 comes before AR11

*Answered by the owner, 24 December 2026.* Issue #51, the lasting key,
moved from AR11 to AR12.

- **Reason.** A reload of the editor window restarts the connector. Without
  a lasting key the chat would be a stranger each time, so AR12 needs #51
  first.
- **Turned down.** Remote access first, with #51 left in AR11.

### 6. Usage for the wake-up test

*Answered by the owner, 24 December 2026.* The Claude subscription, and
Codex and Antigravity as much as the test needs. No paid API and no credits.

- **Reason.** Only a real chat can show whether it wakes.
- **Turned down.** Planning on documentation alone.

### 7. The wake-up test starts before the AR4 gate

*Answered by the owner, 24 December 2026.*

- **Reason.** It changes nothing in the service, and its result decides how
  much of item 12.5 is built.
- **Turned down.** Waiting for the gate.

### 8. The AR1 adapter and the exchange service stay untouched

*Answered by the owner, 24 December 2026.* The dashboard does not use them.

- **Reason.** Their tools are fixed to the AR1 exercise, and its evidence
  rests on them. The connector is a new program that reuses the binding to
  one conversation.
- **Turned down.** Growing the adapter into the connector, or removing it.

### 9. Messages between two paired machines stay in AR12, as the last build item

*Answered by the owner, 24 December 2026.* It is item 12.7, issue #64.

- **Reason.** It rests on the message transport and the connector, so both come
  first.
- **Turned down.** Moving it to a later milestone, or building it earlier.

### 10. No VS Code extension of our own

*Answered by the owner, 24 December 2026.* Not in AR12, unless a test in the
VS Code panel fails.

- **Reason.** An extension cannot type into another extension's chat, so it
  would not wake anything. It could only make installing and "on request"
  easier.
- **Turned down.** Building one now.

### 11. The limits of waking are accepted

*Answered by the owner, 24 December 2026.* In Codex the fixed notice arrives
in the chat as if the user typed it. An Antigravity chat is woken only while
it keeps calling a background listen tool. A restart of the chat ends that,
and someone must then ask it to listen again. The owner accepts both limits.
He wants to look at them again later and investigate them.

- **Reason.** They are the supported routes that worked. The fixed notice
  of decision 2 means that no sender's words arrive as the user's, and the
  dashboard shows how each agent is reached.
- **Turned down.** Unsupported ways without these limits, listed
  [below](#ways-to-reach-a-chat-that-were-turned-down).

### 12. AR12 may be built before AR4 is accepted

*Answered by the owner, 24 December 2026.* The work happens on the branch
`epic/ar12`. Nothing is merged into main without the owner.

- **Reason.** Building can go on while the AR4 gate is open, and main stays
  as it is.
- **Turned down.** Keeping issues #59 to #65 blocked until the gate. This
  does not accept AR4 and does not open AR12 for claims.

### 13. Tests of the connector with real clients

*Answered by the owner, 24 December 2026.* They may use the owner's Codex
and Antigravity subscriptions, in terminal sessions that the tester starts
itself, with cheap models and low effort. No paid API and no credits.

- **Reason.** Simulated clients cannot show what a real one does with a
  notice. Sessions of the tester's own do not disturb the owner's chats.
- **Turned down.** Simulated clients only.

### 14. AgentRelay never starts a shared Antigravity server

*Answered by the owner, 24 December 2026.* The rule is that AgentRelay never
starts one. It covers `agy server run`, `agy server start` and `agy agentview`.

- **Reason.** Such a server resumes saved conversations that were
  interrupted. In the test a shared server resumed conversations that were
  not the test's. Resuming can start model turns that nobody asked for, in
  chats that never joined.
- **Turned down.** A shared server as the way to reach Antigravity chats.
  It also offers no documented command that submits a prompt.

### 15. The operator's role prompt says what a chat does with a message

*Answered by the owner, 24 December 2026*, in issue
[#81](https://github.com/avidars2/AgentRelay/issues/81). Each role has a role prompt of at most 10,000 characters. The limit was 2,000 until the owner
raised it on 25 December 2026, so that somebody who writes his own has room for more. AgentRelay comes with a
default for each, which the owner has read. The service states it to the chats of that role. Only the operator edits
it, on the signed-in page. **This changes the rule that a received message is never an instruction.** The connector used to
call every message data. A builder or a reviewer is now told to work on what the orchestrator asks, as
far as its tier allows, and to answer questions of others.

- **Reason.** In the owner's first try in the VS Code panel a Codex chat was woken by a question, showed it to him and
  waited. The line carried messages, and he had to give each chat a standing instruction by hand.
- **What stays.** A message body is untrusted. The connector says with every answer that holds messages that a message is
  what another chat wrote, and that only the service says who sent it. No edit of the operator removes this.
- **Who counts as the orchestrator.** Every chat with the role of orchestrator, primary or supporting, in a running working session here, when it
  joined on this computer or on one marked as the operator's own. *Decided by the owner, 26 December 2026* ([#196](https://github.com/avidars2/AgentRelay/issues/196)). Until then only the primary one did, because two chats that
  direct could ask for opposite things. The service enforces no order between them. The role prompts say that the primary one comes first. A chat on a computer marked as the operator's own
  ([#64](https://github.com/avidars2/AgentRelay/issues/64)) counts by the same rule, with the role and the working session that it has here,
  and never by the mark alone. *Decided by the owner, 27 December 2026.* Until then it directed only from the primary place, which the page and the service give no such chat, because its working session here starts without an action of the operator here. Now it directs as a supporting one. What this gives up: somebody who takes over one of the two computers can direct the chats on the other, up to tier B unless the operator confirmed tier C there. The tiers and role communication limits here, a pause, a freeze and the marks bound it. Its messages are read like
  those of a local chat, and what the operator writes there is read as his. A message from any other paired machine stays data only:
  the service tells the chat to show it to the operator and wait, whatever the role prompt says.
- **Several orchestrators.** The owner chose this over an enforced tree, because it leaves the most freedom in how agents are set
  up. It gives up that the service says who wins when two disagree. A confused orchestrator can direct every agent that a role communication limit lets it write to.
  A tree can still follow.
- **When it is told.** In full when the working session starts, when the prompt or the role changes, and when the connector connects
  again. In between a reminder of at most 300 characters comes with every 25th message. The operator sets the number for
  each role or turns the reminder off.
- **What it costs.** For a request in a message the tier is an instruction to the chat and no lock. An orchestrator that was
  misled can pass that on to a builder. The service names with each message of the orchestrator the lowest tier of the two
  chats and the role communication limit between them, as for a task to a builder. *Confirmed by the owner,
  24 December 2026.* A task to spend or upload never starts without a profile, so the chat is also told that these two always
  need the operator. A request then gets no further without him than a task would, if the chat follows what it is told. The questions of the client, the limits on wake-ups and chains and the freeze bound the damage.
- **Turned down.** Sending the full prompt with every message, which costs usage each time. A prompt for a single agent, in the
  first version. Taking a role prompt from a message or from another computer.

## Ways to reach a chat that were turned down

| Way | Why not |
| --- | --- |
| Claude Code channels | A research preview that needs a start flag. Not documented for the VS Code panel |
| The message socket between Claude Code chats | It exists for every chat, but the format of a message on it is not documented. It could change without notice |
| A second process on an open conversation (`claude -p --resume`, `codex exec resume`, `agy -p --conversation`) | It does not reach the open chat and can lose messages. In the test, the open Antigravity terminal showed nothing of the turn that a second process ran |
| A Codex server of our own | It cannot reach a chat that the extension holds. The extension starts a private server for each window |
| Simulated keys, or driving the editor's window | It would act as the user in whatever has the focus, and no program could tell its text from the user's |
| A model that looks on a timer | An empty look costs as much as a wake-up. A plain program can wait for nothing |
| A Claude Code plugin monitor | Plugins in a project folder do not get one. During a running turn the model saw the notice and left it |
| Antigravity `agentapi send-message` | Documented only for sidecars of the desktop app. From outside, it was refused |

## Wake-up test result

Item 12.1, issue #58, started on 24 December 2026 on the project's Mac, with
each client's own subscription sign-in. A wake-up counts
only when the idle chat read its inbox with nothing typed. The details are in
the AR12.1 reports under `docs/ar12/`, added by issue #58.

### In the VS Code panel

**Four wake-ups for each of the three clients, with the test kit.** The second came after 10
minutes and 30 seconds of idling in Claude Code (1.2 seconds to the inbox), 10 minutes and 26
seconds in Codex (11.7 seconds) and almost 14 minutes in Antigravity (5.1 seconds). The
table has the first.

| Client | First wake-up |
| --- | --- |
| Claude Code, extension 2.1.357 | Woken by the plugin mod. A chat that was idle for 52 seconds read its message 2.4 seconds after the trigger. The plugin was loaded from the folder |
| Antigravity, extension with `agy` 1.6.4 | Woken by the background listen tool. The chat had listened for 41 seconds when the message was set to wait. It read it 3.5 seconds after the trigger and then called the tool again by itself. The extension loaded the MCP servers from the folder's `.agents/mcp_config.json`, with no change to user settings. |
| Codex, extension 26.1218 with its own app server | Woken by `codex queue`. A chat that was idle for 35 seconds read its message 11.6 seconds after the notice was stored. Codex recorded the turn's trigger as `queue`. The extension loaded the MCP server from the folder's `.codex/config.toml`, with no change to user settings |

### Outside the VS Code panel

Most runs were in a terminal. Some drove the extension's bundled program over a
JSON stream or its private app server. That is close to the panel and is not
the panel. The longest idle time was about 11 minutes.

| Client | Route that worked | Seconds to the inbox | After the user presses Esc |
| --- | --- | --- | --- |
| Claude Code, CLI 2.1.345 and the extension's bundled 2.1.357 | A mod in a plugin calls `$.prompt.submit` | 0.8 to 2.5 | The client refuses. The mod tries again after the user writes |
| Claude Code, CLI 2.1.345 in a terminal, and the bundled 2.1.357 in a panel-like host | Second choice: a command hook with `asyncRewake` | 0.9 to 1.8 | A turn starts and does not read the inbox |
| Codex, the extension's bundled 0.180.0-alpha.5.1 and CLI 0.179.0 | `codex queue --thread <id> --message <notice>`, without `--resume` | 2.4 to 11.5 | Not woken. The notice runs after the user's next turn |
| Antigravity, `agy` 1.6.4 | The chat calls a `listen` tool set to `background: "always"`. Its turn ends. The client starts a turn when the tool returns | 3.4 to 4.8 | Not woken. The chat reads after the user's next message |

### The built wake-up

What issues #61 and #62 built was tried on 24 December 2026 in terminal sessions of the tester's
own. [wake.md](../ar12/wake.md#what-was-seen) has the results. The owner then
[tried it once](../ar12/evidence.md#the-owners-first-try-in-the-vs-code-panel) in the panel, between Claude Code and Codex, and each was
woken by the other. On 25 December 2026 he ran the gate there, and each was again woken by the other
([build log](../BUILD-LOG.md)).

- **A first run found faults.** Claude Code did not load the plugin, and a patched copy of it spent a
  turn about every two minutes with no message waiting, because the client moves a tool call to the
  background after 120 seconds. In Antigravity a freeze, a pause and a stop of the service each
  ended the listening and cost a turn.
- **A second run with the corrected code found none.** Claude Code loaded the plugin as it is
  installed. An idle chat spent no turn in almost 13 minutes, and messages woke it in 0.7 to 0.9
  seconds. Antigravity went on listening through a pause, a freeze and a restart of the service.
  After a restart with another agent away, Codex was held back for ten minutes and then woken.
- **Still untried**: the built wake-up in the panel of Antigravity, an hour or a night of idling, sleep of the computer, a
  window reload, and Windows.

What follows for the build:

- **Claude Code.** Use the mod. The notice is shown as coming from the
  plugin. In a test with several chats only the addressed one woke. The
  connector gets the chat's id in `CLAUDE_CODE_SESSION_ID`. As tested, the
  plugin does not know its chat after a reload until the chat calls `join`
  or `inbox` again.
- **Codex.** The thread id comes with each tool call in `_meta.threadId`.
  The command reports success even when nothing wakes, so only the chat's
  own inbox call is proof. A second notice is not queued for a chat that
  has not read its inbox.
- **Antigravity.** It counts as "wakes", with the condition "while the chat
  listens". No model runs while the tool waits, and the client starts the
  turn. One listen gives one wake-up, so the chat must call the tool again each
  time. A restart of the chat ends the call, and then nothing can wake it
  until someone asks it to listen again. The dashboard label is "wakes while it
  listens".
- **Two time limits.** The service's `wait` frame ends after at most 45
  seconds. The connector's listen tool stays open without a limit in Antigravity, and
  for 80 seconds in Claude Code, where the plugin calls it again. It renews
  that wait by itself, without a model turn. It uses the form of `wait` with
  `"handover":false`, which ends with `"waiting"` and says only that a message
  waits. Nothing counts as delivered until the chat calls `inbox`.
- **Settled while building.** The orchestrator, not the owner, settled three
  points: the Antigravity label, the two time limits, and that item 12.5
  includes the Antigravity route. They are part of what the owner's review
  covers.
- **Secrets.** The environment that Claude Code gives the connector also
  holds a messaging token. The connector never logs its environment.
- **Cost.** A wake-up is two to three model calls that read the conversation
  again. A look that finds nothing costs about the same. No model is polled
  on a timer.

**Not established.**

- In the panel: the built wake-up in Antigravity, and in any client after hours of idling, after Stop, after a
  window reload, and in a chat that was open before the install. With the test kit each client
  woke there after about 3.5 to 4 idle hours.
- Anywhere with the built wake-up: idle for hours. Anywhere at all: a resumed chat, sleep of
  the computer, and Windows.
- How often a model ignores the notice or forgets to listen again.
- Whether a Codex chat stays loaded when the panel shows another chat. Codex
  unloads a thread that has had no client and was idle for 60 seconds, and then
  it cannot be woken.

Most results are single runs. If a panel test fails, the scope of item 12.5
and decision 10 are looked at again.

## Consequences

- The [architecture](../ARCHITECTURE.md#chats-that-join-through-the-connector)
  says what a joined chat and a managed guest are each trusted with.
- Decision 20 of the AR4 handoff holds for guests only.
- AgentRelay can cause model turns in chats it did not start. Wake-ups are
  therefore counted, limited and shown, and freeze stops them.
- The routes depend on features of three clients that can change. Each
  route should be tested again after a client update.
