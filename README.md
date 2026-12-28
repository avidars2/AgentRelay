# AgentRelay

AgentRelay is a local-first messaging tool for people coordinating
AI coding chats across repositories and machines. Each chat keeps
its own context, model and permissions.

**Status · AR1 passed with the approved mixed-model run.** The two original VS Code
chats exchanged live Git revisions, recovered across restart and prevented
duplicate execution. [Same-window isolation](docs/handoffs/AR1-live.md#remaining-isolation-check)
passed in both tested windows. The local [AR3 task model](docs/milestones/AR3.md)
was accepted. AR5 and AR6 were accepted, and AR4 and [AR12](docs/milestones/AR12.md)
for macOS. For AR12 see [below](#existing-chats).
See the [AR1 runbook](docs/handoffs/AR1-live.md) for installation,
participant instructions, client approval, recovery and rollback.
The [build log](docs/BUILD-LOG.md) separates test evidence from live checks.

## Contribute

[Start or resume with one prompt](docs/handoffs/contributor.md) ·
[Contributor guide](CONTRIBUTING.md) · [Milestone checklists](docs/ROADMAP.md) ·
[Eligible issues](https://github.com/avidars2/AgentRelay/issues?q=is%3Aissue+is%3Aopen+label%3Acontributor-ready+label%3Aready)

AR-C1 passed. See the [AR4 handoff](docs/handoffs/AR4-overnight.md). Choose work from the approved
queue. Product milestones require separate acceptance. [MIT license](LICENSE).

## Existing chats

**In main, and accepted for macOS on 2026-12-25.** A chat that is already
open in Claude Code, Codex or Antigravity can join the workspace through a small
program that its own client starts. The operator compares a fingerprint and starts a
working session. Chats can then write to each other where the operator has added a role communication limit, and
an idle chat can be woken to read. Every wake-up is a model turn on the subscription of
that client. Wake-ups and messages between agents have limits, and "Freeze all" stops both.

Chats on two paired computers can write to each other too, when both operators allow it.

It is tested with simulated clients. In the last two runs, in terminal sessions on one Mac, idle
Claude Code, Codex and Antigravity chats were woken by a message, a Claude Code chat and a Codex chat
woke each other, and none spent a turn without a message. An earlier run found faults that are fixed. In the VS Code panel the owner
[first tried it](docs/ar12/evidence.md#the-owners-first-try-in-the-vs-code-panel) with an earlier state, and a Claude Code chat and a Codex chat woke each other. On 2026-12-25 he ran
[the gate](docs/BUILD-LOG.md#2026-12-25--ar12-accepted-for-macos) there with new chats of both clients. Each was woken by a message of the other while idle, and after "Freeze all" both said they could not write. **Nobody has tried it with Antigravity
in the panel** or on Linux. On Windows the owner tried [some of the steps](docs/ar12/guide.md#on-windows), and on 2026-12-26 he tried
[messages between a Mac and a Windows laptop](docs/ar12/evidence.md#the-owners-try-with-two-real-computers). The further checks in the VS Code panel follow separately.

To set it up, run `node agentrelay.mjs setup` in the checkout, with Node 24.19.x. It installs the packages, builds AgentRelay and writes a file that you
double-click to start it. This was tried on one Mac and one Windows computer, and **not yet on Linux**. The [guide](docs/ar12/guide.md#with-one-command) has the details and the same steps by hand.

The setup also offers a skill for your chats. Name it in a chat, with `/agentrelay-connect` or in Codex `$agentrelay-connect`, and the chat sets its folder up and joins, one step
at a time. You compare the fingerprint and start the working session yourself. **No real chat has tried the skill yet.** See [the guide](docs/ar12/guide.md#connect-a-chat-with-the-skill).

[Install, recovery and rollback](docs/ar12/guide.md) ·
[What is proven and what is not](docs/ar12/evidence.md) ·
[Decisions](docs/adr/0002-existing-chats.md)

## Test workspace

[Set up AgentRelay and AgentRelayTest side by side](docs/handoffs/test-workspace.md)
for repeatable revision checks and synthetic message and file rehearsals.

## First proof

Both original chats registered on GPT-6.3 Astra. For this exercise Avi
authorized GPT-6.1 Terra for Unreal after pairing. The game orchestrator
remained on GPT-6.3 Astra. Unreal read its own checkout once per request
and replied directly. The all-Astra exchange remains untested.

The exercise demonstrated active listening. Starting a new turn in an
idle chat was not shown there. [AR12](docs/ar12/evidence.md) tested that later.

## Start here

| If you're… | Read |
| --- | --- |
| Moving files between two computers before AgentRelay can | [Guide to two outside tools](docs/guides/file-transfer-tools.md) |
| Reviewing what comes next | [Roadmap](docs/ROADMAP.md) and [build log](docs/BUILD-LOG.md) |
| Reproducing the original build | [Agent rules](AGENTS.md) and [builder handoff](docs/handoffs/first-builder.md) |
| Checking the proof | [Local exchange](docs/milestones/AR1.md) and [availability](docs/milestones/AR2.md) |
| Evaluating the design | [Architecture](docs/ARCHITECTURE.md) and [glossary](CONTEXT.md) |
| Checking scope or permissions | [Design interview](docs/design-interview.md) |

The core service should work without hosted infrastructure. Individual
AI clients still need their usual provider access. Later milestones add
optional remote routes and storage. No API credits are needed for AR1.
