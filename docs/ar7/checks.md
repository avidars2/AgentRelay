# AR7 · The checks before a file is sent

This is the first piece of AR7. It decides whether a file or folder of one computer may be
read for a transfer, and it reads it. [The second piece](approved-folders.md) keeps the approved
folders and asks the operator. [The received folder](received-folder.md) is the place for what arrives.
[How two computers agree on a transfer](transfer.md) has the connection. A chat starts one with the tool `transfer_send`. The page Files shows the approved
folders, the received folder and the record, and questions stand under Approvals. The code is in `src/dashboard/transfer/`, and the words for each refusal are in
`dashboard/src/shared/transfer.ts`.

## The order for one file

1. The text of the path is checked before the system is asked anything.
2. The path is compared with the closed places by its text.
3. The path is followed one step at a time, then resolved to the name that the disk has.
   Steps 1 and 2 are repeated for each step and for the result. The numbers of all
   folders on the way are compared with those of the closed places as well.
   A short name of Windows, such as `GIT~1`, is judged by its long one.
4. An approved folder has to hold the real path, part by part and exactly. When a path that was named in an approved folder ends
   outside of them all, the answer is `leads_out`. That holds for a link and, on every system, for a folder on the way that was moved meanwhile.
5. The real path is opened, never the given one. macOS is told to refuse a link anywhere in it.
6. The open file has to be a plain file on the drive of its folder, and the
   same file in the same state as when it was looked at.
7. Only this open file is read. At the end it is looked at again.

A child process does this work, one for each job. It is ended after ten seconds without an
answer, or at once when the job is stopped or the service ends. If the service is killed hard
while its child hangs in a call of the system, the child stays until that call comes back. It
can only read, and nobody gets what it read. Four children look or list at once, and four more
read. Sixteen jobs of each kind wait for a place, and more are refused.

In the child, Node refuses to write with its file functions, to start a program and to make
code from text. `node:sqlite` could write all the same, so it is switched off there. Node does
not block a network or signals to other processes of this user. The child loads nothing that
uses them, and a test follows its imports.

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
| Files whose sizes add up to more than 9,007,199,254,740,991 bytes | The number would not be exact, and the store could not give it back. A file that takes no room on the disk can claim any size |

A file can have a second name on the disk (a hard link). A local `git clone` and some package managers make many of them. Such a file is sent like
any other, wherever its other name is, unless it is one of the keys and sign-ins below. Only the place that was named counts. A question about
a file that was named by itself says that it has another name, and not where, because AgentRelay cannot see that. A question about a folder does not say it: after
a local clone it would be true for hundreds of files. With both names in a sent folder it goes as two files and counts twice in the size.
A change through the other name is a change of the file, and so is a new name.

In the received folder AgentRelay never writes into a file that was there before. A file that gets a second name while it comes in is
not accepted, if it still has it at the end.

A file in an approved folder that is on another drive counts as a file outside. In a sent folder it refuses the folder.

Two things in a folder are left out and named, and the rest goes:

- A link, wherever it leads and also when it leads nowhere. It is never followed, and nothing behind it is looked at. On
  Windows this holds for a junction and every other reparse point too.
- A file named `.git`, as a worktree or a submodule has it. It only says where the repository lies on this computer. It is
  never opened, so one with a second name or on another drive is left out too and does not refuse the folder.

The list for the other computer, the question to the operator and the record tell of them. Each has its path in the folder and a reason
from a fixed list. More than 1,000 of them refuse the folder. A folder with nothing else in it goes as an empty one. When one
comes, goes or gets another name after the question, the yes does not hold any more.

A folder named `.git` goes along like any other, with the history of the repository and its hooks. The question and the record carry a
mark for it, and the computer that receives sets its own from the list that it checked.

A folder of any name gets the mark too when `HEAD`, `objects` and `refs` lie side by side in it, because Git takes it for a repository. The same
holds for `HEAD` beside a file `commondir`, which tells Git where the other two are. The sent
folder itself counts as well. **No mark does not mean that there is no repository.** The mark does not see
a repository in an archive or in a bundle of Git, or one that a chat puts together after the arrival.

What to know about a `.git` that goes along:

- **The secret check sees into no object of Git**, neither packed nor loose. A key that was committed and deleted later goes along unseen.
- **It does not know a password in the address of a remote**, such as `https://name:password@example.com` in `.git/config`. The check would have to
  refuse every such address, and many packages have a made-up one in their guide. It does find a token there whose form it knows.
- It can hold what is left out elsewhere: what a committed link leads to, and full paths of this computer in `.git/worktrees`.
- A yes for a repository in use ends easily. `git status` and `git fetch` write into `.git`, and that is a change.
- A branch with a name that some computer cannot store, such as `aux`, refuses the folder.

Everything else that cannot be sent refuses the whole folder: a closed place, a name that Windows cannot
store, two names that differ only in capitals or in the form of an accent, or more than
20,000 files and folders refuse all of it. The child steps into each folder while it lists it
and while it follows a path, and asks the system where it is. So a swap of a folder above
brings in no name, size or time from elsewhere. `.DS_Store`, `Thumbs.db`, `._` files and the
icon file of macOS are left out and counted.

A folder that changes while it is being listed is refused. One that was already listed is not
looked at again. A changed file is noticed when it is opened. A new file is noticed only when
the folder is listed again after the sending, which a later piece does.

## Closed places

They stay closed inside an approved folder, and a switch for the secret check does not open them.

- Everything directly in the home folder whose name starts with a dot, and what a link with such a name leads to.
- `.ssh`, `.gnupg`, `.aws` and `.git` anywhere. `.git` counts as a file too. Only as a folder in a folder that is sent does it go along. A chat cannot name it, or
  anything in it, by itself.
- `~/Library` on macOS and `AppData` on Windows. iCloud Drive and other cloud folders lie in `~/Library`, so they are closed as well.
- All that lies beside the own home folder in `/Users` or `C:\Users`, also `/Users/Shared`.
- The folders of the system and of programs, the trash, and all of `/private` with the temporary folders of macOS.
- On macOS also `Library` and everything that starts with a dot in a home folder on another drive, such as `/Volumes/<drive>/Users/<name>`.
- On Windows also `Windows.old`, `Boot`, `NTUSER.DAT` in the home folder and the `Users` folder of each other drive.
- The folders that `CLAUDE_CONFIG_DIR`, `CODEX_HOME` or `GEMINI_CLI_HOME` name.
- The data of AgentRelay and the checkout that the service runs from.

A home folder, a folder that holds one, and the top of a drive cannot be sent as a whole.

These are closed by their path. A file in them that has a second name elsewhere is not closed there, with two exceptions. Files directly in the home folder
with a dot in front are known by their numbers. So are the files in a short list of places where keys and sign-ins lie:

- `.ssh`, `.gnupg`, `.aws`, `.azure`, `.kube`, `.docker`, `.config/gh` and `.config/gcloud` in the home folder, and `~/Library/Keychains` on macOS.
- The sign-in files of the clients: `.credentials.json` and `.claude.json` of Claude, `auth.json` and `.credentials.json` of Codex, and `oauth_creds.json`, `mcp-oauth-tokens.json`
  and `gemini-credentials.json` of Gemini, in their usual folders and in those that the three settings above name.
- The data of AgentRelay.

What to know about this list:

- Each child reads the names there when it starts, and opens no file. It takes at most 2,000 entries of each place and four folders below each
  other, and half a second for all. What lies on top comes first. **A file over one of these limits is not known by its number**, so a
  second name of it goes. The same holds for a place that cannot be listed, for example because this user may not read it.
- These tools can keep their files elsewhere, by settings such as `KUBECONFIG`, `GNUPGHOME`, `AWS_SHARED_CREDENTIALS_FILE`, `DOCKER_CONFIG`, `GH_CONFIG_DIR`,
  `CLOUDSDK_CONFIG` or `AZURE_CONFIG_DIR`. AgentRelay does not look at them.
- **The names of the sign-in files are a best guess and may be incomplete.** Only `~/.claude.json` is confirmed in this project, and that one is
  closed as a dot file of the home folder anyway. The Google client that this project uses is Antigravity. Where it keeps its sign-in is not known here, so that file is not on the list.
- It does not follow a link in these places. A key that is only linked from there is closed only when its own place is.
- All of `~/Library`, `.local` or `.cache` is not on it. The stores of package managers lie there, and their files have second names in many projects.
- A `.env` or `.netrc` in another project cannot be closed this way, because AgentRelay does not know where they are.

The answer for a closed place is the same whether something is there or not. It does not say
which place in a folder was closed. Otherwise a chat could find out what lies in places
that its own client keeps from it. The text of a short name of Windows does not say that it leads to a closed
place. So such a name gets the answer of a name that is not there, also when it is. A link asked for by its short name gets it too.
Short names are known by the `~` in them. One without it, which only an administrator can set, is not seen.

## The secret check

It looks at the name of the file and at the same bytes that are sent, with the list in
`dashboard/src/shared/secret.ts`. Two pieces share 128 KB, so a secret on their border is
found. UTF-16 text is looked at too. Names such as `.env`, `prod.env`, `.npmrc`,
`credentials.json`, `terraform.tfstate`, `id_rsa` and `server.pem` are known, and copies of key
files such as `id_rsa.bak`. The answer names the file and the kind of secret, never the text.

Pieces that were handed on before a hit are not called back. Whoever takes them has to throw them away.

It misses secrets in archives, packed files and all objects of Git, passwords in the address of a server, AWS secret keys, short passwords, passwords
without quotes, all text in UTF-32, and a token longer than 128 KB on a border, which is about
64,000 characters in UTF-16. A harmless file can be refused too, such as a Keynote presentation,
because its name ends in `.key`.

## What remains

- **A chat with a shell can copy any file that it can read into an approved folder and
  send it from there.** No check of a path stops that. The checks protect files that
  AgentRelay can read and the chat cannot, and they stop mistakes. Against a copied key
  only the secret check helps.
- **A second name of a file can be made without reading the file.** If a client lets its chat do that but not read the
  file, the chat can put the second name into an approved folder, and AgentRelay reads the file for it. The same holds for a
  file whose own place is closed. The owner accepted this. Two things still stand:
  - The files that are known by their numbers, see the closed places. A second name of `~/.netrc` stays closed anywhere while `~/.netrc` is that file.
    When a program replaces it by a new one, as many do when they save, the old content under the second name is not closed any more.
  - The secret check, but only where the approved folder has it on. It reads the file. Its rules about names, such as
    `.env` or `id_rsa`, see only the new name.
- **A refused file is known by its number too**, so another name of it is refused by itself and in a folder. Of a refused folder only the folder
  is known. A file in it that has a second name in an approved folder can go by that name.
- **A program that holds a file as shared memory can change it while it is read**, and this does not show as a change. It is the same for a file with one
  name. The bytes that go are those that the secret check saw.
- On Windows Node has no way to refuse a link while it opens a file. There the child compares the
  path again after the opening and after the reading. It names the file from the folder that it stands in, but on Windows
  Node probably makes a whole path of that again. What helps is that Windows does not rename a folder that a process stands in, nor one above it.
  Windows also only repeats the text with which the child entered a folder, and that says nothing when the folder was moved away or became a
  link. So after each step the child asks the disk where the text leads, and the folder there has to be the one that it stands in. A moment is left
  between this question and what comes next. Whether that is enough is only partly shown: in the check on one Windows
  computer nothing from outside came through, but in 41 lines Windows did not allow the swap at all. The
  times of a file can be set back there, so a change can go unnoticed when its size stays the same.
- A drive that gives every file the number 0 is refused on Windows, because the numbers tell one file from another.
- On Windows a folder with a path of more than about 260 characters may be refused, because the
  child cannot step into it.
- A file made to slow the secret check down can use up the ten seconds of a piece. It is refused
  as too slow. One that stays just below that in each piece makes a transfer very long.
- A folder that this user may not enter is refused as changed. The true reason could tell what
  lies in a closed place.
- On Windows it is not known what a look at a file whose content is only in the cloud does: whether it fetches the
  file, whether the file is listed as a file and not left out as a link, and whether reading it ends in time. The
  check skipped that line ([Windows](#windows)).

## Windows

Sending and receiving are allowed on Windows since 27 December 2026. On a Mac the rules for Windows are tested as
text only. `tests/ar7-windows-check.ts` tries them on a real computer:

    npm run build
    mkdir C:\agentrelay-check
    node dist/tests/ar7-windows-check.js --work C:\agentrelay-check --cloud "<your cloud folder>"

Start it in a normal terminal, without administrator rights. It works in a new folder of its own inside the
one that `--work` names and in one inside the cloud folder, and removes both unless it is stopped in the middle. The folder of `--work` itself
stays. Without `--cloud` it skips the file whose content is only in the cloud.

The sync of the cloud program has to be running for the run with `--cloud`. If it is paused, the check waits three minutes and then says "skipped" and
"the cloud program did not free its space". With `--cloud` this line has to pass, so the check then ends with 3.

`--work` has to name a folder that is there, on a local drive, not below `\Users` and not in a folder of Windows. The temporary
folder lies below `C:\Users`, and there everything outside the home is closed. A file outside would then be
refused without any link, and the lines about links would prove nothing. Without a fitting folder the check does nothing, says so and
ends with 4. It does the same when the cloud folder is not named by a full path with a drive letter.

One line makes an empty folder a junction in place, with `New-Item` of PowerShell. This was seen to work once on a real Windows computer, on 27 December 2026 with
Windows PowerShell 5.1: the folder kept its number and was a junction. `-Force` must not be used there. With it the command failed, and the folder was gone afterwards.

Keep the whole output of the check. The skipped lines and the line that begins with `info` matter as well as the end code.

Let it finish, and do not close its window. If it was stopped, this can stay behind:

- Drive letters. `subst` shows those for a folder, and `subst X: /D` removes one. `net use` shows a mapped drive, and
  `net use X: /delete` removes it. Remove these first.
- The folders named `agentrelay-paths-...` in the work folder and in the cloud folder. The one in the cloud folder holds a file of about 32 MB, and
  a copy can stay in the recycle bin of the cloud. Delete these folders by hand.

**It passed on 27 December 2026, with one line skipped.** The first run was on 27 December 2026 in a normal terminal, on Windows 10.0.26300 with Node 24.19.0, and it failed: 4 lines failed and
2 were skipped. The causes:

1. A file in a folder that was typed in other capitals was refused as changed. That was a fault of AgentRelay, on the safe
   side. The end of the way is now compared as described under "What remains".
2. A junction to a folder outside was refused as closed, because the check worked in the temporary folder. The fault was in the check.
3. A symbolic link to a file outside failed for the same reason. A drive letter for a folder passed for this wrong reason.
4. The line about a junction that comes in before the opening expected "changed". Windows most likely did not let the check rename a folder that
   the child stands in, so there was no swap. The line now says when that is so, and then the right file has to be read whole.

The first three failures also ended their groups, so some lines did not run then. They ran and passed in the second run. The check has new lines for folders in other
capitals. The two skipped lines were a short name, where the check may have asked Windows in a wrong way, and the file in the cloud, because the sync was paused.

These lines may not be skipped: a mapped network drive, a link to a network path, a drive
letter for the home and for the folder of all homes, which `subst` makes, an empty folder that PowerShell makes a junction in
place, and with `--cloud` the file whose content is only in the cloud. Looking at one of the first two can send the sign-in of the user to another computer. Not every normal
terminal can make them. In the first run the normal one made the mapped drive. When the check ends with 3, the last line names what is not proven. A second run
as an administrator can help with the mapped drive, the link to a network path and the letters. It does not help with the junction in place or the file in the
cloud. For those, do not run again and look at the output first. The check ends with 3 while one
of these lines is skipped, with 1 when a line failed, with 4 when it did nothing because of `--work` or `--cloud`, and with 0 otherwise. Each line about a
swap also says whether Windows allowed it. Where Windows did not, the line shows only that the right file came through. The line that begins with
`info` is no result. It says how this computer reads a name from the folder that a process stands in. The check does not try the real closed places of that
computer, because it uses a made-up home folder, and it does not try the end of a hanging child.

The second run was on the same day, in a normal terminal, on Windows 10.0.26300.10251 with Node 24.19.0, on revision
`64a9b0e02414aa6c05d79bf6484044ae3f1f7718`. It ended with 0: 158 lines passed, none failed, 1 was skipped, and 1 line
was `info`. The first run ended with 1. No run as an administrator was needed, because the mapped drive, the link to a
network path, the drive letters and the junction in place passed. In 41 lines Windows did not allow the swap, among
them both lines about a junction that comes in before the opening. Those lines show only that the right file came
through. Of the 47 lines that begin with "a swap", 8 had a real one, all at the first or the last look. So the comparisons after
the opening and after the reading have not met a real swap on Windows, and "and it is noticed" passed without one. The `info`
line said that "./name" goes by the text of the folder on this computer, as "What remains" expects.

**The skipped line is "a file whose content is only in the cloud".** The second run was started without `--cloud`,
because the sync of the cloud program is kept off on that computer. So this is not proven on Windows, and three things
are not known there:

- whether a look at such a file fetches it,
- whether it is listed as a file and not left out as a link,
- whether reading it ends in time.

The owner accepted this on 27 December 2026 and allowed Windows with this gap. `passedOnWindows` in
`src/dashboard/transfer/reader.ts` is `true` with this record.

What ran there was the check on one Windows computer. The first real transfers came after it, see below. On Windows the page
proposes no received folder; the operator types one.

## The first transfer between two real computers

The owner tried it on 28 December 2026, at about 02:20 to 02:35 UTC, on revision `b0b2384f538a76b090b1939644ec45f3068a184a`, between a Mac and a Windows laptop
in one private network. The two were paired before. One new chat on each computer took part, an orchestrator on
the Mac and a builder on the laptop, both at tier B, with role communication limits of tier B in both directions. Both chats were Claude Code 2.1.358 in
the VS Code panel, signed in with a Claude subscription. No API credits were used.

| What was sent | Asked | Result |
| --- | --- | --- |
| A text file of 72 bytes, Mac to laptop | Yes, allowed once | It arrived. |
| A text file of 69 bytes, laptop to Mac | Yes, allowed once | It arrived. |
| A folder with three text files, Mac to laptop, out of a folder approved for this chat | No | It arrived. |
| A text file beside the approved folder, Mac to laptop | Yes, refused | Nothing arrived. |

- The SHA-256 of all five files that arrived is that of the originals. The received folders held no unfinished parts.
- For the first two transfers the owner saw the receiving chat start by itself, without a text of his. The one on the laptop said what had arrived and
  where, had not opened the file, and offered to show it as data. For the folder this was not written down.
- "Allow once" has to be pressed twice, on the page and in the window that opens. At the first transfer the chat still read "asked" after the
  owner thought he had allowed it. The second press is the likely reason. This was not looked into further.

Not tried: a large file, "Freeze all" during a transfer, a pause and going on, sleep, a break of the network, two networks, a file whose
content is only in the cloud, a picture, another client than Claude Code, and Linux.
