# AR7 · The checks before a file is sent

This is the first piece of AR7. It decides whether a file or folder of one computer may be
read for a transfer, and it reads it. Nothing in the running program uses it yet. There is
no list of approved folders, no received folder, no page and no connection to another
computer. The code is in `src/dashboard/transfer/`, and the words for each refusal are in
`dashboard/src/shared/transfer.ts`.

## The order for one file

1. The text of the path is checked before the system is asked anything.
2. The path is compared with the closed places by its text.
3. The path is followed one step at a time, then resolved to the name that the disk has.
   Steps 1 and 2 are repeated for each step and for the result. The numbers of all
   folders on the way are compared with those of the closed places as well.
4. An approved folder has to hold the real path, part by part and exactly.
5. The real path is opened, never the given one. macOS is told to refuse a link anywhere in it.
6. The open file has to be a plain file on the drive of its folder, with one name, and the
   same file in the same state as when it was looked at.
7. Only this open file is read. At the end it is looked at again.

A child process does this work, one for each job. It is ended after ten seconds without an answer, or
at once when the job is stopped. Node lets it write nothing and start no program. It loads
no database and no network code. Node itself does not block these two there.

## What is refused

| What | Why |
| --- | --- |
| A path that is not full, or that has `.`, `..`, an empty part or a control character in it, more than 4,096 characters or more than 64 parts | Its text can mean something else to the system than to AgentRelay |
| On Windows a network path, a path without a drive letter, a second colon, a dot or space at the end of a part, or a device name such as `NUL.txt` | Looking at a network path can send the sign-in of the user to that computer. The others lead to another file than the text says |
| On macOS `/.vol`, `/dev`, `/net`, `/Network`, other names with a dot at the top of the drive, and `..namedfork` | They reach a file in another way than by its place |
| A closed place, see below | |
| A drive that macOS does not call local | It belongs to another computer |
| A pipe, a device or a socket | Opening one can wait without end |
| A file that changed since it was looked at | The operator or the rules decided about another state |
| A file that does not open or answer in ten seconds | Its content can be in a cloud folder only. A later try can work once it is here |
| A file that looks like it holds a secret, when the check is on | See below |

A file in an approved folder that has a second name on the disk, or that is on another
drive, counts as a file outside. In a sent folder it refuses the folder.

A folder is sent whole or not at all. A link, a closed place, a name that Windows cannot
store, two names that differ only in capitals or in the form of an accent, or more than
20,000 files and folders refuse all of it. `.DS_Store`, `Thumbs.db`, `._` files and the
icon file of macOS are left out and counted. A folder that changes while it is listed is refused.

## Closed places

They stay closed inside an approved folder, and a switch for the secret check does not open them.

- Everything directly in the home folder whose name starts with a dot, and what a link with such a name leads to.
- `.ssh`, `.gnupg`, `.aws` and `.git` anywhere. `.git` counts as a file too.
- `~/Library` on macOS and `AppData` on Windows. iCloud Drive and other cloud folders lie in `~/Library`, so they are closed as well.
- All that lies beside the own home folder in `/Users` or `C:\Users`, also `/Users/Shared`.
- The folders of the system and of programs, the trash, and all of `/private` with the temporary folders of macOS.
- The folders that `CLAUDE_CONFIG_DIR`, `CODEX_HOME` or `GEMINI_CLI_HOME` name.
- The data of AgentRelay and the checkout that the service runs from.

A home folder, a folder that holds one, and the top of a drive cannot be sent as a whole.

The answer for a closed place is the same whether something is there or not. It never says
which place in a folder was closed. Otherwise a chat could find out what lies in places
that its own client keeps from it.

## The secret check

It looks at the name of the file and at the same bytes that are sent, with the list in
`dashboard/src/shared/secret.ts`. Two pieces share 128 KB, so a secret on their border is
found. UTF-16 text is looked at too. The answer names the file and the kind of secret, never the text.

Pieces that were handed on before a hit are not called back. Whoever takes them has to throw them away.

It misses secrets in archives and packed files, AWS secret keys, short passwords, passwords without quotes, and a token
longer than 128 KB on a border. A harmless file can be refused too, such as a Keynote
presentation, because its name ends in `.key`.

## What remains

- **A chat with a shell can copy any file that it can read into an approved folder and
  send it from there.** No check of a path stops that. The checks protect files that
  AgentRelay can read and the chat cannot, and they stop mistakes. Against a copied key
  only the secret check helps.
- On Windows a small gap stays for somebody who swaps a folder at the right moment. Node
  has no way there to refuse a link while it opens a file. The path is compared again after the opening
  and after the reading.
- While a folder is listed, a swap back and forth can put a name from outside into the
  list. That file is then not found, or refused at the opening.
- A file made to slow the secret check down can use up the ten seconds. It is not sent, but
  the reason then says that its content is not here.

## Windows

Sending from Windows is off, with a fixed reason. The rules for Windows were tested on a
Mac as text only. `tests/ar7-windows-check.ts` tries them on a real computer:

    npm run build
    node dist/tests/ar7-windows-check.js --cloud "<your cloud folder>"

Start it in a normal terminal, without administrator rights. It works in a new folder in
the temporary folder and in one inside the cloud folder, and removes both. Without
`--cloud` it skips the file whose content is only in the cloud. It has not been run yet.

When it has passed, `passedOnWindows` in `src/dashboard/transfer/reader.ts` is changed to
`true`, in the same change that records the result. Lines that say "skipped" have to be named there.
