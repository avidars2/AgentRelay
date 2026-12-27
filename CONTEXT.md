# AgentRelay

AgentRelay helps independent AI chats coordinate work across repositories and
machines while preserving each chat's own working context.

## Language

**Orchestrator**:
The role responsible for coordinating work across projects and reporting
progress to the person overseeing it.
_Avoid_: Main model, master chat

**Builder**:
The role responsible for carrying out a piece of work and reporting its
outcome. A builder can work in a separate chat on another machine.
_Avoid_: Subagent, worker process

**Handoff**:
The information passed to someone taking over or continuing work, including
what has been verified and what remains open.
_Avoid_: Chat transfer, file transfer

**Operator**:
The person who owns a workspace and controls it from the dashboard. In this
project that is Avi.
_Avoid_: User, admin

**Chat**:
An individual AI conversation that can be addressed directly and has its
own working context.
_Avoid_: Session, model, machine

**Client**:
The program a chat runs in, such as an editor extension or a terminal tool.
_Avoid_: Model, provider, chat

**Agent**:
A chat as a participant in a workspace, once it has joined.
_Avoid_: Model, client, subagent

**Role**:
A persistent responsibility and message address that can pass from one
chat to another.
_Avoid_: Chat ID, provider

**Role prompt**:
The operator's words on what a chat with a role does with the messages it
receives. There is one for each role, and the service states it to the chat.
_Avoid_: Instruction, system prompt, permission tier

**Assignment**:
The link between a role and a chat serving it as primary or support.
_Avoid_: Task, permission

**Task**:
A unit of work that can be requested, tracked and reported on across
multiple messages.
_Avoid_: Message, assignment

**Permission tier**:
The level of authority AgentRelay gives an incoming request. The receiving
client's own restrictions still apply.
_Avoid_: Model access, sandbox mode

**Workspace**:
A group of related roles, tasks, messages and permissions that can span
multiple repositories and machines.
_Avoid_: Repository, machine

**Primary chat**:
The chat currently responsible for a role and its incoming work.
_Avoid_: Permanent owner

**Supporting chat**:
An individually addressable chat helping the primary chat fulfil a role.
_Avoid_: Duplicate role, backup model

**Freeze all**:
A control that suspends dispatch of new work across AgentRelay.
_Avoid_: Kill switch, process termination

**Message**:
A communication between participants. Delivery alone creates no obligation
to carry out work.
_Avoid_: Text, task, authorization

**Acceptance**:
A chat's explicit agreement to take responsibility for a task.
_Avoid_: Delivery, read receipt

**Correction**:
A revision that supersedes earlier instructions for the same task.
_Avoid_: Retry, duplicate task

**Reservation**:
A participating agent's claim on a shared resource for a specific task,
so others can avoid conflicting work.
_Avoid_: File lock, exclusive filesystem access

**Approval request**:
A request for authorization to perform a specific action that cannot
proceed under the current permissions alone.
_Avoid_: Status update, task acceptance

**Item**:
A file or collection of files that can be sent to another chat or machine,
for example the output of a task kept for later use or verification. The
same item may have copies on multiple machines.
_Avoid_: Artifact, message attachment, local path

**Inventory**:
The items that belong to the folder a chat works in. Chats that work in the
same folder share it. Other files that a chat can reach on its machine are
not part of it.
_Avoid_: Whole disk, machine storage, message history

**Protected item**:
An item explicitly excluded from routine cleanup.
_Avoid_: Protected artifact, latest build, permanent backup

**Paired machine**:
A device Avi has approved to connect to AgentRelay. Its chats still
need permission to act in a workspace.
_Avoid_: Discovered device, trusted agent

**Discovered machine**:
A machine that advertises AgentRelay on the local network. Discovery
alone grants no access.
_Avoid_: Paired machine, authorized participant

**Delivery route**:
The path used to reach a paired machine. A change of route does not
change the machine's identity or permissions.
_Avoid_: Agent identity, permission tier

**Role communication limit**:
A rule that lets messages pass from one role to another, up to a permission
tier. Without one, no message passes between those two roles. It applies to
every chat holding either role and outlasts any working session.
_Avoid_: Route, limit between roles, per-chat permission

**Working session**:
A period that the operator starts for a chat, with its role, permission
tier and end. It is bounded unless the operator chooses otherwise: for a
chat on this computer or on one of his own computers he can start it
without an end. The chat and its outstanding work can outlive it.
_Avoid_: Session, conversation lifetime, subscription window

**Join**:
A chat's request to take part in a workspace. Joining alone grants nothing
until the operator starts a working session for it.
_Avoid_: Pairing, working session

**Connector**:
The part of AgentRelay that a client runs so that its chat can join a
workspace and exchange messages.
_Avoid_: Client, plugin, agent

**Fingerprint**:
A short code shown both in a chat and on the dashboard, so the operator can
confirm that they are the same chat. A name proves nothing.
_Avoid_: Name, password

**Inbox**:
The messages waiting for a chat to read.
_Avoid_: Notification, wake-up

**Listening**:
An active wait for incoming work. A listening chat has already begun
waiting and can receive a reply without Avi relaying it.
_Avoid_: Idle wake-up, online

**Wake-up**:
An incoming event that starts a new turn in an existing idle conversation.
_Avoid_: Delivery, notification, launching a replacement

**Wake notice**:
The fixed line a chat is shown on a wake-up, saying that a message waits.
It never contains the message.
_Avoid_: Message, instruction

**Wake limit**:
A bound on how often a chat may be woken.
_Avoid_: Chain length, role communication limit

**Chain**:
A run of messages between agents with none from the operator in between.
It stops at a set length until the operator takes part again.
_Avoid_: Thread, task

**Orchestrator copy**:
A copy of a message between two other agents, given to the primary
orchestrator so it can follow the work.
_Avoid_: Forward, chat transcript

**Own computer**:
A paired machine that the operator has marked as his own, on each of the
two machines for the other.
_Avoid_: Paired machine, trusted machine

**Agent profile**:
A preauthorized description of a participant's responsibilities, model,
workspace, repository access and spending limits.
_Avoid_: Chat, credential

**Coordinator**:
The machine with authority to grant workspace assignments, permissions
and reservations. An orchestrator is a role held by a chat.
_Avoid_: Orchestrator, builder

**Dashboard host**:
The machine serving the operator dashboard for a workspace. Hosting
the dashboard does not by itself confer coordinator authority.
_Avoid_: Coordinator, orchestrator

**Remote browser**:
A browser away from the dashboard host that the operator has linked, so
that he can see the workspace and act in it through the relay.
_Avoid_: Phone app, remote session, client

**Relay**:
A server between a remote browser and the dashboard host. It passes
their messages on and can neither read them nor act.
_Avoid_: Mirror, proxy, hosted dashboard

**Proof**:
The operator's passkey, password or one-time key, given for one action that
asks for it. For a set time it can also cover other everyday actions in the
same remote browser.
_Avoid_: Sign-in, approval, confirmation

**One-time key**:
A key that the operator makes at the machine. It works once, and only in the
remote browser it is typed into. It brings that browser back after remote
access was revoked or five wrong passwords suspended it, or is a proof there in place of a passkey that is
not working.
_Avoid_: Recovery key, return key, one-time password, backup code

**At the machine**:
Done in the dashboard on the dashboard host itself. Some actions are
possible only there and never from a remote browser.
_Avoid_: Locally, offline

**Dashboard variation**:
One of the alternative designs Avi can use to try the same workspace
and compare how each presents the same actions and information.
_Avoid_: Separate workspace, permission profile

**Live workspace**:
A workspace where an authorized action can affect actual participants,
assignments and work.
_Avoid_: Preview workspace, connected machine

**Preview workspace**:
A simulated workspace where Avi can compare dashboard variations and
try actions without affecting real machines, agents or assignments.
_Avoid_: Live workspace, test account

**Outcome unknown**:
A state where an operation may have taken effect but its result is
unconfirmed. Reconcile the evidence before any retry.
_Avoid_: Failed, safe to retry

## Contributor workflow

**Eligible issue**:
A unit of work that a contributor may choose independently within an
approved milestone, subject to its scope and prerequisites.
_Avoid_: Assignment, open issue

**Epic review**:
A second review of the integrated work in an epic by Avi or an approved
independent contributor, after individual issues have received independent
review.
_Avoid_: Issue review, milestone acceptance

**Milestone acceptance**:
Avi's decision, informed by the orchestrator's review, that the completed
work satisfies the milestone's objectives.
_Avoid_: Epic review, merge

**Issue claim**:
A contributor's public commitment to work on an eligible issue. It
coordinates work among contributors and carries no additional authority.
_Avoid_: Assignment, task acceptance, reservation

**Dependency gate**:
The point at which work that relies on an earlier change may begin.
It depends on the risk of the earlier change.
_Avoid_: Permission tier, milestone acceptance

**User guidance checkpoint**:
Avi's own check, during a milestone, that the work matches the use case he
described. It blocks no other work and is not acceptance.
_Avoid_: Milestone acceptance, epic review

**Epic branch**:
The contributor's integration branch for independently reviewed changes
belonging to one epic.
_Avoid_: Release branch, milestone

**Early work**:
An independently useful, reversible contribution explicitly authorized
ahead of its milestone without opening the rest of that milestone.
_Avoid_: Milestone acceptance, automatic advancement
