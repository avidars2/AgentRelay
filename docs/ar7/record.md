# AR7 · The record of transfers

This piece of AR7 keeps what chats asked to send and what came of it. [The part that sends](transfer.md) writes most of it. The service
gives the record to the page at the machine, and the page Files shows it there. A chat reads its own lines with the tool `transfer_list`.
The code is in `src/dashboard/transfer/record.ts`.

## What a line holds

- The id, which the sending service makes at random. It always goes with the number of the sending
  computer, because another computer can use the same id.
- Both chats and both computers, by their numbers.
- What allowed it: an approved folder, a yes for once, or a yes that also approved the folder. A transfer that came in has none of
  these, because the question comes up on the other computer. Its line has what that computer says instead: that the operator said yes there, or that it
  did not have to ask him. The page shows it as the word of that computer.
- The state, from one closed list, and when it was first in each state.
- The number of files, the size, and the digest of the list of names and sizes. At the end also how
  much arrived and the digest of the contents.
- How many links and `.git` files of a folder were left out, with their names while the list is kept, and whether a repository went along.
- Why it ended, as a fixed code.
- The full path on this computer, in a field of its own. Several named files each have their own.
- The reason that the chat gave, marked as its words.
- What the other computer says came of it, marked as its claim. A claim moves no state.

"Outcome unknown" is a state of its own. It is for a crash while the last check ran, when nobody can
tell whether the files are complete at the other end.

A transfer that stands still can become a question again when a tier is lowered to A. That is the only way back. Its first times stay.
The path of what arrived is stored once, with the arrival.

## Who can read and change it

Only the service writes it. No frame, route or tool changes a line. The one action that
reaches it clears it, and only the operator at the machine can do that.

A chat can only learn of transfers that it sent or received on this computer. It gets the same answer for
the transfer of another chat as for one that does not exist. It is not told what allowed a transfer, and it
gets no digest. Until a transfer was offered to the other computer, its chat gets only the id, the state
with its times, the receiver, why it ended, and its own words. So it cannot use a question to learn where a link leads or how
much lies in a folder that it cannot read. After that it also gets the number of what was left out, with at most the first 20 names. One that is too long is skipped.
The tool shows the last 50 transfers of the chat, and says when there can be older ones. With the id a chat also finds an older one that it sent itself, and not one that came for it.

**The record is no proof.** It is a table in the store of AgentRelay on this computer. Every program that
runs as the same user can read and change it.

Nothing of the record leaves the computer. The page at the machine reads it at two addresses, `/api/transfers` for the
lines and `/api/transfers/files` for one line with its files. They need the session and the proof of
that page, like the history. An answer holds at most 50 lines or 500 files and stays below 1 MB. The view of the page has
only a number, `recordVersion`. It changes with the record, so the page knows when to read it again.

A line also says who said its state, this computer or the other one, and it has the name of what was sent. The name is
taken from the path or the list of the line and is kept no longer than those. A folder that comes in has the name that the other computer gave
it, which stays as long as the line. A chat gets neither.

## How long it is kept

Lines stay until the operator clears them. Lists of files are kept for the last 200 transfers and for at
most 200,000 rows. The names of what was left out count as rows. After that a line has only the digest of its list. Lists of transfers that wait or
run stay longest, and those of questions that came to nothing go first.

A refused call has no line. AgentRelay counts refused calls for each chat and hour, and refused offers
of other computers for each computer and hour. The count of refused calls is written at most once in five seconds
for each chat, and the calls in between are added with the next write. When the service ends, those not yet written are lost.

A line keeps the numbers of its two chats. Each page of the record brings their names, so a chat that left the list is still named there,
with "no longer listed" after its name. When the store has no name for a chat, the page says "a chat that is not listed any more".

Clearing removes all lines that are over, and leaves one with the time and the number. What waits or
runs stays. No limit starts again:
refusals, the hourly counts of now and of the hour before, and the count of transfers all stay.
Paths of refused questions stay in the list of questions as long as the working session of the chat,
because a refusal could not hold without them. Nothing ends a working session without an end by itself, so there they stay until the operator revokes it. Those of other ended questions stay there for a day.
Clearing does not wipe the disk, so parts of old lines can remain in the file of the store or in a backup.

## The count for the limit

A transfer is counted once, with the time, in the same database step in which it first runs. Going on
after a break does not count again, and a refused offer never counts. The count is one number outside the record.
See [the limit](receiving.md).
