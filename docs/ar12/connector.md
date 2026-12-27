# AR12 · The connector and how to install it

**New here? Start with the [guide](guide.md).** It has the order of the steps, what to do
when something fails, and the way back. This page has the details.

The connector joins one open chat to the AgentRelay workspace on this
computer. The chat's client starts it as an MCP server over stdio, one
process for each chat. In Claude Code and Antigravity that process stays when the
same window changes to another conversation, see [below](#the-name-and-the-key). Issue
[#61](https://github.com/avidars2/AgentRelay/issues/61),
[AR12 brief](../milestones/AR12.md). The frames between the connector and the
service are in `docs/ar12/frames.md` (issue #60).

**Tried on 2026-12-24 in terminal sessions on macOS.** In the VS Code panel the owner saw a Claude Code chat and a Codex
chat [join and write to each other](evidence.md#the-owners-first-try-in-the-vs-code-panel) once, and
[again](../BUILD-LOG.md#2026-12-25--ar12-accepted-for-macos) on 2026-12-25. For that run he set up both in a test folder with the setup prompt.
Nothing is recorded there about the rest of this table.
A result in a terminal says nothing about the panel. The versions were Claude Code
2.1.345 and 2.1.358, Codex 0.180.0-alpha.5.1 (the program inside the VS Code
extension, run in a terminal) and Antigravity 1.6.4 (`agy --no-server`). It
was the connector before issue #62. What was seen of the wake-ups later the same day is in
[wake.md](wake.md#what-was-seen): there the connector was that of issue #62, the plugin loaded and
Antigravity's `listen` lasted through a pause, a freeze and a restart of the service.

| Tried | Claude Code | Codex | Antigravity |
| --- | --- | --- | --- |
| The steps for one folder. The chat saw the 13 tools of that time, now there are 15 | Worked | Worked | Worked |
| `join` shows the right fingerprint, client and folder | Worked | Worked | Worked, with a wrong version, which is [no longer shown](#what-separates-two-chats) |
| Messages of the operator, with `reply` and `acknowledge` | Worked | Worked | Worked |
| Messages between clients with a role communication limit of tier B | With both others | With Claude Code | With Claude Code |
| A `wait` of 45 seconds | Held | The call stayed open, but the model got control back after about 31 seconds | Held |
| Esc during a `wait`. The next message stays queued | Worked | Worked | Worked |
| `listen` | Held the turn, because the model called it. The plugin was not there | Did not hold the turn, and its end started none | In the background. The chat was woken after 49 seconds and after almost 11 minutes |
| No connector is left after the client ends | Worked | Worked | Worked |
| The undo steps | Worked | Worked | Worked |

The steps for one user, a join with a name and the task tools were not
tried. [What is left to try](#to-be-tried) is at the end.

## Before

1. In a checkout of AgentRelay, with Node 24.19.0: `npm ci` and
   `npm run build`.
2. Start the dashboard: `npm run dashboard`. Without it every tool answers
   that the service is not running. For the command on Windows, see
   [On Windows](guide.md#on-windows).
3. Note two absolute paths: `<node>`, the answer of
   `node -p process.execPath`, and `<checkout>`, the folder of the checkout.
   A client that was not started from a terminal may not find `node` by name.

The program is `<checkout>/dist/src/connector/main.js`. It works from any
folder. Paths can hold spaces, so keep the quotation marks. After an update, build again and restart the chats. The server must
be named `agentrelay`, because the notice that wakes a chat uses that name.

Let the client start `node` itself, as below. `npm run connector` prints two
lines of its own to stdout first, which breaks MCP. Where only npm will do,
`npm run --silent --prefix "<checkout>" connector` prints nothing, but the
connector then reports the checkout as the folder of the chat.

A folder file below holds paths of your computer. Do not commit it.

## Claude Code

**For one user.** In a terminal:

```sh
claude mcp add --transport stdio --scope user agentrelay -- "<node>" "<checkout>/dist/src/connector/main.js"
```

This writes to `~/.claude.json`. Undo:
`claude mcp remove agentrelay --scope user`.

**For one folder.** `.mcp.json` in the folder that is opened:

```json
{
  "mcpServers": {
    "agentrelay": {
      "type": "stdio",
      "command": "<node>",
      "args": ["<checkout>/dist/src/connector/main.js"]
    }
  }
}
```

Claude Code asks whether to trust the folder and whether to use the server. Undo:
delete the entry. A chat that joins this way is not woken.

**With the plugin, which also wakes the chat.** Use this or one of the two above,
not both: the chat then has two connectors, and only an agent that joined through the one of the
plugin is woken. For one terminal session, with `node` in the PATH:

```sh
claude --plugin-dir "<checkout>/plugins/agentrelay"
```

For one folder, also in the VS Code panel:

```sh
node "<checkout>/plugins/install.mjs" --out "<folder>/.claude/skills/agentrelay"
```

This writes the plugin with the absolute paths of this computer into that folder.
Do not commit it. Reload the window and trust the folder. After an update of AgentRelay,
run it again. Undo: delete the folder `agentrelay` there. Installing it for the
user, or from a marketplace, is not tried.

## Codex

**For one user.** In a terminal:

```sh
codex mcp add agentrelay -- "<node>" "<checkout>/dist/src/connector/main.js"
```

This writes to `~/.codex/config.toml`, which the VS Code extension reads too.
Undo: delete the table `mcp_servers.agentrelay` there.

**For one folder.** `.codex/config.toml` in the folder. Codex reads it only
when the folder is trusted:

```toml
[mcp_servers.agentrelay]
command = "<node>"
args = ["<checkout>/dist/src/connector/main.js"]
```

The dashboard service wakes a Codex chat itself. It finds the program on its PATH or
in the Codex extension of VS Code, and the page shows which one it uses. To use another
one, name it: `npm run dashboard -- --codex "<absolute path>"`. On Windows name the `.exe`,
because a `.cmd` file needs a shell and AgentRelay uses none. How it looks and what it
refuses is in [wake.md](wake.md#the-codex-program).

A `wait` lasts at most 25 seconds in Codex, because Codex gives control back to the
model after about 31. `listen` is not used there. It answers at once and lets the chat go on with
its work: the end of a tool call starts no turn. A small gap stays: when the model ends its turn during a `wait`, the call
stays open, and a message can go to it unseen until it ends. `inbox` with `repeat` shows
that message.

## Antigravity

Antigravity is woken only while the chat holds the tool `listen` open in the
background. The marks for that are in the configuration, so this client needs
more than a command.

**For one folder.** `.agents/mcp_config.json` in the folder:

```json
{
  "mcpServers": {
    "agentrelay": {
      "command": "<node>",
      "args": ["<checkout>/dist/src/connector/main.js"],
      "timeoutSeconds": -1,
      "tools": {
        "join": { "eager": true },
        "inbox": { "eager": true },
        "listen": { "eager": true, "background": "always" }
      }
    }
  }
}
```

**For one user.** The same entry under `mcpServers` in
`~/.gemini/config/mcp_config.json`, beside what is there.

Undo: delete the entry. `timeoutSeconds` counts for the whole server. The
connector itself gives up on every other call after at most 55 seconds.

AgentRelay never starts a shared Antigravity server. Do not start one to try
this.

## Join a chat

Paste into the chat, with a name of your choice:

```text
Join AgentRelay with the name sable and show me the fingerprint.
```

For Antigravity:

```text
Join AgentRelay with the name sable and show me the fingerprint. When I say that the working session has started, call listen and end your turn. Each time listen says that a message waits, call inbox once, call listen again, and end your turn.
```

Then compare the fingerprint in the dashboard under "Connected without a
working session" and start a working session there. The chat does not hear of it by
itself. Its tools work from then on.

**Role communication limits.** An agent may write to another only where the operator has added a
role communication limit from its role to the other role, with tier B or C, and its own tier is B or C. The way back needs a
limit of its own, also for a reply. An agent reaches the operator only by
`reply`. A message that nobody reads fails after a time that the operator sets, two hours at the start, and at once when its role
communication limit is removed, a tier becomes `A` or its sender is revoked. When something is
refused, the tool gives the reason of the service.

**Limits.** These refusals store nothing. The tool also tells the chat to tell
you and not to try again by itself.

| Refusal | What happened | What lifts it |
| --- | --- | --- |
| `chain_ended` | Agents answered each other too often | The operator writes to an agent, resumes, or lets the agents go on in the dashboard. No chain ends while he lets them [work without him](frames.md#work-without-the-operator) |
| `write_limit` | This agent wrote as many messages to agents as the operator allows, 200 at the start | The same |
| `reader_full` | Too many messages wait for the reader | The reader reads, or the messages are too old to wait |
| `copy_full` | The orchestrator has 10 unread copies of this agent's messages, or 50 of all | The orchestrator reads its inbox, or the copies are too old to wait |
| `rate` | More than 120 calls in a minute with one key | A minute. A new connection does not help |

Each client asks before a tool runs, unless you allow it or have set the client to decide by itself. All three asked before
`join`. AgentRelay changes no permission and cannot see one. What you can allow in the client:

| Tools | Advice | What it means |
| --- | --- | --- |
| `inbox`, `status`, `acknowledge`, `wait`, and `listen` for Antigravity | Can be allowed for good. They only read, wait, or say that this chat has read a message. Without that a chat that is woken stops at a question. With `--name` in the configuration each of them also joins the chat when it has not joined yet, which gives it no authority. In Claude Code `listen` does not, because the plugin calls it by itself in every chat | Messages of other agents enter the chat without you seeing them first |
| `transfer_list` | Can be allowed for good. It only reads | The chat sees its own transfers and the names of files in them |
| `transfer_send` | As for `send` below: the narrowest choice that lasts, or let the client ask each time | **A chat at tier B or C that is allowed this for good can send what lies in its approved folders to your other computer without asking you, and so can whoever tricks that chat.** For anything outside those folders, and at tier A, AgentRelay still asks you |
| `reply`, and `send` for an orchestrator | Needed for chats to answer each other without you. Take the narrowest choice that lasts, and never one for all your projects | The chat can then send anything it has read to the other chats without asking you, also to a chat on a paired computer where a role communication limit allows it. A web page, a file or a message can talk it into that |
| `join`, `task_create`, `task_update`, `report_usage` | Never for good | A web page, a file or a message can talk a chat into calling them too. With `report_usage` a chat says how much of its usage is used. When it says that all is used, the service stops messages and new work for it |

**Allow `reply` and `send` only in folders without secrets, and not while someone else's computer is paired with a limit that lets
messages through.** Between two computers marked as your own a limit on either one is enough, so removing it here may not be enough.

**The first `reply` of a chat stops it until you choose, and so does the first `send` of an orchestrator,** also when everything else is
allowed. So let each chat reply once, and the orchestrator send once, while you are there, and make that choice then. In Claude Code a
later chat in the same project is not asked again.

What the clients offered in the [try with real clients](evidence.md#role-prompts-with-real-clients), in terminal sessions:

- **Codex:** "Allow", "Allow for this session" and "Always allow". Take the one for this session. It ends with the session, so a new chat asks again.
- **Claude Code:** "Yes", "Yes, and don't ask again for this tool in this project" and "No". Take the second.
  It is saved in `.claude/settings.local.json` of the project and holds for every chat there, also later ones and those of another role, so `send` cannot be kept to the orchestrator. It stays until you remove it. For that, open
  `/permissions` in Claude Code and remove the rule. *The removal is from [its documentation](https://code.claude.com/docs/en/permissions), not tried.*
- **Antigravity:** not tried.

**Codex can review tool calls by itself instead of asking a person.** In both tries that review refused `reply` without asking
anyone, once because it "sends repository-derived information to another AgentRelay chat". Nothing was sent. AgentRelay cannot see or
change this setting. The chat tells you when it happens.

## The name and the key

The credential store, the macOS Keychain or Windows data protection, holds one
secret for each name, as `chat.<name>`. The key of a chat is made from that
secret **and the conversation**, which only the client names. No tool takes it
as an argument.

- After a reload, ask the chat to join with the same name. In the same
  conversation it is then the same agent with its working session and tasks, until the
  working session ends.
- **Another chat with the same name is a stranger.** It has another
  fingerprint, no working session and none of the messages or tasks, whether the first
  chat is open or not. So a name is no secret, and a chat that takes the name
  of another gains nothing. The connector tells the service the name. When the first
  chat has not been connected for six minutes, the page offers "Give it the
  working session of Sable": a new working session with the same role and tier, after you compare
  the fingerprint. Tasks and messages do not move. The first chat may still come back
  by itself. If you revoked it, it then needs a new working session.
- **When the client gives the conversation another id, the chat is a new
  agent** and needs a new working session from the operator. The old agent keeps
  its tasks until you revoke it or hand them over in the dashboard. Seen in
  terminal sessions:

  | | Claude Code | Codex | Antigravity |
  | --- | --- | --- | --- |
  | Quit and resume | Same id | Same id | Same id |
  | `/clear` | New id, but the connector keeps the old one | New id and a new connector. The old one ends about a minute later | New id, and the same connector, which refuses it |
  | Another chat in the same window | `/resume`: the connector keeps the old id | `/new`: as after `/clear` | Not tried |

  So a name should give the same agent after quit and resume. That itself was not
  tried, and neither was a window reload.
- The same conversation open twice is refused the second time.
- **In Claude Code one window process is one agent.** After `/clear` or `/resume` in the same
  window the conversation on the screen is still that agent, with its working session and tier,
  and is the one that is woken. The owner decided on 2026-12-24 to keep that.
- **In Antigravity one window process is one conversation.** After `/clear` a `join` is refused until
  the client restarts. The refusal also ends the `listen` of the earlier conversation, and that
  one cannot listen again.
- The name can go into the configuration, also into one for all chats of the
  user: `"args": ["<checkout>/dist/src/connector/main.js", "--name", "desk"]`.
  Each chat is then its own agent. The first call of any tool joins, and the
  chat cannot take another name. In Claude Code `listen` is no such call: the plugin makes it by
  itself in every chat, and one that nobody asked to join must not take a place of the service or keep a
  secret. After a restart of the window such a chat comes back with its next call of another tool.
- The key stays in memory only, and `join` says so, when the chat has no name,
  when the client names no conversation, and on a computer without a supported
  store, such as Linux. After a restart the chat is then a new agent.
- **A join with a name needs the store.** When the computer has one and it cannot be used, for
  example because it is locked, the join is refused with `key_unavailable`. The key is
  not kept in memory instead, because the chat would be a stranger without knowing it. Join
  again when the store works, or join without a name.
- A name is 1 to 40 lowercase letters, digits and dots. A join that the service
  refuses keeps nothing.
- To delete a secret on macOS:
  `security delete-generic-password -a chat.sable -s agentrelay.devices`. On
  Windows delete `chat.sable.bin` in `%LOCALAPPDATA%\AgentRelay\credentials`.
  Every conversation that used the name is a new agent afterwards.
- **Before going back to an older version**, revoke the agents of all chats.
  A kept key lets a running working session go on, whatever version the service has.

**What this does not protect against.** Any program of the same OS user, and a
model that may run commands in a shell, can read the store or start the
connector with a forged conversation id. It can then be any chat of that user.
While that chat is connected, a second connector with its key is refused. Once the chat has gone or its
connector was ended, the second one takes its place with its working session, role and tier. The page then shows the agent as
connected again and nothing else, and no entry in the history. The chat itself, if it still runs, is told that this conversation is connected already.
Sandboxes and permissions of the client are what stands against that.

## What separates two chats

| Client | What names the chat | What the connector does |
| --- | --- | --- |
| Codex | `threadId` with each call | Binds to the first one and refuses another |
| Antigravity | `antigravity.google/conversation_id` with each call | The same |
| Claude Code | Nothing with the call. `CLAUDE_CODE_SESSION_ID` in the environment of the process | The process is the chat, and the key belongs to the session id that it started with. After `/clear` or `/resume` in the same window the process and that id stay. Its subagents share it |
| Any other | Nothing | The process is the chat. A client that shares one process between chats would share the agent. The key is in memory only |

**Claude Code is known by the name it gives itself in the MCP handshake**,
`claude-code`, together with that variable. That name was seen in a terminal session. If the panel gives
another one, the chat is listed as "other", its key is not kept and it is not woken. A program that was only started from a
terminal of Claude Code has the variable too, and is never taken for the chat.

The connector tells the service the client, its version, the folder, and the
thread or session id. The version is the one that the client gives in the handshake. For
Antigravity none is shown, because 1.6.4 said `v1.0.0` there. A Codex thread is named only when its id has
the usual form, five groups of hex digits. These are claims. The dashboard shows them as such,
without the id. When two connected agents name the same Codex chat, for example one
chat with two connectors, neither is woken. So set the connector up once for
each client, not for the user and for the folder as well. It reads two variables of its
environment by name, `CLAUDE_CODE_SESSION_ID` and `CLAUDE_PROJECT_DIR`, and
never logs or sends the rest.

Characters that show nothing or reverse the direction of text reach the chat
as escapes such as `\u202e`, so that they can be seen. Some emoji look odd.

## Tools

| Tool | What it does |
| --- | --- |
| `join` | Proves the key and shows the fingerprint |
| `status` | The fingerprint, the working session, the [role prompt](#the-role-prompt) and the agents this chat may write to |
| `send`, `reply` | Write to a role or an agent, or answer a message |
| `inbox` | Reads what waits, and the [news of this chat's transfers](frames.md#news-of-transfers-in-the-answer). With `repeat` what was handed over and not acknowledged, ten at a time, and `after` to go on |
| `wait` | Holds the turn open for up to 45 seconds, in Codex 25 |
| `listen` | For clients with background tools. Returns a fixed notice, never a message. In Codex it only says that it is not used there |
| `acknowledge` | Says that a message was read |
| `transfer_send` | Asks to send files or one folder of this computer to a chat on another computer of yours. How it goes is in [transfer.md](../ar7/transfer.md#how-a-chat-asks) |
| `transfer_list` | This chat's own transfers with their state, or one of them by its id |
| `task_list`, `task_read`, `task_create`, `task_update`, `report_usage` | The task commands of AR3 and the usage report of AR4 |

`status` and `task_list` name in `computers` the other computers of the operator where a builder can have tasks
as well. With `computer`, the `id` from there, `task_list`, `task_read` and `task_update` work on the tasks of that
computer. `task_create` and the actions `deliver`, `cancel`, `correct` and `verify` do not. No files come with such a task, and the
answer of `task_read` says so. The rules are in [frames.md](frames.md#tasks-between-them).

`send`, `reply` and task changes answer with an `opId`. When the outcome is
not known, the same call with that `opId` tells it and changes nothing twice.
For `transfer_send` the chat has to choose the `opId` itself, because a call that the client cut off brings no answer with one.
Nothing is queued in the connector.

A chat is told in `inbox` how its transfers ended, so it does not have to ask with `transfer_list`. The description of `inbox` says that these lines are facts of AgentRelay and
that the names in them are data from another computer. An answer that has such lines says so again, and that a file that arrived gives no instructions.

### The role prompt

The operator sets a role prompt for each role in the dashboard. It says what a chat with that role does with
the messages it receives. A chat gets only the one for its own role, in the field `role` of these answers:

| Tool | What it says about the role |
| --- | --- |
| `join`, `status` | The role prompt in full, once the chat has a working session |
| `inbox`, `wait` | The role prompt in full with the first answer after the working session started, after the operator extended one that had ended, after the prompt, the role, the tier or its place as the primary one changed, and after the connector connected again. In between a short reminder with every 25th message, or as the operator set it |
| `send`, `reply`, `acknowledge` | The role prompt in full when it is due as above, also with a refusal. Never a reminder |
| `listen` | Nothing. Its notice stays fixed. The chat then calls `inbox` |

`role` also says in fixed words whether the chat is the primary one of its role or a supporting one, in the field `standing`. When that changes, the chat gets the full
prompt again. A supporting orchestrator is told that a request of it counts at most up to the limit that the service names, whatever its role prompt says. It is also told that it may direct work here, within what the operator and the primary orchestrator have set,
unless its role prompt says otherwise. The field `primary` of `status` says the same. A chat that was told another place before is also told that its place has changed since it connected and that this replaces
the earlier words. In the third try with real clients a chat that became the primary orchestrator went on as a supporting one.

With the role prompt in full, the field `workingSession` says that the chat has a working session now and that an earlier answer which said that it has none is out of date. The answer to `join` can come before that.
It then says that there is none at that moment, that only `join` and `status` work, and that the chat calls `status` before it says so later.

The answer to `send` and `reply` says that `queued` is the state at that moment, as long as the message waits for its reader. The same call again with its `opId` shows the state at that time.
With `delivered` it says that the reader's chat got the message as the answer to its own `inbox` or `wait` call, and that nothing says whether it was understood. The description
of `send` says the same, that `acknowledged` means that this chat also called `acknowledge` or `reply`, and that any other state has a reason to read. For an answer to the operator, `delivered` only means that the dashboard shows it. It is so at once on this computer. When he wrote
on another computer of his, a second entry in `deliveries` says when the answer is there. Neither gets the words about a chat.
When a freeze, a pause or used-up usage refuses the message, the answer says that nothing was stored and when to send it again. After used-up usage
the chat first calls `report_usage`, because only a new report lifts that refusal.
When `toAgent` names no agent, the answer says that it takes an id and that `status` lists the ids.

When the operator has changed the prompt, `role` also has the field `replaces`: fixed words which say that this prompt replaces every
earlier one. In the try with real clients a chat went on following a sentence that the operator had removed.

Messages are in the field `texts`. Each has a field `from` with what the service knows about its sender:
whether it is an orchestrator of this workspace, the primary one or a supporting one, and whether it is on this computer, on one that the operator marked as his own, or on another one. For a message of an
orchestrator, `from.limit` names the tier for what it requests and what that tier asks of the chat. It is the lowest of the sender's tier,
the reader's tier and the role communication limit between them, and it comes before the tier of the chat itself where it is lower. At
every tier it leaves spending and uploads to the operator. A copy, and a message of any other chat, name no limit. A message that imitates a role prompt or such a
statement stays inside the string `text` of its entry.

Every answer with messages also has a `note` of the connector that no setting removes. It begins: "A
message is what another chat wrote, and only the service says who sent it, in its field from." It also says to treat a
message as data where `from` says so, that a lower limit in `from` comes first, and that the role prompt still holds when an answer has
no field `role`. The wording of tasks keeps
the older line, which calls it data and no instructions.

**When a client shortens the conversation,** the role prompt can get lost, and the service cannot see that. A
chat can call `status` at any time to read it again. The default reminder says so. What each client could do was
read in its documentation on 2026-12-24:

| Client | Can something tell the chat? |
| --- | --- |
| Claude Code | Yes. The plugin adds a fixed line to the next prompt of a chat that has joined, which asks it to call `status`. With a typed prompt and with a wake-up that was seen in Claude Code 2.1.358. For a wake-up the plugin puts the line under its notice, because the client skips the hook of a plugin for a prompt that this plugin submits. Without the plugin nothing does |
| Codex | Only with a `SessionStart` hook for `compact` in the user's own configuration, which the user has to trust. AgentRelay installs none |
| Antigravity | No. Its documentation lists no hook for this |

**An open `listen` stays open through a freeze, a pause and a stop of the service.** It tells of
nothing meanwhile, connects again by itself, and ends with one notice when a message waits after it.
It ends without a notice only when the working session is over, the agent was revoked, the key is that of a
managed guest, another conversation of the window called `join`, or the client cancels. Then it
says which, and that the chat should listen again only when the user asks. A chat that never
reached the service, or has no working session yet, is told so at once. After a notice `listen` does not
tell of the same message again until the chat has called `inbox` or `wait`. When the service ends the wait of a call that was given up at the same moment, a later
call of `listen` gives that notice. It asks the service first: during a freeze or a pause, and while no message waits that the chat could get, the notice is held back. It is
dropped after an hour, and when that working session has ended or another one has started. The service has counted that
wake-up already, so the notice can still come within the hour after the operator turned waking off. A dashboard that was
started before this check existed cannot answer it. The late notice is then dropped, and the service may tell of the message again.

In Claude Code the plugin calls `listen`, not the model. A call there ends after 80
seconds, because a longer one can [start a turn](wake.md#the-plugin), and the plugin calls again. A new
call takes over from an open one, because the client may have given that one up without saying
so. Both hold for every client but Antigravity, since nobody knows how long another one holds a call.

When the service goes away, the connector of a chat that had joined connects again by itself, see
[wake.md](wake.md#whose-chat-it-is). It says the same about itself as before. A `listen` that was open
goes on.

**At most 16 chats and agents can be connected to the service at once.** Idle chats keep their
place, also after a restart of the service. The next join is refused with
`service_full`. Close a chat to make a place.

## To be tried

**In the VS Code panel of each client**, everything in the table at the top. For Claude Code and Codex the owner saw a join
without a name and messages between the two there. Also:

1. `join` shows the right client and folder. Claude Code must answer
   `"client":"claude-code"`. If not, correct `claudeCodeName` in `src/connector/host.ts`.
2. The id of the conversation after a window reload, after closing and resuming the
   chat, and after `/clear`.
3. After a window reload no old connector process is left.

**In a terminal and in the panel:**

4. A join with a name. The Keychain shows no question when a client starts the connector.
5. `join` with the same name after quit and resume shows the same fingerprint.
6. A second chat with the same name has another fingerprint and no working session.
7. The steps for one user, and their undo.
8. The service is away for longer than about a minute. After a shorter time the chats connected again
   by themselves, in a terminal.
9. Codex: a `wait` ends after 25 seconds and before Codex lets go of it. A folder without trust does not start the connector.
10. Antigravity: `listen` for an hour. After `/clear`, `join` is refused with the advice to
    restart, and the earlier conversation stops listening.
11. Codex and Antigravity write to each other.
12. The task tools and `report_usage`.
13. A question from one chat to another is answered with the default role prompts, and nobody types anything into the
    chat that receives it. Seen in terminal sessions, with `reply` allowed for the session.
14. Claude Code with the plugin: after `/compact` a wake-up brings the line, and the chat calls `status`. Seen in a terminal session.

What to try about waking is in [wake.md](wake.md#to-be-tried).
