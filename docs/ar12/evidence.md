# AR12 · Evidence: what is proven and what is not

For [#65](https://github.com/avidars2/AgentRelay/issues/65), item 12.8 of the
[AR12 brief](../milestones/AR12.md). It covers the connector, text for chats, waking
and the plugin together, on the branch `epic/ar12` at `d120439`.

**AR12 is not accepted, and its gate is not met.** The finished parts were tested with
simulated clients only. No real Claude Code, Codex or Antigravity chat has used the
built wake or the plugin, and none has joined from the VS Code panel. See
[the gaps](#gaps).

Text between two machines (#64) is not in this version. Its places are marked.

## What was run

On 24 December 2026, on one Apple M5 Pro Mac with macOS 26.5.1 and Node 24.19.0. **Windows
and Linux were not run.** No model was called, and no real credential store was used.

| Check | Command | Result |
| --- | --- | --- |
| Types | `npm run typecheck` | no error |
| Root tests | `npm test` | 615 pass, 0 fail, 0 skipped. 8 are new here |
| Rehearsal alone | `node --test dist/tests/ar12-rehearsal.test.js` | 1 pass |
| Measures, opt-in | `node dist/tests/ar12-measure.js 60` | [below](#measures) |
| AR4 measures again | `node dist/tests/ar4-integration-measure.js 60` | [below](#measures) |

The code of the dashboard page was not changed here, so its tests were not run again.

## The rehearsal

`tests/ar12-rehearsal.test.ts`, one test: "two chats join, write to each other while idle,
are woken, reach the limits, go on and are frozen". The service, the built connector and
the mod of the plugin are the real ones. The connectors are programs of their own. Two
MCP clients, a stand-in for the Codex program and the clock are simulated.

1. A Codex chat and a Claude Code chat join. Without a session, and then without a route,
   they cannot write.
2. Each writes to the other while that one is idle. Codex is woken by its program,
   Claude Code by the mod. Each gets the fixed notice, reads, and the wake counts as read.
3. They answer each other until the chain ends at 10 texts. "Let them go on" lifts it.
4. One agent writes 30 texts and reaches its own limit. The hourly limit of wakes refuses.
5. "Freeze all" stops texts and wakes. After a resume a text arrives again.

To see that it fails when a step breaks, 14 single faults were put into a copy of the
build, one at a time: no route needed, Codex never started, the listening chat never told,
a mod that submits nothing or adds a word, no chain limit, no limit for one agent, "Let
them go on" without effect, no hourly limit, a freeze that does not stop, a look that proves
nothing, a wrong client, a missing sender and a missing folder. The rehearsal failed for
all 14.

## Threats

Each name in quotation marks is a test that passes. The files are:

| Short | File |
| --- | --- |
| text | `tests/ar12-text.test.ts` |
| limits | `tests/ar12-text-limits.test.ts` |
| connector | `tests/ar12-connector.test.ts` |
| joined | `tests/ar12-connector-service.test.ts` |
| wake | `tests/ar12-wake.test.ts` |
| plugin | `tests/ar12-plugin.test.ts` |
| threats | `tests/ar12-threats.test.ts`, new here |
| rehearsal | `tests/ar12-rehearsal.test.ts`, new here |

### Text as instruction

- text: "a text for a client waits, and only its own call gets it, with sender, role and tier"
- text: "a wait without handover says only that a text waits, once for each"
- connector: "the tools say that received text is data and that a name proves nothing"
- connector: "listen renews its wait by itself and returns the fixed notice, never the text"
- connector: "characters that a user cannot see are written as escapes"
- wake: "a waiting text wakes the Codex thread of its agent with the fixed notice and nothing else"
- plugin: "the mod submits the fixed notice and nothing else, and listens again"

**Not covered.** What a model does with a hostile text. The label says that it is data, and
a model may still follow it. The client's own question before a tool is what is left then.
In the dashboard, Messages can show the full text of a message with characters that reverse
the reading direction.

### A false sender

- text: "the sender is the proven key, and no field of a call can name another". It also
  shows that a copied key is refused while the first is connected.
- text: "what a connector says about itself stays a claim of its own connection"
- connector: "one process serves one conversation"
- connector: "the name of another chat makes nobody that agent"
- connector: "a kept key makes a restarted connector the same agent in the same conversation"
- joined: "pause, tier, revoke, a used key, the operator's text and tasks work through the connector"
- threats: "a connector cannot name its own role, tier or session"

**Not covered.** Another program of the same OS user can read the credential store or start
the connector with a forged conversation. In Claude Code the conversation after `/clear`
is still the same agent, because the client keeps the connector.

### Loops

- text: "a chain between agents ends at the stored limit, also after a restart, until the operator acts"
- limits: "one agent can write only so many texts until the operator takes part, however they are read"
- limits: "an agent that only hears of the answers and never reads them does not leave the chain"
- limits: "the copy for the orchestrator counts in the chain"
- limits: "only the operator's own part starts chains again, and the limit is an action like any other"
- joined: "the limits of the service reach the chat, and an operator text lifts them"
- threats: "the limit of a chain and the freeze hold for texts to a role and for those that nobody reads"
- rehearsal: the whole test

### Usage

- wake: "the hourly limit refuses, and when it lifts there is one wake for all that waits"
- wake: "one wake for each text, and no second notice behind one that nobody has read"
- wake: "counts, outcomes and what was asked for survive a restart"
- wake: "a Codex chat in a turn collects no notices"
- threats: "no wake through codex for an agent whose usage is used up", and the same for
  "no wake through claude-code for an agent whose usage is used up" and
  "no wake through listen for an agent whose usage is used up"
- The page shows the count for each agent and day: `dashboard/src/features/agents/chats.test.tsx`,
  "wakes are one line for each day and route, newest first"

**Partly covered.** There is no limit for the whole workspace. Ten agents with the first
setting may have 300 wakes in an hour. The service counts wakes and cannot see what a turn
costs.

### Waking the wrong chat

- wake: "a chat that two agents name is never woken, also after one of them has gone"
- wake: "after a start no Codex chat is woken before every agent with a running session was heard"
- wake: "a key that names a second Codex chat does not have that one woken"
- wake: "an agent that named the thread of another one later does not keep its owner from waking"
- wake: "a chat that resumed under a new key is woken once the old key has no access"
- wake: "a claim is remembered when its connection ends after its session"
- wake: "an agent that comes back does not share its chat with itself"
- wake: "agents that name one Claude Code session are each woken over their own connection"
- limits: "two agents that name one chat for waking get no wake, and the view marks both"

**Not covered.** An agent that knows the id of a private Codex chat which nobody else named
can have that chat woken. The chat gets the fixed notice and nothing else, see
[wake.md](wake.md#whose-chat-it-is).

### Authority

- threats: "a text about a task, its answer and its acknowledgment change nothing about the task"
- threats: "a connector cannot name its own role, tier or session"
- text: "only a route at tier B or C lets an agent write, in that direction and at that moment"
- limits: "closing a route fails the text that waits at once, and nobody hears of it"

### After Stop

- plugin: "the mod holds one call at a time, and after Stop it waits for the user"
- plugin: "a submit that throws is not tried again"
- plugin: "a notice that Stop holds back is dropped after an hour"
- wake: "a Codex chat that leaves two wakes in a row unread gets no more before it looks"
- wake: "a program that fails or hangs proves nothing and is not run again for the same text"

**Partly covered.** No client tells the service about a Stop. The page can only say that a
wake was not read, not why. A notice that the mod holds back may be submitted after the
operator froze the workspace, because the mod does not hear of that.

### A message that is not read

- wake: "one wake for each text, and no second notice behind one that nobody has read"
- wake: "a chat that listens is told once for each text, over a new connection too"
- wake: "a chat that listens hears of one text twice at most"
- joined: "old texts again are no look at what waits, so a chat that listens is told once"

### Frozen, paused, revoked, expired

- text: "frozen, paused, revoked and expired agents get no text and send none"
- text: "a wait ends on a text, in time, when stopped, on freeze, on pause and with its session"
- text: "a text of an agent whose access was revoked is not handed over any more"
- wake, one for each route: "no wake through codex while frozen, paused, expired or revoked",
  "no wake through claude-code while frozen, paused, expired or revoked",
  "no wake through listen while frozen, paused, expired or revoked"
- wake: "each switch stops the wakes of Codex and of a chat that listens"
- wake: "the launcher of Codex and its program both end at a freeze, a pause, a second wake and the end of the service"
- limits: "an agent on a machine without trust gets no text and sends none"
- limits: "a text waits while its sender is paused, holds nobody back, and goes on after the resume"
- limits: "an open wait ends with its session by its own timer, with that reason"

**Not covered.** A turn that already runs in a chat goes on. AgentRelay cannot stop it.

<!-- #64 -->
### Text between two machines (#64)

**Not here yet.** The threats of a text that crosses to a paired machine, and their tests, belong
here when #64 is merged.

## Holes that the reviews found

Independent security reviews of #60, #61 and #62 found these. Each one in the tables was
closed before its issue was merged, and has a test that passes. What was left open is
[below](#left-open-by-the-reviews).

### Text for chats (#60)

| What was possible | Test |
| --- | --- |
| Agents could fill all places of a reader, and the operator's text to it failed | limits: "agents cannot take the places of the operator, and one agent not those of the others" |
| When the orchestrator did not read, agents went on without a copy to it | limits: "a text whose copy has no place at the orchestrator is refused, and the operator still reaches it" |
| Two busy agents could fill the places for copies and stop all others | limits: "unread copies stop only the agent that wrote them, and the view shows it while it lasts" |
| A new connection reset the count of calls | limits: "the calls in a minute are counted for the key, also over new connections" |
| A chat that only heard of texts and never read them passed the chain limit | limits: "an agent that only hears of the answers and never reads them does not leave the chain" |
| One agent could write one way without end | limits: "one agent can write only so many texts until the operator takes part, however they are read" |
| An agent could answer the operator without end, until his own text was gone from the page | limits: "an agent answers the operator only so often until the operator writes again, apart from its texts to agents" |
| After a crash, `repeat` gave out a text without looking at the route, sender and role | limits: "a repeat gives a text of unknown outcome only while the rules still allow it" |
| `repeat` never got past the oldest ten texts | limits: "a repeat goes on after the text that it names" |
| Two agents could name one chat as the one to wake | limits: "two agents that name one chat for waking get no wake, and the view marks both" |
| A text on a closed route kept waiting, and went out when the route opened again | limits: "closing a route fails the text that waits at once, and nobody hears of it", "a start fails texts that a commit before the end of the last service had forbidden" |
| A text for a session that was over for good waited on for two hours | limits: "texts of a session that is over for good fail, and those of one that can be extended wait" |
| A text that is no valid Unicode was changed on its way | limits: "a text that is no valid Unicode is refused" |
| A claim to a chat was forgotten when its session had ended before the connection | wake: "a claim is remembered when its connection ends after its session" |
| An agent could be marked as sharing its chat with itself | wake: "an agent that comes back does not share its chat with itself" |
| The mark for missing copies stayed after its agent was revoked | wake: "the record that copies had no place goes with the access of the sender" |

### The connector (#61)

| What was possible | Test |
| --- | --- |
| A chat that took the name of another one became that agent | connector: "the name of another chat makes nobody that agent" |
| Two chats that made one new name at the same time became one agent | connector: "two chats that make the same new name at once both keep their own agent", and `tests/ar4-devices-credentials.test.ts`: "adding a secret never replaces one that exists, and everyone gets the stored one" |
| A connector whose client left during the join never ended | connector: "a chat that closes while it joins leaves nothing open" |
| Of two joins at once, the second name was ignored without a word | connector: "two joins at once cannot both choose the name" |
| Characters that nobody sees reached the chat | connector: "characters that a user cannot see are written as escapes" |
| A program started from a Claude Code terminal was taken for that chat | connector: "what the connector says about itself comes from named fields only" |
| The service could replace the caution beside a text, and the fingerprint | connector: "what the service sends cannot replace the caution, the fingerprint or the limits" |
| `listen` asked hundreds of times a second when the service ended each wait at once | connector: "listen slows down when the service does not hold its wait" |
| A `listen` right after a cancelled one was refused, so the chat no longer listened | connector: "a listen right after a cancelled one listens" |
| A service that hangs was reported as one that closed the connection | connector: "a stuck service is named as stuck and the wait for it has an end" |
| A refused join left a key in the store | connector: "a refused join leaves no key behind" |

### Waking (#62)

| What was possible | Test |
| --- | --- |
| The program behind the Codex launcher outlived the time limit and a freeze, and so did an earlier one | wake: "the launcher of Codex and its program both end at a freeze, a pause, a second wake and the end of the service", "a Codex program that hangs ends at its own time limit, with its child" |
| A Codex chat that listened used up its wakes without a turn | wake: "a Codex chat is woken through Codex also while it listens or waits without a handover", connector: "in Codex listen answers at once, and a wait ends before Codex lets go of it" |
| Notices piled up behind a long Codex turn | wake: "a Codex chat in a turn collects no notices" |
| Notices piled up in a Codex chat after Stop | wake: "a Codex chat that leaves two wakes in a row unread gets no more before it looks" |
| One key could name many private chats, one after the other | wake: "a key that names a second Codex chat does not have that one woken" |
| Naming the chat of another agent for a moment ended the wakes of its owner | wake: "an agent that named the thread of another one later does not keep its owner from waking" |
| A chat that resumed under a new key was not woken until the service restarted | wake: "a chat that resumed under a new key is woken once the old key has no access" |
| After a restart of the service a chat was out of reach until somebody typed | joined: "after a restart of the service a joined chat comes back alone and is woken, with no tool call in between" |
| One refused key ended that return for good | connector: "a chat whose key is refused once comes back" |
| A text could be told to a listening chat again and again | joined: "old texts again are no look at what waits, so a chat that listens is told once", wake: "a chat that listens hears of one text twice at most" |
| A listen that the client had cut off took the wake | plugin: "the mod calls again at once after a call that was cut off late", "a listen of Claude Code takes over from one that was cut off, and ends by itself" |
| The mod could submit three times for one wake, or long after Stop | plugin: "a submit that throws is not tried again", "a notice that Stop holds back is dropped after an hour" |
| After `/clear` in Antigravity the hidden conversation went on listening | connector: "a join of another conversation ends the listen of the earlier one, and no other tool does" |
| The installer followed a link and wrote into the user's own folders | plugin: "the plugin can be written into a folder, and never over something else" |
| `--codex` took a relative path | `tests/ar4-host-launch.test.ts`: "the launch refuses to start away from a terminal" |

### Rules that held, and that no test noticed

The reviews removed single rules from the code to see whether a test fails. These worked and had no
test. They have one now.

- text: "a guest cannot use the calls, and agents reach no guest"
- limits: "a former primary does not hear that text of the role waits"
- limits: "the copy for the orchestrator counts in the chain"
- limits: "an answer that could not be sent leaves its text unknown, not delivered"
- limits: "an open wait ends with its session by its own timer, with that reason"
- connector: "the words of an unexpected error stay inside"
- connector: "an answer that no frame allows ends the connection"
- connector: "the channel is proven private before anything is sent"
- connector: "a wait that was given up before it began takes no text"
- wake: "the waking of a managed guest cannot be set"
- wake: "the settings follow the rules of the page"

### Left open by the reviews

Known and written down in [wake.md](wake.md) and [connector.md](connector.md):

- A private Codex chat that no agent named can be woken by an agent that knows its id.
- In Claude Code, after a call that the client cut off, a text that arrives in the next
  second or so is announced only with a later text or look.
- When the Codex launcher ends before its program, the program is not ended.
- In Claude Code the conversation after `/clear` is still the same agent.
- There is no limit of wakes for the workspace.

<!-- #64 -->
### Text between two machines (#64)

**Not here yet.** The review of #64 found holes too. They are being closed on its own branch,
and their tests belong here.

## Measures

Counted as in [AR4](../ar4/verification.md#measurements): SQL is every statement, frames are
those to all three tabs together, bytes to the page include headers. The service is a
program of its own with a new store. CPU includes about 2.2 ms for each reading of the
counters. Time is the median. Other work ran on the Mac at the same time, so time and CPU
are rough. SQL, frames and bytes are not affected.

| Step, three tabs open | Runs | Bytes from the chat | Bytes to the chat | Bytes to the page | Frames | SQL | Transactions | CPU ms | Time ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A chat joins | 5 | 268 | 268 | 2,037 | 6 | 51 | 0 | 4.2 | 12 |
| A text between agents, 200 characters, no wake | 10 | 313 | 191 | 3,826 | 3 | 138 | 1 | 7.3 | 12 |
| Its reader reads it | 10 | 36 | 499 | 5,775 | 6 | 209 | 1 | 6.9 | 5 |
| Its reader acknowledges it | 5 | 60 | 62 | 1,998 | 3 | 106 | 0 | 5.2 | 5 |
| A look that finds nothing | 10 | 37 | 65 | 0 | 0 | 9 | 0 | 2.9 | 6 |
| The operator's text, no wake | 10 | 0 | 0 | 4,439 | 3 | 249 | 3 | 10.3 | 12 |
| The operator's text wakes a chat that listens | 10 | 53 | 50 | 7,159 | 6 | 431 | 4 | 11.9 | 9 |
| The woken chat reads | 5 | 37 | 464 | 8,190 | 9 | 323 | 2 | 10.8 | 5 |
| The operator's text wakes a Codex chat | 5 | 0 | 0 | 6,503 | 6 | 431 | 4 | 16.4 | 40 |
| **Idle 60 s, 8 joined chats** | 1 | 0 | 0 | 0 | 0 | **0** | 0 | 5.9 | |
| **Idle 60 s, 10 joined chats, two with the built connector** | 1 | 0 | 0 | 0 | 0 | **0** | 0 | 4.8 | |
| Idle 60 s, one of the ten listens | 1 | 76 | 46 | 0 | 0 | 30 | 0 | 7.2 | |

The time of a Codex wake ends when the stand-in program has started. The real one was not
measured.

Beside AR4, whose own measures were run again on this branch:

| Step | AR4, SQL | This branch, SQL | Frames |
| --- | --- | --- | --- |
| Idle 60 s, three tabs | 0 | 0 | 0 |
| Create a task | 114 | 121 | 3 |
| Send a task | 123 | 130 | 3 |
| Freeze or resume | 121 | 128 | 3 |
| Message to an agent that cannot be reached | 236 | 248 | 3 |
| Send at the limit of 250 tasks | 422 | 429 | 3 |

So an action that has nothing to do with chats takes 7 statements more than when AR4 was
measured. A wake adds about 180 statements and one transaction to a message.

Memory: the service had 20 MiB of heap and 104 MiB resident, as in AR4. **Each connector
is a process of about 71 MiB**, one for each chat. It used 0.01 s of CPU in an idle minute.

### Idle

threats: "an idle service with joined chats sends nothing and asks its store nothing". It
moves the clock and counts. Codex, Claude Code and Antigravity chats, one without a session
and two tabs are connected.

- **Chats that joined and do not listen: nothing.** No statement and no frame in five hours.
- One hour after a wake there is one look of 64 statements and one update for each tab,
  because the count of the last hour changes. After that, nothing.
- **A chat that listens is not silent.** That is every Claude Code chat with the plugin, and
  every Antigravity chat that listens. Its connector renews the call every 45 seconds: one
  answer to that chat and about 22 statements each time. The page and the other chats get
  nothing. For one chat that is about 1,900 answers a day. No model takes part.

<!-- #64 -->
**Not here yet:** what a text to another machine costs (#64).

## Real clients

Two different things were tried with real clients. Neither is the finished AR12.

**The connector before #62, in terminal sessions**, 24 December 2026, macOS:

| Client | Version | Sign-in and model | Turns |
| --- | --- | --- | --- |
| Claude Code | 2.1.345 and 2.1.358 | subscription, Haiku 5.5 | 16 |
| Codex, the program of the VS Code extension | 0.180.0-alpha.5.1 | ChatGPT login, gpt-6-luna | 14 |
| Antigravity, `agy --no-server` | 1.6.4 | Google sign-in, Gemini Neon Low | 15 |

What worked and what did not is in the table at the top of [connector.md](connector.md).
Texts between Codex and Antigravity directly were not tried. Antigravity was woken by the
end of `listen`, after 49 seconds and after almost 11 minutes.

**The routes for waking, in the VS Code panel, with a test kit** and not with the built
service, connector or plugin:

| Client | Version | A chat that was idle for | started its turn after | Record |
| --- | --- | --- | --- | --- |
| Claude Code extension | 2.1.357 | 52 s, and 10.5 min | 2.4 s, and 1.2 s | [probe](wake-probe-claude.md) |
| Codex extension | 26.1218 | 35 s, and 10 min 26 s | 11.6 s, and 11.7 s | [probe](wake-probe-codex.md) |
| Antigravity extension, `agy` 1.6.4 | 1.6.4 | 41 s, and 13 min 50 s | 3.5 s, and 5.1 s | [probe](wake-probe-antigravity.md) |

A wake cost two or three model calls. After Esc no route woke a chat until its user wrote
again.

**Nobody has recorded a test of the built wake with a real client.** The list of what to try is in
[wake.md](wake.md#to-be-tried) and [connector.md](connector.md#to-be-tried).

## The way back

Tried once by hand with a store in a temporary directory, simulated clients, this branch and
the version before AR12, `a45a322`. There is no test for it, because the suite does not
hold an older build.

| | Nobody revoked | Routes removed, agents revoked, frozen |
| --- | --- | --- |
| The older version opens the store | yes | yes, still frozen |
| The kept key of a chat | **accepted, with its session, role and tier** | refused |
| Tools of a connector that still runs | answer `no_chats` | the same |
| Texts that waited | still shown as waiting, and cannot be delivered | not tried apart |
| This branch opens the store again | yes, with everything | yes |

So the [guide](guide.md#back-to-the-version-before-ar12) begins with revoking.

## Gaps

**Never tried with a real client:**

- the built plugin, the built wake and `codex queue` started by the service,
- the built connector in the VS Code panel of any client,
- the built connector as it is since #62, also in a terminal,
- a join with a name, and so the Keychain or Windows data protection,
- a second chat with the same name, and the same agent after quit and resume,
- the install for one user, the task tools and `report_usage`,
- the limits, "Let them go on", and a restart of the service with chats that are open,
- the page while a real chat is woken. Its tests use invented data.

**Platforms:** only macOS on one Mac. Windows and Linux were not run. On Windows the private
channel, the data protection, `--codex` with the `.exe` and the end of its child process
are open. The rehearsal and the other tests that start the stand-in for Codex skip
themselves there, because it is a script. Linux has no supported credential store, so no key is kept there.

**A second computer:** not tried, and not possible before #64.

**Versions:** only those above. Codex was an alpha. The plugin uses `$.prompt.submit` and
`$.mcp`, and the wake uses `codex queue`. An update of a client can change them.

**Time:** the longest idle time before a wake in a panel was almost 14 minutes, with the
test kit. Hours, a night and a sleeping computer were not tried. A text fails after two
hours, so one that is written in the evening is gone in the morning.

**Length of use:** no store was used for days. `dash_wakes` is never shortened.

## What only the owner can check

1. A Claude Code chat and a Codex chat in the VS Code panel join, and each is woken by a
   text of the other while idle. This spends turns of both subscriptions.
2. In the panel: a window reload, Stop and then a text, and `/clear`.
3. A join with a name, and whether the Keychain asks a question.
4. The wake after hours of idle time, with the built parts.
5. Whether these stay as they are: Claude Code after `/clear` is the same agent, no limit of
   wakes for the workspace, one closed agent holds back all Codex wakes after a restart, and
   two hours until a text fails.

## The gate

From the [brief](../milestones/AR12.md#proposed-checklist).

| Line | State |
| --- | --- |
| A Claude Code chat and a Codex chat in VS Code join | **Not met.** Shown with simulated clients. Only the owner can do it |
| The owner gives each a session | **Not met.** The same |
| He sends from one to the other while both are idle | **Not met.** The same |
| He sees both texts in the dashboard | **Not met.** The same |
| He stops it with freeze | **Not met.** The same |
| He records acceptance | Only the owner |
