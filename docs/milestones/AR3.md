# AR3 · Task ownership and recovery

The first slice defines legal transitions before adding a wire format.
Keep the AR1 request and its managed fixture unchanged. See the approved
[task decisions](../design-interview.md#round-3--agreed-with-avi-2026-12-21).

## 3.1 · Lifecycle

- Delivery, acceptance, starting work and verification are separate.
  Only the accepted session can start. A status timeout never transfers
  ownership. Reject a stale version even if the instruction is unchanged.
- A pending correction replaces delivery. A correction after acceptance
  keeps the owner and requires acknowledgment. If work started, hold
  the prior attempt until evidence establishes its outcome. Cancellation
  must not release a running build. Record the instruction revision, owner
  and time at each transition. Test the merged change case.
- First exercise the rules as a pure function of a service snapshot and
  an already authorized command. No untrusted caller supplies authority.

## 3.2 and 3.3 · Required before dispatch

Derive actor from the authenticated session. Check workspace, role,
permissions, prerequisites, resource reservations, freeze and conflicts.
Require applicable verification and approval policy. Block uncertain work
until explicit reconciliation. Persist a version-checked transition and
its history atomically. Test competing claims, lost replies, restart,
expiry, revocation, handoff and partial effects. A stale client cannot
force an operation by supplying a newer version. Keep a local operator
path for freeze and recovery. Owner reviews this matrix before AR5.

## Request and storage budget

Today src/relay.ts dispatches authenticated operations through src/store.ts
on one SQLite handle. The first model slice has no callers on the live
path, zero new HTTP or socket operations, SQL statements or connections,
and no cache or refresh loop. It cannot protect live work in isolation.
Before wiring it in, measure policy reads, conditional task writes, event
history and replay lookups per transition on the existing connection.

## Local journal experiment

Use an append-only SQLite history keyed by task ID and version in a
disposable fixture. Each operation adds one local row, no game requests
and no network traffic. Initialize one table per test database. Creation
uses one insert. Lookup uses one indexed latest-row query. A transition
uses BEGIN IMMEDIATE, one latest-row query, one insert and COMMIT, or
ROLLBACK on rejection. No caching, pool or background refresh. One handle
per test actor simulates contention. Integration must reuse the service
handle and commit policy checks in the same transaction. History growth
and operation-ID replay retention need review before live use.

Explicit recovery at exclusive startup scans the latest snapshots once
and records an interruption transaction for each running task. Restart
can repeat a partial pass. A second connection never runs recovery by
itself. Corrections and pending cancellations retain their original hold.
