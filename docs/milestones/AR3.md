# AR3 · Task ownership and recovery

**Local implementation verified and accepted by Avi.** See the
[approved task decisions](../design-interview.md#round-3--agreed-with-avi-2026-12-21).
Carry this model into AR5.
No cross-machine operation is enabled.

## Failure matrix for owner review

| Situation | Required and observed result | Evidence in tests/ |
| --- | --- | --- |
| Two workers claim the same version | One durable winner. Stale claims fail. | task-journal.test.ts |
| Merge replaces a pending instruction | Redeliver the new revision. An accepted owner must acknowledge the change. | task-lifecycle.test.ts |
| Correction or cancellation during work | Retain the original attempt and lock until reconciliation. | task-service.test.ts |
| Primary changes or a session times out | Pending work follows the primary. Accepted work stays with its owner. Handoff needs operator evidence and acknowledgment. | task-service.test.ts |
| Lost response or reused ID | Identical retry returns a receipt with execute false. Changed arguments fail. | task-replay.test.ts |
| Revocation, expiry, tier or route change | Recheck grants and invalidate stale approvals. Re-pairing cannot reclaim accepted work. | task-service.test.ts, task-replay.test.ts |
| Conflict, block or freeze | Pause dispatch. An existing operation may report. Resolve with evidence. Freeze persists across restart. | task-service.test.ts, task-socket.test.ts |
| Resource contention or unfinished prerequisite | Reject start without partial locks. Three active attempts consume workspace capacity. | task-service.test.ts |
| Uncertain or partial effect | Keep resources across restarts. Reconciliation restores any previous conflict or block. No automatic retry. | task-service.test.ts |
| Forced process death | Restart recovers one uncertain task after stale socket cleanup. A replacement needs evidence, handoff and acknowledgment. A second live operator cannot bind. | task-socket.test.ts |
| Wrong verification role or re-enrolled participant | Deny completion. Security checks exclude all prior owner and origin keys. | task-service.test.ts, task-policy.test.ts |
| Unconfigured spending or upload | Refuse dispatch even with approval. | task-service.test.ts |

## Reproduce

Use Node 24.19.x and install with `npm ci`. Normal tests require local
Unix sockets, no inference, accounts or sibling checkout.

```sh
npm run typecheck
npm test
```

For the disposable Git exchange, use the sibling AgentRelayTest checkout
described in [the fixture guide](../BUILD-LOG.md). The original fixture
still runs without the final flag.

```sh
node dist/tests/managed-probe.js --offline --ar3
```

Only with authorization, replace `--offline` with `--terra` for one live
managed turn. The harness pairs two client processes, checks the fixed
instruction, starts once, tests duplicate refusal, verifies the returned
commit, parent, exact file and clean tree, then tests a separate simulated
interruption. It never runs a command received from a peer.

## Local operator

Build with `npm run build`. Run `node dist/src/tasks.js operator` in a
trusted terminal. Run `node dist/src/tasks.js client` separately for each
actor. Compare the fingerprint displayed by each client before granting
its role. Each line is a JSON object. Replace placeholders locally.

```jsonl
{"op":"grant","fingerprint":"<first fingerprint>","role":"orchestrator"}
{"op":"grant","fingerprint":"<second fingerprint>","role":"builder"}
{"op":"status"}
```

The first active grant becomes primary for its role. A grant defaults to
tier B and two hours. Since AR4 it may last up to 7 days with `ttlMs`
(604800000), at every tier. Status lists grants, not proof of a
connected worker. A new process uses a fresh key. Use operator commands
`primary`, `tier`, `route` and `revoke` to change authority. Grant and policy
changes invalidate outstanding approvals across this workspace.

For an example with no external work, send the first two lines from the
orchestrator, the next three from the builder and the final two from the
orchestrator. Inspect the result before verifying.

```jsonl
{"op":"create","opId":"one","id":"demo","work":"edit","instruction":"Fixture only"}
{"op":"deliver","opId":"two","id":"demo","version":1}
{"op":"accept","opId":"three","id":"demo","version":2}
{"op":"start","opId":"four","id":"demo","version":3}
{"op":"report","opId":"five","id":"demo","version":4,"evidence":"simulation only"}
{"op":"read","id":"demo"}
{"op":"verify","opId":"six","id":"demo","version":5,"evidence":"simulation checked"}
```

Use a fresh task ID per task and stable operation ID for each mutation.
After a lost reply, repeat identical arguments and read current state.
A receipt describes the historical transition. Only a fresh start with
`execute: true` permits the participating harness to begin the scoped
attempt. External tools still enforce their own permissions.

Use `list` with its returned numeric `after` cursor until null, even on an
empty page. It shows holds, overdue work and pending approvals on demand.
Read a specific version for history. Inspect the
[command schemas](../../src/task-protocol.ts) for exact fields and the
[policy](../../src/task-policy.ts) for verification roles. Short references
are attestations. The reviewer must inspect the actual evidence.

## Recovery

1. Send `{"op":"freeze","enabled":true}` on operator stdin. Check
   `{"op":"list"}` and read affected tasks. Freeze stops new dispatch.
   It cannot stop an external process. Type `stop` for clean shutdown.
2. After a hard crash on macOS, confirm the old operator has exited and
   no listener owns `~/Library/Application Support/AgentRelay/ar3/tasks.sock`.
   If it is a stale socket remove only that socket. Preserve the database.
   Never unlink a live listener. Restart the operator before pairing clients.
3. Inspect independent evidence such as Git history or build logs.
   Interrupt a still-running record before retiring it. Keep ambiguous
   effects on hold. Operator reconciliation requires a current version,
   unique opId and evidence. Use `partial` to retain the hold,
   `effect_observed` to submit an uncertain result for verification,
   `no_effect` only with proof that nothing happened, or `stopped` to retire
   a confirmed ended attempt without authorizing another.
4. Pair replacements explicitly. Use `transferOrigin` for the issuer and
   `handoff` for an inactive attempt with an owner. Resolve conflicts and
   review current policy before lifting freeze. A timeout grants no rights.

## Storage and limits

One opt-in AR3 workspace has a private socket, up to 16 peers and one
SQLite handle separate from AR1. Its journal file is kept and emptied at
each commit ([details](../ARCHITECTURE.md#ar1-implementation-notes)).
One local request and reply per command.
No HTTP, provider calls in the service, refresh loop or cache. One
immediate transaction binds authorization, history, reservations and
receipts. The SQL budget test measures a tier B edit with one resource,
no prerequisites, including BEGIN and COMMIT.

| Create | Deliver | Accept | Start | Replay start | Report | Verify |
| --- | --- | --- | --- | --- | --- | --- |
| 10 | 11 | 13 | 15 | 4 | 9 | 10 |

Prerequisites add a lookup each at creation and start. Unique resources
add two statements each at start. Capacity and recovery inspect latest
snapshots across the journal. History and receipts currently grow without
pruning. Revisit indexing and retention before sustained use.

The CLI assumes trusted operator stdin and local account isolation.
Separate keys identify processes, not independent humans. The service
coordinates participating clients only. Notification is via explicit reads.
There is no autonomous build runner, arbitrary prompt execution, IDE wake-up,
Windows service, LAN access, deployment or migration of AR1 state.
