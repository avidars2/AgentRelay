# AgentRelay

AgentRelay is a local-first messaging tool for people coordinating
AI coding sessions across repositories and machines. Each session keeps
its own context, model and permissions.

**Status · AR1 implementation, live proof pending.** The Mac service,
MCP adapter and diagnostics CLI support the Git revision exchange.
See the [AR1 runbook](docs/handoffs/AR1-live.md) for installation,
participant instructions, client approval, recovery and rollback.
The [build log](docs/BUILD-LOG.md) separates test evidence from live checks.

## First proof

Two existing Astra 6.3 conversations in VS Code on one Mac exchange a
question and a live Git revision. The game orchestrator asks the Unreal
builder. The builder reads its own checkout and replies. Avi should only
need to start the experiment. An interrupted delivery must survive a
restart, and a repeated request must not cause a second execution.

The first test uses active listening. Starting a new turn in an idle chat
is a separate experiment. Neither capability has been demonstrated yet.

## Start here

| If you're… | Read |
| --- | --- |
| Reviewing what comes next | [Roadmap](docs/ROADMAP.md) and [build log](docs/BUILD-LOG.md) |
| Starting the first build | [Agent rules](AGENTS.md) and [builder handoff](docs/handoffs/first-builder.md) |
| Checking the proof | [Local exchange](docs/milestones/AR1.md) and [availability](docs/milestones/AR2.md) |
| Evaluating the design | [Architecture](docs/ARCHITECTURE.md) and [glossary](CONTEXT.md) |
| Checking scope or permissions | [Design interview](docs/design-interview.md) |

The core service should work without hosted infrastructure. Individual
AI clients still need their usual provider access. Later milestones add
optional remote routes and storage. No API credits are needed for AR1.
