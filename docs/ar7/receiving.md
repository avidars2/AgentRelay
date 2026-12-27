# AR7 · Receiving, and the limit of transfers

This piece lets the operator choose from which of his computers this one takes files, and where they
land. It also counts transfers. The service answers the offers of another computer once receiving from there is switched on. An offer comes when a
chat there asked for a transfer. The code is in
`src/dashboard/transfer/`: `receives.ts`, `received-desk.ts` and `limit.ts`. The actions are in
`src/dashboard/actions/receiving.ts`.

## The switch

Receiving is off for each computer until the operator switches it on here. It needs all of this:

- the other computer is paired, and both computers carry the mark "my own computer" for each other,
- both have confirmed the marks over the link that runs now,
- the received folder is the one that he saw, and it passed its test in this same action.

The first time, the folder `AgentRelay` in Downloads is made. Before his first action nothing looks at
that place. The path that the page proposes is only a text.

An action waits eight seconds for the folder. macOS can hold it up with a question on the screen.
Then receiving stays off, and he answers macOS and switches it on again. What the folder says later changes nothing.
When the first try is refused after the folder was made, or the service ends in that moment, the empty folder stays. It also stays
chosen as the received folder, with receiving off. If he chose another folder at the same moment, the first try is refused.

The switch belongs to the key and the two marks of that moment. It is off as soon as one of them is
gone or is another one, and a new mark or key does not switch it on again. This is compared at each use, so it
also holds when the service did not run meanwhile. It stays on while the link is down, during a freeze, after a new
start, and when the folder has a problem later. Then the folder stops the transfers and not the switch.

He can switch it off at any time, also from a page that is out of date. That waits for no folder and for no other action. It also
wins over a try to switch it on that still waits for the folder. That try is then refused.

While pairing is off, nothing is taken, and the page shows the switch as off. After that it is as it was before. There is one exception. When the credential store does
not answer at a start of the service, no approved key is confirmed. Then the switch is off for good, and he switches it on again.

## The folder on the page

The page shows the result of the last test, what lies in the folder, and names that AgentRelay does not know.
It reads no disk for that. The folder is tested at the start of the service, after each change and when he asks for it.
What lies there is counted for at most 200 transfers and ten seconds. Then the page says that there is more.

Another folder is chosen in two steps, like an approved folder. The first shows where the path really
leads. The second names that look, which is good for ten minutes. What arrived stays in the old folder. A folder with
something in it needs a yes. So does a running transfer, which ends and loses its part. That is the last step. If the
new folder is refused or does not answer in time, no transfer ends for it. The look counts for one choice, and after a refusal it can be used again.

The received folder and an approved folder never lie in each other. Whichever comes second is refused, and the page says why.

A transfer that came whole and got no final name can get it later or be deleted. While one is there, no other
folder can be chosen. To give the name, its files are compared with the list in the record. Once that list is gone, the
transfer can only be deleted. Both go through [the part that sends](transfer.md#ending-one-and-the-word-that-it-is-over),
so the record says the same as the disk. Until the sender has said its last word, neither is offered.

Some of this changes the disk, and that cannot be undone. So the rules are checked before it, and the
database step after it only writes down what was done.

## The limit

Chats can take part in 100 transfers in a row without the operator. He can set 1 to 1,000. It is one number for this
computer, for sent and received transfers together. The other computer counts for itself.

- A transfer counts once, when it runs for the first time or when it ends without having run. This is one database step with its line in
  the record, so two at once cannot both take the last place.
- A wish that is refused at once does not count, nor does a transfer that the operator himself refused or cancelled here before it ran. A wish that gets `changed` because a file changed between the look and the start was stored first, so it counts. [The table](transfer.md#the-limit-of-transfers-in-a-row) has every end. Going on after a break or after a new yes counts nothing.
- When the limit is reached, a wish of a chat is refused before anything looks at the disk. A question that waits
  stays, and a yes is refused, because it would run out unused. Only a transfer that ran before and asks again gets its yes. A wish that needed no question and has not started ends.
- The page says who was stopped, for whom, and with what kind of transfer. It knows no name or size, because nobody looked.

What the operator does for chains of messages starts this count again too: a message to an agent
here, resuming an agent or everything, "Let them go on", and the start of "Let them work until". A message that he writes on his
other computer does so as well, within its number for an hour and only when somebody was stopped here.
Nothing else does. His answer to a question does not, nor does a new limit, a cleared record, a new start of the service,
or anything of a chat. The count stays when he sets another limit. A higher one takes those off the list that this computer stopped,
once it is above the count. Before that nobody can go on.

The list has 50 places for those that this computer stopped, and 50 for those that other computers stopped. What starts the count again here
empties the whole list, but it does not change the limit on another computer. The answer to "Let them go on" says so.

## From another device

All actions of this piece are only for the operator at the machine. The fields `received`, `receives`,
`transferLimit` and `recordVersion` of the view are for that page alone. `received` holds the path of the received folder, of the one
that would be made and of the one that he looked at. It has names of transfers without a final name, and no path to them.
Today the view does not know from where it is asked. Leaving the fields out for a remote browser is part of AR11.

When the other computer only asked whether there is room, the list of stopped transfers names that computer and no chat, because it had
named none. The same holds when it only asked this computer to make the connection. After an offer that the limit stopped, the list has both chats and the kind.

The other computer never learns the path, and it is not told that the switch is on or off before it wants to send.

## What a taken-over computer could do

Tier A means that every transfer is asked. The question comes up on the computer that sends. If that
one was taken over, it can leave the question out and claim that the operator said yes. This computer refuses only when it
knows better: when he lowered a chat of that computer to A here. [The rules](transfer.md#the-rules-of-the-receiving-computer) say it in full.
He can make that choice under Approvals at any time. When the chat already has tier A because its own computer says so, the page offers "Keep at tier A here".
After that it says that tier A is his own choice here. The other computer is not told. The choice stays over a restart of AgentRelay, a lost link and a new mark. If the
working session of the chat on the other computer ends or is revoked and he starts a new one there, the chat comes here without this choice. Extending it keeps the choice.
The details of a transfer that came in say what the other computer claims about his yes, and that nothing here can check it.

**The switch is what really stops such a computer.** It is off until he switches it on for exactly this computer. While it is on, a
computer that somebody else controls can do this:

- It can name a new chat, which starts here at tier B. If a role communication limit lets that chat write to the reader, no question is due at all.
  Lowering one chat to A does not hold back the next one.
- It can use up the limit of transfers in a row with transfers that it breaks off before a byte comes. At 100 new ones an hour from one computer, the first limit of 100 is
  used up within one hour. After that no new transfer starts here until the operator lets the chats go on. Nothing leaks, and the record has a line for each one.

What bounds it besides the switch:

- the limit, which it cannot start again except by claiming to pass on a message of his, within the number for an hour,
- four unfinished transfers for each computer, the size of one transfer, and the free space that has to stay,
- the received folder: nothing lands elsewhere, nothing is opened, and no chat works there.

## What remains

- Whether macOS really asks for Downloads was not tried.
- Receiving is allowed on Windows, but the switch and a transfer were not tried there. The check of one Windows computer
  tried the paths and the writing into the received folder ([the record](checks.md#windows)). It skipped the file whose
  content is only in the cloud: whether a look fetches it, whether it is listed as a file and not left out as a link,
  and whether reading it ends in time is not known on Windows.
- A mark is taken back while the switch is being set: the step looks once more and refuses. The folder that was made stays, empty.
- A folder on a drive that is slow for good can never be switched on, because each try ends after eight seconds.
- If the operator deletes a transfer or gives it its name and that takes longer than eight seconds, the action
  says that it goes on. The page shows the end of it. If it fails after that, the transfer stays on the page without a further word.
- If the folder of a deleted transfer was swapped for something else, the action says that something is left. If it was only moved away, the action
  says that it was deleted.
- Just after a start or a new link, switching receiving on can be refused as "not connected". Both computers say over the link that their marks hold, and each
  has to hear that the other one got it. That takes one round over the link. Until then the page gives the same reason beside the switch. A second try works.
