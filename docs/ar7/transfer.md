# AR7 · How two computers agree on a transfer

This is the first part of the fourth piece of AR7. It goes from the question "is there room?" to the
moment before the first byte of a file. No file goes over the connection yet, and nothing in the running
program uses it. The code is in `src/dashboard/transfer/`: `wire.ts` reads and writes frames, `talk.ts`
holds the talk. The words for each end are in `dashboard/src/shared/progress.ts`.

## The connection

Each transfer has a connection of its own, on the port that the two computers use anyway. In the handshake
it asks for the name `agentrelay-ar7`. The link that carries messages and freezes asks for `agentrelay-ar4`.
A version without transfers refuses the new name, and a computer offers it only when this part is switched on.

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
| 3 | `list`: the names and sizes in parts | `working` while it makes the folders |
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
sender tries again later. This part has only the places for both. The rules behind them come later.

After a break the sender says `again` with all that it had offered. Every field has to be the same, and so has
the key. The connection before it is closed first, and the receiver waits up to 20 seconds until its own work on it has
ended. If that takes longer, the answer is `crowded`, and the sender tries again. With `ask` the sender hears how
a transfer ended. For a number that is unknown, for one of another computer and for one from before a new key
the answer is the same. A number from before a new key is `known` to `open` and `key` to `again`. Only what arrived has a
digest, and it always has one.

If nobody has asked about the size on this link yet, going on and asking do it themselves, with no bytes and no chat.

The sender accepts no more complete files from `take` than it has ever sent, and no fewer than the other
computer has named before. A place inside a file and a packed
piece have their fields, but both are refused until they are built.

## Limits for each other computer

| What | Limit |
| --- | --- |
| Agreed connections, both directions together | 2 |
| Connections that are not agreed | 4, for 5 seconds each. The link has other places |
| Received transfers that are not finished | 4 |
| New transfers in an hour, also refused ones and wishes | 20 |
| Going on, and asking how one ended, in an hour | 120 |
| Connections that say a first word, in an hour | 400 |
| Questions about the size in a minute | 30, and 6 for each chat that asks |
| The list | 40 MiB and 60 seconds. One offer at a time for each computer, two lists read at a time in all |
| Making folders | 5 minutes, for one transfer at a time in all |
| One frame | 32 KB and 30 seconds |
| The sender waits | 15 minutes for its turns, before and after the list together, then five and a half for the work. 22 minutes in all, the list included |
| Going on | One minute from the word to the answer |

Another computer waits for a list at most 60 seconds for each two before it. With folders it waits up to 5 minutes for
each one before it, and that keeps nobody from a list. A list stays in memory while it waits for its folders, so
there can be one of each computer.

The numbers are in memory, so a restart begins them again. A list of 20,000 very long names can be more
than 40 MiB. The sender refuses it before it makes a connection.

A paused transfer keeps no space for itself. It is asked about its space again when it goes on. Its seven days
begin at the last try that brought a byte.

## What is not built or tried

- Sending the files, stopping, and going on with the next whole file. That is the next part.
- The names of what was left out of a folder, such as links. The offer does not carry them yet, so the other computer does not
  hear of them.
- The rules for the two chats, the limit and the freeze. This part has a place for them, and the tests fill it.
- After `take` the receiver waits, and nothing here ends a sender that stays silent.
- Two real computers, a firewall, wireless, sleep, and Windows. The tests use two services on one Mac.
