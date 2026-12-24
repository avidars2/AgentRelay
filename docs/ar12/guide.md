# AR12 · Guide: existing chats in AgentRelay

Start here. This page is for a person who uses AgentRelay and did not build it.
It covers the install, what to do when something stops working, and the way back
to the version before AR12. The details are in two other pages:

- [The connector](connector.md): the exact install lines for each client, the
  tools, the name and the key.
- [Waking](wake.md): how an idle chat is woken and the rules for it.

**AR12 is on the branch `epic/ar12` and is not accepted.** What was tested and how
is in the [evidence](evidence.md).

**How to read this page.** A step marked *seen* was done with a real client, in a
terminal session on one Mac. A step marked *not tried* follows from the code and
from tests with simulated clients. **Nobody has tried any step of this page in the
VS Code panel**, on Windows or on Linux.

## Install

Do the first three steps once. They are the same for every client.

1. In the checkout of AgentRelay, with Node 24.19.0: `npm ci`, `npm run build`,
   and the page with `npm --prefix dashboard ci --ignore-scripts` and
   `npm --prefix dashboard run build`.
2. Start the dashboard in a terminal: `npm run dashboard`. Leave it running. When
   it does not run, no chat can join and no text moves.
3. Add the connector to your client. The dashboard shows the same steps under
   Agents, "Add an agent".

| Client | What to add | Lines to copy | State |
| --- | --- | --- | --- |
| Claude Code, with waking | The plugin, for one folder | [Claude Code](connector.md#claude-code) | Not tried |
| Claude Code, without waking | The connector, for one folder or for the user | [Claude Code](connector.md#claude-code) | One folder: seen. User: not tried |
| Codex | The connector, for one folder or for the user | [Codex](connector.md#codex) | One folder: seen. User: not tried |
| Antigravity | The entry in `mcp_config.json`, for one folder or for the user | [Antigravity](connector.md#antigravity) | One folder: seen. User: not tried |

Set up each client **once**, either for a folder or for the user. For Claude
Code use the plugin or the connector, never both.

Then for each chat:

4. Open a new chat, or restart an open one, so that the client starts the connector.
5. Paste the [line to join](connector.md#join-a-chat). The client asks before it
   runs the tool. The chat shows a fingerprint. *Seen, without a name.* A join with
   a name uses the Keychain or the data protection of Windows. *Not tried.*
6. In the dashboard, Agents lists the chat under "Connected without a working
   session". Compare the fingerprint, and start a session with a role, a tier and a
   length. *Seen.*
7. For two chats to write to each other, add a route **in each direction** at tier B
   or C, under Approvals, "Limits between roles". Without the way back a reply is
   refused. *Seen.*
8. For Antigravity, tell the chat that the session has started, so that it listens.
   *Seen.*
9. Look at the chat under Agents. It says "wakes", or "wakes while it listens" for
   Antigravity. If not, it gives the reason. See [below](#a-chat-is-not-woken).
   *Not tried.*

To undo the install, see the end of each client's part in
[connector.md](connector.md#before). For one folder that was *seen* in all three
clients.

## When something does not work

### First look

| What you see | What it means | Go to |
| --- | --- | --- |
| The chat says `service_off` | The dashboard does not run | [The service](#the-service-is-down-or-was-restarted) |
| The chat says `not_joined` | Its client started a new connector | Ask it to join, with the same name as before if it had one |
| The chat says `no_session` | It joined and has no session | Start one, after you compared the fingerprint |
| The chat says `key_refused` | The same conversation is open twice, or the service was just stopping | Close the other window. The connector tries again by itself |
| The chat says `key_unavailable` or `key_damaged` | The credential store | [The key](#the-key-of-a-chat-is-lost) |
| The chat says `conversation_mismatch` | Antigravity after `/clear` | [After /clear](#after-clear) |
| The chat says `chain_ended` or `write_limit` | A limit stopped the agents | [A chain ended](#a-chain-of-texts-ended) |
| The chat says `service_full` | 16 programs are connected | Close a chat or an agent |
| The chat says `no_chats` | The service is older than AR12, or it stopped | Update it, or see [the way back](#back-to-the-version-before-ar12) |
| Agents does not say "wakes" | The page has the reason | [Not woken](#a-chat-is-not-woken) |

A text is not lost by any of these. It waits for two hours after it was written, and
then the page shows it as failed. That is short for a night.

### The service is down or was restarted

*Tested with simulated clients. Not tried with a real one.*

1. Start it again: `npm run dashboard`, and open the new link. Sessions, routes,
   texts and limits are still there. A task that was running is shown as uncertain,
   as in AR3.
2. **Wait up to five minutes.** The connector of a chat that had joined connects
   again by itself while its client runs. It tries after 5 seconds, and then after
   longer pauses. Nobody has to type.
3. **Antigravity** has to be asked to listen again. Claude Code with the plugin
   listens again by itself.
4. No Codex chat is woken before every agent with a running session is back. One chat
   that you closed for good holds all of them up. Revoke its access.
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
   outcome, and texts that waited for it fail. For Codex this step is needed before
   the new agent is woken, because both name the same chat.
4. Start a session for the new one. Send texts again that still matter.

`key_unavailable` is something else: the store is there and could not be used, for
example because it is locked. Unlock it and join again with the same name. It is then
the same agent. `key_damaged` means that the entry cannot be read. Join with another
name, or delete the entry as [connector.md](connector.md#the-name-and-the-key) says.

### A chat is not woken

1. Open the agent under Agents and read the reason. The service writes it.

   | The reason speaks of | What helps |
   | --- | --- |
   | not connected | Is the chat still open? Wait five minutes after a restart of the service. Then ask the chat to call `status` |
   | the plugin does not listen | Claude Code: was the chat joined through the plugin, and not through a connector of its own? Reload the window and join again |
   | does not listen now | Antigravity: ask the chat to call `listen` and end its turn |
   | no way to wake it | The client is not known, or Claude Code gave itself another name. The chat reads when you ask it |
   | did not read its last two wakes | Codex: write in the chat and ask it to look at its inbox |
   | not clear whose chat this is, or the same chat | [A contested Codex chat](#two-agents-name-one-codex-chat) |
   | every agent with a running session | Wait, or revoke the agent whose chat is closed for good |
   | the Codex program could not be started | Start the dashboard with `--codex "<absolute path>"`. It tries again after 10 minutes |
   | wakes in the last hour | The limit. Wait, or raise it for this agent, to 60 at most |
   | turned waking off | You did, for this agent or for the workspace. Agents, "Waking and chains" |
   | frozen, paused, usage, trust or an ended session | Lift that first |

2. The page says "wakes" and the wake is shown as not read:
   - Did you press Stop or Esc in that chat? No client is woken after that before you
     write in it again. AgentRelay cannot see it. *Seen with the test kit in all three
     clients.*
   - Does the chat ask whether `inbox` may run? It waits for your answer.
   - In Codex the chat must be loaded. Open it.
3. In any case the text waits. Ask the chat: "Check your AgentRelay inbox."

### After `/clear`

Each client does something else. The ids were *seen* in terminal sessions. What
the built connector does then is *not tried* for the two lines marked with a star.

| Client | What happens | What to do |
| --- | --- | --- |
| Claude Code | The cleared chat **is still the same agent**, with its session and tier, and it is the one that is woken | Nothing. If the new conversation should not have these rights, revoke the agent |
| Codex | It is a new agent. The old one goes about a minute later | Join again. Revoke the old agent and start a session for the new one |
| Antigravity | The connector refuses the new conversation. The earlier one goes on being woken, and you do not see it. Asking the new one to join ends that listening * | Ask it to join, so that the listening ends. Then restart the client and join *. Revoke the old agent |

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

### A chain of texts ended

After 10 texts in a row between agents, or 30 of one agent, the service stops them
until you take part. That is no fault. *Tested with simulated clients. The limits and
the button were not tried with real ones.*

1. Agents, "Waking and chains", shows who was stopped, by which limit and whom it
   wanted to write to. Messages shows it too.
2. Read what they wrote.
3. Press **"Let them go on"**, or write to one of them, or resume one. Each of these
   starts all chains and counts of the workspace again.
4. The refused text was **not stored**. The chat has to send it again. Ask it to.

`copy_full` is another case. The orchestrator has too many unread copies. Ask it to
read its inbox. The button does not help there.

### Something looks wrong

**"Freeze all" stops every text and every new wake at once.** A turn that already runs
in a chat goes on, because AgentRelay does not control the client. Stop it there.
Revoking one agent does the same for that one and ends its connection.

## Back to the version before AR12

That is the version with the dashboard of AR4 and without the connector, commit
`a45a322`. For the way back from AR4 as well, go on with the
[AR4 rollback](../ar4/handoff.md#rollback).

**The order matters.** A kept key outlives the version. This was tried on a store in a
temporary directory, with simulated clients: when nobody was revoked, the older
version accepted the kept key of a chat, with its session, role and tier.

### Before you stop the new version

1. Copy the workspace. Stop the service first, copy, and start it again:

   ```sh
   cp -Rp "$HOME/Library/Application Support/AgentRelay/ar3" "$HOME/agentrelay-ar3-before-rollback"
   ```

   On Windows it is the folder `%LOCALAPPDATA%\AgentRelay\ar3`. *Not tried.*
2. Let the chats finish. Read what still waits. The older version cannot deliver it.
3. **Revoke every joined chat**, under Machines in the list of working sessions. Their tasks stay. Hand them over first if somebody
   should go on with them.
4. Remove the routes that you added only for text. In the older version a route is a
   rule for tasks alone, and it stays in force there.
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

1. Check out the older commit, or revert the merge if AR12 was merged. Run `npm ci`,
   `npm run build` and the two steps for the page again.
2. Start it with `npm run dashboard`. It is still frozen.
3. Look at the open tasks, then resume.

### What stays in the store

The older version opened the store without an error in the try, and the new one opened
it again afterwards with the same agents, texts and tasks.

- **Texts stay.** The older version shows them, also those between agents. A text that
  waited at the stop, such as a copy for the orchestrator, was still shown as waiting
  there, although nobody can read it. Whether it fails after two hours was not tried. A new text to such an agent is refused as not supported.
- **Thirteen tables are left over and are not used**: `dash_text_kinds`,
  `dash_text_limits`, `dash_copies_full`, five that begin with `dash_chain_` and five
  that begin with `dash_wake`. They hold limits, counts and ids of
  agents and texts, and no text and no key. Leave them. When you come back, the counts
  and switches are as they were.
- **What the older version does not know:** the limits of chains, the switches of
  waking, and what a chat said about itself. It has no text between agents, so
  nothing is unprotected by that.
- Sessions, tiers, pauses, the freeze and all tasks are as before.

Not tried: the way back with a store that was in long use, with a paired machine, with
a real client that still runs, and a revert of a real merge.

<!-- #64 -->
**Text between two machines (#64) is not in this version of the guide.** It is built on
another branch. Its install, recovery and rollback belong here when it is merged.
