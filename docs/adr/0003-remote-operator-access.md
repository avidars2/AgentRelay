# Reach the dashboard from elsewhere through a relay that the operator runs

Avi wants to reach the live dashboard from a browser outside the home network.
This record holds the decisions for [AR11](../milestones/AR11.md), the reasons
that the brief gives, and what was turned down. The brief has the parts, the
enrolment, the threats and the checklist.

**Status.** Avi made decisions 1 to 12 on 23 December 2026. On 24 December he
put AR12 before AR11, and on 25 December he allowed items 11.1 and 11.2 to start
before the AR12 gate. That does not open the milestone. Nothing of the relay,
the enrolment or the remote role is built. His review of this record is still to
come, and [some points](#open) wait for his answer.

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

### 6. One button revokes all remote access

*Answered by the owner, 23 December 2026.* The button is on the remote page and
at the machine. It ends every remote connection and sign-in, including the
browser that pressed it, and needs no proof. Before it acts it asks whether to
freeze all work as well. By itself it does not stop agents. Enrolled browsers are suspended and not forgotten. Access returns at the machine, or with
the password in a browser that was enrolled before. Without a password it
returns only at the machine.

- **Reason.** The brief calls it the step for an emergency. It gives no reason
  for suspending browsers instead of forgetting them, or for letting the
  password bring access back.
- **Turned down.** The brief names no alternative.

### 7. A working session lasts up to seven days and never renews itself

*Answered by the owner, 23 December 2026.* The limit holds for every tier, and
the operator extends the session. Extending one of tier C that is still running
asks for no confirmation, as before. The limit was built as a follow-up to AR4.

- **Reason.** The brief gives none. It notes that the rule "Trust never renews a
  working grant" stays, since nothing renews by itself.
- **Turned down.** Working sessions that renew by themselves.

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
- show "Revoke all remote access" as done when it was not.

What holds is the remote role, because the service at home enforces it. Revoking
at the machine holds too, as long as the password was not taken. With the
password, access returns in a browser that was enrolled before, see
[decision 6](#6-one-button-revokes-all-remote-access). The brief says of the
first two ways that enrolment at the machine, the remote role and "Revoke all
remote access" hold as before. For revoking, that is true only within these
limits.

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
raising of authority stays at the machine, the exclusions of the brief, and the
list in #50, which is not part of the owner's decision text. "Not named" means that none of
them names the action. Those rows are [open](#open).

| Action | From a remote browser | Source |
| --- | --- | --- |
| `create`, `correct`, `handoff`, `cancel` | Freely | Decision 3 |
| `message` | Freely. To an agent it also lets stopped chains go on, which `chain_resume` does alone | Decision 3, from before AR12. Open |
| `message` that looks like a secret, confirmed | | Not named |
| `freeze`, `pause` | On: freely. Off: with one proof | Decision 3 |
| `decide` | Deny: freely. Approve: with one proof | Decision 3 |
| `session`, a later end | With one proof, at the tier it has. The brief adds: running or ended, up to seven days from now. A chat of the operator's other computer is extended only there | Decision 3, brief |
| `session`, an earlier end | | Not named |
| `revoke` | Freely | Decision 3 |
| `grant` | Only at the machine | Exclusions, #50 |
| `replace` | Only at the machine | #50 |
| `role`, a new primary | Only at the machine | #50 |
| `role`, any other change | | Not named |
| `tier`, higher | Only at the machine | Exclusions, #50 |
| `tier`, lower | | Not named |
| `route`, looser | Only at the machine | General rule, #50 |
| `route`, stricter or taken away | | Not named |
| `device`, revoke | Contradictory, so open. #50 lets a remote browser revoke a machine. The exclusions rule out a remote trust change. Decision 3 says only "revoke" | #50 against the exclusions |
| `device`, trust | Only at the machine | Exclusions, #50 |
| `device`, forget | Only at the machine | #50 |
| `device`, accept a changed identity | Only at the machine | #50 |
| `device`, keep the recorded identity (also `accept_change`) | | Not named |
| `device`, `own` and `disown` | | Not named |
| `deliver`, `interrupt`, `verify`, `resolve`, `reconcile`, `retire` | | Not named |
| `wake`, `wake_all`, `wake_total`, `inbox_hold`, `forget_folder` | | Not named, came with AR12 |
| `chain`, `chain_resume`, `write_limit`, `unattended`, `text_wait`, `own_restarts` | | Not named, came with AR12 |
| `role_prompt`, `role_reminder` | | Not named, came with AR12 |

## Open

These points wait for the owner. Points 2 to 5 have to be answered before #50 is
built.

1. **Approvals after an extension.** Should extending a working session at the
   same tier keep the approvals already given? Today it voids them, and the brief
   asks for a decision. Options: keep them, void them as now, or void them only
   when the session had ended.
2. **Actions that came with AR12.** Which of the 13 raise authority, and are
   those that only reduce free? They are the settings for waking, chains,
   messages and waiting times, letting chains go on, forgetting a folder, and the
   role prompts and reminders. Options for each action, and for each direction of
   one that goes both ways: it raises authority, so it stays at the machine; it
   does not, and is free; it does not, and still stays at the machine. Allowing
   one that raises authority with a proof would change decision 3.
3. **Older actions that no source names.** The same question and the same options
   for `deliver`, `interrupt`, `verify`, `resolve`, `reconcile` and `retire`, an
   earlier end of a working session, a change of role other than a new primary, a
   lower tier, a stricter role communication limit, keeping a machine's recorded
   identity, `own` and `disown`, and confirming a message that looks like a
   secret. The brief's threat list speaks of `tier` and `route` "in both
   directions" and does not say whether the reducing one is refused.
4. **Revoking a paired machine.** May a remote browser do it? #50 says yes, and
   the exclusions of the brief say no remote trust change. Options: freely, or
   only at the machine. With one proof would be new in both texts.
5. **A message of the operator.** Decision 3 makes it free. Does it stay free
   without a proof, now that it lets stopped chains go on, wakes chats past the
   limits on wakes and can direct agents? Options: free as decided, or free
   without those effects on chains and wakes. Asking for a proof, always or only
   when it has such an effect, would change decision 3.
6. **Paths in the view.** Decision 3 says "view all". AR12 then added paths of
   the computer to the view: where the service runs from, the Codex programs it
   found and the folders where chats worked. Should they be an exception?
   Options: show them as decided, leave them out, or show them after a proof. The
   last two would change decision 3.
7. **A taken-over page.** Does the owner accept that in every way of deploying
   it can [act within the remote role](#what-a-taken-over-page-can-do) and, with a
   taken password, undo "Revoke all remote access"? Options: accept both; accept
   the first and drop the password, which would change decision 5; accept the
   first and let access return only at the machine, which would change decision 6;
   or accept neither, which would change decision 2.
8. **The rest of #51.** Where are the lasting key for `tasks.js client` and
   `coordinate.js join` and the guest's life and turns of decision 12 built? The
   owner moved #51 to AR12, and only the connector has its key. Options: in AR12
   before its gate, back in item 11.6, or not at all. The last would change
   decision 12.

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
