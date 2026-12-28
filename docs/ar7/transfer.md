# AR7 · How a transfer goes between two computers

This is the fourth piece of AR7. The first half of this page goes from the question "is there room?" to the
moment before the first byte of a file, and the second half from there to the end. The service connects it in
`src/dashboard/assembly.ts`. A joined chat starts a transfer with its tool, see [below](#how-a-chat-asks), and no other way to start
one exists. The code is in `src/dashboard/transfer/`:
`wire.ts` reads and writes frames, `talk.ts` holds the talk, `pieces.ts` moves the files, `running.ts` decides when,
`rules.ts` says what may come, and `running-store.ts` keeps what is needed to go on. The words for each end are in `dashboard/src/shared/progress.ts`.

## How a chat asks

A joined chat has two tools: `transfer_send` and `transfer_list`. The frames behind them are in
[frames.md](../ar12/frames.md#transfer-and-transfers-files-for-another-computer). Who asks comes only from the key that was proven on the connection.

- **One name, one transfer.** The chat gives each wish an `opId` of its own choice. Within a day the same `opId` with the same fields makes no second transfer: not after a lost answer, not
  for two calls at the same moment and not after a restart. The name goes with the stored request, a day after that one started or ended. After that the same call is a new wish. With other fields it is refused. This is looked at before
  anything else, so a repeat costs no look at the disk. The names have a table of their own, so finding one costs the same however many there are. When the wish joins a
  question that is open already, that question keeps the new name too, up to 20 of them. A refusal that made no transfer keeps no name.
- **100 new transfers an hour for each chat,** also those that need no question and those that were refused by the operator. A folder is one. It is counted from the
  stored requests, so a restart changes nothing. Two other bounds hold for a whole computer and not for a chat. The receiving computer takes 100 new transfers an hour too,
  from each other computer and for all its chats together. So two busy chats can reach that one before their own. And at most 20 that go to one computer can be [not over](#limits-for-each-other-computer).
- **A look that takes long.** After 20 seconds the chat hears `looking` and the work goes on. A repeat with the same `opId` joins it. If the work ends with a
  refusal before the repeat, the repeat looks again.
- **What the chat sees later** comes from [the record](record.md#who-can-read-and-change-it), and only of its own transfers.
- Nothing new goes to the other computer for this.

## The connection

Each transfer has a connection of its own, on the port that the two computers use anyway. In the handshake
it asks for the name `agentrelay-ar7`. The link that carries messages and freezes asks for `agentrelay-ar4`.
A version without transfers refuses the new name. A computer offers it whenever pairing is on, also while it receives from nobody,
because the computer that made the link makes these connections too, whichever way the files go.

**Who is there.** The key that the handshake proved decides, on both ends. It has to be the key of a link
that is up now, and the key that the operator approved. Any other connection is closed before a byte of it
is read. The operator sees no new machine and no warning because of it, only the counts of refused
connections go up. Anybody on the network can see in the handshake whether a computer offers transfers. The key, the link and the mark as
own computer are looked at again at each frame. The connection ends with the link.

**Who makes it.** The computer that dialed the present link, because that way is known to work. It goes to
the address of that link and nowhere else. If the sender is the other one, it sends a wish over the link.
The wish holds the number of the transfer and nothing more.

**The first word.** Whoever makes the connection says `bring`, or `fetch` with the number of a transfer. `fetch`
counts once, within 30 seconds of a wish, and only for a transfer to this computer and this key that is
stored as running. All others get the same answer. No frame asks for a file or names a path.

## From the question to the first file

| Step | Sender | Receiver |
| --- | --- | --- |
| 1 | Over the link: number of files and bytes | Ready, one of five states of the received folder, `limit`, `held` or `crowded`. Missing space in whole GB |
| 2 | `open`: number, both chats, kind, first name, files, bytes, digest of the list | `no`, or `working` until its turn comes, then `go` |
| 3 | `list`: the names and sizes in parts. Then `left`: the names of what stays out, with why | `working` while it makes the folders |
| 4 | | `take`, or `no` with a fixed code |

Each frame has one byte for its kind and four for its length. The length is compared with what the kind may
have before memory is taken. A frame that is not expected ends the connection. The rules of the operator
are asked at the offer, before the disk and before the record. On the sending side they are asked before
anything goes and again when the transfer was taken. All of that holds for going on as well.

**Space.** Whether something fits is decided in whole GB: the needs and the reserve rounded up, the free space
rounded down. So many questions find no finer border than the number in one answer. That holds for the question
and for the offer. A transfer can be refused although it would fit by less than about 3 GB. While files come in, each one
is still compared to the byte. So a computer that is sending learns the free space more finely than whole GB, from the moment at
which the writing stops or an answer changes. A test found it to about 30 MB. That is accepted: whoever may write to a drive can measure it.

**Two answers that are no state of the folder.** `limit`: that computer takes no new transfer until its operator acts. It ends a
new transfer, and never one that goes on. `held`: that computer is stopped for now. It ends nothing, and the
sender tries again later. For both see [the rules](#the-rules-of-the-receiving-computer).

**What the sender claims.** The offer says whether the operator there was asked about exactly this transfer. The receiver can
refuse on it, which stops an honest mistake. Nothing proves it. The names of what was left out are checked like
those of files, at most 1,000, and nothing is ever made from them.

**Names of chats.** A working session has a number only on its own computer. The two computers use the names for chats that
they use for messages, and each record has the sessions of its own computer. The writer has to be a chat of the computer that
offers, and the reader a chat of this one. A name on the wrong side or one that nobody knows gets the same answer as two chats that
may not write to each other, and it gets it before the list is asked for.

**An offer that nobody wants any more.** The sender asks its rules again when the connection is there, before the offer with its first name goes, and once more after `go`, so no name leaves when the yes ended while
the other computer took its time. It asks them before each part of the list too, so a freeze stops the names of the files that have not gone yet. A cancel closes the connection at once, also while the other computer is still asked to come. If the
word that it is over arrives before the other computer has stored the transfer, it is not stored any more, and its folder goes.

After a break the sender says `again` with all that it had offered. Every field has to be the same, and so has
the key. The connection before it is closed first, and the receiver waits up to 20 seconds until its own work on it has
ended. If that takes longer, the answer is `crowded`, and the sender tries again. With `ask` the sender hears how
a transfer ended. For a number that is unknown, for one of another computer and for one from before a new key
the answer is the same. A number from before a new key is `known` to `open` and `key` to `again`. Only what arrived has a
digest, and it always has one.

If nobody has asked about the size on this link yet, going on and asking do it themselves, with no bytes and no chat.
A computer that does not answer is asked again at the next try. A chat gets "unavailable" for a minute after such a silence.

The sender accepts no more complete files from `take` than it has ever sent, and no fewer than the other
computer has named before. A place inside a file and a packed
piece have their fields, but both are refused until they are built.

When the answer to an offer is lost, nobody knows whether the other computer took it. So the sender first goes on with
it, and offers it again only when the other one does not know it. That holds until the other computer has named the first complete file. If
it knows nothing of the transfer after that, the transfer has failed. If everything had gone, the end is "outcome unknown". So nobody gets
the same files again and again.

## The files

| Frame | From | Meaning |
| --- | --- | --- |
| a piece | sender | At most 4 MiB, with the number of its file, its own number and its digest |
| `file` | sender | The file is over: its size and digest. It goes only after the file was compared once more after its last byte |
| `all` | sender | Everything went, with the digest of all contents |
| `got` | receiver | So many pieces and ends of files are on its disk |
| `arrived` | receiver | The transfer has its final name, with the same digest |
| `stop` | both | It ends here, for now (`stopped`, `stalled`) or for good (`failed`, `protocol`) |

**When a file counts.** The receiver keeps a file only after `file` came and its size and digest fit what lies on the disk.
A file can change while it is read, also through a second name, and the reader notices that only after the last
piece. Then `file` never comes, and the transfer fails on both computers. A sender that falls silent after
the last piece leaves a file that does not count. For the sender a file counts when `got` names its end.

**When a transfer has arrived.** The receiver compares the digest of all contents before it gives the final name. The sender
believes `arrived` only with the digest that it counted itself, and only after it sent `all`. A folder is listed once more before `all`,
so a file that was added or changed meanwhile ends the transfer. From the moment at which the receiver has compared everything, the
transfer is being completed there. No word of the sender ends it any more. It gets its name as soon as the rules of the receiving computer allow it, and the record names the place where it lies.

**How much is on the way.** Two pieces without an answer, and at most 64 pieces and ends of files together. So many small files
do not each wait for an answer.

## The rules of the receiving computer

One function answers at each of these moments: the question about the size, the offer, again before the transfer is taken, the first byte,
each piece, going on after a break, and the final name. So two moments cannot have different rules.

| What it looks at | What happens to a transfer |
| --- | --- |
| Receiving is switched off, a mark or the approved key is gone or is another one | It ends |
| No role communication limit for the two chats | It ends |
| The working session of one of the two chats is over or was revoked, or the operator keeps the reader on this computer | It ends |
| Tier A that the operator set here himself, for the chat of the other computer | It ends, also when that computer says tier A too |
| Everything is frozen here or there, or one of the two chats is paused or has used up its usage | It waits and goes on by itself |
| Tier A that both computers know of, and the offer does not say that the operator was asked | It waits until the offer says so. When all files are here already, it ends |
| Pairing stops working while the service runs | It waits |
| The limit of transfers in a row | It stops a new one, and never one that ran |

What ends a transfer is looked at first. So a transfer that may not come any more is not kept because something is also frozen. An
end deletes the part, and a new switch or a new mark does not bring the transfer back.

**When all files are here and only the name is missing.** What ends a transfer ends this one at once too. The files are compared and marked before the
name is given, and that can take minutes. Until the last step the transfer certainly has no name, so the work stops and the transfer
ends. It also ends when the operator has taken the change back meanwhile. Only in the last step, the change of the name itself, the disk decides. AgentRelay stops that step
and looks at the disk at once. If the folder has its name, the transfer has arrived, and the record says so. If not, it ends. If the disk
does not answer, AgentRelay looks again at the next try. A stop of the service in that moment forgets the change, and the rules after the start decide.

**When the service starts and the credential store does not answer.** Then no approved key is confirmed. That counts like a key that is gone: receiving is
switched off, the transfers that were coming end, and the operator switches it on again.

**A freeze or a pause while the name is prepared.** The rules are asked once more right before the last step. If everything is frozen here or there, or one of the two chats is
paused, the files stay without a name, and the page says that it is held. After that the name is tried again by itself, at least every five minutes.
The receiving computer cannot know everything here. When everything has gone, the sender does not say that the operator took an approved folder off its list or removed the pairing there.
All files are on the receiving computer by then, so they get their name.

**What the receiving computer hears, and when.** The question about the size holds no chat and no kind. If the limit stops it, the page of the
receiving computer says only which computer wanted to send files. The same holds for the wish that the receiving computer makes the connection. The offer names both chats and the kind, and it comes after the yes. If
the limit stops that, the page has the full line. The sending computer hears `limit` or `held`, and its chat hears which of the two computers
has reached its limit. It never hears which chat was paused.

**Tier A, and what this check cannot do.** Tier A means that the operator is asked about every transfer. The question comes up on the computer that sends, and
only that computer knows his answer. The offer has a field that says he was asked. Nothing proves it. So the receiving computer can stop an honest
mistake, and it cannot stop a computer that lies. A computer that somebody else controls can write "he was asked" into each offer, and then files arrive
without a question. There is one case in which the receiving computer knows better: the operator himself lowered the chat of the other computer to A
on the receiving one. That choice is stored, and it does not matter which tier the other computer reports for the chat. No question can have come up for that, so the transfer is refused whatever the offer says. Whoever
wants to be sure that nothing comes from a computer switches receiving from it off. What still bounds such a computer is
in [a list of its own](receiving.md#what-a-taken-over-computer-could-do).

A working session without an end never counts as over. No wait here needs the end of a working session: a question ends after a day, a yes after ten
minutes, and a transfer without a new byte after seven days.

## A chat that takes part stays on the list

A chat stays on the list of agents as long as it takes part in a transfer that is not over, as the one that asks and sends or as the one that
reads. This holds in both directions, and also for a wish that waits for the operator. The desk and the running part say which chats these are. The
record is not asked, and clearing it changes nothing here.

"Remove from the list" is refused for such a chat, and the reason says what to do: answer the question, cancel the transfer, or wait. Revoking always
works. It ends almost every transfer of the chat at once, also one that came in and is still being checked. What can stay is a transfer
that goes out and was sent in full, because only the other computer knows how it ended. While that computer is away this lasts up to
seven days, and the chat is listed that long. The operator can cancel it before that.

A removed chat cannot be the reader of a new wish, and no approved folder can be given to it. Its name stays on the page Files, in the record, in the
questions, in the list of the limit and in the approved folders. The other computer is told nothing about it that it was not told before.

## Rules at each piece

Before each piece and each end of a file both computers look at their rules again. The sender asks for the chat, the approved folder, its secret check, the role
communication limit, the tier, a freeze and a pause. The receiver asks for all that is in the table above but the limit, and once more
before it gives the final name. When everything went, only a freeze or a pause still counts for the sender, because no content leaves any more. It then stops asking for the outcome until that is over.

- **A folder is taken off the list, or its chat is.** What has not started ends. What runs stops at the next piece and ends. Neither
  happens when another approved folder of that chat holds the files.
- **The secret check is switched on.** A transfer that went without it ends. The same happens when another folder with the check on
  covers its files now. The chat can ask again, and then every file is checked. One that began with the check goes on.
- **A freeze or a pause.** It stands still and goes on afterwards.
- **A chat that is paused at its home only.** The page shows that pause on the other computer as well, but the rules for sending do not look at it. So when the reader is paused
  at its home, the sending computer looks at its files and makes one offer. The other computer answers `held`, and no content goes. The
  offer names both chats, the first file and the size.
- **The tier falls to A.** A transfer that went without a question stops between two pieces and becomes one. A yes goes on with the
  same files, and it stays one transfer with one count. If the files changed, the yes comes to nothing. A no ends it. So does a chat
  that may not ask any more. When the operator had said yes before, nothing is asked again.
- **The tier falls to A when everything went.** Then nobody is asked, because a no could not keep any file here. If the other computer
  does not take it now, it ends here with "outcome unknown", because the files may still get their name there. The chat can ask again, and that is a question.
- **He refuses a file while a folder that holds it already runs.** The refusal does not stop that folder, because it was allowed before. He can cancel the transfer
  of the folder on the page Files.

## The limit of transfers in a row

Each computer counts a transfer once: when it runs there for the first time, or when it ends there without having run. [How the limit works](receiving.md#the-limit) is on its own page.

- **It ran before.** Then the limit never stops it, not after a break and not after a tier fell to A. His yes to such a question works also while
  the limit is reached, because this transfer was counted already. A yes to one that never ran is refused then.
- **It never ran.** Another transfer can take the last place between the yes and the start. Then nothing goes out. The page says that the limit is reached,
  whom it stopped and when the transfer ends by itself. It starts once the chats may go on. If that takes ten minutes, it ends like every yes that nothing started on.
- **The other computer reached its limit.** A new offer ends. If it had taken the transfer and could not begin, the transfer waits. The
  sender asks again at least every five minutes and hears `limit` before a piece goes. The page of the sender names that computer.
- **There is room again.** What waits here starts at once. A computer that heard `limit` gets a word over the link, now or at the next link, and
  once more five minutes later, because a word can be lost while a link comes up. The word holds nothing. The other computer then takes the
  stopped transfers off its list and tries the waiting ones again. More than ten such words in a minute are passed over.
- **Each side counts for itself.** Both check and count in one database step, just before the first byte. If one of them crashes between the two
  counts, it counts when the transfer goes on. So each side has counted once in the end, and never twice.

**One that ends before it ran** counts in the database step of its end. So a chat whose transfers keep failing, and that is woken by each failure, is stopped by the limit until
the operator lets the agents go on.

| How it ended, without having run | Counts on this computer |
| --- | --- |
| The other computer refused the offer, or something failed | yes |
| The rules, a changed file or the time ended it, also as a question that nobody answered or a yes that nothing started on, or a waiting wish that needed no answer and ended because the operator said no to a question of the same chat for the same place | yes |
| The other computer says that it is over there, also when its operator cancelled it | yes |
| The limit of this computer ended it | no, the limit is reached already |
| The operator refused it here, took back his yes here or cancelled it here | no |

A wish that is refused at once makes no transfer and counts nothing. Neither does a repeat with the same `opId`. A wish that gets `changed` because a file changed between the look and the start was stored first, so it counts. The receiving computer counts by the same table, but only a transfer that it has stored. An offer
that it refuses before that takes no place there. It counts among the 100 new ones an hour, and the sending computer counts the failed transfer. A computer
that refuses every offer can so use up the limit of the one that sends. If the count cannot be stored, the transfer ends all the same, and the terminal of the service says so once.

What is left: a chat can wake itself with failures until the limit is reached, within its limit of wake-ups. The operator's no wakes it too and
takes no place, but each of these needs an answer of his.

## Breaks

Every break leaves the complete files on the other computer, and the next try begins with the first file that was not
complete. A file of 50 GB begins again from its start. Going on inside a file comes after the first real transfer.

- The first new try comes after about ten seconds, and the time between two grows to five minutes. After three in a row without
  one new complete file, only a new link begins another. A large file that breaks off again and again is such a case. Tries that end
  because the other computer is away, or says that it is stopped before anything goes, do not count. If it takes the transfer first and
  then says that it is stopped, that is a try. So it cannot have the same file read every five minutes without an end. After the
  third such try the page says that the transfer goes on with the next link. Asking how a transfer ended goes on every five minutes.
- Less than 64 MB in five minutes pauses a transfer and puts it behind the others that wait.
- After seven days without a byte it ends on each computer by itself. One that waits for a new yes then ends as not answered in time, also when its
  question had time left, and the question goes with it. A yes on which nothing went out ends after ten minutes.
- The store never says that something runs without work. After a crash every transfer without work is paused. When all files had gone,
  the sender asks how it ended. If the other computer does not know, the end is "outcome unknown".
- If the received folder cannot give the final name, the files stay, the page shows why, and it is tried again
  by itself, at least every five minutes and also while the sender is away.
- A transfer can be told that the other computer is stopped as often as that is so. No number of such answers ends it. The seven days do.
- If the operator chooses another received folder, every transfer that is not complete ends here, and the record gives that as the reason.
- If the store cannot be written when the work on a transfer ends, the store still says that it runs, and so does the page. Nothing works on it. AgentRelay tries to
  store the pause every five seconds, and then the transfer goes on. A new start of the service stores it as paused in any case.
- What a crash left between making a folder and storing its transfer is removed at the next start.
- Until the start of this part is done, no other computer counts for it. So the order in which the service starts its parts cannot do harm.
  The service does not wait for that start, because macOS can hold the received folder with a question. Meanwhile a connection for files is closed
  before a byte of it is read.
- A stop of the service does not wait for a transfer to finish. It ends the work and every child process that reads, tests, cleans or writes for it, and waits until they are gone.
  That takes a moment, also for one that hangs. If the system does not let go of one, the stop goes on after five seconds. What such a child still says is not stored, and the next start
  asks the disk. After the stop has begun, no other computer counts here, no look at files starts and no transfer is added. On macOS the tool of the system that
  sets the quarantine mark on received files gets no such wait. It can run for a moment longer, and it only sets that mark.

## Ending one, and the word that it is over

The operator can end a transfer on either computer. It ends in the same database step as its line in the record. After that the work stops and
the unfinished part is deleted. One that waits for his answer is refused under Approvals instead. When the receiving computer ends that one,
the question goes too. When everything went, the receiving computer cannot cancel it any more. On the sending one he can, and then this computer stops waiting for the
answer. The end is "outcome unknown", because the files may or may not have arrived under their name. The same end comes by itself when he takes the mark "own computer"
or the pairing back there, or approves another key. What arrives after that changes nothing in the record of the sender.

If the received folder cannot give such a transfer its name, the operator of that computer can ask for the name again or delete the transfer. Both are offered
only after the sender said that everything went, and not while the name is being given. The name asks the rules once more. Deleting ends the
transfer on both computers. If the disk shows that it has its name already, nothing is deleted.

The other computer hears of each end that it cannot know. The word goes over the link that is there anyway and holds the number and whether the transfer failed. If that computer is away, the word waits
for at most seven days, with at most 50 for each computer. It goes at each new link. A word can be lost while a link comes up, so one that is not answered goes
again every five minutes, twelve times on one link. The receiver of the word ends only a transfer
of its own with exactly that computer. It gives the same answer for a number that it does not know. So the word opens no new
way in, and the answer tells nothing. The other computer shows the transfer as "failed" or "cancelled", without a reason. One that
waits for an answer there can only become "cancelled".

## News for the chats

A chat is told what became of its transfers. The lines come with its next `inbox`, beside the messages, as [frames.md](../ar12/frames.md#news-of-transfers-in-the-answer) has them.

| What happened | The chat that asked | The chat that gets the files |
| --- | --- | --- |
| The files arrived | loud | loud, with the path of their folder |
| Refused, cancelled, failed or "outcome unknown" | loud | quiet, and only if the transfer had begun there |
| It waits for the operator again, because the tier fell to A | loud | nothing |
| The operator allowed it | quiet | nothing |
| It waits for his first answer | nothing, the answer to its call said so | nothing |

Loud news may wake the chat. Quiet news waits for its next look at the inbox. A chat hears only of its own transfers, and so does the primary orchestrator. Each computer
stores news for its own chats only.

- **One line for each chat and transfer.** Newer news takes the place of the older, and nothing takes the place of an end. A wish that waited for its turn and then has
  to be asked about is loud too.
- **What a line holds.** The number of the transfer, the time, what happened and fixed words of AgentRelay. When files arrived it also holds how many and how large they are. The chat that
  gets them reads the path, and whether they hold AGENTS.md, CLAUDE.md, GEMINI.md or names that begin with a dot. These names with a dot and the
  last name in the path are the only text of the other computer in a line. At most ten names with a dot are given, each cut to 60 characters, in a field for data.
- **Stored with the end,** in the same database step. So a crash leaves both or none, and "Clear the record" takes no news away.
- **The end counts more than its line.** If the line cannot be stored, the transfer ends all the same, the terminal of the service says so once, and the chat still finds the end with
  `transfer_list`. An answer of the operator is noted again later, until its line is stored.
- **At most 50 lines wait for one chat.** After that the oldest quiet one goes, then the oldest loud one, and the store knows how many are missing. Lines go after seven
  days, and with a chat that is revoked. A new working session under the same name or in the same role gets none of the old ones.
- **Handed over once.** At most ten lines go with one answer. They count as told when the same connection sends its next call. If the connection or the service ends before that,
  nobody knows whether the answer arrived, so they come again with the next `inbox`. A chat can hear a line twice. One can still be lost when the chat
  had sent another call before the answer came, and the connection ended right then. More often the answer reached the connector and not the chat, for example because the user stopped the tool call. The connection stays open, and its next call, which can also be a `wait` that the plugin sends, counts the lines as told. `inbox` with `repeat` then brings the messages of that answer again, but not the lines. `transfer_list` still shows the transfer, and the warning about instruction files stands only in the line. A line that comes again wakes nobody and counts for no limit, and `hello` counts it as
  waiting. While something stops the chat nothing is handed over, and it comes afterwards. A `wait` ends when only news waits, and the chat then calls `inbox`.
- **Wake-ups.** One wake-up covers all that waits, within the same limits as for messages. News never
  counts as a message of the operator, so it passes no limit. At a limit it waits, and the files arrive all the same. While a chat is frozen, paused or over its usage its news is stored and wakes nobody, and afterwards it wakes the chat once.
  News older than 48 hours wakes nobody and stays for the inbox.

## Limits for each other computer

| What | Limit |
| --- | --- |
| Agreed connections, both directions together | 2 |
| Connections that are not agreed | 4, for 5 seconds each. The link has other places |
| Received transfers that are not finished | 4 |
| New transfers in an hour, also refused ones and wishes | 100 |
| Going on, and asking how one ended, in an hour | 120 |
| Connections that say a first word, in an hour | 400 |
| Questions about the size in a minute | 30, and 6 for each chat that asks |
| The list | 40 MiB and 60 seconds. One offer at a time for each computer, two lists read at a time in all |
| Making folders | 5 minutes, for one transfer at a time in all |
| One frame | 32 KB and 30 seconds |
| The sender waits | 15 minutes for its turns, before and after the list together, then five and a half for the work. 22 minutes in all, the list included |
| Going on | One minute from the word to the answer |
| Transfers that run, both directions together | 2 |
| Transfers that go to that computer and are not over | 20 |
| Nothing heard while something is on the way | 30 seconds at the receiver, 90 while it waits for `all`. 90 at the sender |
| Listing the folder again, or giving the final name | 7 minutes |
| Words that a transfer is over, and answers to them, in a minute | 200 |
| Words that there is room again, in a minute | 10 |

Another computer waits for a list at most 60 seconds for each two before it. With folders it waits up to 5 minutes for
each one before it, and that keeps nobody from a list. A list stays in memory while it waits for its folders, so
there can be one of each computer.

**Twenty that are not over.** This is about how many are open at one time, and not about the 100 new ones that a chat may start in an hour. A computer can say that it has room and then answer "held" to each offer. Such transfers are not counted by the limit in a
row before they end. So once there are 20 of them, the next one is not made before one ends. The chat that asked is told that its transfer waits for its turn or for the other computer, and
not which of the two. The page Files shows the 20. When a place is free, every wish that waits looks at its files once, at most four at a time. So ten waiting wishes can start 20 looks, although only two
transfers run at once. A yes ends after ten minutes if nothing started, and a transfer that needed no question ends after a day. A transfer
that is there already and gets a new yes goes on, because it takes no new place.

The numbers of connections, offers and questions are in memory, so a restart begins them again. A list of 20,000 very long names can be more
than 40 MiB. The sender refuses it before it makes a connection.

A paused transfer keeps no space for itself. It is asked about its space again when it goes on. Its seven days
begin at the last try that brought a byte.

## What is not built or tried

- The operator cannot start a transfer from the page, and a chat cannot cancel one.
- A chat names the receiver by its id only, and not by its role.
- The orchestrator hears nothing of the transfers of other chats, and a receiving chat is not told when the limit in a row stops a transfer.
- Two AgentRelay services with different data folders on one computer can both choose the same received folder. Nothing stops that. Each one takes
  the unfinished parts of the other for something that a crash left, and deletes them when it cleans up. Files that have their final name stay. One service
  for each user, which is what the program sets up, cannot get into this.
- Packing, and going on inside a file.
- The number that the system gives a drive can change at a restart of the computer. A transfer that is paused over one can then end as "changed".
- The least speed counts all of one transfer, so it also pauses one that waits long for its own disk.
- Sleep, a break of the network and a large file between two real computers. The tests use two services on one Mac, and
  [the first real try](checks.md#the-first-transfer-between-two-real-computers) sent only small files.
- More than three small transfers to and from one Windows computer. [The check of the paths](checks.md#windows)
  skipped the file whose content is only in the cloud: whether a look fetches it, whether it is listed as a
  file and not left out as a link, and whether reading it ends in time is not known on Windows.
