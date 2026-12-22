# AgentRelay architecture

This is a design for implementation. [Interview decisions](design-interview.md)
set the scope. The transaction sizes and adapter behaviour below are initial
engineering proposals to test during [AR1](milestones/AR1.md).

## Local path

```text
Game chat   <-> local MCP adapter ─┐
Unreal chat <-> local MCP adapter ─┼─ user-private IPC ─ relay service ─ SQLite
Diagnostics CLI ───────────────────┘
```

Use TypeScript on Node.js. Start one service manually per OS user.
Add first-client startup and optional login startup later. Use a Unix
domain socket on Mac and a user-restricted named pipe on Windows. AR1
needs no TCP listener. Keep MCP transport details out of the message
store. The CLI uses the same checks as adapters.

- The service owns authentication, routing, idempotency, durable state
  and waiting. Clients never open the database directly.
- Place state, configuration, inventory and logs under the OS application
  data directory. Protect secrets and machine credentials with the OS
  credential store. Keep sensitive values out of messages and exports.
  Later support scoped history export and encrypted backups.
- Scope access to the current user and bind each adapter to an approved
  workspace and identity. Issue separate, revocable session credentials
  outside model-visible arguments. A shared user account alone cannot
  distinguish two chats. Test that separation before trusting it.
- Recheck the current policy before dispatch and each new operation.
  Capture the policy revision used for each decision. Changes affect
  subsequent operations. An existing external process may keep running.

## Delivery and work

Persist a stable message ID, workspace, authenticated sender, recipient
role or session, request correlation, revision, timestamps and payload.
Derive identity from the authenticated connection. Reject conflicting
reuse of an ID. Preserve completed results for replay. Acknowledge the
sender after commit and wake interested readers. On reconnect, query
durable pending work. Register waits without a check-to-sleep race.

Delivery can repeat. A single conditional transaction claims a request
before action. Redelivery must never start a second execution. A crash
after a claim and before recording the effect leaves an **outcome
unknown**. Inspect independent evidence before retrying. Git history,
package logs, destination checksums and provider receipts are examples.
Escalate ambiguity. SQLite cannot guarantee exactly-once external effects.

AR1 needs only a read-only request, claim, receipt and correlated reply.
AR3 expands this into the [task lifecycle](design-interview.md#round-3--agreed-with-avi-2026-12-21).
Track roles separately from sessions. Route pending role work to the
current primary. Keep accepted work with its owner unless handed over.
Honor prerequisites, revisions and shared reservations. Reproduce the
MU5 correction case before allowing automated build dispatch.

## Trust and control

Apply the [permission matrix](design-interview.md#permission-defaults)
per directed role relationship, default B. Direct agent messages retain
their origin and keep the orchestrator informed. Isolate workspaces by
default. Tier C never grants OS rights or turns an agent into Avi.

The relay can refuse its own operations and dispatch. Participating
agents must also honor instructions when using independent tools.
Provider and OS controls enforce actual sandbox limits. Never represent
cooperative checks as interception of independent shell commands.

Default limits per workspace are 20 automated exchanges per task, two
safe retries per failed operation, three delegation levels, three
simultaneous managed builders and a two-hour working session. Pause on
repeated identical failures. Require explicit approval to extend limits.
API spending starts disabled. Freeze all stops new dispatch. A disconnected
machine learns of remote changes only when it reconnects, so block new
work that depends on unconfirmed authority.

## Incremental operating cost

AR0 has no executable, service, SQL statements, network requests or
connection pool. AR1 adds no game-server routes, HTTP calls, remote
database connections or model API calls by the relay. The participants
still use their normal provider sessions. Proposed local costs follow.

| Trigger | Added local requests | Proposed SQLite work |
| --- | --- | --- |
| Adapter connects | One registration per connection | Validate identity and record session |
| Submit request or reply | One call per submission | Unique insert or existing-result lookup |
| Check inbox or wait | One call per check or bounded wait | Indexed pending lookup, recheck on signal |
| Receipt or claim | One call per transition | Conditional update, inspect owner on conflict |
| Disconnect or restart | Re-register and reconcile | Read pending and uncertain work |
| Idle with no wait expiry | Zero recurring requests | No polling queries |

Begin with one service-owned SQLite connection per local service, two
adapter IPC connections for the proof and transient diagnostics clients.
Serialize short writes. Never hold a transaction across a wait, a client
call or Git execution. Bound pending waits and cancel on disconnect.
Use committed storage for recovery, memory only for wake signals. Measure
actual SQL, retries, connections, latency and contention in AR1. Include
authentication and logging costs in measured counts.

Later, use a local React dashboard with authenticated WebSocket updates
and a fresh snapshot after reconnect. Measure the additional reads,
sockets and fan-out before AR4. Revisit cost and retention per milestone.

## Multiple machines

One authoritative coordinator per workspace, initially the Mac, grants
ownership, permissions and reservations. Each machine retains its own
outbox and progress. Offline peers may finish eligible authorized work,
queue results and reconcile by stable ID and revision. Await fresh authority
for shared claims or approvals. Never elect a replacement because a peer
went silent. Transfer coordinator authority explicitly.

Discover local peers via mDNS/DNS-SD with manual addresses as fallback.
Require explicit pairing, authenticated encryption and revocation.
Prefer LAN, then self-managed WireGuard, then an optional reachable
self-hosted coordinator. Otherwise queue locally. Without an online
intermediary, both peers must be reachable at the same time to sync.

Keep file bytes outside the message store. Use local references, Git or
resumable authenticated direct transfer. Record source, locations,
SHA-256 and verification. Apply [storage policies](design-interview.md#round-4--agreed-with-avi-2026-12-22)
before transfer or cleanup. Drive, Wormhole and Blip remain optional.
