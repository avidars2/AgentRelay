# AgentRelay roadmap

The interview is complete. AR0 produced the design package. Avi authorized
[AR1](milestones/AR1.md) only. The mixed-model live exchange passed
AR1.2–5. [Same-window isolation](handoffs/AR1-live.md#remaining-isolation-check)
passed for both windows under AR1.1. AR2 awaits approval. Each milestone needs
a bounded brief, acceptance evidence, review and a handoff before advancing.

| Stage | Deliverable | Evidence required to advance |
| --- | --- | --- |
| AR0 | Repository guidance, architecture and initial briefs | Documentation checked, first experiment specified |
| AR1 | Local messaging between independent chats (approved Astra/Terra run) | All five live [acceptance tests](milestones/AR1.md) |
| AR2 | Listening and wake-up feasibility | [Client matrix](milestones/AR2.md), usage evidence and Avi's decision |
| AR3 | Tasks, authorization, revisions, ownership and recovery | Conflicts pause, stale work stops, uncertain effects survive restart |
| AR4 | Local React dashboard | Inspect hierarchy, reassign roles, change tiers, resolve approvals and freeze dispatch |
| AR5 | Paired Mac and Windows machines on LAN | Private discovery, manual fallback, revocation, reconnect and replay tests |
| AR6 | Gemini Neon on Windows | Verified model and two-way Mac exchange with ownership intact |
| AR7 | Artifact inventory and direct transfers | Resume an interrupted transfer, verify digest and enforce storage thresholds |
| AR8 | Claude Code and approved API profiles | Test supported delivery modes, exhaustion, budget enforcement and handoff |
| AR9 | Remote routes and offline reconciliation | Recover across partitions without conflicting assignments or lost corrections |
| AR10 | Installation and background services | Clean install, startup modes, upgrade, rollback and uninstall on both platforms |

## Decision after AR2

Avi reviews the measured tradeoffs before approving further development
or changing orchestration autonomy. If idle wake-up is unavailable, show
the best verified listening or notification workflow and its limits.
Do not proceed automatically to the dashboard.

## Deferred collaboration

Avi may later invite another developer's agents to take scoped work under
orchestrator review. A future deliverable is one onboarding prompt covering
clone, issue, branch, implementation, review, pull request and authorized
merge. No access, issue setup, contributor automation or prompt is part
of AR0–AR2.
