# First builder · AgentRelay AR1

Use the prompt below only when Avi is ready to authorize AR1. Open a
dedicated Astra 6.3 conversation in the AgentRelay repository. Keep
the existing game and Unreal conversations available for the live test.

## Kickoff prompt

```text
You are the dedicated Astra 6.3 builder for AgentRelay. I approve AR1 only.
The game-repository orchestrator coordinates and independently verifies
this milestone. Keep the selected model. No substitution or delegation.

Read AGENTS.md, README.md, CONTEXT.md, docs/BUILD-LOG.md, docs/ROADMAP.md,
docs/ARCHITECTURE.md and docs/milestones/AR1.md. Consult the interview
for decision details. Inspect Git status and preserve existing work,
including local planning files if they have not yet been committed.

Implement AR1 in small, testable slices. Start with the two-client
identity and sandbox feasibility check. Document exact install, run,
test, recovery and rollback commands. Keep all edits in AgentRelay.
Use isolated fixtures and no paid API calls. Ask before changing
client settings. No publication, external service or deployment.

Prepare the game and Unreal VS Code sessions for the five live checks
through the orchestrator. Never claim simulated clients establish live
success. Report any blocker, the exact remaining step and evidence.
Log progress and commit only your reviewed AR1 changes locally, with
plain messages and no AI attribution. End with a concise handoff for
the game orchestrator, including commit IDs, test results, model and
identity evidence, measured costs, gaps and safe next actions. Stop
before AR2.
```

## Return to the orchestrator

Append the handoff to [the build log](../BUILD-LOG.md). Include the
local evidence paths and two participant instructions if the live test
is still pending. The orchestrator checks the tree and test evidence
independently, then reports to Avi. A blocked live check remains open.
