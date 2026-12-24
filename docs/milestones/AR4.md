# AR4 · Operator dashboard and local services

[Tracking epic #21](https://github.com/avidars2/AgentRelay/issues/21) ·
[Acceptance](../ROADMAP.md) · [Overnight handoff](../handoffs/AR4-overnight.md)

One operator hosts a workspace on either Windows or macOS. A local browser
shows what needs attention, who owns work and which actions are safe.
The registered contributor implements every slice, including server code.
The owner supplies a runnable fixture starter, reviews the integrated work,
verifies live equipment and decides acceptance.

## First morning walkthrough

After [setup](../../dashboard/README.md), run `npm --prefix dashboard run preview`.
Keep a visible synthetic-data banner, A–D chooser, scenario picker and reset.
Select a task, change a filter and draft a message. Switch designs without
losing context. Disconnect the fictional laptop, inspect an uncertain build,
resolve a conflict, deny a stale approval, hand off a task, freeze dispatch
and reset. Never send preview actions to real clients. Live launch is separate.

![Three reference layouts for the same workspace](ar4/directions.svg)

Use these sketches as starting points. A emphasizes command and hierarchy,
B a readable task workspace, C spatial delegation with a list alternative.
For D, Claude owns the concept and may propose an unrequested interaction
that helps the operator. Explain its value. Deliver four distinct, polished,
interactive designs sharing behavior. No design selection blocks progress.

## Shared workflows

- Overview and Agents show directed delegation, primary and supporting
  sessions, machine, provider, model, availability, reported usage, current
  work, evidence and urgent decisions. Show unknowns honestly. Offer drag
  and keyboard menus, impact preview and confirmation. A role change keeps
  accepted work with its owner unless an explicit handoff succeeds.
- Tasks share board, table, detail and filters for agent, repository,
  machine, milestone and priority. Show prerequisites, revisions, progress,
  conflicts, blockers, verification and corrections. Reconcile uncertain
  outcomes before retrying. Messages distinguish operator instructions,
  direct, role and group text, delivery, acknowledgment and acceptance.
  Attribute each action and show per-recipient failures. Exclude private chats.
- Approvals show requester, scope, target, revision and impact. Retain
  existing A/B/C policy, default B, directed restrictions and explicit
  reconfirmation of C. Keep Freeze all reachable everywhere. Block new
  dispatch while frozen, allow reporting, show in-flight work and require
  explicit resume. Support pause, rejection, replacement and intervention.
- Machines and Settings distinguish discovery, trust, connectivity and
  session authority. Show route, last contact, expiry, changed identity,
  onboarding, revoke and forget. History provides bounded search, decisions,
  revisions and handoffs. Prioritize failure, conflicts, unknown results,
  quota and approvals. Deduplicate alerts, respect quiet hours and request
  desktop notifications only on opt-in.
- Exercise Normal day, Overnight, Build failure, Quota exhausted, Laptop
  offline, Approvals pending, Conflicting instructions and Completed with
  three fictional machines and multiple roles. All designs use the same
  deterministic reset, validated intents and capability-aware controls.

## Service boundaries

Extend existing TypeScript and SQLite services. Share the typed view and
intent interface across simulated and live adapters. Bind HTTP and WebSocket
to loopback only. Enforce one host per workspace. Authenticate the local
operator using a protected short-lived session, exact Host and Origin
allowlists, anti-forgery checks and authenticated upgrades. Bound inputs,
queues and timeouts. Never expose raw stdin, shell execution, provider
credentials or trusted identity fields from the browser. Protect native IPC
on both platforms. Fail closed when protections are unavailable.

Derive the actor from the session. Recheck current policy, ownership,
version, reservations, expiry and freeze on the server for each mutation.
Use idempotent operation IDs, transactional outcomes and redacted audit
records. Report success only after service confirmation. Expose unavailable
actions with reasons. Keep AR6 text-only. No remote builds, artifacts,
external hosting, real model calls, spending or automatic paid fallback.

Pin approved devices with long-lived secrets in platform credential stores.
Keep only non-secret metadata in SQLite. Require confirmation on initial
pairing and identity changes. Test revoked peers, forgetting, replay and
automatic encrypted reconnect. Trust never renews a working grant. Offer
30 minutes, 2 hours, 8 hours (default since 24 December 2026) and 24 hours with explicit extension.
Expiry and exhausted usage pause new work and notify without losing task
ownership. Invalidate revoked access promptly, including open sessions.

## Load and storage budget

The CLI has no browser traffic. The local service shares one SQLite handle
and supports up to 16 IPC peers. Retain bounded concurrency. Add one static
page load, authenticated bootstrap and one WebSocket per tab. Send an initial
snapshot then ordered deltas. Refresh once on reconnect or a version gap.
Use a shared versioned cache scoped to authorized views, invalidated on
commits and authority changes. Bound history by page. No per-tab database
handle, idle SQL polling or idle model requests. Disconnect slow consumers
and recover with a fresh snapshot.

Existing transaction-inclusive statement counts guide measurement.
Status costs 4 + N for N sessions. A page costs 4 + K for K rows plus
up to three phase queries per row. Latest costs 5 plus up to three checks.
Freeze or tier costs 5, primary 6, accept 13, representative start 15
and replay 4. See the task cost tests. Distinguish cached reads (zero
additional view SQL) from misses, authentication, audit and new writes.
Measure actual totals before claiming these targets. A freeze with three
tabs should have one incoming action, one transaction and three resulting
updates. Fetch eight rows as one page. Record HTTP, frames, SQL, CPU,
memory, idle, reconnect and batch observations. Shared caching saves reads
but requires invalidation and bounded memory.

## Delivery and verification

Review three groups in one fork epic. First integrate the shell, scenarios
and four designs (#22–27), then workflows (#28–33), then services and
verification (#34–42). Start independent service work in parallel. Keep
high-risk diffs individually reviewable. Coordinate shared contracts in #35,
root packages in #34 and #37, dashboard packages in #42 and the final
assembly through the relevant file owners. Use the pinned tools by default.
Only those package issues may add necessary free, OSI-licensed, MIT-compatible
dependencies within their named scope. Pin versions, review license,
maintenance, transitive risks, install behavior and alternatives. Commit
lockfiles. No paid tools, lifecycle script enablement or CI changes.

- Run focused tests per slice and clean [root checks](../../CONTRIBUTING.md)
  and [dashboard checks](../../dashboard/README.md) on integration. Cover
  A–D × eight scenarios, keyboard, focus, contrast, denied actions, errors,
  reconnect and preview isolation. Capture normal and adverse states for
  each at 1280×800 and 1600×1000. Include a comparison sheet and index.
  Publish only curated synthetic evidence. Keep raw output under ignored/.
- Use disposable service stores, simulated credentials and provider doubles.
  Verify allowed and denied actions against persisted state, multiple tabs,
  replay, restart, expiry, rollback and freeze. Test native Windows where
  available. Use Linux or WSL2 for Unix tests. Report platform gaps and
  hosted macOS results separately.
- For #41 use a clean sibling checkout of
  [AgentRelayTest](https://github.com/avidars2/AgentRelayTest) at fixtures-v1
  (`a98988b07a3959491ce7b5f9aba22a9651d57ee1`). Verify the revision before
  running `python3 ../AgentRelayTest/verify.py` (Windows can use py -3).
  From AgentRelay run `npm run build` then
  `node dist/tests/managed-probe.js --offline --ar3`. Confirm recovery,
  replay denial and clean sibling state. Use a disposable parent if needed.
  Keep ordinary CI independent of the sibling. No live modes or client edits.
- Deliver clean launch and rollback instructions, screenshots, issue-to-SHA
  review evidence, commands, counts, skips and gaps. Owner verifies actual
  macOS ↔ Windows pairing, messaging, revocation and control effects before
  accepting. No contributor merge to upstream or automatic milestone closure.
