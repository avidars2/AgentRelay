# AR7 · Approved folders and the question

This is the second piece of AR7. It keeps the list of approved folders and the questions about
files outside them. A chat asks with the tool `transfer_send`, see
[how a chat asks](transfer.md#how-a-chat-asks). The page
shows the questions under Approvals. The list of approved folders
is on the page Files. The code is in
`src/dashboard/transfer/`, mostly in `desk.ts`. [The checks](checks.md) are the first piece.

## Approved folders

Adding one takes two steps. The first looks at a path and shows where it really leads, how many
files are in it as far as two seconds allow, and which places in it stay closed. The second names
that look and the real path. The path is looked at again and refused when it leads elsewhere by now, or when
another folder took the place of the one that was shown.

A folder that is the received folder, lies in it or lies around it is refused at the look, and again when it is added. What
arrives from another computer could be sent on from there without the operator. He approves a folder beside it, or chooses [another received folder](received-folder.md) first.

An entry says who may send from it: every chat of this computer with a working session, or named
roles and chats. The secret check is on when a folder is added, and the operator can switch it off
for one entry. It is off for a file only when every entry that this chat may use and that holds the
file has it off. For a sent folder, entries for folders inside it count too. An entry with the check on counts
also when the name of its folder got another spelling. Closed places stay closed.

A chat can be named only while its working session runs, with or without an end. A named chat that left [the list](transfer.md#a-chat-that-takes-part-stays-on-the-list)
stays in the entry with its name, marked "no longer listed", and can send nothing. When the operator changes the entry, it is taken off.

An entry holds the real path. When that path leads to another place later, the entry stops working
and the page says so. AgentRelay does not follow it.

A link in an approved folder is followed only while it stays in the approved folders of this chat. When it leads out,
the answer is `leads_out`, and the chat has to name the real path. A path gets the same answer when a folder on it was moved out during the
look. For a link, AgentRelay decides this from its text and does not look at what it leads to. A file, a folder, a locked folder, a closed place and nothing at all get the same answer. A link to
something in an approved folder that is not there is answered with `missing`. That tells about the approved folder only.

Only a chat that joined on this computer can send. Guests and chats of other computers cannot, also
when an entry is for every chat. While one of the two chats is paused or has used up its usage, or everything is frozen, a wish is refused
before anything looks at the disk.

## The question

AgentRelay asks the operator when a file is in no approved folder, when it is on another drive than
its approved folder, or when tier A applies. Before he answers, no outside file is opened. The other
computer is told only how many files and bytes would come. A name that the secret check knows is
refused without a question, and the content is checked when it is read.
Where the check was on at the question, it stays on for this transfer, also when the operator switches it off or removes the
entry before the start. When it comes on after the question, it runs too. For a file that was shown as outside it is always on.

The question shows each named file, so he never says yes to one that he did not see. A wish with more than 50
named files is no question, and a chat has to send the folder or fewer files. For a folder the question shows its path,
the number of files and their size.

On the page a question waits in the same list as the tasks that need an approval, and it counts there and in the bell. For
several files each one that is outside says why. A yes that nothing has started on stands below the list, and he can take it back. That is
a refusal of the place, and the page says so before he confirms.

He has these answers:

- **Allow once** is for exactly these files in this state, from this chat to that one. It ends after
  ten minutes when nothing started, and with a pause, an ended working session, or a lost mark or
  another key of the other computer. It is used up in the same database step that makes the transfer.
- **Allow and add the folder** also approves the real folder of the file, for the role that the
  chat had when it asked. It is not offered for a home folder, Documents, Desktop, Downloads, a cloud folder
  that is known by its name, the top of a drive, a folder with a closed place in it, or one that holds the received folder or lies in it. When the folder
  is in the list for this role already with its secret check off, this answer is refused, and only the transfer can be allowed.
- **Refuse** holds for this place, everything in it and everything around it, and for a refused file also by its other names on the disk, as long as the working
  session of the chat. A working session without an end keeps it until the operator revokes it. It also holds when a tier is raised. He can also refuse all further questions about files from this chat. A yes
  that he gave to another transfer stands.

A folder that he approves after a refusal lifts it for what lies in that folder, because that is his newer word. The other
rules and checks stay. This holds for a folder that he adds, also with a yes, and for one that he gives to this chat only now.

- A folder that the chat already had at the refusal lifts nothing. Adding it once more for others, or switching its secret check, changes nothing for this chat.
- When he takes the folder off the list or away from this chat, the refusal counts again.
- A new refusal after the approval holds.
- The folder has to hold the refused place itself. When he refused a whole folder, approving a part of it lifts nothing.
- The chat cannot cause this. A refused file that it moves into another approved folder stays refused, also when he
  approves the folder where it was. So does one in a folder that it can use only through another role that it got later.
- A folder inside one that the chat had at the refusal is a new approval, and it lifts what he refused in it.

The chat is not told that a refusal was lifted. Its line in the record stays as it was.

A chat can have three open questions and ask ten new ones an hour. The whole computer has at most ten open
ones. All questions together have 64 KB, and those of one chat about a third of it. These limits are stored, so a restart
clears none of them. A question ends after a day. A chat can also start at most 100 new transfers an hour, with a question or without one.
That is not the bound of [20 transfers to one computer that are not over](transfer.md#limits-for-each-other-computer).
A repeat with [the same `opId`](transfer.md#how-a-chat-asks) counts nowhere and looks at nothing.

A chat that asked too much, or was told to stop, gets that answer before AgentRelay looks at the disk. So the answer does not
tell whether anything is at a place outside its approved folders.

**A chat that may still ask can learn something about places outside, and that has a limit.** Without the operator being asked, a chat can find out for at most ten files or folders outside its approved folders in an hour whether they are there.
It can use the last of those ten for one list of up to 50 files, and then it learns only that the operator was not asked about all of them, or, if the other computer answers slowly, probably also whether all of them are there. It works like this:

- Each named place outside counts when the look begins, whatever the answer is. `unavailable` counts too, because the chat gets it only for a file that is there.
- Only a question to him gives the places back, also one that is open already for the same paths. A call that is refused before the look counts nothing.
- The answer does not say which of several places it is about.
- After ten a call with a place outside is refused with `too_many_asked` before the look. So while the other computer takes no files, a chat has to wait after ten places.

A call can name more places outside than are left of the ten, up to 50, because he can be asked about 50 files at once. Then he is asked about all of them, or the chat gets
`too_many_asked`, which is the same for every cause, and has no place left in this hour. So the most in an hour is ten places one by one, or nine and then one such list. That answer comes after three seconds at the earliest, and for 90 seconds from the beginning of the look the chat gets `busy` for every other one. When a look or the other computer takes longer than that, the time can still tell something about the cause.

When several refusals apply, the first of this list is the answer:

1. `silenced`: the chat was told to stop.
2. `refused_before`: he refused this place.
3. `too_large`: more than 50 named files, or paths that are too long together for a question, alone or beside the open ones, when one of the named paths is in no approved folder or tier A applies.
4. `too_many_open` or `too_many_asked`: the chat has no question left.
5. `leads_out`: a path leads out of its approved folder, through a link or because a folder on it was moved.

The first four are looked at before the disk when a named path is in no approved folder or tier A applies. For a path in an approved
folder, 1, 2 and 4 are looked at once a link turns out to lead out. So a chat that may not ask gets its usual answer
there too, and 51 files in approved folders with such a link among them are answered with `leads_out`.

The service keeps with a question the message that the chat acts on, when the chat gave its number and really got that message. The page
does not show it yet. In an approved folder a chat with ten transfers that wait gets `too_many_open` before the look. At [the limit of transfers](receiving.md) a wish is refused before anything looks at the disk.

When a tier is lowered to A, a transfer that has not started asks. [One that runs](transfer.md#rules-at-each-piece) stops and asks too. Raising a tier answers no
question. A freeze holds a transfer back and blocks a yes, and he can still refuse.

The history and the audit list say what was done, without a path or a name of a file. Characters
that cannot be seen or that turn a text around are shown as their number.

## From another device

`folder_look`, `folder_add`, `folder_users`, `folder_secrets`, `folder_remove` and `transfer_allow` are only for the
operator at the machine. Removing an entry is one of them, because it can widen what a chat may send: when a folder with the secret check on lies in one
with the check off, removing the inner entry lets its files go without the check. `transfer_refuse` can also come from
afar, without the choice to refuse all further questions, because nothing takes that back. The list of these rules is part of AR11 and not built here.

`approvedFolders`, `folderLook` and `transferQuestions` hold full paths. All three are left out of what a remote browser gets.

## What remains

- A folder is known as a cloud folder by common names only.
- The state of an entry is looked at when the service starts, when a chat uses it and when the operator asks for it (`folder_check`), not all the time.
- When another folder takes the place of an approved one later, the entry goes on working for the new one.
- A refusal ends with the working session of the chat or by approving the folder. The operator has no action that takes back only the refusal.
  So a chat whose working session has no end keeps it until one of the two happens.
- "Refuse all further questions" ends only with the working session. Approving a folder does not end it. For a chat without an end it lasts until the
  operator revokes the session, and the box says so.
- A chat whose working session does not run when he approves the folder keeps its refusal, also when the session goes on later.
