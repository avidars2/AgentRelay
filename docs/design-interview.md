# AgentRelay design interview

## Starting point · 2026-12-21

Avi wants independent chats to coordinate without copying prompts between
them. The first participants are the game orchestrator and Unreal builder
on Mac, followed by Gemini Neon on Windows. Existing file transfer tools
can move builds. The chats should keep their chosen models and permissions.

## Reference case — merged change

The Mac builder reported a local music change at revision A. By the time
the orchestrator read the handoff, the remote already contained that change
in merge B. An instruction to require HEAD exactly at revision A would
have stopped a correct Windows checkout. Use this case to test how a
correction reaches a recipient before or during work.

## Round 1 — Agreed with Avi, 2026-12-21

1. Coordinate assignments, results and follow-ups automatically. Leave
   room for broader project autonomy later. Consequential actions such
   as production deployment require Avi's approval by default.
2. Start with active waiting during working sessions. Investigate waking
   idle chats early, separately for each client. A delivered message
   alone does not establish that a chat has started work.
3. Build a reusable personal tool with configurable projects, machines,
   providers and roles. Public distribution is possible later.
4. Address persistent roles by default and individual sessions directly
   when needed. Include a dashboard showing which agents are working
   under which orchestrator. Include role reassignment if lightweight.
5. Allow direct agent communication and automatically keep the
   orchestrator informed.
6. Give Avi three permission tiers in the dashboard. A requires Avi's
   approval to act. B, the default, permits predefined actions between
   sender and recipient. C treats an authorized sender's request as
   Avi's instruction within AgentRelay. Preserve the sender's identity
   and all client, sandbox and platform restrictions at every tier.
   See Round 2 for the limits at C.
7. Preserve messages, tasks, decisions, progress, commit references and
   verification results across handoffs. Exclude full chat transcripts,
   raw terminal logs and file copies by default.
8. Prove the workflow on one Mac first. Eventually support internet
   delivery and queuing while the primary Mac is offline. Offline
   delivery does not imply execution on a sleeping machine.

## Round 2 — Agreed with Avi, 2026-12-21

1. Each role has one primary session and may have individually addressable
   supporting sessions.
2. Reassigning a role transfers pending role messages, responsibilities and
   relevant history. Existing tasks stay with their owners by default.
   Offer Pause and hand over for an unavailable owner. Give the successor
   a concise summary of open decisions, active tasks, changes and references.
3. Deliver the first dashboard incrementally. Show connected agents,
   machines, hierarchy, messages and task history. Let Avi reassign roles,
   change tiers, send instructions, decide approval requests and pause new
   work per agent. Defer cost tracking, session launch, orchestration
   templates and mobile remote management.
4. Default each role to B with optional sender-to-recipient role overrides.
   On replacement, require Avi to confirm before restoring Tier C.
5. Use the configurable defaults below. Always preserve sender identity,
   repository rules, client restrictions and sandbox approvals.
6. Recheck permissions before each subsequent operation. An operation
   already running can finish. Freeze all stops further dispatch across
   AgentRelay. It does not guarantee interruption of external processes.
7. Isolate workspaces by default, including history and permissions.
   Only explicitly authorized connections may cross workspaces.

### Permission defaults

Ask means Avi must approve. Allowed means permitted by the relay within
the stated scope. Only Avi can authorize changes to relay permissions.

| Operation | A · Supervised | B · Delegated | C · Trusted |
| --- | --- | --- | --- |
| Exchange messages and reports | Allowed | Allowed | Allowed |
| Read authorized files, edit project files, run tests | Ask | Allowed | Allowed |
| Compile and package builds | Ask | Allowed | Allowed |
| Create local branches and commits | Ask | Allowed | Allowed |
| Assign tasks to existing builders | Ask | Allowed | Allowed |
| Push to GitHub or merge branches | Ask | Ask | Allowed |
| Upload builds to approved destinations | Ask | Ask | Allowed |
| Spend API credits within an approved budget | Ask | Ask | Allowed |
| Deploy to production | Ask | Ask | Ask |
| Change relay permissions | Ask | Ask | Ask |
| Destructive operations | Ask | Ask | Ask |

## Round 3 — Agreed with Avi, 2026-12-21

1. Distinguish conversational messages, actionable tasks and structured
   requests for decisions or approvals. Show them separately in the dashboard.
2. Record time and owner at each transition from created through delivered,
   accepted, in progress, verification and completed. Support blocked,
   awaiting approval, cancelled, failed and superseded states. Delivery
   alone does not transfer responsibility.
3. Keep revisions. Replace outdated pending instructions and notify active
   owners. Require acknowledgment of material corrections before affected
   work continues. Use the merged change case for regression testing.
4. Within platform and sandbox limits, resolve conflicting instructions
   in order of authority. Avi comes first, then applicable project rules
   and decisions, assigned orchestrator, authorized builders and suggestions.
   Pause affected work on equal-authority conflict and escalate it.
5. Report connected, waiting, working, busy externally, unresponsive,
   offline or usage limited when observable. Otherwise report unknown.
   Use task-specific timeouts to notify the orchestrator. Investigate
   existing work before controlled reassignment. Silence alone never
   authorizes a second build.
6. One active owner per task. Deduplicate repeat deliveries. Let agents
   reserve resources such as an asset set, roadmap, machine packaging job,
   migration or deployment. These coordinate participating agents only.
7. Set verification requirements at creation. Default to self-checks for
   research and documentation, orchestrator review for gameplay, build
   evidence and review for Unreal, independent review for security, and
   Avi's approval plus post-deploy checks for production. Track pending
   human verification separately from implementation completion.
8. Explicit prerequisites make tasks eligible automatically once met.
   Retain permission checks and required approval gates.
9. Handle routine updates, waiting, dashboard refreshes and summaries of
   status in ordinary software where possible. Consolidate updates for
   agents. Notify on blockers, corrections, approvals and completion.
   Apply configurable spending limits to API-backed agents.

## File sharing — confirmed inputs

Prefer free, open-source tools where practical. Avi already uses Blip
and Magic Wormhole and has optional cloud storage available for
persistent large files when local storage runs low. Available capacity
is unverified. The Mac has Blip, Google Drive and Magic Wormhole 0.24.0.
No transfers, account access, file deletion or hosting setup authorized
by this interview.

## Round 4 — Agreed with Avi, 2026-12-22

1. Prefer local references on one machine, Git for tracked source, and
   direct transfers for one-off files. Magic Wormhole and manual Blip are
   options subject to the connectivity rule below. Use Google Drive for
   approved persistent storage or asynchronous file delivery. Allow overrides.
2. Catalog artifacts by task, producer, version, source commit, creation
   date, size, SHA-256, locations, verification, supersession and protection.
3. Report available bytes and percentage. Warn below 20%, recommend
   archival below 10%, and block builds without enough estimated space.
   Include staging and cache needs. Verify remote copies and require Avi's
   approval before local removal. Automatic cleanup is a future option.
4. Require approved machines, destinations, scopes and permission tiers.
   Allow small authorized reports. Always ask for public links. Never
   transfer secrets as artifacts. Apply Round 2 upload rules to Drive.
5. Start on the Mac. Keep the coordinator portable to an always-on host.
   No always-on machine confirmed. Keep large artifacts outside the queue.
6. Core connectivity must work without third-party services. Avi wants
   automatic local detection explored. The optional Drive archive is
   separate from message delivery. See the follow-up below.
7. Pair machines by temporary code and explicit approval, then authorize
   roles. Support disconnection, revocation and credential rotation.
8. Configurable defaults include a 500 GB soft Drive allocation and approval
   above 5 GB per automatic transfer. Recommend keeping the latest three
   development builds per platform and reviewing evidence after 30 days.
   Retain releases until explicitly removed, exclude protected artifacts
   from cleanup and keep coordination records until manually removed.
9. Keep operational history in AgentRelay and durable development records
   in each repository. Generate handoff summaries on demand.

## Round 4 follow-up — Agreed with Avi, 2026-12-22

1. Discover peers locally with mDNS and DNS-SD. Allow manual addresses
   when discovery fails. Authenticate paired identities before exchanging
   data. Use encrypted direct transfers with progress, speed, bandwidth
   limits, free-space checks, resume and SHA-256 verification.
2. Prefer direct LAN, then self-managed WireGuard, then an optional
   self-hosted coordinator. Queue locally when no authorized path works.
   Implement incrementally. A remote path needs a reachable endpoint.
3. Keep persistent inboxes, outboxes and history per machine. Synchronize
   on reconnect. While disconnected, continue only previously authorized
   work whose permissions and resource claims are still verifiable.
   Wait for fresh approvals or uncertain exclusive reservations.
   Without an online intermediary, both peers must overlap to exchange data.
4. Messaging, discovery, authentication, dashboard and local transfers
   require no third-party service. External integrations are opt-in,
   including Drive, GitHub, Blip and public Wormhole infrastructure.
   Existing AI provider connectivity is separate.
5. Reconnect paired devices automatically and show route and last contact.
   Resume eligible transfers and synchronize messages. Check revisions,
   expiry and permission before dispatch. Support revocation and forgetting.
   Require fresh approval for changed identities.

## Round 5 — Agreed with Avi, 2026-12-22

1. Start with two independent Codex VS Code sessions using Astra 6.3
   on one Mac. Exchange a live Git revision request and reply without
   Avi relaying messages. Then target Windows Gemini Neon, Claude Code
   Channels, approved Claude API profiles and other providers, in order.
2. Support manual checks, listening, event delivery and separately managed
   processes as client capabilities allow. Prioritize listening and events.
   Test the actual client before claiming that idle sessions can wake.
3. Return to listening after tasks in an active working session. Default
   to two hours, extendable and switchable from the dashboard. Preserve
   unfinished work on expiry. Stop on usage exhaustion. Avoid empty model
   turns and measure timeout costs before relying on long waits.
4. When wake-up is unavailable, offer a desktop notification and prepared
   instruction, supported extension integration or a separately managed
   process where feasible. Preserve model choice. No simulated keystrokes
   or edits to internal chat databases.
5. Configure permitted model alternatives by role and task category.
   Block if a required model is unavailable without an approved fallback.
   No substitutions for the first Astra test.
6. Launch only explicitly authorized profiles defining provider, model,
   workspace, repositories, responsibilities and spending limits.
7. On exhaustion, record last confirmed state, preserve tasks and evidence,
   alert the orchestrator, offer authorized replacement and prepare a
   compact handoff. Reconcile ownership before resuming eligible work.
   Distinguish reported, estimated and unknown usage.
8. Generate provider- and repository-specific onboarding prompts from
   the dashboard. After authentication, supply role, permissions, pending
   work and handoff. Report capabilities before listening.

## Round 6 — Agreed with Avi, 2026-12-22

1. AR1 covers local registration, persistent messaging, acknowledgments,
   waiting for replies, basic CLI diagnostics and MCP integration. Defer
   dashboard, networking between machines, file transfer and paid builders.
2. Use one local service with SQLite and lightweight MCP clients. Keep
   each VS Code conversation in its own sandbox and working directory.
3. Require all five AR1 checks with both original Astra 6.3 conversations:
   - AR1.1: register independently in the game and Unreal Mac repositories.
   - AR1.2: request the current Unreal Git revision from the game chat.
   - AR1.3: receive, inspect and return the live revision without Avi
     manually relaying anything. Verify against Git at the time of the test.
   - AR1.4: retain a message through recipient disconnection and reconnect.
   - AR1.5: redelivery does not cause duplicate task execution.
4. AR2 investigates availability separately. Try supported provider events,
   long MCP waits, supported VS Code extension interfaces, managed agents
   and desktop notification fallback, in that order. Test a build-length
   wait and report actual limitations. Listening does not prove wake-up.
5. Measure idle CPU, memory, latency, network traffic, model calls, exposed
   token counts, API spending, disconnect recovery and Mac sleep/wake.
   Target zero idle inference and no paid API use during AR1. Distinguish
   unknown metrics from measured zeros.
6. A dedicated Astra 6.3 builder in AgentRelay will implement. The game
   orchestrator prepares briefs and independently checks each milestone.
   Use AgentRelay itself to coordinate development once proven.
7. Create documentation as needed. Root AGENTS.md, CLAUDE.md, CONTEXT.md
   and README.md cover shared rules, Claude guidance, language and entry
   points. Use docs/ for this interview, ROADMAP.md, ARCHITECTURE.md,
   BUILD-LOG.md, adr/, milestones/ and handoffs/. Keep source in src/,
   tests in tests/ and local evidence in ignored/.

## Round 7 — Agreed with Avi, 2026-12-22

1. TypeScript, Node.js and SQLite with MCP adapters, Unix domain sockets
   on Mac and named pipes on Windows. Later add authenticated encrypted
   peer links, React, WebSockets and CLI distribution. Verify libraries
   during implementation and cover unit and integration behaviour.
2. Start manually, then add startup by the first client and optional
   background login startup with Mac menu bar and Windows tray controls.
3. Store personal state in OS application data and credentials in the
   system credential store. Support scoped exports and encrypted backups.
4. One authoritative coordinator per workspace, initially the Mac.
   Permit offline progress within confirmed authority and queue updates.
   Transfer authority explicitly, with no new shared grants while uncertain.
5. Enforce relay authorization, require cooperating agents to check scope
   and respect independent platform and OS restrictions.
6. Track outcome unknown after ambiguous failures. Check external evidence
   before retrying and escalate unresolved ambiguity.
7. Default to 20 automated exchanges per task, two safe retries per failed
   operation, three delegation levels, three simultaneous managed builders
   and two-hour working sessions. Disable spending until approved. Stop
   repeated identical failures and support emergency dispatch freeze.
8. Adopt [AR0 through AR10](ROADMAP.md) with a mandatory review after AR2.
9. Avi authorizes one milestone at a time through AR2. The orchestrator
   coordinates implementation and verification within that scope.
   Reconsider wider autonomy at the feasibility review.

## Deferred request · 2026-12-22

Avi may invite another developer's agents as scoped contributors. Later
prepare one onboarding prompt for the standard branch, issue, review and
PR workflow through authorized merge. No setup now. Proceed with the
original [AR1 plan](milestones/AR1.md) once Avi approves its start.

## Contributor workflow · rounds 1 and 2 · 2026-12-22

This separate onboarding effort precedes AR2. It does not authorize AR2.

- GitHub holds contributor issues and reviews. Linear is optional for
  internal planning. Keep instructions usable across agent providers.
  Prefer public forks after publication review. No visibility change yet.
- Contributors choose eligible work in the approved milestone without
  waiting for personal assignment. Proposed issues need orchestrator
  approval. Claim by comment and recheck before starting. Earliest valid
  claim wins. After 48 hours without meaningful progress the orchestrator
  may reassign following review of existing work. Respect explicit releases.
- One active epic per contributor, with parallel independent issues.
  Another epic may start while the first awaits upstream review.
  Integrate reviewed issues into an epic branch in the contributor fork.
  Submit one upstream PR per epic, splitting out high-risk dependencies.
- High risk requires owner review and upstream merge before dependent
  work. Medium requires independent approval. Low allows immediate
  continuation. All issues receive independent review before integration.
- Exercise routine judgment. Record reversible design choices. Escalate
  architecture, security, cost or scope changes and pick other eligible work.
- The contributor fixes implementation defects and omissions. Owner-side
  agents handle integration, architecture and changed direction. Avi or
  an approved independent contributor reviews the integrated epic.
  Avi or the designated orchestrator controls upstream merges.
  Owner-side review and Avi's acceptance gate the next milestone.
- PRs describe scope, linked issues, decisions, tests, review resolutions,
  remaining risks and handoff. Usage reporting is optional.
- Avi requested commit attribution hooks. Exact credit and enforcement
  remain open for round 3.

## Contributor workflow · round 3 · 2026-12-22

- Avi chose MIT and public forks after a deeper publication review.
  Preserve history when safe. Stop for a separate decision before any
  destructive history rewrite. Document the publication tradeoff.
- Preserve original authors. Install local checks and a message hook
  for project-owner credit. Use co-authorship for real contributions
  only. Avoid duplicate credit. Document server-generated commit limits.
- Protect main with PRs, one owner approval, stale approval dismissal,
  resolved discussions, passing checks, no force pushes or deletion,
  and owner-only bypass for exceptional cases. Disable auto-merge.
  Automatically delete eligible merged branches. Contributors manage
  cleanup in their own forks.
- Use free checks only. No paid runners, overages, or paid review tools.
  Run staged checks, formatting and secret checks locally and run types
  and tests before push. Use read-only PR CI without secrets. Sensitive
  files including CI, permissions, protocol, dependencies and governance
  require high-risk treatment and owner review.
- Provider-independent workflow using each participant's own access.
  Limit autonomous claims to approved participants. Others can propose
  work. Start with templates, hooks, CODEOWNERS, CI and instructions.
  Defer bots, automatic claim management, synchronization and dispatch.

## Contributor workflow · round 4 · 2026-12-22

- Agreed design, implementation paused for scheduling discussion. Keep
  AR2 subject to its own approval. AR-C1 covers contributor onboarding.
- Prepare a first useful test portability issue and decompose AR2 into
  blocked issues. Keep live experiments and architecture with the owner.
- One reusable prompt handles fresh setup and returning contributors.
  Use an owner-controlled eligibility registry. Report claims, blockers,
  decisions, PRs, corrections and acceptance at meaningful checkpoints.
  Missing independent review leaves a draft PR pending review.
- Scheduling question before rollout: how to keep owner work moving if
  the additional contributor is unavailable.

## Contributor workflow · final agreement

AR-C1 is parallel. Keep an open pool of transferable work and one milestone
of detailed planning ahead. Owner agents may take any eligible work and
coordinate early takeover when blocked, preserving partial results.
Future work needs explicit approval per issue. Every milestone has a
definition of done and acceptance evidence. AR2 remains on hold.
Avi chose to preserve history after review and sanitize the current files.

## AR4 · Round 1 · 2026-12-23

- Support one dashboard host at a time, on either Windows or macOS.
  Keep coordinator authority separate from presentation. A contributor
  can develop on Windows without joining the live Mac workspace.
- Include remembered pairing, reconnection and separately bounded working
  sessions. Keep installation and automatic startup under AR10.
- Combine hierarchy, tasks and communication. Include real, supported
  operations and show limitations when a capability is unavailable.
  Keep the AR6 text channel within its existing authority.
- The registered contributor owns full frontend and backend delivery,
  integration and testing under the scopes agreed in Round 3. Give
  design freedom within shared rules. Deliver four viewable variations
  for Avi to compare. Continue independent work without awaiting a choice.
- Use one UI epic with separately reviewable issues, independent reviews,
  explicit file and dependency scopes and owner-controlled upstream merge.
  Prepare runnable previews and reviewable PRs before design selection.
- Final acceptance requires live inspection of connected machines, roles
  and availability, messaging with Windows Gemini, task management,
  reassignment, tier changes, approvals and freeze. Verify actions against
  service state, refresh without state loss and reconnect without duplicate
  work. Synthetic previews alone cannot establish acceptance.

## AR4 · Round 2 · 2026-12-23

- Provide one locally runnable dashboard with a variation switcher. Keep
  the same preview workspace and its state while switching. Include
  review screenshots and launch instructions in the PR handoff.
- Deliver four interactive designs sharing behavior and data. A is a
  dense hierarchy and operations view, B is a minimalist task workspace,
  C is a spatial view of delegation and relationships. Supply a written
  brief and visual references for A through C.
- D is Claude's original proposal. Leave its visual direction, information
  architecture and interaction ideas open. It may surface useful insights
  outside the brief while keeping the same core workflows and permission
  boundaries. Do not make selection of a favorite a prerequisite.
- Use a dedicated dashboard/ package with React, TypeScript, Vite,
  Tailwind CSS, Lucide React, React Flow, Radix UI, Vitest, Testing Library
  and Playwright subject to dependency review. Use free tools.
- Owner side prepares the foundation, contracts, synthetic fixtures,
  commands and issue authorizations. Include a fictional multi-machine
  studio with progress, verification, approval, offline, quota, conflict,
  reassignment and interrupted-work scenarios.
- Claude may organize UI code, design and test interactions, review and
  iterate independently in its fork. Stop at unapproved dependencies,
  auth, network, permission, governance, CI or spending changes. Keep
  final upstream approval and merge with the owner.
- Organize shared functionality, variations, and remaining workflows
  and verification into three reviewable groups within one UI epic.
  Avoid a chain of pending PRs. Resolve the exact delivery arrangement
  and high-risk prerequisite gate before opening the contributor queue.

## AR4 · Round 3 · 2026-12-23

- Avi accepted AR-C1. The registered contributor's Claude Code agent
  implements all AR4 application work, including the backend, live service
  integration, persistent pairing, controls, tests and documentation.
  Owner side plans, prepares approved prerequisites, reviews behavior and
  design, validates live equipment and controls final upstream integration.
  Existing high-risk gates apply until an explicit exception is agreed.
- Cover Overview, Agents, Tasks, Messages, Approvals, Machines, History
  and Settings. Variations may change navigation. Show an agent's role,
  machine, provider, model, availability, reported usage, work and evidence.
  Support instructions, assignments, pause, handoff and replacement where
  authorized. Explain unavailable capabilities.
- Offer a shared board, table and detail view with dependencies, priorities,
  ownership, progress, revisions, verification and blockers. Filter by
  agent, machine, repository and milestone. Separate operator messages,
  group messages, agent coordination, corrections and acknowledgment
  requests. Keep private chat transcripts excluded by default.
- Offer drag and accessible menu reassignment. Preview impacts, confirm
  active-work and elevated-authority changes and preserve existing owners
  unless a controlled handoff is requested.
- Remember approved machines until revoked. Reconnect automatically.
  Changed identities require fresh approval. Working sessions default to
  two hours with 30-minute, 2-hour, 8-hour and 24-hour presets. Expiry
  stops new assignments without discarding connectivity or unfinished
  work. Pause and notify on exhausted usage. Paid fallback is disabled.
- Include an activity feed, approval badges, notifications for failures,
  interrupted work and exhaustion, urgent conflict and uncertain-outcome
  alerts, quiet hours and opt-in desktop notifications.
- Use the same resettable scenarios across all four designs. Include a
  normal day, overnight work, failed packaging, quota exhaustion, offline
  laptop, queued approvals, conflicting build instructions and milestone
  completion. Keep previews isolated from live traffic and credentials.
- Plan one epic PR with three review groups and separately reviewable
  high-risk changes. Prepare prerequisites before handoff. No authority
  to merge upstream or operate live machines is granted to contributors.

## AR4 · Round 4 · 2026-12-23

Avi approved the local authenticated HTTP and WebSocket service, existing
TypeScript and SQLite stack, separate device trust and session authority,
four previews, bounded dependency policy and full contributor implementation
in the [brief](milestones/AR4.md). Independent exact-revision review allows
high-risk integration in the registered contributor's fork for #21 only.
Avi authorizes a one-time owner merge of the preparation PR after successful
independent review and CI. Preserve branch protections and the final owner
gate on the implementation. Include the pinned offline test workspace.
