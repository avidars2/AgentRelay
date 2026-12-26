# AR7 · Approved folders and the question

This is the second piece of AR7. It keeps the list of approved folders and the questions about
files outside them. No chat can ask for a transfer yet, and nothing is sent. The page has no
part for this yet, only the actions and the fields that a later piece shows. The code is in
`src/dashboard/transfer/`, mostly in `desk.ts`. [The checks](checks.md) are the first piece.

## Approved folders

Adding one takes two steps. The first looks at a path and shows where it really leads, how many
files are in it as far as two seconds allow, and which places in it stay closed. The second names
that look and the real path. The path is looked at again and refused when it leads elsewhere by now.

An entry says who may send from it: every chat of this computer with a working session, or named
roles and chats. The secret check is on when a folder is added, and the operator can switch it off
for one entry. It is off for a file only when every entry that this chat may use and that holds the
file has it off. For a sent folder, entries for folders inside it count too. Closed places stay closed.

An entry holds the real path. When that path leads to another place later, the entry stops working
and the page says so. AgentRelay does not follow it.

Only a chat that joined on this computer can send. Guests and chats of other computers cannot, also
when an entry is for every chat.

## The question

AgentRelay asks the operator when a file is in no approved folder, when it is on another drive than
its approved folder, or when tier A applies. Before he answers, no outside file is opened. The other
computer is told only how many files and bytes would come. A name that the secret check knows is
refused without a question, and the content is checked when it is read.

He has these answers:

- **Allow once** is for exactly these files in this state, from this chat to that one. It ends after
  ten minutes when nothing started, and with a pause, an ended working session, or a lost mark or
  another key of the other computer. It is used up in the same database step that makes the transfer.
- **Allow and add the folder** also approves the real folder of the file, for the role that the
  chat had when it asked. It is not offered for a home folder, Documents, Desktop, Downloads, a cloud folder
  that is known by its name, the top of a drive, or a folder with a closed place in it.
- **Refuse** holds for this place, everything in it and everything around it, as long as the working
  session of the chat. He can also refuse all further questions about files from this chat. A yes
  that he gave to another transfer stands.

A chat can have three open questions and ask ten new ones an hour. The whole computer has at most ten open
ones. These limits are stored, so a restart clears none of them. A question ends after a day.

When a tier is lowered to A, a transfer that has not started asks. Raising a tier answers no
question. A freeze holds a transfer back and blocks a yes, and he can still refuse.

The history and the audit list say what was done, without a path or a name of a file. Characters
that cannot be seen or that turn a text around are shown as their number.

## What remains

- A folder is known as a cloud folder by common names only.
- The state of an entry is looked at when the service starts and when a chat uses it, not all the time.
- A refusal holds until the working session of the chat ends. The operator has no action to take it back.
