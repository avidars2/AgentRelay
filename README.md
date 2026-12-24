# AgentRelay

AgentRelay is a local-first messaging tool for people coordinating
AI coding sessions across repositories and machines. Each session keeps
its own context, model and permissions.

**Status · AR1 passed with the approved mixed-model run.** The two original VS Code
chats exchanged live Git revisions, recovered across restart and prevented
duplicate execution. [Same-window isolation](docs/handoffs/AR1-live.md#remaining-isolation-check)
passed in both tested windows. The local [AR3 task model](docs/milestones/AR3.md)
was accepted. AR5 and AR6 were accepted. AR4 is active under [#21](https://github.com/avidars2/AgentRelay/issues/21).
[AR12](docs/milestones/AR12.md) comes next. It will let chats that are already open join
and message each other.
See the [AR1 runbook](docs/handoffs/AR1-live.md) for installation,
participant instructions, client approval, recovery and rollback.
The [build log](docs/BUILD-LOG.md) separates test evidence from live checks.

## Contribute

[Start or resume with one prompt](docs/handoffs/contributor.md) ·
[Contributor guide](CONTRIBUTING.md) · [Milestone checklists](docs/ROADMAP.md) ·
[Eligible issues](https://github.com/avidars2/AgentRelay/issues?q=is%3Aissue+is%3Aopen+label%3Acontributor-ready+label%3Aready)

AR-C1 passed. See the [AR4 handoff](docs/handoffs/AR4-overnight.md). Choose work from the approved
queue. Product milestones require separate acceptance. [MIT license](LICENSE).

## Test workspace

[Set up AgentRelay and AgentRelayTest side by side](docs/handoffs/test-workspace.md)
for repeatable revision checks and synthetic message and file rehearsals.

## First proof

Both original chats registered on GPT-6.3 Astra. For this exercise Avi
authorized GPT-6.1 Terra for Unreal after pairing. The game orchestrator
remained on GPT-6.3 Astra. Unreal read its own checkout once per request
and replied directly. The all-Astra exchange remains untested.

The exercise demonstrated active listening. Starting a new turn in an
idle chat remains unverified.

## Start here

| If you're… | Read |
| --- | --- |
| Reviewing what comes next | [Roadmap](docs/ROADMAP.md) and [build log](docs/BUILD-LOG.md) |
| Reproducing the original build | [Agent rules](AGENTS.md) and [builder handoff](docs/handoffs/first-builder.md) |
| Checking the proof | [Local exchange](docs/milestones/AR1.md) and [availability](docs/milestones/AR2.md) |
| Evaluating the design | [Architecture](docs/ARCHITECTURE.md) and [glossary](CONTEXT.md) |
| Checking scope or permissions | [Design interview](docs/design-interview.md) |

The core service should work without hosted infrastructure. Individual
AI clients still need their usual provider access. Later milestones add
optional remote routes and storage. No API credits are needed for AR1.
