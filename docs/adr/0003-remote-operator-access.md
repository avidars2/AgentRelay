# Reach the dashboard from elsewhere through a relay that the operator runs

Avi wants to reach the live dashboard from a browser outside the home network.
This record holds the decisions for [AR11](../milestones/AR11.md), the reasons
that the brief gives, and what was turned down. The brief has the parts, the
enrolment, the threats and the checklist.

**Status.** Avi made decisions 1 to 12 on 23 December 2026. On 24 December he
put AR12 before AR11, and on 25 December he allowed items 11.1 and 11.2 to start
before the AR12 gate. Later that day he accepted AR12 for macOS and opened AR11.
He allowed 11.3 and 11.4 to be designed and built on the branch `epic/ar11`.
Item 11.4 is built on the orchestrator's recommendations for the open points it
needs, each marked as an assumption. He confirms or changes them later, and what
he changes is redone. Items 11.5 to 11.8, any deployment and a merge into main
need him. Nothing of the relay, the enrolment or the remote role is built yet.
His review of this record is still to come, and [some points](#open) wait for
his answer.

## In short

The local service opens a connection to a small relay on the internet, and so
does the operator's browser. The relay forwards sealed frames between them. A
browser is enrolled once at the machine and proves its own key at each visit.
From there the operator sees everything and does the everyday work. Approving a
request, resuming after a freeze or a pause and extending a working session need
a passkey or a password each time. Other raising of authority stays at the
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

### 5. The proof is a passkey or a password

*Answered by the owner, 23 December 2026.* The operator sets the password at the
machine. It works only in an enrolled browser and travels only inside the sealed
channel. The local service checks it against a slow salted hash. Five wrong
tries end remote access until someone unlocks it at the machine. The dashboard
says where the password is set that it is weaker. A passkey stays the default.

- **Reason.** The brief gives none for allowing both, or for the default. It says
  why a password is weaker: a false page or a key logger can take it, and it
  does not tie a proof to one approval.
- **Turned down.** The brief names no alternative.
- **Not said.** Whether the password also counts in a browser that has a passkey,
  see [point 10](#open).

### 6. One button revokes all remote access

*Answered by the owner, 23 December 2026.* The button is on the remote page and
at the machine. It ends every remote connection and sign-in, including the
browser that pressed it, and needs no proof. Before it acts it asks whether to
freeze all work as well. By itself it does not stop agents. Enrolled browsers are
suspended and not forgotten. Access returns at the machine, or with the password in
a browser that was enrolled before. Without a password it returns only at the
machine.

- **Reason.** The brief calls it the step for an emergency. It gives no reason
  for suspending browsers instead of forgetting them, or for letting the
  password bring access back.
- **Turned down.** The brief names no alternative.
- **Not said.** What returns at the machine, and what a password that may be known
  to others still does, see [point 9](#open).

### 7. A working session lasts up to seven days and never renews itself

*Answered by the owner, 23 December 2026.* The limit holds for every tier, and
the operator extends the session. Extending one of tier C that is still running
asks for no confirmation, as before. The limit was built as a follow-up to AR4.

- **Reason.** The brief gives none. It notes that the rule "Trust never renews a
  working grant" stays, since nothing renews by itself.
- **Turned down.** Working sessions that renew by themselves.
- **Not said.** Whether "no confirmation" also means no proof when a remote browser
  extends such a session, see [point 11](#open).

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
  resuming and extending;
- ask for a passkey touch as if for a sign-in and use it to approve, resume or
  extend. The proof names its action to the service, but the prompt of the device
  does not show it to the operator;
- show "Revoke all remote access" as done when it was not;
- enrol a key of its own. The page's code makes the browser's key and draws the
  fingerprint that the operator compares. While a browser is enrolled, it can send
  a key that it can copy, or somebody else's key, and show the fingerprint that
  matches. In the same way it can put in a passkey of its own, since the brief
  names nothing that would tell the service. Such a key works from another
  computer, also when the operator's browser is closed and after the page is
  repaired. It ends when that browser is removed at the machine.

What holds is the remote role, because the service at home enforces it. Revoking
at the machine holds too, as long as the password was not taken. With the
password, access returns in a browser that was enrolled before, see
[decision 6](#6-one-button-revokes-all-remote-access). The brief says of the
first two ways that enrolment at the machine, the remote role and "Revoke all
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

Points 1 to 11 wait for the owner, and point 12 for the design of 11.3. Each says
which issue it has to be answered before. None has to be answered before 11.2
(#47). That item changes no behaviour and sends its view only to the local page, so
point 6 does not touch it either.

1. **Approvals after an extension.** Should extending a working session at the
   same tier keep the approvals already given? Today it voids them, and the brief
   asks for a decision. Options: keep them, void them as now, or void them only
   when the session had ended. *Before #50.* The code that voids them is outside
   the files that #50 may change.
2. **Actions that came with AR12.** Which of them raise authority, and are those
   that only reduce free? They are the 13 new kinds: the settings for waking,
   chains, messages and waiting times, letting chains go on, forgetting a folder,
   and the role prompts and reminders. AR12 also added marking a trusted machine as
   the operator's own computer and taking that back (`own` and `disown`), and
   confirming a message that looks like a secret. Options for each action, and for
   each direction of one that goes both ways: it raises authority, so it stays at
   the machine; it does not, and is free; it does not, and still stays at the
   machine. Allowing one that raises authority with a proof would change decision
   3. *Before #50.*
3. **Older actions that no source settles.** The same question and the same options
   for `deliver`, `interrupt`, `verify`, `resolve`, `reconcile` and `retire`, an
   earlier end of a working session, a new primary reviewer, a change of role
   without a new primary, a replacement that only moves tasks, a lower tier, a
   stricter role communication limit, and keeping a machine's recorded identity. For
   a lower tier and a stricter limit the owner's texts contradict each other. The
   brief's threat list says that `tier` and `route` are refused "in both
   directions", while the exclusions and decision 3 keep only the raising at the
   machine. Making the two free would change the threat list. Keeping them at the
   machine would go further than decision 3 says. *Before #50.*
4. **Revoking a paired machine.** May a remote browser do it? #50 says yes, and
   the exclusions of the brief say no remote trust change. Options: freely, which
   would change the exclusions, or only at the machine, which would change #50. With
   one proof would be new in both texts. *Before #50.*
5. **A message of the operator.** Decision 3 makes it free. Does it stay free
   without a proof, now that it lets stopped chains go on, wakes chats past the
   limits on wakes and can direct agents? A stolen, unlocked phone can send one too.
   Options: free as decided; free without those effects on chains and wakes; with a
   proof, always or only when it has such an effect; or only at the machine when it
   goes to an agent. All but the first would change decision 3. *Before #50.*
6. **Paths in the view.** Decision 3 says "view all". AR12 then added paths of
   the computer to the view: where the service runs from, the Codex programs it
   found and the folders where chats worked. Should they be an exception?
   Options: show them as decided, leave them out, or show them after a proof. The
   last two would change decision 3. *Before #50*, which gives a remote browser its
   own capabilities with the view.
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
8. **The rest of #51.** Where are the lasting key for `tasks.js client` and
   `coordinate.js join` and the guest's life and turns of decision 12 built? The
   owner moved #51 to AR12, and only the connector has its key. Options, for both
   together or for each by itself: in AR12 before its gate, back in item 11.6, or
   not at all. Not building the life and turns would change decision 12. *Before the
   AR12 gate*, because one option builds it there, and before #52, which needs #51.
9. **What returns after a revoke** (new). Decision 6 says that access returns at the
   machine. The threat list spoke of restoring one browser. Three things are not
   said. *Before #49.*
   - Does the machine restore all browsers or one that the operator chooses? With
     all, a stolen browser comes back too, unless it was removed first.
   - Do five wrong passwords while access is revoked also lock it until the
     operator unlocks it at the machine, or do such tries not count?
   - Does the password stay as it is after a revoke, or must a new one be set at the
     machine before it brings access back? The second would change decision 6.
10. **The password in a browser with a passkey** (new). Decision 5 says "a passkey,
    or a password". Does a password that was set also count in a browser that has a
    passkey? If so, whoever knows it needs no passkey there. Options: it counts in
    every enrolled browser, it counts only in browsers without a passkey, or the
    operator chooses for each browser. If it does not count there, it is also open
    whether it still brings access back in such a browser. If not, that would
    change decision 6. *Before #49.*
11. **Extending a running session of tier C** (new). Decision 3 asks for one proof
    for each remote extension. Decision 7 says that a tier C session that is still
    running "asks for no confirmation, as before". At the machine, that confirmation
    is a question on the page, and there is no proof. Options: a remote browser
    gives the proof without that question; it gives neither, which would change
    decision 3; or it gives the proof and is asked, which would change decision 7.
    *Before #50.*
12. **The service's place at the relay** (new, for the design). The relay matches by
    a workspace id and keeps no key. #48 says that only the service with the room's
    secret can take the room. No text says how a relay that keeps no key checks that
    after a restart, or how a stranger who knows the id is kept from filling the
    places for browsers. Until that is answered, he may be able to keep the operator
    out. 11.3 has to propose an answer. *Before #48 is built.*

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
