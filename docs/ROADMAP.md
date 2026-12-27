# AgentRelay roadmap

**Product frontier — AR6 accepted. AR4 and AR12 accepted for macOS. AR11 is open for parts 3 to 8 on `epic/ar11`.** AR-C1 accepted.
Neither the contributor's availability nor completion of onboarding blocks
product work. [Open milestones](https://github.com/avidars2/AgentRelay/milestones)
show progress. This checklist defines acceptance even if every issue is closed.

## Execution order

**AR2 → AR3 → AR5 → AR6 → AR4 → AR12 → AR11 → AR7 → AR8 → AR9 → AR10.**
IDs stay stable for existing links and issues. Prioritize a real Mac to
Windows handoff before the dashboard. Use the CLI for operator decisions
until AR4. Pairing, revocation, task authority and freeze must work without
the dashboard before cross-machine work begins. Keep every acceptance gate.

## How to stay on track

- Every issue names one milestone, one epic, a checklist item below, a
  measurable result and explicit exclusions. Propose unmatched ideas separately.
- Plan the active milestone and one ahead. An owner-approved, reversible,
  independently useful exception may start early only when explicitly marked
  and independent of unsettled decisions. This never opens the milestone.
- Keep evidence and remaining gaps in the epic PR. At the gate the owner-side
  reviewer verifies results against the brief. Avi records accept, narrow or
  stop in the [build log](BUILD-LOG.md). Only then check the gate and close
  the milestone. Updating a checklist requires owner review.
- Each gate below covers only the named deliverable. Later capabilities stay
  outside scope. Known limits and unmeasured costs must be explicit.

## Accepted

- [x] **AR0 · Design** — glossary, architecture, decisions and first experiment
  documented. [Design brief](design-interview.md).
- [x] **AR1 · Local exchange** — separate guarded identities, two-way revision
  exchange, durable offline delivery and safe replay verified in the approved
  mixed-model run and follow-up checks. [Evidence](milestones/AR1.md).

## AR-C1 · Contributor onboarding · accepted

- [x] **C1.1** A clean checkout can install the hooks, run baseline checks
  and discover eligible work using only GitHub and the contributor's tools.
- [x] **C1.2** Public fork workflow, owner gate, free CI, templates and
  milestone-linked issue queue verified. Confirm main protection on GitHub.
- [x] **C1.3** Test fixtures run on macOS and Linux without privileged setup.
  Verify a reviewed upstream pilot PR and a reproducible handoff. Either
  owner's or contributor's agents may deliver the pilot.
- [x] **Gate** Avi accepted onboarding evidence from #19 and #20. No product features required.

## AR2 · Availability · narrowed MVP accepted

See the [decision and measured limits](milestones/AR2-results.md). Open
items below record the original scope deferred beyond the MVP.
Contributors may take explicitly ready offline fixture and documentation
work under [#3](https://github.com/avidars2/AgentRelay/issues/3).
Live follow-ups remain owner-only.

Follow the [experiment brief](milestones/AR2.md) in order.
- [x] **2.1** Record whether one native event can wake the original idle chat.
  Document unsupported paths with versions and evidence.
- [ ] **2.2** Measure bounded listening, timeout, cancellation and a build-length
  interval. Separate notification, active wait, replacement and genuine wake-up.
- [ ] **2.3** Check extension, managed-process and notification paths within
  permissions. Verify the strongest available path under failure and recovery.
- [x] **2.4** Compare matched idle and active costs, latency, manual steps and
  uncertainty in a reproducible client matrix.
- [x] **2.5** Record supported Windows Gemini interfaces and unknowns from
  public documentation. Defer live provider verification to AR6.
- [x] **Gate** Avi chooses continue, narrow or stop and reviews autonomy before
  AR3. No dashboard or paid experiments.

## AR3 · Task ownership and recovery · accepted

See [the ownership brief](milestones/AR3.md) for current coverage and limits.

- [x] **3.1 Lifecycle** Acceptance, revisions, cancellation and stale claims
  have deterministic outcomes and tests.
- [x] **3.2 Authority** Permission changes, conflicts and freeze prevent
  unauthorized work. One active owner per task.
- [x] **3.3 Recovery** Restart preserves uncertain effects and requires
  reconciliation before retry. Demonstrate with disposable fixtures.
- [x] **Gate** Avi approved the failure matrix and task model.

## AR5 · LAN · accepted

Follow the [two-machine test](milestones/AR5.md). Both live routes passed.
- [x] Pair Mac and Windows through discovery and manual addresses.
- [x] Verify encrypted reconnect, revocation and replay rejection across machines.
- [x] Avi accepted both routes and approved continued laptop coordination.

## AR6 · Windows Gemini · accepted

- [x] Verify the selected Windows model.
- [x] Exchange messages in both directions with the Mac.
- [x] Preserve ownership after reconnect without repeating a turn.

Avi accepted the [text-only coordination session](milestones/AR6.md).
See the [live evidence](BUILD-LOG.md). No grant to run remote builds.

## AR4 · Operator dashboard · accepted for macOS

Avi accepted AR4 for macOS on 2026-12-24. The Windows checks, pairing two
computers and a message between them are not run and follow separately.
See the [build log](BUILD-LOG.md).

[Brief](milestones/AR4.md) · [Epic #21](https://github.com/avidars2/AgentRelay/issues/21)
· [Contributor handoff](handoffs/AR4-overnight.md). Claim eligible children only.

- [ ] **4.1** #22–23 switch designs and reset eight isolated scenarios.
- [ ] **4.2** #24–27 demonstrate four distinct functional designs.
- [ ] **4.3** #28–33 inspect delegation, tasks, messages, approvals,
  machines and history. Exercise handoff, tiers, alerts and freeze.
- [ ] **4.4** #34–36 authenticate a local operator, synchronize views and
  verify permitted and denied actions against actual service state.
- [ ] **4.5** #37–39 verify persistent trust, revocation, session expiry,
  replay protection, recovery and text coordination on Mac and Windows.
- [ ] **4.6** #40–42 reproduce the browser matrix, service tests, offline
  fixture rehearsal, measured costs and clean launch from the handoff.
- [ ] **Gate** Owner reviews design and service behavior, verifies live
  Mac–Windows operation and records acceptance separately from PR merge.

## AR12 · Existing chats · accepted for macOS

[Brief](milestones/AR12.md) · [Decision record](adr/0002-existing-chats.md) ·
[Epic #57](https://github.com/avidars2/AgentRelay/issues/57). After AR4, before
AR11. A chat that is already open in VS Code joins the workspace, appears in
the dashboard and exchanges messages with the other chats. A message starts a turn
in an idle chat where its client supports that.

**Early start.** On 24 December 2026 the owner allowed AR12 to be built
before AR4 was accepted, on the branch `epic/ar12`. He accepted AR4 for macOS
later that day.

Avi passed the gate and accepted AR12 for macOS on 2026-12-25, and `epic/ar12`
was merged into main (#104). Two real computers, Windows and the further
checks in the VS Code panel are not run and follow separately. See the
[build log](BUILD-LOG.md).

Items 12.1 to 12.9 are merged. Between the operator's own computers, 12.7 carries
his messages and a builder's work on tasks. A primary orchestrator across them is not built.
A second model read the whole branch at the end, and what held of its findings is fixed (#98 to #103). 12.9 was tried six times with real chats, in terminal sessions with small
models, and the owner ran the gate with its default role prompts in the VS Code panel.
What was tried is in the [evidence](ar12/evidence.md).

- [ ] **12.1** #58 test each client's way to start a turn in an idle chat.
  Tested in terminal sessions and similar hosts. In the VS Code panel a test
  kit, not the built plugin and service, woke each client four times, the
  last after about 3.5 idle hours in Claude Code and almost four in Codex and
  Antigravity. The owner then saw a Claude Code chat and a Codex chat wake each other there once with the built parts,
  and again when he ran the gate on 2026-12-25.
  Stop, a window reload and `/clear` in the panel are not proven, and
  neither are hours of idling with the built wake-up.
- [ ] **12.2** #59 record the decisions and update the architecture text.
- [ ] **12.3** #60 carry messages for chats in the service, and between agents by role communication
  limit, with states, limits and freeze.
- [ ] **12.4** #61 build the connector, its binding to one conversation, the
  lasting key of #51 and the install for three clients.
- [ ] **12.5** #62 wake an idle chat through its client's own way, with a
  fixed notice, limits and counts.
- [ ] **12.6** #63 show joined chats, how each is reached, waiting messages and
  how to add an agent, in four designs and the preview.
- [ ] **12.7** #64 carry messages between chats on two paired machines.
- [ ] **12.8** #65 verify end to end with two clients, write the install,
  recovery and rollback guides and state every gap.
- [ ] **12.9** #81 state a role prompt to each chat, editable on the dashboard.
- [x] **Gate** The owner has a Claude Code chat and a Codex chat in VS Code
  join, gives each a working session, sends from one to the other while both are idle,
  sees both messages in the dashboard, stops it with freeze and records acceptance.
  He set it for macOS, in the VS Code panel. Windows is a quick follow-up that does not gate AR12.

## AR11 · Remote operator access · open for parts 3 to 8

[Brief](milestones/AR11.md) · [Decision record](adr/0003-remote-operator-access.md) ·
[What a remote browser may do](adr/0004-remote-browser-moves.md) ·
[Epic #45](https://github.com/avidars2/AgentRelay/issues/45). After AR12, before
AR7. The operator reaches the dashboard from a browser outside the home network,
through a relay that he runs. An enrolled browser stays signed in, and working
sessions can be extended from there.

The owner opened AR11 on 25 December 2026, after he accepted AR12 for macOS.
That day only 11.3 to 11.5 could be built, on the branch `epic/ar11`. He also allowed 11.5
that day, as recorded on [issue #50](https://github.com/avidars2/AgentRelay/issues/50).
Before 11.3, on the same day, 11.1 and 11.2 were built there as an early start. Item 11.4 is
built on the orchestrator's recommendations for the
[open points](adr/0003-remote-operator-access.md#open) it needs, each marked as
an assumption that the owner confirms or changes later. On 27 December 2026 he tried
remote access at the machine, said that it passed, and opened 11.6 to 11.8. Any
deployment, any spending and a merge into main still need him.

- [ ] **11.1** #46 record the decisions and update the architecture text.
- [ ] **11.2** #47 separate the view, the actions and the sign-in from HTTP,
  with no change to the local dashboard.
- [ ] **11.3** #48 build the sealed channel and the relay as one package for the
  three ways to deploy.
- [ ] **11.4** #49 enrol and remove browsers, prove the operator with a passkey
  or a password, and revoke all remote access.
- [ ] **11.5** #50 enforce in the service what a remote browser may do, and show
  it in the page.
- [ ] **11.6** #51 give clients a lasting key. Moved to AR12, where the connector
  has one. The task client takes a name for a lasting key too. The key of the managed
  guest is built and switched off until the service counts the guest's turns and time
  across restarts. The guest's life and turns (decision 12) cannot be set yet.
- [ ] **11.7** #52 verify remote access end to end, write the deploy, rollback and
  recovery guides and state every gap.
- [ ] **11.8** #54 add one compact view for a phone.
- [ ] **Gate** Owner deploys a relay, enrols a phone, verifies view, freeze, an
  approval and removal over a mobile network, and records acceptance.

## Later gates · planning only

- [ ] **AR7 · Items** List the copies of an item, interrupt and resume a direct transfer,
  match the digest and test storage thresholds without deleting protected data.
- [ ] **AR8 · Claude** Verify supported delivery, budget enforcement, simulated
  exhaustion and a safe handoff. Spending needs separate approval.
- [ ] **AR9 · Remote sync** Simulate partitions, conflicts and superseded tasks.
  Confirm no duplicate effects and no lost corrections after reconnection.
- [ ] **AR10 · Installation** Demonstrate clean install, startup choices, upgrade,
  rollback and uninstall on both platforms with documented recovery steps.
