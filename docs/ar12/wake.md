# AR12 · Waking an idle chat

For the install and for a chat that is not woken, start with the [guide](guide.md).

How AgentRelay starts a turn in a chat when a message waits for it. Issue
[#62](https://github.com/avidars2/AgentRelay/issues/62),
[AR12 brief](../milestones/AR12.md). The code is in `src/dashboard/wake/`
and `plugins/agentrelay/`.

**Tried with real clients on 2026-12-24 in terminal sessions.** Claude Code 2.1.358 with the plugin as it is installed, Codex 0.180.0-alpha.5.1 and
Antigravity 1.6.4 were woken, and **no client started a turn without a message**.
[What was seen](#what-was-seen) has the details, also of an earlier run that found faults.
In the VS Code panel the owner saw a Claude Code chat and a Codex chat woken
[once](evidence.md#the-owners-first-try-in-the-vs-code-panel), and [again](../BUILD-LOG.md#2026-12-25--ar12-accepted-for-macos)
on 2026-12-25. What is still untried is [at the end](#to-be-tried).

## What the wake notice says

One fixed sentence, `notice` in `src/connector/chat.ts`:

> AgentRelay: a message waits. Call the inbox tool of agentrelay.

No sender, no id and no word of the message is in it. The chat then reads with `inbox`. In Claude Code the plugin puts one more fixed line under it when the
client has [shortened the conversation](connector.md#the-role-prompt) since the last prompt.

| Route | How | Shown as |
| --- | --- | --- |
| Codex | The service starts `codex queue --thread <thread> --message <notice>`, without a shell, for at most 15 seconds, with a short list of environment variables. Its open `listen` is never used, because its end starts no turn there | wakes |
| Claude Code | A mod in the plugin holds the connector's `listen` open and submits the notice with `$.prompt.submit` | wakes, while the plugin listens |
| Antigravity | The chat itself holds `listen` open. Its end starts a turn | wakes while it listens, otherwise at the next turn |

A chat whose client is not known can hold `listen` open too. That counts as the
last route and follows the same rules, but the dashboard promises nothing for it.

## Rules

- **One wake-up for each message.** One wake-up covers every message that waits. A message
  that was asked for and not read is not asked for again, also after a restart.
  Only a chat that itself calls `listen` again may hear of it once more. No message
  is told of more than twice.
- **Codex gets no second notice behind one that nobody has read.** It would only
  queue. A later message waits until the chat looks or an hour has passed.
- **No wake-up for a Codex chat in a turn.** While its connector has made a call in
  the last 20 seconds, the notice would queue behind that turn, and the chat reads
  its messages within it anyway. The service looks again after that.
- **No third notice for a Codex chat that left two in a row unread.** Notices would
  collect in Codex and run one after another at the user's next turn. The chat is
  woken again after it has called `inbox` itself. The dashboard gives this as the reason.
- **One Codex program for each agent.** It runs in a process group of its own. The
  whole group ends after 15 seconds, at the next wake-up of that agent, when the agent may no
  longer be woken, and when the service stops. A launcher that ends before its program leaves
  that running, because the service then takes both for ended. The launcher of the npm package waits
  for its program.
- **Wake limit.** 30 wake-ups in any 60 minutes for each agent at first. The operator can
  set 1 to 120 for each agent, for example for an orchestrator that hears from many builders. A
  wake-up costs the chat a turn of two or three model calls and covers all messages that wait. The plugin of
  Claude Code submits one notice a minute at most, so such a chat is woken about 60 times an hour at most,
  whatever its wake limit. The page says so.
- **Limit of the workspace.** 100 wake-ups in any 60 minutes for all agents together at first.
  The operator can set 1 to 600. See [below](#the-limit-of-the-workspace).
- **A message of the operator is not held back by the two limits.** See [below](#the-operators-own-message). One that he writes on
  another computer of his passes them only so often in an hour. See [below](#his-message-from-another-computer-of-his).
- **Switches.** Waking can be turned off for one agent and for the workspace.
- **A `wait` that hands messages over counts like a wake-up.** See [below](#a-message-for-a-chat-that-waits).
- **A notice also pays for the first look at the inbox after it.** Any other look that gets a new message counts like a wake-up. At a limit it gets such messages
  once in ten minutes. See [below](#a-look-at-the-inbox).
- **News of a transfer wakes like a message of an agent,** within the same limits, and one wake-up covers both. Only [loud news](../ar7/transfer.md#news-for-the-chats)
  does, and not when it is older than 48 hours. It never counts as a message of the operator, so it passes no limit. The notice stays the same sentence.
  A line that was in an answer already wakes nobody again, also when the answer may not have reached the chat.
- **None** while everything is frozen, or the agent is paused, has used up its
  usage, is on a machine without trust, or has no running working session.
- **An open `listen` lasts through all of that but the end of the working session, and through a
  stop of the service.** It is told of nothing meanwhile. When a message waits after it,
  it ends with one notice. See [connector.md](connector.md#tools).
- **Never a chat that is in doubt.** See below.
- **Only by the machine where the chat joined.** A message from a chat of a paired machine
  wakes its reader like any other, within the reader's wake limit and switches there, and
  not while the sender's machine holds it or has taken it back. The notice does not
  say where the message comes from. A chat of another machine cannot be woken from here,
  and a setting for waking it is refused. Its claims never name a target.
- A refused wake-up leaves its message waiting, and the agent shows the reason. When it
  is allowed again and a message still waits, there is one wake-up for all of them.
- A wake-up never lifts a limit on writing. `chain_ended` and `write_limit` stay.

## The limit of the workspace

One count for all agents, from the same stored wake-ups as the count of each agent and over the same
sliding hour. So it survives a restart too.

| Counts | Does not count |
| --- | --- |
| A notice that the service had Codex start | A refused wake-up, also one whose Codex program could not be started |
| An open `listen` that ended because a message waits, of the plugin or of the chat itself, also when the chat has just called it | The first `inbox` that gets messages after a notice or an open `listen` that ended for a message, and one that gets only messages which a wake-up was asked for, or none, or old ones with `repeat` |
| A `wait` that hands messages over, once for each call | A `wait` that ends without a message |
| Any other `inbox` that gets a message, once for each call | An `inbox` that is held back at a limit |
| Wake-ups of an agent whose access was revoked since | A `listen` that ended for another reason, see [Known points](#known-points) |

- **When it is reached** no wake-up starts for a message of an agent, and such messages wait as they do at the wake limit of an agent. The page
  names the number and the time of day at which there is room again. A `listen` stays open.
- **Order.** The reasons before it stay first: freeze, pause, the switches and the wake limit of the agent.
  Then this limit, then what holds only for Codex.
- **When room comes back** each agent whose message still waits gets one wake-up at most, whatever the
  room is. When there is less room than agents, those with the fewest wake-ups in the last hour go
  first, and among equals the one whose message has waited longest. The same holds after a freeze. An agent
  that cannot be woken at that moment, for example a Codex chat in a turn or a chat between two
  calls of `listen`, does not keep its place. Others take it. A chat that itself calls `listen`, with a
  message it has not read, is answered at once when there is room. So after a start of the service the
  first chat to connect again gets the room, and not the one with the fewest wake-ups. An agent with a
  message of the operator goes before all of them, because that one is not held back and takes room.
- **1 to 600.** 600 is twenty agents at the start value, or five at the highest wake limit of an agent. A
  total stops nothing when it is as high as the wake limits of all agents that may be woken now, added up. The
  page says so, also before it is saved, but not while the total is reached. Five agents at 120 make 600, so
  above that sum even the highest total still holds.
- **Only the operator** changes it, with the action `wake_total` on the page. It is no authority over
  tasks, so approvals stay valid. No call of a chat and no frame of another machine names it.
- **Each machine has its own.** A wake-up counts only on the machine where the chat joined. Two paired
  computers with 100 each may have 200 together.

## The operator's own message

A message that the operator writes on the signed-in page wakes its chat even when the wake limit of
the agent or the total of the workspace is reached. That is the owner's choice.

- **What counts as his.** Only a message that came through the action `message` of the page, to one
  agent, to several or to a role. The service knows it by the name under which it stored the message, which only
  that action writes. It does not go by the sender alone. A message of an agent, the copy for the
  orchestrator and a message from a paired machine are never his, also when they answer him or use his name. For a machine
  that he marked as his own computer, see [the next part](#his-message-from-another-computer-of-his).
- **It is counted** in both counts, like any other wake-up. So the count can go above the limit, and agents get room later.
- **Only the two limits are lifted.** What still holds it back, and what the page says then:

| Rule | On the page |
| --- | --- |
| Freeze, pause, no working session, used-up usage, a machine without trust, waking off | The reason of that rule, and no word of a limit |
| Two agents name one Codex chat, or it is in doubt whose it is | The same |
| Two Codex notices in a row unread | "Your message wakes nobody now", with that reason. It goes after the chat has looked |
| One Codex notice unread | "A notice is in this chat already and it has not looked since", and that a second one follows after a look or an hour |
| A Codex chat that made a call less than 20 seconds ago | That it gets its notice 20 seconds after that |
| The first ten minutes after a start of the service | That reason, with the minutes that are left |
| No Codex program | That reason, and what to do |
| A chat that does not listen now | How messages reach it instead |

- **One wake-up hands over everything.** When his message waits together with messages of agents, the one wake-up
  is for all of them, and the chat reads all with `inbox`. So his message can bring in a message that a limit held back.
- **It lifts a limit once.** After a wake-up was asked for it, it no longer counts, also while it is unread. A later message of an
  agent then waits for room, and so does a chat that only calls `listen` again. For an `inbox` and a `wait` his message lifts
  a limit as long as it waits, and they hand it over.

## His message from another computer of his

Two paired computers can be marked as the operator's own, see [frames.md](frames.md). What such a computer sends as his
message is only its word: whoever takes it over can write in his name. So the owner chose a number for it.

- **At a limit** his message from there wakes its chat like one from this page, 15 times an hour in a new workspace. He can set 1 to 120,
  or no limit, under "Waking and chains". **The restarts of chains count in the same number.**
- **One message counts once,** also when it lets chains go on and wakes past a limit. It wakes past a limit once. When it lifts a second thing
  later, its time in the count moves to then, and after an hour it counts anew. When he lowers the number, only as many of the newest as it allows can still do that. So in any 60 minutes there are never more uses than the number.
- **Below the limits, and while no chain is stopped, it uses nothing up.** Then it wakes like a message of an agent. It gets no place before others when there is little room.
- **Every way counts:** a notice, an open `listen`, a `wait` that hands it over and an `inbox` that no notice paid for. The uses are
  spent only when the wake-up leaves. A freeze, a pause, waking turned off or a chat in a turn spends none. A Codex program that could
  not be started spends one, and the same message may use that again. A `wait` and an `inbox` hand over ten messages at most, the oldest first. When his is not among
  them it has still used its one time up, and it goes on waiting like any other.
- **When the number is used up** it waits at a limit like the message of an agent. The next look at the inbox after the ten minutes
  gets it, and so does a wake-up for something else. The page of this computer says why and at what time the next one can. When that time comes
  or he raises the number, it wakes by itself. **A limit of this part:** the computer where he wrote
  it says only that the message waits there, and neither this reason nor the time.
- **What he writes on this page** wakes as before, whatever is used up.
- **While agents [work without the operator](frames.md#work-without-the-operator)** the same number holds. That window lifts the limit of
  a chain and gives no message a further wake-up.
- The count is stored, so a restart of the service gives nothing back. A use is stored before its wake-up. After a crash in between that use is lost and never doubled. What a message has lifted is kept for 49 hours after its last use. That is an hour more than
  any message can wait, so it is never forgotten too early, also when the operator sets a longer waiting time meanwhile.
- **No limit** means that a computer in wrong hands can wake chats here without end. Then a pause, waking turned
  off, removing the mark or Freeze stop it. The page says so before he saves it.

## A message for a chat that waits

A chat that does not end its turn but calls `wait` again and again gets its messages without a notice. Each still
costs its usage, so the owner chose that such a call counts like a wake-up.

- **One `wait` call that hands messages over counts as one wake-up**, however many messages are in it, ten at most. It is in both counts and in the
  same table, with the route `wait` and the outcome `read`. It says nothing about an earlier notice. That
  one still needs a look at the inbox to count as read.
- **When a limit is reached** the call hands nothing over and stays open for its full time, 45 seconds at most and 25 in
  Codex. If room comes back meanwhile, it hands the messages over then, in the same order as other agents get
  room. Otherwise it ends as if no message had come, with a reason that names no number and no other agent. The messages go on waiting.
- **No busy loop.** Holding is what slows a chat that calls again at once: about 80 calls an hour, 144 in Codex. The
  limit of 120 calls a minute alone would let it spend 120 model calls a minute. A chat can still ask for a shorter
  `ms`. Then only those 120 hold it. Each such call costs its own usage and brings no message, as an empty `wait` always did.
- **A message of the operator** goes to a `wait` also at a limit, takes the others along and is counted.
- **Freeze and pause come first.** They end an open `wait` and refuse a new one, as before.
- **Waking turned off,** for the agent or for all, does not stop a `wait`. It did not before either: the switch is about
  starting a turn, and this chat is in one. What it takes is counted, and the limits hold.

## A look at the inbox

A chat that a limit holds back could call `inbox` again and again instead. The service cannot tell such a loop from a look
that the user asked for in the chat, and that look must work at a limit too. So the owner chose this rule for every `inbox` without `repeat`:

- **A notice pays for the first look after it.** That look may have every message that waits by then, also one that came after the notice, also
  at a limit, and it counts nothing more. The same holds for an open `listen` that ended
  for a message.
- **The first call that hands messages over, `inbox` or `wait`, uses up every notice before it.** A `wait` is counted itself, and
  no look after it is paid for. So a chat that takes turns with `wait` and `inbox` gets one call with messages for each count at most.
- **It cannot be stretched.** A notice older than an hour, when it becomes `unread`, pays for nothing. A look that was itself
  counted pays for none. What was used is stored, so a restart or a new connection brings nothing back. An answer holds ten messages at most:
  when more waited at the paid look, the next looks get the rest of those for nothing. That holds for exactly those messages: not for one that came later, and
  not for an older one that a pause of its sender kept back at that look.
- **Messages that a wake-up was asked for are always handed over,** also at a limit, and cost nothing more.
  A message that waits and is older than one of them goes along. When nobody was woken for that older one, the look counts, also
  inside the ten minutes. So this counts one more and never one less.
- **Any other look that gets a message counts like a wake-up,** once for each call. It is in both
  counts, with the route `inbox` and the outcome `read`. For example the second look in one turn, when a message came after the first.
- **At a limit** messages for such a look are handed over once in ten minutes for each agent, and that is counted too, above the
  limit. In between the look gets none of them. The answer says that messages wait and at what time a look gets them, and nothing
  of a number, of which limit it is or of other agents. The messages go on waiting.
- **The time is a setting of the operator,** 5 to 60 minutes, under "Waking and chains" on the page, action `inbox_hold`. It trades one thing for
  another: "look now" in a chat always works at least this often, and a chat that loops gets at most this many extra
  hand-overs, six an hour with ten minutes. **They take room from others:** they count in the total of the workspace, so when that is reached the messages of agents
  wake no other chat either. **Why not less than 5:** each extra one counts as a wake-up of the workspace too. With five
  minutes one loop takes 12 of its 100, with one minute it would take 60, and two such loops would keep all other chats
  from being woken. **Why not more than 60:** a message that waits fails after the time that the
  operator sets, two hours at the start and one hour at least. A look must come around before that.
  A change holds at once, also for a chat that is held back now. The last such look is stored, so a restart or a new connection gives none for free.
- **A message of the operator** is handed over by the next look, at any limit, and takes the others along. It is counted, unless a notice has paid for that look. It does not use up
  the look of the ten minutes.
- **A look that is held back is still a look.** An earlier notice counts as read, because the chat did call `inbox`, and a Codex chat
  that had left two unread may be woken again when there is room.
- **A look that brings only the role prompt,** because that left no room for a message, counts nothing. The wake-up before it stays
  open and pays for the next look, so the prompt and the messages cost one wake-up together. A `wait` that ends this way counts nothing either.
- **Freeze and pause come first.** They refuse an `inbox`, as before.
- **Waking turned off** does not stop a look, as with `wait`. What it gets is counted, and the limits hold.

### What is still in neither count

- **`inbox` with `repeat`** gives only messages that were handed over before. Such a call costs usage of that chat, and only the 120 calls
  a minute bound it. It brings no new message.
- **Calls that bring no message:** an empty `inbox` or `wait`, one that is held back, `status`, and the task tools. The same 120 bound them. A task is no message.
- **A managed guest** of AR3 gets its messages one turn at a time through its own program. It is no chat that joined and has no setting for waking.
- **The `listen` of an Antigravity chat that ends for good,** and a chat that goes on calling `listen` after it was told not
  to. See [Known points](#known-points).

## The Codex program

The service starts a program of this computer to wake a Codex chat. It looks for it by itself.

**Order.** The first that is there wins:

1. The one named with `--codex` and its full path. Then no other is looked for, and it wakes every Codex chat.
   A plain name is looked for on the PATH only, with all checks below.
2. `codex` in the folders of the PATH of the dashboard.
3. The one in the newest Codex extension of VS Code: `~/.vscode/extensions/openai.chatgpt-<version>-<system>/bin/<system>/codex`.
4. The same for VS Code Insiders, in `~/.vscode-insiders/extensions`.

**Which program for which chat.** The connector knows the version of its client from the start of the MCP
connection. When a found program has exactly that version, it wakes that chat. Otherwise the first in the order does,
and the page says in the details of the chat that no version fits. The version of a program is read
from the small file beside it, `codex-package.json` or the `package.json` of npm. No program is started to
ask it. What a chat says of itself only chooses among programs that passed the checks.

**What is checked before a found program is started,** each time again:

- It is a regular file that can be started. Links are followed one by one, also those of folders, and each place on the way is
  checked, also for the folders named below. So a link that leads through such a folder and out again is noticed.
- The file and every folder above it belong to this user or to the system, and nobody else may write there.
  On macOS the group of administrators may, because Homebrew has it so. Access lists (ACLs) are not looked at.
- It is not in the checkout of AgentRelay, in the folder where the dashboard was started, in a folder for temporary
  files, in a `node_modules/.bin`, or in a folder where a chat says it works or has said so.
- The short environment is the same as for a named one, and its PATH has only those folders that pass the same
  checks, because the `codex` of npm is a script that takes `node` from there. A folder with an unsafe `node` is left
  out. When none is left, it is `/usr/bin:/bin` with the same checks, on Windows the `System32` folder. It is never empty: an empty one means the
  folder where the program is started, and that is the home folder. A program that needs no other one so goes on working.
- **What runs a script gets all of these checks too.** The first line of the script names it by its full path, or through `env` by a name
  such as `node` or `bun`. Then the first one of that name in the folders that are left counts, and a folder where that one is
  not safe is left out. When what runs it is a script itself, the same goes for that one, and a folder where it leads to something unsafe is
  left out too. After that name the line may hold only options made of the letters `e`, `u` and `x`, such as `-eu`. They
  are accepted for every runner, because shell scripts often have them. Any other word is refused, since it could name a second program (`env -S env PATH=...`)
  or load a file first (`bash -l`). When the line says more, is longer than 255 bytes or cannot be read,
  or when nothing safe is left, the program is not started, and the page says why.
  What the script then starts itself is not known, but it finds it in the same folders only.

**What the check of folders covers.** A chat that somebody talked into writing a program into its folder, while its connector tells
the truth about that folder. **What it does not cover:** a connector that names a wrong folder or none, and a program that the chat put elsewhere.
What a connector says is a claim, and nothing here proves it.

**The folder of a chat.** The service stores the folders that a chat with access says it works in. They go on counting when the chat
has gone, **when its access is revoked** and after a restart, because a program that the chat put there is still there. A chat that works
in the home folder, or above it, counts for every program in the home folder. That takes in the extensions of VS Code and a Node under
the home folder, as nvm installs it. Then only a program outside of it, or one named with `--codex`, is left. So a chat can keep programs
from being used, for all Codex chats.

- **Two ways out, both by the operator.** Start the dashboard with `--codex` and the full path of a program. Or remove the
  folder under "Waking and chains" (action `forget_folder`). **Look at the program in that folder first:** the chat could have put it there or
  changed it, and from then on AgentRelay starts it with the rights of the operator. The page says so before it asks. A folder where a connected
  chat works now cannot be removed. When a chat works there again, the folder counts again. **After a start of the service** a folder is not removed for ten minutes at
  most while a chat that worked there has access and has not connected again, because it may still work there.
- **Up to 32 for each agent are stored,** and the first ones stay. The one where a connected chat works now always counts. A later one than the 32nd is
  forgotten when the chat has left it. That is a known limit. The connector names one folder and does not change it.
- **The place on the disk is stored.** When a chat names a link, the service stores the folder that the link leads to at that moment. That folder counts for as long as the
  chat is connected and afterwards, also when the link is removed or changed. The folder that the link leads to when the chat leaves is stored too.
- **One folder can be written in more than one way.** Upper and lower case, the two Unicode forms of a letter with an accent, and the second
  name of the disk on macOS (`/System/Volumes/Data`) make no difference for the check, the page and the removal. All of them are one entry. A disk that tells upper from lower case has them as one too.
  The page shows the place on the disk, and the removal takes that place. A link's own path removes nothing.
- **What is not noticed:** a folder that was moved or renamed after the chat worked there.
- **Chats from before this version:** a chat whose access was revoked before the update is not covered, because its folder was never stored. One that still has access is
  covered from its next connection.
- **A chat in `/`:** the connector names no folder when it runs there, so nothing is protected for such a chat. On Windows the same holds for
  the root of the drive with the home folder, such as `C:\`. The root of another drive counts as a folder.

**A program named with its full path** gets no check itself. It is the operator's word. That word does not cover what the PATH leads
to: it is filtered as for a found program, and what runs a script gets the same checks. So also right after a restart, before any
chat has said its folder, no `node` is taken from the checkout, where `npm run` puts a folder in front of the PATH, or from a temporary folder.

**What is read.** The names in the extension folders, the owner and permissions of what was found, and those version
files. No search over the home folder, nothing else inside the extensions, and no state of Codex. Nothing is changed.
The service looks at its start, at most once a minute while a Codex chat is connected and something happens, and
before each wake-up. Without a program it looks again after ten minutes at most while a message waits.

**What the page shows.** Under "Waking and chains" each program with its path, its version and where it was found,
which folder of a chat keeps one from being started and whose it is, those that were refused with the reason, or that none was found and what to do. In the details of a
Codex chat the one that wakes it. The paths go to the signed-in page only, not to a chat, a paired machine or the history.

**Not covered:** Cursor, Windsurf, VSCodium and other editors, a portable VS Code, another extensions folder, and VS Code on a
remote computer. Name the path there. An update can move the program inside the extension. Then the page says so,
and an older extension that is still on the disk does not take its place.

**Windows.** Tried on one computer: the search found the program of the extension, in `bin\windows-x86_64\codex.exe`. A Codex chat was
woken with the `codex.exe` of the npm package, named with `--codex`. A wake-up with the program of the extension was not tried. The `.cmd` of npm is not used, because it needs a shell. When it is on the
PATH and no program was found that can be started, the page lists it and says to name a `codex.exe`. In the try,
the package of npm had one under `vendor\x86_64-pc-windows-msvc\bin`. A full path with `--codex` that
does not end in `.exe`, or has no drive or share, is refused at the start of the dashboard. **Owner and
permissions of a file are not checked there**, because Node does not tell them. So another user of the computer could place a
`codex.exe` in a folder of the PATH that is open to all, for example one directly under `C:\`, and it would run with the
rights of the operator. It was so before the search too. The page says it there. A full path with `--codex` avoids it. On Linux the folder names in the extension are a guess too.

## Outcomes

Each wake-up is stored with its agent, day, route and outcome, and is in the history.

| Outcome | Meaning |
| --- | --- |
| `asked` | The notice was sent, or handed to the open `listen`. This proves nothing |
| `read` | The chat called `inbox` afterwards, or a `wait` or a look without a wake-up handed messages over, which is a row of its own. For an earlier notice a `wait`, a new `listen` and `inbox` with `repeat` do not count |
| `unread` | It did not within an hour. A later look does not change that |
| `refused` | A rule, a switch or a limit forbade it, or the Codex program could not be started. Counted once for each message. It spends nothing of either limit |

The wake-up is stored before it is sent. After a crash in between it is missing, never
doubled. A Codex program that could not be started is tried again after 10 minutes. One that
ran and failed is not, because nobody knows what it did. When the service cannot store that a
program did not start, the wake-up stays counted, and the service tries to store it again each
minute until that works, an hour has passed or the service stops. When a program that ran ended
by itself with a failure, or by a signal that the service did not send, the wake-up keeps its
outcome and stays counted, and the page and the history say that the program failed.

An `inbox` answer holds ten messages at most, and `waiting` in it says how many still
wait. Those may not be announced again, so the chat has to call `inbox` until
nothing waits. Ten lines of news go with it at most, and `transfers.left` says how many more there are.

## Whose chat it is

The thread of Codex is a claim of the agent. So the service

- uses it only for the agent that named it, and only when it has the form of an id, five
  groups of hex digits. Codex also takes the name of a session there, which is no proof,
- wakes neither of two agents that name one thread, also after one of them left,
- wakes no thread that two keys with access named first since the service started,
  also when one of them has named another one since. Revoke the agent that is false or
  old, for example the one from before a resume, and the other is woken,
- after a start, wakes no Codex chat before every agent with a running working session
  has said `hello` again or its working session has ended, but for ten minutes at most. The
  connector of a chat that is still open is back within five. The dashboard says how many
  minutes are left,
- remembers the first thread that each key named. The key of a chat depends on its
  thread, also when it has a name, so a connector never names two with one key. Only
  the first thread of a key is woken for it. A later one is not woken for that key,
  and this does not hold back the agent whose thread it is.

Claude Code and Antigravity are reached only over the agent's own connection, never
by an id. A wrong claim there cannot reach another chat, so none of these rules
applies to them. Two agents that name one Claude Code chat are both woken, each over its own
connection.

**What remains.** An agent can name any Codex thread that no other agent has named, at any
time and without a restart, also a private chat that never joined. It then stands
alone and can have that chat woken, within its limits. It has to know the thread
id, which AgentRelay shows to no agent. A program that can read such ids can
probably run `codex queue` itself. The other chat would get the fixed notice and
nothing else, and the wake-ups are shown under the agent that named it.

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
conversation on the screen is still that agent, with its working session and tier, and it is
the one that is woken. The owner decided on 2026-12-24 to keep that, and the page says so under "Add an agent".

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

**Between two calls** no message is lost. The service keeps it, and the next `listen` ends with
the notice at once. One gap stays, only with a low `CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT`: the client
then gives up the call and tells nobody. A message that arrives before the next call has reached the
connector ends the abandoned one, and nobody is told of it before the chat calls `inbox` or
a newer message arrives.

**A shortened conversation** gets its line when the plugin listens for the chat: when the last answer of
`listen` said so, or the call of now has been open for six seconds. After listening ended for good it gets none.

**How to see that the plugin is loaded.** The dashboard says "wakes" for the chat, a few
seconds after its working session has started. When it says "The AgentRelay plugin does not listen in this chat
now" for longer than that, Claude Code may have refused the plugin. **The chat shows nothing of
that**, and `join` works all the same. The reason is in the debug log of the client. Start it
with `claude --debug`, or with `--debug-file <path>`, and look for a line such as:

> hooks module agentrelay@skills-dir failed to load: … register.js:75: $ is passed to "tick",
> which is not a function declared at the top of this file

`claude plugin validate <checkout>/plugins/agentrelay` finds the same without a session and
without a model. In 2.1.358 it accepted the plugin of issue #62 and refused the one before. The plugin has since got a hook
for a [shortened conversation](connector.md#the-role-prompt). The check accepted that version too, and the one that puts the line under
the notice. Claude Code loaded the last one in a terminal session, and the line came with a wake-up.

`plugins/install.mjs` writes only into a folder of a project. It refuses the user's
own `.claude`, `.codex` and `.gemini` folders, and a link: the plugin folder, a folder on the way
to it from the project folder, or a file that it would write.

## Known points

- When listening ends for good, because the working session ended, the agent was revoked, its key is
  that of a guest or another conversation of the window called `join`, the open `listen` of an
  Antigravity chat returns too, and that starts a turn. It happens once for each open
  `listen`. It is not counted as a wake-up.
- `dash_wakes`, the table of all wake-ups, is never shortened. An agent can add at most
  120 wake-ups an hour, one for each message of the operator, twelve looks at a limit, and one refusal for each message.
- The plugin may submit a notice for a message that the chat has read meanwhile, for example
  while the notice waited for its minute. That costs one turn that finds nothing, and
  the wake-up counts as read.
- **Two messages during one long turn of Claude Code can give two notices, and the second finds
  nothing.** The mod listens while its first notice waits for the end of the turn, so it hears of the second
  message and submits another notice a minute later, although one `inbox` call read both. That costs one
  turn. It could be avoided if `$.prompt.submit` resolves when the turn starts, which nobody has seen yet.
- **Both limits count wake-ups, not turns.** Two more kinds of turn are in neither count. The first is
  the `listen` of an Antigravity chat that ends for good, as in the first point above. By decision that is no wake-up.
  The second is a chat that goes on calling `listen` after it was told not to. Each call is answered at once
  with the same words. If its client starts a turn for each such answer, that is a loop which only the
  user can stop. It spends the usage of that chat alone. Nobody has tried it with a real client.

## What was seen

On 2026-12-24 in terminal sessions on macOS, with the built plugin and service. **This says nothing
about the VS Code panel of any client.** The seconds are from the message to the `inbox` call.

| | Claude Code 2.1.358 | Codex 0.180.0-alpha.5.1 | Antigravity 1.6.4 |
| --- | --- | --- | --- |
| The plugin or the server loads | The plugin as `install.mjs` writes it. The dashboard says "wakes" | Yes | Yes |
| Idle with no message | **No turn in almost 13 minutes** with default settings. Each `listen` ended after 80 s, the next one began within 10 ms, and the screen showed nothing | No turn | No turn. One `listen` stayed open for more than 15 minutes |
| A message after about 12 idle minutes | 0.9 | Not tried in this run | 4.2 |
| Other messages | 0.8 | 5 after the notice | 2.9 to 3.3 |
| Freeze, with a message meanwhile | No turn, then one wake-up | Not tried in this run | No turn, `listen` stayed open, then one wake-up |
| Pause | Not tried in this run | Not tried in this run | No turn, `listen` stayed open |
| Restart of the service, away for about a minute | No turn. Connected again by itself, then woken by the next message in 0.7 s | Held back for ten minutes while another agent was away. The dashboard counted down, then the notice went out | No turn, `listen` stayed open, then woken by the next message in 2.9 s |
| Esc in a woken turn | The message stayed queued and the next one started no turn. After the user's next line one notice came, and both messages were read | Not tried in this run | Not tried in this run |
| `listen` called by the model | Not tried | Answered in 2 ms, and the chat went on with its request | As above |

### The run before the fixes

Earlier the same day, with a plugin that Claude Code refused. The tester patched a copy of it. What
follows was **not repeated** with the fixes, except where the table above says so.

| | Claude Code, patched plugin | Codex | Antigravity |
| --- | --- | --- | --- |
| Idle for about a minute or less | 0.9 | 10.4 | 5.1 |
| Idle for about ten minutes | 0.8, with a limit of 60 s for a call | 4.4 | 3.5 |
| A message of another chat | 0.7 | 6.6 | 5.2 |
| Waking off, two messages, waking on | One wake-up | One wake-up | One wake-up |
| Freeze and pause | No turn, then one wake-up | No turn, then one wake-up | **Each ended `listen`, one turn, and no wake-up after it** |
| Restart of the service | Woke | Woke, once two agents that were away had been revoked | **Ended `listen`, one turn.** A wake-up after it was not tried |
| Turns with no message | **One about every 127 s** | None | The ended calls above |

- **Claude Code did not load the plugin as it was**, because the mod gave its API object to
  functions inside another one. The tester moved them to the top of the file in a copy.
- The turns with no message came from `listen` calls that Claude Code had moved to the background
  after 120 s. With `CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT=60000` there were none, and the chat was woken.
- After `/clear` Claude Code was woken as the same agent. Antigravity went on waking the earlier
  conversation until the new one called `join`, which was refused.
- Three messages during a turn of Codex gave one notice after it.
- Only the addressed one of two Claude Code chats woke.

## How long a client holds a tool call

| Client | Known | What the connector does |
| --- | --- | --- |
| Claude Code | To the background after 120 s, and its end starts a turn. By its documentation it fails after 30 minutes without an answer | `listen` ends after 80 s, `wait` after 45 |
| Codex | The model gets control back after about 31 s and the call stays open. Its end starts no turn | `wait` ends after 25 s. `listen` answers at once |
| Antigravity | With `timeoutSeconds` -1 and `background`, `listen` was open for more than 15 minutes. A longer limit is not known | `listen` has no end of its own, `wait` ends after 45 s |
| Any other | Nothing | As in Claude Code |

Every other call ends after at most 55 seconds, whatever the service does.

## To be tried

**In the VS Code panel of each client: everything but wake-ups of Claude Code and of Codex.** The owner saw those with an earlier
state and again when he ran the [gate](../BUILD-LOG.md#2026-12-25--ar12-accepted-for-macos) on 2026-12-25. Antigravity was not tried there with the built parts. Begin with an idle Claude Code chat for ten minutes with no message: no turn may start.

**In any place, also in a terminal:**

1. Idle for an hour and for a night, and a service that is away for longer than about a minute.
2. The computer sleeps for more than two minutes during an open `listen`. If the two minutes of Claude Code
   count the sleep, its call may go to the background on waking, before the connector ends it. That would be one
   turn for each sleep.
3. A window reload and a resume. After it Claude Code listens again once the chat has called `join`, and Antigravity is
   shown as "at the next turn".
4. The question before `inbox`, when it is not allowed.
5. A message exactly between two `listen` calls of Claude Code.
6. A message during a turn of several minutes in Claude Code, and two messages during one. Note whether
   `$.prompt.submit` resolves when its turn starts or when it ends.
7. A connector process of Claude Code that is stopped. Its calls go to the background, and the mod pauses.
8. Windows: a wake-up with a program that the service found by itself, such as the one of the extension. One named with `--codex` woke a chat there.
9. **A program that the service found by itself, with a real Codex chat:** one in a terminal and one in the panel, of
   different versions. Both should be woken, each by the program that its details name. Also whether a program of another
   version than the chat wakes it at all.

**With the fixes, what only the run before them showed:** a pause in Claude Code, a low
`CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT`, `/clear` in Claude Code and in Antigravity, waking off and on, and
messages between Antigravity and another chat. For Codex also Stop, and the program inside the extension with a chat of the panel.
