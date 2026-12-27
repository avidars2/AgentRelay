# AR12 · Frames between a connector and the dashboard service

The contract for issues
[#60](https://github.com/avidars2/AgentRelay/issues/60) (the service),
[#61](https://github.com/avidars2/AgentRelay/issues/61) (the connector) and
[#64](https://github.com/avidars2/AgentRelay/issues/64) (two machines).
Part 1 describes what exists since AR3 and AR4. Part 2 is new. Part 3 is
between two services and needs nothing new from a connector.
Follow the [AR12 brief](../milestones/AR12.md).

A client that speaks these frames is called a connector here. One connection
is one connector, one key and one chat.

## Rules for every frame

- One JSON object on one line, UTF-8, ended by `\n`. No line is longer than
  the limit below. A line that is too long, is not UTF-8 or is not JSON ends
  the connection without an answer.
- The service checks objects strictly. An unknown field is an error, not
  ignored. A connector should ignore unknown fields in answers, so that the
  service can add some.
- Lengths of text count UTF-16 code units, as `string.length` in JavaScript.
- Times are milliseconds since 1970 by the clock of the service.

| Limit | Value |
| --- | --- |
| Connector to service, before the key is proven | 8,192 bytes in total |
| Connector to service, one frame after that | 24,576 bytes |
| Service to connector, one frame | 32,768 bytes. Read with this limit. The service sends no longer answer to a text call. One that would be longer is replaced by the refusal `failed` |
| Answers that a connector has not read | 1,048,576 bytes, then the connection ends |
| Time to prove the key | 5 seconds, then the connection ends |
| Connections at the same time, all clients together | 16. The next one is closed at once |
| New frames (part 2) in one minute and key | 120, then the refusal `rate`. A new connection does not start a new minute, and no 60 seconds hold more, wherever they start. A refused frame does not count |

# Part 1 · What exists today

## Where the service listens

`src/dashboard/sessions/ipc.ts` gives the address with `taskEndpoint(taskDirectory)`.
On macOS and Linux it is the Unix socket `tasks.sock` in the private state
directory. On Windows it is a named pipe. Before connecting, call
`endpoint.directory(false)` and `endpoint.channel("client")`. Both throw when
the place is not private to this user, and then nothing may be sent.
On Windows both also throw when nothing is there. The error then has the code `ENOENT`, which means that the service is not running. For the
pipe that comes from a list of all pipes, read after the check has failed. That Windows gives such a list is known by reading.
A try on Windows did not settle it, because a missing folder gives the same answer. Without the list the error has no code, as before.

When nobody listens, the connection is refused or the file does not exist.
That means that the service is not running.

## Join: the key is proven

1. The service sends a JSON string, not an object: the challenge, 64
   lowercase hexadecimal characters.
2. The connector answers with exactly two fields:

   | Field | Type |
   | --- | --- |
   | `key` | The Ed25519 public key, SPKI in DER, base64, 60 characters |
   | `signature` | Base64, 88 characters. Signs the bytes of `AgentRelay/AR3/` followed by the challenge |

   `Identity.prove(challenge, "AR3")` in `src/wire.ts` makes this object.
3. The service answers with

   ```json
   {"workspace":"ar3","fingerprint":"0f3c…"}
   ```

   `fingerprint` is the first 32 hexadecimal characters of the SHA-256 of the
   DER key. The dashboard shows the same one.

A proof that is wrong ends the connection without an answer. So does a key
that is connected already. The connector cannot tell the two apart from a
full service, so its message should name all three causes.

A proven key has no authority. The operator sees it as "Connected without a
working session" and may start a working session for it. When the operator revokes
the working session, the service closes the connection. The same key may connect
again and is then without a working session.

## Task commands

An object without `"op":"text"` is a task command. The commands are in
`src/task-protocol.ts` (`taskCommand`: `status`, `list`, `read`, `create`,
`deliver`, `accept`, `start`, `acknowledge`, `cancel`, `interrupt`, `correct`,
`report`, `verify`, `conflict`, `block`), and `usage`:

```json
{"op":"usage","used":12,"limit":100,"unit":"%","resetsAt":null}
```

Every command gets exactly one answer, in the order of the commands. An answer
has no identity and never holds an `op`. The service sends nothing that was not asked for. A connector ignores a frame with an `op` that it does not know, so that a
later service can add some. A refusal is
`{"error":"<code>"}`, for example `unpaired` when the key has no running
working session. The task command `acknowledge` is about a task. The call
`acknowledge` below is about a message. They have nothing to do with each other.

## The managed guest

A guest of AR4 uses the same socket with frames
`{"op":"text","packet":…}`. They are in `src/dashboard/text/frames.ts`. A
connector never sends a frame with `packet`. A key that joined as a guest
cannot use part 2, and a key that used part 2 cannot become a guest while its
working session exists.

# Part 2 · Messages for chats

## Shape

A call of the connector:

```json
{"op":"text","call":"inbox","id":7}
```

| Field | Type |
| --- | --- |
| `op` | Always `"text"` |
| `call` | `hello`, `agents`, `role`, `send`, `inbox`, `wait`, `stop`, `reply`, `acknowledge`, `computers`, `task`, `transfer` or `transfers` |
| `id` | Whole number from 1 to 2,147,483,647, chosen by the connector. The answer repeats it. Use a new one for each call of a connection |

Every call gets exactly one answer, unless the connection ends first. Answers
to `wait`, `task` and `transfer` can come later than answers to calls that follow it. So match answers by
`id`. The service sends nothing on its own: no frame of part 2 arrives that is
not an answer.

A success has `"op":"text"`, the `id` and the fields listed with each call.
A refusal is

```json
{"op":"text","id":7,"error":"paused","reason":"This agent is paused."}
```

`error` is a code from the [list of refusals](#refusals). `reason` is one or
two sentences for people, at most 300 characters. Show it, but decide by the
code. A refused call stored no message and handed nothing over. The service only
notes for the operator that a [limit](#chains) stopped an agent.

A call that is no valid frame but has a valid `id` gets the refusal
`invalid`. One without a valid `id` ends the connection.

## Who is speaking

The sender of a message is always the agent whose key was proven on this
connection. No call has a field for a sender. A frame that carries one is
refused as `invalid`.

## `hello`: what a connector says about itself

The first call of part 2 on every connection, also before there is a working session.
Every other call before it is refused with `hello_first`. From this call on
the service treats the agent as a client that takes messages. Messages for it wait in
the store, also while it is away.

| Field | Type |
| --- | --- |
| `client` | `"claude-code"`, `"codex"`, `"antigravity"` or `"other"` |
| `version` | Optional. 1 to 64 printable ASCII characters. The client's version |
| `folder` | Optional. 1 to 1,024 characters without control characters and lone surrogates. The folder that the chat works in |
| `name` | Optional. The name that the chat joined with: 1 to 40 characters of `a-z 0-9 .`, not beginning with a `.` |
| `wake` | Optional. What is needed to wake this chat. See below |

`wake` is one of

| Value | Meaning |
| --- | --- |
| `{"route":"none"}` | Nothing can wake it. The same as leaving `wake` out |
| `{"route":"listen"}` | It is reached only while it holds a `wait` open (Antigravity) |
| `{"route":"claude-code","session":"…"}` | The session id of a Claude Code chat. It is never used to wake: that goes over the connection of the agent |
| `{"route":"codex","thread":"…"}` | The thread id of a Codex chat |

`thread` is five groups of 8, 4, 4, 4 and 12 hex digits with a `-` between them. A name of a
thread is refused as `invalid`. `session` is 1 to 128 characters of `A-Z a-z 0-9 . _ : -` and
begin with a letter or a digit, so that none can be read as an option of a
command.

**All five are claims by that agent.** The service has not checked them. It
uses them only for that agent. The dashboard shows `client`, `version`, `folder`,
`name` and the route of `wake` as what the agent said, also before it has a working session.
It does not show the id of the chat. They give no authority and identify nobody.
The service keeps them in memory while the connection lasts, and never writes
them to its store. A connector sends no other part of its environment.

With `name` the page can see that a new chat says the name of an agent whose chat has
not been connected for six minutes. The chat stays a stranger without a working session. The
page only offers to start a new one for it, which the operator confirms after a look at
the fingerprint. The name does not go to a paired machine. A service from before this field refuses a `hello` that has
it as `invalid`, so restart the dashboard after an update.

When two connected agents with running working sessions name the same `thread`, the
service wakes neither of them, because nobody knows whose chat it
is. This is only so for Codex. A chat with another route is woken over its own connection,
so what it names cannot move a wake-up. Upper and lower case count as the same. Both calls succeed, and the dashboard
marks both agents. An agent whose connection ended still counts with what it
named last, until its working session ends or it says something else. A restart of the
service forgets that, so after a start it wakes no Codex chat before every agent
with a running working session has said `hello` again or its working session has ended, and holds back
for ten minutes at most. A Codex
chat that two keys with a working session have named first since the start is not woken while
both keys have access. Revoking one key settles it. A later chat of one key is not
woken for that key, and this holds back nobody else. See [wake.md](wake.md).

`hello` may be sent again on the same connection, for example when the thread
id becomes known with the first tool call. The new one replaces the earlier
one as a whole. Once a `session` or `thread` was named, another one, or none,
is refused with `claim_fixed`: one connection is one chat.

Answer:

| Field | Type |
| --- | --- |
| `fingerprint` | As in the join |
| `agent` | `null` while the key has no running working session. Otherwise `{"id","name","role","tier","expires"}`. `name` may be `null`. `role` is `orchestrator`, `builder` or `reviewer`. `tier` is `A`, `B` or `C`. `expires` is a time in milliseconds, or `null` for a working session without an end |
| `held` | `"frozen"` while everything is frozen, `"held"` while the agent is paused, has used up its usage or is on a machine without trust, otherwise `null` |
| `waiting` | How many messages the agent could get now, with the [loud news](#news-of-transfers-in-the-answer) of its transfers. 0 while `held` says something, and without a running working session |
| `limits` | `{"text":1600,"waitMs":45000,"texts":10}`: characters of one message, longest `wait`, most messages in one answer |

The service does not tell a connector when the operator starts its working session.
Send `hello` again to look, when the chat asks. The connector also sends it before it
passes on a notice late, because `held` and `waiting` say whether a wake-up is still allowed and of any use.

## `agents`: whom this agent may write to

No other fields. Answer: `agents`, a list of at most 50 other agents with a
running working session:

| Field | Type |
| --- | --- |
| `id` | What `send` takes as `to.agent` |
| `name` | String or `null`. A label for people. It identifies nobody |
| `role` | As above |
| `primary` | Whether it holds that role now |
| `mayWrite` | Whether a role communication limit allows a message from this agent to it now, and it takes messages from agents. `false` for a chat of another computer when the operator keeps this agent on its own |

## `role`: the role prompt of this agent

No other fields. Answer: `role`, with

| Field | Type |
| --- | --- |
| `name` | The role of this agent: `"orchestrator"`, `"builder"` or `"reviewer"` |
| `tier` | Its permission tier |
| `tierMeans` | What the tier asks of it, in fixed words |
| `standing` | Whether it is the primary one of its role or a supporting one, in fixed words. For a supporting orchestrator also that a request of it counts at most up to the limit that the service names, whatever its role prompt says, and that it may direct work within what the operator and the primary orchestrator have set, unless its role prompt says otherwise. When this connection was told another place before, also that the place has changed since it connected and that this replaces the earlier words |
| `workingSession` | That this agent has a working session now, started by the operator, and that an earlier answer which said that it has none is out of date, in fixed words |
| `prompt` | The [role prompt](guide.md#role-prompts) in full, up to 10,000 characters |
| `replaces` | Only after this connection was told another prompt before. Fixed words which say that this prompt replaces every earlier one, and that what only an earlier one asked for no longer holds |

The operator sets one role prompt for each role on the signed-in page. The call has no field for a
role, so an agent gets its own and cannot ask for another. No call changes one. The call also works
while everything is frozen. A service from before issue
[#81](https://github.com/avidars2/AgentRelay/issues/81) refuses it as `invalid`.

**A long prompt can cost one more call.** The prompt and the messages share one frame. A prompt of 10,000 characters
that take three bytes each fills nearly all of it. When the prompt is due, `inbox` and `wait` hand over only the
messages that fit beside it, oldest first, and that can be none. The others go on waiting and do not count as handed over.
`waiting` counts them, and `reason` says that the prompt left no room and that the chat should call `inbox` now. The next
answer brings no prompt, so the messages have their usual room.

**The answers to `send`, `reply`, `agents`, `acknowledge`, `transfer` and `transfers` bring the same field when `prompt` is due,** also when they are a
refusal, because such a call can be the first one of a chat. They bring no reminder and count nothing. When the prompt does not
fit beside the rest, for example beside a long list of `agents`, the answer goes without it and the prompt stays due.

The prompt counts as told only when the answer that carries it was sent whole. The refusal `failed` in place of an answer that was
too long does not count. The answers to `computers` and `task` never bring the prompt.

**The answers to `inbox` and `wait` bring it when `prompt` or a reminder is due.** It then holds either `prompt` in full or
`reminder`, a text of at most 300 characters, in place of `prompt` and `workingSession`. With a reminder `standing` does not say that the place has changed:

| What is due | When |
| --- | --- |
| `prompt` | The first answer on a connection. The first one after the operator changed the prompt, or the role, tier, working session or primary place of the agent changed. The first one after the operator extended a working session that had ended. Every `inbox` with `"repeat":true` and without `after`, because that chat has lost an answer. One that comes right after an answer with the prompt and no room for a message brings the messages without it. Any other call of the chat in between ends that, but not `hello`, `stop` or a `wait` with `"handover":false` |
| `reminder` | The answer with which N messages were handed over since the prompt or the last reminder. The operator sets N for each role: 25 at first, 1 to 1,000, or off |
| Nothing | Otherwise |

Messages that come together with the full prompt do not count, and neither do those of a `repeat`. An
empty `inbox` and a `wait` that ends with `"time"` can bring the prompt as well. A refusal of these two and a `wait` that was
stopped never do.

The service counts in memory for each connection. After a restart of the service or of the connector
the connection is new, so the prompt comes in full and the count starts at 0. It then has no `replaces` and does not say that the place has changed, also when the operator changed the
prompt or the place shortly before the restart and the chat had not heard of it.

`role` is a field of the answer beside `texts`. Nothing inside a message can become one.

## `send`: write to a role or to an agent

| Field | Type |
| --- | --- |
| `opId` | 1 to 64 characters of `A-Z a-z 0-9 . _ : -`. Names this one message. A repeat of the same call uses the same one |
| `to` | `{"agent":"<agent id>"}` or `{"role":"orchestrator"}` (or `builder`, `reviewer`) |
| `text` | 1 to 1,600 characters, not only white space. Kept as it is. A lone surrogate is refused as `invalid` |
| `task` | Optional. The key of a task that this agent may read |
| `ack` | Optional, default `false`. Asks the reader to acknowledge |

The operator cannot be addressed with `send`. Use `reply` to answer a message of
the operator. There are no groups.

A message to a role goes to its primary chat. While nobody holds the role, the
message waits for the next one.

Whether a message is allowed is decided in this order:

1. The sender has a running working session, nothing is frozen, and it is not paused.
2. **Role communication limit.** The operator has set one from the sender's
   role to the recipient's role. Without one no agent writes to another.
3. **Tier.** The lower of the sender's tier and the tier of that limit is `B`
   or `C`. With `A` everything needs an approval, and there is none for a message.
4. **Chain.** The message is not beyond the limit of a [chain](#chains), and the
   sender has not written too many messages since the operator last took part.
5. **Places.** The reader has a [place](#places) for it, and the orchestrator
   has one for its copy.

The primary orchestrator gets a copy of every message between agents, unless it
is the sender or a recipient. No role communication limit is needed for the copy. When there is no
place for the copy, the message itself is refused. A working session that takes no messages yet
gets no copy, and `deliveries` says so.

The tier of the recipient does not matter. The check for passwords and tokens
finds known shapes only. A line break inside, another case or a plain
`password: …` can get past it, so a chat must not count on it.

Answer:

| Field | Type |
| --- | --- |
| `message` | The id of the message, `m-` and a number |
| `repeat` | `true` when this `opId` was recorded before. Then nothing new was written |
| `deliveries` | One entry for each recipient and for the copy: `{"agent","state","reason"}` |

While nobody holds the role, `agent` is `next primary reviewer`, with the role
that was named. `state` is one of the [states](#states). A `send` that is recorded is no proof
that anybody read it.

## `inbox`: what waits now

| Field | Type |
| --- | --- |
| `repeat` | Optional, default `false` |
| `after` | Optional. The id of a message. Only with `"repeat":true` |

Without `repeat` the answer hands over messages that wait, oldest first. Each is
then delivered and is not handed over again by itself.

With `"repeat":true` the answer holds only messages that were handed over before
and not acknowledged, oldest first, each marked `"repeat":true`. New ones are
not in it. This is the only way to get a message twice. Use it when a chat lost
an answer, for example after a reload.

An answer has at most ten messages. To go on, repeat with `after` set to the
`message` of the last one, until `texts` is empty. The answer then holds only
later messages. `after` may be any id, also one of a message that is acknowledged by
now.

A message in the state `unknown` was perhaps never seen. So the rules of now decide
about it as for one that waits: role communication limit, tier and role, and whether its sender is
paused or revoked. When they forbid it, it is left out. `unacknowledged` still
counts it.

Answer:

| Field | Type |
| --- | --- |
| `texts` | 0 to 10 [messages](#a-message). Fewer when their JSON would pass 25,000 bytes, or the room that is left [beside a long role prompt](#role-the-role-prompt-of-this-agent) |
| `role` | Only when it is [due](#role-the-role-prompt-of-this-agent): the role prompt or the reminder |
| `waiting` | How many more messages wait for this agent, with loud news of transfers |
| `transfers` | Only when there is [news of transfers](#news-of-transfers-in-the-answer) |
| `unacknowledged` | How many messages were handed over and not acknowledged, with those of this answer. Absent when a `repeat` brings the role prompt and had no room for a message |
| `reason` | A sentence for the chat. When a limit on wake-ups held messages back: the time of day at which a look gets them. When the role prompt left no room for them, or for the news when no message waits: that it should call `inbox` now. The sentence speaks of messages in both cases. After a `repeat` it says that these messages were handed over before, and to call `inbox` with `repeat` again, with the same `after` |

**A wake-up that ended an open `listen` or left a notice pays for the first `inbox` after it that hands messages over. A `wait` pays for none. Another `inbox` that hands over a message which no wake-up was asked for
counts like a wake-up,** once for each call. When a limit is reached, messages for such a call are handed over only once in a while, ten minutes at first, see [wake.md](wake.md#a-look-at-the-inbox). Messages that the chat was
woken for, all that waits at the first call after a wake-up, and all that waits together with a message of the operator, are handed over at any time. With `"repeat":true` nothing
is counted or held back. `reason` names no number and does not say which limit it is. A chat that is held back should not
call again before that time.

### News of transfers in the answer

An `inbox` without `repeat` also hands over what the chat has not heard of its own [transfers](../ar7/transfer.md#news-for-the-chats). This is no message: it has no id,
cannot be answered or acknowledged, does not count among the ten or among the messages that may wait, and no orchestrator gets a copy.

| Field in `transfers` | Meaning |
| --- | --- |
| `lines` | 0 to 10 lines, oldest first, as far as there is room beside the messages and the role prompt |
| `left` | How many more lines wait, also those that a limit on wake-ups holds back |
| `missing` | How many lines gave way because more than 50 waited. Told once |

| Field in a line | Meaning |
| --- | --- |
| `transfer`, `direction` | The number of the transfer, as in `transfers`, and `out` or `in` |
| `state`, `at` | `arrived`, `refused`, `cancelled`, `failed`, `outcome_unknown`, `asked` or `allowed`, and when |
| `words` | A fixed sentence of the service. Never a word of the other computer |
| `files`, `bytes` | Only when the files arrived |
| `path` | Only for the chat that got the files: where they are on this computer. The name of the folder can come from the other computer. In its place `"pathTooLong":true` when it has more than 6,000 bytes in JSON |
| `holds` | Only for that chat, when AGENTS.md, CLAUDE.md, GEMINI.md or a name that begins with a dot came along. `words` is fixed. `data` has up to ten of the names with a dot, which the other computer chose, and `more` says how many are left out |

A line counts as told when the same connection sends its next call, of any kind. A command for tasks is no such call. When the connection ends before that, the line comes again with the next `inbox`, so a chat can hear it twice. Then it
counts as waiting in the answers to `hello` and `inbox`, but it ends no `wait`, and no wake-up is counted for it. `repeat` brings none: what became of a transfer is
in `transfers`. News that cannot be read now keeps no message back.

## `wait`: hold the call open until a message arrives

| Field | Type |
| --- | --- |
| `ms` | Optional, 1 to 45,000, default 45,000 |
| `handover` | Optional, default `true`. With `false` the wait only says that a message waits. See [below](#a-wait-that-hands-nothing-over) |
| `again` | Optional, default `false`. Only with `"handover":false` |

If a message waits already, the answer comes at once, unless a limit on wake-ups is reached. Otherwise the service holds
the call and spends nothing until it ends. It ends exactly once:

| `end` | When |
| --- | --- |
| `"texts"` | A message arrived. `texts` holds at least one |
| `"time"` | `ms` have passed |
| `"frozen"` | The operator froze everything, or the machine of this agent |
| `"held"` | The agent was paused, its usage is used up or its machine lost its trust |
| `"expired"` | The working session ended |
| `"stopped"` | The connector sent `stop` |
| `"waiting"` | A message waits and was not handed over. With `"handover":false`, or because the role prompt left no room for it. Or only news of a transfer waits, which `inbox` alone hands over |

Every end but `"texts"` has an empty `texts`. The answer also has `waiting`,
`unacknowledged` and at times `role`, as for `inbox`. While something stops the agent, such as a freeze or a pause, `waiting` is 0 in
the answer of every `wait`: `inbox` is refused then, and `wait` does not say more.

**A `wait` that hands messages over counts like a wake-up** in the wake limit of the agent and in the total of the
workspace, once for each call, see [wake.md](wake.md#a-message-for-a-chat-that-waits). When one of them is reached and
the operator wrote none of the messages that wait, the call stays open. It hands them over as soon as there is room.
Otherwise it ends with `"time"` after its `ms`, and the answer has `reason` too, a sentence for the
chat. It names no number and does not say which limit it is. The messages go on waiting.

When the connection closes, the wait is over and nothing is handed over for
it. A revoked working session closes the connection. While something already stops the
agent, `wait` is refused at once with that code. A wait
[that hands nothing over](#a-wait-that-hands-nothing-over) goes on instead.

One connection has at most one open `wait` that hands messages over, and one that
does not. Another one of the same kind is refused with `busy`. Other calls work
meanwhile. An `inbox` during a wait does not end it.

After a refusal, or an end that is not `"texts"`, `"waiting"` or `"time"`, a
program that renews its wait by itself pauses for 5 seconds first. Otherwise it
would ask without a break while everything is frozen.

### A wait that hands nothing over

For a program that watches for the chat and then wakes it: the listen tool for
Antigravity, or the watcher of the Claude Code plugin. No model reads its
answer, so nothing may count as delivered.

`"handover":false` changes no message and no state. It ends like any wait, but
with `"waiting"` where the other would end with `"texts"`. The answer has `end`
and `waiting`, the number of messages that wait, and nothing else: no message, no
sender, no id of a message. The chat then reads with `inbox`. Only messages for the
agent of this connection count.

It also stays open where the other ends with `"frozen"` or `"held"`, and can begin
meanwhile. It is told of nothing then. When a message waits after the freeze or the pause, it ends
with `"waiting"`. The end of the working session ends it with `"expired"`. The end of a tool call can start
a model turn, so a program should not end its call for something that passes.

Each such answer counts as a wake-up. While the operator has turned waking off, or
the agent has reached its wake limit for the hour, a message does not end the wait. It
ends when a wake-up is allowed again. See [wake.md](wake.md).

It tells about each waiting message once, also over a new connection and a restart of
the service, so a watcher can renew it at once without being told of the same unread
message over and over. The next answer with `"waiting"` means that another message
came. With `"again":true` it also ends at once for messages that it told about
before, but no message is told of more than twice. The connector sends it with every wait of a `listen`
until it has told the chat of a message, also when it only renews the wait. It has to: when a freeze, a pause or a limit held back a
message that was told of before, only a wait with `again` tells of it afterwards. While the connector holds back a
late notice it sends `"again":false`, because that wake-up was counted already. For a chat with the route `claude-code`, whose plugin starts by
itself, `again` counts only for messages that waited when the chat last called
`inbox`.

For a chat with the route `codex` this wait never ends with `"waiting"`, because
the end of a tool call starts no turn there. The service wakes it through Codex.

If a wait that hands over is open too, a new message goes to that one, and this one
stays open.

## `stop`: the caller of a wait has gone

| Field | Type |
| --- | --- |
| `wait` | Optional. The `id` of the `wait` to end. Without it every open wait of this connection ends |

Send it when the chat cancels the tool call that holds the wait. The open
`wait` gets its answer with `"end":"stopped"` first, then this call gets
`"stopped":true`, or `false` when none was open. Without it a message
could be handed to a call that nobody reads any more.

## `reply`: answer a message

| Field | Type |
| --- | --- |
| `opId` | As for `send`. `send` and `reply` share the names |
| `message` | The id of a message that was handed over to this agent |
| `text` | As for `send` |
| `ack` | As for `send` |

The recipient is the sender of that message, never a field of the call. The task
of that message goes with the answer. A reply to the operator needs no role communication
limit and does not count in a chain. A reply to an agent is a message between agents, and
all rules of `send` apply, also the role communication limit in this direction.

A reply also acknowledges the message that it answers. It does not acknowledge,
accept or finish a task. The answer is the same as for `send`.

## `acknowledge`: say that a message was read

| Field | Type |
| --- | --- |
| `message` | The id of a message that was handed over to this agent |

Answer: `message` and `state`, which is `"acknowledged"`, or `"accepted"` when
it was already further. Repeating it changes nothing. It works while frozen or
paused, because it only reports what has happened.

## `computers` and `task`: tasks of an own computer

Only for [two computers of one operator](#tasks-between-them). For the tasks of this
computer a chat uses the [task commands](#task-commands).

`computers` has no other fields. The answer has `computers`, one entry for each other
computer where both marks hold: `id`, `name`, `ready`, and `why` when it is not ready.
`tasks`, `running` and `primary` say what the chat has there, and are absent when it has
nothing or that is not known.

| Field of `task` | Type |
| --- | --- |
| `computer` | The `id` of one of these computers |
| `command` | A task command: `status`, `list`, `read`, `accept`, `start`, `acknowledge`, `report`, `block`, `conflict` or `interrupt`. Any other is `invalid` |

The answer has `task`, or `error` and `reason`. `no_answer` means that nobody knows whether
the command was recorded. The same command with the same `opId` tells it. A `start` that
comes back with `duplicate` never has `execute` true. `no_answer` also comes when the agent
or one of the two computers was stopped after the command had left. The `reason` says so, and
the chat does no work because of it.

A service from before these calls refuses them as `invalid`.

## `transfer` and `transfers`: files for another computer

Only for a chat on [another computer of the operator](#two-computers-of-one-operator) where both marks hold. In the answer to `agents` such a chat
has `"takesFiles":true` when a role communication limit leads to it, at any tier, and the operator does not keep the asking chat on this computer. It does not say whether that computer takes files now. What the operator is asked, and
what goes without a question, is in [approved folders](../ar7/approved-folders.md).

| Field of `transfer` | Type |
| --- | --- |
| `opId` | Required, as for `send`. The chat chooses it |
| `what` | `{"kind":"file","path":"…"}`, `{"kind":"files","paths":["…"]}` with 1 to 100 paths, or `{"kind":"folder","path":"…"}`. Full paths of this computer, at most 4,096 characters each |
| `to` | `{"agent":"…"}`. A role is not possible |
| `reason` | Optional, at most 240 characters. The operator reads it |
| `message` | Optional. The id of the message that the chat acts on |

The answer has `state` and `note`, fixed words about it, and `transfer`, the id:

| `state` | Meaning |
| --- | --- |
| `asked` | The operator is asked. Nothing is sent before he agrees |
| `started` | It runs |
| `waiting` | It may be sent, and waits for its turn or for the other computer |
| `over` | Only for a repeat: the transfer that this `opId` made has ended |
| `looking` | Nothing is decided after 20 seconds, so there is no `transfer`. The work goes on. The same call with the same `opId` joins it |

A refusal can have `at`, which of the paths it is about, counted from 0, when all of them are in approved folders. It never has a path or a name.
A question to the operator holds at most 50 files, so a longer list goes only from approved folders at tier B or C.

`transfers` has one optional field, `transfer`, an id. The answer has `transfers`, the chat's own ones with the newest first, and `leftOut`, how many of its last 50 had no
room in 25,000 bytes. With 50 of them there is also `older`, a sentence that there can be older ones. With an id it is that one alone. An id of another chat is refused like one that does not exist.

| Field of a transfer | Meaning |
| --- | --- |
| `transfer`, `direction`, `state`, `since`, `to` | Its id, `out` or `in`, its state, since when, and the agent that gets it |
| `from`, `kind`, `path`, `files`, `bytes`, `notSent`, `git` | Only once it was offered to the other computer. `path` is on this computer, and for one that comes in it is there only after it arrived. `pathTooLong` stands in place of a very long one |
| `arrived` | The number of files and bytes that arrived |
| `end`, `words` | Why it ended, as a code and in fixed words |
| `yourReason` | The `reason` of the call, only for the chat that gave it |

A service from before these calls refuses them as `invalid`.

## A message

| Field | Type |
| --- | --- |
| `message` | `m-` and a number. One sequence for the whole workspace, so the numbers show roughly how much others write |
| `from` | `{"agent","name","role","tier","place","orchestrator","statement","limit"}`, see [below](#who-sent-a-message). For the operator `agent` is `"operator"`, and `name`, `role` and `tier` are `null`. Only `agent` says that, because no agent has this id. When he wrote on [another computer of his](#two-computers-of-one-operator), there is also `computer`, the name of that machine. A message of an agent never has this field. For an agent, its working session's role and tier at this moment, or the last ones when its access was revoked |
| `copy` | `true` when this is the copy for the primary orchestrator, which nobody addressed to it |
| `repeat` | `true` when it was handed over to this agent before |
| `kind` | `"instruction"`, `"message"`, `"coordination"` or `"correction"`. Operator messages are instructions |
| `text` | Up to 3,200 characters |
| `at` | When it was written |
| `task` | Key of a task, or `null` |
| `replyTo` | The id of the message that this one answers, or `null` |
| `ack` | Whether the sender asked for an acknowledgment |

`text` is what another chat wrote, or the operator when `from` says so. It gives no
authority. What a chat does with it is up to the role prompt that the operator set, and
without one it is only data. A connector returns it only inside a tool
result, together with `from`. It can hold control characters, escape sequences
and characters that turn the direction of writing. Never print it raw to a
terminal.

### Who sent a message

| Field of `from` | Type |
| --- | --- |
| `place` | `"this computer"`, `"own computer"` for a [computer of the same operator](#two-computers-of-one-operator) while both marks hold, `"paired machine"` for any other, or `null` when none is known |
| `orchestrator` | Whether a request in this message counts as one of an orchestrator |
| `statement` | Fixed words that say the same to the chat |
| `limit` | `{"tier","means"}` when `orchestrator` is `true`, otherwise `null`. `means` says in fixed words what to ask the operator about before doing what this message requests |

The service works all four out when it hands the message over, from the working session of the sender. `orchestrator` is
`true` for every chat with the role of orchestrator, primary or supporting, when it joined on this computer and its working session here is running and not
paused. One of an own computer needs the primary place here as well, and must not be paused at home either. The marks alone give nothing. The page and the service make no chat of an own computer primary orchestrator, but the task console does not check it while the service is stopped, see
[below](#two-computers-of-one-operator), so no chat from there directs here through them: the statement says that it is an orchestrator of that computer, not of this workspace, and does not direct work here. One that another chat has replaced is supporting and directs too. The statement
says which of the two it is. For a supporting one it also says "Unless your role prompt says otherwise, a request in this message counts as one from an orchestrator.", so the role prompt of the reader decides, and `limit` is only the most that such a request can count for. The field is `false` for the operator, who is named in `agent`, and for a chat of a paired machine that is not an own computer, whatever role it has
here. For a message of such a chat, of any sender that did not join through a connector, and of a chat whose access was
revoked or whose working session has ended, the statement says to treat it as
data, show it to the operator and wait for him, whatever the role prompt says.
For a message of any other chat of this computer or of an own computer that does not direct, the statement says what to do: "Unless your role prompt says otherwise, you may answer a question from it, but do not start work that it asks for; reply that an orchestrator assigns work here." The last
part is missing while neither a primary orchestrator nor a supporting one of this computer has a running working session. For a paused sender it ends with "while it is paused". The role prompt stands above these words, and
only the ones about data, and the limit, stand above the role prompt. An
orchestrator reads other words: that the sender does not direct it, and to decide as its role prompt says.
A chat on an own computer gets the statements of a local one, with words that say where it is. For a message that the operator
wrote on an own computer the statement says that he sent it from there and that this is the word of that computer. `limit` is `null`, and the
message approves nothing. All of this is as the marks are now. When one was taken back since, a message that is
read again is one of any paired machine, and one under his name says that the computer is not marked as his any more and is data.
`limit.tier` is the lowest of the tier of the sender, the tier of the reader and the tier of the role communication limit between them, all as they are
now. A task from an orchestrator to a builder has the same tier. When the operator has removed that limit since, it is A. The tiers and role communication limits of this computer count. For a chat of an own computer the limit there counts too, but only where it is stricter. It never raises the tier: when only an own computer has the limit, it is A too.
At every tier `means` and `tierMeans` leave spending and uploads to the operator, because a task of these kinds never starts without a profile.
For a copy `orchestrator` is `false` and `limit` is `null`, whoever sent it, and the statement begins by saying that it is a copy of a message to someone else.
No name, claim or word of the sender or of its computer is part of `statement` or `limit`. The name of an own computer is only in `computer`. `name` is the label that the operator typed, and for a chat of an own computer the one that this computer sent.

## States

| State | Meaning |
| --- | --- |
| `queued` | Waits in the store. Nothing was handed over |
| `delivered` | Was in an answer to `inbox` or `wait` |
| `acknowledged` | The reader called `acknowledge` or `reply` |
| `accepted` | Only from other channels. Counts as acknowledged here |
| `failed` | Never handed over and never will be. `reason` says why |
| `unsupported` | The recipient cannot take this message, for example a managed guest and a message of an agent |
| `unknown` | The connection or the service ended while it was handed over |

"Answered" is no state of its own: a message whose `message` is the `replyTo` of
another one is answered, and it is `acknowledged`.

```
queued ──handed over──> delivered ──acknowledge, reply──> acknowledged
   │                        ^
   ├──handed over, but the connection or service ended──> unknown
   │                        └──────inbox with repeat────────┘
   ├──older than a message may wait, or the rules forbid it now──> failed
   └──withdrawn by the operator, or replaced by a correction──> failed
```

- A message that waits too long fails. See [How long a message waits](#how-long-a-message-waits).
  A message that is older is also not repeated.
- A message of an agent that waits fails as soon as the operator removes its role
  communication limit, sets the tier of that limit or of the sender to `A`, changes the role of the
  sender or of the reader so that no role communication limit allows it any more, or revokes the
  access of the sender. It does not come back when the limit is added again. The copy for
  the orchestrator stays.
- Messages for a working session that is over for good fail at once: its access was revoked,
  or its key got a new working session. A working session that has only expired can be extended,
  so its messages go on waiting. Messages for a role wait for its next primary.
- Frozen, or the reader is paused: messages go on waiting and are handed over after
  resume.
- **The sender is paused** after it wrote: the message and its copy wait until it is
  resumed. Meanwhile they do not count in `waiting`, end no `wait` and do not hold
  back messages of others. When the **working session of the sender has ended** after it
  wrote, the message is handed over as usual.
- `waiting` counts only messages that could be handed over now.
- To learn what became of a message, repeat the same `send` or `reply` with the
  same `opId`. The answer has `"repeat":true` and the states of now.

### Places

For one reader at most 50 messages of the operator, 50 messages of agents and, for
the orchestrator, 50 copies wait. Each kind has its own places, so agents can
never take a place of the operator. Of one sender at most 10 messages wait for one
reader, and at most 10 copies for the orchestrator. This number is stored. The operator's own places work as before: a message
too many is recorded as `failed`. For an agent nothing is stored:

- `reader_full`: the reader has no place for a message of this agent. Try again
  when it has read some.
- `copy_full`: the orchestrator has 10 unread copies of messages of this agent, or 50
  of all. This agent's messages to agents are refused until the orchestrator reads
  some, or until they are older than a message may wait. The dashboard shows it while
  it lasts.

### How long a message waits

A message that still waits this long after it was written fails: two hours at the
start, or what the operator sets on the page (the action `text_wait`), in whole
hours from 1 to 48. No call of a chat, of a connector or of a paired machine can
change it. It is stored, survives a restart and stands in the history.

- It holds for every message that waits on this machine, now and later, by the time
  since it was written: messages of the operator, of agents and copies, for chats and
  for guests. It has no part in failing at once when a role communication limit, a tier or a role changes.
- A longer time keeps messages that were about to fail. One that has failed stays
  failed.
- A shorter time fails older messages as soon as it is saved. The page says first how
  many. The action names that number, and is refused as `stale` when it would
  fail more by now. Each reader counts, and each copy. The count ends at 500: the page
  then says "500 or more", the action names 500, and more than 500 can fail.
- A message that was handed over does not wait. Only its repeat with
  `"repeat":true` follows the setting. A message under way to a guest keeps the time
  that it left with.
- The sender sees `failed` with the reason when it repeats its `send`. The reason
  names no hours, because the setting may have changed.

What a longer time costs: an unread message keeps its place. With 48 hours a chat that
does not read can block one sender after 10 messages for two days. An orchestrator
that does not read stops an agent from writing to other agents after 10 copies,
and all of them after 50. No message is lost by it: the sender is told at once, the
page names the full copies, and places come back when the reader looks. The places
of the operator are apart. A waiting message also counts for the depth of its
reader's chain as long as it waits. The numbers of places stay the same, so a
longer time cannot fill the store.

## Repeats

- `send` and `reply`: the same `opId` with the same content writes nothing.
  With other content it is refused with `op_conflict`. The names belong to
  the working session and stay used after a restart.
- `inbox` without `repeat`, and `wait`: they hand over the next messages. A
  connector that lost an answer uses `"repeat":true`.
- `transfer`: the same `opId` with the same fields makes no second transfer, for a day or more. With
  other fields it is refused with `op_conflict`.
- `acknowledge`, `stop`, `hello`, `agents`, `transfers`: safe to repeat.

After a lost connection a connector joins again, sends `hello` and then
repeats calls whose answer it did not get, with the same `opId`.

## Chains

Messages between agents have a depth. A message has one more than the deepest message
between agents that its sender was handed or that waits for its sender. So
nobody leaves a chain by not reading. The first one has depth 1. A message that
would pass the limit is refused with `chain_ended`. The start value is 50. The
operator can set 1 to 500 (the action `chain`). This limit holds only while agents
take turns. Agents that write several messages before they read stay at a low depth.
They are stopped only by the number for each agent, so two agents can exchange twice
that number: 400 messages at the start, 4,000 at the highest setting.

Besides, one agent may write 200 messages to agents, read or not, until the operator
takes part again. The next one is refused with `write_limit`. The operator can set 1
to 2,000 (the action `write_limit`).

High values are for work without the operator, for example over a night. Agents can
then write that many messages to each other without him, and each can cost a turn of a
client. Per hour only the limits on [wake-ups](wake.md) still cap that: those of each
agent and the total of the workspace. A `wait` that hands messages over counts like a wake-up
in both. So does an `inbox` that hands over a message which no wake-up was asked for, unless an
earlier wake-up pays for that look, see [wake.md](wake.md#a-look-at-the-inbox).

Replies to the operator have a count of their own: as many of one agent,
200 at the start, until the operator takes part again, then `write_limit`. They do
not use up the messages to agents, nor the other way round, and they have no depth.

Messages of the operator count in none of these. A copy counts
for the orchestrator like any message that it was handed, so a chain that ended can
stop the orchestrator too. It has no allowance past the limit.

All chains and counts of the workspace start again at 0 when the operator

- writes a message to an agent, or to a role that an agent holds,
- resumes the workspace or an agent,
- lets the agents go on (the action `chain_resume`), or
- lets them work without him for some hours, as below.

Nothing else in the dashboard starts them again. The dashboard shows which agent
was stopped, when, by which limit and whom it wanted to write to. Limits, depths
and counts are stored and survive a restart. A workspace that had the earlier start
values, 10 and 30, keeps them until the operator changes them.

### Work without the operator

The operator can let the agents work until a time that he picks, 1 to 24 whole hours
from now (the action `unattended`). Until then no chain is stopped for its depth.

- **What still holds:** the number of messages of each agent, the places for waiting
  messages, how long a message waits, role communication limits and tiers, pause, freeze, and all limits on wake-ups.
- **At its start** all chains and counts start again at 0, because the operator takes part.
  Choosing a new end does the same and counts from that moment, not on top of the rest.
- **It ends** at its time, when the operator ends it, or when he freezes the workspace. A
  resume does not bring it back. While the workspace is frozen it cannot start.
- **After its end** the limit of a chain holds again, and every chain counts from 0. With the
  depth of those hours all agents would stop at once. The number of messages of each agent is
  not set back, so the window gives nobody more of them.
- **24 hours at most:** a night, or a day at work. One that was forgotten ends within a day.
- It is stored with its end, survives a restart and stands in the history. When its time
  passes while the service is down, it is over at the start.
- The service's own clock never runs back. When the clock of the computer is set
  back, the window can last longer by the time in which the service did not read that clock,
  as a working session can. A clock set forward past the end closes the window as soon
  as the page shows it, an agent writes or the service starts. Setting the clock back after
  that does not open it again.
- Only the signed-in page can start, change or end it. No call of a chat or a guest and no
  frame of a paired machine can. The service announces it to nobody. Whoever the limit would
  have stopped can notice that it did not: a chat whose chain goes on, or a paired machine
  that sends a message with a depth above the limit. For how it works
  with another machine see [Limits](#limits-and-which-machine-counts).

## Refusals

| Code | Calls | Meaning |
| --- | --- | --- |
| `invalid` | all | Not a valid frame, or a value outside its limits |
| `hello_first` | all but `hello` | No `hello` on this connection yet |
| `guest` | all | This key belongs to a managed guest |
| `rate` | all | Too many frames in this minute |
| `failed` | all | The service met a problem. The outcome of a `send` or `reply` is not known. Repeat it with the same `opId` |
| `claim_fixed` | `hello` | This connection already named another chat |
| `no_session` | all but `hello`, `stop` | The operator has not started a working session for this key |
| `expired` | all but `hello`, `stop` | The working session has ended |
| `frozen` | `send`, `reply`, `inbox`, `wait`, `transfers` | Everything is frozen, or the machine of this agent |
| `paused` | same | This agent is paused |
| `usage` | same | This agent reported that its usage is used up |
| `untrusted` | same | The machine of this agent is not trusted |
| `busy` | `wait` | A wait of this kind is already open |
| `unknown_agent` | `send`, `reply` | No such agent in this workspace, or its access was revoked |
| `unknown_task` | `send` | No such task, or this agent may not read it, or the reader is on another machine |
| `unknown_message` | `reply`, `acknowledge` | No such message was handed over to this agent |
| `self` | `send`, `reply` | The recipient is the sender |
| `no_route` | `send`, `reply` | No role communication limit lets this role write to that role |
| `route_tier` | `send`, `reply` | The tier of the sender or of the role communication limit is `A` |
| `chain_ended` | `send`, `reply` | The chain has reached its limit. The operator has to [take part](#chains) |
| `write_limit` | `send`, `reply` | This agent has written too many messages to agents, or too many to the operator. The operator has to [take part](#chains) |
| `reader_full` | `send`, `reply` | Too many messages wait for the reader, of this agent or of all. Try later |
| `copy_full` | `send`, `reply` | The orchestrator has too many unread copies, of this agent's messages or of all. Try later |
| `credential` | `send`, `reply`, `transfer` | The message, or the `opId` of a transfer, looks like it holds a password or token |
| `op_conflict` | `send`, `reply`, `transfer` | This `opId` was used for another message or transfer |
| `unknown_transfer` | `transfers` | This chat has no such transfer |

`transfer` has codes of its own, with the words for the chat in `askRefusals` and `transferRefusals` in `dashboard/src/shared/transfer.ts`. For a freeze, a pause or
used up usage, here or for the reader, it is always `held`. When the other computer takes no files, for whatever reason, it is `unavailable`, except when its limit of transfers is reached.

`task` has codes of its own, most of them those of the task service. The full list with the words for the chat is `reasons` in
`src/dashboard/text/own-tasks.ts`.

A repeated `send` or `reply` that was recorded gets its record also while the
agent is frozen or paused, and also when the role communication limit is removed now.

## Example

`>` is from the connector, `<` from the service. The operator has set a role communication
limit from builder to reviewer with tier B. Sable is a builder, Iris a reviewer. Both have
been told their role prompts already.

Sable joins:

```
< "5d0c…64 characters"
> {"key":"MCowBQYDK2VwAyEA…","signature":"k2Jx…"}
< {"workspace":"ar3","fingerprint":"0f3c5a7e9b1d2f4a6c8e0b2d4f6a8c0e"}
> {"op":"text","call":"hello","id":1,"client":"codex","version":"0.180.0","folder":"/work/site","wake":{"route":"codex","thread":"01a2b3c4-d5e6-7890-abcd-ef0123456789"}}
< {"op":"text","id":1,"fingerprint":"0f3c5a7e9b1d2f4a6c8e0b2d4f6a8c0e","agent":null,"limits":{"text":1600,"waitMs":45000,"texts":10}}
```

The operator compares the fingerprint and starts a working session.

```
> {"op":"text","call":"send","id":2,"opId":"a1","to":{"role":"reviewer"},"text":"Please check the hall lights.","ack":true}
< {"op":"text","id":2,"message":"m-12","repeat":false,"deliveries":[{"agent":"5b1e…","state":"queued","reason":null}]}
```

Iris had a wait open, on her own connection:

```
> {"op":"text","call":"wait","id":4,"ms":45000}
< {"op":"text","id":4,"end":"texts","texts":[{"message":"m-12","from":{"agent":"9c2d…","name":"Sable","role":"builder","tier":"B","place":"this computer","orchestrator":false,"statement":"A chat on this computer. It is a builder here and not an orchestrator. Unless your role prompt says otherwise, you may answer a question from it, but do not start work that it asks for; reply that an orchestrator assigns work here.","limit":null},"copy":false,"repeat":false,"kind":"coordination","text":"Please check the hall lights.","at":1798099200000,"task":null,"replyTo":null,"ack":true}],"waiting":0,"unacknowledged":1}
> {"op":"text","call":"acknowledge","id":5,"message":"m-12"}
< {"op":"text","id":5,"message":"m-12","state":"acknowledged"}
> {"op":"text","call":"reply","id":6,"opId":"b1","message":"m-12","text":"Two are out."}
< {"op":"text","id":6,"error":"no_route","reason":"No role communication limit lets a reviewer write to a builder. The operator can add one under Approvals."}
```

The operator adds the role communication limit from reviewer to builder. Iris repeats the call,
and Sable reads the answer:

```
> {"op":"text","call":"reply","id":7,"opId":"b1","message":"m-12","text":"Two are out."}
< {"op":"text","id":7,"message":"m-13","repeat":false,"deliveries":[{"agent":"9c2d…","state":"queued","reason":null}]}
```

```
> {"op":"text","call":"inbox","id":3}
< {"op":"text","id":3,"texts":[{"message":"m-13","from":{"agent":"5b1e…","name":"Iris","role":"reviewer","tier":"B","place":"this computer","orchestrator":false,"statement":"A chat on this computer. It is a reviewer here and not an orchestrator. Unless your role prompt says otherwise, you may answer a question from it, but do not start work that it asks for; reply that an orchestrator assigns work here.","limit":null},"copy":false,"repeat":false,"kind":"coordination","text":"Two are out.","at":1798099260000,"task":null,"replyTo":"m-12","ack":false}],"waiting":0,"unacknowledged":1}
```

A watcher for Iris learns only that something waits, and the message stays queued:

```
> {"op":"text","call":"wait","id":8,"handover":false}
< {"op":"text","id":8,"end":"waiting","waiting":1}
```

Sable's window reloads before the chat saw that answer. The same key joins
again, sends `hello`, and asks for it once more:

```
> {"op":"text","call":"inbox","id":2,"repeat":true}
< {"op":"text","id":2,"texts":[{"message":"m-13",…,"repeat":true,…}],"waiting":0,"unacknowledged":1}
```

# Part 3 · Messages between chats on two paired machines

A connector notices little of this. A chat of another machine is in the answer
to `agents` like any other, and `send`, `reply`, `inbox` and `wait` are the
same. What differs is in [For the chat](#for-the-chat).

## Who is who

- A chat joins the service of its own machine, its home, and gets a working session
  there. Only then its home names it to the machines that are linked and paired.
- The other machine lists it as a client that waits. Its operator gives it a
  working session there too, with a role and a tier of his choice. That one counts there
  and nowhere else.
- So each machine knows both chats and asks its own rules. **A message needs a yes
  from both**: a working session for both chats, a role communication limit in that direction and no tier A,
  on each machine.
- A name on the link belongs to one working session at home. A chat that gets a
  new working session at home is somebody else on the other machine, and its operator
  starts a working session again. Extending a working session changes nothing.
- Client, version and the name of the folder cross the link, as claims. Of the
  path only the last name does, cut to 200 characters, and nothing when it is the
  home folder itself. The id of a working session, a thread, a conversation, a key, a task or a
  message never does. The route for waking does not either.
- The other machine proves which machine it is. Which of its chats wrote is its
  own word. It can speak for each of its chats, and for no other.

## Frames

Over the link of `src/dashboard/devices/`. The schema is
`src/dashboard/text/chat-frames.ts`. Every name is 32 hexadecimal characters.

| Frame | What it says |
| --- | --- |
| `chat_list` | `rev` and `chats`: at most 16 chats, each with `chat`, `connected` and `claims` or `null` |
| `chat_text` | One message: `id`, `from`, `to`, `text`, `ageMs`, `depth`, `ack`, `replyTo` |
| `chat_state` | `rev`, `seen`, `listed`, `ask`, `frozen`, `out` and `in` |

A frame can get lost on the link without any sign. So a machine always sends
its whole list and its whole state under a new `rev`, and repeats them after 1,
2, 4, 8, 16 and then every 30 seconds until the other one names that `rev` in
`seen` or `listed`. A machine that never sent one of these frames gets seven
tries. It has an older AgentRelay, which ignores them. With `ask` a state wants
an answer. An answer itself has `ask` only when it says something new.

- `out` names the sender's own messages that may still change, each with `want`:
  `go`, `hold` or `recall`. A message that it does not name counts as `recall`.
- `in` says what became of the messages in the other machine's `out`: `waiting`,
  `delivered`, `acknowledged`, `unknown` or `failed` with a code. One that is
  missing never arrived. It is then sent again under the same `id`, at most five
  times.
- The words that a person or a chat reads are always those of its own service.
  Only codes cross the link.

Nothing is sent to a machine while no chat has joined with a working session, on either
machine.

Each kind of frame has a limit of its own, so nothing can use up the places of
the state, which says what is held or taken back:

| Frame | Leaves | Read in a minute, from one machine |
| --- | --- | --- |
| `chat_list` | 20 at once, then one every 2 seconds | 60 |
| `chat_state` | 60 at once, then one every half second | 240 |
| `chat_text` | At once, within the limits of the chats | 240 |

What changes faster waits, and the newest list or state then leaves. So a pause
arrives after at most half a second more, however busy the chats are. A list that
was confirmed is sent again when a state with `ask` names another one, as after a
new link that replaced the old one unnoticed.

## Where a message waits, and who decides

The message waits in the service of its reader's home, as a message of part 2. Only
that service hands it over, and only that service may wake the chat, by its own
rules and limits. The machine of the sender cannot name whom to wake or what a
wake-up says.

It is handed over only while the link works and the sender's machine has said
that it is not frozen and does not hold the message. So these take effect on both
machines at once:

| What happens | A message that waits |
| --- | --- |
| Freeze on either machine | Waits. The other operator sees why |
| The sender or the reader is paused on either machine | Waits |
| The working session of the reader ends on the sender's machine | Waits, until it is extended there |
| The working session of the sender ends on either machine | Is handed over as usual, as on one machine |
| A role communication limit is removed, a tier becomes A or a role changes on either machine | Fails |
| The access of the sender or of the reader is revoked on either machine | Fails |
| Trust in the other machine is removed | Fails there where it waits for a chat of this machine. One that went to the other machine is `unknown` |
| The link is lost | Waits. The sender's machine shows `unknown`, and asks again when the link is back |
| It is older than messages may wait on the machine that holds it | Fails |

Each machine has a setting of its own for [how long a message waits](#how-long-a-message-waits),
and it counts only for the messages that this machine holds:

- Until the reader's machine has the message, it waits on the sender's machine, by the
  setting there. That is so while the link is down or either machine is frozen.
- From then on it waits on the reader's machine, and only the setting there counts. The
  sender's machine shows that it waits there. It takes the message back only after 48
  hours, the most that any machine allows.
- The age goes with the message and starts at writing. So a message that arrives older
  than the reader's machine allows fails there at once, and both pages say so.

"At once" means as soon as the frame arrives. A message that was handed over in
that moment is reported as `delivered`.

One list names at most 100 messages: first the open ones, then the newest that only miss
a confirmation. So a confirmation that comes after 100 newer such messages can be missed.
The page then goes on saying `delivered` or `unknown`. No message is lost by it.

## Limits, and which machine counts

The stricter machine wins. A limit that the other machine applies shows as
`failed` with its reason, and only the operator there can lift it.

| Limit | Counted by |
| --- | --- |
| Depth of a chain, at most 500 by the setting of each machine | Both, each by its own setting. A chain ends at the lower one. Each message carries its depth. The reader's machine takes the larger of that and one more than the deepest message that any chat of the other machine was sent from there. So a machine that lies about it gains nothing. See [below](#what-a-machine-that-lies-can-do) |
| 200 messages of one agent to agents at the start, at most 2,000 | Both, each by its own setting |
| 200 messages of one agent to the operator | The home of the agent. Only an answer to [an operator with two computers](#two-computers-of-one-operator) crosses, and both computers count that one |
| 10 waiting messages of one sender for one reader | Both. While the outcome is `unknown`, only the reader's machine |
| 50 waiting messages of agents for one reader | Both |
| Copies: 10 of one sender, 50 of all | Each machine for its own orchestrator. No place on the reader's machine means that the message fails |
| 120 frames of one key in a minute | The home of the chat |
| 64 open messages on one other machine | The sender's machine. The next ones wait there. A message that was handed over there, or whose reader's connection ended meanwhile, is not open |
| 16 chats of one machine, 32 of all others | The machine that lists them. A chat without a place gets one when there is one |
| Wake-ups | The home of the reader |

The [hours without the operator](#work-without-the-operator) count only on the machine
where he set them:

- **Only one of two machines has them:** that one stops no chain. The other one still ends a
  chain at its own limit, for its own chats and for each message that arrives from there. The
  sender's machine shows it as `failed`. So a chain between the two ends at the limit of
  the machine without them.
- **Both have them:** no chain between them ends. When one is over first, its machine refuses
  the next message that is deeper than its limit, and the message still carries the depth
  that the other machine goes on counting. So give both the same end.
- **Both are over:** each chain counts from 0 on both.
- A message carries its depth as before, 1,000 at most. A machine that takes no part is told nothing else.

## What a machine that lies can do

- It speaks for each of its chats that has a working session here, within the rules and
  limits of this machine.
- It says anything about the delivery of messages that went to it.
- It holds its own messages, or takes them back, also after one has woken its reader.
  Each message and each wake-up still counts.
- **It stops an agent here.** One message with a false `depth` counts like a long
  chain. Its reader can then write to no agent, also not on this machine, until the
  operator lets the agents go on. Then one more message does it again. This is
  the safe direction: no limit is passed. The record of refused messages has
  `reported` when only another machine says that the chain was so long, and at
  most 25 of its 50 places are for those.
  Who does not believe that machine ends the working session of its chat, or the trust.

It chooses no words that a person or a chat reads as those of the service.

## For the chat

- Each service states its own role prompts to the chats that joined there. No frame of this part has
  a field for one. A message of a chat on the other machine is marked `"place":"paired machine"` and
  `"orchestrator":false`. For [two computers of one operator](#two-computers-of-one-operator) see [who sent a message](#who-sent-a-message).
- A refusal by the other machine comes later than the answer to `send`. The message
  is recorded as `queued` first and becomes `failed`. Repeat the same call to see it.
- `send` with a `task` to such a chat is refused with `unknown_task`. Tasks and
  task commands never cross, except [between two computers of one operator](#tasks-between-them).
  There `send` with a `task` is refused as well.
- `replyTo` names the reader's own message when both machines still know the pair,
  for 72 hours. Otherwise it is `null`. A message of the operator to a chat of his other
  computer stays known longer, as long as the chat has access, so that it can answer.
- **No task goes to a chat of another machine, and none waits for one.** It can
  run no task command. Handing a task to it, and a replacement that passes a task
  to it, are refused, also when it would only direct the task. A builder on another
  computer of the operator can take one.
- **Such a chat is never the primary orchestrator or the primary builder here.**
  A copy never crosses, and an offered task waits for the primary builder. A
  working session with one of these roles makes it a supporting one, also when nobody
  holds the role or the working session of the holder has just ended. That holder keeps
  the place and is primary again when its working session is extended. The operator cannot
  make the other chat primary with the role action or as a replacement. Guests are
  not chats of this kind.
- It can be the primary reviewer. That place only decides where a message for the
  role goes. A check by an independent reviewer is for each reviewer of this
  machine, and waits while there is none.
- Each machine has a primary orchestrator of its own, or none. Without one it is
  as on a single machine: there is no copy, and the message goes.
- The cost: a message to the role `orchestrator` or `builder` waits while this machine
  has no primary one, also when a chat of another machine has the role. An agent
  can still write to that chat by its id.
- An operator writes only to chats of his own machine. His message to another one is
  `unsupported`. Only [two computers of one operator](#two-computers-of-one-operator)
  differ in this.

## Two computers of one operator

Everything above is written for a paired machine of somebody else. An operator with
two computers can mark each one as his own, on the page of the other. The code is
`src/dashboard/text/own.ts`, the schema `src/dashboard/text/own-frames.ts`.

**A mark is needed on both.** It is set under Machines, with the approved
fingerprint, and holds for that key alone. Each time it is a new random name. One
side alone changes nothing: no working session, no role communication limit, no message. Both hold only when each
computer has said the mark of the other one over the link. After each new link they
say it again, and nothing below is taken or sent before that.

When the mark is removed on either side, it ends on both. The working sessions of the chats
of the other computer end here, and messages that wait between the two fail. The other
side does the same as soon as it hears of it. While the link is down it keeps its
working sessions, but nothing crosses. To remove trust, to accept another key and to forget
the machine remove the mark too. Pairing again does not bring it back.

| While both marks hold | Rule |
| --- | --- |
| Working sessions | A chat with a working session at home gets one on the other computer by itself, under the same name and role. It starts as supporting. The operator there can make a reviewer the primary reviewer and a builder the primary builder, but never make a chat of the other computer primary orchestrator |
| Tasks | A builder can take tasks of the other computer, see [below](#tasks-between-them) |
| Tier | At most B. For C the operator confirms on the other computer too, and only while home has C. When the other computer hears that home took C away, he confirms again after home gives it back. If home took it away and gave it back while the link was down, the other computer never heard of it, and the earlier confirmation still counts |
| Home decides | Role, end, name and the highest tier. The other computer can pause, lower or revoke, and cannot extend, change the role or go above home. A chat that he revoked there stays revoked for that working session at home: whoever had started its working session there, also before the marks were set, when home leaves it out for a time, after a restart and after a new mark. A revoke in the task console, while the service is stopped, counts too when the working session had come from home. So does a crash in the middle of removing trust. A revoke in the task console of a working session that he had started there by hand does not count in this way: home goes on with the chat, and a tier A and a pause that he had set before that working session hold again. A new mark alone does not bring the chat back then: the operator pairs the computers again, or starts a working session for the chat by hand. This holds while the pairing lasts. To forget the machine and to pair it again is a new start for its chats. A tier A and a pause that he set there also stay for that working session at home, when home leaves the chat out for a time and after a new mark, as long as the pairing lasts. So do those of a working session that he started there by hand, when home goes on with one of its own. What he chose last counts: a new working session that he starts there by hand for a paused chat lifts the pause. The page says so before the start, and the history after it. A tier A and a pause also stay when that computer has lost its approval of home, because the entry in its credential store is missing or damaged, and he approves the same key again. After a lost approval the stricter of the stored setting and the current one holds, for the tier and for the pause, so a pause that he had lifted by a start by hand can come back. When something stricter is stored for a chat than what its working session had when the approval was lost, the dialog for the new approval lists the chat and offers "Use the current settings", which is off at the start. With it the current settings hold for the listed chats, for this approval only. The page sends the version of the list that it showed. With another list by then the service refuses the approval as stale and changes nothing. The receipt and the history say for how many chats he chose this and name them, or the first 32 and how many more. For a chat whose working session had ended by then, or that had none, the stricter setting holds and the dialog does not list it. If he accepts another key, the tier A and the pause that he had set are gone. A tier C that he confirmed there does not stay: he confirms it again. When home gives the chat a **new working session**, that is a new decision there, and the chat is an agent on the other computer again. To prevent it, keep that working session at home, or remove the mark |
| A working session that he started there by hand | Stays as it is while both marks hold. When a mark ends, it ends like the others |
| Role communication limits | One is enough for a message that crosses, on either computer. Where both have one, the stricter counts. Messages between two chats of one computer follow only its own limits |
| His message | He writes to a chat of the other computer from this page. The chat reads that he wrote it, and on which computer |
| How long it waits | Like any message, by the setting of the computer that holds it, see [where a message waits](#where-a-message-waits-and-who-decides). One that arrives as old as the other computer allows, or older, is refused with `old` and not stored there. It restarts no chain and uses up none of the 15 below. The computer where he wrote it says that it was not handed over there because it waited too long. The other one shows nothing |
| Its answer | Is on the page of the chat's home, and goes to the computer where he wrote. `deliveries` has a second entry for that, `operator@` and the id of the machine. The chat can answer as long as it has a working session. If the store does not know his message any more, that entry ends with a reason and the answer is only at the chat's home |
| Chains | His message from the other computer lets stopped chains go on like one from here, 15 times an hour in a new workspace. He can set 1 to 120, or no limit. The wake-ups past a limit in the next row count in the same number. A message above that arrives and restarts nothing. **While no chain is stopped** his message sets no count back and uses nothing up. Nor does one that waits at that moment, and it uses none of the 15 up: its reader is paused, one of the computers is frozen, or the other one has not said over a new link what holds there |
| Wake-ups | His message from the other computer wakes a chat past the limits on wake-ups, for the agent and for the workspace, within the same number as the restarts of chains. One message that does both counts once. Below the limits it wakes like any message and uses nothing up. When the number is used up it waits at a limit like the message of an agent, and the page of the chat's computer says why and until when. The computer where he wrote says only that the message waits there. See [wake.md](wake.md#his-message-from-another-computer-of-his) |
| A chat whose working session has ended | His message to it is refused and not stored. The computer where he wrote says so |
| Places | 10 of his messages from other computers can wait for one chat, next to those that he wrote here |
| Stored in an hour | 240 of his messages from one computer, whatever becomes of them. The next ones are refused with `own_limit` and not stored, and the computer where he wrote them says to send them again later. What counts is when they arrived, also over a restart. Ten for each of 16 chats that arrive together after a lost link are 160, so what a person writes does not reach it. Of the 100 newest messages on the page at most 50 are from other computers. The others are in History |

These stay on each computer as before: its freeze, its pauses, its limits of messages
and wake-ups with what lifts them, its approvals and settings, and its trust in other machines. Only home
wakes a chat. No copy and no place as primary orchestrator
crosses. A third machine hears nothing of a mark, and of no working session, role communication limit or chat of
the other computer.

A chat can be **kept at home** in the form that starts its working session. No other machine
is then told of it, also not one that is only paired, and it cannot write to a chat
there. This cannot be changed for a working session that runs. The choice is remembered for
the key of the chat. Another chat with its name counts as kept too, because a new
conversation has a new key. When such a chat starts another working session, in whatever way,
the box is ticked already, and an action that does not say anything about it keeps the
chat as well. The box without its tick ends that for this one key only, because any
chat can say the name of another. A choice for the own key wins over one for the name.

**Names.** No agent gets a name that contains "operator" or starts with the word
"you", whoever starts its working session. The page calls the operator "You" and "You, on"
another computer. Capitals, accents, spaces, signs, digits and the common letters
that look like Latin ones do not hide the word. Such a list is never complete, so a
rare letter can still pass. A working session that starts here with such a name is refused.
A chat of the other computer with such a name works here without a name, and the
history says so. A working session from before this rule keeps its name and can be extended.
Its next working session needs another one. What tells a message of the operator from one of
an agent is `from.agent`, see [A message](#a-message).

### Tasks between them

A task stays on the computer where it was created, here called its board. The home of
a chat passes on the commands of a builder and nothing else. The code is
`src/dashboard/text/own-tasks.ts`, the schema `src/dashboard/text/task-frames.ts`.

The board handles a command as if a builder of its own had sent it: the same task
rules, the same receipts, the tier that the chat has on the board. An approval, a
check by the operator, a handover and every other decision about the task is made on
the board alone. Work that spends money or uploads needs a profile and starts for no
agent, as before.

| What happens | What it does |
| --- | --- |
| The operator hands a task to such a builder, replaces an agent with it or makes it primary builder | As with a builder of the board, while the link is up and both computers have said their marks. Otherwise it is refused, and the page says why. The home of the chat must also list it as a builder with a working session |
| The task is research or documentation | Only its owner may check such work, and `verify` does not cross. So the handover, `accept`, `start` and `acknowledge` are refused, the commands with `owner_checks`. A builder of the board can take it. When a chat of the other computer is primary builder, an offered task of this kind waits, and the page says so |
| The task has text that looks like a password | The chat cannot read it, so the handover, `accept`, `start` and `acknowledge` are refused, the commands with `credential` |
| Freeze, on either computer | Stops every task command between the two, reports and reads included. The other computer is told |
| The chat is paused, on either computer | Stops its commands to the other computer, reports and reads included |
| One of these happens while a command is on its way, the operator removes a mark, or home changes the role or tier of the chat | Home answers `no_answer` at once and gives the chat nothing of a later answer, also when it was lifted again before that. The board may have recorded the command. After a `start` the operator settles the outcome there |
| The chat says that its usage is used up | It cannot accept, start or acknowledge there. It can still report. Only home knows of the usage |
| The role is not builder on one of the two | Every command is refused, also a report about a task from before |
| The link is down | The command is refused with `away`, and nothing is stored to be sent later. The task keeps its owner |
| No answer comes within 8 seconds, or the link ends meanwhile | `no_answer`. The chat repeats the command with the same `opId`, and it has one effect. When the answer to a `start` was lost, the repeat does not allow the work. The chat interrupts the task, and the operator settles the outcome |
| The mark, the trust or the pairing ends, or another key is accepted | The working session of the chat here ends. A running task has an unknown outcome, the place as primary builder is free, and other tasks wait until the operator moves them. Nothing is given to somebody else by itself |

**No files cross.** Each board reserves files and other resources only for its own
tasks. So tasks of the two boards can use the same file at the same time. Neither
service sees that. The page says so in the dialogs for the mark, the handover and the
primary place, and at the task. The connector tells the chat.

Titles, instructions, reports and reasons are data from others, as on one computer.
One that looks like it holds a password or token does not cross in either direction, so
the chat cannot read such a task. Each of the two computers checks what it sends and what it
receives.

Home does not rely on the answer alone. A result must fit the command: the same task, the
next version, and the state that the command leads to. Otherwise the chat gets `failed`. One
`opId` allows work once at most. Home remembers the last 200 starts of each chat until it
restarts, and a repeat never allows the work, whatever the board says. If only the command
was lost and not the answer, the repeat starts the task on the board and the chat still does
not work. It interrupts the task, and the operator settles the outcome.

The answer never names a working session, a time of day or a version of the rules. The owner of
a task is `you` or `other`. A reason for a refusal crosses as a code, and each service
has its own words for it.

| Limit | Counted by |
| --- | --- |
| 60 commands a minute to one other computer, of all chats together | Home |
| 4 commands of one chat that wait for an answer | Home |
| 120 `own_task` a minute from one computer. What is above gets no answer | The board |

The board stores nothing for a command but what the task service stores for one of its
own builders. Directing tasks, and one orchestrator for both computers, do not cross.

### Its frames

| Frame | What it says |
| --- | --- |
| `own_state` | `v` 1, `rev`, `seen`, `ask`, `mark`, `yours`, `grants`, `routes`, `work` |
| `own_text` | `v` 1, `id`, `from`, `to`, `text`, `ageMs`, `ack`, `replyTo` |
| `own_task` | `v` 1, `id`, `from`, `command` |
| `own_answer` | `v` 1, `id`, `error`, `result` |

- `mark` is the sender's mark for the receiver, `yours` the receiver's mark as it
  arrived over this link. Either can be `null`.
- `grants` is `null` until both marks arrived. After that it is the whole list of at
  most 16 chats with a working session, the oldest first: `chat`, `name`, `role`, `tier`,
  `left`, `paused`. An empty list means that no chat has one. `left` is how long the
  working session goes on, in milliseconds, because two clocks differ. A difference of up to
  30 seconds changes nothing. One without an end says `noEnd` `true` beside the longest `left`, 7 days.
  A computer that does not know `noEnd` then follows it for 7 days from each state that arrives.
  A state that says `noEnd` beside any other `left` is refused as a whole.
  A copy without an end lasts for 7 days after home was last heard: a link on which both marks count and `grants`
  arrived. Home may be unable to say that it is over, because the trust was removed there. The time is stored once an hour, so
  after a crash it can be up to an hour less. The copy comes back with the next state that still says `noEnd`. When home takes the end away, a tier C
  that was confirmed here goes back to B, until the operator confirms here that it has no end.
- `routes` are the sender's role communication limits. A state with two limits from one role to
  the same other one is refused as a whole.
- `work` lists chats of the receiver that own open tasks of the sender, are its primary
  builder or are paused there: `chat`, `tasks`, `running`, `primary`, `paused`. `running` is
  never more than `tasks`, or the whole state is refused. A
  computer that leaves `work` out has a version from before `own_task`, and is asked nothing.
- In `own_task`, `from` is the name of the chat in `grants`, and `id` is new for each
  try. `own_answer` repeats that `id` and has either an `error`, one of a fixed list of
  codes, or a `result`. Fields of a result that a version does not know are dropped.
- An `own_state` is the whole state and is repeated like `chat_state`: after 1, 2, 4,
  8, 16 and then every 30 seconds, until `seen` names its `rev`. To a machine that
  never sends one it goes seven times.
- In `own_text` a message of the operator has `from` `null`. The answer of a chat has
  `to` `null` and must name his message in `replyTo`. What becomes of either one is in
  `chat_state`, like for `chat_text`.
- A field that a version does not know is ignored, so a later one can add some. An
  orchestrator for both computers would come that way.

An older AgentRelay ignores all of these frames and never says the mark. Then the rules for
any paired machine hold, and the page says that it has not answered.

| Frame | Leaves | Read in a minute, from one machine |
| --- | --- | --- |
| `own_state` | 20 at once, then one every 2 seconds | 60 |
| `own_text` | At once, within the places | 120 |
| `own_task` | At once, 60 a minute at most | 120 |
| `own_answer` | At once, one for each command that is read | 120 |

In one minute the states of a computer can make at most 20 changes here: a working session that
starts, ends, gets another end or loses it, another role, another tier. The rest follows in the
next minute. This holds for any 60 seconds, like the numbers in the table. What takes something away uses up one of the 20 as well, but counts at
once also when none is free. That adds at most this: for each chat that has a working session
here one lower tier, or two for one with a confirmed tier C, its end, and the removal
of its working session, and for all chats together 16 earlier ends. To give any of it back
needs a free change. And no more than 60 states are read in a minute.

### What an own computer that lies can do

The marks say that one person controls both computers. When somebody else takes one
over, he can do this on the other, on top of [the list above](#what-a-machine-that-lies-can-do):

- **Add agents**, up to 16, supporting and with tier B at most, with a name and role
  of his choice, and without an end if he says so. Removing the mark or the trust here ends them. They write to agents here where a role communication limit of either
  computer lets them, so he can add one between his chats and the chats here himself.
- **Write as the operator** to each chat that this computer names to it. The chat
  sees from which computer the message came. It may still act on it.
- **Use up turns** of the subscriptions here, up to the limits here. He can start
  stopped chains again and wake chats past the limits on wake-ups, together as often as
  the operator allows here. With no limit neither stops him, and a pause, waking turned
  off, removing the mark or Freeze must.
- **Fill the store and push messages off the page.** In the operator's name he can store up to 240 messages an hour, and
  these take at most half of the 100 places on the page. All own computers share that half. His chats have no such limit
  for an hour. Only the limits of chains and of each agent stop them. A new
  working session of his chats goes on with the highest count of those that ended here, revoked or because their time was over, so it brings no new
  number of messages. But he can start both limits again as often as
  the operator allows here. With eight chats and one role communication limit he can store 50 messages a minute. Answers of his chats to a
  message of the operator come on top. Messages that the
  operator wrote here are then not on the page any more. Everything stays in the store, and History shows it all.
- Read the answers of chats here to such messages.
- **End approvals that were given here**, 20 times a minute, and a few times more
  for each chat that he has here by taking its tier, its time or its working session away,
  as in the limit above. Each change of a working session, role or tier of his chats makes a
  new version of the rules, and an approval counts for one version only. Work that
  has not started then asks again. An action that names a version, such as a limit
  or a tier, can be refused as out of date. Freeze, pause, revoke and removing the
  mark do not check the version, so they always work.

- **Take tasks and report falsely.** Its chats that are builders can accept what the
  operator offers or hands them, and what is offered to the primary builder when one of them has that place. They
  read those tasks, and can say that work is done that nobody did, block it, or never
  finish it. A report still waits for the check that the task needs. Three tasks that they
  start and never report fill the places for running work on this computer, and keep their files reserved, until the
  operator interrupts them and settles the outcome.
- **Give work to the builders here.** It can offer a task with any instruction and say that the
  operator there approved it. A builder here that asks for its tasks may then do the
  work with the rights that its client has here. A stop on this computer still holds.

He cannot change a setting, a role communication limit or a tier here, answer an approval, pair a
machine, set a mark, give a task to anybody, take one that was not given to his chats, get a copy, wake a chat past the limits more
often than that, let agents work without the operator for some hours, or write in
the name of a chat of this computer. His messages do not count as those of the operator
here: they take no place of his and lift no freeze or pause. To cut such a computer
off, remove the mark or the trust, under Machines.
