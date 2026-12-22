# AgentRelay

AgentRelay is a planned local-first messaging tool for people coordinating
AI coding sessions across repositories and machines. Each session keeps
its own context, model and permissions.

**Status · AR0 design complete.** This repository contains the agreed
design and the first two implementation briefs. There is no runnable
service yet. Avi approves each milestone separately through AR2.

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
