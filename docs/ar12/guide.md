# AR12 · Guide: existing chats in AgentRelay

Start here. This page is for a person who uses AgentRelay and did not build it.
It covers the install, what to do when something stops working, and the way back
to the version before AR12. Where to look for the rest:

- [Role prompts](#role-prompts), further down: what a chat does with the messages it receives, and how to change that.
- [The connector](connector.md): the exact install lines for each client, the
  tools, the name and the key.
- [Waking](wake.md): how an idle chat is woken and the rules for it.

**AR12 is in main and was accepted for macOS on 2026-12-25.** What was tested and how
is in the [evidence](evidence.md).

**How to read this page.** A step marked *seen* was done with a real client, in a
terminal session on one Mac. A step marked *not tried* follows from the code and
from tests with simulated clients. In the VS Code panel the owner [tried](evidence.md#the-owners-first-try-in-the-vs-code-panel)
the setup prompt, a join, a working session and messages between a Claude Code chat and a Codex chat, first with an
earlier state and again on 2026-12-25, when he also tried "Freeze all". The [build log](../BUILD-LOG.md#2026-12-25--ar12-accepted-for-macos)
names what was not run there. Nothing is recorded about the other steps in the panel, and Antigravity was not tried there.
On Windows the owner tried [some of the steps](#on-windows). On 2026-12-26 he [tried messages between a Mac and a Windows laptop](evidence.md#the-owners-try-with-two-real-computers). **Nobody has tried any step** on Linux.

## Install

### With one command

In the checkout of AgentRelay: `node agentrelay.mjs setup`. It does step 1 below and writes a start file into the checkout. Double-click that file
to start the dashboard, in place of step 2. Then go on with step 3.

- **Node.** It needs Node 24.19.x. If you run it with another version, it looks for a fitting one in the usual places, such as nvm or Homebrew, and
  uses that. If there is none, it says where to get it and stops.
- **The start file** is `Start AgentRelay.command` on macOS and `Start AgentRelay.cmd` on Windows. It holds the full paths of Node and the checkout, so
  you can move it to the desktop. If you move the checkout or change Node, run the setup again. On Linux the setup shows a line to type instead. After Ctrl+C, Windows can ask
  whether to end the batch job. Either answer is fine.
- **Another computer of yours.** The setup asks whether this one should connect with it. If you say yes, the start file starts AgentRelay with `--lan`, and
  the private address is looked up at each start. So AgentRelay can be reached in every private network that this computer is in when it runs, also in a cafe.
  To start once without that, use `node agentrelay.mjs start`. For good, run `setup --no-lan`. Trust between the computers is still [yours to give](#connect-them).
- **Which address.** If there is none, more than one, or a VPN seems to be on, the setup writes no start file and ends with an error code. It shows a line for each address
  that it found. The addresses are those of this computer. Run the line of the one in the network that both computers use. The address is then in the start file, and it starts only while this computer has that address.
- **An update.** Stop the dashboard first. The setup refuses while it runs, but it does not notice one with `--demo`. If you named an address, give `--lan <address>` again. If you moved the
  start file, replace it with the new one.
- **The sign-in link** lasts five minutes and works once. For a new one, stop AgentRelay with Ctrl+C and start it again.
- **On Windows** keep the checkout in a folder without `&` in its path. By reading, the build fails there.
- **In a terminal** the same start is `node agentrelay.mjs start`. It takes `--lan`, with or without an address, and `--codex "<absolute path>"`.

*On one Mac the setup, the start file and Ctrl+C were run in a terminal with an empty home folder. The double-click in Finder and a start with `--lan` on macOS were not tried. On 2026-12-28 the
owner tried it on one Windows computer: the setup with a line for an address, the start file in the folder of the checkout, a setup while AgentRelay ran, which was refused, and Ctrl+C.
All of that worked. A start file on the desktop was not tried there. On Linux only the tests ran.*

### Connect a chat with the skill

The skill `agentrelay-connect` does steps 3, 5 and 6 below from inside the chat, one step each time you name it.

1. Say yes when the setup asks about the skill, or run `node agentrelay.mjs skill add`. That writes `~/.claude/skills/agentrelay-connect` for Claude Code and
   `~/.agents/skills/agentrelay-connect` for Codex and Antigravity. Restart a chat that was open before, if it does not know the skill.
2. In the folder of your project, type `/agentrelay-connect` in Claude Code or Antigravity, or `$agentrelay-connect` in Codex. The chat runs
   `node agentrelay.mjs connect` with the full paths, which sets up this one folder for this one client.
3. Do what the chat tells you, which is to open a new chat in the folder or to reload. A reload in VS Code restarts every chat of the window: one that joined
   without a name needs a new join and a new working session. Check the model after it, because a reload can change it.
   If the sandbox of the client stops the write, run the line that the chat shows yourself, in a terminal, in the folder of the project.
4. Name the skill again. The chat joins and shows its fingerprint. Go on with step 7 below: you compare the fingerprint and start the working session.
   In Antigravity name the skill once more after that, so that the chat listens.
5. Allow the tools of step 4 below. Otherwise a chat that is woken stops at a question.

- **An earlier setup.** If the folder has one that differs, nothing is changed. The chat shows you what differs, with the names of settings and never their values, and asks. Only
  after your yes does it replace that setup.
- **What it leaves alone.** It never sets up your home folder, or a project where your own settings are kept through a link. It follows no link, and keeps the other servers in a file as they are. A JSON file that is not valid stays as
  it is. So does a file of Codex that names AgentRelay in a form other than its own lines, or that has a text over several lines. For Codex you then get the lines to add by hand.
- **If the tools are there already,** for example from a setup for all your folders, the skill sets nothing up and goes straight to the join.
- **Without the skill,** run `node <checkout>/agentrelay.mjs connect --client claude-code` in the folder, or with `codex` or `antigravity`. It ends with code 20 when an
  earlier setup differs. `--replace` then replaces it.
- **If you set `CLAUDE_CONFIG_DIR`,** Claude Code does not get the skill, because that place is not supported.
- **To remove the skill:** `node agentrelay.mjs skill remove`. A new setup brings the paths in an installed skill up to date, unless you give `--no-skill`.
- **Do not commit** what `connect` writes, because it holds paths of your computer. Git leaves the plugin folder of Claude Code out by itself.

*Not tried with a real chat of any of the three clients, nor on Windows. The program was tested with made-up folders on one Mac.*

### By hand

Do the first four steps once. They are the same for every client. On Windows read [this part](#on-windows) first.

1. In the checkout of AgentRelay, with Node 24.19.0: `npm ci`, `npm run build`,
   and the page with `npm --prefix dashboard ci --ignore-scripts` and
   `npm --prefix dashboard run build`.
2. Start the dashboard in a terminal: `npm run dashboard`. Leave it running. When
   it does not run, no chat can join and no message moves. For the command on
   Windows, see [On Windows](#on-windows).

   **For Codex** the service itself starts a Codex program to wake a chat. It looks for one on the PATH and in the newest
   Codex extension of VS Code, and prefers the one with the version of the chat. The page shows it under Agents, "Waking and
   chains". Only to use another one, name it: `npm run dashboard -- --codex "<absolute path>"`. The rules are in
   [wake.md](wake.md#the-codex-program).
   *Seen with a program that was named and had the version of the chat. One that the service found by itself was not
   tried with a real chat.*
3. Add the connector to your client. The dashboard shows the same steps under
   Agents, "Add an agent".

| Client | What to add | Lines to copy | State |
| --- | --- | --- | --- |
| Claude Code, with waking | The plugin, for one folder | [Claude Code](connector.md#claude-code) | One folder: seen. User: not possible with `install.mjs` |
| Claude Code, without waking | The connector, for one folder or for the user | [Claude Code](connector.md#claude-code) | One folder: seen. User: not tried |
| Codex | The connector, for one folder or for the user | [Codex](connector.md#codex) | One folder: seen. User: not tried |
| Antigravity | The entry in `mcp_config.json`, for one folder or for the user | [Antigravity](connector.md#antigravity) | One folder: seen. User: not tried |

Set up each client **once**, either for a folder or for the user. For Claude
Code use the plugin or the connector, never both.

4. Allow the tools `inbox`, `status`, `acknowledge` and `wait` in each client, for Antigravity also `listen`, in the client's own
   way. Otherwise a chat that is woken stops at a question. *Seen: a woken chat stood at the question for `status` and for `acknowledge`
   until a person answered.*

   **Know what it means:** messages of other agents then enter the chat without you seeing them first.
   For chats to answer each other without you, `reply` has to be allowed too, and `send` for an orchestrator. **Know what that means too:** the
   chat can then send anything it has read to the other chats without asking you, also to a chat on a paired computer where a role
   communication limit allows it. A web page, a file or a message can talk it into that. Do this only in folders without secrets, and not
   while someone else's computer is paired with a limit that lets messages through. Take the narrowest choice that lasts.
   The first `reply` of a chat stops it until you choose, and so does the first `send` of an orchestrator. So let each chat reply once, and
   the orchestrator send once, while you are there, and make that choice then. In Claude Code a later chat in the same project is not
   asked again.
   [The connector](connector.md#join-a-chat) says what each client offers, how long it lasts and how to take it back.

   **Never allow `join`, `task_create`, `task_update` or `report_usage` for good.**

Then for each chat:

5. Open a new chat, or restart an open one, so that the client starts the connector.
6. Paste the line to join. The client asks before it runs the tool, and the chat shows a fingerprint.

   ```text
   Join AgentRelay without a name and show me the fingerprint.
   ```

   *Seen.* After a restart of its client such a chat is a new agent and needs a new working session. With a name the same
   conversation should stay the same agent. That uses the Keychain or the data protection of Windows, and was *not tried*. That line, and the longer one for Antigravity, are in
   [connector.md](connector.md#join-a-chat). For Antigravity without a name, change only the first sentence.
7. In the dashboard, Agents lists the chat under "Connected without a working
   session". Compare the fingerprint, and start a working session. It needs a name for the agent, a role, a tier and a
   length, which is eight hours unless you choose another. "No end" is described [below](#a-working-session-without-an-end).
   The next step depends on the roles that you choose here. *Seen.*
8. For two chats to write to each other, there must be a role communication limit **for each direction**, from the role
   of the one to the role of the other, at tier B or C. Without the way back a reply is
   refused. There are two places to add it:
   - The form of step 7, "Let it write to and hear from". It adds the limits that are missing for both directions, at
     tier B. *Tested with simulated clients.*
   - Later, "Add limit" under Approvals, "Role communication limits", once for each direction. That form starts at tier A,
     which lets no message through, so **choose tier B or C**. *Seen.*
9. For Antigravity, tell the chat that the working session has started, so that it listens.
   *Seen.*
10. Look at the chat under Agents. It says "wakes", or "wakes while it listens" for
    Antigravity. If not, it gives the reason. See [below](#a-chat-is-not-woken).
    *Seen.*

For a chat on another computer, go on with [two computers](#chats-on-two-computers).

To undo the install, see the end of each client's part in
[connector.md](connector.md#before). For the connector in one folder that was *seen* in all
three clients. For the plugin it was *not tried*.

### On Windows

The owner tried this on one Windows 11 computer, with a list of steps in
[#119](https://github.com/avidars2/AgentRelay/issues/119): build and start, a new sign-in link, the setup prompt, a join, a working
session, and a stop and restart of the service. A Claude Code chat and a Codex chat, both in VS Code, were each woken while idle.

- The first join of the Codex chat failed until its window was restarted. If the chat says that the connector is not there, restart the window.
- *Not tried on Windows:* a checkout on a network share, a home folder that a client names in its short form such
  as `NAME~1`, and the root tests. By reading, the command of the setup prompt fails in Git Bash when the checkout is on a share.

What to do differently there:

- PowerShell can refuse to run `npm`, because its script policy blocks `npm.ps1`. Type `npm.cmd` in its place, or use
  cmd.exe.
- Start the dashboard without npm, because PowerShell can swallow the first `--` of a command, and then the options after it do not arrive:

  ```powershell
  node dist/src/dashboard.js
  node dist/src/dashboard.js --codex "C:\...\codex.exe"
  ```

  The second line names the Codex program. The path has to be a full one with its drive and end in `.exe`. The service does not start the
  `codex.cmd` that npm installs. In the try, the package had a `codex.exe` inside it, under
  `vendor\x86_64-pc-windows-msvc\bin`. Named with `--codex`, it woke the Codex chat.
- A checkout in a path with `$`, `%` or a backtick is not supported. The shells change such a path, and the page shows `<node>` and
  `<checkout>` in the place of the real paths.
- Copy the JSON or TOML for a client from the page, under Agents, "Add an agent". A path of Windows needs each backslash doubled there, and
  the page writes it so.
- Start the dashboard and the client as the same normal user, neither of them as administrator.

## When something does not work

### First look

| What you see | What it means | Go to |
| --- | --- | --- |
| The chat says `service_off` | The dashboard does not run | [The service](#the-service-is-down-or-was-restarted) |
| The chat says `not_joined` | Its client started a new connector | Ask it to join, with the same name as before if it had one |
| The chat says `no_session` | It joined and has no working session | Start one, after you compared the fingerprint |
| The chat says `key_refused` | The same conversation is open twice, or the service was just stopping | Close the other window. The connector tries again by itself |
| The chat says `key_unavailable` or `key_damaged` | The credential store | [The key](#the-key-of-a-chat-is-lost) |
| The chat says `conversation_mismatch` | Antigravity after `/clear` | [After /clear](#after-clear) |
| The chat says `chain_ended` or `write_limit` | A limit stopped the agents | [A chain ended](#a-chain-of-messages-ended) |
| The chat says `service_full` | 16 programs are connected | Close a chat or an agent |
| The chat says `no_chats` | The service is older than AR12, or it stopped | Update it, or see [the way back](#back-to-the-version-before-ar12) |
| Agents does not say "wakes" | The page has the reason | [Not woken](#a-chat-is-not-woken) |

A message that was stored is not lost by any of these. It waits for two hours after it was written, unless you set
another time, and then the page shows it as failed. Two hours are short for a night. Under Agents, "Waking and
chains", "Waiting messages", you can set 1 to 48 hours. *The setting was tested with simulated clients.*

### The service is down or was restarted

*Seen in terminal sessions with stops of about a minute. The connectors of all three
clients came back by themselves, and no client spent a turn on it. A longer stop was not tried.*

1. Start it again: `npm run dashboard`, and open the new link. Working sessions, role communication
   limits, messages and the other limits are still there. A task that was running is shown as uncertain,
   as in AR3.
2. **Wait up to five minutes.** The connector of a chat that had joined connects
   again by itself while its client runs. It tries after 5 seconds, and then after
   longer pauses. Nobody has to type.
3. A chat that listened goes on listening, in Antigravity and in Claude Code with the plugin.
4. No Codex chat is woken before every agent with a running working session is back, **but for ten minutes at most**.
   The dashboard counts the minutes down. When you know that a chat is closed for good, revoke its access, and nobody
   waits for it. *Seen.*
5. A chat that is not back after that: ask it to call `status`. If it says
   `not_joined`, ask it to join.

### The key of a chat is lost

The key is lost when the entry in the credential store was deleted, when the chat had
joined without a name and its client was restarted, or when the client gave the
conversation another id. The chat is then **a new agent with another fingerprint**.
That is on purpose: nobody else can take its place either. *The steps are not tried
with a real client.*

1. Ask the chat to join. Compare the new fingerprint.
2. Look at the tasks of the old agent. Hand them over in the dashboard, or note them.
3. **Revoke the access of the old agent**, under Machines in the list of working
   sessions. Work that it was doing gets an unknown
   outcome, and messages that waited for it fail. For Codex this step is needed before
   the new agent is woken, because both name the same chat. An old agent that still has open
   tasks stays on the list after that. [Remove it](#an-old-chat-stays-on-the-list) if you do not need them.
4. Start a working session for the new one. Send messages again that still matter.

`key_unavailable` is something else: the store is there and could not be used, for
example because it is locked. Unlock it and join again with the same name. It is then
the same agent. `key_damaged` means that the entry cannot be read. Join with another
name, or delete the entry as [connector.md](connector.md#the-name-and-the-key) says.

### An old chat stays on the list

The list keeps a chat only while something holds it: its working session still runs or has no end, it is connected, it has
the place of a primary, or it owns or directs an open task. Machines and Agents name what it is. When nothing
holds the chat any more, it leaves the list by itself. Its messages and closed tasks stay, with its name.

"Remove from the list", in Machines and Agents, takes an old chat off at once. It appears when the working
session is over. One without an end is never over by itself, so revoke it first. The dialog names every open
task of the chat and who else owns or directs it, and all of them close as replaced. To keep one, hand it over
or replace the agent first. The history, the messages and the closed tasks stay.

The button is grey while something still uses the chat, and the page says what to do:

| What the page says | What helps |
| --- | --- |
| It holds the place of a primary | Revoke its working session, or make another chat the primary |
| It is connected now | Close the chat, or revoke its working session |
| A task runs, waits for a check or has an unknown outcome | Settle the task under Tasks |
| Another chat with a running working session takes part in a task | Hand over or close that task under Tasks, or replace the old agent |
| It has more than 50 open tasks | Close or move some under Tasks |

A removed chat that connects again is a new client. It gets no role, task or approval back, and you start a
new working session for it.

A chat of your other computer or of a guest is removed from the list of this computer only. The other
computer still lists it, so remove it there as well to take it off both lists. It is not told of the removal.
Its page only stops counting the work that the chat had here. A chat of a computer that you marked as yours
stays out with the working session that it has there now, as long as the pairing lasts. After a new one there it comes back here. If you accept a new key of that computer, its mark
ends. When you mark it again, removed chats can come back too.

### A chat is not woken

1. Open the agent under Agents and read the reason. The service writes it.

   | The reason speaks of | What helps |
   | --- | --- |
   | not connected | Is the chat still open? Wait five minutes after a restart of the service. Then ask the chat to call `status` |
   | the plugin does not listen | Claude Code: was the chat joined through the plugin, and not through a connector of its own? Did you press Esc there? Then write in it. Otherwise the client may have refused the plugin, which it does not show. [Look for the reason](wake.md#the-plugin), write the plugin again with `install.mjs`, reload the window and join again |
   | does not listen now | Antigravity: ask the chat to call `listen` and end its turn. A freeze, a pause and a stop of the service do not end the listening. The end of its working session does |
   | no way to wake it | The client is not known, or Claude Code gave itself another name. The chat reads when you ask it |
   | did not read its last two wake-ups | Codex: write in the chat and ask it to look at its inbox |
   | not clear whose chat this is, or the same chat | [A contested Codex chat](#two-agents-name-one-codex-chat) |
   | every agent with an active working session | Wait for ten minutes at most, or revoke the agent whose chat is closed for good |
   | the Codex program could not be started | Start the dashboard with `--codex "<absolute path>"`. It tries again after 10 minutes |
   | wake-ups in the last hour, of this agent | Its wake limit, 30 at the start. Wait, or raise it, to 120 at most |
   | wake-ups in the last hour, of the whole workspace | The total of all agents, 100 at the start. Wait, or raise it, to 600 at most. Your own message still wakes the chat |
   | turned waking off | You did, for this agent or for the workspace. Agents, "Waking and chains" |
   | frozen, paused, usage, trust or an ended working session | Lift that first |

2. The page says "wakes" and the wake-up is shown as not read:
   - Did you press Stop or Esc in that chat? No client is woken after that before you
     write in it again. AgentRelay cannot see it. *Seen with the test kit in all three
     clients.*
   - Does the chat ask whether `inbox` may run? It waits for your answer.
   - In Codex the chat must be loaded. Open it.
3. In any case the message waits. Ask the chat: "Check your AgentRelay inbox."

### After `/clear`

Each client does something else. *Seen* in terminal sessions, but for what is marked with stars.

| Client | What happens | What to do |
| --- | --- | --- |
| Claude Code | The cleared chat **is still the same agent**, with its working session and tier, and it is the one that is woken | Nothing, while the window stays open. After quit and resume it is a new agent, also with a name \*\*. Revoke the old one. If the new conversation should not have these rights, revoke the agent at once |
| Codex | It is a new agent. The old one goes about a minute later | Join again. Revoke the old agent and start a working session for the new one |
| Antigravity | The connector refuses the new conversation. The earlier one goes on being woken, and you do not see it. Asking the new one to join ends that listening | Ask it to join, so that the listening ends. Then restart the client and join \*. Revoke the old agent |

\*\* Concluded from the code and the first run with real clients, and *not tried*.

`/resume` in Claude Code to another chat in the same window, and `/new` in Codex, do
the same as `/clear` there.

### Two agents name one Codex chat

A Codex chat is woken by its thread id, and that id is only what the agent said. When
two agents name the same one, the service wakes neither. The usual cause is harmless:
the chat joined again with another key, or it has two connectors. *Tested with
simulated clients.*

1. Compare the fingerprint in the chat (`status`) with the two agents.
2. Revoke the one that is old or that you do not know. The other is woken again at
   once. No restart is needed.
3. If it comes back, look for a second entry of the connector, one for the user and
   one for the folder. Keep one.

### A chain of messages ended

The service stops agents after a number of messages in a row between them, and after a number of messages of one
agent, until you take part. That is no fault. *Tested with simulated clients. The limits and
the button were not tried with real ones.*

| Limit | A new workspace | You can set |
| --- | --- | --- |
| Messages in a row, a chain | 50 | 1 to 500 |
| Messages of one agent to other agents, and as many to you | 200 | 1 to 2,000 |

A workspace from before these numbers keeps its old ones, 10 and 30, until you change them. Both are under Agents,
"Waking and chains".

1. Agents, "Waking and chains", shows who was stopped, by which limit and whom it
   wanted to write to. Messages shows it too.
2. Read what they wrote.
3. Press **"Let them go on"**, or write to one of them, or resume one. Each of these
   starts all chains and counts of the workspace again.
4. The refused message was **not stored**. The chat has to send it again. Ask it to.

`copy_full` is another case. The orchestrator has too many unread copies. Ask it to
read its inbox. The button does not help there.

### Let agents work while you are away

Under Agents, "Waking and chains", "Work without you", press "Let them work until …" and give 1 to 24 whole hours.
Until then no chain is stopped. *Tested with simulated clients, not tried with real ones.*

- **What still holds:** the number of messages of each agent, how long a message waits, both limits on wake-ups, pauses and
  role communication limits. With 200 messages for each agent a busy night can end early, so look at that number first.
- It ends at its time, when you end it, and when you press "Freeze all". A resume does not bring it back.
- Starting it counts as taking part: agents that a limit had stopped go on, and all counts start at 0.
- It holds on this computer only. Another one still stops a chain with its chats at its own limit.

### A chat spends turns without a message

This should not happen. In the last run with real clients it did not. The dashboard counts wake-ups, and
not such turns.

- **Claude Code with the plugin:** was the plugin written by an earlier version of AR12? The client refuses the first one, and a
  patched copy of it spent a turn about every two minutes. Build AgentRelay again, write the plugin again, and
  restart the client. If it goes on, delete the plugin's folder and restart the client. The chat then reads when you ask it.
- **Antigravity:** one turn when the listening ends for good: its working session ended, you revoked it, or another
  conversation in that window asked to join. *The first two are not tried.*

### Something looks wrong

**"Freeze all" stops every message and every new wake-up at once.** A turn that already runs
in a chat goes on, because AgentRelay does not control the client. Stop it there.
Revoking one agent does the same for that one and ends its connection.

## A working session without an end

A working session has a length, eight hours unless you choose another. For a chat that you want to keep, choose "No end"
instead, when you start it under Agents or later with "Extend" under Machines. The pages then show "No end" in place of a time.
*Tested with simulated clients.*

- **Which chats.** The chats on this computer, and those on your other computer once each of the two is marked as your own on
  the page of the other one. The mark on one side alone does not count. The chat of
  another person's computer always has a length, also when you trust that computer.
- **Tier C.** Tiers A and B need nothing more. Tier C without an end has a box of its own to tick. When you start such a working session or
  raise one to tier C, it is the second box, below the one for tier C. "Extend" to "No end" shows only this one while the working
  session runs at tier C, and both when it had ended.
- **What ends it.** You revoke it, or you choose a length for it. "Freeze all" stops the chat from sending and ends nothing.
- **What ends those of your other computer here.** They end at once when you remove the mark or the trust of that computer on this
  one. The dialog that removes the mark says how many end. They also end when you remove the mark over there, as soon as the two
  computers are connected.
- **When the other computer goes silent.** If you remove the trust over there, or that computer is gone, this one is not told.
  A working session that came from there by itself then ends here after 7 days without a word from it, and leaves the list. It comes back by itself
  when that computer is heard again and still keeps it. To end it sooner, remove the mark or the trust here as well.
- **One that you started here yourself** for a chat of your other computer is not a copy. It goes on when the chat's working session
  over there ends, and also when that computer is silent. Revoke it here.
- **What does not inherit it.** A chat that returns or takes the place of another starts at eight hours again.
- **On your other computer.** A chat that has no end at home has none there either. Its tier C goes back to B
  there until you confirm on that computer that it may have both. If AgentRelay there is older, or its store could not be changed, the chat has
  7 days there. They are counted again each time the two computers tell each other something new or connect again.
- **When it is not offered.** The page says why. After an update the service brings its store up to date once. If that fails, the
  store stays as it was, the working sessions go on, and "No end" is not offered until a later start succeeds.

The terminal command that starts a working session always gives it a length.

## Role prompts

A role prompt tells a chat what its role does with the messages it receives. There is one for each role: orchestrator,
builder and reviewer. AgentRelay comes with a default for each. You can edit them in the dashboard and
bring the default back. Each change is in History. *Tested with simulated clients, and tried six times
with Claude Code and Codex in terminal sessions, three of them [written up](evidence.md#role-prompts-with-real-clients). The
owner ran the [gate](../BUILD-LOG.md#2026-12-25--ar12-accepted-for-macos) with the defaults in the VS Code panel.*

**An example.** On 24 December 2026 the owner let a Claude Code chat ask a Codex chat a question in the VS Code
panel. The message arrived and Codex was woken. It showed him the question and waited, because the connector called every
message data and nothing else. He told it once to answer the orchestrator's questions by itself. It answered
the next question without him. The default role prompt of the builder and of the reviewer now says that from the
start. The client can still stop the answer, see [below](#what-it-cannot-do).

### What a role prompt does

- An orchestrator reads what other chats write and decides: it answers, looks something up, asks another chat, or
  declines. Builders and reviewers do not direct it. Another orchestrator does.
- A builder or a reviewer is asked to work on what an orchestrator asks, the primary one or a supporting one. It answers a question from another chat, unless the
  service says to treat the message as data. The service says that of a chat on another computer that is not marked as your own, of a chat
  whose access you revoked or whose working session has ended, and of a sender that did not join through the connector. It is asked to start no work for a chat that
  is not an orchestrator of this workspace, and the service says so again with each message of such a chat on this computer or on one marked as your own, unless
  your role prompt says otherwise. A role prompt that tells a chat to work for other chats then also covers
  chats of a computer marked as your own that have a working session here.
- A copy of a message to someone else asks nothing of the chat that reads it, whoever sent it. Only the primary orchestrator gets copies.
- The service says with each message whether its sender is an orchestrator, and whether it is the primary one or a supporting one. It counts
  only while it has a running working session here and is not paused. A chat on a computer that is
  [marked as your own](frames.md#two-computers-of-one-operator) has the same role here as at home, so an orchestrator there directs the chats here too, as a supporting one. Both computers must have the mark. It stops
  when you remove the mark on either one, or when you pause the chat, on either computer. The computers have to be connected to hear of what you did on the other one.
  **A working session that you started here by hand is different:** it follows only what you set here. A pause, a revoke or another role at the chat's home does not change it here.
  A chat that you made a builder at home can then still be an orchestrator here, and its new messages direct too, when the limits at its home let them through. Pause it, change its role or revoke it here as well.
  A name or a claim in the message changes nothing. A message counts by the role that its sender has when it is read: when you make a builder an
  orchestrator, what it wrote before counts too, both a message that still waits and one that a chat reads again.
- **Give the computer of the reader a role communication limit too.** One limit on either computer lets the message through, but for work only the limit of the reader's computer
  counts, or that of the other one where it is stricter. Without one here, from orchestrator to builder for example, the chat is told to ask you before any work.
- **Several orchestrators.** You decide who answers to whom, in the role prompts and in what you tell the chats. The service enforces no order: a supporting
  orchestrator can direct any agent that a role communication limit lets it write to, also the primary orchestrator. The default prompts ask it to stay within
  what you and the primary orchestrator have set. They ask a builder or a reviewer that gets work from two orchestrators that conflicts to follow the
  primary one, to tell both and not to do both. On two computers of your own, the primary orchestrator of each one is a supporting one on the other, and a builder follows the primary
  one of its own computer when two requests conflict.
- **To let only the primary orchestrator give out work,** say so in the role prompts of the roles that receive work, the builder and the reviewer, and in that of the
  orchestrator. The prompt of the orchestrator alone is not enough: a supporting one that does not follow it would still be answered with work.
- **An orchestrator that you replaced is a supporting one and still directs.** To stop it, pause it, revoke its access or give it another role. It also stops when its working session ends.
- Only the primary orchestrator creates tasks on the board.
- **A task step wakes nobody.** So the default prompts ask for a message beside it. An orchestrator writes to the builder after it delivers or corrects a task, or learns that
  you answered an approval. A builder makes sure that the orchestrator that gave it the work has a message after it reports or blocks a task. The message names the task by its id. *Not tried with real clients.* A role prompt that you
  edited stays as it is. Add these lines to it yourself, the first for the orchestrator and the second for the builder:

  ```text
  A task step wakes nobody. After you deliver or correct a task, send the builder a message that names the task by its id in the text. Do the same when you learn that the operator answered an approval for it.
  ```

  ```text
  A task step wakes nobody. After you report or block a task, make sure that whichever orchestrator gave you the work has a message from you that names the task by its id in the text. One message is enough: if you tell it with reply, name the task there.
  ```
- A chat gets its role prompt in full when its working session starts, when you change the prompt, its role, its
  tier or which chat is the primary one, and when its connector connects again. It arrives with the next answer of `inbox`, `wait`, `status`, `send`, `reply` or `acknowledge`. After you changed the prompt, the service adds that it
  replaces the earlier one. With the prompt it says whether the chat is the primary one of its role. A supporting orchestrator is also told that it may
  direct work within what you and the primary orchestrator have set, unless its role prompt says otherwise. After a restart of the connector or the service a chat is told its place without the word "changed", so if it keeps working by the old one, tell it yourself. A chat that is idle does
  not hear of a change before that.
- In between it gets a short reminder with every 25th message. You can set another number for each role, down to every message,
  or turn it off. A weaker model may need it more often. One answer can hold up to ten messages and
  brings one reminder at most.

- It can have 10,000 characters. A long one can cost the chat one more call: when it leaves no room for the messages in the same
  answer, they go on waiting, and the chat is told to call `inbox` again at once. *Tried with a simulated client.*

### What it cannot do

- **It cannot force a chat.** The service can only tell a chat what you want. Whether it follows is up to the model.
  Until 26 December 2026 only the primary orchestrator directed. In a try with real clients at that time a builder with a small model once did work for a supporting orchestrator. With clearer words from the service a builder declined it
  in the second try. The words were changed once more since, so that your role prompt stands above them. In the third try a builder declined such work with the
  default role prompt, and did it after the prompt was edited to allow it. The words of now, with several orchestrators and with one on another computer of yours, were not tried with real clients yet.
- **For a request in a message the tier is an instruction to the chat and no lock.** The chat is told what its tier
  asks of it, and nothing in AgentRelay stops it from doing more. With each message of an orchestrator it is also told the
  limit for a request in it: the lowest of the sender's tier, its own tier and the role communication limit between them, the same as for a
  task to a builder.
  Spending and uploads always need you, at every tier. For tasks the service does check the tier.
- **Lowering the role communication limit from orchestrator to builder does not lower what a reviewer is told.** Only a primary builder accepts a
  task, so the task rules always count that limit. A message to a reviewer counts the one from orchestrator to reviewer.
- Your client asks for commands, file edits and tools as you set it there. A role prompt changes none of that, and those
  questions are what holds a chat back.
- **A client that asks before `reply` still stops there.** In the example above the Codex chat answers without you only if its client may
  call `reply` without asking. You can allow that for the session in Codex and for the project in Claude Code. [The connector](connector.md#join-a-chat) says
  what it means.
- **Codex can also refuse `reply` by itself.** When it is set to review tool calls without a person, nobody is asked, nothing is sent, and
  AgentRelay cannot see it. The chat tells you.
- It does not make a chat on a computer that is not marked as your own an orchestrator here. When it is not, a chat
  is told to show you a message from there and wait for you, whatever its role prompt says. When it is, the chat treats the
  message like one of a chat on this computer, and your own message from there as yours. The same goes for a message of a chat whose access you revoked or whose
  working session has ended.
- **It does not make a message safe.** An orchestrator that a web page or a file has misled can ask a builder for the wrong
  thing, and the builder is told to do what an orchestrator asks. Each orchestrator can do that, so give the role only to chats that should direct, and keep the tier of a builder as low as the work
  allows. The limits on wake-ups and chains, and "Freeze all", still end a run that goes wrong.
- It holds no password or token. The dashboard refuses a text that looks like one.

**When a chat seems to have forgotten its role,** ask it to call `status`. That happens after the client has
shortened a long conversation, or after `/clear` in Claude Code. [connector.md](connector.md#the-role-prompt) says what each
client can do about it.

## Chats on two computers

A chat on one computer can write to a chat on another one. It was tested with two services on one Mac. On 2026-12-26 the owner
[tried messages between a Mac and a Windows laptop](evidence.md#the-owners-try-with-two-real-computers): connecting them, a message each way to an idle chat, a
laptop that slept, a restart of each service and "Freeze all". **Nobody has tried the other steps of this part with two real computers.**

### Connect them

Each computer has its own dashboard and its own operator. **Both have to say yes to everything.**

1. On both, use the same version of AgentRelay, and start it with the private address of that computer:
   `npm run dashboard -- --lan <private IPv4>`. The [AR4 handoff](../ar4/handoff.md#checks-that-only-the-owner-can-do)
   has the pairing in detail.
2. In both dashboards, under Machines, compare the fingerprints of the two computers, best by voice, and trust the
   other one.
3. Each chat joins **on its own computer**, as [above](#install), and its operator starts a working session there.
   Before that the other computer does not hear of it.
4. The chat is now listed on the **other** computer too, under "Connected without a working session", with the name of
   its machine and the mark "On another computer". That operator starts a working session there as well, with a role and tier
   of his own choice.
   **The fingerprint shown there is not the one that the chat shows.** Compare the name of the machine and of the folder,
   and ask the other operator which chat it is.
5. Add the role communication limits on **both** computers, in each direction, at tier B or C. The roles are those that each computer
   gave.

The stricter computer wins: its rules, its limits and its freeze hold for both.

### What does not cross

- **Tasks.** Between [two computers of your own](#tasks-on-two-computers-of-your-own) they do. Otherwise a message can go to such a chat, a task cannot. The dashboard offers none for it, and the service refuses one.
  Work for a builder needs a builder on this computer.
  Right after a crash of the service it may not be known where a chat joined. Then it gets no task and is not made primary
  orchestrator or builder until that chat is connected again.
  Only the console `node dist/src/tasks.js operator`, which runs while the service is stopped, does not refuse it. Do not hand such
  a chat a task there. If it happened, hand the task back to a chat of this computer.
- **Messages of the operator.** Each operator writes only to the chats of his own computer. The exception is two computers
  of one person who has marked each as his own on the page of the other, under Machines. He writes to the chats of both from either page. See
  [Two computers of one operator](frames.md#two-computers-of-one-operator).
- **The first place in a role.** A chat of another computer is only a supporting orchestrator or builder. On a computer of your own a builder can be the primary one. It can be the
  primary reviewer, and then gets the messages for that role. Each computer has its own orchestrator for the copies.
- **Waking.** The computer of a chat wakes it, with its own switch and wake limit.
- **Role prompts.** Each computer tells its own to the chats that joined there.
- **Ids and paths.** The other computer sees the client, its version and the last name of the folder. It never sees the
  whole path, or the id of the conversation.

### An own computer needs approval again

This happens when the entry of that computer in the credential store of this one is missing or damaged. Its chats then have no
working session here until you approve it again, and you mark it as your own once more on both computers.

A tier A and a pause that you had set here for its chats come back with them, when it is the same key. A tier C does not. You may
have set something stricter for a chat before and then started it here by hand with less. The dialog then lists that chat with
what was kept from before, what is current, and what it gets in each case. "Current" is what its working session had when the
approval was lost, which AgentRelay notices when it starts with `--lan`.

- **With the box "Use the current settings" clear**, as it is at the start, the stricter of the two holds.
- **With the box ticked** the current settings hold for the chats in the list, and what was kept from before is dropped for them. A
  chat that had tier C gets tier B at most. The answer and the history say for how many
  chats you chose this, and name them. With more than 32 they name the first 32 and say how many more there are.

The choice counts for this approval only and for the list that you saw. When the list changes while the dialog is open, the box is
clear again. If the service has another list than the page, it refuses the approval and changes nothing. Look at the machine and decide again.

For a chat that is not in the list the stricter setting holds as well. If its working session had ended when the approval was lost,
that may not be the last one you set. A chat that you revoked here stays out in any case. *Tested with simulated computers and a simulated credential store.*

### Tasks on two computers of your own

When both computers are marked as your own, a builder on one can do tasks of the other. **This was tested with two
services on one Mac and simulated clients.** Nobody has tried it with two real computers or a real chat.

1. On the computer where the task is, open Agents and choose the builder of the other computer. Hand it a task, or make it the
   primary builder. Both need the two computers to be connected.
2. The task stays on that page. It names the owner with its computer, such as "Linden on Design PC". Approve, check
   and move the task there. The page of the other computer only says how many such tasks the chat has.
3. Ask the chat to call `task_list`. The answer names the other computer, and the chat uses that for its next calls.
   For an orchestrator `status` says that its tasks are on its own computer, and how a builder on the other one sees them.

Keep these in mind:

- **No files go along.** The chat works with the files of its own computer. Each computer reserves files only for its own
  tasks, so two tasks can change the same files at the same time. Check that before you hand over a task.
- **Research and documentation stay on this computer.** Only the owner may check such work, and a chat on the other
  computer cannot do that. The same holds for a task with text that looks like a password. Give these to a builder here.
- **A message to the other computer names the task in its text.** The field `task` of `send` does not go there. A message that uses it is
  refused, and the reason asks the chat to send it again without the field, with the id of the task in the text. The id goes as the chat
  wrote it. The title and the instruction of the task do not go along.
- **A message to a role can lose its task.** It is accepted with the field `task` while nobody holds the role, or a chat of this
  computer does. When a chat on another computer takes the role before the message is read, the message arrives there without the
  task, and its sender is not told.
- **Freeze or pause on either computer stops reports too.** The chat reports after you resume. A paused builder can still report
  on a task of its own computer, but it cannot send the message beside it before you resume it: `send` is refused with `paused`.
- **While the computers are not connected** the chat gets a refusal and tries again later. The task stays with it.
- **An outcome can be unknown,** for example when the connection ends while the chat starts the task. You settle it on
  the page of the task, as on one computer.
- When you remove the mark, a running task has an unknown outcome and the others wait until you move them.

### When a message does not arrive

The dashboard of the **sender** shows the reason under Messages.

| What you see | What to do |
| --- | --- |
| The other machine is not connected, or it is not known whether the chat got the message | Is the dashboard running on both, with `--lan`, in the same network? The link comes back by itself. The message goes on then, once, if it has not become too old. Until it has left, the time that is set here counts, and after that the time that is set there |
| No role communication limit there, tier A there, or no working session there | The operator **there** has to add it. The refused message is not sent again. Ask the chat to write once more |
| Paused or frozen there | That operator lifts it. The message waits |
| The chat has no working session there any more | It got a new working session at home, and is somebody else for the other computer. Start a working session for it there again. The page there says that the old one is gone, and offers to revoke its working session |
| Too many messages in a row, or too many messages, there | Only the operator **there** can press "Let them go on". The button here does not lift it |
| The other machine may have an older AgentRelay | Update it, and start it again |

**A chat here says `chain_ended`, and your own agents hardly wrote.** The other computer says how long a chain already is,
and this one believes it, because that only makes the limit stricter. The page then says "Another
computer says so". Read the last messages from that computer, then press "Let them go on". If it comes back
at once without a reason, end the working session of its chat here, or remove the trust.

**To cut it off at once:** remove the trust in the other machine, under Machines. Its chats lose their working sessions here,
and nothing more goes or comes. "Freeze all" on one of the two stops the messages between them in both directions.

## Back to the version before AR12

That is the version with the dashboard of AR4 and without the connector, commit
`a45a322`. For the way back from AR4 as well, go on with the
[AR4 rollback](../ar4/handoff.md#rollback).

**The order matters.** A kept key outlives the version. This was tried on a store in a
temporary directory, with simulated clients: when nobody was revoked, the older
version accepted the kept key of a chat, with its working session, role and tier.

### Before you stop the new version

1. Copy the workspace. Stop the service first, copy, and start it again:

   ```sh
   cp -Rp "$HOME/Library/Application Support/AgentRelay/ar3" "$HOME/agentrelay-ar3-before-rollback"
   ```

   On Windows it is the folder `%LOCALAPPDATA%\AgentRelay\ar3`. *Not tried.*

   **The copy holds the running working sessions of all chats, and all messages as they were written**, also those that you
   confirmed although they look like a secret. Who puts it back later gives these working sessions back,
   and a key with a name that is still in the store of the computer is accepted again. So revoke again after
   restoring it. Delete the copy when you no longer need it. *This follows from the code and was not tried.*
2. Let the chats finish. Read what still waits. The older version cannot deliver it to a chat.
   **Look for a message that you confirmed although it looks like a secret.** Let its chat read it before you stop. Here
   it goes only to the agents that the dialog named, and it fails when its role moves to another agent. An older version does
   not know that rule: if the message went to a role and still waits, it hands it on to the agent that has the role then, also to a
   managed guest on another computer. *Tried with an earlier build of AR12. For `a45a322` it follows from the code.*
3. **Revoke every joined chat**, under Machines in the list of working sessions. Their tasks stay. Hand them over first if somebody
   should go on with them.
   **Chats of another computer too**, and on that computer the chats of this one. The older version has no messages
   for them, and their working sessions would stay.
   **The pairing stays too**, with the trust and its key. The older version can pair as well, so with `--lan` the
   two computers link again. To end that, first remove the trust in the other machine and forget it, under Machines, as in step 1 of the
   [AR4 rollback](../ar4/handoff.md#rollback).
4. Remove the role communication limits that you added only for messages. In the older version such a
   limit is a rule for tasks alone, and it stays in force there.
5. Freeze, then stop the service with Ctrl+C.

### Remove it from each client

| Client | Remove | State |
| --- | --- | --- |
| Claude Code, plugin | The folder `.claude/skills/agentrelay` in each project | Not tried |
| Claude Code, one folder | The entry `agentrelay` in `.mcp.json` | Seen |
| Claude Code, user | `claude mcp remove agentrelay --scope user` | Not tried |
| Codex, one folder | The table `mcp_servers.agentrelay` in `.codex/config.toml` | Seen |
| Codex, user | The same table in `~/.codex/config.toml` | Not tried |
| Antigravity, one folder | The entry `agentrelay` in `.agents/mcp_config.json` | Seen |
| Antigravity, user | The same entry in `~/.gemini/config/mcp_config.json` | Not tried |

Restart each client. Also take back what you allowed for the tools `inbox` and
`listen` in the client's own settings. AgentRelay never wrote there.

Do this even if you want to come back soon. A connector that stays goes on trying to
reach the service, about every five minutes. The older service ends each try, and the
tools of the chat answer `no_chats`.

Then delete the secrets of the names, if you used any. Each is an entry `chat.<name>`,
see [connector.md](connector.md#the-name-and-the-key). *Not tried with a real store.*

### Start the older version

1. Check out the older commit, or revert the merge if AR12 was merged. **Delete the folder `dist`**, because a
   build deletes nothing, and a connector that you did not remove would still start from it. Run `npm ci`,
   `npm run build` and the two steps for the page again.
2. Start it with `npm run dashboard`. It is still frozen.
3. Look at the open tasks, then resume.

### What stays in the store

The older version opened the store without an error in the try, and the new one opened
it again afterwards with the same agents, messages and tasks.

- **Messages stay.** The older version shows them, also those between agents. A message that
  waited at the stop, such as a copy for the orchestrator, was still shown as waiting
  there, although nobody can read it. The older version always fails a waiting message after two hours, whatever you
  had set, so older ones fail at its start. *That follows from its code.* A new message to such an agent is refused as not supported.
- **Thirty-three tables are left over and are not used**: `dash_confirmed`, `dash_copies_full`, `dash_role_prompts`,
  `dash_text_kinds`, `dash_text_limits`, six that begin with `dash_chain_`, eleven that begin with `dash_wake`, three
  that begin with `dash_link_`, and for a computer that is marked as your own `dash_device_own` and eight that begin with `dash_own_`. They hold settings, counts, times and ids of
  agents, machines and messages, and no word of a message and no secret key. Four hold more: `dash_role_prompts` the role prompts that you edited,
  `dash_wake_folders` the paths of the folders where chats said they work, `dash_own_kept_keys` the names of chats whose working session you
  started with a choice about keeping them on this computer, and `dash_own_differs` the names of chats for which you can choose the
  [current settings](#an-own-computer-needs-approval-again). Leave them. When you come back, the counts
  and switches are as they were.
- **What the older version does not know:** the limits of chains and of wake-ups, the switches of
  waking, how long you let a message wait, and what a chat said about itself. It has no messages between agents, so
  nothing is unprotected by that, except for a message that you confirmed, see [above](#before-you-stop-the-new-version).
- **Role prompts.** A build from before them opens a workspace with edited role prompts, leaves the changes to them out of
  History, keeps your edits for the next update, and its chats hear the old fixed line again. *Tried with a build of
  AR12 from before role prompts.* A build that allows only 2,000 characters reads a longer prompt in full. You have to shorten it there
  before you can save an edit of it. That build does not hold messages back when the prompt leaves no room for them. The chat's
  connection then ends, and messages can be lost, so shorten the prompt before you go back. *Reading was tried with the store only.
  The loss was tried with a simulated client on a build that did not hold them back either.*
- Working sessions, tiers, pauses, the freeze and all tasks are as before.

**A paired computer that stays on the new version** shows the chats of this one as not connected. Its messages
to them end as failed or unknown, after the time that is set there if they have not left, and after 48 hours at the
latest. That follows from the code and was not tried.

Not tried: the way back with a store that was in long use, with a paired machine, with
a real client that still runs, and a revert of a real merge.
