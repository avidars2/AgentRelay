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
role or chat, request correlation, revision, timestamps and payload.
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
Track roles separately from chats. Route pending role work to the
current primary. Keep accepted work with its owner unless handed over.
Honor prerequisites, revisions and shared reservations. Reproduce the
merged change correction case before allowing automated build dispatch.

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

## Chats that join through the connector

Built for [AR12](milestones/AR12.md) and merged into main. The owner accepted it
for macOS on 2026-12-25. The [decision record](adr/0002-existing-chats.md) has the reasons.

An agent can take messages in two ways. A **managed guest**, built in AR4, is a
model conversation that a person starts for AgentRelay with `coordinate.js join`.
A **joined chat** is a chat that is already open in its own client. The client
starts the connector, one MCP server over stdio for each chat. The connector
speaks to the dashboard service over the same private socket. The guest stays
as it is, and so do the AR1 adapter and the exchange service.

| | Managed guest | Joined chat |
| --- | --- | --- |
| Who starts the model | The guest program, started by a person | Nobody new. The chat keeps its own context, model and permissions |
| Key | In memory, new at each start today | In the platform credential store, so a reload keeps the agent |
| How messages arrive | The guest program gives the model a turn with each | Only as the result of the chat's own inbox or wait call, with sender, role and tier |
| Messages to other agents | No. Its working session cannot name an author | Yes, where a role communication limit allows it at its tier |
| Turn in an idle chat | Each message is a turn | The client's own way, started by a fixed notice |

What each is trusted with:

- **Both** have no authority until the operator compares the fingerprint and
  starts a working session. Role and tier come from that working session alone. A
  message is untrusted data and grants nothing. Freeze, pause, revocation and expiry
  stop new messages to both.
- **A managed guest** is trusted to answer messages and nothing more. It is told
  to use no tools and works in a temporary directory.
- **A joined chat** has whatever its user allowed in its client, such as files
  and commands. AgentRelay neither grants nor limits that. A message from another
  agent therefore reaches a chat that can act, which is why it is never shown
  as the user's own words.
- **The connector** is trusted to hold the chat's key and to serve only the
  first conversation that uses it. What it reports about its client, folder and
  thread is a claim, shown as what the agent said and used only for that same
  agent. It never logs its environment, which can hold a client's secrets.
- **The service** alone decides who may write to whom, names the sender from
  the proven key, and counts and limits wake-ups. A wake-up says only that a message
  waits. In Codex that notice appears as if the user typed it, so it holds
  nothing that a sender chose. A wake-up is proven only by the chat's own next
  inbox call, never by the exit code of a command or by a wait that the
  connector renews.

Claude Code is woken by a mod in a plugin and Codex by `codex queue`.
Antigravity is woken only while its chat listens: the connector's background
listen tool stays open, and the chat must call it again after each wake-up. The
service's `wait` frame ends after at most 45 seconds, and the connector renews
it without a model turn. It asks with `"handover":false`, so the answer says
only that a message waits, and nothing counts as delivered until the chat calls
`inbox`. An open listen tool lasts through a freeze, a pause and a stop of the
service, because its end can start a turn. In Claude Code the plugin holds it, in
calls of 80 seconds.

**What was seen.** In the real VS Code panel, the test kit of issue #58 woke each of the
three four times, the last after about 3.5 idle hours in Claude Code and almost four in the
others. That was the kit, not the built plugin and service.
In terminal sessions the built wake-up worked in all three clients, and none started
a turn without a message. An idle Claude Code chat spent none in almost 13 minutes. In the
panel the built wake-up woke an idle Codex chat and an idle Claude Code chat when the owner ran the
gate on 2026-12-25, see the [build log](BUILD-LOG.md). Antigravity was not tried there with the built parts.
The built wake-up was not tried for hours anywhere. Stop, a window reload and `/clear` in the panel are
not proven, also not with the kit.
[wake.md](ar12/wake.md#what-was-seen) has the details.

**AgentRelay never starts a shared Antigravity server** (`agy server run`,
`agy server start`, `agy agentview`). Such a server resumes saved
conversations, which can start model turns in chats that never joined. In the
test it resumed conversations that were not the test's.

Another program with full access as the same OS user stays outside what the
service can guard against, as in AR1.

## Incremental operating cost

AR0 has no executable, service, SQL statements, network requests or
connection pool. AR1 adds no game-server routes, HTTP calls, remote
database connections or model API calls by the relay. The participants
still use their normal provider chats. Proposed local costs follow.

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
These routes connect machines. An optional route for the operator's browser is
[planned](#remote-access-for-the-operator).

Keep file bytes outside the message store. Use local references, Git or
resumable authenticated direct transfer. Record source, locations,
SHA-256 and verification. Apply [storage policies](design-interview.md#round-4--agreed-with-avi-2026-12-22)
before transfer or cleanup. Drive, Wormhole and Blip remain optional.

## Remote access for the operator

Part of [AR11](milestones/AR11.md). It is joined into the program on the branch `epic/ar11`
and not switched on: no start that is shipped turns it on. The
[decision record](adr/0003-remote-operator-access.md) has the reasons.

LAN, WireGuard and a self-hosted coordinator connect machines with each other. A
relay is one more optional route, only for the operator's browser away from home.
The local service and the browser both connect outward to it, and it forwards
sealed frames between them. It carries nothing between machines and has no say in
ownership or permissions. The dashboard page stays on loopback, and the service decides what a
remote browser may do. Remote access is off by default, and the core works
without it.

The operator runs the relay, and there are three ways to deploy it. In each one a
server serves the page's code, and whoever controls that code controls the page
in an enrolled browser. It can read the view, alter what is approved and use the
browser's key for all that the remote role allows without a proof. It can take a
password that is typed, and with it give the proofs too. It can show "Revoke all
remote access" as done when it was not. While a browser is enrolled, it can put in
a key and a passkey of its own and show the operator the matching fingerprint.
That key then works from elsewhere, until the browser is removed at the machine.

| Way | The page host is trusted with | The relay is trusted with |
| --- | --- | --- |
| Attached to a Node app that already runs | All of the above. That includes the app's code, its dependencies and everyone who can deploy it | The same, because it is the same server |
| Alone, one small app for both | All of the above | The same, because it is the same server |
| Apart, the page on a static host | All of the above | By design, to be shown in 11.3: nothing that it could read or alter. It sees sizes, times, network addresses and the workspace id, and can delay frames or drop the connection. So it can keep an action from arriving, also a freeze or "Revoke all remote access" |

What holds in each way is the remote role, because the service at home enforces
it. Revoking at the machine holds too, also when a password was taken, because no
password brings access back. A revoke
from a remote browser is not sure to arrive.

In each way the page and the relay have a hostname of their own. By design the
sealed channel keeps the view from anyone who reads the traffic or a server's
logs, which is also to be shown in 11.3.

## AR1 implementation notes

The Mac proof uses one fixed workspace (`ar1`), one game sender and one
Unreal recipient. The only request asks for the current Git HEAD.
Validation rejects extra fields. The service owns one Node SQLite
connection. A single row contains the request UUID, authenticated sender,
route, revision, times, policy IDs, claim owner and optional immutable
reply. Its message ID is the UUID plus `.reply`. SQLite commits each
conditional mutation before the service sends a response. Its busy timeout
is one second. An interrupted claim retains the original owner. On service
startup all unfinished claims become uncertain. The service never runs Git.

`src/database.ts` opens this database and the one of AR3. It sets
`journal_mode=TRUNCATE` and `synchronous=FULL`, so the journal file stays
beside the database and is emptied at each commit. Never delete or move
that file on its own. After a crash it can hold what the next start needs
to undo half a write. Copy or restore a store only after its service has
stopped normally and while no other program has it open, and always
together with its journal. An older copy beside the journal of a crash
would be overwritten with parts of the newer store.

The socket and database live under the user's private Application Support
directory. A 0077 umask protects new files. The service binds before opening
SQLite. A CLI or MCP adapter creates an ephemeral Ed25519 key in memory
and proves possession against a fresh challenge on each IPC connection.
Avi explicitly pairs a verified public fingerprint at the service terminal.
Only public fingerprints and two-hour grants persist. There is no long-lived
private credential to put in Keychain in AR1. Service restart preserves
pairings while an adapter restart requires fresh approval. The service
rechecks the grant on each call and when a wait resumes. The trusted boundary
includes the local user, terminal, operating system and MCP host. Code
running with full access as the same user can alter local state. The relay
cannot independently attest which chat controls a shared MCP process.

The post-exercise Codex stdio adapter requires a nonblank host-supplied
`params._meta.threadId` on every tool call. It remembers the first value
in memory across IPC reconnects and rejects a missing or different value
before contacting the relay, including for status and disconnect. Successful
MCP status reports `threadBound: true`. The CLI remains separately paired.
The thread ID never enters the store or the model-facing tool arguments.
Only the signed adapter and operator grant confer authority. The guard
relies on a trusted host supplying distinct IDs and cannot detect two
conversations mislabeled by that host.

Codex supports [thread-scoped MCP calls](https://developers.openai.com/codex/app-server/)
and has [enabled connection sharing](https://github.com/openai/codex/pull/62552).
Actual sharing and metadata delivery depend on the host and protocol.
The [probe](../tests/codex-probe.ts) measures the installed runtime's
behavior. Recheck after client upgrades. An incompatible host fails
closed and needs review before use.

The service allows up to 16 connections,
one operation at a time per adapter and a 45-second maximum wait through
the available commands. The service holds no transaction during a wait.
Each registration costs a challenge, signed response and confirmation.
Normal calls then use one request and response each. Registration itself
does no SQL. Authorization reads the current pairing on each operation.
A successful mutation normally adds one write and one lookup. Each
wake rechecks policy and inbox. Status reads active grants and aggregate
counts. Startup, disconnection and recovery add statements. No recurring
polling or model API client is built into the relay.
