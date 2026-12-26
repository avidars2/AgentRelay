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
is read. The operator sees no new machine and no warning because of it. The key, the link and the mark as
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
| 1 | Over the link: number of files and bytes | Ready, or one of five states of the received folder. Missing space in whole GB |
| 2 | `open`: number, both chats, kind, first name, files, bytes, digest of the list | `no`, or `working` until its turn comes, then `go` |
| 3 | `list`: the names and sizes in parts | `working` while it makes the folders |
| 4 | | `take`, or `no` with a fixed code |

Each frame has one byte for its kind and four for its length. The length is compared with what the kind may
have before memory is taken. A frame that is not expected ends the connection. The rules of the operator
are asked at the offer, before the disk and before the record.

After a break the sender says `again` with all that it had offered. Every field has to be the same, and so has
the key. The connection before it is closed first. With `ask` the sender hears how a transfer ended. For a
number that is unknown and for one of another computer the answer is the same.

The sender accepts no more complete files from `take` than it has ever sent. A place inside a file and a packed
piece have their fields, but both are refused until they are built.

## Limits for each other computer

| What | Limit |
| --- | --- |
| Agreed connections, both directions together | 2 |
| Connections that are not agreed | 4, for 5 seconds each. The link has other places |
| Received transfers that are not finished | 4 |
| New transfers in an hour, also refused ones and wishes | 20 |
| Going on, and asking how one ended, in an hour | 120 |
| Questions about the size in a minute | 30, and 6 for each chat that asks |
| The list | 40 MiB and 60 seconds. One at a time for each computer, two in all |
| One frame | 32 KB and 30 seconds |
| The sender waits | 15 minutes for its turn, then five and a half for the work |

The numbers are in memory, so a restart begins them again. A list of 20,000 very long names can be more
than 40 MiB. The sender refuses it before it makes a connection.

A paused transfer keeps no space for itself. It is asked about its space again when it goes on. Its seven days
begin at the last try that brought a byte.

## What is not built or tried

- Sending the files, stopping, and going on with the next whole file. That is the next part.
- The rules for the two chats. This part has a place for them, and the tests fill it.
- Two real computers, a firewall, wireless, sleep, and Windows. The tests use two services on one Mac.
