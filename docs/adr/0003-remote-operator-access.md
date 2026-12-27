# Reach the dashboard from elsewhere through a relay that the operator runs

Avi wants to reach the live dashboard from a browser outside the home network.
This record holds the decisions for [AR11](../milestones/AR11.md), the reasons
that the brief gives, and what was turned down. The brief has the parts, the
enrolment, the threats and the checklist.

**Status.** Avi made decisions 1 to 12 on 23 December 2026. On 24 December he
put AR12 before AR11, and on 25 December he allowed items 11.1 and 11.2 to start
before the AR12 gate. Later that day he accepted AR12 for macOS and opened AR11.
He allowed 11.3, 11.4 and 11.5 to be designed and built on the branch `epic/ar11`.
Any deployment, any spending and a merge into main need him. His review of this
record is still to come. He has since answered most of the [open points](#open), many of
them in a [later record](0004-remote-browser-moves.md). What is left waits for him.

This is what `epic/ar11` holds on 27 December 2026. Items 11.1 and 11.2 are merged
there, and so are these parts of the next three:

- **11.3.** The sealed channel, the relay as an app of its own, the service's link to
  the relay, the page's side of the channel and the attack tests. The relay inside an
  app that already runs is not built. The owner was asked whether to build it, with two
  limits that a review found, and chose to decide later. What the relay costs in memory
  is not measured yet.
- **11.4.** The stored state, the passkey and password proofs, the sign-in and the
  enrolment, with its screens on both sides and joined to the channel. The service's side of
  removing a browser, of the revoke and of the return is there too, after its review and
  three rounds of fixes. So is the local route through which the page at the machine
  manages all of this. Its page in Settings exists for setting up, on and off, the
  addresses, the password, the list of browsers and "Let back in". This item was built on the orchestrator's
  recommendations for points 7, 9, 10, A and B. On 26 December 2026 the
  owner answered points 10, A and B as assumed. He also confirmed that the password
  brings no access back after a revoke, and he added one-time keys as a way back besides
  the machine, which are not built. Parts of points 7 and 9 are still assumptions.
  As built since then: the name of a browser and the date of its enrolment are under its
  second seal, because the operator chooses by them whom to let back in. An entry whose name
  or date was edited does not get in any more, like one with an edited key. A new name is
  sealed again, and only over an entry that is whole. Two limits stay. Somebody
  who has the old name of a browser with the seal that belonged to it can bring that name back.
  No whole old entry is needed for that, and a revoke in between does not prevent it. So a lost
  browser is to be removed and not only renamed.
  The last connection, the last use and the state of a browser are not sealed, because they
  change without the operator, so "Let back in" does not show them to choose by.
  An entry that was changed is marked, and the log says so. That shows when access starts, and when
  "Let back in" opens, because then each suspended entry is held against its key before anybody is
  shown.
- **11.5.** The rule for each action, what the service sends to a remote browser, and
  how messages and resumes from there behave. The full view that the owner chose
  afterwards is there too, with the switch for the stricter one. The page at the machine
  has a control for that switch. The remote page is built, and so are the minutes in which
  one proof covers other actions, in the service and in that page.

All of this is joined into the program and not switched on: no start that is shipped turns
remote access on. Nothing is deployed, and no code of AR11 is in main. On 27 December 2026 the owner tried remote access at the machine with a
second browser and a passkey, the first stage of
[user guidance checkpoint 2](0004-remote-browser-moves.md#open). He said that it passed and
opened items 11.6 to 11.8.

## In short

The local service opens a connection to a small relay on the internet, and so
does the operator's browser. The relay forwards sealed frames between them. A
browser is enrolled once at the machine and proves its own key at each visit.
From there the operator sees everything and does the everyday work. Approving a
request, resuming after a freeze or a pause and extending a working session need
a passkey or a password. One such proof is to cover most actions for five minutes, by a
[later decision](0004-remote-browser-moves.md#16-after-one-proof-most-actions-need-no-other-for-five-minutes).
The owner has since allowed
[some more](0004-remote-browser-moves.md#what-each-action-needs) with a proof, such as raising
an agent from tier A to B. Other raising of authority stays at the
machine. Remote access is off by default, and the local dashboard works without
it.

## Decisions

The decisions are the owner's, taken from the brief as they stand there. The
reasons come from the brief too, or from the issue that is named. Where neither
gives a reason or an alternative, the record says so.

### 1. Each operator runs their own relay

*Answered by the owner, 23 December 2026.* The relay comes from this
repository. There is no shared service, and there are no accounts.

- **Reason.** The brief gives none for this choice. It does say
  [why there is a relay](#ways-to-reach-the-dashboard-that-were-turned-down).
- **Turned down.** A shared relay run by the project.

### 2. There are three ways to deploy, each on its own hostname

*Answered by the owner, 23 December 2026.* The [three ways](#ways-to-deploy)
are attached, alone and apart. Whoever serves the page's code can read the view
and alter what is approved, so that server is trusted. The page and the relay
always have a hostname of their own.

- **Reason.** At a path of another site, every script of that site would share
  the browser's storage with the page and could use the enrolled key. The brief
  gives no reason for offering three ways.
- **Turned down.** Serving the page or the relay at a path of another site.

### 3. A remote browser has a smaller role

*Answered by the owner, 23 December 2026.* It can view everything. It does the
everyday work as at the machine: new tasks, messages, corrections, handoffs and
cancelling. It can freeze, pause, deny and revoke freely. With one proof each it
can approve, resume after a freeze or a pause, and extend a working session at
its tier. All other raising of authority stays at the machine.

- **Reason.** The brief gives none for where the lines run. Issue #50 says that
  everyday work raises no agent's authority, because tiers and approvals still
  decide what the agents then do. That was written before AR12. Since then a
  chat may work on what a message asks, and for such a request the tier is
  [an instruction to the chat and no lock](0002-existing-chats.md#15-the-operators-role-prompt-says-what-a-chat-does-with-a-message).
  A message of the operator to an agent also lets stopped chains go on and wakes
  a chat past the limits on wakes.
- **Turned down.** The brief names no alternative.
- **Changed by the owner, 27 December 2026.** Two kinds of raising authority are
  possible from a remote browser too, with one proof each:
  [a working session without an end](0004-remote-browser-moves.md#22-a-working-session-can-lose-its-end-for-one-proof)
  for an agent that is here already, and
  [a raise from tier A to B](0004-remote-browser-moves.md#25-an-agent-is-raised-from-tier-a-to-b-with-one-proof).

[What this says about each action](#the-remote-role-for-each-action) is below.
The [record on what a remote browser may do](0004-remote-browser-moves.md) sets this
role out action by action and changes it in the places that it names at its start.

### 4. Enrol once, prove again every 30 days

*Answered by the owner, 23 December 2026.* A browser is enrolled once, at the
machine. It asks for one proof at most every 30 days and for each approval.

- **Reason.** The proof is asked again in case someone holds the unlocked
  device. The brief gives no reason for the 30 days.
- **Short wording.** Decision 3, step 5 of the brief and #50 ask for a proof for
  resuming and for extending too.
- **Turned down.** The brief names no alternative.
- **Changed by the owner, 26 December 2026.** One proof covers most actions for five
  minutes, and only some approvals keep a proof of their own, see
  [decision 16 of the later record](0004-remote-browser-moves.md#16-after-one-proof-most-actions-need-no-other-for-five-minutes).

### 5. The proof is a passkey or a password

*Answered by the owner, 23 December 2026.* The operator sets the password at the
machine. It works only in an enrolled browser and travels only inside the sealed
channel. The local service checks it against a slow salted hash. Five wrong
tries end remote access for the browser they came from, until the operator lets it back in
at the machine. The dashboard says where the password is set that it is weaker. A passkey stays the default.

- **Reason.** The brief gives none for allowing both, or for the default. It says
  why a password is weaker: a false page or a key logger can take it, and it
  does not tie a proof to one approval.
- **Turned down.** The brief names no alternative.
- **Answered by the owner, 26 December 2026.** A browser enrolled with a passkey accepts
  only the passkey. A browser without one uses the password. Earlier that day he had let
  the password count in both and then took it back, see [point 10](#open).
- **Answered by the owner, 26 December 2026.** A one-time key can stand in for a passkey
  that is not available or does not work. One key is one proof, and the password is not
  asked for with it, see [point 10](#open). This is not built.
- **Changed by the owner, 26 December 2026.** Five wrong passwords end remote access only for
  the browser they came from. Before, they ended it for all. The others keep their connections,
  their sign-ins and the time after a proof. That browser is suspended, and it comes back at the
  machine. Later a one-time key is to bring it back too, see [point 9](#open). The key is not built.
- **As built.** A password that could not be checked counts as a wrong one. When the suspension
  cannot be stored, the browser is out as long as the service runs, the machine says that it is
  not saved, and the service tries again each minute. No restart gives a free guess,
  because each try is stored before the password is checked, and otherwise it is not checked.
- **Accepted cost.** The five tries were for all browsers together. Now each browser with a password
  has five, so eight of them have 40. After a restart before the suspension is stored, a browser whose
  tries could not be stored either is back, with the sign-in it had. Somebody who puts an
  older copy of the database in place undoes a suspension, as he undoes a sign-out.

### 6. One button revokes all remote access

*Answered by the owner, 23 December 2026.* The button is on the remote page and
at the machine. It ends every remote connection and sign-in, including the
browser that pressed it, and needs no proof. Before it acts it asks whether to
freeze all work as well. By itself it does not stop agents. Enrolled browsers are
suspended and not forgotten. Access returns at the machine. At first the password was to
bring it back too, in a browser that was enrolled before. The owner changed that, see below.

- **Reason.** The brief calls it the step for an emergency. It gives no reason
  for suspending browsers instead of forgetting them, or for letting the
  password bring access back.
- **Turned down.** The brief names no alternative.
- **Changed by the owner, 26 December 2026.** Access returns at the machine, where the
  operator chooses each browser that comes back. The password does not bring it back.
  One-time keys are to become the only other way. There will be two buttons, "Revoke all"
  and "Revoke all and cancel my keys", see [point 9](#open). The one-time keys and the second
  button are not built.
- **Confirmed by the owner, 26 December 2026.** Three things that the step for removal and
  revoke took the strict way. A changed page address, relay address or way of
  deploying removes every remote browser. "Start over" from damaged data also removes the
  password. When the machine cannot confirm that a
  revoke or a sign-out reached the disk, it says "not saved".
- **As built.** When the machine can neither confirm that a removal reached the disk nor delete the key
  of that browser, "On" and "Let back in" open nothing until one of the two is done. Otherwise a power cut could
  let the removed browser in again. One limit is known. Access is off, the removal reaches neither the disk
  nor the credential store, and then the power fails, or the service restarts when the database could not be
  written: these have to come together. Until then the machine says "not saved". Afterwards nothing records the removal, so the next "On" lets that browser in.
- **Confirmed by the owner, 26 December 2026.** After a changed page address or relay
  address, remote access is revoked and no longer only off. The operator then uses "Let back
  in" at the machine where he would have switched it on. A security review found that an
  older copy of the database could otherwise open access at the old address. This belongs to
  the same step.
- **Changed by the owner, 26 December 2026.** A remote browser whose sign-in has ended can
  neither freeze all work nor revoke all remote access. Both need a sign-in, and still no
  proof of their own. Before, a locked page could revoke. The two buttons at the machine
  stay as they are.
- **Answered by the owner, 26 December 2026.** A one-time key gives the same rights as a sign-in, if
  not more. A browser that used one can freeze all work, revoke all, revoke all and cancel the
  keys, and sign other browsers out, see [point 9](#open). This is not built.
- **Not said.** Whether the password stays as it is after a revoke, see [point 9](#open).

### 7. A working session lasts up to seven days and never renews itself

*Answered by the owner, 23 December 2026.* The limit holds for every tier, and
the operator extends the session. Extending one of tier C that is still running
asks for no confirmation, as before. The limit was built as a follow-up to AR4.

- **Reason.** The brief gives none. It notes that the rule "Trust never renews a
  working grant" stays, since nothing renews by itself.
- **Turned down.** Working sessions that renew by themselves.
- **Not said.** Whether "no confirmation" also means no proof when a remote browser
  extends such a session, see [point 11](#open).
- **Changed by the owner.** Since 26 December 2026 a working session can also have no end, at
  every tier, when the operator says so. Seven days is still the longest length. On 27 December
  2026 he allowed this from a remote browser too, see
  [decision 22 of the later record](0004-remote-browser-moves.md#22-a-working-session-can-lose-its-end-for-one-proof).

### 8. AR11 comes before AR7

*Answered by the owner, 23 December 2026.* The answer was "After AR4 and before
AR7".

- **Reason.** The brief gives none.
- **Turned down.** The brief names no alternative.
- **Changed by the owner, 24 December 2026.** AR12 comes first, see
  [decision 5 of AR12](0002-existing-chats.md#5-ar12-comes-before-ar11).
- **Early start, 25 December 2026.** The owner allowed 11.1 and 11.2 to be
  built before the AR12 gate, on the branch `epic/ar11`.

### 9. The local sign-in stays as it is

*Answered by the owner, 23 December 2026.* The operator still signs in at the
machine with the link from the terminal.

- **Reason.** The brief gives none.
- **Turned down.** The brief names no alternative.

### 10. Several hosts are supported, and Heroku is first

*Answered by the owner, 23 December 2026.* The first version is attached to the
owner's existing Node app on Heroku, at a hostname on the owner's domain. Render
and Cloudflare Pages are the second options. A host app that is not a Node
server comes later. Tests need no host.

- **Reason.** The brief gives none for the order of the hosts. For the hostname
  it does: a passkey belongs to the page's hostname, and one on the operator's
  own domain keeps passkeys valid when the page moves to another host.
- **Turned down.** The brief names no alternative.

### 11. A phone gets one compact view

*Answered by the owner, 23 December 2026.* It shows what needs the operator. The
four designs stay for laptop sizes.

- **Reason.** Issue #54 says that the four designs are built for laptop sizes.
- **Turned down.** Making each of the four designs fit a phone, as #54 records.

### 12. The operator sets the life and the turns of a managed guest

*Answered by the owner, 23 December 2026.* The defaults stay two hours and 20
turns. The most is seven days and 500 turns.

- **Reason.** The brief gives none. It notes that a guest today stops after two
  hours or 20 turns.
- **Turned down.** The brief names no alternative.

## Ways to deploy

The protocol, the enrolment and the remote role are the same in all three. What
must be trusted differs.

| Way | What the operator deploys | Trusted |
| --- | --- | --- |
| Attached | Nothing new. A few lines add the relay and the page to a Node app that already runs | That app: its code, its dependencies and everyone who can deploy it |
| Alone | One small app that is the relay and serves the page | That one server |
| Apart | The page on a static host, the relay by itself | The page host. The relay holds nothing |

Only the third way keeps the relay blind. In the first two, whoever takes over
the server can change the page's code. By design the sealed channel still keeps
the view from anyone who reads the traffic or the server's logs, which is to be
shown in 11.3. Settings names the way in use and what it trusts.

### What a taken-over page can do

This holds in all three ways, because each has a server that serves the page's
code. That code runs in the operator's enrolled browser, so whoever changes it
can:

- read the view and alter what is approved;
- use the browser's key for all that the remote role allows without a proof,
  such as new tasks, messages, corrections, cancelling and revoking;
- take the password when it is typed, and with it give the proofs for approving,
  resuming, extending and every other action that costs one, in a browser without a passkey;
- ask for a passkey touch as if for a sign-in and use it to approve, resume, extend or
  do anything else that costs a proof. The proof names its action to the service, but the prompt of the device
  does not show it to the operator;
- use the five minutes after a proof for every action that they cover;
- show "Revoke all remote access" as done when it was not;
- enrol a key of its own. The page's code makes the browser's key and draws the
  fingerprint that the operator compares. While a browser is enrolled, it can send
  a key that it can copy, or somebody else's key, and show the fingerprint that
  matches. In the same way it can put in a passkey of its own, since the brief
  names nothing that would tell the service. Such a key works from another
  computer, also when the operator's browser is closed and after the page is
  repaired. It ends when that browser is removed at the machine.

What holds is the remote role, because the service at home enforces it. Revoking
at the machine holds too, because a taken password no longer brings access back, see
[decision 6](#6-one-button-revokes-all-remote-access). One-time keys will limit this. A
review of their design found that a revoke at the machine holds when the one-time keys are
cancelled with it. Otherwise it holds until the operator types one into the taken-over page.
The brief says of the first two ways that enrolment at the machine, the remote role and "Revoke all
remote access" hold as before. That was true only of the remote role, and it is
[corrected](#corrected-in-the-brief) there.

### What a hostile relay can do

A relay apart from the page can by design neither read nor alter an action. It can
delay one or keep it from arriving, and that includes a freeze and "Revoke all
remote access" from a remote browser. A real revoke also ends the connection of the
browser that pressed it, so a lost connection alone does not say whether it
arrived. The brief does not answer how the page tells the operator. Issue #49 has
to. The same buttons at the machine do not go through the relay.

A stranger who knows the relay's address and the workspace id gets no view. The
brief does not say what keeps him from taking the service's place at the relay, see
[point 12](#open).

## Ways to reach the dashboard that were turned down

The computer at home has no public address. With a relay both sides connect
outward. No port is opened at home, no app is installed on the device, and the
page has a normal secure address, which a passkey needs.

| Way | Why not |
| --- | --- |
| A relay run by the project | The brief excludes it and gives no reason |
| WireGuard | It needs its app on every device and a wider binding than loopback for the service, and gives the page no secure address |
| WebRTC | It still needs a meeting point and, on some networks, a relay for the data. It can be added later as a faster path on the same sealed channel |

## The remote role for each action

Issue #50 enforces the role and needs a row for each action. The table sorts the
35 kinds of action that the service knows on 25 December 2026 by what the
sources say. The sources are decision 3 with its general rule that all other
raising of authority stays at the machine, and the exclusions of the brief. #50 has
a list too, but it is not part of the owner's decision text, so it settles no row.
"Not named" means that no text of the owner names the action. Those rows are
[open](#open).

The table shows what was known before the owner answered the questions of #50. The
[later record](0004-remote-browser-moves.md#what-each-action-needs) has the table that
holds now.

The general rule covers a new primary orchestrator or builder, because the service
lets only the primary orchestrator create tasks and only the primary builder accept
them. The exclusions rule out a "trust change". The brief counts confirming,
revoking and forgetting a machine and a changed key to the life cycle of trust.

| Action | From a remote browser | Source |
| --- | --- | --- |
| `create`, `correct`, `handoff`, `cancel` | Freely | Decision 3 |
| `message` | Open. Decision 3 says freely. Since AR12 a message to an agent also lets stopped chains go on, as `chain_resume` does, and wakes a chat past the limits on wakes | Decision 3, from before AR12 |
| `message` that looks like a secret, confirmed | | Not named, came with AR12 |
| `freeze`, `pause` | On: freely. Off: with one proof | Decision 3 |
| `decide` | Deny: freely. Approve: with one proof | Decision 3 |
| `session`, a later end | With one proof, at the tier it has. The brief adds: running or ended, up to seven days from now. A chat of the operator's other computer is extended only there | Decision 3, step 5 of the brief. For tier C see point 11 |
| `session`, an earlier end | | Not named |
| `revoke` | Freely | Decision 3 |
| `grant` | Only at the machine | Exclusions |
| `replace` that makes a new primary orchestrator or builder | Only at the machine | General rule |
| `replace` that only moves tasks, or makes a new primary reviewer | | Not named. #50: only at the machine |
| `role`, a new primary orchestrator or builder | Only at the machine | General rule |
| `role`, a new primary reviewer | | Not named. #50: only at the machine |
| `role`, any other change | | Not named |
| `tier`, higher | Only at the machine | Exclusions |
| `tier`, lower | Contradictory, so open. The threat list says that `tier` is refused "in both directions". The exclusions rule out only a change upward | Threat list against the exclusions |
| `route`, looser | Only at the machine | General rule |
| `route`, stricter or taken away | Contradictory, so open. The threat list says that `route` is refused "in both directions". The general rule keeps only the raising of authority at the machine | Threat list against decision 3 |
| `device`, revoke | Contradictory, so open. #50 lets a remote browser revoke a machine. The exclusions rule out a remote trust change. Decision 3 says only "revoke" | #50 against the exclusions |
| `device`, trust | Only at the machine | Exclusions |
| `device`, forget | Only at the machine | Exclusions |
| `device`, accept a changed identity | Only at the machine | Exclusions |
| `device`, keep the recorded identity (also `accept_change`) | | Not named |
| `device`, `own` and `disown` | | Not named, came with AR12 |
| `deliver`, `interrupt`, `verify`, `resolve`, `reconcile`, `retire` | | Not named |
| `wake`, `wake_all`, `wake_total`, `inbox_hold`, `forget_folder` | | Not named, came with AR12 |
| `chain`, `chain_resume`, `write_limit`, `unattended`, `text_wait`, `own_restarts` | | Not named, came with AR12 |
| `role_prompt`, `role_reminder` | | Not named, came with AR12 |

## Open

The owner's answers are in the [later record](0004-remote-browser-moves.md). They settle
points 1, 4, 5, 6 and 11 and nearly all of points 2 and 3. On 26 December 2026 he also
answered points 10, A and B and parts of points 7 and 9, which stand here. He also decided
on one-time keys, see points 9 and 10. Point 8 and the
rest of 2, 3, 7 and 9 wait for him, and point 12 is for the design of 11.3. Each says which
issue it has to be answered before.

1. **Approvals after an extension.** *Answered by
   [decision 10](0004-remote-browser-moves.md#10-approvals-will-stay-valid-when-a-running-working-session-is-extended).*
   They will stay valid when a working session that is still running is extended. This is
   a later change in the task service, and until then each extension ends them.
2. **Actions that came with AR12.** *Answered but for one, by decisions
   [3](0004-remote-browser-moves.md#3-letting-stopped-agents-go-on-has-its-own-button-and-costs-one-proof),
   [7](0004-remote-browser-moves.md#7-turning-a-limit-down-is-free) and
   [21](0004-remote-browser-moves.md#21-sending-a-message-that-looks-like-a-secret-costs-one-proof).* Turning a limit
   down is free. Letting stopped agents go on costs one proof, and so does sending a message
   that looks like a secret. The rest stays at the machine. Still open is marking a trusted
   machine as the operator's own computer and taking that back (`own` and `disown`).
   Options for each: it raises authority, so it stays at the machine; it does not, and
   is free; it does not, and still stays at the machine. Allowing one that raises
   authority with a proof would change decision 3. Until he answers, both are possible only
   at the machine.
3. **Older actions that no source settles.** *Answered but for one, by decisions
   [1](0004-remote-browser-moves.md#1-tasks-can-be-sent-closed-and-settled-from-a-remote-browser) and
   [6](0004-remote-browser-moves.md#6-making-the-rules-between-agents-stricter-is-free).* The
   steps of a task and an earlier end of a working session are free or cost one proof.
   Changing roles stays at the machine. A lower tier and a stricter role communication
   limit are free, which changes the threat list of the brief. Still open is keeping a
   machine's recorded identity, with the same options as in point 2. Until he answers, it
   is possible only at the machine.
4. **Revoking a paired machine.** *Answered by
   [decision 5](0004-remote-browser-moves.md#5-taking-away-the-trust-in-a-paired-machine-costs-one-proof).*
   A remote browser may do it with one proof.
5. **A message of the operator.** *Answered by
   [decision 2](0004-remote-browser-moves.md#2-a-message-is-free-and-lifts-no-limit).* It
   stays free, and from a remote browser it lifts no limit.
6. **Paths in the view.** *Answered by
   [decision 8](0004-remote-browser-moves.md#8-a-remote-browser-shows-what-the-page-at-the-machine-shows).*
   They are shown, and a switch at the machine can turn on a stricter view without them.
7. **A taken-over page.** In every way of deploying, a page that was taken over can
   do [three things](#what-a-taken-over-page-can-do) that the operator may not
   notice. It acts within the remote role, and gets proofs by deception. At an
   enrolment it puts in a key of its own, which works until that browser is removed
   at the machine. With a taken password it undoes "Revoke all remote access". Does
   the owner accept this? Options, some of which can be combined:
   - accept all three as decided;
   - drop the password, which would change decision 5 and ends only the third;
   - let access return only at the machine, which would change decision 6 and ends
     only the third;
   - forget the browsers on a revoke, so that each must be enrolled again, which
     would change decision 6. It ends the third, and a revoke at the machine then
     also ends a key of the second;
   - trust no server with the page. None of the three ways gives that, so it would
     change decision 2, and the page would have to reach the browser in another way.

   *Before #49*, and for the last option before #48.

   *Answered in part by the owner, 26 December 2026.* The password brings no access back, as
   item 11.4 assumed, so a taken password no longer undoes a revoke. Access returns at the
   machine and, once they are built, with one-time keys, see point 9.
   **Assumed in 11.4 until he answers:** the first two of the three things are accepted.
8. **The rest of #51.** Where are the lasting key for `tasks.js client` and
   `coordinate.js join` and the guest's life and turns of decision 12 built? The
   owner moved #51 to AR12, and only the connector has its key. Options, for both
   together or for each by itself: in AR12 before its gate, back in item 11.6, or
   not at all. Not building the life and turns would change decision 12. *Before the
   AR12 gate*, because one option builds it there, and before #52, which needs #51.
   On 27 December 2026 the owner opened item 11.6. He has not said which parts of this rest
   it is to hold.
   *Decided by the owner, 27 December 2026.* The task client takes a name for its key now, and the
   managed guest does so only once the service counts its turns and time across restarts. After a
   restart with a kept key an agent is at tier B until the operator confirms tier C again, and an
   approval for a task that was not used yet ends.
9. **What returns after a revoke** (new). Decision 6 says that access returns at the
   machine. The threat list spoke of restoring one browser. Three things are not
   said. *Before #49.*
   - Does the machine restore all browsers or one that the operator chooses? With
     all, a stolen browser comes back too, unless it was removed first.
   - Do five wrong passwords while access is revoked also lock it until the
     operator unlocks it at the machine, or do such tries not count?
   - Does the password stay as it is after a revoke, or must a new one be set at the
     machine before it brings access back? The second would change decision 6.

   *The first is answered by the owner, 26 December 2026.* At the machine the operator
   chooses each browser that comes back, as item 11.4 assumed.

   *The second is answered in part by the owner, 26 December 2026.* Five wrong passwords end
   remote access only for the browser they came from, so they lock nothing for the others.
   **Assumed in 11.4 until he answers the rest:** no password is checked while access is
   revoked, or from a browser that is suspended. Such tries do not count and tell nothing.

   The third is still open. **Assumed in 11.4 until he answers:** the password stays as it is.
   It brings no access back.

   **One-time keys.** *Decided by the owner, 26 December 2026.* They are a way back from
   afar, which item 11.4 had ruled out.
   - They are made at the machine, and each works once. A one-time key lets back in only the
     enrolled browser it is typed into.
   - There are two buttons. "Revoke all" leaves the one-time keys good. "Revoke all and
     cancel my keys" is for when a phone or a one-time key was stolen or the page seems wrong.
     The owner first chose a tick beside one button. A security review found that a tick can
     be lost when a request is repeated.
   - While unused one-time keys exist, the machine stays reachable through the relay after a
     revoke. Only enrolled browsers reach it. One that has only connected can do nothing there
     but use a one-time key. One that used a key or is signed in can also revoke again. Without
     one-time keys a revoke stays a full cut.
   - *Answered by the owner, 26 December 2026.* A one-time key counts as a sign-in, if not more. A
     browser that used one can freeze all work, revoke all, revoke all and cancel the keys, and
     sign other browsers out.
   - A one-time key also works in a browser that five wrong passwords have suspended. So
     somebody who plays with the phone cannot lock the operator out of it until he is home. The
     cost is that somebody with the browser and the one-time keys can guess the password more
     often. As built, a suspended browser is not on the relay's list and reaches nothing. How it
     reaches the place for its key belongs to that step.
   - Bringing access back keeps [a proof of its own](0004-remote-browser-moves.md#16-after-one-proof-most-actions-need-no-other-for-five-minutes).
     In a browser with a passkey that is the passkey. When it does not work, a second one-time
     key takes its place. That it takes two then comes from the design and is not an answer of
     the owner.

   Nothing of this is built. A security review of the present design says to build the
   one-time keys with changes. How the machine stays reachable after a revoke has to be
   worked out further first.
10. **The password in a browser with a passkey** (new). *Answered by the owner,
    26 December 2026.* It does not count there. A browser enrolled with a passkey accepts
    only the passkey, and a browser without one uses the password. Item 11.4 is built this
    way.

    Earlier the same day he had answered that the password counts in every enrolled browser.
    He took that back, because the passkey is the user's own choice at the enrolment, and on
    the condition that the earlier answer was not built yet. It was not.

    *Answered by the owner, 26 December 2026.* A one-time key can stand in when a passkey is
    not available or does not work. One key is one proof, for one sign-in or for exactly one
    action. The password is not asked for with it. The cost is that somebody who has both the
    unlocked phone and the one-time keys can approve one thing with each. A security review of
    the design says to build it with changes. It is not built.
11. **Extending a running session of tier C** (new). *Answered by
    [decision 9](0004-remote-browser-moves.md#9-one-proof-extends-a-running-working-session-of-tier-c).*
    One proof is enough, without the extra question.
12. **The service's place at the relay** (new, for the design). The relay matches by
    a workspace id and keeps no key. #48 says that only the service with the room's
    secret can take the room. No text says how a relay that keeps no key checks that
    after a restart, or how a stranger who knows the id is kept from filling the
    places for browsers. Until that is answered, he may be able to keep the operator
    out. 11.3 has to propose an answer. *Before #48 is built.* The
    [protocol](../ar11/channel.md#the-claim) now has one, and it is built. The service proves a
    key of its own for the place, and the relay admits only browsers that the service has
    named to it.

Two more points came up while 11.2 was built, in
[a comment on #47](https://github.com/avidars2/AgentRelay/issues/47#issuecomment-8061153393).
The owner answered both on 26 December 2026, as item 11.4 had assumed.

- **A. Places for sign-ins.** Remote browsers have a count of their own, so none of them
  signs out the page at the machine.
- **B. The link from the terminal.** It does not work through the relay. A remote browser
  gets in only when it was enrolled at the machine.

## Corrected in the brief

The first version of this record took some sentences of the brief as they stood. They
said more than the design gives, or left out what the decisions say. These are
corrected. No decision is changed.

| Where | What was wrong |
| --- | --- |
| Opening | It read as if a relay apart from the page left no server to trust. The page host is trusted in every way |
| Ways to deploy | Enrolment does not hold when the page is taken over, and revoking holds only within limits |
| The browser's key | That it cannot be copied is true only of a page that was not taken over |
| Threats, relay | It also learns network addresses and the workspace id, and it can keep a freeze or a revoke from arriving |
| Threats, stranger | That he cannot keep the operator out is not answered by the design yet, see point 12 |
| Threats, stolen phone | It can do everyday work, which decision 3 leaves free, and not only view and reduce |
| Threats, revoke | Whether one browser or all return is open, see point 9 |
| Threats, captured approval | A password does not tie a proof to one action, as decision 5 says |
| Enrolment, threats and item 11.4 | They did not name all three actions that need a proof: approving, resuming and extending |
| Items 11.6, map and delivery | They did not say that the rest of #51 is open, or that it holds decision 12 |

## Consequences

- The [architecture](../ARCHITECTURE.md#remote-access-for-the-operator) says what
  the relay and the page host are trusted with in each way of deploying.
- The core keeps working without hosted infrastructure. With remote access off
  the service makes no outbound connection for it.
- A connection to the relay needs a heartbeat. This is a new cost, to be
  measured. Heroku closes a connection after 55 seconds of silence and restarts
  an app about once a day, so both ends reconnect.
- No alert reaches a closed page, and an approval waits until the operator
  returns. The computer at home must be on, awake and running the service.
- Moving the page to another hostname means enrolling every browser again.
