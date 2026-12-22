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

**Session**:
An individual AI conversation that can be addressed directly and has its
own working context.
_Avoid_: Model, machine

**Role**:
A persistent responsibility and message address that can pass from one
session to another.
_Avoid_: Chat ID, provider

**Assignment**:
The link between a role and a session serving it as primary or support.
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

**Primary session**:
The session currently responsible for a role and its incoming work.
_Avoid_: Permanent owner

**Supporting session**:
An individually addressable session helping the primary session fulfil
a role.
_Avoid_: Duplicate role, backup model

**Freeze all**:
A control that suspends dispatch of new work across AgentRelay.
_Avoid_: Kill switch, process termination

**Message**:
A communication between participants. Delivery alone creates no obligation
to carry out work.
_Avoid_: Task, authorization

**Acceptance**:
A session's explicit agreement to take responsibility for a task.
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

**Artifact**:
A file or collection of files produced by a task for later use or
verification. The same artifact may have copies on multiple machines.
_Avoid_: Message attachment, local path

**Protected artifact**:
An artifact explicitly excluded from routine cleanup.
_Avoid_: Latest build, permanent backup

**Paired machine**:
A device Avi has approved to connect to AgentRelay. Its sessions still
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

**Working session**:
A bounded period during which a participant is available for assignments.
The conversation and its outstanding work can outlive this period.
_Avoid_: Conversation lifetime, subscription window

**Listening**:
An active wait for incoming work. A listening session has already begun
waiting and can receive a reply without Avi relaying it.
_Avoid_: Idle wake-up, online

**Wake-up**:
An incoming event that starts a new turn in an existing idle conversation.
_Avoid_: Delivery, notification, launching a replacement

**Agent profile**:
A preauthorized description of a participant's responsibilities, model,
workspace, repository access and spending limits.
_Avoid_: Session, credential

**Coordinator**:
The machine with authority to grant workspace assignments, permissions
and reservations. An orchestrator is a role held by a session.
_Avoid_: Orchestrator, builder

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

**Epic branch**:
The contributor's integration branch for independently reviewed changes
belonging to one epic.
_Avoid_: Release branch, milestone

**Early work**:
An independently useful, reversible contribution explicitly authorized
ahead of its milestone without opening the rest of that milestone.
_Avoid_: Milestone acceptance, automatic advancement
