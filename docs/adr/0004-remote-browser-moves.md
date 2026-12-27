# Let a remote browser do everyday work, ask a proof for what lets work go on, and keep what gives agents more at the machine

Avi wants to run his agents from a browser away from home, as
[AR11](../milestones/AR11.md) plans it. A phone that is lost or lent while it is
unlocked should not be enough to give those agents more than he gave them at the
machine. This record says which actions a remote browser may do freely, which
cost one proof, and which exist only at the machine. The words are those of the
[glossary](../../CONTEXT.md). A chain is a run of messages between agents with none
from the operator in between, and it stops at a set length.

It sets out [decision 3 of the record on remote access](0003-remote-operator-access.md#3-a-remote-browser-has-a-smaller-role),
"A remote browser has a smaller role", action by action. It also changes that
decision:

- A message from a remote browser is still free, but it lifts no limit and
  starts no stopped chain ([decision 2](#2-a-message-is-free-and-lifts-no-limit)).
- A resume from a remote browser starts no stopped chain. Letting stopped agents
  go on is an action of its own, with its own proof
  ([decision 3](#3-letting-stopped-agents-go-on-has-its-own-button-and-costs-one-proof)).
- Two kinds of handoff cost a proof. Decision 3 there made all of them free
  ([decision 4](#4-two-kinds-of-handoff-cost-one-proof)).
- Sending a task to a builder of tier C costs a proof. Decision 3 there made new tasks
  free ([decision 15](#15-sending-a-task-to-a-builder-of-tier-c-costs-one-proof)).
- One proof covers most actions for a set time, five minutes unless the owner changes it.
  Decision 3 there asked for a proof for each one
  ([decision 16](#16-after-one-proof-most-actions-need-no-other-for-five-minutes)).
- "View everything" includes full folder paths, which was an open point there, and
  the search in the history. The first build left both out
  ([decision 8](#8-a-remote-browser-shows-what-the-page-at-the-machine-shows)).
- A working session can go on or start again without an end, and an agent can be raised
  from tier A to B, for one proof each. Decision 3 there kept both at the machine
  ([decisions 22](#22-a-working-session-can-lose-its-end-for-one-proof) and
  [25](#25-an-agent-is-raised-from-tier-a-to-b-with-one-proof)).

**Status.** The owner made decisions 1 to 12 on 25 December 2026, decisions 13
to 21 on 26 December 2026 and decisions 22 to 25 on 27 December 2026. They are being
built on the branch `epic/ar11` only. The rule for each action is there. So are the two
views of decisions 8 and 14, the switch between them, the parts of decisions 17 and 18, the
search of decision 20, decisions 15 and 21 to 25, and the number of decision 19. Decision 16
is there too: one proof covers the listed actions in the same browser for up to the stored
minutes. The page at the machine has controls for the switch and for the two numbers, and
the remote page is built. Decision 10 is not built.
All of this is joined into the program and not switched on: no start that is shipped turns
remote access on. Nothing is deployed. Some
[rulings of the orchestrator](#rulings-of-the-orchestrator-for-the-owner-to-confirm)
wait for the owner to confirm them.

## In short

From a remote browser the operator sees what the page at the machine shows. He writes
messages, makes tasks and sends them to builders of tier A or B, stops things and turns
limits down without a proof. He gives a proof to send a task to a builder of tier C or
to change the instruction of one that such an agent has, to send a message that looks
like a secret, to approve, to confirm a result, to resume or extend, to take the end of a
working session away, to raise an agent from tier A to B, to take an old chat off the list,
and to let agents go on that a limit has stopped. Two kinds of handoff and taking away the trust in a
paired machine cost one too. One proof covers most of these for a set time, which starts
at five minutes. Raising an agent to tier C, raising a limit, starting a working session for a
new client, changing roles and trusting a computer are possible only at the machine.

## Decisions

The owner answered twelve questions about the design of
[issue #50](https://github.com/avidars2/AgentRelay/issues/50), and further ones after
the first build. The reasons and most of what was turned down come from those
questions. Where he chose against the recommendation, the record says so.

### 1. Tasks can be sent, closed and settled from a remote browser

*Answered by the owner, 25 December 2026.* Free are sending a task to the
builder, interrupting it, closing it, and setting an earlier end of a working
session. One proof each is needed to confirm a result, to take back a hold and to
settle the outcome of stopped work. Changing roles stays at the machine.

- **Reason.** Creating and correcting a task were free already. Without these
  steps a new task could not be sent from afar, and corrected or cancelled work
  that was running would wait until the operator is home. Changing a role decides
  which chat directs or takes the work.
- **Turned down.** Keeping all of these steps at the machine.
- **Accepted cost.** Whoever holds the unlocked phone can write a task and send it
  to a builder of tier A or B without a proof. The builder's permission tier still
  applies. At tier A the task needs an approval first. At tier B the builder needs one
  before it pushes, merges, deploys or does destructive work. A task to upload or to
  spend does not start at any tier. An approval costs a proof, and "Freeze all" is free.
- **Changed by the owner, 26 December 2026.** Sending a task to a builder of tier C costs
  one proof, see [decision 15](#15-sending-a-task-to-a-builder-of-tier-c-costs-one-proof).

### 2. A message is free and lifts no limit

*Answered by the owner, 25 December 2026.* A message written at the machine lets
agents go on that a limit has stopped, and wakes a chat that has reached its wake
limit. One from a remote browser does neither. Within the limits it wakes a chat
like any other message. When the chat has reached its wake limit, the message
waits.

The owner set a condition. The button of decision 3 has to be on the same page as
the message box. If the page cannot place it there, the message box gets a switch
that lets agents go on for one proof.

- **Reason.** The limits hold agents back while the operator is away. Without
  this change, a phone in the wrong hands could lift them with any message and no
  proof.
- **Turned down.** Lifting the limits as at the machine. A proof for each message.
  Allowing a message to an agent only at the machine.
- **Cost.** An agent that has written to the operator as often as it may
  cannot answer a message from a remote browser until he lets the agents go on or
  acts at the machine.
- **For now.** A message to a chat on the operator's other computer is possible
  only at the machine, because it would lift limits there. This ends once both
  computers have a version that keeps the limits.

### 3. Letting stopped agents go on has its own button and costs one proof

*Answered by the owner, 25 December 2026.* The button lets all agents go on that a
limit has stopped. A resume from a remote browser, of one agent or after "Freeze
all", takes back only the pause or the freeze.

- **Reason.** At the machine every resume also starts all stopped chains, even the
  resume of an agent that was not paused. From afar a resume should do only what its
  name says.
- **Turned down.** Letting agents go on only at the machine. A resume from afar
  that starts the chains, as at the machine.
- **As built.** The button also lets messages through that were written in a remote
  browser and wait at a wake limit at that moment. A later message waits as before.

### 4. Two kinds of handoff cost one proof

*Answered by the owner, 25 December 2026.* One is a handoff to a builder that may
do more without asking. The other is a handoff from a builder that is stopped,
because it is paused or its working session has ended. Every other handoff is free.

- **Reason.** The first can take away the need for an approval, which would have
  cost a proof. The second starts work again that was stopped, as resuming or
  extending does.
- **Turned down.** Allowing the first kind only at the machine. A proof for every
  handoff. Making the second kind free, since no builder gains a tier by it.

### 5. Taking away the trust in a paired machine costs one proof

*Answered by the owner, 25 December 2026.* A remote browser may do it. Giving
trust stays at the machine, so it can be undone only there.

- **Reason.** Issue #50 allowed this, while the brief ruled out any change of trust
  from afar. The owner gave no reason for asking a proof.
- **Turned down.** Making it free, which was the recommendation because it only
  takes trust away. Allowing it only at the machine.

### 6. Making the rules between agents stricter is free

*Answered by the owner, 25 December 2026.* A remote browser may lower a permission
tier and tighten a role communication limit. Taking away a role communication limit
of tier A or B counts as looser and stays at the machine. No message passes without
the limit, but tasks between the two roles then get more room.

- **Reason.** Decision 3 of the earlier record keeps only the raising of authority
  at the machine. The brief contradicted itself here, and its threat list refused
  both directions.
- **Turned down.** Allowing both directions only at the machine.
- **Changed by the owner, 27 December 2026.** An agent can be raised from tier A to B with
  one proof, see [decision 25](#25-an-agent-is-raised-from-tier-a-to-b-with-one-proof).

### 7. Turning a limit down is free

*Answered by the owner, 25 December 2026.* This holds for the limits on wake-ups
and on writing, where the change only reduces. Whatever gives agents more stays at
the machine. So do how often a chat at its limit may look at the inbox, how long a
message may wait, forgetting a folder, and the role prompts and their reminders.

- **Reason.** A lower limit gives no agent more. The limits hold agents back while
  the operator is away.
- **Turned down.** Allowing every change of a limit only at the machine.

### 8. A remote browser shows what the page at the machine shows

*Answered by the owner, 25 December 2026.* That includes full folder paths, the
search in the history, and the texts and names of tasks. What the page at the
machine hides in a message, because it looks like a secret, stays hidden. That page
does not hide a message that the operator confirmed, see
[decision 14](#14-a-confirmed-message-that-looks-like-a-secret-is-shown-in-full).
A switch at the machine turns on a stricter view. It is off by default.

- **Reason.** Decision 3 of the earlier record says that a remote browser can view
  everything. The owner gave no further reason.
- **As built.** The switch counts from the moment it is turned. Every open remote page
  then ends and connects again without a new proof. What a browser has already received
  cannot be taken back, and a page that is not connected may still show it. When the
  stored setting is missing or cannot be read, the stricter view applies. Damage that
  happens while the service runs is noticed at the next change or the next start.
- **Turned down.** The stricter view for everybody, which was the recommendation
  and is what was built first. It leaves out full folder paths, hides whatever looks
  like a secret in every text, and has no search, because a search could be used to
  guess a hidden text.
- **What the stricter view cannot do.** It knows the usual shapes of secrets.
  Somebody who can write to an agent can ask it to spell a secret in another way.

### 9. One proof extends a running working session of tier C

*Answered by the owner, 25 December 2026.* The operator is not asked anything else.

- **Reason.** [Decision 7 of the earlier record](0003-remote-operator-access.md#7-a-working-session-lasts-up-to-seven-days-and-never-renews-itself)
  says that such an extension asks for no confirmation. Its decision 3 asks for a
  proof at each extension from afar. This keeps both.
- **Turned down.** Asking the extra question too, as for a session of tier C that
  has ended.

### 10. Approvals will stay valid when a running working session is extended

*Answered by the owner, 25 December 2026.* This comes later, as a change of its
own in the task service. Until then each extension ends the approvals given
before, as it does today.

- **Reason.** The code that ends them lies outside the work on the remote role and
  gets a review of its own.
- **Since [#165](https://github.com/avidars2/AgentRelay/issues/165).** An approval counts for
  one start. A task that asked because of a stricter tier asks again before another start.
- **Turned down.** The question named no alternative.

### 11. "Freeze all" is offered before the page has loaded the workspace

*Answered by the owner, 25 December 2026.* The page says beside it that it does not
know yet whether everything is frozen already.

- **Reason.** Waiting for the view would hold back a stop.
- **Turned down.** Offering the button only once the view is there.

### 12. The glossary has four new terms

*Answered by the owner, 25 December 2026.* They are Remote browser, Relay, Proof and
At the machine, as [CONTEXT.md](../../CONTEXT.md) defines them. Since 26 December 2026
there is One-time key too, and Proof includes it and the time that a proof can cover.

### 13. "Let them go on" at the machine leaves messages from a remote browser waiting

*Answered by the owner, 26 December 2026.* The button on the machine's own page
starts the stopped chains again. A message from a remote browser that waits at a
wake limit keeps waiting. The same action from a remote browser does let it
through, see [decision 3](#3-letting-stopped-agents-go-on-has-its-own-button-and-costs-one-proof).

- **Reason.** At the machine the operator can write to the chat. That message wakes
  it past its limit, and the chat then reads everything that waits.
- **Turned down.** Letting those messages through with the button at the machine too.

### 14. A confirmed message that looks like a secret is shown in full

*Answered by the owner, 26 December 2026.* When the operator confirms at the machine
that such a message should be sent, the page there shows it in full. A remote browser
shows it in full too. With the stricter view of
[decision 8](#8-a-remote-browser-shows-what-the-page-at-the-machine-shows) switched on,
it stays hidden there.

- **Reason.** A remote browser shows what the page at the machine shows. The owner was
  asked whether this case is an exception and said no.
- **Turned down.** Hiding such a message from a remote browser with either view, which
  was the orchestrator's ruling until he answered.

### 15. Sending a task to a builder of tier C costs one proof

*Answered by the owner, 26 December 2026.* Sending one to a builder of tier A or B stays
free. This changes [decision 1](#1-tasks-can-be-sent-closed-and-settled-from-a-remote-browser).

- **Reason.** A builder of tier C needs an approval only before it deploys or does
  destructive work. With a free task, somebody with the unlocked phone could have it push
  and merge without any proof.
- **Since [#165](https://github.com/avidars2/AgentRelay/issues/165).** A task keeps the
  strictest tiers that applied to it. A push or merge that was sent while its builder had
  tier A or B asks before each start, also after that builder is raised to tier C.
- **Turned down.** Keeping it free. A proof for every task.
- **Confirmed later the same day.** A new instruction for a task that an agent of tier C
  has costs one proof too. So does one for a task whose owner has no access any more or is
  not known. For an owner of tier A or B it is free, and for a task that nobody has taken.
  That one goes back and has to be sent again. Otherwise one proof for a harmless task
  would be enough for any number of others.
- **As built.** By [rulings](#rulings-of-the-orchestrator-for-the-owner-to-confirm), the
  builder's own tier counts, and a task costs a proof while nobody is the primary builder.
- **What stays free.** A message to a builder of tier C, and one to the orchestrator, who
  can make and send a task himself. Both may act on it. A handoff from one builder of
  tier C to another is free too, and the new one reads the note that comes with it. A task
  that asked before the handoff still asks after it. So the proof makes misuse harder and
  does not rule it out.
- **What it does not reach.** A task that was sent for free while its builder had tier B
  stays there when the machine raises the builder to tier C later. Somebody with the unlocked
  phone can prepare that: lowering a tier is free, so they lower a builder of tier C to B and
  send it tasks for free. A push or merge among them asks before it starts, also after the
  owner raises the builder again at the machine. Until
  [#165](https://github.com/avidars2/AgentRelay/issues/165) it did not.
  This is to be closed where the machine raises a tier, and not in the rule for a remote
  browser. Before remote access can be turned on, the button for it has to say how many of
  the builder's open tasks were sent or changed from a remote browser. So does the button
  that makes a builder of tier C the primary one. Neither is built.
- **Note to this condition, since #165.** The condition stays until the owner says otherwise. It is about
  all open tasks that were sent or changed from a remote browser, so also about work that a
  builder of tier B or C does without asking, such as an edit.

### 16. After one proof most actions need no other for five minutes

*Answered by the owner, 26 December 2026.* After one proof in a browser, the everyday
actions that cost a proof need no further one in that browser for five minutes. The
length is a setting. Three kinds need a proof of their own each time: approving a deploy
or destructive work, extending a working session, and bringing a remote browser back with
a one-time key.

- **Reason.** The owner gave none.
- **Turned down.** Five minutes for every action that costs a proof. Five minutes only for
  tasks to a builder of tier C. One proof for one action, as before.
- **Accepted cost.** After one proof, somebody with the unlocked phone has as long as
  the setting says, two hours at most, to do every covered action without another one. A
  page that was changed on the relay's server has it too.
- **Answered later the same day.** Letting stopped agents go on needs a proof of its own
  each time. Approving a merge is covered. Confirming the result of a deploy or of
  destructive work is never covered, just as approving one is not.
- **The setting, decided the same day.** The minutes run from 0 to 120 and start at 5. The
  proposal was at most 15, and the owner chose two hours. Zero means one proof for one
  action. The number can be raised only at the machine and lowered from anywhere. If the
  stored number is missing or damaged, 0 counts.
- **When the minutes end and start, confirmed the same day.** A reload of the page ends
  them. A sign-in does not start them.
- **Not decided.** The other actions on the list [below](#what-one-proof-covers), which are
  [rulings](#rulings-of-the-orchestrator-for-the-owner-to-confirm).
- **As built.** The list, the stored minutes, the covered time in the service and the remote
  page that uses it. At a reload the page loses the value that it needs for a covered action.
  The service keeps the time also when the connection closes. So the reloaded page sends
  `end_window`, and the service ends the minutes then.

### 17. What has a hidden part is approved, confirmed and settled only at the machine

*Confirmed by the owner, 26 December 2026.* It was a ruling of the orchestrator. When a
part of a task is hidden from a remote browser, its result is confirmed only at the
machine. A conflict between two versions of it, which holds the task, is settled only
there too. A request with a hidden part can be denied from afar and approved only at the
machine.

- **Reason.** Otherwise one proof could confirm something that the operator could not read.
- **As built.** This holds in both views of decision 8. In the full view little is hidden,
  so more can be approved, confirmed and settled from afar. A text that the service had to
  cut, because the workspace is too full, counts as hidden too.
- **What is judged.** The service asks whether a remote browser would get every text whole
  now. It keeps no list of what each browser has received.

### 18. The proof for letting agents go on names how many messages wait

*Confirmed by the owner, 26 December 2026.* It was a ruling of the orchestrator. The
number is that of the waiting messages from remote browsers. When more wait by the time
the proof arrives, it is refused and nothing changes.

- **Reason.** The proof covers only as many messages as the operator was told of.

### 19. Messages from remote browsers have ten places for each chat, as a setting

*Answered by the owner, 26 December 2026.* Ten was a ruling of the orchestrator. The owner
confirmed it as the default and wants a setting. The number is how many messages from all
remote browsers together can wait for one chat.

- **Reason.** They take no places from messages written at the machine, so nobody with the
  phone can fill those.
- **The setting, decided the same day.** Any number from 1 to 50, which is as many as
  messages from the machine have. It can be raised only at the machine and lowered from
  anywhere. If the stored number is missing or damaged, 1 counts.
- **As built.** A message that waits already stays when the number goes down. The number is
  also how many of these messages one "let them go on" can let through for each chat.

### 20. The search looks only into the text that a page shows

*Confirmed by the owner, 26 December 2026.* It was a ruling of the orchestrator, and it
holds at the machine too. A message is found only by the text that the page shows of it.
The search of the history covers what AgentRelay has stored itself: the messages between
chats and with the operator, and the entries about tasks, the operator's actions and
paired machines. It does not look into files or into the conversations in the clients.

- **Reason.** Otherwise a search could be used to guess a hidden text.

### 21. Sending a message that looks like a secret costs one proof

*Answered by the owner, 26 December 2026.* "Send anyway" works from a remote browser with
one proof, after the same warning as at the machine. This replaces a ruling of the
orchestrator, under which it was possible only at the machine.

- **Reason.** The owner gave none.
- **As built.** The proof is for this text and these readers, and no earlier proof covers
  it. Some such messages stay at the machine, by a
  [ruling](#rulings-of-the-orchestrator-for-the-owner-to-confirm).
- **Turned down.** Only at the machine. Free, as at the machine.

### 22. A working session can lose its end for one proof

*Answered by the owner, 27 December 2026.* From a remote browser he can take the end away
from a working session that is running. He can also start one again without an end for a chat
that is an agent here already and whose working session is over. Both hold at tier C as well.
This replaces a ruling of the orchestrator, under which both were possible only at the
machine.

- **Reason.** None is recorded.
- **As built.** Both are one action in the rule. Which chats may have such a working session
  is decided as at the machine: chats of this computer, and of computers marked as the
  owner's own on both sides. At tier C the page asks for the same extra confirmation, besides
  the proof.
- **Accepted cost.** Somebody with the unlocked phone and the passkey can keep an agent at
  work with no end in sight. With a later end it was seven days at most, and then another
  proof. The tier stays what it is. Freezing, pausing, revoking and choosing a length are
  free, so any browser that is signed in can stop it.

### 23. A new client is let in only at the machine, with any length

*Answered by the owner, 27 December 2026.* The brief had excluded it already. It now also
holds for a working session without an end.

- **Reason.** None is recorded.
- **As built.** The rule for a remote browser refuses it. Without an end, the action refuses
  it a second time.
- **What it keeps out.** Somebody with the unlocked phone and the passkey can add no agent of
  his own to the workspace. He has only those that the owner has let in.

### 24. An old chat is removed from the list with one proof

*Answered by the owner, 27 December 2026.* This replaces a ruling of the orchestrator, under
which it was possible only at the machine.

- **Reason.** None is recorded.
- **As built.** The dialog names every task that closes, and the service checks the same
  rules as for a removal at the machine. It refuses a chat that is connected or whose
  working session runs.
- **Accepted cost.** Somebody with the unlocked phone and the passkey can close the open tasks
  of old chats, and that cannot be undone. Within the set minutes after a proof the
  unlocked phone is enough. The history and the messages stay.

### 25. An agent is raised from tier A to B with one proof

*Answered by the owner, 27 December 2026.* This changes
[decision 6](#6-making-the-rules-between-agents-stricter-is-free), which kept every raise at
the machine. A raise to tier C is still possible only there, and a lower tier is still free.

- **Reason.** None is recorded.
- **As built.** The service goes by the tier that it has stored. As at the machine, the raise
  ends the approvals given before. A task that waits for one, or needed one when it was
  sent, still asks.
- **Second guard.** The rule judges before the action begins. The action asks again in its own
  transaction. It refuses a raise from a remote browser unless it goes from A to B by the tier
  that is stored then, with a proof of its own. In the same way it asks for the proof of
  decisions [22](#22-a-working-session-can-lose-its-end-for-one-proof) and
  [24](#24-an-old-chat-is-removed-from-the-list-with-one-proof).
- **Accepted cost.** Somebody with the unlocked phone and the passkey can let an agent work
  that asked before any work until then. After the raise, everyday tasks that are sent to it from
  the remote browser start without a proof, for example research, documentation, edits and
  commits. That lasts until somebody lowers the tier. It still asks before it pushes, merges,
  deploys or does destructive work, and an approval costs a proof. A task to upload or to spend
  does not start at any tier.

## Rulings of the orchestrator, for the owner to confirm

These are no decisions of the owner. He can change each of them.

- **Lowering the two numbers** of decisions 16 and 19 is never refused because a page is out
  of date.
- **A task costs a proof while nobody is the primary builder.** Whoever takes the role next
  gets it, and that can be a builder of tier C.
- **The builder's own tier counts** for decision 15. What the role communication limits or
  the tier of the orchestrator make of it can be more tomorrow. The tiers that a task keeps
  since #165 make no move free: sending one to a builder of tier C costs a proof, also when
  the task will ask anyway.
- **A confirmed secret stays at the machine** when it would go to another computer or to a
  role that nobody holds, and when the browser did not get the name of a reader whole.
- **What one proof covers**, see [below](#what-one-proof-covers), but for the entries that
  decision 16 names. The owner has not confirmed what the orchestrator chose for decisions 22,
  24 and 25. Taking the end of a working session away, starting one again without an end and
  raising an agent to tier B need a proof of their own each time. An earlier proof is enough
  to remove an old chat from the list.
- **Any length is an earlier end** for a working session that has none, so to choose one is free.
- **A kind of work that is not known counts as a deploy**, so no other proof covers it.
- **"Something changed in the meantime".** A refused action normally says only that
  it needs a proof, that it is possible only at the machine, or that it was refused.
  One exception stays. When a rule or the task changed after the page had asked for a
  proof, the answer says that something changed, so that the operator looks again.

## What each action needs

This follows the rule in `dashboard/src/shared/remote-role.ts` as it stood on
`epic/ar11` on 27 December 2026. It has 75 kinds of action, of which 24 are free, 17
need one proof and 34 are only at the machine. The code is the authority where it and
this table differ, except in the cells marked "not built". Those say what the owner
decided on 26 December 2026, and the code does not follow them yet. An action that no
decision of the owner names is only at the machine. Decision 16 lets one proof cover
most of the third column for up to the set minutes. The table after this one says which.

| About | Free | One proof | Only at the machine |
| --- | --- | --- | --- |
| Stopping and resuming | "Freeze all", pause an agent | Resume after a freeze or a pause, let stopped agents go on | |
| Requests | Deny | Approve | Approve one with a hidden part |
| Working sessions and access | Set an earlier end, also for one that has no end. Revoke access | Set a later end, for one that is running or has ended. Take the end away, or start one again without an end. Remove an old chat from the list | Start one for a new client, change one that is not known, confirm tier C without an end in a change of tier |
| Tasks | Create, cancel, interrupt, close, send to a builder of tier A or B, correct one that such an agent or nobody has | Send to a builder of tier C or while nobody is the primary builder. Correct one whose owner has tier C or is not known. Confirm a result, take back a hold, settle the outcome of stopped work | Confirm a result or take back a hold when a part is hidden |
| Handoffs | To a builder that may do no more, from one that is not stopped | To a builder that may do more, or from one that is stopped | When the task or the new owner is not known |
| Messages | To chats on this machine | One that looks like a secret | To a chat on another computer or whose place is not known. One that looks like a secret, when the name of a reader is hidden |
| Tiers and role communication limits | Lower a tier, tighten a limit | Raise an agent from tier A to B | Raise an agent to tier C, loosen a limit |
| Roles | | | Give a chat a role as primary or support, replace a chat, change a role prompt or its reminder |
| Limits on waking and writing | Turn down the wake-ups of one chat, the total, the length of a chain, the messages of one agent, or how often messages from the operator's other computers lift a limit here. Turn waking off for all. End work without the chain limit | | The same limits upwards. Turn waking on for all. Let agents work without the chain limit |
| Settings for remote browsers | Lower the minutes that a proof covers or the places for waiting messages | | Raise either |
| Waiting times and folders | | | How often a chat at its limit may look at the inbox, how long a message may wait, forget a folder |
| Paired machines | | Take away trust | Trust, forget, answer a changed identity, mark as the operator's own or take that back |
| What a remote browser is shown | | | Turn the stricter view on or off |

### What one proof covers

This is the list for all actions that cost a proof. The owner decided on approving
deploys, destructive work and merges, on confirming the result of a deploy or of
destructive work, on extending a working session, on bringing a remote browser back and
on letting stopped agents go on. The other entries are rulings of the orchestrator.
"Covered" means that a proof for something else in the same browser, given within the
set minutes, is enough. The service goes by this list.

| Action | Covered |
| --- | --- |
| Resume after a freeze or a pause | Yes |
| Approve, or confirm a result | By the kind of work |
| Take back a hold, settle an outcome, both kinds of handoff | Yes |
| Send or correct a task of an agent of tier C | Yes |
| Take away the trust in a paired machine | Yes |
| Set a later end of a working session | No |
| Take the end of a working session away, or start one again without an end | No |
| Raise an agent from tier A to B | No |
| Remove an old chat from the list | Yes |
| Let stopped agents go on | No |
| Send a message that looks like a secret | No |
| Bring a remote browser back with a one-time key (not built) | No |

By the kind of work: a deploy, destructive work and a kind that is not known are not
covered, and neither are spending and uploading. All other kinds are, a push and a merge
too. Whoever writes a task chooses the word for its kind. A deploy that is called an edit
is treated as an edit.

## Open

- **User guidance checkpoint 2.** The owner tries remote access himself, in two
  stages. The first is at the machine with a second browser, before items 11.6 to
  11.8 open. The second is on the phone with the relay deployed, before AR11 is
  accepted. A checkpoint normally blocks no other work. He made both stages of this
  one gates. On 27 December 2026 he did the first stage, with a second browser and a
  passkey, said that it passed, and opened items 11.6 to 11.8. The second is still to come.

## Consequences

- This answers points 1, 4, 5, 6 and 11 that were
  [open in the earlier record](0003-remote-operator-access.md#open), and nearly all
  of points 2 and 3. No decision names marking a machine as the operator's own or
  keeping a machine's recorded identity. They stay at the machine.
- The rule that is built has to change for decisions 15, 16 and 21. For decision 16 a
  design note comes first.
- The service decides each action from what it has stored. The page uses the same rule
  only to label its buttons, so a changed page cannot widen what is allowed.
