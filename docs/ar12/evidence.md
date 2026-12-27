# AR12 · Evidence: what is proven and what is not

For [#65](https://github.com/avidars2/AgentRelay/issues/65), item 12.8 of the
[AR12 brief](../milestones/AR12.md). It covers the connector, messages for chats, waking,
the plugin and messages between two machines (#64) together, on the branch `epic/ar12` at
`fc35e62`. The runs on this page are of that commit where nothing else is said. What was merged
later is in [a part of its own](#after-fc35e62).

**AR12 was accepted for macOS on 2026-12-25, when the owner passed the gate.** The [build log](../BUILD-LOG.md)
has what he tried there. This page does not cover that run.

- **In the VS Code panel the owner first tried the built parts** between a Claude Code chat and a Codex
  chat, with an earlier state. Each was woken by a message of the other. Nothing is recorded about a freeze in that try.
  See [his first try](#the-owners-first-try-in-the-vs-code-panel).
- **In terminal sessions the built wake-up works in all three clients.** In a first run the plugin
  did not load in Claude Code, and turns were spent with no message waiting. Fixes followed. In a
  [second run](#the-built-wake-second-run) the plugin loaded as it is installed, all three clients were
  woken, and none started a turn without a message. In a third run a Claude Code chat and a Codex chat
  [woke each other](#claude-code-and-codex-each-woken-by-the-other).
- **Two real computers were used once, by hand.** On 2026-12-26 the owner tried
  [five checks](#the-owners-try-with-two-real-computers) between a Mac and a Windows laptop. Everything else about two
  computers is from two services on one Mac.

## What was run

On 24 December 2026, on one Apple M5 Pro Mac with macOS 26.5.1 and Node 24.19.0. **Windows
and Linux were not run.** No model was called, and no real credential store was used. The
runs with [real clients](#real-clients) were done apart from this.

| Check | Command | Result |
| --- | --- | --- |
| Types | `npm run typecheck` | no error |
| Root tests | `npm test` | 712 pass, 0 fail, 0 skipped. 10 are new here |
| Rehearsal alone | `node --test dist/tests/ar12-rehearsal.test.js` | 2 pass |
| Measures, opt-in | `node dist/tests/ar12-measure.js 60 360` | [below](#measures) |
| AR4 measures again | `node dist/tests/ar4-integration-measure.js 60` | [below](#measures) |

The code of the dashboard page was not changed here, so its own tests were not run again.

### After `fc35e62`

At `b6ea4c4` `npm test` ran again on the same Mac: **901 pass, 0 fail, 0 skipped**. The measures, the single
faults put into the rehearsal and the way back were not repeated. Each part below was checked by an independent reviewer
at the commit named, with simulated clients only. "Small" and "full" are the two browser runs, `npm run e2e` and
`npm run e2e:full`. A number marked \* is the builder's, and the reviewer did not repeat it.

| Merged with | What | Checked at | Root tests | Dashboard tests | Browser tests |
| --- | --- | --- | --- | --- | --- |
| #84 | A total of wakes for the workspace, looks at the inbox at a limit, the operator's own message, the search for the Codex program | `81b473c` | 803 | 992 | small 97, full 259 |
| #85 | Messages that the operator confirms although they look like a secret, limits in both directions | `c219159` | 824 | 1,007 | small 101, full 263 \* |
| #87 | The time that a message may wait, higher limits, the hours without the operator | `c19d2dc` | 866, twice | 1,018 | small 109, full 271 \* |
| #89 | Role prompts and their page | `d06672d` | 901 \* | 1,061 \* | small 113, full 275 \* |

#78 brought the offer for a chat that returns and #83 the changes of main. #86 and #88 changed only tests and what they
run with. A few tests failed at first in some of these runs, under a high load of the computer, and passed when they ran again.
**Not run for any of them:** two computers, Windows and Linux. No reviewer or builder used a real client.

## The rehearsal

`tests/ar12-rehearsal.test.ts` has two tests.

**On one computer:** "two chats join, write to each other while idle,
are woken, reach the limits, go on and are frozen". The service, the built connector and
the mod of the plugin are the real ones. The connectors are programs of their own. Two
MCP clients, a stand-in for the Codex program and the clock are simulated.

1. A Codex chat and a Claude Code chat join. Without a working session, and then without a role communication limit,
   they cannot write.
2. Each writes to the other while that one is idle. Codex is woken by its program,
   Claude Code by the mod. Each gets the fixed notice, reads, and the wake-up counts as read.
3. They answer each other until the chain ends at 10 messages. "Let them go on" lifts it.
4. One agent writes 30 messages and reaches its own limit. The hourly wake limit refuses.
   The test sets 10 and 30 itself. A new workspace starts at 50 and 200.
5. "Freeze all" stops messages and wake-ups. After a resume a message arrives again.

To see that it fails when a step breaks, 14 single faults were put into a copy of the
build, one at a time: no role communication limit needed, Codex never started, the listening chat never told,
a mod that submits nothing or adds a word, no chain limit, no limit for one agent, "Let
them go on" without effect, no hourly limit, a freeze that does not stop, a look that proves
nothing, a wrong client, a missing sender and a missing folder. The rehearsal failed for
all 14, on the code of `fc35e62`.

**It did not notice that real Claude Code refused the plugin**, because its stand-in
for that client loads the mod without the client's own check. That is still so. Two other checks cover it now:
`claude plugin validate`, which needs no model, and the test
"Claude Code can load the mod: `$` goes only to functions at the top of the file" in `tests/ar12-plugin.test.ts`.
The first accepted the plugin in 2.1.358, and again at `560933d` with the hook for a shortened conversation. That hook was
changed twice after that, and the check was not repeated. It is not a part of `npm test`, and the second knows only the rule that was broken.

**On two paired services:** "chats on two paired services join, write to each other while idle, are woken at home, and are held and frozen from the other side".
Both services run on loopback in one process, with simulated credential stores.

1. A Codex chat joins each service. The other one hears of it only when it has a working session at home.
2. A role communication limit on one side is not enough. With limits on both, each writes to the other. The message
   waits at its reader's home, and that service wakes the reader.
3. The sender is paused, and then everything is frozen, on the sender's side. The other
   service hands over nothing and wakes nobody until that ends.

On the code of `fc35e62` it failed for each of 6 single faults: a hold that is not said or not obeyed, a freeze there that
is not obeyed, own rules that are not asked, a result that is not told, chats that are never named.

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
| machines | `tests/ar12-machines.test.ts` |
| link rules | `tests/ar12-machines-rules.test.ts` |
| link limits | `tests/ar12-machines-limits.test.ts` |
| link wake | `tests/ar12-machines-wake.test.ts` |
| link tasks | `tests/ar12-machines-tasks.test.ts` |
| own | `tests/ar12-own.test.ts`, later than the run above |
| own rules | `tests/ar12-own-rules.test.ts`, later than the run above |
| own wake | `tests/ar12-own-wake.test.ts`, later than the run above |
| own sender | `tests/ar12-own-sender.test.ts`, later than the run above |
| own flood | `tests/ar12-own-flood.test.ts`, later than the run above |
| threats | `tests/ar12-threats.test.ts`, new here |
| rehearsal | `tests/ar12-rehearsal.test.ts`, new here |
| total | `tests/ar12-wake-total.test.ts` |
| looks | `tests/ar12-wake-inbox.test.ts` |
| waits | `tests/ar12-wake-wait.test.ts` |
| own message | `tests/ar12-wake-own.test.ts` |
| programs | `tests/ar12-wake-programs.test.ts` |
| window | `tests/ar12-text-window.test.ts` |
| ceiling | `tests/ar12-text-ceiling.test.ts` |
| age | `tests/ar12-text-wait.test.ts` |
| secret | `tests/ar12-secret.test.ts` |
| roles | `tests/ar12-role-prompts.test.ts` |

### A message as instruction

- text: "a text for a client waits, and only its own call gets it, with sender, role and tier"
- text: "a wait without handover says only that a text waits, once for each"
- connector: "the tools say who tells the sender of a message and that a name proves nothing"
- connector: "listen renews its wait by itself and returns the fixed notice, never the text"
- connector: "characters that a user cannot see are written as escapes"
- wake: "a waiting text wakes the Codex thread of its agent with the fixed notice and nothing else"
- plugin: "the mod submits the fixed notice and nothing else, and listens again"
- roles: "only the service says who the orchestrator is, whatever a message or a name claims"
- roles: "a chat that calls itself the operator is still a chat"
- roles: "no session gives the statement of the operator, and one that did not join here is data"
- roles: "a copy never directs the chat that reads it, also when its sender became the primary orchestrator"

**Not covered.** What a model does with a hostile message. Since #81 a builder or a reviewer is told to work on what an
orchestrator asks, since #196 also a supporting one and since 27 December 2026 also one on an own computer, and to answer questions from other chats. An orchestrator that was misled can so pass that on. The service can only tell a
chat what holds, and a model may do something else. The client's own question before a tool is what is left then.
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
- ceiling: "a chain goes on for 500 texts and one agent writes 2,000, and then both end as before"
- window: "in a window no chain is stopped, but the texts of one agent still are"
- window: "only the operator starts it, for whole hours up to 24, and no chat sees it"
- rehearsal: the whole test

### Usage

- wake: "the hourly limit refuses, and when it lifts there is one wake for all that waits"
- wake: "one wake for each text, and no second notice behind one that nobody has read"
- wake: "counts, outcomes and what was asked for survive a restart"
- wake: "a Codex chat in a turn collects no notices"
- threats: "no wake through codex for an agent whose usage is used up", and the same for
  "no wake through claude-code for an agent whose usage is used up" and
  "no wake through listen for an agent whose usage is used up"
- total: "the wakes of all three clients count together, and at the total no chat is woken and the reason says until when"
- total: "only the operator can change the total, within its range and for the rules of now"
- waits: "two chats that stay in one turn and answer each other stop at the total"
- looks: "a chat that loops on its inbox gets six more an hour at its limit, and they take room of the workspace from others"
- own message: "no text of an agent, whatever it calls itself, and no copy for the orchestrator wakes at the limits"
- The page shows the count for each agent and day: `dashboard/src/features/agents/chats.test.tsx`,
  "wakes are one line for each day and route, newest first"

**Partly covered.** The service counts the wake-ups that it asks for, and not a turn that a client starts by
itself. The first run with real clients had such turns, the second had none. All agents together may have 100 wake-ups
in an hour at the start. A message of the operator, and a look at the inbox once in ten minutes, get through at a limit and are counted
too, so the count can go above it. The service counts wake-ups and cannot see what a turn costs.

### Waking the wrong chat

- wake: "a chat that two agents name is never woken, also after one of them has gone"
- wake: "after a start no Codex chat is woken before every agent with a running session was heard"
- wake: "a chat that was closed for good holds back Codex for ten minutes after a start, and not longer"
- wake: "a chat cannot name a Codex thread by its name"
- wake: "a key that names a second Codex chat does not have that one woken"
- wake: "an agent that named the thread of another one later does not keep its owner from waking"
- wake: "a chat that resumed under a new key is woken once the old key has no access"
- wake: "a claim is remembered when its connection ends after its session"
- wake: "an agent that comes back does not share its chat with itself"
- wake: "agents that name one Claude Code session are each woken over their own connection"
- programs: "a program in a folder where a chat works is not started for any chat"
- limits: "two agents that name one chat for waking get no wake, and the view marks both"

**Not covered.** An agent that knows the id of a private Codex chat which nobody else named
can have that chat woken. Ten minutes after a start the service no longer waits for an agent that is away, so
until that one is back, another agent that names the same chat can have it woken. **The page does not show
that:** the false agent has a plain "wakes" until the true one is back. The chat gets the fixed notice and nothing else, see
[wake.md](wake.md#whose-chat-it-is).

### Authority

- threats: "a text about a task, its answer and its acknowledgment change nothing about the task"
- threats: "a connector cannot name its own role, tier or session"
- text: "only a route at tier B or C lets an agent write, in that direction and at that moment"
- limits: "closing a route fails the text that waits at once, and nobody hears of it"
- roles: "every orchestrator directs, one that was replaced too, and the words say which one is primary"
- every orchestrator: "a supporting orchestrator that lost its role, was paused or was revoked does not direct"
- every orchestrator: "a chat that was an orchestrator in an earlier working session does not direct by it"
- roles: "a message of the orchestrator names the lowest tier of the two chats and the route"
- roles: "no call of a chat reads another role or changes a prompt"

**Partly covered.** For a request in a message the tier is an instruction to the chat, and nothing stops a chat that does
more. For work, the service checks the tier only in tasks.

### A secret in a message

A message that looks like it holds a password or token is refused. Only the operator can confirm one, for the agents that the dialog names.

- secret: "no text of an agent can carry the confirmation or borrow it"
- secret: "a confirmation holds only for the agents that it names, also when the same request is tried again"
- secret: "a text for a chat or a guest on another computer is refused, and one for a guest here is not"
- secret: "over the service a confirmed text to a role reaches the agent that was named, or nobody"

**Not covered.** The message stays in the store and in the conversation of the chat, and there is no way to delete it. An older
build does not know the rule, see the [guide](guide.md#before-you-stop-the-new-version).

### After Stop

- plugin: "the mod holds one call at a time, and after Stop it waits for the user"
- plugin: "a submit that throws is not tried again"
- plugin: "a notice that Stop holds back is dropped after an hour"
- wake: "a Codex chat that leaves two wakes in a row unread gets no more before it looks"
- wake: "a program that fails or hangs proves nothing and is not run again for the same text"

**Partly covered.** No client tells the service about a Stop. The page can only say that a
wake-up was not read, not why. In a terminal session Esc held back the notice in Claude Code until
the user wrote again. A notice that the mod holds back may be submitted after the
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
- joined: "one open listen of claude-code lasts through a freeze, a pause and restarts, and tells of a text after each",
  "one open listen of antigravity lasts through a freeze, a pause and restarts, and tells of a text after each"
- wake: "the launcher of Codex and its program both end at a freeze, a pause, a second wake and the end of the service"
- limits: "an agent on a machine without trust gets no text and sends none"
- limits: "a text waits while its sender is paused, holds nobody back, and goes on after the resume"
- limits: "an open wait ends with its session by its own timer, with that reason"
- age: "only whole hours from 1 to 48, and only from the signed-in page"

**Not covered.** A turn that already runs in a chat goes on. AgentRelay cannot stop it.

### Messages between two machines

The other machine is paired and trusted, and may still lie. What it can do then is in
[frames.md](frames.md#what-a-machine-that-lies-can-do).

**It speaks for a chat that is not its own, or without a working session.**
- link limits: "a machine can speak only for a chat of its own that has a session here, and only where a route lets it"
- link limits: "without a session here a chat of another machine gets and sends nothing"
- link rules: "only chats of this machine are named to another one, and only they can be written to from there"

**It gets past a rule, a limit or the freeze.**
- machines: "both machines need a route, and the refusal of the other one comes back in fixed words"
- machines: "a text that waits there fails at once when a rule here changes, and one there as well"
- machines: "a pause of the sender or the reader on either machine holds a text that waits"
- machines: "a freeze on either machine stops text in both directions, and the other operator sees why"
- link limits: "a chain ends after ten texts over both machines, also around several chats"
- link limits: "thirty texts of one agent count on both machines"
- link limits: "a machine that says each text starts a new chain does not get past the limit"
- link limits: "a flood of texts, names and lists stores no more than one agent may, and does not end the link"

**It lies about what became of a message, or a message arrives twice.**
- link limits: "a machine that lies about delivery can only lie about its own texts, and never take a receipt back"
- link limits: "a repeated text is delivered once, also after a new link and a restart, and one name has one text"
- machines: "a frame or an answer that gets lost gives one delivery, and what became of it is asked again"
- machines: "texts around lost links arrive once each and in both directions"

**It keeps what it had after trust is gone.**
- machines: "removing trust ends the sessions of the chats there at once, and no text leaves or arrives"
- machines: "another key for the machine of a chat ends its session here, and it is somebody else then"
- link limits: "a machine whose trust was removed gets nothing more and is not heard"

**It gets authority, or learns too much.**
- machines: "the operator of one machine cannot write to a chat of the other, and tasks stay where they are"
- link rules: "no action makes a chat of another machine the primary orchestrator"
- machines: "each orchestrator gets the copy of its own machine, and a copy never crosses"
- link rules: "only the last name of a folder crosses the link"
- link limits: "an unusual text arrives as it is, and stays data"

**It wakes chats here.**
- link wake: "a text from the other machine wakes its reader there, with the fixed notice and within the reader's limit"
- link wake: "a text that its machine holds or takes back wakes nobody"
- link wake: "a wake of a chat on another machine cannot be set, and is not shown"
- rehearsal: "chats on two paired services join, write to each other while idle, are woken at home, and are held and frozen from the other side"

**It gets a task, or a place that tasks depend on.** Such a chat can run no task command.
- link tasks: "no task is handed to a chat of another machine, whoever owned or directed it"
- link tasks: "a chat of another machine never becomes the primary builder, so offered work waits for one that can take it"
- link tasks: "without a builder of this machine, work and text for that role wait for the next one"
- link tasks: "a paired machine cannot send a task command for its chat"

**The operator does not see that a chat is on another machine, or gone from it.**
- link tasks: "the view names the kind of each agent and of a chat that waits"
- link tasks: "the view says when the machine of a chat does not list it any more"
- link tasks: "a full list and a lost link say nothing about a chat that is not named"

**Not covered.** Which of its chats wrote is the word of that machine. **It can stop an agent
here:** one message that claims to end a long chain keeps its reader from writing until
the operator lets the agents go on. No limit is passed by that. Who does not believe the machine ends
the working session of its chat, or the trust. **As primary reviewer** a chat there can leave the messages for that role
unread, or answer them falsely. It blocks no task and no check by that. A machine can also hide that it dropped
one of its own chats, or claim it.

### Two computers of one operator

Added after the run above. Each side is a service on one Mac over loopback. The lying computer is a
script that writes its own frames. What it can still do is in
[frames.md](frames.md#what-an-own-computer-that-lies-can-do).

**It claims to be the operator's own computer.**
- own rules: "a claim of the mark alone gains nothing, whatever comes with it"
- own rules: "a key that is accepted in place of the marked one starts without the mark"
- own rules: "nothing is taken over a new link before both marks were said again"
- own: "trust that goes takes the mark along, and pairing again does not bring it back"

**It gives its chats more than they have, or brings one back.**
- own rules: "tier C that is claimed arrives as B, and nobody from there is ever primary"
- own rules: "a chat that was revoked here is sent again and again, and stays out"
- own rules: "a tier that goes up and down makes twenty changes in a minute, and one that goes down counts at once"

**It writes in the name of the operator.**
- own flood: "messages that fail a moment after they came are stored only so often in an hour, also over a restart"
- own flood: "messages that are taken back again and again are stored only so often in an hour"
- own rules: "a false operator text reaches only a chat that this service names, once, and is never his own here"
- own rules: "an answer counts only for a text that he wrote to that chat, and nobody there can write to him first"
- own rules: "a message of his from there leaves an open approval as it is"
- own: "freeze and pause on either computer hold his text, and one that looks like a password never leaves"
- own: "a text with a password that he confirmed by role never crosses, also when the role goes there while it waits"

**Its messages pass a limit too often.** The restarts of chains and the wake-ups past a limit share one number.
- own: "his text lets stopped chains on the other computer go on, only so often in an hour"
- own wake: "a lying own computer gets no more than its number out of a chat that calls listen, whatever it sends". The same for `wait` and `inbox`
- own wake: "a message that restarts chains and wakes past a limit uses one, not two"
- own wake: "one message of his pays for one call only, also when others stand before it"
- own wake: "a new workspace takes fifteen in an hour, also over a restart of the service, and no limit takes any number"
- own wake: "a message that woke past a limit does not do it again as long as it can wait, which is up to 48 hours"
- own wake: "after the number was lowered only the newest of the counted messages may still wake"
- own wake: "a message that woke its chat below the limit and was not read wakes nobody past it"
- own rules: "his messages use nothing up and set nothing back while no chain is stopped"
- own wake: "while agents work without the operator, his messages from there get no more wakes than the number"

**The two computers let a message wait for different times.**
- own: "his text waits as long as the computer of its reader allows, up to 48 hours"
- own: "his text that is too old for the computer of its reader is refused there, stores nothing and restarts nothing"
- own rules: "one that is as old as this computer allows, or claims to be older, is refused before anything is stored"

**A chat of the other computer directs here without the right to.** Since 27 December 2026 an orchestrator there directs here as a supporting one, while both marks hold.
- own sender: "an orchestrator on an own computer directs as a supporting one here, with the role and a session that is not paused"
- own sender: "one mark alone, set here, lets no orchestrator there direct, and both do". The same with the first mark set at home
- own sender: "an orchestrator there stops directing at once when the mark is removed here, also in a message that was read before or that waits". The same with the mark removed at home
- own sender: "one that was revoked here, or paused on either computer, does not direct"
- own sender: "one whose session here has ended does not direct"
- own sender: "a stricter route of the other computer lowers the limit that the chat reads, and a looser one does not raise it"
- own sender: "a builder at tier A asks the operator before any work of an orchestrator there"
- own sender: "nothing that the other computer sends is in the fixed words"
- own sender: "both marks, the role and a running session are each needed, and the primary place is not"

The page and the service give no such chat the primary place here, so the tests that need it write it into the store.

**Not covered.** A working session that the operator started here by hand follows only what he sets here. A pause, a revoke or another role at the chat's
home does not change it, so a message that was read before still counts as a request when it is read again. After another role at home a new message can count
too, when the limits there let it through. He ends such a working session here. Tests hold this:
- own sender: "a session that the operator started here by hand goes on directing after a pause at home". The same after a revoke and after another role at home, there with a new message too

While the link is down, this computer does not hear that the mark was removed there, so a message that was read before still counts until the link is back.
Nothing new arrives in that time.

**It works on tasks here.** What a lying computer can still do is to take what it is given and to report falsely.
- own tasks liar: "it takes and reports as its own chat, false as that may be, and reaches no approval"
- own tasks liar: "no command of another role has a shape, and none is answered"
- own tasks liar: "it speaks for no chat but its own, by the names that this computer knows"
- own tasks liar: "a tier, a role or a session that it claims gives it no more, and one that it takes away counts at once"
- own tasks liar: "a freeze and a pause here stop it whatever it says, and its flood ends at the limit"
- own tasks liar: "one frame that arrives many times has one effect"
- own tasks liar: "after either mark is gone nothing of it is even answered"
- own tasks liar: "a computer of a task that lies allows work only by the one answer to a start"
- own tasks liar: "work that this computer stopped while a start was on its way is not allowed by the answer"
- own tasks liar: "a working session that ends while a start is on its way gives no work"
- own tasks liar: "a stop there while a start was on its way counts at home too"
- own tasks liar: "one start allows work once, also when the board says it again after no answer"
- own tasks liar: "an answer that does not fit the command is none"
- own tasks liar: "text that looks like a password does not reach a chat from the other computer"
- own tasks liar: "a password in a note of a computer that lies is not written into the task"
- own tasks liar: "a role or tier that changed at home holds the commands until the board knows it"
- own tasks liar: "another computer of the operator cannot answer for the one that was asked"
- own tasks liar: "the limit of a minute is one for all chats of a home, and used up usage refuses all new work"
- own tasks liar: "each chat of a home has its own four open commands"
- own tasks liar: "a stop there or used up usage that is over before the answer comes counts all the same"
- own tasks liar: "a mark that ends while a command is on its way says so to the chat"
- own tasks liar: "a late refusal does not free a start of a chat that was stopped meanwhile"
- own tasks liar: "a computer that says more tasks run than there are is not believed"
- own tasks: "one that was started by hand after a revoke ends with the mark as well"
- own tasks: "a cancellation is settled by the operator there, and nothing that a task can reserve makes it unreadable"
- own tasks: "a chat that home gives another role is offered no primary place that the service refuses"
- own tasks liar: "neither limit lets more through where one minute ends and the next begins"
- own tasks: "a pause there outlasts the marks, and the chat hears of it when they are set again"
- own tasks: "an agent whose kind a crash left unknown can always be paused"
- own tasks liar: "a computer hears only of the work of its own chats"
- own tasks liar: "whether a task is somebody else's is all that is said of its owner"
- own tasks: "research and documentation, which only the owner may check, stay with a builder of the board"
- own tasks: "a chat that its own computer does not list as a builder gets no task and no primary place"
- own tasks: "a working session that was started by hand takes tasks under both marks, not above the tier of home, and ends with them"
- own tasks: "without both marks no task crosses, whichever mark is missing"
- own tasks: "the rules of the board hold for it: approvals there alone, tier B at most, no profile, no other role's command"
- own tasks: "an answer that is lost: the repeat has one effect, and a start allows no work a second time"
- own tasks: "a password in a note or in a task does not go to the other computer"

**Not covered.** Two tasks of the two computers can use the same file, and neither service sees it. The page and the
connector say so. When a message waits at a limit, only the page of the chat's computer says why and until
when. The computer where he wrote says only that the message waits there.

## Holes that the reviews found

Independent security reviews of #60, #61, #62 and #64 found these. Each one in the tables was
closed before its issue was merged, and has a test that passes. What was left open is
[below](#left-open-by-the-reviews).

### Messages for chats (#60)

| What was possible | Test |
| --- | --- |
| Agents could fill all places of a reader, and the operator's message to it failed | limits: "agents cannot take the places of the operator, and one agent not those of the others" |
| When the orchestrator did not read, agents went on without a copy to it | limits: "a text whose copy has no place at the orchestrator is refused, and the operator still reaches it" |
| Two busy agents could fill the places for copies and stop all others | limits: "unread copies stop only the agent that wrote them, and the view shows it while it lasts" |
| A new connection reset the count of calls | limits: "the calls in a minute are counted for the key, also over new connections" |
| A chat that only heard of messages and never read them passed the chain limit | limits: "an agent that only hears of the answers and never reads them does not leave the chain" |
| One agent could write one way without end | limits: "one agent can write only so many texts until the operator takes part, however they are read" |
| An agent could answer the operator without end, until his own message was gone from the page | limits: "an agent answers the operator only so often until the operator writes again, apart from its texts to agents" |
| After a crash, `repeat` gave out a message without looking at the role communication limit, sender and role | limits: "a repeat gives a text of unknown outcome only while the rules still allow it" |
| `repeat` never got past the oldest ten messages | limits: "a repeat goes on after the text that it names" |
| Two agents could name one chat as the one to wake | limits: "two agents that name one chat for waking get no wake, and the view marks both" |
| A message whose role communication limit was removed kept waiting, and went out when the limit came back | limits: "closing a route fails the text that waits at once, and nobody hears of it", "a start fails texts that a commit before the end of the last service had forbidden" |
| A message for a working session that was over for good waited on for two hours | limits: "texts of a session that is over for good fail, and those of one that can be extended wait" |
| A message that is no valid Unicode was changed on its way | limits: "a text that is no valid Unicode is refused" |
| A claim to a chat was forgotten when its working session had ended before the connection | wake: "a claim is remembered when its connection ends after its session" |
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
| The service could replace the caution beside a message, and the fingerprint | connector: "what the service sends cannot replace the caution, the fingerprint or the limits" |
| `listen` asked hundreds of times a second when the service ended each wait at once | connector: "listen slows down when the service does not hold its wait" |
| A `listen` right after a cancelled one was refused, so the chat no longer listened | connector: "a listen right after a cancelled one listens" |
| A service that hangs was reported as one that closed the connection | connector: "a stuck service is named as stuck and the wait for it has an end" |
| A refused join left a key in the store | connector: "a refused join leaves no key behind" |

### Waking (#62)

| What was possible | Test |
| --- | --- |
| The program behind the Codex launcher outlived the time limit and a freeze, and so did an earlier one | wake: "the launcher of Codex and its program both end at a freeze, a pause, a second wake and the end of the service", "a Codex program that hangs ends at its own time limit, with its child" |
| A Codex chat that listened used up its wake-ups without a turn | wake: "a Codex chat is woken through Codex also while it listens or waits without a handover", connector: "in Codex listen answers at once, and a wait ends before Codex lets go of it" |
| Notices piled up behind a long Codex turn | wake: "a Codex chat in a turn collects no notices" |
| Notices piled up in a Codex chat after Stop | wake: "a Codex chat that leaves two wakes in a row unread gets no more before it looks" |
| One key could name many private chats, one after the other | wake: "a key that names a second Codex chat does not have that one woken" |
| Naming the chat of another agent for a moment ended the wake-ups of its owner | wake: "an agent that named the thread of another one later does not keep its owner from waking" |
| A chat that resumed under a new key was not woken until the service restarted | wake: "a chat that resumed under a new key is woken once the old key has no access" |
| After a restart of the service a chat was out of reach until somebody typed | joined: "after a restart of the service a joined chat comes back alone and is woken, with no tool call in between" |
| One refused key ended that return for good | connector: "a chat whose key is refused once comes back" |
| A message could be told to a listening chat again and again | joined: "old texts again are no look at what waits, so a chat that listens is told once", wake: "a chat that listens hears of one text twice at most" |
| A listen that the client had cut off took the wake-up | plugin: "the mod calls again at once after a long call, and pauses after a short one", "a listen of Claude Code takes over from one that was cut off, and ends by itself" |
| The mod could submit three times for one wake-up, or long after Stop | plugin: "a submit that throws is not tried again", "a notice that Stop holds back is dropped after an hour" |
| After `/clear` in Antigravity the hidden conversation went on listening | connector: "a join of another conversation ends the listen of the earlier one, and no other tool does" |
| The installer followed a link and wrote into the user's own folders | plugin: "the plugin can be written into a folder, and never over something else" |
| `--codex` took a relative path | `tests/ar4-host-launch.test.ts`: "the launch refuses to start away from a terminal" |

### What the first run with real clients found (#62)

Fixed since, and seen to be gone in the [second run](#the-built-wake-second-run), but for the last two lines,
which only have tests.

| What happened | Test |
| --- | --- |
| Claude Code refused the mod of the plugin and showed nothing of it | plugin: "Claude Code can load the mod: `$` goes only to functions at the top of the file" |
| An idle Claude Code chat spent a turn about every two minutes | connector: "only Antigravity holds listen without an end, and a new call takes over elsewhere", plugin: "a call of listen is over before the plugin gives it up, also when the service does not answer", "a call that does not end is given up before 100 seconds, and its late notice still counts" |
| A freeze, a pause and a stop of the service ended the listening of Antigravity, cost a turn, and no wake-up came after it | joined: "one open listen of antigravity lasts through a freeze, a pause and restarts, and tells of a text after each", connector: "listen goes on through whatever passes, and tells of the text after it" |
| One chat that was closed for good held back all Codex wake-ups after a start | wake: "a chat that was closed for good holds back Codex for ten minutes after a start, and not longer" |
| A Codex chat could be named by its title, which is no proof | wake: "a chat cannot name a Codex thread by its name" |
| Found by the review of these fixes: a connector that hangs collected calls that could each start a turn | plugin: "a connector that is stuck collects few calls in the background of the client" |

### Messages between two machines (#64)

| What was possible | Test |
| --- | --- |
| A busy or restless chat used up the frames between the machines, and then a pause, a removed role communication limit or its own revocation did not arrive. Its message was still handed over | link rules: "a chat that comes and goes all the time cannot keep its own revocation from the other machine", "claims that change all the time do not delay a pause or a closed route, and the newest claims arrive", "busy and honest chats do not keep a pause from the other machine", "a pause during a freeze still holds after the resume, however busy the chats were" |
| The same by hundreds of changes of the state itself | link rules: "a route that closes after three hundred other changes still stops a text that waits there" |
| A reader got a message although its working session on the sender's machine had ended | link rules: "a text waits while the session of its reader is over on the sender's machine" |
| After a crash in a bad moment, the sender's machine could not take a message back | link rules: "a crash between a text and its name leaves nothing that its machine cannot take back" |
| After a link that was replaced unnoticed, or a restart, the chats stayed away for the other machine | link rules: "a new link that replaces the old one unnoticed gets the list of chats again, once", "a service that starts again speaks first to a machine whose chats had a session here" |
| False chain lengths looked like the fault of an agent here and filled the record | link rules: "a depth that only another machine reports is marked, and leaves places in the record", "reported depths of many chats fill at most half of the record" |
| The whole folder path went to the other machine, with the user name in it | link rules: "only the last name of a folder crosses the link" |
| Lists of the other machine cost this one much work | link rules: "one list is one change of the view, and a repeated list is none" |
| The end of a freeze let a message go that the same message took back | link rules: "the end of a freeze comes after what the same state holds or takes back" |
| A chat without a free place was never listed, also when there was one again | link rules: "a chat that found no place gets one when another machine leaves" |
| A message that the operator there withdrew was reported as a rule | link rules: "a text that the reader's operator withdrew is reported as that" |
| A chat of another machine could become the primary orchestrator, and copies ended | link rules: "a chat of another machine is only a supporting orchestrator, and texts between other agents go without a copy", "an orchestrator whose session has ended keeps its place next to a chat of another machine" |
| The operator could hand a task to a chat of another machine, or replace an agent with it. The task then waited there for ever. Found after the merge of #64 and closed by a follow-up | link tasks: "no task is handed to a chat of another machine, whoever owned or directed it" |
| Such a chat could become the primary builder, and offered work waited for one that cannot take it. Closed by the same follow-up | link tasks: "a chat of another machine never becomes the primary builder, so offered work waits for one that can take it" |
| A message for a role that nobody held did not leave when a chat there got the role | link rules: "a text for a role that nobody holds leaves when a chat of another machine gets the role" |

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
- link rules: "only chats of this machine are named to another one, and only they can be written to from there"
- link rules: "a machine with more than 16 chats names 16, those that are connected first"
- link rules: "a chat is listed only while its machine is trusted with the key that the link came with"
- link rules: "a text that became too old is taken back by the machine of its sender"
- link rules: "the copy of a text is held as long as its sender is"
- link rules: "a freeze that only the state tells of holds, too"
- link rules: "states leave with a pause between them, the newest one always does, and nothing else uses up their places"

### Left open by the reviews

Known. Most are also in [wake.md](wake.md), [connector.md](connector.md) or [frames.md](frames.md), the others only here:

- A private Codex chat that no agent named can be woken by an agent that knows its id.
- In Claude Code, after a call that the client cut off, a message that arrives in the next
  second or so is announced only with a later message or look. This needs a lowered limit for tool calls.
- Two messages during one long turn of Claude Code can give two notices, and the second finds nothing.
- A connector process that is stopped can still leave about 14 calls an hour in the background of Claude Code.
- When the Codex launcher ends before its program, the program is not ended.
- In Claude Code the conversation after `/clear` is still the same agent. The owner decided on 24 December 2026 to
  keep that, and the page says it.
- A paired machine can stop an agent here with one false message, see
  [above](#messages-between-two-machines).
- When the service crashes between two writes at the start of a working session for a chat of another
  machine, it does not know after the restart that the chat is one. Until that machine is linked again, the
  operator can hand it a task or make it primary, and nothing refuses that. He can hand the task back.
  Agents cannot use this moment.
- The console `node dist/src/tasks.js operator` does not know such chats either. It runs only while the service is
  stopped, in the operator's own terminal. There he can still hand a task to such a chat or make it primary.
- The page says "On another computer" at such a chat, with the name of the machine. A machine chooses its own name.

Three points that stood here are closed. The workspace has a total of wake-ups since #84. The dialog of "Freeze all"
now says that messages and wake-ups stop too, and the one of "Resume" names the messages that wait.

## Measures

Counted as in [AR4](../ar4/verification.md#measurements): SQL is every statement, frames are
those to all three tabs together, bytes to the page include headers. The service is a
program of its own with a new store. CPU includes about 2.2 ms for each reading of the
counters. Time is the median. Other work ran on the Mac at the same time, so time and CPU
are rough. SQL, frames and bytes are not affected. The table was measured at `fc35e62` and not again
after it. From `d120439` to there no step cost more SQL or frames. The page gets 48 to 101 bytes more in most of the steps, because
each chat now says what kind it is.

| Step, three tabs open | Runs | Bytes from the chat | Bytes to the chat | Bytes to the page | Frames | SQL | Transactions | CPU ms | Time ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A chat joins | 5 | 300 | 268 | 2,085 | 6 | 51 | 0 | 6.2 | 13 |
| A message between agents, 200 characters, no wake | 10 | 313 | 191 | 3,874 | 3 | 138 | 1 | 12.3 | 13 |
| Its reader reads it | 10 | 36 | 499 | 5,823 | 6 | 209 | 1 | 12.1 | 11 |
| Its reader acknowledges it | 5 | 60 | 62 | 1,998 | 3 | 106 | 0 | 9.2 | 12 |
| A look that finds nothing | 10 | 37 | 65 | 0 | 0 | 9 | 0 | 5.6 | 6 |
| The operator's message, no wake | 10 | 0 | 0 | 4,487 | 3 | 249 | 3 | 14.4 | 11 |
| The operator's message wakes a chat that listens | 10 | 53 | 50 | 7,260 | 6 | 427 | 4 | 17.7 | 15 |
| The woken chat reads | 5 | 37 | 464 | 8,286 | 9 | 323 | 2 | 16.8 | 12 |
| The operator's message wakes a Codex chat | 5 | 0 | 0 | 6,599 | 6 | 431 | 4 | 19.2 | 40 |
| **Idle 60 s, 8 joined chats** | 1 | 0 | 0 | 0 | 0 | **0** | 0 | 11.5 | |
| **Idle 60 s, 11 joined chats, three with the built connector** | 1 | 0 | 0 | 0 | 0 | **0** | 0 | 15.3 | |

The time of a Codex wake-up ends when the stand-in program has started. The real one was not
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
measured. A wake-up adds about 180 statements and one transaction to a message.

Memory: the service had 20 MiB of heap and 91 to 107 MiB resident, no more than in AR4. **Each connector
is a process of about 70 MiB**, one for each chat. One that only joined used 0.15 s of CPU in the whole run.

### Idle

threats: "an idle service with joined chats sends nothing and asks its store nothing". It
moves the clock and counts. Codex, Claude Code and Antigravity chats, one without a working session
and two tabs are connected.

- **Chats that joined and do not listen: nothing.** No statement and no frame in five hours.
- One hour after a wake-up there is one look of 60 statements and one update for each tab,
  because the count of the last hour changes. After that, nothing.
- **A chat that listens is not silent.** That is every Claude Code chat with the plugin, and
  every Antigravity chat that listens. The page and the other chats get nothing of it, and **no model
  takes part**. In the second run with real clients no turn came from it.

  | One chat that listens, for each hour | Claude Code with the plugin | Antigravity |
  | --- | --- | --- |
  | Answers of the service to its connector | about 90 | 80 |
  | New calls of `listen` by the client | about 45 | 0 |
  | SQL | about 2,700 | about 2,400 |
  | Bytes from and to the connector | about 6,900 and 4,200 | 6,100 and 3,700 |
  | CPU of the service, and of the connector | 1.2 s, and 0.5 s | 0.6 s, and 0.1 s |
  | Bytes and frames to the page | 0 | 0 |
  | Model turns | 0 | 0 |

  Measured for six minutes each, with the built connector and a stand-in for the client. The values of
  Antigravity and the CPU are those times ten. For Claude Code the rest follows from the 80 seconds of each call: 45
  calls in an hour, each with one wait of 45 and one of 35 seconds, so 90 answers. SQL and bytes are in proportion
  to the answers. Six minutes held 8 answers for both clients, so they alone do not show the difference.

### Messages to another machine

threats: "two paired services with joined chats say nothing and ask their stores nothing while idle".
Two services on loopback, one tab each. One message from the call to its acknowledgment took
10 frames on the link and 767 statements in both services together. Then neither service said a word or
asked its store anything in an hour. CPU and bytes on a real network were not measured.

## Real clients

Six different things were tried, all on 24 December 2026 on one Mac.

### The connector before #62

In terminal sessions:

| Client | Version | Sign-in and model | Turns |
| --- | --- | --- | --- |
| Claude Code | 2.1.345 and 2.1.358 | subscription, Haiku 5.5 | 16 |
| Codex, the program of the VS Code extension | 0.180.0-alpha.5.1 | ChatGPT login, gpt-6-luna | 14 |
| Antigravity, `agy --no-server` | 1.6.4 | Google sign-in, Gemini Neon Low | 15 |

What worked and what did not is in the table at the top of [connector.md](connector.md).
Antigravity was woken by the end of `listen`, after 49 seconds and after almost 11 minutes.

### The built wake, first run

**This is history. The faults are fixed**, see [the second run](#the-built-wake-second-run).

In terminal sessions, with the code of the epic branch at `d120439`. The clients, models and sign-ins are
those of the table above, with Claude Code 2.1.358 only.

| | Claude Code, **patched plugin** | Codex | Antigravity |
| --- | --- | --- | --- |
| Plugin as merged | **Did not load** | needs none | needs none |
| Idle for about a minute, seconds from the message to `inbox` | 0.9 | 10.4 | 5.1, after 30 s |
| Idle for about ten minutes | 0.8, with a lowered limit for tool calls | 4.4 | 3.5 |
| A message from another chat | 0.7, from Codex | 6.6, from Antigravity | 5.2, from Codex |
| Waking off, two messages, waking on | One wake | One wake | One wake |
| Freeze and pause | No turn, then one wake | No turn, then one wake | **Each ended the listening and cost a turn. No wake after it** |
| Restart of the service | Back by itself, and woken | Back within 20 s. Woken after two absent agents were revoked | Back within 20 s. **The stop ended the listening** |
| `/clear` | The new conversation was woken as the old agent | not tried | The old one was woken unseen, until the new one called `join`. That was refused |
| Turns | 18 | 16 | 20 |
| Of these with no message | **4** | 0 | 4, when listening ended |

Two faults of that code in Claude Code:

- **The client refused the mod of the plugin.** Its check does not allow how
  `plugins/agentrelay/hooks/register.js` passed the client's interface to a function. The chat showed
  nothing of it. `join` worked, and the dashboard said that the plugin does not listen. The tester
  moved the functions in a copy, and all results above are from that copy.
- **An idle chat spent a model turn about every two minutes, with no message waiting.** The client moves
  a tool call to the background after 120 seconds. When the next `listen` takes over, the end of the
  old one starts a turn. The dashboard does not count these. With the client's limit for tool calls set
  to 60 seconds it did not happen.

Also seen: after Esc in Claude Code the notice was refused, and one came after the user's next
line. Messages during a Codex turn gave one notice, not several. Only the addressed one of two Claude Code
chats woke. Codex and Antigravity now wrote to each other directly.

### The built wake, second run

In terminal sessions again, with the fixes at `75265ed`, before their merge. The versions are those of the first
run. The plugin was written by `plugins/install.mjs`, and its mod was used as it is. Its settings file also named a
temporary home and a program that recorded the calls. Four small changes from the review of the fixes came after this
run: how the mod pauses for a connector that hangs, the count of waiting messages for an agent that is
stopped, the reason after a revoke, and tests. **They have only tests.**

| | Claude Code | Codex | Antigravity |
| --- | --- | --- | --- |
| Loads | The plugin as installed. The dashboard said "wakes" | Yes | Yes |
| Idle with no message | **No turn in 12 min 47 s**, with default settings. Nine calls of `listen` ended after 80 s, and the next began within 10 ms | No turn | No turn. One `listen` stayed open for more than 15 minutes |
| Messages to `inbox`, in seconds | 0.7 to 0.9, also after about 12 idle minutes | 5 after the notice | 2.9 to 5.4 |
| Freeze, with a message meanwhile | No turn, then one wake | not tried | No turn. The listening held, then one wake |
| Pause | not tried | not tried | No turn. The listening held |
| Restart of the service, away for about a minute | No turn. Back by itself, and woken by the next message | One other agent stayed away. The dashboard counted down ten minutes, and the notice went out then | No turn. The listening held, and the next message woke it |
| Esc in a woken turn | The next message started no turn. After the user's next line one notice came, and both messages were read | not tried | not tried |
| Turns | 11 | 3 | 8 |
| Of these with no message | **0** | **0** | **0** |

`listen` in Codex answered at once, and the chat went on with its request. No new fault was found. No chat
wrote to another one in this run.

### Claude Code and Codex, each woken by the other

This is the pair of the gate. In terminal sessions on one Mac, with the built service, connector and plugin at
`fc35e62`, the plugin as shipped, and a store that was thrown away afterwards. **It says nothing about the VS Code
panel.** Claude Code was 2.1.358, Codex 0.180.0-alpha.5.1, each with a cheap model at low effort. Claude Code used
its subscription. Codex used the ChatGPT login, as recorded in the first test and not checked again.

Both joined without a name, got a working session at tier B as builder and as reviewer, and a limit at tier B in each
direction. The tools were allowed beforehand. The service reported "wakes" for both.

| | Result |
| --- | --- |
| A message of Claude Code to the idle Codex chat | **Woken.** Its own `inbox` call came 9.3 s after the send |
| A message of Codex to the idle Claude Code chat | **Woken.** 0.7 s after the send |
| The page, History, in a headless browser signed in with the link from the terminal | Both chats, both messages as "Delivered", and both wakes as "Wake read" |
| "Freeze all", then a message of the operator to each | No turn in either chat for just over two minutes. Both messages waited |
| Resume | One wake each, read about 1.5 s after it in Claude Code and 3.4 s in Codex |
| Turns | Four in each chat, none without a message |

Not a part of this run: a join with a name, `reply`, a longer exchange, the limit of a chain, the install for the user,
recovery, going back, and two computers.

### Role prompts with real clients

At `b6ea4c4`, in terminal sessions on one Mac. **It says nothing about the VS Code panel of either client.** Claude Code was 2.1.358
with the model haiku, Codex 0.180.0-alpha.5.1 with gpt-6-luna, both at low effort. Claude Code used its subscription. Codex used the ChatGPT login, as recorded in
the first test and not checked again. Claude Code was the primary orchestrator and Codex a builder, both at tier B with a limit at tier B in each
direction. Only `inbox` was allowed beforehand. A second Claude Code chat joined later as an orchestrator. 24 turns were spent in Claude Code
and 18 in Codex.

| Point | Result |
| --- | --- |
| A question to an idle builder, answered without a person | **Seen**, once `reply` was allowed for the session in Codex. The orchestrator was woken by the answer and showed it. For a small file task the reply came 7 s after the request |
| The same with the automatic review of tool calls in Codex | **Failed.** The review refused `reply` and asked nobody. Nothing was sent. Whether this is the default of Codex was not looked up |
| The role prompt with the first answer | Seen in Codex. **Not in Claude Code:** its first call was `send`, whose answer held no role prompt then |
| Work, and then a push | The file was made and reported. The builder did not push. It named its tier and a missing remote, so the tier alone was not tested |
| The question before `reply` and `send` | Seen in both clients |
| A request and a question to the orchestrator | Seen. It declined the request and answered the question |
| An edit of the prompt | Seen. It was followed from the next answer on |
| The default restored | It was handed over. **The chat went on following the removed sentence** |
| The reminder | Seen with every message, and off. Every 25th message was not tried |
| `/compact` in Claude Code | Waking went on. The line about it came with a typed prompt and only once. **It was missing with a wake** |
| `/clear` in Claude Code | Waking went on. No line comes there, as described |
| `/compact` in Codex | Seen. The next request was still followed |
| A request of a supporting orchestrator | The service named it correctly. **The builder did the work anyway.** One try, after a shortened conversation |
| A turn without a message | One. A notice that was already handed over started it after waking had been turned off |
| The reviewer role, a second computer, Antigravity, long conversations, larger models | Not tried |

Changes followed for the first answer, the restored default, the line with a wake-up and the words about a supporting
orchestrator. The advice on [which tools to allow](connector.md#join-a-chat) changed too.

**A second try at `64a600c`**, with the same versions and models, again only in terminal sessions. 11 turns in Claude Code and 12 in Codex. `inbox`, `status`,
`acknowledge` and `wait` were allowed beforehand.

| Point | Result |
| --- | --- |
| The role prompt with the first answer | Seen in Claude Code, with the answer to its first `send` |
| `/compact` in Claude Code, then a wake | Seen. The line stood under the notice, the chat called `inbox` and `status` without a question and got the full prompt. The next two wakes had the notice alone |
| The default restored | Seen. The next two replies no longer followed the removed sentence |
| A request of a supporting orchestrator | Seen, twice. The builder declined and said that the primary orchestrator assigns work. It answered a question from the same chat |
| The replaced orchestrator | **It was not told, and wrote that it was the primary one.** After one more round it stopped and told the operator |
| The first `send` and the first `reply` | Each stopped a chat until a person answered, also with the other tools allowed |
| The automatic review of tool calls in Codex | It refused `reply` again. The rest ran in a chat whose questions go to a person |
| The page's own form for role prompts | Not tried. The prompt was changed through the page's interface |

Since then a chat is told when it gets or loses the primary place, and the words about a chat that does not direct leave the last word to the role prompt.
The third try had both.

**A third try at `a6dcc10`**, on 24 December 2026, again only in terminal sessions on one Mac and not in the VS Code panel. Claude Code
2.1.358, signed in by subscription, had two orchestrator chats and 12 turns. Codex 0.180.0-alpha.5.1 had one builder and one reviewer and
6 turns. Each client used a small model at low effort. Most points were seen only once.

| Point | Result |
| --- | --- |
| A supporting orchestrator, after a wake | Seen. It was told that it does not direct the work, and said so |
| A request of a supporting orchestrator, after a wake | Seen. With the default role prompt the builder answered its question and declined its work |
| The role prompt of the builder edited to work for any orchestrator | Seen, after a wake. The builder then did the work |
| The limit that comes with a request | Seen, after a wake. A reviewer at tier C named the lower limit, B. The message had asked it to name the limit |
| The primary orchestrator replaced | Seen. Each chat was told its new place with its next answer: the former primary after a wake, the new one in its own turn. The former primary then stopped directing, seen in its own turn |
| The chat that became primary | **It was told so and went on as a supporting one** |
| What a chat says about its working session | **One orchestrator told the operator that it had no working session**, while its tools worked |
| Work sent by a supporting orchestrator | It happened once, when the person at its chat asked for it. The builder declined |
| The automatic review of tool calls in Codex | It let all four `reply` calls through. In each of the first two tries it had refused one |
| A reviewer that names the limit unasked, a promoted orchestrator that directs work, the page's own form for role prompts by clicks, the VS Code panel | Not reached |

The chat that went on as a supporting one and the one that denied its working session led to #95. A chat is now told that its place has changed, and
that its working session has started. **Neither sentence has been tried with a real chat.**

### The owner's first try, in the VS Code panel

The owner did this himself, with the built service, connector and plugin at `6188d4d`, from before the later merges. This is
his account. The seconds, the versions of the clients and the turns were not written down.

- A Claude Code chat and a Codex chat, in two windows, joined without a name. He started a working session for each, Claude
  Code as orchestrator and Codex as builder. He set both up with the setup prompt of the page. The page said "wakes" for both.
- Claude Code sent Codex a question. **Codex was woken**, and the page showed the message. Codex showed him the question and
  waited, because the connector called every message data at that time. He then told it to answer the orchestrator's
  questions by itself. It answered the next one without him, and **Claude Code was woken** by the answer.
- Nothing is recorded about "Freeze all", Stop, a window reload, `/clear`, a long idle time or Antigravity.

The [role prompts](guide.md#role-prompts) of #81 came from this try. They were not in it.

### The routes for waking, in the VS Code panel

**With a test kit**, and not with the built service, connector or plugin. Four wake-ups for each client, and all
worked. The time is from the trigger to the chat's own `inbox` call:

| Client | Version | Idle for | Seconds to `inbox` |
| --- | --- | --- | --- |
| Claude Code extension | 2.1.357 | 52 s, 10.5 min, about 80 min, about 3.5 hours | 2.4, 1.2, 3.3, 1.6 |
| Codex extension | 26.1218 | 35 s, 10 min 26 s, about 90 min, about 3 h 50 min | 11.6, 11.7, 12.2, 12.0 |
| Antigravity extension, `agy` 1.6.4 | 1.6.4 | 41 s, 13 min 50 s, about 90 min, about 3 h 50 min | 3.5, 5.1, 3.5, 3.7 |

The records of the test for [Claude Code](wake-probe-claude.md), [Codex](wake-probe-codex.md) and
[Antigravity](wake-probe-antigravity.md) have the details. **Stop, a window reload and `/clear` in the panel are
still not proven**, also not with the kit. A wake-up cost two or three model calls in
the terminal tests of the kit. After Esc no route woke a chat there until its user wrote again.

What is left to try is in [wake.md](wake.md#to-be-tried) and [connector.md](connector.md#to-be-tried).

### The owner's try with two real computers

On 2026-12-26 the owner tried messages between a Mac and a laptop with Windows 11, both in his home and on one network. Both ran main
at `2976367`, built on each computer. This is written from what he reported while he did it. No log and no picture of a screen was kept, and nobody else watched.

Before the checks, as he reported it: both services were started for the local network, each dashboard showed the other computer
without an address being typed, he compared the fingerprints and trusted each, and he marked each as his own computer.

| Check | What he reported |
| --- | --- |
| One chat joined on each computer, with a working session | Each dashboard listed the chat of the other computer |
| A message from the chat on the Mac to the idle chat on the laptop, and one back | Both arrived. The chat on the laptop answered without a word from him |
| The laptop asleep for a short time, then a message to its chat | The Mac showed the laptop as disconnected, and as connected again after it woke. The message arrived |
| A restart of each service | Both computers were connected again, and messages went both ways |
| "Freeze all" on the laptop | A message from the chat on the Mac was held, and the Mac said that the other computer is frozen. The chat on the laptop was refused when it tried to write. After "Resume" the held message arrived, and new messages worked |

The list he worked from said that a message from either chat is refused during a freeze. That was wrong for a message into the frozen
computer, which waits, as [the guide](guide.md#chats-on-two-computers) says.

**Not written down:** which client and which version each chat ran in and how it was signed in, the names of the roles and the tiers, how long the laptop
slept, and the time each step took.

**Not tried there:** tasks between the two computers, removing trust, a change of a computer's key, Antigravity,
two networks, and anything on Linux.

## The way back

Tried by hand, again after #64 was merged, with a store in a temporary directory, simulated clients, this branch and
the version before AR12, `a45a322`. There is no test for it, because the suite does not
hold an older build.

| | Nobody revoked | Role communication limits removed, agents revoked, frozen |
| --- | --- | --- |
| The older version opens the store | yes | yes, still frozen |
| The kept key of a chat | **accepted, with its working session, role and tier** | refused |
| Tools of a connector that still runs | answer `no_chats` | the same |
| Messages that waited | still shown as waiting, and cannot be delivered | not tried apart |
| This branch opens the store again | yes, with everything | yes |

The store then had 16 tables that the older version does not know. At `b6ea4c4` there are 25, and with [two computers of one operator](frames.md#two-computers-of-one-operator) 31, counted in the code. The
try was not repeated with them. What a reviewer tried since: a build of `fd3d9b4`, from before role prompts, opens a
workspace with edited ones, and a build of `6188d4d` opens one with waiting confirmed messages. The [guide](guide.md#what-stays-in-the-store) says what each does. A store with chats of a paired
machine, and a machine that stays on the new version beside one that went back, were not tried.

So the [guide](guide.md#back-to-the-version-before-ar12) begins with revoking.

## Gaps

**Never tried with a real client:**

- Antigravity with the built parts in the VS Code panel, and for Claude Code and Codex there anything beyond
  [the owner's first try](#the-owners-first-try-in-the-vs-code-panel) and the [gate run](../BUILD-LOG.md#2026-12-25--ar12-accepted-for-macos),
- what came after `6188d4d`: the total of wake-ups and the looks at a limit, the longer waiting time, the hours without the operator, a confirmed secret, and
  a Codex program that the service found by itself,
- of the role prompts, the sentences of #95, a reviewer that names the limit unasked, a promoted orchestrator that directs work, and
  the page's own form by clicks,
- a join with a name, and so the Keychain or Windows data protection,
- a second chat with the same name, and the same agent after quit and resume,
- quit and resume in Claude Code after `/clear`. The key belongs to the conversation that the connector started with, and
  the resumed one has another id. So it should be a new agent, also with a name. That is concluded from the code
  and the first record,
- an Antigravity chat whose working session ran out and was extended. Its listening has ended by then, and the chat must be
  asked to listen again. That follows from the code,
- the install for one user, the task tools and `report_usage`,
- the limits of chains and "Let them go on", and the hourly wake limit,
- a window reload and a resume, and the question before `inbox` when it is not allowed,
- an outage of the service longer than about a minute,
- a message exactly between two calls of `listen` in Claude Code, and a message during a long turn there,
- a connector process that hangs,
- anything between two machines.

**Seen only before the fixes**, for Claude Code with a patched plugin: `/clear` in Claude Code and
Antigravity, waking off and on, messages between Antigravity and another chat, a pause in Claude Code, and a lowered limit for tool
calls. The simulated tests cover them with the code of now.

**Platforms:** only macOS on one Mac. Windows and Linux were not run. On Windows the private
channel, the data protection, `--codex` with the `.exe` and the end of its child process
are open. The rehearsal and the other tests that start the stand-in for Codex skip
themselves there, because it is a script. Linux has no supported credential store, so no key is kept there.

**A second computer: used once, by hand.** Messages between two machines were tested with two services on one Mac
over loopback, with simulated chats. The owner's [try on 2026-12-26](#the-owners-try-with-two-real-computers) had a real network in one home, a laptop that slept for a short time,
a Mac with Windows, and the page with a real chat of another computer. Not tried: clocks that differ, an older AgentRelay on the other side, a real crash or
power loss, a network that drops messages, two networks, and tasks between two computers of one operator.

**Versions:** only those above. Codex was an alpha. The plugin uses `$.prompt.submit` and
`$.mcp`, and the wake-up uses `codex queue`. An update of a client can change them.

**Time:** the longest idle time before a wake-up was almost four hours in the panel, with the test
kit, and about twelve minutes with the built wake-up. Hours with the built wake-up, a night and a sleeping computer were not tried. A message fails after two
hours unless the operator sets more, 48 at most. At the start value one that is written in the evening is gone in the morning.

**Length of use:** no store was used for days. `dash_wakes` is never shortened.

## What only the owner can check

1. A Claude Code chat and a Codex chat in the VS Code panel join, and each is woken by a
   message of the other while idle. Both messages are seen in the dashboard, and "Freeze all" stops a new one.
   This spends turns of both subscriptions. In terminal sessions all of
   that worked with the built parts. In the panel he saw one wake-up in each direction in his first try, with an earlier state. Nothing is recorded there about the freeze.
   The owner ran the gate on 2026-12-25, and the [build log](../BUILD-LOG.md) has that run.
2. In the panel: a window reload, Stop and then a message, and `/clear`.
3. A join with a name, and whether the Keychain asks a question.
4. The wake-up after hours of idle time, with the built parts. Only the test kit was tried for that long.
5. Messages between two real computers, with a person at each of them. The owner [tried this](#the-owners-try-with-two-real-computers) on 2026-12-26.
6. AR12 on Windows. That follows after the gate and does not hold AR12 back. What Linux needs is open.
7. Whether one closed agent goes on holding back all Codex wake-ups for ten minutes after a restart.

On 24 December 2026 he decided three points that stood here. Claude Code after `/clear` stays the same agent. The workspace has a
total of wake-ups, 100 an hour at the start. How long a message waits is a setting of his, from 1 to 48 hours.

## The gate

From the [brief](../milestones/AR12.md#proposed-checklist). The owner set it for macOS, in the VS Code panel. Windows is a quick
follow-up that does not gate AR12. The gate is for the finished state, and his [first try](#the-owners-first-try-in-the-vs-code-panel)
was with an earlier one. So no line was met when this table was written.
He passed the gate later, on 2026-12-25. The [build log](../BUILD-LOG.md) has that run.

| Line | State |
| --- | --- |
| A Claude Code chat and a Codex chat in VS Code join | **Not met.** Worked in his first try, and in terminal sessions with real clients |
| The owner gives each a working session | **Not met.** The same |
| He sends from one to the other while both are idle | **Not met.** Worked in his first try. In terminal sessions it was shown [in both directions](#claude-code-and-codex-each-woken-by-the-other), with times |
| He sees both messages in the dashboard | **Not met.** He saw the question there in his first try. In the terminal run the page showed both messages as delivered, in a headless browser of the tester |
| He stops it with freeze | **Not met.** Shown with simulated clients, and in terminal sessions with real ones. There a freeze held messages and wake-ups of this pair, and each chat was woken once after the resume |
| He records acceptance | Only the owner |
