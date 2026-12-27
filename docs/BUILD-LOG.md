# AgentRelay build log

Append dated entries. Include scope, decisions, reproducible checks,
evidence locations, outstanding risks and the next permitted step.

## 2026-12-22 · AR0 design package

- Avi approved seven interview rounds and the local networking follow-up.
  See [interview](design-interview.md) and [architecture](ARCHITECTURE.md).
- Initial checkout was an unborn main branch with the glossary and
  interview notes. No application, test harness or running service existed.
- Prepared shared instructions, glossary, roadmap, architecture, AR1 and
  AR2 briefs and the [first builder prompt](handoffs/first-builder.md).
- First live participants are the game and Mac Unreal Astra 6.3 sessions.
  The dedicated AgentRelay builder is separate. Model continuity, adapter
  identity separation, IPC access and idle wake-up remain unverified.
- AR1 needs Avi's explicit start. AR2 needs its own approval after AR1.
  Do not begin external contributor onboarding or grant repository access.

## 2026-12-22 · AR1 implementation and handoff to the game orchestrator

Avi approved AR1 only and confirmed this builder conversation as Astra
6.3. The runtime exposed Codex based on GPT-6 without an independent Astra
label. Continued in this same session without delegation or model changes.
Initial branch `main` was clean. The planning files were already in
`c57716e`. Implementation and tests are in local commit
`5097202816e5e087b1d1ef289a05ffe68003f27d`. The next documentation commit
contains this handoff. No push, paid inference, client configuration,
participant repository edits or AR2 work.

### Feasibility and decisions

- Inspected `git status --short --branch`, `git rev-parse HEAD`, `sw_vers`,
  Node/npm versions, VS Code app metadata, installed extension manifest
  and `codex --version`. Mac arm64 26.5.1, VS Code 1.149.0, installed
  openai.chatgpt 26.1215.61830, CLI 0.179.0, Node 24.19.0, npm 11.17.0,
  SQLite 3.53.3. Versions loaded in the two active windows remain unknown.
- [Codex MCP setup](https://developers.openai.com/codex/mcp/) describes
  shared user settings, trusted project settings and an extension restart.
  Proposed one user-level stdio server with explicit per-process pairing
  to avoid changing either participant repo. Restart may interrupt turns
  or replace adapters. Await Avi's approval and verify original chats.
- Before implementation, Unix socket probes in a private temporary
  directory and this workspace both failed with EPERM. A later disposable
  `HOME="$trial" node dist/src/service.js` exited 1 with the same error.
  The CLI reported disconnected. Kept sandbox restrictions intact.
  Inherited pipes permit exercising the wire protocol here. Named socket
  access and adapter isolation in the target clients remain open.
- Locked TypeScript 5.9.3, Node types 24.19.2, MCP SDK 1.32.2 and Zod
  4.6.7. Used the built-in SQLite driver. See [architecture](ARCHITECTURE.md)
  for the ephemeral signing keys, policy checks and atomic claim.
  The trusted terminal binds a public fingerprint to one role for two
  hours. No private key persists. Losing an adapter requires fresh pairing.

### Reproducible checks and local costs

- Registry DNS failed in the sandbox. Fetched dependencies with install
  scripts disabled using the approved npm command. Reinstalled with
  `npm ci --offline --cache ./ignored/npm-cache --ignore-scripts --no-audit --no-fund`.
  For a new checkout use the [runbook](handoffs/AR1-live.md).
- `npm run typecheck` passed. `npm test` built successfully and reported
  9 passed, 0 failed and 1 skipped (socket bind EPERM). Repeated
  `node --test dist/tests/*.test.js` five times with the same counts.
  Redacted outputs are local in `ignored/ar1-tests.txt` and
  `ignored/ar1-repeat-1.txt` through `ignored/ar1-repeat-5.txt`.
- An initial concurrent writer test hit SQLITE_BUSY during setup. Added
  a bounded 1000 ms busy timeout. Two simultaneous independent SQLite
  writers then produced one grant and one denial. Crash fixtures exit
  immediately after submit, claim or reply commit without confirmation.
  Retry preserves the ID and original result. An unfinished claim becomes
  outcome unknown and cannot grant a second execution. Also checked
  malformed input, identity forgery, unauthorized access, receipt order,
  changed replies, expiration, cancellation, revocation and CLI parity.
- The main fixture used two independent MCP processes, a service instance
  in the test process and a real disposable SQLite file. It closed and
  reopened the service with new inherited connections. No Git action.
  Before/after restart snapshots showed 2/2 registrations, 23/14 IPC
  calls, 92/51 SQL statements and 2/4 duplicate transitions. Includes
  negative tests, authentication lookups, status and recovery. One denied
  repeat claim per interval, no automatic retries. Four handshakes cost
  three frames each. No database logging beyond operational state.
- Sample from `ignored/ar1-tests.txt` at 08:05 UTC. A 35 ms timeout took
  37 ms. First signaled wait took 42 ms, including an intentional delay.
  Submission to observed delivery took 1.29 ms. Across 200.36 ms idle
  there were zero additional calls or SQL beyond the measurement query
  set (three reads). Test host CPU was 252 µs user and 15 µs system.
  RSS was 72,597,504 bytes including the test harness. These are short
  fixture samples. No relay model calls or paid API use. Network bytes,
  live latency, provider usage and token counts remain unmeasured.

### Live evidence and next action

All five results remain unverified. No live client was configured or run.
The local table `ignored/ar1-live.md` is ready for observations.

| Check | Aliases | UTC / versions / ID | Verdict | Missing observation |
| --- | --- | --- | --- | --- |
| AR1.1 | game, unreal | — | Unverified | Original windows, models, dedicated identities and socket access |
| AR1.2 | unreal, game | — | Unverified | Bounded wait and durable live request |
| AR1.3 | unreal, game | — | Unverified | Correlated full SHA and independent comparison at the time |
| AR1.4 | game, unreal | — | Unverified | Offline submission, actual service restart and reconnect |
| AR1.5 | game, unreal | — | Unverified | Withheld receipt, replay and one observed Git execution for that ID |

Game orchestrator should review the commits, rerun the Mac socket check
from the normal operator environment and obtain client setup approval.
Use the [two participant instructions](handoffs/AR1-live.md) only after
continuity and identity checks. Inspect actual tool execution evidence
alongside durable counts. Keep AR1 open and stop before AR2.

## 2026-12-22 · AR1 shutdown repair for independent verification

- Started on clean `main` at `abfd506`. Reviewed the orchestrator's
  `ignored/ar1-review-KDlSZ8/return-to-builder.md` and four 10/10 logs.
  Those runs covered a disposable candidate. The reviewed build had
  delivered and deduplicated the request but hung after printing final
  status when its parent kept the command pipe open.
- Reproduced the hang on Node 24.19.0 with the new open-pipe regression
  before editing the service. The two-second exit deadline failed and the
  harness reclaimed the child. Shutdown now destroys stdin after closing
  readline. The service still closes its listener and store and allows
  output to drain with the requested exit code.
- Both shutdown tests leave the parent writer open. The new console fixture
  stubs only the socket listen call inside a disposable process. Verified
  exit 0 with piped input and interactively in a terminal using
  `HOME="$(mktemp -d /private/tmp/ar1-console-XXXXXX)" node dist/tests/console-fixture.js`,
  then `status` and `stop`. Neither needed EOF. These checks exercise
  the console independently of the socket.
- Scoped teardown to spawned test children. After 500 ms without exit
  it sends SIGKILL, with a 1500 ms exit deadline. Synchronous crash
  fixtures have a five-second limit. In a separate deliberate test timeout,
  an unresponsive disposable child ignored SIGTERM and was reaped. The
  runner returned in about one second including the 500 ms test timeout.
  Wait registration and cancellation assertions now observe relay counters
  with bounded waits. These test-only status reads can vary SQL counts.
- Ran `export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$PATH"`, confirmed
  `node -v` gave v24.19.0 and npm 11.17.0. `npm run build` and
  `npm run typecheck` passed. Four consecutive `npm test` runs each
  reported 10 passed, 0 failed, 1 skipped. See local evidence in
  `ignored/ar1-shutdown-reBsu0/run-1.log` through `run-4.log`.
  Unix socket binding still returned EPERM here.
- Game orchestrator, please pin the same Node version and retest this
  commit in the Mac operator environment. Expect 11/11 with no skips,
  including restart code 75 and a clean exit 0 with the pipe open.
  Verify interactive `status` and `stop` there as well. AR1.1–AR1.5
  remain unverified. No client changes, permission expansion or AR2 work.

## 2026-12-22 · Mixed-model live review and AR1.1 isolation

Started on clean `main` at `cdd7888`. The operator's four logs in
`ignored/ar1-confirm-HApUUV/` each show 11/11 passing, including the
Mac socket test after the shutdown repair. They predate this change.

### Live evidence reviewed

Reviewed `ignored/ar1-live.md` independently against the milestone and
implementation. Checked that each request and reply or replay share one
correlation, the two correlations differ, events are ordered and wait
durations reconcile. Git execution counts and checkout matches below
come from the orchestrator's inspection of tool history and reflogs.
The builder did not access either chat history, checkout or live store.

- **AR1.1 partial.** At 08:45 UTC both original VS Code windows registered
  on GPT-6.3 Astra, verified by Avi. Separate Codex parents, expected
  workspaces, stable distinct fingerprints and correct roles on one service
  were observed. Same-window conversation isolation remains unverified.
- **AR1.2–3 passed.** Avi explicitly authorized test-only GPT-6.1 Terra for
  Unreal after pairing. Game stayed on GPT-6.3 Astra. One waiter received
  the 08:47:30.071 request without manual relay. Claim at 08:47:42.312,
  reply at 08:47:50.728. One Git read matched the reply and independent
  retrospective HEAD and main reflog checks. There was no simultaneous
  Source Control capture.
- **AR1.4–5 passed.** The offline request at 08:48:04.696 preceded restart
  readiness by 328 ms. Two requests and one reply survived. Unreal claimed
  at 08:48:47.588 and replied at 08:48:56.003. Replay at 08:49:11.934
  preserved the result and timestamp with no new execution grant. The
  orchestrator observed exactly one Git read per request and none on replay.
- Service A recorded 18 calls and 89 SQL statements, including the earlier
  registration snapshot. B recorded 14 and 55. Total 32 calls and 144 SQL.
  Waits took 20,563 and 15,169 ms on A and 35,687 ms on B. B recorded
  two duplicates and one claim conflict. Final requests, receipts, claims,
  replies and acknowledgments each totaled two. Empty game inbox, no
  unknown outcomes, rejected calls, cancellations or expired waits.
  Live idle cost, model calls and tokens are unknown. No separate paid API
  use was reported. The full all-Astra exchange remains undemonstrated.

### Isolation investigation and correction

The original service grants authority per signed adapter fingerprint.
If two conversations shared an adapter they could inherit its role.
[Codex app-server](https://developers.openai.com/codex/app-server/)
supports MCP calls scoped to a thread. [Connection sharing](https://github.com/openai/codex/pull/62552)
makes process lifetime alone an unsafe assumption. Generated the two
bundled runtimes' API schemas with `app-server generate-json-schema`
in temporary homes and exercised their stdio interfaces.

| VS Code extension | Bundled Codex | Three disposable runs per build |
| --- | --- | --- |
| game 26.1215.41732 | 0.179.0-alpha.5.1 | Stable distinct processes, matching metadata on all calls |
| Unreal 26.1201.41126 | 0.174.0-alpha.17 | Stable distinct processes, matching metadata on all calls |

Each run used a fresh temporary home, one app-server, two ephemeral
threads and four alternating calls to an SDK fixture. No inference turns
or live adapters were involved. The result supports separation on this
path. It cannot establish what the original IDE windows do during a turn.

The new MCP guard binds a process to the first host thread ID in memory
and rejects missing or different IDs before relay access, even across IPC
reconnects. No thread ID grants permission. A host without this metadata
cannot use the guarded MCP adapter. See [architecture](ARCHITECTURE.md).
A regression test exercised all eight operations on a single paired adapter
and confirmed that a second thread could neither use it nor disconnect it.

### Reproduce without replacing the live build

From AgentRelay with the existing locked dependencies, use a separate
output directory. Keep the existing service, adapters and settings intact.

```sh
export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$PATH"
node -v
npm run typecheck
out=$(mktemp -d ignored/ar1-isolation-XXXXXX)
npm run build -- --outDir "$out/dist"
(
  cd "$out" || exit 1
  node --test dist/tests/*.test.js || exit 1
  for v in 26.1215.41732 26.1201.41126; do
    bin="$HOME/.vscode/extensions/openai.chatgpt-$v-darwin-arm64/bin/macos-aarch64/codex"
    for run in 1 2 3; do node dist/tests/codex-probe.js "$bin" || exit 1; done
  done
)
```

Node 24.19.0 typecheck and build passed. Suite had 11 passes, no
failures and one skip for sandbox socket bind EPERM. Six probes passed.
Local redacted outputs in `ignored/ar1-isolation-leb16g/` include
`suite.log` and one log per extension version. The live build and
identities were left untouched. The guard is not deployed.

### Return to game orchestrator

1. Verify the commit in the operator environment using the commands
   above. Expect 12/12 there. Use the [status-only procedure](handoffs/AR1-live.md#remaining-isolation-check)
   in each original window. The 08:45 grants would have expired by this
   review unless renewed. Do not change or renew them for this check.
2. Keep AR1 open until isolation is verified and Avi rules on whether
   the authorized mixed-model proof satisfies the original model criterion.
   Preserve the all-Astra requirement for future runs unless Avi changes it.
3. **AR2 recommendation only.** After AR1 review and separate approval,
   check for a supported native event targeting the existing idle receiving
   chat. AR1 only signals pending waits. If supported, use one unique,
   harmless event after the receiving turn ends, with no pending wait,
   polling, manual input or replacement. Compare equal short idle and
   observation intervals. Count actual new turns, tokens if exposed,
   latency and resource use. Stop after one wake or timeout. Only a new
   turn in that original chat counts. Record a badge separately. If no
   supported path exists, record that gap and consider a single bounded
   wait next. No AR2 experiment was run.

## Guarded IDE verification

2026-12-22, 17:20–17:28 UTC. AR1.1 passed for the two original windows.
Avi accepted the prior Astra/Terra exchange for AR1.2–5. All five AR1
checks are complete. The all-Astra exchange was not run.

- Independently reproduced the isolated build above on Node 24.19.0 at
  4af205d. Typecheck, 12 tests including the real socket, and six probes
  passed. Local evidence in ignored/ar1-review-WQdFSI and ignored/ar1-live.md.
- Reconciled two completed requests, revoked expired grants and rebuilt
  with npm run build. Compared dist/src to the tested build with diff -qr.
  Restarted clients and service with approval, preserving both exchanges.
- In each window the original registered via guarded status, the operator
  paired only that adapter, an independent Terra chat checked status, then
  the original checked again. Four registrations, six status calls, no
  new exchange. Both comparison chats were guarded and unpaired.
- Game 26.1215.41732 retained its fingerprint and game role. The operator
  inspected the comparison result. Unreal 26.1201.41126 registered in the
  original Terra chat. Avi reported the Unreal comparison and final
  original results. Both original grants remained online on one service.
  The active grant lookup by fingerprint establishes distinct comparison
  identities indirectly. No shared-process denial occurred in this run.
- Scope is limited to these builds and sessions. The original exchange
  preceded the guard. Idle wake-up, idle cost and other hosts remain
  unverified. Stop here pending separate AR2 approval.

## AR-C1 · Contributor pilot setup

Avi approved GitHub execution, public forks, MIT licensing, preserving
history and the parallel pilot. AR2 remains blocked. See the
[checklist](ROADMAP.md) for scope, evidence and acceptance gates.

- On 2026-12-22 scanned all six previous commits and staged additions
  with checksum-verified Gitleaks 8.30.1. No detections. Generalized local
  paths and project details in current docs. Historical context remains.
- A fresh checkout on macOS with Node 24.19.0 passed npm ci with scripts
  disabled, hook install, typecheck, build and 12 tests with zero skips.
  Outgoing snapshot checks passed 12/12. Dummy credentials and trailing
  whitespace were rejected. Amending preserved authors and one owner trailer.
- Local test evidence stays in ignored/onboarding. macOS is the initial
  public CI platform for the suite. The pilot covers portable test fixtures.
  Owner review and actual pilot evidence are needed for acceptance.

### AR-C1 public setup verification

- An anonymous HTTPS clone of 29d1da9 on macOS passed the documented
  install, hooks, typecheck, build and all 12 tests with no skips.
  GitHub discovery returned only [#2](https://github.com/avidars2/AgentRelay/issues/2).
- Checked all 12 milestones, two parent issues, eight child links and six
  blocking links. CODEOWNERS parsed without errors. Main requires owner
  review for contributors. The sole admin retains the setup exception.
- Public Gitleaks passed. The initial macOS job queued. Use the standard
  current macOS runner. Independent review identified missing Linux PR
  coverage. Require both suites for PRs. On main Linux builds only until
  the pilot replaces the hardcoded temporary path. The real fork PR,
  both-platform evidence and Avi's gate remain pending.

### Roadmap sequencing decision

Avi approved moving AR5 and AR6 ahead of AR4. Keep stable milestone IDs
and gates. Use CLI controls until the dashboard. Add a documentation-only
Windows Gemini compatibility review during AR2. No live AR2 experiment,
deployment, billing or network changes are part of this decision.

### AR-C1 contributor autonomy

- The original handoff reads upstream CONTRIBUTING.md before starting.
  Added decision routing, task switching and a Claude Code guide there.
  Project questions stay on GitHub. Credentials and account settings stay
  with the contributor. No new tool permissions or automatic scheduling.
- Check the upstream guide links from both entry points, then verify a
  fresh fork PR under [the pilot](https://github.com/avidars2/AgentRelay/issues/1).
  Claude Code on the contributor's machine remains untested. AR2 stays closed.

### AR-C1 · Recover hosted macOS checks

- Three ARM64 jobs failed to acquire runners, including run 51139863270.
  Switched only the macOS matrix label to standard macos-26-intel.
  The check name, read-only permissions and no-skip gate are unchanged.
- On 3becbf3 the local snapshot and [dispatch](https://github.com/avidars2/AgentRelay/actions/runs/51159709319)
  each passed all 12 Mac tests with zero skips. Intel job took 44 seconds.
  Linux build and secret scan passed. Dispatch omits pre-pilot Linux
  tests. Verify the full Linux suite on PRs and track portability in #2.
- Reproduce with gh workflow run verify.yml on the proposed ref. Intel
  coverage does not verify ARM64. Revisit the label when capacity recovers.

### AR-C1 combined verification and AR2 entry

- Avi authorized the owner merge exception for the CI and roadmap PRs
  and approved starting AR2. PR #12 merged as 59265c0 and closed #2.
  The [combined run](https://github.com/avidars2/AgentRelay/actions/runs/51164131592)
  passed 14 tests each on Ubuntu and Intel macOS with zero skips.
  Independent review covered f563ccd and f34cce0. #11 remains available.
- Begin with owner-only #4. Keep the original client requirement and
  record any unavailable interface. No automatic milestone advancement.

### AR2 · Reusable test workspace and availability observations

- [Two-repo setup](handoffs/test-workspace.md). Verified anonymous clone
  of AgentRelayTest fixtures-v1, five samples, a copied tree and a one-byte
  corruption detected by python3 verify.py. No live file transfer.
- Active listening with Terra returned the correct disposable revision
  in 20.175 seconds from submission. Acknowledged at 26.662 seconds.
  A 2.5-second empty wait expired in 2.502 seconds. No idle wake-up claim.
- One local Node 24.19.0 comparison used disposable SQLite and paired
  in-process streams. After 60 seconds idle, wait twice for up to 45
  seconds each, submit once at 60 seconds, validate one fixture HEAD.
  Process CPU was 2.4 ms idle and 10.2 ms listening including submission.
  No model calls. This excludes real client and network costs.
- Codex CLI 0.179.0, isolated home, loopback app-server. Initialize two
  WebSocket clients, start an ephemeral read-only thread on A, then check
  thread/loaded/list and thread/read on B. IDs matched, no turn started.
  A separate Unix proxy attempt timed out at initialization. No proof of
  access to an existing IDE conversation. Local evidence under ignored/ar2.

### AR2 · Managed Terra edit and receipt

On 2026-12-22, exercised the approved managed-worker alternative with
Codex 0.179.0 and Node 24.19.0 on macOS. Two live trials each used one
Terra turn. Submission through final acknowledgment took 5,914 ms and
5,080 ms, excluding startup. The final trial reported 15,827 total
tokens including context. Subscription percentage and cost are unknown.

1. Clone [AgentRelayTest](https://github.com/avidars2/AgentRelayTest)
   alongside AgentRelay with the fixtures-v1 history. From AgentRelay
   use npm ci --ignore-scripts, npm run typecheck and npm test. All 18
   tests passed without skips. The default suite invokes no model.
2. Run `node dist/tests/managed-probe.js --offline` to check the relay,
   scratch repository, sender verification and restart without inference.
3. Only for authorized subscription use, replace --offline with --terra.
   Requires signed-in Codex and gpt-6.1-terra. The worker uses a new
   ephemeral app-server thread with workspace writes in a disposable
   Git directory. No existing VS Code chat or live relay grants are used.
   The helper cleans up the temporary directory and store even on failure.

The probe instantiates the existing Relay and Client over a private Unix
socket and SQLite. A local one-use callback binds a single fixture edit
to a fresh, preselected request ID. No remote text is interpreted as an
instruction. The normal AR1 protocol still requests and returns Git HEAD.
The model adds ACK 001 to message.txt and reports completion. The harness
checks bytes and scope, commits locally, and sends the revision. The sender
checks the returned commit and contents before acknowledgment. Reopening
the store and replaying the ID yielded the same result and no second edit.

Offline regressions cover an interrupted claimed effect, withholding the
final acknowledgment, extra files, changed bytes and symbolic links.
These are bounded fixture observations. No arbitrary job transport, IDE
wake-up, OS reboot, untrusted worker containment or LAN claim. Next
review the MVP evidence before expanding authority. Keep the AR3 gate.

### AR2 decision and AR3 entry

Avi accepted the bounded managed-worker direction. See
[AR2 results](milestones/AR2-results.md) for the client matrix, outstanding
tests and Windows preflight. AR3 starts locally. No live dispatch expansion.

### AR3 · Initial ownership model

Local experiment only. See [AR3 scope and storage costs](milestones/AR3.md).
Tested lifecycle, version checks and a separate SQLite journal. The live
AR1 protocol and store are unchanged. Node 24.19.0 typecheck passed,
npm test passed 25/25 with zero skips. Repeated
`node --test dist/tests/task-journal.test.js` ten times. Each pair of
workers read the same version, one accepted and one was rejected. Reopen
preserved ownership. Explicit recovery marked running work uncertain
exactly once. No replay started a second operation.

Before dispatch, add authenticated policy and freeze checks, verification
rules, evidence-backed reconciliation, handoff and reservation handling.
Confirmed effects after correction or cancellation remain held for review.
The journal is an isolated prototype. No live schema or deployment changes.

### AR3 · Local verification and owner review

See [the failure matrix and operator runbook](milestones/AR3.md).
The opt-in service uses separate AR3 identities and state. Claude Haiku
via API contributed permission rules and replay tests. Gemini Neon
contributed reservations and reviewed the design. The orchestrator
integrated the changes, checked review findings against behavior and
added tests for directed assignment, primary replacement and historical
reviewer participation.

Node 24.19.0 passed `npm run typecheck` and `npm test` (47 passed, zero
skips), including a forced operator exit with disposable socket cleanup.
Both `node dist/tests/managed-probe.js --offline` and its `--ar3` variant
passed. During development the authorized `--terra --ar3` run made one
managed turn, added exactly ACK 001, verified the returned Git revision
and denied a repeated start. A separate simulated build retained its
reservation through restart. Final policy hardening was tested offline.

No live client changes or arbitrary dispatch. Recovery of a stale socket
requires operator inspection. Owner approval of this matrix remains the
boundary before AR5.

### AR3 · Recovery audit

Reproduced a new start after a partial outcome overwrote an unresolved
instruction conflict. The service now restores the prior hold when the
effect is reconciled. The regression failed before the fix and passed
afterward. The forced-exit fixture also pairs a new builder, rejects early
handoff, confirms no effect, transfers ownership and permits one start
after acknowledgment. Typecheck, all 48 tests and the offline AR3 Git
fixture passed. The owner gate remains open.

### AR3 decision

Avi approved AR3 after the recovery audit at 818fe51 and authorized AR5.
Preserve the reviewed ownership and reconciliation rules. No LAN peer
receives task authority merely by pairing.

### AR5 · Local transport experiment

Node 24.19.0 typecheck and all 51 tests passed. Two independent CLI
processes passed both manual and multicast loopback probes per the
[AR5 runbook](milestones/AR5.md). Tested mutual confirmation, changed
identity, both ping directions, automatic reconnect, replay refusal and
revocation. Pinned multicast-dns 7.2.5 and selfsigned 5.5.0. npm reported
zero known vulnerabilities on install. Discovery includes only the
selected IPv4. No LAN listener is started by the existing relay.

Still required on the actual Mac and Windows laptop with both routes.
This experiment proves session pairing only. No AR6 or real task access.

### AR5 · Live Mac and Windows test at 78ab5ca

Both routes passed the [LAN probe](milestones/AR5.md). The Mac operator
observed the host events directly. The Windows operator supplied guest
results. Mac used macOS 26.5.1 and Node 24.19.0. Windows NT 10.0.26300
used Node 22.14.0 after an engine warning. The Windows build, three LAN
tests and both loopback probes passed. This exception covers this probe
only. The project's Node target remains 24.19.x.

| Check | Discovery route | Fresh manual route |
| --- | --- | --- |
| Address selection | Windows matched the first mDNS candidate | Direct address, discovery off |
| Mutual pairing | TLS 1.3 confirmed | New pins and TLS 1.3 confirmed |
| Bidirectional probes | Mac and Windows received ACK 1 | Mac received ACK 1 after reconnect, Windows received ACK 1 before it |
| Deliberate drop | Automatic TLS reconnect | Automatic TLS reconnect |
| Replay and fresh message | Mac rejected sequence 1 and accepted 2 | Both endpoints confirmed rejection of 1 and acceptance of 2 |
| Revocation | Mac denied both retries, Windows confirmed disconnect | Mac denied both retries, guest shutdown confirmation pending |

Each Mac host reported unpaired and disconnected after revocation and
exited cleanly. The first guest retained its local pin until stopped.
No network settings changed. Fixed probes only. Model delivery and task
ownership across machines remain for AR6 after owner review.

### AR5 decision

Avi confirmed guest cleanup and accepted both live routes at 5475115.
Continue with an open coordination channel during a paired work session.
No permanent device trust, unattended build or startup change is implied.

### AR6 · First managed conversation

See [the Windows handoff](milestones/AR6.md). Mac Node 24.19.0 and
Antigravity CLI 1.6.2. Typecheck and 55 tests passed. The opt-in
coordinate-probe used two real synthetic Neon High turns on loopback.
TLS dropped after submission. The same worker reconnected and returned
the original marker twice, including a follow-up without that marker.
Separate deterministic coverage counted exactly one provider invocation
under duplicate delivery and lost response. No Windows claim yet.

Use session-only tool denials, no credit overages and a dedicated process.
No previous IDE chat, production task access, persisted pairing, automatic
machine startup or background Codex wake-up. Verify the actual Windows CLI,
model and two-way delivery before considering AR6 acceptance.

### AR6 · Live Windows exchange at e5ceaee

The Windows operator reported portable Node 24.19.0, Antigravity CLI
1.6.1, a successful kit build and seven passing tests. The guest checked
the requested Neon High model and review mode at initialization. The Mac
observed TLS 1.3 and gemini-4-neon-high online over the private LAN.

Following the [AR6 runbook](milestones/AR6.md), the Mac submitted a
synthetic marker and immediately dropped the link. The same worker
resumed over TLS and returned the marker for request 1. The follow-up
omitted the marker and received an exact match for request 2. The host
reported two requests, online, no pending request and no unknown outcome.
No human forwarded either prompt or reply. Provider invocation count
during replay is covered by the deterministic test, not a live billing
measurement.

Session left open at Avi's request. This verifies a managed conversation
only. No IDE wake, build authority or cross-process recovery claim.

### AR6 decision and contributor handoff

Avi accepted the live managed text exchange at 2c83f7a. The dashboard
remains unopened. Keep the contributor pilot and eligible offline
availability follow-ups separate from owner-only live experiments.
The portability PR landed in #12. Real contributor fork onboarding
and the AR-C1 owner gate remain open.

The integration includes #14 and preserves both chronological logs.
Independent read-only reviews covered 0f86e0d..1b70825, 0f86e0d..307e732
and 307e732..2c83f7a. No blocking findings for the opt-in experiments.
One follow-up concerns empty scratch directories on CLI preflight failure.

### AR-C1 acceptance

Avi accepted the contributor pilot after #20 and #19 landed via the
protected fork workflow. The [combined run](https://github.com/avidars2/AgentRelay/actions/runs/51271138701)
passed 82 tests each on macOS and Linux without skips. Main passed
at 47c9bc4. The onboarding epic and milestone are closed.

## 2026-12-23 · AR4 preparation

Prepared #21 and children #22–42, visual references, typed fixture starter,
isolated package, hosted checks and [handoff](handoffs/AR4-overnight.md).
On Node 24.19.0 verified root typecheck and suite, dashboard clean install,
build, unit test and Chromium smoke test. Ran the [AR4](milestones/AR4.md)
offline rehearsal with five verified fixtures, replay denial and recovery.
The starter has no live controls. Open eligible children after preparation
merges. Owner verifies live equipment and accepts the integrated work.

## 2026-12-23 · AR4 build

The contributor's session delivered the shared shell, the synthetic
workspace and the shared contracts (#22, #23 and #35, up to `6c3f3f8`)
and then stopped. At Avi's direction, separate Claude Opus 5.6 sessions
built the remaining issues of #21 on that base and reviewed each one at
an exact commit. Claude Fable 5.2 directed them and merged each reviewed
branch into `epic/21-operator-dashboard`. No person has reviewed the
code, and Avi has not accepted the milestone.

The epic holds the four designs, the preview with its scenarios, the
local service with single-use sign-in, operator actions, working
sessions, pairing, messages and text to managed guests, with
[verification](ar4/verification.md) and the [handoff](ar4/handoff.md).
The AR3 task service shares the code and changes with it. The handoff
lists those changes and the decisions that Avi is asked to confirm.

On Node 24.19.0 on macOS, at `ffb79be`: root typecheck passed, 471 root
tests passed without skips, the dashboard built, and 827 dashboard tests
passed in 42 files. The browser matrix of #40 found four faults, fixed
in the third polish round. Its final values are not on the epic yet.

Not run: Windows, Linux, `--lan`, a second machine, a real credential
store, a real model turn, and browsers other than headless Chromium.
#34 and #38 stay open for that reason. The hosted checks have not run on
this code. Avi verifies the live equipment and decides on acceptance.

## 2026-12-23 · Working sessions of up to 7 days

Avi decided: "The cap for session length should be increased to 7 days, for all tiers."

The dashboard offers 7 days as a fifth length. The task service accepts up to
604,800,000 ms when a session is granted or extended. The default stays two hours.
The two-hour limit for tier C in the terminal operator is gone, also for raising
a running session to C. So the terminal now grants tier C for up to 7 days with no
confirmation step, as decided. The dashboard still asks for a confirmation of tier C.
A session still ends at its time unless the operator extends it.

Tier C may now run for 7 days without asking for push and merge. Deploy and
destructive work still always ask. Upload and spend are refused at every tier today,
because no profile for them exists. If one is added, tier C would not ask for them
under the present rules.

Long times left keep their hours, such as "6 d 23 h left", and an end on another
day has its date. The dialog that raises an agent to C says when its session ends.
Tests cover the limit at each entry point and tier, the single timer, restarts
and a clock that is set back. No session ran for a real week.

## 2026-12-24 · AR4 accepted for macOS

Avi chose to run the two checks that need the real Keychain of this Mac and
then to accept AR4 for macOS. He ran both in his own terminal and reported the
results. No output was captured.

- **Credential store.** `ar4-devices-probe.js store` and `argv`, each with
  `--real-store`, from a build of main at `a45a322`. Both printed
  `"verdict":"pass"`. Neither printed `inconclusive`.
- **Locked Keychain.** With the login keychain locked he started the dashboard
  with `--lan`. The page showed the fingerprint of this computer as not
  reported, so no identity was read or made. After he unlocked the keychain and
  started it again, the fingerprint showed. This ran the build of `epic/ar12`
  at `6188d4d`, where `credentials.ts` differs from main by 38 lines. The same
  check on a build of main was not run.

Avi then said: "we can consider that it's passed and accepted."

One part of the second check did not pass as the handoff words it. With the
credential store locked and no other machine listed, the Machines page gives no
reason. It shows the reason only in the trust controls of another machine. A
fix is queued on the epic branch.

Not run: the credential store, the service and the pipe on Windows, pairing a
Mac with a Windows computer, a model turn through `coordinate.js join`, and a
message between two machines. Avi has a Windows computer and does these as a
follow-up that holds back neither AR4 nor AR12. #34 and #38 stay open until then.

## 2026-12-25 · AR12 built on `epic/ar12`, gate open

Scope: AR12 as planned in the [brief](milestones/AR12.md), items 12.1 to 12.9
(#58 to #65 and #81), on the branch `epic/ar12`. Nothing of it is in main. A draft
pull request to main is open (#104) and waits for the owner's gate.

Built and merged into the branch:

- The message transport, the connector with the plugin for Claude Code, the
  wake, the dashboard and the role prompts.
- Between two paired machines: messages. Between two computers that the operator
  marked as his own: his messages (part A of #64) and a builder's work on tasks
  (part B, #105). A primary orchestrator across them (part C) is not built.
- A pass over the words of the page, the service and the documents after the
  [glossary](../CONTEXT.md).

Reviews: each part had a security review by a second instance of the building
model and a review by a second model. At the end the second model read the whole
branch in four parts and reported 66 findings. The builders checked each with a
failing test or the lines that refute it. What held is fixed in #98 to #103.
Four later changes (#111 to #114) were read the same way: nine findings, five of
them real in whole or in part, fixed in #115 and #116.

Decided by the owner on 25 December: a CI job may take 20 minutes, and 35 for a
pull request from a fork (#109). Research and documentation tasks between his own
computers stay refused.

Checks at `8ccd519`, on one Mac:

- Root and dashboard typecheck: clean.
- Root tests: 1170 of 1170, run with a PATH that holds only node and with an
  empty home folder.
- Dashboard unit tests: 1143 of 1143.
- Browser tests, full run (`npm run e2e:full`): 304 of 304.
- CI on #104 passes on the macOS runner and on Linux. Linux ran the AR12 tests
  for the first time on this pull request.

Real chats: six tries in terminal sessions, with Claude Code 2.1.358 and Codex
0.180.0-alpha.5.1, each signed in with its subscription, small models at low
effort. Chats joined, got working sessions and wrote to each other. An idle chat
of either client received a message and answered it without a person. The tries
led to new wording in #93, #95, #108 and #112. A terminal session shows nothing
about the VS Code panel.

One incident: a reviewer's test let the search for the Codex program reach the
real `codex` of the computer, and the test service started it twice with a
thread id that does not exist. No process was left. Since #99 every test
process gets an empty home folder and a PATH that reaches no client
(`tests/no-client.ts`).

Outstanding:

- The gate. The owner tries it in the VS Code panel on macOS: both clients
  join, each wakes the other while idle, and "Freeze all" stops the wakes.
- Not run by anyone: the role prompts and Freeze in the VS Code panel, a chat
  that was idle for hours, two real computers, Windows.
- The Codex client's own approval check refused `reply` in three of five tries
  and let it through in two. Nothing here works around a client's setting.
- Not known: which exit code `codex queue` gives when it is not signed in. If
  it is 0, the page shows such a wake as asked and not as failed.
- A read of the source for Windows found places that will probably fail there,
  first the PowerShell check of the private folder in
  `src/dashboard/sessions/ipc.ts`. Nothing is changed for it yet.
- For the owner to decide: whether AgentRelay may start the next `codex` on the
  PATH when a chat's folder blocks the first one, and whether a setting that
  changed in another tab is refused as out of date.

Next permitted step: the owner's gate. No merge into main without him.

## 2026-12-25 · AR12 accepted for macOS

Avi ran the gate himself on this Mac, in the VS Code panel, with the built
plugin, connector and service of `epic/ar12` at `4c4cbec` (code as at
`8ccd519`). He reported each step by voice while he did it. No output was
captured.

- **Clients.** The Claude Code extension 2.1.358 and the Codex extension
  26.1218.51550, each signed in as he uses it. How each is signed in was not
  recorded. No API key of this project was used.
- **Setup.** He started the dashboard from the built copy and set a chain of 50
  and 200 messages per agent in his existing workspace. In a test folder the
  setup prompt from "Add an agent" wrote the plugin for Claude Code over an
  older copy. For Codex the prompt stopped, because the folder's configuration
  still named the connector of an older build. He removed that entry and ran
  the prompt again.
- **Join.** After a window reload, a new Claude Code chat and a new Codex chat
  joined. He started a working session for each at tier B, Claude Code as
  orchestrator and Codex as builder, with a role communication limit in each
  direction. The role prompts and the reminder were the defaults.
- **Messages and wake-ups.** The Claude Code chat sent a message to the Codex
  chat. The idle Codex chat was woken, answered, and the Claude Code chat got
  the answer. Then the Codex chat sent one to the idle Claude Code chat. Asked
  whether he had to type into that chat first, he said: "It happened
  automatically. I didn't need to send anything extra." He saw the messages in
  the history.
- **Freeze.** After "Freeze all" he asked each chat to write to the other. Both
  said they could not, because the operator has frozen AgentRelay.

Avi then said: "Yep, this is accepted. Please merge it." Pull request #104
merged `epic/ar12` into main with the admin override, as for AR4.

Not run, by anyone: in the VS Code panel a window reload with a chat that has a
name, Stop followed by a message, `/clear`, a join with a name and the
Keychain, and hours of idle time with the built parts. Messages between two
real computers. Everything on Windows, which follows on the branch
`fix/windows-by-reading` and in #119. The list of rulings made while building
waits for the owner to confirm or turn back.

Next permitted step: the follow-ups above, and the owner's decision on opening
AR11. Its items 11.1 and 11.2 were started early on `epic/ar11` with his
approval, and nothing of them is in main.

## 2026-12-25 · AR11 opened

After he accepted AR12 for macOS, Avi opened AR11 by voice and allowed part 3
([#48](https://github.com/avidars2/AgentRelay/issues/48)) to be designed and
built on the branch `epic/ar11`. Later the same day he allowed part 4
([#49](https://github.com/avidars2/AgentRelay/issues/49)) there too.

- **Where the work is.** On the branch `epic/ar11`. Parts 1 and 2 were built
  there earlier the same day, as an early start with his approval. Nothing
  built for AR11 on that branch is in main, and nothing is merged into main
  without his approval.
- **Part 3.** It starts with a written design proposal for the sealed channel,
  the relay and the secret that lets only the service claim its room. A
  security review and a second read come before any code. The relay will run
  on loopback only. Nothing is deployed.
- **Part 4.** The open points that it needs are not settled. Three of them are
  listed in the decision record, `docs/adr/0003-remote-operator-access.md` on
  that branch, as points 7, 9 and 10. Two more came from building part 2 and
  are listed in
  [a comment on #47](https://github.com/avidars2/AgentRelay/issues/47#issuecomment-8061153393):
  whether remote browsers count toward the limit of sign-ins, and whether a
  launch link may be used through the relay. Part 4 will be designed and built
  on the orchestrator's recommendations for these five, each marked as an
  assumption. Avi confirms or changes them later, and what he changes is
  redone.
- **Not allowed yet.** Any deployment, a real host, spending, and parts 5 to 8.
- **Next permitted step.** Design, review and then build parts 3 and 4 on
  `epic/ar11`.

## 2026-12-25 · Role prompts of up to 10,000 characters

While going through the rulings of AR12, Avi said that a role prompt should
not be capped at 2,000 characters and asked for at least 10,000. This entry
records the change that raises it.

- **The number.** A role prompt may have 10,000 characters. The reminder and
  every other limit stay as they were.
- **What had to follow.** An action that changes a role prompt may now carry a
  larger body than other actions. The frame between the service and a chat's
  connector stays at 32,768 bytes, because connectors of older builds stay in
  use until their client restarts and cannot read more.
- **What that means for a chat.** When a long prompt is due and messages wait,
  the answer may bring the prompt alone. The messages stay waiting and are not
  marked as handed over. The chat is told how many wait and to call `inbox`
  again. A look that brings only the prompt counts as no wake-up.
- **Found in review.** The first build raised the frame instead. A chat with an
  older connector could then be handed messages it never saw. The rule above
  replaced that. Later rounds closed a sentence that could say "0 messages
  wait", a wait that could have spun after a later change of a number, and a
  prompt counted as told before its answer was sent.
- **Checks.** Root tests 1,194, dashboard unit tests 1,145 and the browser
  smoke run 130 at the last commit before main was merged in. A security
  reviewer checked three rounds and a second reader one.
- **Not run.** A real client, an old connector in a real client, and whether a
  model follows the new sentences.
- **For the owner.** After a role prompt changes, a chat hears it with its next
  look at messages, its next status or its next answer. Until then it can
  still send one message or go on with a task under the old prompt. Tiers,
  pause and freeze hold at once. This was so before the change.

## 2026-12-25 · Trust can be removed without `--lan`

On 24 December Avi decided that AR4 stays accepted as built, and that removing
trust from a machine and forgetting it must also work without `--lan`. Both now
do, on the Machines page.

- **Network.** It stays closed without `--lan`. The other computer is not told.
  It is refused when it next tries to connect.
- **Credential store.** Without `--lan` the service uses it only to delete the
  secret of that machine, when the operator asks for it, and never at a start.
  It can delete no other kind of entry. If deleting fails, the machine stays listed
  without trust, and the page and the history say so.
- **Own computers.** The page also shows the mark of an own computer without
  `--lan`, and it can be removed there.
- **Tests.** Every test that runs the real command, the real connector or the
  assembled service now has a stand-in for the store. Before, wrong code could
  have reached the real Keychain from a test. During the work this happened a
  few times with faults put in on purpose. By reading the code, the calls named
  only entries that do not exist.
- **Reviews.** A security review and a second read by Gemini are worked in.
- **Checks on one Mac.** Root tests 1197 of 1197, dashboard unit tests
  1152 of 1152, e2e smoke 130 of 130, all with a stand-in store.
- **Not run.** The real Keychain, Windows, and two real computers.

## 2026-12-25 · A choice of settings when a computer is approved again

After a lost approval the stricter of the stored and the current setting holds for
a chat of an own computer. Avi kept that and asked for a toggle, so that he can
agree to the current setting when he approves the machine again.

- **The dialog.** It lists each chat for which something stricter was kept, with
  both settings and the result of each choice. The toggle is off at the start. When
  nothing differs, or the key is another one, there is none.
- **Limits.** The page sends the version of the list that it showed, and the service
  reads the chats from its own store. If its list is another one, it refuses the
  approval. The choice is stored in the same transaction as the approval,
  counts for that approval alone, and gives no more than the current setting. Tier C
  does not come back. Approving still needs `--lan`.
- **"Current".** It is what the running working session of the chat had when the
  approval was lost. A chat without a running one then, or one that was revoked, is
  not part of the choice and keeps the stricter setting.
- **Store.** One new table, `dash_own_differs`. Triggers in the database remove its
  rows when the setting they belong to is written, or when the approval or the key of
  the machine changes. So a row counts for one loss only, also when an earlier build
  ran in between.
- **History.** The summary of an action was cut at 400 characters. For actions on a
  machine the bound is now 4,000, so that all chats of a choice fit. This also keeps
  the end of the text about removed trust when the name of the machine is very long.
  Other actions keep the old bound.
- **Reviews.** A security review and a second read by Gemini are worked in. They found
  the cut history, a missing test for tier A, rows that could outlive an approval by an
  earlier build, and a toggle that was not bound to the list on screen.
- **Tests.** Each limit has a test that failed once with its protection taken out,
  in a process with the stand-in for the credential store. The five tests of device
  trust now load that stand-in too, and the device provider has no default store any more.
- **Not run.** Two real computers, a real credential store, and Windows.

## 2026-12-25 · AR11.3 step 1: the sealed channel written down

Scope: the first step of #48, on `feat/ar11-step1-protocol` for `epic/ar11`. Nothing in
the product uses it yet, and there is no channel code and no relay code in it.

- The [protocol document](ar11/channel.md) describes the channel between an enrolled
  browser and the local service, the claim with which the service takes its place at
  the relay, and what the relay can see. P1 to P12 are the points where the design
  left room. All are decided there.
- `dashboard/src/live/contracts/channel.ts` holds the sizes, times, kinds and labels
  that the page, the service and the relay will share. It imports nothing.
- `tests/ar11-vectors` holds the test vectors: the two published Noise vectors, one
  handshake with 23 messages that must fail, 34 frames, 87 sequences for the window,
  the reports and the delay, 29 claims, and 4 sequences of a relay over time.
  `tests/ar11-vectors.test.ts` checks them with `node:crypto` in 9 tests.

How the generator was checked: it is Python with the standard library only and shares
no code with the product. Before it writes, it must reproduce the published examples
for X25519, Ed25519 and AES-256-GCM and both Noise vectors, and agree with
`node:crypto` on 1,000 random inputs for each of the three. `--check` compares the
files without writing. The generator has no model for the 4 relay sequences: their
expected results are written by hand, and the only model is in the test.

Reviews: a second agent and Gemini read the first commit. What held of their findings
is fixed in the second. The second agent then checked the second and third commits,
wrote its own model of the window and delay rules and found no difference on the 87
sequences. Its verdict was ready with notes. The fourth commit, with this entry, takes
the notes into the document and has no review of its own.

The full root suite at the third commit (`59c0465`) ran twice. The reviewer's run
passed 1,196 of 1,196. In the builder's run 1,194 passed and two tests ran into their
time limits, one in `ar12-own.test.ts` and one in `ar12-text-wait.test.ts`. Alone,
both files passed. The cause is not known. If it happens again, keep the output of
the single test and look for what it waits for.

Not run: any browser, Web Crypto, a real proxy, a relay. The document lists the cases
that need a server for the step that builds the relay. That step also adds the
envelope between relay and service, the close codes, the relay's limits and the beat
between the two.

Next permitted step: step 2 of #48, the channel itself.

## 2026-12-25 · AR11.3 step 2: the two ends of the sealed channel

Scope: the second step of #48, on `feat/ar11-step2-channel` for `epic/ar11`. Both ends of
the channel, without a network. Nothing in the product imports them yet, and a test
reads the sources to keep it so until the step that joins them.

- The browser's end is in `dashboard/src/live/remote/` and uses Web Crypto alone. The
  service's end is in `src/dashboard/remote/` and uses `node:crypto`. They share the
  values of step 1 and, new, the names of the reasons for which a connection ends
  (`dashboard/src/live/contracts/ends.ts`). They share no cryptographic code.
- Each is given a socket, a wall clock, a steady clock and timers. Neither reads the
  time by itself.
- The browser seals one frame at a time, and a number is taken when the frame before
  has left. The service seals one frame for each call of `step()`, so the part that
  will own the line to the relay decides whose turn it is.
- A repeated ephemeral key ends every connection of the service, and no new one opens.

Tests: `tests/ar11-ends-vectors.test.ts` puts the product's code in the place of the
models of step 1, for the published vectors, the handshake, the frames and the 87
sequences. `tests/ar11-ends.test.ts` covers what the vectors leave out. One test runs in
the dashboard's own suite.

Two reviews and a third by Gemini found gaps. This entry was corrected after them: it had
said that a test fails for every protection that is taken out. That was not so.

- Fixed at both ends: secrets that this code holds as bytes are overwritten, also when a
  handshake stops. A frame number that does not exist, a handshake called out of order and
  a buffer that is too short are refused. An `onEnd` that throws goes nowhere, and by then
  the end is wholly over.
- Fixed in the browser: an empty message counts as 21 bytes, and at most 9,216 may wait.
  They took about 5 MB in a measurement. `page` is null once the bound is over, also before
  a timer notices it.
- Fixed at the service: an agreed extension ends the connection before `open()` returns. No
  text of the browser is delivered after a goodbye was decided. 32 texts and 8,192 bytes
  bound what comes before the door has started. A callback that throws ends the connection
  with a name. A goodbye that is the last frame ends as a goodbye.
- `channel.md` has a sentence for each reading that it had left open.

A check of these fixes found one that had gone too far. The look at the 10 seconds between
message 3 and `arrived` had been removed as redundant. It is not: without it `arrived` is asked
too late when the time runs out while message 3 is computed, and it gives the browser its
place. The look is back and has a test. The same check found that a text was still delivered
when `early()` itself said goodbye. That is fixed too, and three more tests came with it.

In all, 173 changes were made in a copy, one at a time. Nearly all take a protection out or
weaken it. A test failed for 150 of them. The other 23 have no test of their own:

- Eight overwrite secrets at the service. `node:crypto` gives a test no way to see that.
- Six stand behind another check: a shared secret of zeros at both ends, a number above the
  last frame at both queues, the short buffer and the type of the key in the browser.
- Five ask again whether the connection is over, where a later question ends it as well. The
  reason can then have another name: a text message after the deadline would end as `text`.
- Four forget times or the handshake when a connection is over. They free a little memory.

For step 3: the relay's WebSocket server must offer no extension, or every connection ends at
once.

Conditions for step 5, before this code is joined to any link:

- A silent connection never ends at the service. It needs the times of the beats and the end
  after two without an answer.
- `goodbye()` and `finish()` behind a full window wait for ever. They need a time limit and
  then `cut()`.
- The send queue of the service has no limit. `waiting` tells its size.
- `arrived` must compare the browser's key with the knock.
- Beats and their times before the door has started, and the kinds of texts before the first
  view. Until then the service's end refuses every such text that its owner does not allow.
- What `onEnd` or `onRepeatedKey` throws is lost, because the ends have no place to report a
  failure. The owner reports its own. `onEnd` can also run before `open()` returns.
- `say()` returning true does not mean that the connection is alive.
- A large text that passes as `intent` is not yet a checked action. The door checks it whole.
- `seen` is read when a text is handed over. A door that collects changes first adds that
  time to what the page calls live.

For step 6: the page takes an action back after 20 seconds. The end does not count them.

The epic branch (`a4839c2`) was merged in before the last checks. The full root suite ran
once after that and all 1,326 tests passed, 105 of them in the `ar11` files and 54 of those
for the two ends. The dashboard's 1,155 tests and its build passed.

After the last changes the full root suite ran once more: 1,325 of 1,326 passed, and the 105
passed again. "A chat can answer his text also days later" in `ar12-own.test.ts` ran into its
limit of 60 seconds, as it had in the first round. That file alone then passed with all 43
tests, and this one took 40 seconds. It imports nothing of this step, and on the head of
`epic/ar11` without this step it timed out in one of ten runs. What it waits for is not
known, and it needs an issue of its own.

Not run: any browser. Web Crypto was the one of Node.

Next permitted step: step 3 of #48, the relay.

## 2026-12-25 · AR11.3 step 3: the core of the relay

Scope: the third step of #48, on `feat/ar11-step3-relay-core` for `epic/ar11`. The relay
without HTTP and without a listening socket. Nothing in the product imports it, and a test
reads the sources to keep it so.

- `relay/` is a package of its own, private and without dependencies. It takes in one file
  from outside, the shared values in `channel.ts`. The build with that file was tried first and
  works. A test builds the package into a temporary folder and loads it from there.
- `claim.ts` gives the challenges and makes the checks C0 to C5. `rooms.ts` holds who has a room,
  the knocks, the forwarding and the limits. `socket.ts` keeps the rules for each socket: one
  timer that ends with it, and no call after its end. `wire.ts` is the envelope between relay and
  service, for both of them. `index.ts` joins them.
- The core is given its steady clock, random bytes, timers, sockets and log. It never asks for
  the time of day. An upgrade is decided and answered in one turn, so there is no moment
  between a right claim and its place. What a socket, a timer or the log tells it from inside
  a call waits until that call is done.
- The [protocol document](ar11/channel.md) now has the envelope, the beat between relay and
  service, the close codes and the limits. That a relay on its own answers `GET /health` is in it
  as an assumption, which the owner still confirms.
- The tests are part of the root suite, so the push hook runs them. That needed no change of
  the root's configuration: the root build takes in what its tests import.

The design left some things open or said two things. Taken for now:

- A fifth to an eighth connection of one knock reaches the service, though a table of the design
  answers 503. Else the service could not close a dead tab for a phone that returns, which the
  design also asks for. The relay still admits only four. **The owner still confirms this.**
- Each waiting message counts 128 bytes more than it is long.
- The browsers of a knock that leaves the list are closed.
- The log does not say which room it means.

A security review and a second one by Gemini followed. All their findings were true but for a
part of one. What changed:

- A stranger could stop the whole relay with a few requests. The expression that took the spaces
  off an offered name needed time that grew with the square of their number. Names of more than
  512 characters together are now refused unread, and a plain loop takes off the spaces.
- A connection that is not yet admitted gets two messages of at most 64 bytes, which is what the
  handshake needs. It had the full rate before.
- A room takes 8 right claims at once and one more for every 5 seconds, then answers 429. A
  stolen room key could fill the memory and the log of the relay.
- A steady clock that fails closes and refuses. Before, a used challenge could be forgotten early
  and a silent link could stand for ever.
- A socket or a log that calls the core from inside a call could give a room to a second process
  without takeover. Now it waits its turn.
- `stop()` cuts every socket and leaves no timer.
- Two browsers with many connections could bring down a third with a single large one. All
  connections of one knock now count together. It takes at least 8 other knocks to do it now,
  and the service enrols at most eight browsers in all.
- What was read before a pause took effect has a limit, and what comes after the end of a
  connection still counts.
- The test on the imports reads the files with the compiler's parser. It also compares the scripts
  of the package, so none can run when it is installed.

Checked: 82 tests in four files, all with a clock that is moved by hand. They run the 29
claims and the four sequences of the vectors against the real core, 4,556 requests with mixed
names, and each limit at its bound and beyond it. In a copy, 224 changes were made one at a
time. Nearly all take a protection out or weaken it. A test failed for 215. Of the other nine
one needs a timer that fires inside a call, and no test has that for the log. The rest stand
behind another check, change nothing or save work. The full root suite, with the stored state
of part 4 merged in, passed with all 1,491 tests, and `generate.py --check` found the same files.

Not run: any network, `ws`, a browser, a real proxy, a container. The memory of a relay under
load was not measured. The limits count bytes and were not compared with what the process uses.

Conditions for step 4:

- `accept` answers the upgrade in the same turn, or gives null. `ws` does so only without
  `verifyClient`. Test that first, on a real socket.
- Check the method, the key and the version of the WebSocket before `upgrade()`. `ws` refuses
  them by itself, and by then the claim is used up or the rate is spent.
- Always listen for `error` on a socket. Without a listener it ends the process.
- Give the core each line of `Sec-WebSocket-Protocol`, `x-agentrelay-claim` and `Origin` by
  itself, from `rawHeaders`.
- `perMessageDeflate: false`, and separate limits for browser and service. `maxPayload` is one byte
  above the relay's own limit, 33,814 and 65,541. So the relay decides, and the code is 4102 or
  4001 and not the 1009 of the library.
- Test on a real socket that after `pause()` no more messages come than those that were read
  already. The limit for what one browser has waiting rests on that.
- Pings never reach the core, so no rate counts them. Step 4 has to bound them itself.
- A browser that was closed can go on sending for up to 30 seconds, within its rate.
- `left` runs when the bytes have left, and `closed` when the socket has ended, also after an error.
- A refusal has no body. `Host`, target and method come before the core.
- The steady clock and the generator are those of the system. `stop()` is called at the end. No
  socket outlives it, so its close codes may not arrive.

Conditions for step 5:

- The service imports `relay/src/wire.ts` and nothing else of the relay.
- It sends its knocks right after it has the room. For a browser that is taken off the list it sends
  the goodbye, then `close` for each of its numbers, and then the new list. Without `close` the
  goodbye has 5 seconds and not 30.
- When a browser has its four places taken, a silent tab is closed for a fifth connection only
  after message 3 and H4. The service sends `close` for the old one, then `admit` for the new one.
- An `open` with a digest that was just removed is no fault. The service refuses it.
- It sends `admit` inside `arrived`, before the welcome. A browser answers the welcome at once, and
  the relay would close it for a third message before `admit`.
- After 429 it asks for a new challenge after its usual wait. Repeated 429 without many claims
  of its own suggests a stolen room key, and the operator is told.
- Two source tests stop this step on purpose: the ban on importing `relay/src`, and `mayName` in
  `ar11-remote-state.test.ts`. Both are changed deliberately.
- It beats every 20 seconds and ends the link after 60 seconds of silence.
- It ignores numbers that have ended, within the bounds of the design, and refuses an `open` that
  does not grow by one.

Next permitted step: the merge of this one into the epic. Step 4 also waits for the review of `attach`.

## 2026-12-25 · AR11.4 steps 1 and 2: the stored state, and proving the operator

Scope: the first two steps of #49, for `epic/ar11`. Step 1 was merged with #136 without an
entry here, so this one covers both. Step 2 is on `feat/ar11-49-step2-proofs`. Nothing in the
product imports `src/dashboard/remote/`, and a test reads the sources to keep it so.

Step 1, the stored state:

- Three new tables hold the mode, the enrolled browsers and a log of 200 events. The secrets
  are numbered entries in the credential store, and the numbers only rise.
- Each browser has a seal that ties its row to the secret of the running period of access,
  and a second one that a revoke does not end. An edited row can take trust away and never
  add it. An old row is another matter, see step 2.
- A small permit file has to be there before remote access starts. A revoke destroys the
  permit, writes the database and deletes the access secret. While access is on, one of the
  three is enough to keep every browser out after a restart.
- `guard.ts` has the rule for every wait: look again afterwards, and a revoke, a removal, a
  lock or "off" wins over what began before it.

A security review and a second one by Gemini read step 1. Their findings were fixed, except
one of Gemini's that does not apply to this program. The reviewer then ran 4,000 random
sequences and found no way in after an end that was told as saved. At the head of step 1 the
full root suite passed with 1,409 tests, 83 of them for that step.

Step 2, the proofs:

- `webauthn.ts` checks what a passkey answers, at its creation and at each proof, with
  `node:crypto` alone. It accepts ES256, Ed25519 and RS256 keys. What follows the data that
  belongs there is refused.
- `password.ts` has the rules for a new password, the slow hash (scrypt, 128 MiB) and what
  is stored. The database alone or the credential store alone gives nothing to guess against.
- `proofs.ts` has the requests. The service keeps the action from the moment it is asked for
  a proof, and only that object may run, once. A request lives for 120,000 ms by the wall
  clock and by the steady clock, and it is looked at again directly before the action.
- A wrong password is counted and saved before its hash is calculated. The fifth of all
  browsers together locks remote access until the operator lets browsers back in at the
  machine. A start that finds five tries locks too.
- A new password signs out every browser that used the old one. While access is off it
  suspends them, and no pin and no access secret is read for that.
- Every refusal gives the page the same sentence, the one of the host.

Two implementations made the test data. `tests/ar11-remote-passkeys.py` wrote fixed answers
of a passkey, good and bad, and the test kit has a model of an authenticator of its own. The
values for scrypt and the challenge come from Python too.

A security review and Gemini then read step 2. The review found one fault that had to go before
the merge: after a new password, an old row of a browser, put back into the database, signed it
in again. What changed after the two:

- The seal of a browser with a password also covers the number of the password. When the entry
  of the password is missing in the credential store, those browsers are suspended, and the
  suspension also takes away their proof.
- The fifth wrong try locks and is logged also when its connection has gone, the hash fails or
  the database cannot be written. A right password whose connection has gone costs no try.
- One password of a browser waits for its hash at a time, and five of all browsers. A new
  password that the operator sets goes before them.
- A removal is stored before anyone is told of it. When ending a session fails, the log says so.
- A request and its proof end with the session of their channel.
- Nobody with a password comes back while none is set.
- A name that stands twice in the client data is refused, and so is CBOR that is not in its
  shortest form. The two flags without a meaning are accepted now, as the standard asks.
- A counter that went back is logged once until the next good proof.

One limit stays: someone who can write to the database can undo a sign-out with an old row. For
a lost device the operator uses "Remove", which deletes the secret of that browser.

In copies of the built files, 234 protections of step 2 were taken out or weakened, one at a
time. A test failed for 220, and for three more after tests were added. Each of the other
eleven has a second check behind it, such as two limits of one length, or a missing pin where a
suspended browser is looked at. The report of the step names them.

Root typecheck passed. The full root suite ran once: 1,569 of 1,570 tests passed, and one was
stopped at its limit of 60 seconds. It is a test of AR12 that is known to do so when the disk is
slow ("a chat can answer his text also days later"). Its file alone passed with all 43 tests.
Step 2 had 78 tests in three files then, and has 79 now. The dashboard was not touched and its tests were not run.

Not run: a real passkey, any browser, the real credential store, Windows, a power cut. The
changes after the review have had no review of their own. The owner has not tried the passkey
prompt on an iPhone. If connections break while it is open, about 40 lines of step 2 change.

Owed by later steps of #49:

- Step 3: the 30 days of a sign-in, sessions, and ending them when `onLost` names a browser.
  It joins the proofs to the frames of the channel.
- Step 4a: enrolment. The passkey's creation check is here, but nothing calls it yet.
- Step 4b: the changed page address, the sync of the folder after an end or a removal, a way
  back from damaged numbers, a permit with a second name, and a second revoke that reads the
  stored mode.
- Step 7: the full credential store for a service without pairing.

Next permitted step: a look at the changes after the review, then step 3.

## 2026-12-25 · AR11.3 step 4a: the relay as its own app

Scope: the first half of step 4 of #48, on `feat/ar11-step4a-relay-app` for `epic/ar11`. The relay
is now a program that listens. Nothing in the product starts it or connects to it. The
other half, the relay inside an existing app, waits for the owner and is not begun.

- `server.ts` is an HTTP server around the core of step 3. It gives the answers of the
  [protocol document](ar11/channel.md): the challenge, `/health`, the page, the upgrade on `/` and
  the refusals. All answers leave through one function that writes to the bare socket. Each connection
  gets one answer and ends, or becomes a WebSocket.
- `websocket.ts` joins the core to `ws`, the one dependency, at the version of the root. A frame that the
  library refuses goes to the core as a wrong message. So the close code is 4102 or 4001 and never the
  1009 or 1002 of the library.
- `page.ts` reads the built page into memory at the start and serves it by exact path. `config.ts` reads
  the settings, `main.ts` is the program, and `prepare.ts` makes a folder for a static host.
- `index.ts` is now the public interface with `createRelay`. The core moved to `core.ts`. It counts
  the refusals of the server too, so there is one log.
- The document has a new section, "The relay as its own app", with the limits.

The first test was whether `ws` answers an upgrade in the same turn, on a real socket. It does. After
`pause()` at most 65,536 more bytes came, which is one read of the socket.

Taken for now, where document and design left it open:

- No limit for each address, as the design decided. The bound is 256 connections in all that are no
  WebSocket, and one more closes an old one. So the relay never needs the address of a client.
- With a proxy, everything without `X-Forwarded-Proto: https` or `wss` is sent on to https, also a
  request without that header.
- A target that names a host gets 421. An upgrade without a right key or version, or with a body, gets 400.
- Each connection ends after its answer. The design had 5 seconds of idle time.

Checked before the reviews: 42 tests are new, in three files. They use real sockets on loopback with a free port. Some
start the built `main.js` and `prepare.js` with an environment of their own. In a copy, 124 changes were made one at a time, and nearly all take a protection out or weaken it. A test
failed for 114. The other ten have no test of their own:

- Node's time for a whole request and for an idle connection never run out, because each request is
  answered after its headers and each connection ends then.
- Four stand behind another check: the options are read again by the core, a socket that `ws` has given
  up is destroyed already, the library's limit for waiting pongs comes after the relay's own for pings,
  and the core ignores a report of a socket that has ended.
- One byte less for the library's limit of a message gives the same close code.
- Three are for errors that no test brought about: one of the HTTP server while it listens, one of the
  WebSocket server, and an exception while a request is decided. The last has a test since the reviews.

Not run: the container file, a real host, a proxy, TLS, a browser. The tests use a small
made-up page. A real build was only read into memory and not shown. The memory of the relay under load was not measured.

Conditions for step 4b, if the owner wants it:

- `answer()` in `server.ts` already takes a bare socket. The checks before it read only the request.
- `/health` belongs to the relay as its own app and must not go along.

### What the reviews changed

A security review and a read by Gemini followed. The review said "ready with notes", with the first point
below as the one condition for the merge.

- **One room key could fill the whole relay.** The 3,840 WebSockets were one pot, and connections that were
  ending counted for no room. Now a room has at most 240 connections of browsers, with those that are
  ending or have another channel version. One more gets 503. This closes a gap of step 3.
- An upgrade must be HTTP/1.1. Versions 1.0 and 2.0 got a 101 before.
- A browser that offers the workspace id as its knock gets 403 from the core. Before, `ws` refused it with
  an HTML answer of its own. A listener in `websocket.ts` now keeps `ws` from writing any answer.
- `main.ts` reads the limit of open files at the start and refuses less than 4,500. With too few files the
  system drops connections before the relay hears of them. If the number cannot be read, one line says so
  and the relay starts. The owner still looks at this one, as at the missing limit for each address and the
  strict reading of `X-Forwarded-Proto`.
- `listen()` fails after `stop()`, and `stop()` ends a `listen()` that is under way.
- A flood of silent connections no longer cuts a page on its way. The oldest connection without an answer
  goes first. When more than 128 have an answer on its way, the oldest of those goes. The reviews wanted
  the first half alone. Measured with 255 answers that nobody read and a silent connection every 20 ms,
  none of 20 late requests for a challenge got through that way. With the second half all 20 did.
- WebSockets are counted in a set of their own. Two guards for sockets that have closed already were
  added, though no run ever showed a need for them.
- The sizes of the page's files are added up before any is read. Only files directly in `assets/` may be
  cached for long, because only those get their names from the build.
- `plain` is refused for a name that is not of this computer also when the page lies elsewhere.
- The README names what a proxy must do, what is lost without the headers of the page, the open files and
  BuildKit. The document says how the 24,576 bytes of a request are counted: that many are too much
  already, and the `: ` and line ends do not count.
- "No key can be taken out of the browser's end" in `ar11-ends.test.ts` failed in a folder with `07` in its
  name, because it searched the stack. It now looks at every property of the error but the stack.

Checked after the merge of `epic/ar11` at 4fd3783: both typechecks are clean and `generate.py --check` found
the same files. The three app files now have 54 tests. In a copy, 50 changes took out or weakened what this
round added. A test fails for 48. The other two are the guards. The full root suite ran once: 1,624 of 1,627
passed, with all of `ar11`. Three tests of AR12 that wait for late answers (two in `ar12-own.test.ts`, one in
`ar12-text-wait.test.ts`) hit their time limits of 60 and 90 seconds while the disk was busy with other
work. No assertion failed. With its file alone the third passed. The first two hit the limit again with their
file, and passed when only the two ran, in 19 and 2 seconds. This step changes nothing that they use.

A check of this round by the same reviewer said "ready" and confirmed which connection is cut. It planted 44
faults, and five were not caught. Tests were added for four: a browser that leaves by itself gives its
connection back to the 240 of its room, a full room takes nothing from the rate of a knock, an answer that
is cut is gone at once, and a setting named `AGENTRELAY_RELAY_NAMEX` is refused. The fifth changes nothing
that can be seen: a connection that was cut already would be listed as leaving for a moment.

Left without a test of their own: the 30 seconds of a goodbye on a real socket, which the core's tests
check with a clock moved by hand, and the two guards above.

### For later steps

From the review, for step 5, the service's link:

1. Send the request for the challenge in the same moment as the connection opens, and never open a
   connection ahead of time.
2. Fetch the challenge again after 503, 408 or an end without an answer. Wait a random time that grows. A
   401 needs a new challenge, a 429 at least 5 seconds.
3. Never list the digest of the workspace id as a knock.
4. Keep reading from the link while work is slow. A stall of about 4 seconds with a busy browser can end
   that browser.
5. Send `close` for each browser before the new list of knocks.
6. Send no body and no more than ten pings.

7. Answer a 503 on a claim by waiting, as for a flood.
8. Do not take over the own room again and again: 8 claims at once, then one each 5 seconds.
9. Close dead browsers early, because those that are ending count for the 240 of the room.

Its upgrade request has no `Content-Length` either, and it sends one frame for each message.

From the review, for step 6, the browser's side:

1. Treat 4103, 1006 and an end without a code alike: connect again, with a growing random wait. Decide
   nothing by a code.
2. Bound what is sent and not yet answered to 262,144 bytes.
3. Compress the page once at the start, and prove that it arrives at 100 kbit/s. Its largest file has about
   900 KB, and an answer has 30 seconds.
4. With it, cut connections without an answer before answered ones. This is done here already, so only the
   compressed page is left.
5. Read nothing but the two tags, and check them again in the page.
6. A 503 can now also mean that the room has 240 connections. Wait and try again.

The policy of the page allows a connection to the relay's WebSocket and to nothing else, so also not to the
page's own origin over http. For tests on this computer `createRelay` has the option `plain`, with http and
ws. The name then needs the port, so the test chooses the port before it starts the relay.

Conditions for step 8:

- Measure the memory with `ws`. One connection can also hold a message that is not yet complete, which
  no count of the core sees. It is at most 65,541 bytes in at most 1,024 parts.
- Try the container file, a proxy with TLS, and a real host.

Next permitted step: the merge of this one into the epic.

## 2026-12-25 · AR11.4 step 3: the sign-in

Scope: the third step of #49, on `feat/ar11-49-step3-sign-in`, for `epic/ar11`. Nothing in the
product calls it. The test that reads the sources now names `browsers.ts` as the one file of
`src/dashboard/remote/` that is given the door of the host.

- `standing.ts` says whether a browser is signed in: 30 days from its last good proof, by the
  wall clock and by the steady clock. Using the browser adds nothing. It is asked anew each time
  and never concluded from a session that is still there.
- `browsers.ts` has the connections. A signed-in browser has one session for all its pages. A
  locked page has none, so nothing leads from it to a view. A good proof begins the session and
  the same connection goes on to the door. Any later proof, also one for an action, moves the
  end of the session.
- The door's rule for actions is the one of `proofs.ts` itself, without anything in between.
- `waiting.ts` has the one list of what may come before the first view, compared by a test with
  the list of the channel. A locked page may ask for a sign-in, prove it and revoke all access.
  It lasts ten minutes.
- `wrapper.ts` stands between the door and a connection. So a page hears why it ended, and the
  page that asks for a sign-out or a revoke can still get its answer.
- When the state loses a browser, its session, pages and open requests end in that turn. A stop
  ends the sessions first, because the state tells nobody of a stop.
- The first message on each connection says the state, the end of the sign-in and the epoch.

Two changes in the state. A proof also counts as the last use. Otherwise a clock that was set back
would ask for one proof after another. And the log keeps the five newest entries of a kind for
each browser, when a browser can cause that kind from far away. Those entries have places of their
own, so they push out no lock, revoke or removal. The same bound holds in memory while the
database fails.

A right password that is not looked at, because another one of that browser waits or five wait
already, gets the same refusal as a wrong one. The page cannot tell the two apart. Step 6 has
to choose its words for that.

A security review and Gemini then read step 3. The review also ran 5,000 random sequences against
a model of its own. It found no way to a session, a view or an action that the rules do not
allow, and no session that outlived an end of access. What changed after the two:

- A page that ends under its first message, because its line broke or too much waits on it, gets
  no session, no place at the door and no other timer. Before, four such lines could take the
  places of a browser until its session ended. When the door or the first view throws, the
  session that was begun for this page ends too.
- "Revoke all" from a page whose 30 days have just ended is handed on. Before, the page only
  heard `expired`. The session ends in the same turn all the same.
- Four pages that end because their time is over make room for the next one in that turn.
- A browser has eight lines at most, those that are ending included. `channel.md` has the same
  number for one knock, but a hostile relay need not keep to it.
- A clock that gives no whole number stores no time. A row with such a time could not be read
  again, so remote access stayed closed after a restart. The clock of the computer gives none.
- Five tests claimed more than they checked. The one for a restart now starts the service again.

The clocks stay as they are, and this is what they do. The last use is written at most once a
minute, and an open page sends a text every 20 seconds. So while a browser is in use, its clock
can go back by up to about six minutes and twenty seconds over a restart without being noticed.
For a browser that nobody used, it is as long as it was not used. While the service runs, the
steady clock ends the 30 days also when the other one is set back. It may stand still while the
computer sleeps, and then the wall clock is the half of the rule that counts that time. Nobody has
tried a sleep. The owner has not seen this yet.

In copies of the built files, 160 protections were taken out or weakened, one at a time, 19 of
them new after the reviews. A test that runs the code fails for 137, all 19 included. One more is
caught by the tests that read the sources. The remaining 22 have a second check behind them,
only free memory, or cannot be reached. The report of the step names them.

Root typecheck passed. With `epic/ar11` merged, the full root suite ran once and all 1,676 tests
passed, 455 of them for `ar11`. The two new test files of this step have 48 tests. The dashboard was
not touched and its tests were not run.

The reviewer then checked these changes and found nothing that had to change. Five small things went
in after it: a line that could be neither told nor cut is refused for every reason, a page that ends
in the turn after its good proof leaves no session, a stored time has the same upper bound as the
check at a start, and two tests ask for what they say. The 457 tests for `ar11` pass with them. The full
suite was not run again for this.

Not run: a browser, a real passkey, the real credential store, Windows, a sleep of the computer, and
a hostile relay, which does not exist before step 7.

Owed by later steps of #49:

- Part 3: the connection that `browsers.ts` is given. It starts the first view when it is that
  page's turn, and closes the old page before a new one takes its place.
- Step 4a: enrolment has its own way in and adds its messages to the list in `waiting.ts`. Its
  arrival also stops when the first message has ended the line, and gives back what it took when
  something throws. There are at most eight enrolled browsers, because there are eight places for
  sessions, and a session stays when the last page closes. A ninth would hear `busy` for up to 30
  days. `link_used_twice` has no browser, so five entries in the log stand for all strangers. If
  more must be seen, they have to be counted. An enrolment with a passkey stores the time of a
  proof. `standing` has to look at that row in the turn of the write, and at each later proof too,
  because the steady 30 days begin at the first look and not at the write. The time of the
  enrolment needs the check `wholeTime`.
- Step 4b: the answer to "Revoke all" from a page, for which there is a place now, and removal.
  The request can also come from a page whose sign-in has just ended, so it does not show that the
  browser is signed in. The answer can come after the line has ended, and a `say` that returns
  does not show that it was sent. The revoke needs a test with a page over its queue bound and
  one with a page that never reads. Each page may have one `revoke_all` at a time, because nothing
  limits the calls of a signed-in page today. `loosen()` is called in the call itself and before any
  wait, and not for a request that is refused. The time of a removal and the times of the log need
  the check `wholeTime` too.
- Step 6: the pages for a locked browser and for each reason that ends a page. The words for a
  refusal have to fit a wrong password and one that was not looked at. Only the time that the
  answer takes tells them apart.
- Step 7: the assembly gives `takeDoor` the relay door of the host without a wrapper, and a source
  test says so. The end of the 30 days needs a test over a sleep of the computer, or a word that
  nobody did one.
- Steps 7 and 8: the same ends of access against a hostile relay. Also lines that it holds back, while
  a browser connects again and gets no answer for the ninth.

Next permitted step: step 4a.

## 2026-12-25 · AR11.3 step 6: the page's side of the sealed channel

Scope: step 6 of #48, on `feat/ar11-step6-browser-side` for `epic/ar11`. A page that a relay serves now
connects through the sealed channel, shows the view and hands actions over. It needs the record of an
enrolment, which nothing makes before #49. The service's link to the relay is step 5.

- `remote/keys.ts` reads the record of the browser from IndexedDB. It writes nothing, makes no key and
  leaves no empty database behind. A record whose private key can be exported is refused.
- `remote/source.ts` is the live source over the channel. It has the start with its checks, connecting
  again, the bound of 262,144 bytes, taking an action back after 20 seconds (10 for a freeze and a
  pause), the states and all texts that the operator can read.
- `transport.ts` chooses it when the page has the tag of a relay. It is a file of its own in the build,
  and the local page does not load it.
- For the frames of #49 there is one listener. Without it such a frame ends the connection.
- The protocol document has a new section, "What the page does around the channel".

Found while building: a sealed goodbye that comes right before the socket closes was lost, because opening
a frame takes a moment. The page then waited up to 500 ms for it, and the fix round below removed the cause. An action that was being sealed while the
tab slept could leave late, so there is a last look at the clocks before a frame leaves.

The test of step 2 that nothing imports the two ends now allows `source.ts` and `keys.ts` to import the
browser's end. The service's end is still forbidden to every page.

The full root suite passed, 1,628 of 1,628, with 407 of `ar11`. The dashboard has 1,214 unit tests, 60 of them for this
step, and all passed. Nine browser tests passed in Playwright's headless Chromium 161, on the built page with
the relay's own policy. Both typechecks and the build are clean. An earlier full run found two mistakes of this step
against tests of the structure, a test kit in the page's folder and a field named like the door of the relay. Both
were changed in this step and the tests stayed. In that run one test of `ar12-own.test.ts` also failed after 112
seconds. It passed with its file alone and in the last run.

In a copy, 103 protections were taken out one by one. Tests catch 95. Tests were extended or added for ten of
these, and one is caught by a browser test alone. The other eight have a second protection or change nothing that can be seen.

Not run: Safari, Firefox, an iPhone, a real relay with this page, and a slow line.

### For later steps

1. The page has no state for "updating" and none for "waiting for the view". Both are "reconnecting" with
   the cause `view`, so the page offers no action while it updates. #50 decides what it shows.
2. The bar and the gate still have texts that say "on this computer" or name the terminal. They are the
   local page's.
3. After a sealed goodbye such as `locked` the source clears its view. The app keeps a copy of its own,
   which #49 has to cover.
4. A dialog adds a style to the page that the policy stops. The relay's page showed it, and the local
   service has the same rule for styles. The dialog works. The style should keep the page behind from scrolling, and whether it now scrolls was not tried.

### After the review

A security review said "ready with notes", with two changes before the merge. A second model read the code too. The
epic with the sign-in of #49 was merged into the branch first.

- What a listener, a watcher or the store throws no longer stops the next connection or the answers to open
  actions. A `reconnect()` in such a callback gives one connection and no longer two.
- The page looks at its clocks at least every 5 seconds. After a sleep that only the wall clock saw, an old
  view was called live for up to a minute.
- The browser's end opens what has arrived before the socket closed and only then reports the end. Before, it
  dropped it, so a goodbye was lost. The builder of step 5 found the cause. The wait of 500 ms is gone. The
  service's end opens each frame when it arrives and does not have this fault.
- Attempts of one operation that overlap leave it in doubt until the service answers with 200. The name with and
  without `relay:` is the same operation.
- A freeze or a pause that was not sent always says to use the computer. A page that has stopped says so.
- "Try now" is hidden while the connection stands and only the view is missing or old. `Connection` has a new
  optional field for that, `connected`, which the bar and the gate read.
- The line for #49 takes only its kinds and never throws. A text that its listener took back no longer ends the
  connection 20 seconds later. Neither review had this one.
- A line that stalls counts as held only up to its last message.

Checked after that: both typechecks and the build are clean, the dashboard has 1,236 of 1,236 unit tests, 79 of them for the
page's side, and the nine browser tests passed. The full root suite ran once: 1,700 of 1,702. Two AR12 tests waited
too long, one in `ar12-machines-limits.test.ts` and one in `ar12-text-limits.test.ts`. No other assertion failed, and
both files passed alone, 25 of 25 and 29 of 29. In a copy, 56 faults were planted in what this round added. Tests catch 50.
The other six have a second guard, or change a moment of less than a millisecond.

Still open for the owner: whether the page should go on slowly after five slow views in place of stopping.

Next permitted step: the merge of this step into the epic.

## 2026-12-25 · AR11.3 step 5: the service's side of the link

Scope: step 5 of #48, on `feat/ar11-step5-service-link` for `epic/ar11`. The service can now hold a
connection to the relay and serve browsers over it. The shipped program does not do so, and has no
option for it.

- `src/dashboard/remote/link.ts` is the one connection to the relay: challenge, claim, the list of knocks,
  the beat, the way back after a loss and the bounds against a relay that keeps to no rule. It also decides
  whose turn it is to send.
- `src/dashboard/remote/index.ts` joins the link, the sealed channels of step 2 and the host's door. It checks
  that the knock and the proven key belong to the same browser, gives out four places for each browser,
  sends the beats until the door has started, and ends everything within two seconds of a stop.
- `assemble({ remote })` turns it on. Without the option the folder is not loaded.
- Of the 8 places for running actions one session has 2 at most. A freeze takes none of them: each session
  has 2 places of its own for freezes, with no common limit. Ending a freeze counts as any other action.
- The channel's end of step 2 now also tells how many messages wait and how many have left.

Who may come in is not decided here. `createRemote` is given `arrived`, and without it every browser is
refused. Enrolments are refused whatever is given. The sign-in of #49 is joined in a later step.

Stricter than the design, or not settled by it:

- An answer to a claim has 10 seconds. A goodbye behind a full window has 10 seconds too. After 429 the
  service waits at least 5 seconds.
- A changed list reaches the relay 2 seconds later at the most. In the service it holds at once.
- A service that was replaced waits 5, 10, 20, 40 and 60 minutes. It never asks for the place of another
  again until it is started anew. A 409 to a claim with takeover does not count as replaced.
- The bounds are in the [protocol document](ar11/channel.md), "What the service allows a relay".

A new test starts the built program as a child in every way that starts a service, with a file loaded
first that makes every program start, outgoing connection, UDP socket and DNS question throw. Each run must
show that the page and the sign-in work. Then no module of the remote folder may have been loaded, and nothing
may have been refused. An added connection, an added listener and a loaded remote module each fail it.

Four tests that read the sources changed on purpose, because they said that nothing uses these files yet. They
now name the files that may.

Checked: both typechecks are clean and `generate.py --check` found the same files. The step has 74 new tests
in four files. Real sockets are on loopback with a free port. In a copy, 162 changes took out or weakened
one protection each, and a test fails for 143. For the other 19 a second check stands behind the first, the
library or Node does the same by itself, or the change cannot be seen from outside.

The full root suite ran once: 1,700 of 1,702 passed. One failure was a new test of this step, over the goodbye
described below for step 6. The test now gives the browser's end time to open what has arrived, and its file
passed nine times in a row, four of them with ten busy processes beside it. The other was "a chat can answer
his text also days later" of AR12, which hit its limit of 60 seconds. Its file alone passed, 43 of 43. The
full suite was not run again after that change. All `ar11` tests were.

### What the reviews changed

The security review ran a hostile relay and the real one against this step and asked for two changes.

- One enrolled browser could end the link for all others in about a second: nine connections with 120 bad
  messages each pass 1,000 messages for browsers that are gone. **The bound is now 89,120 and departs from
  row 6 of E5 of the design, which has 1,000.** It is derived in the code from the relay's own limits, as twice
  the worst that 8 browsers can bring about. The attack is a test against the real relay.
- A freeze could get 429 when four other browsers hung, or when two actions of its own browser did. Hence
  the places for freezes above. The page at this computer is as before, and a test shows 8 at once.

Smaller: the 409 above. A session begun for a line that ended before it came in is given back. A stop that
runs out of time no longer logs a lost link. New tests cover the certificate and the TLS version of the second
connection, a new key for a known knock, and a proxy in the environment.

Checked after the merge of `epic/ar11` at abc5022: both typechecks are clean and `generate.py --check` found the
same files. Nine tests are new. In a copy, 33 changes took out or weakened what this round touched, and a
test fails for 31. The other two only keep memory from growing. The full root suite ran once: 1,780 of 1,785
passed, with all of `ar11`. The five others are tests of AR12 in four files that wait for something, and each
hit its time limit. The run took seven minutes, more than twice the one before it. One after another, the
four files passed, 84 of 84.

### For later steps

- Step 6: a browser hears `tabs` as its first text when four of its pages are open. It is let in for
  that goodbye alone.
- Step 6: the browser's end opens frames in later turns, and its `closed()` drops those that have arrived and
  are not open yet. So a sealed goodbye is lost when the socket closes right behind it, and the page sees a
  lost line. A test here failed once in the full suite because of it. Step 6 has to open what has arrived
  before it reports the close. This step does not change that file.
- Step 7: the tests' relay in memory and its browser are in `tests/ar11-link-kit.ts`.
- #49: `arrived` answers in the same turn. An answer that is a promise refuses the browser.

Next permitted step: the review of this one.

## 2026-12-25 · AR11.5 step 1: the rule for a remote browser

Scope: the first step of #50, on `feat/ar11-50-step1-rule`, for `epic/ar11`. The owner allowed 11.5
to be designed and built on that branch, and the brief says so now. Nothing in the program reaches
this code.

- `dashboard/src/shared/remote-role.ts` turns an action and a few facts into one of 61 moves. A
  table says what each move needs: 8 are free, 6 need one proof and 47 are only at the machine. A
  move that no decision of the owner names is at the machine.
- `src/dashboard/remote/role.ts` reads those facts from the store at each question and keeps none.
  A missing fact never makes a move free.
- `proofs.ts` asks the rule at `prove_begin` and again at the door. An action without a proof passes
  only when its move is free. A move that is free or at the machine gets no request for a proof.
- A handoff names no policy version. So its request keeps the one of `prove_begin`, and any change
  of a rule until the door ends the proof.
- `secret.ts` can mask a text as the service masks a message. A request with a hidden part can be
  rejected from afar and approved only at the machine.
- Every refusal keeps the one general sentence. The reasons are written and nothing sends them yet.

This takes away one of the four barriers of part 4: until now four actions passed, each with a proof.
Three stay. The start file passes nothing on, the door has no rule by default, and no stored setting
turns remote access on.

Two of the facts differ from the prototype of the design, because the page shows more than the newest
version of a task. The note beside a request can be older than that version, and a task without a
title is called by its id. The rule looks at both.

Checks on this revision: both typechecks pass, all 474 `ar11` tests, the full root suite with 1,719
tests and none skipped, and all 1,158 unit tests of the dashboard. 35 faults were planted one at a
time in copies of the built files, and the 16 new tests saw each of them.

Not run: a browser, a real passkey, the browser checks, Windows, and the rule in the assembled
program, because nothing joins them yet.

Until step 3 a resume with a proof still starts the chains again that a limit had stopped. Every
message stays at the machine until then.

Next permitted step: the security review of this revision.

## 2026-12-25 · AR11.5 step 1: the fixes after the review

Scope: the security review of `cd2bf70` and a second reading by another model, on the same branch,
after `epic/ar11` with steps 5 and 6 of part 3 was merged into it.

- An approval page names who asks and who gets the task. A name can look like a token, and then it is
  masked from afar. Such a request is now approved only at the machine, as with a hidden text.
- A builder whose computer is frozen counts as stopped, so handing its work on needs a proof. The
  service forgets that freeze when the link to the computer ends. So a computer that is not linked
  counts as "not known", and that needs a proof too.
- `prove_begin` always keeps the policy version of that moment. It refuses an action that names
  another version of the rules or of the task, also one that does not exist yet. A task that changed
  after the proof is refused at the door.
- New tests also cover a machine without trust in the view, a result report after an older note with a
  secret, a session of tier C that ends between the prompt and the door, and a shared file that would
  hand the rule on.
- `AGENTS.md` and the roadmap say that part 5 is open as well.

A rule or a task that changes after the proof now gives the general sentence. Before, the action layer
could say that the rules had changed.

Checks: both typechecks pass, all 561 `ar11` tests and all 1,806 tests of the full root suite, none
skipped. In the run of the dashboard's unit tests 1,235 of 1,236 passed. The one that failed,
"a live page never loads the preview", found an empty page after its limit of three seconds. Its file
alone passes in 1.4 seconds, and no page loads the rule yet. 59 planted faults were each caught, one of
them only after an assertion was added. Not run: a browser, a real passkey, the browser checks, Windows.

The view has no field for a frozen computer yet, so the page calls such a handoff free and the service
refuses it. Step 2 adds the field.

Next permitted step: a look at these fixes, then step 2.

## 2026-12-25 · AR11.4 step 4a: enrolling a remote browser, on the service's side

Scope: the first half of the fourth step of #49, on `feat/ar11-49-step4a-enrolment`, for
`epic/ar11`. It is the service's side only. The local route and the screens are step 5, the page is
step 6, and the handshake of an enrolment is step 7. Nothing in the product calls it.

- `enrol-link.ts` has what is shown and compared: the one-time link, the two values that both ends
  derive from its secret, the fingerprint, and the rules for a name.
- `enrol.ts` has the enrolment itself. The computer makes a link, which lives five minutes until a
  browser uses it. The first key that completes a handshake with it owns it, and has five minutes
  more. A new link, a closed dialog and 90 seconds without a look at it end it. It is only in memory.
- The browser makes a passkey and uses it once, or chooses the password. Then its key and its passkey
  are fixed, and only then does the computer show three of the five groups of the fingerprint. The
  operator types the other two. The third wrong try ends the enrolment.
- Only that confirmation makes a row. `state.ts` writes the browser's secret to the credential store,
  looks again, and stores the row with both seals in one transaction. A browser that is replaced ends
  in the same transaction. Whatever fails or happens meanwhile, nothing is added and nothing is left.
- An enrolment gives no session, no view and no action. A browser with a passkey is signed in when it
  connects afterwards, because the first use of the passkey counts as its first proof. Its 30 days
  count from that use. One with the password starts on the locked page.
- There are at most eight enrolled browsers, suspended ones included. The ninth is refused before
  there is a link. No browser is enrolled for the password while none can be used.
- A second key with the right secret ends the enrolment for both. The log gets one entry for each such
  link and keeps five. The number since the start is counted beside it.
- A revoke, a lock, "off" and every other change of the state end an enrolment in the same turn, and
  the browser is told. For this `guard.ts` tells whoever asked that something changed.

Changed in the earlier steps: `waiting.ts` has the three messages of an enrolment in its one list, and
no enrolled browser may send them. The state now calls `onProven` in the turn in which it stores a
proof, and `browsers.ts` looks at the sign-in there. So the steady 30 days begin with the write also
when the page is gone by then. This was open from step 3.

Taken for now, where the design left it open:

- The operator can confirm only while the browser is connected. A phone that slept connects again and
  the enrolment goes on.
- Every wrong answer of a browser ends the enrolment. A message of another kind ends only the connection.
- The first key that completes the handshake keeps the link, also when its line breaks under the first
  message.
- The code to type instead of a link is not built. The design recommends "not now", and the owner has
  not answered.

In copies of the built files, 135 protections were taken out or weakened, one at a time. A test fails for
123. The other 12 have a second check behind them or only save work or memory.

Root typecheck passed. The full root suite ran twice. In the first run 1,716 of 1,717 tests passed. The
other one holds that only the two ends of the channel import `seal.ts`, and `enrol-link.ts` did. It now
derives the two public keys itself, and in the second run all 1,717 passed, 496 of them for `ar11`. The
two new test files have 39 tests. The dashboard was not touched and its tests were not run.

Not run: a browser, a real passkey, a phone, the real credential store, Windows, and a hostile relay. The
test on the real channel uses the handshake of an enrolled browser, because that of an enrolment
does not exist yet.

Owed by later steps of #49:

- Step 4b: `revoke` and `remove` need nothing for an enrolment. A changed page address has to call
  `guard.rise()`, which ends one. The time of a removal still needs the check `wholeTime`, also when it
  comes from a replacement.
- Step 5: the local route calls `start`, `show`, `confirm` and `cancel`. It asks `show` once a second and
  shows the link only from the answer of `start`.
- Step 6: the page counts 120 seconds for each question and connects again when they are over. A late
  answer ends the enrolment. It shows its fingerprint only after `enrol_wait`.
- Step 7: the handshake with the key that `meet` gives, the list of knocks from `digests` and the state,
  and `enrolments.stop()` before `browsers.stop()`. Whoever makes the state joins `onLost` and `onProven`.
- Step 9: the messages, the two labels, the fingerprint and the form of the link belong in the protocol.

A security review said "ready with notes", and another model read the code too. What changed after them:

- What a watcher of `guard.ts` throws no longer stops a revoke, a lock, a removal, a sign-out, "off" or a
  stop. It cannot happen with the one watcher that there is. The log gets `watcher_failed`, without the
  words of the error, with the next write or at the stop.
- While a row of the database is damaged, access is closed until the operator revokes, switches off or
  starts over. Renaming a browser opened it again at the next start, and so did a removal. Both now
  answer `damaged`. The removal was a gap of step 2.
- A name needs a letter, a digit or a picture. Seven characters that show nothing are refused, and so are
  a mark without a letter and more than three marks in a row. A name with letters of another script that
  look the same is still possible.
- A time that is none is refused before anything is written. The key of the handshake is cleared when an
  enrolment ends. A comment says that a removed key or passkey is refused until 50 more were removed.
- An enrolment that ends during the first message of a second connection now tells the first one.
- `channel.md` says that `enrol_done` and `enrol_refused` are the goodbye of an enrolment.
- Tests hold that neither the five minutes nor the three tries begin anew with a connection. Two weak
  tests were repaired, and cases that nobody had tested were added.

The fault runs were repeated with these changes. Of the first 135 faults 129 still fit the code, and tests
catch 117 of them. The same 12 as before are left. Of 47 new ones 45 are caught. One of the other two saves
a needless write, and the second is the clearing of the key, which no test can see.

With `epic/ar11` merged, both typechecks passed and the full root suite passed with 1,750 tests. After it
one test of the stored state was made stricter, and the 505 tests for `ar11` passed again.

A check of these changes found one more gap. A damaged row that was found after a revoke, a lock or "off"
left only starting over, because a second revoke or "off" wrote nothing. Now each of them lifts the lock in
every mode, and access stays closed. An "i" or a "j" with one more dot counts as the plain letter when two
names are compared. Two protections of this round that had no test have one. Seven faults were planted in
what changed, and a test fails for each.

With `epic/ar11` merged again, now with the service's side of the link and the rule for a remote browser,
both typechecks passed, the full root suite passed with 1,856 tests, 611 of them for `ar11`, and the
dashboard's 1,236 unit tests passed.

Next permitted step: step 4b.

## 2026-12-25 · AR11.3 step 7: the attack kit

Scope: step 7 of #48, on `feat/ar11-step7-attack-kit` for `epic/ar11`. Tests only. No product file changed.

`tests/ar11-attack-kit.ts` puts a relay that keeps to no rule between the two real ends: `createRemote` with
the door of the host, and `openRemote` of the page. It can hold, change, repeat, swap, drop and invent
messages. Its lines have a speed. The service, the relay and each page have clocks of their own, which move
apart when a test says so. The kit also writes down each pair of key and number that this process seals
with, at both ends, and a pair that comes twice fails the test. It uses the kits of steps 2 and 5, each of
which got a few lines for it. It is not the real relay.

- `ar11-attack-frames.test.ts`: what the relay can read, and messages that are changed, repeated, reordered,
  dropped or invented.
- `ar11-attack-time.test.ts`: delay to the millisecond, computers that sleep, the time before a view, actions
  that hang, and what arrives right before a close.
- `ar11-attack-lines.test.ts`: slow lines, a busy workspace, tabs that ask too much, and a relay that does
  not read.
- `ar11-attack-relay.test.ts`: strangers, a stolen knock, restarts and a second service, against the real relay.
- `dashboard/e2e/relay/remote.live.ts`: the built page in Chromium through the real relay. `e2e/remote.config.ts`
  finds it without a change.
- Five cases in `source.test.ts` for rules of the page that no test covered.

No fault was found in the product. What the tests showed beside that:

- A view of 1 MiB that the page asked for comes through 70 kbit/s and not through 68. An update carries the
  `seen` of the moment it was queued, which can be 20 seconds old, so it has only about 100 seconds left.
  Right before a beat of the service it comes through 100 kbit/s and not through 80, and is then there with
  the next connection. So the design is right that 80 can fail. The line of the kit counts the bytes of the
  messages alone, and a real one needs somewhat more.
- The page stops after five slow views only when its own clock ends the attempts. The service gives a silent
  page up after 60 seconds too. A relay that drops the view and passes that close on keeps the page trying, with
  its usual waits. This is as the protocol document says.
- 32 pages with 2 MiB each are exactly 64 MiB, so the bound for all pages together is never reached before
  the bound for one.
- A relay that pings and reads no answer is let go because the `ws` library limits the answers that wait. The
  service does not set that limit itself, and the document does not name it.

Checked: the three typechecks are clean and `generate.py --check` found the same files. The dashboard tests
under `src/live` passed, 142 of 142, and the browser tests, 10 of 10. The full root suite ran once: 1,893 of
1,893. The four new files take about 5 seconds together, the browser test about 4. In copies, 55 changes took
out one protection each, and a test of this step fails for 52. The other three are the page's own check of the
age of an arriving frame, the bound for all pages above, and the relay's turns between browsers. Older tests
have all three: for the age they are `ends` "of several faults in a frame the first check decides" and
`ends-vectors` "the browser's end follows the sequences". The review showed that its loss can be seen from
outside: set a wall clock back an hour, seal a frame, and set the clock forward again. After the full run a few
unused lines of the kit were removed, and the four files and the root typecheck ran again.

Not tested here: attached to another app (step 4b), enrolments, which the service refuses until part 4 is
joined, and the cost of memory in bytes, which is step 8.

After the reviews: the security review and the second read by another model found no fault in the product.
They found tests that proved less than their names say, and two wrong sentences in this entry, which are
corrected above. Again only tests and text changed.

- The kit gave messages to connections from before a restart of the relay. Eight tabs are now back with at
  most three connections each.
- The relay that lets one message through each 59 seconds now delivers it. Before, no message reached a page.
- New cases: an update right before a beat on a slow line, the end of a large view just after 120 seconds, a
  service that makes a right message 2 from all that is public, what the relay kept at the moment a page wakes,
  a seal that fails, and an answer that the relay keeps past the limit.
- Stricter: a frame that goes back to its sender has the number that is due, an invented browser is closed at
  once and not after ten seconds, the statuses of the relay are exact, and the look at the disk covers
  `fs.promises` too.

In copies, 21 changes each put back a fault that a corrected or new test names, 19 of them in built product
code and two in the kit. For each a test failed by an assertion, and time limits were not counted.

Checked again, on the merge with the epic: three typechecks, `ar11-*` 731 of 731, `src/live` 142 of 142, the
browser tests 10 of 10, and the full root suite once, 1,976 of 1,976. Each of the four files ran five times
without a failure.

The browser tests need `PLAYWRIGHT_BROWSERS_PATH` set to the folder that holds the project's browser. Without it
all ten fail.

Next permitted step: the pull request to `epic/ar11`. A limit of our own for the answers that wait on a relay
that pings (`maxPendingAutoPongs`) is a product change and a step of its own.

Later the same day, `feat/ar11-link-pongs`: `link.ts` now sets that limit itself, to the relay's own 10 in place of
the library's 60, `channel.md` names it, and a test holds the tenth and the eleventh ping.

## 2026-12-25 · AR11.5 step 2: what a remote browser gets

Scope: section E of the design of #50, on `feat/ar11-50-step2-sent`, for `epic/ar11`. Nothing in the
program turns remote access on.

- `dashboard/src/shared/remote-view.ts` lists every field of the view, of a history entry and of the
  answer of an action. Each is sent, masked, sent as it is or left out. A field that is added to
  the contract without a decision stops the build, also inside an object or a list.
- Free texts are masked, a confirmed message among them. Full paths are left out. Of a folder only
  the last name is sent.
- The door of the relay applies this to the snapshot, the deltas, the history pages and the answers.
  The deltas lead from one masked view to the next. The page at this computer gets the same bytes as
  before.
- A history query with the field `search` is refused from afar, also when it is blank. Its hits
  would tell what the mask hides.
- A text that is too long for the view is never cut inside something that looks like a secret. This
  is the one change that the page at this computer can see.
- A refused action hears whether it is only at the machine or needs a proof. When a rule or the task
  changed after the page had asked for a proof, it hears that something changed. At the door that needs
  the real proof. Before it, the number of the open request is enough. Everything else gets the general
  sentence.
- The view tells the remote page what each move needs, and has a field for a frozen computer. Nothing
  fills that field yet, so handing work on from another computer asks for a proof.

The mask knows shapes. It does not stop somebody who can write to an agent from asking it to spell a
secret in another way.

Checks: both typechecks pass, all 577 `ar11` tests, and all 1,236 unit tests of the dashboard. The full
root suite passed 1,821 of 1,822 tests, none skipped. The other one, "one message of his pays for one
call only, also when others stand before it" of AR12, waited too long for an answer while the computer
was busy. Its file alone passed, 20 of 20. 83 faults were planted one at a time in copies, four of them
in the contract for the compiler, and 80 were caught. For the other three a second safeguard gives the
same result.

Not run: a browser, a real passkey, the browser checks, Windows, and the remote view in the assembled
program, because nothing joins them yet.

Next permitted step: the security review of this revision.

## 2026-12-25 · AR11.5 step 2: the fixes after the review

Scope: the security review of `25d222a` and a second reading by another model, on the same branch, after
`epic/ar11` with the enrolment and the attack kit was merged into it.

- A door of the relay cannot be taken any more without saying what is sent and what a refusal is told. The
  compiler asks for both. The door does too, and it looks for each part. Until now a door without them sent the view of the machine.
- What is sent also says whether the history may be searched. For a remote browser it says no, and only a
  plain yes allows it.
- An approval of a task that is not there gets the general sentence. Before, it was told that a part of the
  request is hidden.
- For the usual home folders no name is shown, because it is the one of the person. A home folder in
  another place still shows it.
- The comments and the entry above say when "something changed" needs the real proof and when the number of
  the open request is enough. The behaviour is the same.
- New tests: refused and unknown answers are masked at the door, and the four points above.

Checks: both typechecks pass, all 748 `ar11` tests, the full root suite with 1,993 tests and none skipped,
and all 1,241 unit tests of the dashboard. 93 faults were planted one at a time in copies, two of them for the
compiler. 90 were caught, and for the other three a second safeguard gives the same result.

The reviewer ran the ten browser tests at `32149de`: all passed, the one through the real relay too.

After one more merge of `epic/ar11` and the look at each part of what is sent: both typechecks pass, all 749
`ar11` tests and all 1,241 unit tests of the dashboard. Six more planted faults were each caught. The full root
suite was not run again on that revision.

Not run: a real passkey and Windows.

Still open: a folder name from a paired computer is cut at 200 characters before the mask, a text full of
`eyJ-` makes the mask slow, and the shared list of shapes misses some secrets.

Next permitted step: the merge into `epic/ar11`, then step 3 on top of it.

## 2026-12-25 · AR11.5 step 3: messages and resumes from a remote browser

Scope: the third step of #50, on `feat/ar11-50-step3-messages`, for `epic/ar11`. Step 2 is built at the
same time on another branch. Nothing in the shipped program turns remote access on.

- A message that the operator writes in a remote browser starts no stopped chain again. It gives no
  agent more messages, to other agents or to the operator, and wakes nobody past a wake limit. Within
  the limits it wakes a chat like any other message.
- A resume from a remote browser, of one agent or of everything, starts no stopped chain again. Messages
  that waited for the resume leave as before. At the machine messages and resumes do what they did.
- The service tells the two apart by the id of the action, which begins with `relay:` for a remote
  browser. The stored message keeps it, so this also holds after a restart. No table has changed.
- A plain message is free in the rule now. It stays at the machine when one of its readers is a chat on
  another computer, when nobody knows where a reader is, and for a role that no agent with a running
  working session holds.
- A role can move while a message waits for it. When it moves to a chat on the operator's other
  computer, the message ends as "unsupported" with the reason. It would arrive there as his own message and
  lift limits.
- `role.ts` reads from the store where an agent is. Before, its caller had to say it.

An agent that has written to the operator as often as it may cannot answer a message from a remote
browser. He has to write to an agent at the machine, resume one there or let the agents go on.

A message from afar can stand behind one that waits for the link to the other computer. Then it is
shown as waiting too, and ends when its turn comes. It never leaves.

Checks: both typechecks pass, all 573 `ar11` tests and all 1,236 unit tests of the dashboard. In the full
root suite 1,817 of 1,818 passed, none skipped. The one that failed, "at most 64 texts are open on one
machine, and the next ones wait here", reached its time limit. Its file alone passes, 25 of 25. After these runs only a comment
in `provider.ts` changed. 27 planted faults, one at a time in a copy of the built files, each made a test fail.

Not run: a browser, a real passkey, the browser checks, Windows, and the rule in the assembled program,
because nothing joins them yet.

The page does not know yet that a role whose holder has ended counts as held by nobody. It calls such a
message free, and the service refuses it. That line is in the part of the shared file that step 2 changes.

Next permitted step: the security review of this revision.

## 2026-12-25 · AR11.5 step 3: the fixes after the review

Scope: the review of `ab3110f` and a second reading by another model, on the same branch.

- Messages from a remote browser have places of their own: ten may wait for one agent, from all remote
  browsers together. Before, they shared the 50 places of the machine. Whoever held the phone could fill
  those without a proof, and then a message at the machine failed and woke nobody. Ten is the number that
  the operator's other computers have, because this is also the operator away from the machine.
- A freeze at the machine that the message service did not follow could start stopped chains when it was
  repeated after a resume from a remote browser. Now the chains stay stopped when the last freeze or
  resume came from there. They also stay stopped when the repeated action itself came from there, so
  a free repeat never finishes a resume of the machine.
- New tests use ids as the page makes them. They also cover an answer, a message that asks for a receipt,
  one with a task, one to a role at a wake limit, a group of three and a repeat without a receipt.

After a fault in the store, a resume at the machine can read "Resumed work" while the chains stay stopped,
because a repeat from a remote browser finished it. The page still shows those chains. A message at the
machine, a resume of one agent, a freeze and a resume, or "Let them go on" starts them.

A message that the operator wrote at the machine keeps its power to lift limits while it waits, also when
a resume from a remote browser lets it go. It is his own message, and that resume costs a proof.

Checks: both typechecks pass and all 577 `ar11` tests. 29 files on messages, chains, limits, waking and
other computers, run one at a time, pass with 612 of 612. In the run of the dashboard's unit tests 1,235
of 1,236 passed. The one that failed, "a change arrives as a delta, and a gap is closed with a fresh view",
did not find its text in time. Its file alone passes, 22 of 22, and no page has changed. 53 planted faults
were each caught, one of them only after a test was corrected. Not run after these fixes: the full root
suite. It follows once step 2 is merged. Also not run: a browser, a real passkey, the browser checks, Windows.

Next permitted step: merge step 2 into this branch, then the full root suite.

## 2026-12-25 · AR11.5 step 3: joined with step 2

Scope: `epic/ar11` at `f6bc222`, with step 2 and the enrolment of part 4, merged into the branch of step 3.

- A remote browser is told that messages are available. Those to another computer and those with a likely
  secret stay at the machine.
- The page now counts a role as held by nobody once the working session of its primary is over, as the
  service does. Before, it called a message to that role free and the service refused it.
- The tests of step 2 no longer say where an agent is, because `role.ts` reads it from the store.

Checks: both typechecks pass, all 765 `ar11` tests, all 1,241 unit tests of the dashboard and all 2,010 tests
of the full root suite, none skipped. Three planted faults in the new fact each failed an assertion. Not run:
a browser, a real passkey, the browser checks, Windows, and the rule in the assembled program.

Next permitted step: the review of the fixes to step 3.

## 2026-12-25 · Tests that ran out of time on a busy machine

Several tests of AR12 failed now and then on a busy Mac or on GitHub's Linux runner
and passed when run alone. Avi allowed a fix that changes tests only.

- **Most of the time went to the disk.** SQLite makes, syncs and deletes a journal file for
  every commit. With other agents at work a commit took 11 ms on average, and two of the tests
  make about 2,300 writes. Tests that run the assembled service in their own process, and those
  of the view, now keep the journal in memory, and syncing is off for their databases. The store
  is still a file. Tests that kill a service run it in another process, with the journal of the
  product.
- **A failure of the kind seen on the Linux runner had another cause.** A test moved
  both clocks three hours while a state was still unconfirmed. Its repeats used up what the
  other computer reads in a minute, and its clock then stood still. The time now passes at
  once there, and in four tests with the same steps.
- **Waits.** The common wait of the tests now ends only when this process also had its turns in
  that time, and for the usual 5 seconds it ends after 20 at the latest. Two tests let time pass
  after a fixed 100 or 200 ms, whether or not the service had the call. One now follows the
  call. The other, about the role prompt, lets time go on until the answer comes. Two tests of a
  locked store wait 50 ms for the lock, where the product waits 3 seconds. The test of the live
  page waits until the page has loaded its parts. A test of the Neon guest gave it two real
  seconds to live, and its provider could take longer to start. That test now ends the time
  itself. One wait for a program got 20 seconds, where it had 5, and a search on the page got
  10, where it had 1 or 3.
- **Two full root suites side by side, on one Mac.** Before, they took 335 seconds with 2
  failed tests each, and in a second round, with more running beside them, 896 seconds with
  19 and 22. After, three rounds in a row took 63 to 68 seconds, and every test passed in
  each suite.
- **Faults.** Each test whose steps changed failed with a fault in the rule that it guards.
  No test was removed or skipped, and no time limit of a test was raised.
- **A provider that outlives its guest.** When the time of a guest ends while its provider is
  still starting, nothing stops that provider. The old guest test ran into this once, and the
  whole suite hung until the provider was ended by hand. The code is unchanged.
- **Still open.** With four root suites and the dashboard suite at once, one or two tests
  failed in some of them. They depend on real limits of milliseconds or type through many pages.
- **Not run.** GitHub's Linux runner. The product commits with SQLite's default journal, and
  whether to change that is a question of its own.

## 2026-12-25 · AR11.5 step 3c: the operator's answers in the rule

Scope: what a remote browser may do, as Avi decided it for #50. The rule has 62 moves now: 22 are free, 11
need one proof and 29 stay at the machine. Before, these were 9, 6 and 46 of 61.

- Free: send a task to the builder, interrupt it, close it, end a working session earlier, lower a tier,
  tighten a role communication limit, and turn down each limit on wakes and writing. A limit that is
  only sent again with its present value counts as turned down.
- One proof: confirm a result, take back a hold, settle the outcome of stopped work, take away the trust in
  a paired computer, and let the agents go on that a limit has stopped.
- Whatever gives agents more stays at the machine. So does taking away a role communication limit of
  tier A or B, and confirming the result of a task that has a part hidden from a remote browser.
- "Let the agents go on" from a remote browser also lets the messages from there that wait at that moment
  wake their chats past a wake limit. A new table, `dash_let_go`, keeps which ones, in the same
  transaction as the action. A message written later waits as before, also when the action is repeated.
  The same action at the machine leaves these messages waiting.
- The hint for an agent that a limit has stopped says that the operator can let it go on from a remote
  browser too.

A message for a role that was let go also wakes the next holder of the role past its limit. It still
never leaves for the operator's other computer.

Checks: both typechecks pass, all 776 `ar11` tests, all 1,241 unit tests of the dashboard and all 2,021 tests
of the full root suite, none skipped. 47 files on messages, actions, chains, limits, waking and other
computers, run one at a time, pass with 828 of 828. 45 planted faults, one at a time in a copy of the built
files, were each caught by a failed assertion, three of them only after assertions were added.

Not run: a browser, a real passkey, the browser checks, Windows, and the rule in the assembled program,
because nothing joins it yet.

Next permitted step: the review of this revision.

## 2026-12-25 · AR11.5 step 3c: the fixes after the review

Scope: the security review of `4ffef49`, which found nothing that had to change before the merge, and a second
reading by another model. `epic/ar11` with the quick test store is merged into the branch.

- Settling a conflict is only at the machine when a part of the task is hidden from a remote browser. Before,
  one proof could let work go on under an instruction that the operator could not read there. The rule has
  63 moves now: 22 free, 11 with one proof and 30 at the machine.
- "Let the agents go on" from a remote browser says how many messages from there wait, as `waiting` in its
  body, and the proof covers that number. When more wait by then, it is refused as stale: no message is let
  go and no chain starts. A page that sends no number is told to load again. At the machine the action takes
  no such number.
- Its summary counts chats as well as messages, because one group message can wake several.
- A free earlier end of a working session never lands later than the end before. The rule and the action
  read the clock one after the other, and a few milliseconds could be gained.
- For a task that nobody knows, a refused check or settlement no longer says that a part of it is hidden.

The hint to a stopped agent says that the operator can let it go on from a remote browser. That is not true
until remote access is joined, and nothing at that place knows whether it is. The hint must not reach `main`
before that.

Checks: both typechecks pass, all 786 `ar11` tests, all 1,241 unit tests of the dashboard and all 2,031 tests
of the full root suite, none skipped. 25 files of AR4 and AR12 that touch actions, run one at a time, pass
with 411 of 411. 21 planted faults were each caught by a failed assertion, one of them only after a case
was added.

Not run: a browser, a real passkey, the browser checks, Windows, and the rule in the assembled program,
because nothing joins it yet.

Next permitted step: the review of these fixes.

## 2026-12-25 · AR11.4 step 4b: removal, revoke, return and the freeze

Built on `feat/ar11-49-step4b-revoke` from `epic/ar11`. It is the service's side only, and nothing in the
product calls it.

- `revoke.ts` answers "Revoke all" from a page, signed in or locked, without a proof. Access ends first, in
  one turn. Then the page hears whether that outlives a restart and whether work is frozen. It waits for
  the credential store only when the permit and the database both failed, and for eight seconds at most.
  Every other page hears only `revoked`. Two seconds after the answer the link to the relay may close.
- A request that was made before access was given back is answered and not carried out.
- `actions/freeze-all.ts` makes the one function that a revoke may use on the work. It can only freeze.
  Whether work is frozen is read from the state of the work, because a repeated action is confirmed also
  when work goes on again since.
- After the commit of an end, a removal, a sign-out or a new password the folder is synced once through
  Node. An end or a removal counts as saved in the database only if that worked. Where it did not, it is
  repeated each minute. On Windows, where a folder cannot be synced, the commit alone counts.
- A second revoke or lock reads the stored mode before it relies on the first one. If that is no end any
  more, it closes again in full. If it cannot be read, the answer is "not saved" and it is repeated.
- A permit that has a second name is only deleted, so the other file keeps its content.
- A damaged row of a browser: its secret is noted for deletion once the operator has answered.
- "Start over" also leads out of damaged numbers. All of them begin anew at the clock in milliseconds.
- `changeAddresses` changes the page's address. It ends everything under way, takes the permit and removes
  every browser. `setUp` still refuses a second call, and both refuse an address that no passkey can use.
- A clock that gives no time no longer makes a removal unreadable at the next start.

`letBackIn` and `letBackOne` refused a row with a wrong second seal already. The tests now also hold that
for a row from before a changed address.

Taken the strict way, where the design left it open:

- Only Windows counts as a system that cannot sync a folder. Any other failure is "not saved".
- Another relay address or another way of deploying also removes every browser.
- After a changed address access is off, or still revoked or locked. The operator switches it on.
- "Start over" from damaged numbers also removes the password.
- A replaced browser whose removal is not sure to last takes the permit with it, as a removal does.

Not run: a real power cut, a browser, a phone, the real credential store, Windows and a hostile relay. The
power cut is an older copy of the database file that is put back.

Owed by later steps of #49:

- Step 5: the local route for removal, return, "Start over" and the address, each after its question.
- Step 6: the page makes the 16 random bytes of a request once and keeps them until it has an answer.
- Step 7: joins `createRevoke` and `createFreezeAll`, closes the link, and stops enrolments, revoke,
  browsers and state in this order. A revoke at the machine has to close the link too.
- Step 9: the messages `revoke_all`, `revoke_result` and `revoke_old` belong in the protocol.

In copies of the built files 59 protections were taken out or weakened, one at a time, and a test fails for
each. Both typechecks passed, the full root suite passed with 2,048 tests, 803 of them for `ar11`, and the
dashboard's 1,241 unit tests passed.

Next permitted step: the security review of step 4b.

## 2026-12-25 · AR11.4 step 4b: the fixes after the review

A security review found four things that had to change before anything joins this step, and Gemini read it too.
`epic/ar11` is merged into the branch. All four need somebody who can write to the database, mostly together
with a credential store that does not answer.

- Every revoke and lock reads the stored mode first. Before, only a second one did. So an edited or older
  database no longer makes a revoke say "saved" when nothing is. When the database holds another epoch than
  the service, the access secrets of both are deleted.
- A revoke also ends access while the address or the key set is missing. Only when nothing was ever set up
  is there nothing to end.
- An entry of the credential store that is noted for deletion counts as gone. So a removed browser is not
  let in with its old row while the deletion is still owed, neither at a start nor by "Let back in".
- Only a whole number of the database counts as a number. A text that looks like one blocked every write.
- **A changed address now closes with a revoke.** Access is "revoked" afterwards, and the operator uses "Let
  back in" where it was "On" before. An older database then cannot open access at the old address. This is
  the stricter way, and Avi has not confirmed it yet.
- A second end keeps the secret that is not deleted yet and tries it again at once.
- When a browser is replaced and the removal of the old one is not sure to last, the answer now says what
  happened to the permit.
- A sign-out or a password whose folder was not synced is told as "not saved" and repeated each minute. The
  folder is also synced once at the start of the program, because an earlier run may have failed at that.
- "Let back in" suspends every browser that was not chosen, also one whose row was edited to "active". A
  second end over an edited one can be written.

An entry of a password whose number was lost to damage stays in the store. Whoever puts the old fields back
into the database makes that password count again. It lets no browser in by itself.

In copies of the built files 36 protections of this round were taken out or weakened, one at a time, and a named
test fails for each. Both typechecks passed, the full root suite passed with 2,093 tests, 836 of them for `ar11`, and
the dashboard's 1,241 unit tests passed. Not run: a real power cut, a browser, a phone, the real credential store and Windows.

Next permitted step: a look at these fixes.

## 2026-12-25 · AR11.5, question 8: two views for a remote browser and the switch between them

Scope: decisions 8 and 14 of [ADR 0004](adr/0004-remote-browser-moves.md). By default a remote browser gets what
the page at the machine shows, with full folder paths and the search in the history. The stricter view from
before is still there, and a switch at the machine chooses it.

- `remote-view.ts` holds the two views as finished sets of view, history page, answer and search.
  `src/dashboard/remote/shown.ts` stores which one counts in a table of its own, `dash_remote_shown`, and hands
  out that one. When the value is missing or damaged, the stricter view applies. Only a new store in which
  remote access was never set up starts with the full view.
- `remote_view` is a new action and only at the machine, in both directions. The rule has 64 moves now: 22 free, 11 with one
  proof and 31 at the machine. The stricter view can also be turned on from a page that is out of date.
- A change ends every signed-in remote page with a reason of its own, `view_changed`. The page connects again
  without a new proof and starts with a whole view. A proof given before the change carries out nothing after it.
- "Hidden" means that the browser did not get the text whole. A text that was cut, because the workspace is too
  full, counts too. Until now one proof could approve a task whose last part the browser never got. The refusal
  has its own sentence.
- The search finds a message only by the text that is shown of it, on every page. At the machine a message is no
  longer found by a part that is hidden there.
- The message service itself refuses a confirmed secret from a remote browser.

`assembly.ts` does not join the switch yet, so the action is not available in the program and the page at the
machine has no control for it.

Checks: both typechecks pass, all 1,242 unit tests of the dashboard and all 2,051 tests of the full root suite, 806
of them `ar11`, none skipped. 55 files of AR4 and AR12, run one at a time, pass with 1,029 of 1,029, one of them after
its list of unavailable actions got the new one. 40 planted faults, one at a time in a copy of the built files, were each
caught by a failed assertion, two of them only after assertions were added.

Not run: a browser, a real passkey, the browser checks, Windows, and the switch in the assembled program.

Next permitted step: the review of this revision.

## 2026-12-25 · AR11.5, question 8: the fixes after the review

Scope: the security review of `86de0b5`, which found one thing to fix before the merge, and a second reading by
another model. `epic/ar11` with the quieter test stores and decisions 15 to 21 is merged into the branch.

- The search no longer asks the stored text of a message that nobody confirmed. Before, a piece of the word
  "redacted" found a masked message only when the hidden part had that piece too. The time of a search depends on
  the hidden text no more either. The entries about tasks, the operator's actions, paired machines and wake-ups
  mask nothing at the machine, so their search has nothing to give away.
- The action service itself refuses the switch from a remote browser, in both directions.
- Only one place can hold the remote pages for the switch, and a second one is an error. The receipt says that open
  pages connect again only when one is open.
- A stored table without the right columns is made anew by the switch. When the value still cannot be stored, the
  refusal says so.
- New tests: a name that was cut, two pages of one browser of which one cannot be ended, and a refusal that was
  assumed before and is now asked for.

Checks: both typechecks pass, all 1,242 unit tests of the dashboard and all 2,067 tests of the full root suite, 810
of them `ar11`, none skipped. 55 files of AR4 and AR12, run one at a time, pass with 1,030 of 1,030. 15 planted faults,
one at a time in a copy of the built files, were each caught by a failed assertion, one of them only after a case was
added.

Not run: a browser, a real passkey, the browser checks, Windows, and the switch in the assembled program.

Next permitted step: the merge into `epic/ar11`.

## 2026-12-25 · The stores keep one journal file

SQLite made a journal file for every write of the services and deleted it again. On a Mac,
the system service that reports file changes had grown to many gigabytes. The many files
that the tests made were a suspected cause. Avi decided to change the setting in the product too.

- **The change.** `src/database.ts` now opens both stores. It sets `journal_mode=TRUNCATE`,
  which empties the journal at a commit and keeps the file, and `synchronous=FULL`, which was
  the default before. The mode is not stored in the database.
- **Measured.** A hundred writes of the task service, with its start and end, made 116 journal
  files before and make one now. On this Mac a write took 1.17 ms where it had taken 1.69.
- **Why not another mode.** `PERSIST` leaves old content in the journal. `WAL` is stored in
  the database, so an older version would get it too, and it needs two more files. `MEMORY`
  and `OFF` can damage the store in a crash.
- **Power cuts.** Nobody cut the power for this. SQLite's documents call all three ways of
  ending a journal a valid commit. They also warn that `TRUNCATE` is not followed by a sync,
  and they rely on the file system to empty a file in one step. The version in Node 24.19.0
  does sync the emptied journal when `synchronous` is `FULL`, before the commit counts. On a
  Mac this is `fsync`: it hands the data to the drive, whose own cache can still lose it in a
  power cut. That was so before this change too.
- **Older versions.** Tests kill a process in the middle of a write, in each version, and
  open the store with either one. It always goes back to what was committed.
- **Windows.** By its source, SQLite holds the kept journal open there. If another program
  writes in the default mode while the service runs, it gets `disk I/O error` and leaves a
  journal that undoes its write. Until the service uses the store again or stops, every other
  program gets the same error when it reads or opens the store. Nothing is lost. AgentRelay's
  own programs do not cause this: a second service is refused before it opens the store.
- **A folder without write permission.** A write to an open store now succeeds there when the
  journal file exists. Before, it failed. The task service still refuses to start there.
- **Not run.** Windows, and a real power cut. It is not shown that these journal files made the
  system service grow, or that it now stops. A write still changes files.
- **Added on 2026-12-26.** The journal check has since been run on Windows 11 with Node 24.19.0, at the
  revision of the pull request (#162). Every expected line matched.

## 2026-12-25 · AR11.5: what the answers of 26 December change in the table of moves

Scope: decisions 15, 19 and 21 of [ADR 0004](adr/0004-remote-browser-moves.md), and for decision 16 the list of
covered actions and the stored minutes. No proof covers a second action yet. That is a step of part 4.

- The rule has 71 moves now: 24 free, 14 with one proof and 33 at the machine. `ruleOf` gives the page and the
  service one answer for each action: the move, what it needs, and whether an earlier proof may cover it.
- Sending a task to a builder of tier C costs one proof. So does a new instruction for a task that such an agent
  has, because otherwise a harmless task could be changed for free afterwards.
- A message that looks like a secret can be sent from a remote browser with a proof for that text and those readers.
  A proof that was given for something else is not enough, and the message service refuses without one. When the
  name of a reader is hidden or was cut, the confirmation stays at the machine.
- How many messages from remote browsers may wait for one chat is a setting from 1 to 50 and starts at 10. The
  minutes of a proof go from 0 to 15 and start at 5. Both are stored in tables of their own, fall to the stricter
  end when they are damaged, and go up only at the machine. Each choice of the minutes has a new number, so that a
  time which a lower setting ended does not go on after a raise.
- Confirming a result has the same rule on both of its ways.
- One proof can let up to 10,000 waiting messages go, and it still has to name the true number.
- The view shows the number of places and reads it each time it is made, which is one more statement. Two bounds in
  `tests/ar12-text.test.ts` went up for that, from 60 to 61 and from 93 to 95.

`assembly.ts` does not join the minutes yet, so that action is not available in the program. The page has no
control for either number.

Checks: both typechecks pass, all 1,244 unit tests of the dashboard and all 2,082 tests of the full root suite, 825
of them `ar11`, none skipped. 50 planted faults, one at a time in a copy of the built files, were each caught by a failed assertion, one of
them only after an assertion was added.

Not run: a browser, a real passkey, the browser checks, Windows, and the minutes in the assembled program.

Next permitted step: the review of this revision.

## 2026-12-26 · AR11.5: the fixes after the review of the table of moves

Scope: the security review of `f3a737c`, which found nothing that has to be fixed before the merge and four smaller
points, and a second reading by another model. `epic/ar11` with the one journal file of the stores is merged into the
branch.

- `ruleOf` is closed by itself. An action that it does not know is only at the machine. Each kind of work has an
  entry that says whether an earlier proof covers it, so a new kind stops the build, and an unknown word is not covered.
- A repair of the two stored numbers makes the table anew whenever it is not exactly the table that belongs there or
  its number does not count. Then it reads the number back, and the receipt says "could not be stored" when it is
  another one. Before, a column of the wrong type gave a receipt that said "done", and the stricter number stayed.
- A choice of the minutes gets a number that nobody was told since the start of the service, also after the highest
  one that can be stored.
- The name of a reader has to be the stored one and not empty, or the confirmation of a secret stays at the machine.
- When a first attempt had no proof and a later one with the same id had it, the receipt names the later one. This
  is only for a confirmed secret, which the first cannot have sent.
- ADR 0004 names two more free ways to a builder of tier C, and four rulings for the owner that stood there as settled.

Open, and a condition before remote access can be turned on: the button at the machine that raises a builder to tier C,
or makes one of tier C the primary builder, has to say how many of its open tasks were sent or changed from a remote
browser. Somebody with the unlocked phone can lower the builder first, send it a push for free and wait for the raise.

Checks: both typechecks pass, all 1,244 unit tests of the dashboard and all 2,103 tests of the full root suite, 828 of
them `ar11`, none skipped. 27 planted faults, one at a time in a copy of the built files, were each caught by a failed
assertion, three of them only after assertions were added.

Not run: a browser, a real passkey, the browser checks, Windows, and the minutes in the assembled program.

Next permitted step: the merge into `epic/ar11`.

## 2026-12-26 · AR11.5: one proof may count for up to two hours

Scope: the owner's answer to five rulings in the table of moves. He confirmed them and raised the ceiling of the
minutes that one proof counts from 15 to 120. The start value stays 5, and 0 still means one proof for one action.
[ADR 0004](adr/0004-remote-browser-moves.md) now has the five as his decisions. Three rulings about tasks and secrets
still wait for him.

Checks: both typechecks pass, all 1,244 unit tests of the dashboard and all 2,103 tests of the full root suite, 828 of
them `ar11`, none skipped. A ceiling of 121 and one of 15, planted in a copy, were each caught by a failed assertion.

## 2026-12-26 · AR11.4 step 4b: the second round of fixes

The check of the first fixes found three things. `epic/ar11` is merged in again, with the stores that keep one
journal file. Only this log conflicted. All three need somebody who can write to the database, or a disk
that refuses writes, mostly together with a credential store that does not answer.

- **An epoch of 0 beside anything that was set up is damaged.** A key set, an address, a password or a browser
  is enough. Before, a revoke took such a database for one in which nothing was ever set up, said "saved" and
  did nothing. The entry above says "only when nothing was ever set up", and that is true only now. In a
  damaged database every revoke says "not saved", and "Start over" is the way out.
- **Access that opens does not forget a removal.** When the database had refused the removal of a browser, "Try
  again" cleared the note of it without writing it. Now it writes it first.
- **An end owes every secret until the store has confirmed each.** Before, it kept only one. So a revoke over an
  older database could say "deleted" while its own secret was still there, and a second revoke that could not read
  the database gave up the secret of the first.

One limit was found and stays. After a restart over an older file the program does not know the newer epoch. A revoke then
deletes only the older secret and says "saved". If today's file is put back with access "off", "On" lets everybody in.
Only a fixed entry in the credential store that names the newest epoch can cure that. It is to be decided with the one-time keys.

In copies of the built files 27 protections of this round were taken out or weakened, one at a time, and a named
test fails for each. Both typechecks passed, the full root suite passed
with 2,144 tests, 869 of them for `ar11`, and the dashboard's 1,242 unit tests passed.

Not run: a real power cut, a browser, a phone, the real credential store and Windows.

Next permitted step: the merge into `epic/ar11`.

## 2026-12-26 · AR11.4 step 4b: the last small points before the merge

The check of the second round found the step ready to merge and named three small things. `epic/ar11` is merged in
with the table of moves and the glossary. Only this log conflicted, and both sides stay. No file of the rule, of the two
stored numbers or of the view differs from the epic.

- A revoke over damaged numbers is never told as saved, also when the stored mode is "on". The destroyed permit does
  end access there after a restart, but a mode in a damaged database is worth nothing.
- A test holds that the credential store is not asked each minute while the destroyed permit holds the end, because each
  try can open a dialog.
- The comment at the sync of the folder no longer says that the journal is deleted. The sync stays.

Open for step 5, only at the machine: "Try again" for an access secret that the store did not delete although the
database holds the revoke. Today only the next start tries it. And a sentence in Settings for damaged numbers without an
address, because "Start over" needs one.

Checks: both typechecks pass, all 2,164 tests of the full root suite, 889 of them `ar11`, none skipped, and all 1,244 unit
tests of the dashboard. Two planted faults in a copy were each caught by the new test that belongs to them.

Not run: a real power cut, a browser, a phone, the real credential store and Windows.

Next permitted step: the merge into `epic/ar11`.

## 2026-12-26 · AR11.5: an action without an answer outlives the view

Scope: the first slice of the page work of [issue #50](https://github.com/avidars2/AgentRelay/issues/50). Remote access
is still not joined to the service, and nothing in this slice reports a lock or a removal yet.

- What the operator sent and what came of it is held outside the components, in `shared/actions.ts`. An answer that
  comes after the view is gone is still recorded.
- When a remote browser is signed out, the page drops the view, the selection and the drafts. An action without an
  answer stays. The page then says that it may have happened and how many there are. It names nothing and has no
  button. After the sign-in the same action can be retried with the same id.
- After a removal or a revoke such an action is dropped too, and the page says that it may have happened.
- The page at the machine works as before: it covers the workspace, and drafts survive a new sign-in.
- The page behind a dialog no longer scrolls where the policy of a served page stops the style of the dialog library.

## 2026-12-26 · AR11.5: the settings for remote browsers at the machine

Scope: a further slice of the page work of [issue #50](https://github.com/avidars2/AgentRelay/issues/50). Settings has a
group "Remote access" with three settings: what remote browsers see, how long one proof counts, and how many of their
messages may wait for one chat. The service had all three already. It does not report the first two before remote access
is joined, and until then the group is not shown. The preview shows it.

- The price of the minutes stands beside the number and again in the dialog, for the number that is typed: after one
  touch, somebody with the unlocked phone has up to that many minutes for every covered action.
- A stored value that could not be read is reported, with the strictest value that counts instead. It can be saved
  again.
- When another page changes the view while the dialog is open, the dialog says so and nothing can be saved before a new
  choice.

## 2026-12-26 · AR11.4 step 7a: the handshake of an enrolment

Both ends of the sealed channel can now do the handshake of an enrolment, `XKpsk3`. Nothing joins it to the relay
yet, so no browser can be enrolled. That is step 7b.

- [`channel.md`](ar11/channel.md) has the steps, the derivation of the shared key and the knock from the link, and what
  H4 means there: a key that is already in the list is refused. Before, it pointed at #49 for them.
- The vectors of the enrolment are made by `generate.py`. It first reproduces the published vector of cacophony for this
  pattern, which is in a file of its own. The vectors of the channel are the same as before, byte for byte.
- An enrolment is opened by a function of its own at each end. What that returns has no door, no goodbye and no view.
- The service remembers its used ephemeral keys of both kinds in one list.
- Each end copies the shared key and overwrites its copy when the handshake is over. An empty key is refused.

Checks: both typechecks pass, all 2,181 tests of the full root suite, 906 of them `ar11`, none skipped, and all 1,245 unit
tests of the dashboard. In a copy of the built files 43 faults were planted, one at a time, and a named test fails for each.
Four more changed nothing that can be seen: three touch a counter that is set to 0 before it is used
again, and one took out an overwriting that happened twice. The second one is gone now.

Not run: a real browser, the relay with an enrolment, and Windows.

The review found no must and asked for changes, which are in:

- A handshake that failed or was stopped is over. No later call works, and none gives a result after a stop. Before, the
  code of the browser could still give keys made from an overwritten value. Neither end of the channel used them.
- The browser's end copies the shared key only after its other checks, so no copy is left when it does not start.
- `channel.md` says that the browser sees at the welcome whether the service has the shared key. Before, it said never.

Eight more faults, planted for these changes, were each caught. With the epic merged in, both typechecks pass, all 2,185
tests of the full root suite, 910 of them `ar11`, none skipped, and all 1,272 unit tests of the dashboard.

Next permitted step: the check of these changes, then 7b.

## 2026-12-26 · A raise keeps the questions of waiting tasks

A push or merge that waited for an approval started without one once the builder, the
orchestrator or the role communication limit was raised (#165). Avi chose that such a task
keeps its question and that new tasks follow the new tier.

- **The rule.** Each task records the strictest tiers that applied to it: one for its assignment
  and one for its work. A check uses the stricter of these and today's. They are set when the
  task is created and sent, and can only become stricter: at the acceptance, an approval, a
  correction, a handoff or a new orchestrator. While nobody owns the task, a builder without a
  running working session counts as tier B, or as tier A if that is the tier it had. So a push
  that is sent then asks once, also if a builder at tier C takes it later. A builder whose
  session runs counts with its own tier, also while its chat is closed.
- **A question that is open at a change stays open.** Before a tier, role communication limit,
  role or working session changes, each task that asks is compared with the same task after the
  change. If its tier would be looser or unknown, the task takes in the tier that asks. That is
  a new version of the task with an entry of its own in the history. A further lowering, a
  stricter limit or a new session of another agent writes nothing. A hold, or an ended working
  session of the builder or the orchestrator, only hides the question of an accepted task, so
  that question is kept too.
- **Once for each start.** An approval counts for one start, as before. A task that asked
  because of a stricter tier asks again before another start, also at tier C.
- **What the pages say.** The task and the request say why they still ask. The dialogs for a tier
  and a limit, and the history of a raise, say that waiting tasks still ask. The dialogs for a
  handoff and for replacing an agent say whether the new builder may start without an approval.
- **After an update.** There is no migration. A push or merge that was sent before this version
  and has not started counts as sent at tier B. So it asks once for each start, also if it was
  sent at tier C. An older version on the same store does not know the rule, so the old gap is
  open while it runs.
- **Two computers.** Only the computer of the orchestrator keeps these tiers and checks them.
  Nothing new crosses to the other one.
- **Not closed here.** A new push for a builder at tier C starts without a question, as that
  tier says. So does a corrected instruction for a task that was sent there.
- **Known limits.** Two tasks that were accepted at tier C start without a question after a
  lowering and a raise. One had a correction that waited to be taken on all that time. The other
  had lost its orchestrator before the lowering, because its working session was revoked. In both
  no request was ever shown.

## 2026-12-26 · A guide to two outside tools for moving files

AgentRelay's own file transfer (AR7) is not finished. Avi decided that the project covers two
ready-made programs until then, Syncthing and Magic Wormhole.

- **What there is.** [The guide](guides/file-transfer-tools.md) has the install, a careful setup, the
  use and the removal of each, and one prompt for each to paste into a chat. The README links to it.
- **What AgentRelay does.** It installs, downloads and bundles neither program. A chat may offer to install one when a
  person asks, and asks before it does.
- **What does not apply.** With either tool there are no approved folders, no question before a file leaves and
  no record of a transfer. The guide says so at its start.
- **Not run.** Neither program was installed or started, and no chat was given the prompts. The commands come from the
  documentation, package pages and source code of the two projects, read on this day.

## 2026-12-26 · Every orchestrator directs

Scope: [#196](https://github.com/avidars2/AgentRelay/issues/196), a small step of its own that the owner decided today. Until now
only a message of the primary orchestrator was work to do for its reader.

- **The rule.** A message of any chat of this computer with the role of orchestrator counts as a request of an orchestrator, for a supporting one
  too, and also when its reader is an orchestrator. The role, the working session and the pause are looked at when the message is
  handed over. The service enforces no order between orchestrators.
- **The words.** A message of a supporting orchestrator says that it is one and not the primary one, and that its request
  counts unless the role prompt of the reader says otherwise. It names the same limit as before: the lowest of the two tiers and the role communication limit. A chat that is told that
  its sender does not direct is now told that "an orchestrator" assigns work.
- **A supporting orchestrator** is told that it may direct within what the operator and the primary orchestrator have set, unless its
  role prompt says otherwise. Only the limit of its requests stands before the role prompt. To let only the primary one give out
  work, the prompts of the builder and the reviewer have to say so too.
- **The default role prompts.** A builder or a reviewer that gets work from two orchestrators that conflicts follows the primary
  one, tells both and does not do both. The primary orchestrator declines what goes against its plan or the operator's word. Work
  counts only from an orchestrator of this workspace. The owner allowed the new words into main on the same day.
- **An orchestrator that was replaced still directs,** as a supporting one, until it is paused, revoked or gets another role, or
  its working session ends. The dialogs of the page that replace the primary orchestrator say so.
- **A computer marked as the operator's own.** An orchestrator there has a working session here as a supporting one by
  itself, without an action of the operator here. So it directs the chats here only from the primary place, as before, and its
  messages are information otherwise. This is the strict way, chosen while the owner was away, and he can change it. One small
  function in `sender.ts` holds it. A chat of any other paired machine stays data.

Unchanged: tiers, role communication limits, wakes, chains and copies. Only the primary orchestrator creates tasks on the board.

Not run: a try with real chats. The page was not looked at in a browser by a person.

The security review found no fault in the rule. Its four points about words are in. A second read by
another model led to one more round about words, two warnings on the page and some tests.

Next permitted step: the owner reads the role prompts and decides about the merge.

## 2026-12-26 · AR11: main with the kept questions is merged in

Scope: `main` at `06a0847` is merged into the epic, with the kept questions of waiting tasks (#165) and the
changes for Windows. Only this log conflicted, and both sides stay.

- **What a remote browser gets.** The strictest tiers of a task are sent in both views, as every other tier is. They are
  two fixed words. Without them the page could not say why a task still asks. The mark that npm's launcher of Codex was
  found goes along where the paths of the programs do, so not in the stricter view.
- **The table of moves stays as it is.** It reads the tier that a builder has now. The kept tier of a task can only make
  the task ask more, so it is no reason to make a move free: a send to a builder of tier C costs a proof, also for a task
  that asks anyway.
- **One way around the approval is closed.** Somebody with the unlocked phone could lower a builder to tier B, send it a
  push for free and wait until the owner raised it again. Now that push asks before it starts. The same holds for a free
  correction, and when a builder of tier C takes the role from one of tier B. A test does all three through the door
  for remote browsers. The owner's condition in decision 15 stays: before remote access can be turned on, the
  buttons at the machine have to say how many open tasks were sent or changed from a remote browser. Neither is built.

## 2026-12-26 · AR11.5: what the page of a remote browser says about each action

Scope: the slice of the page work of [issue #50](https://github.com/avidars2/AgentRelay/issues/50) in which the buttons
learn the smaller role of a remote browser. The page asks the rule of the service, with the facts of the view that is on
the screen. Its answer only labels buttons. Asking for the proof itself is the next slice, so until then the service
refuses what needs one.

- What works only at the machine is greyed out, with the reason in words beside the button or once above a group.
- A dialog says before the tap that an action needs a passkey or a password, and why where a similar one is free.
- Numbers can only be turned down. Their hint ends at the number that holds now, and a higher one cannot be saved.
- The texts about stopped agents and wake limits say what a message or a resume from a remote browser does not do.
- "Let them go on" is greyed out from there until the page is told how many waiting messages it lets through.
- A text with a hidden part is never copied into a field, and one with the mark of a hidden part cannot be sent as a new
  instruction. With the stricter view the search in the history is not offered.
- The preview shows the page as a remote browser gets it, with `?remote` or `?remote=stricter` in the address or with
  "Simulate". It asks for no proof.

## 2026-12-26 · AR11.4 step A: one proof covers other actions for the set minutes

Scope: the service's side of decision 16 in [ADR 0004](adr/0004-remote-browser-moves.md). It is not joined to the program
and no page uses it. The frames are in [channel.md](ar11/channel.md).

- After a proof for a covered action, the browser that gave it can do other covered actions for up to the set minutes.
  `window.ts` keeps that time in memory. It is bound to a random value that only the connection of the proof gets.
- Each covered action is asked twice, when it arrives and directly before it runs. A new list of what is covered was not
  needed: `proofs.ts` now asks only `ruleOf`.
- The time ends with either clock, the end of the sign-in, every end of access, another view, any choice of the minutes,
  "End now", a restart, a refused proof in that browser, and every freeze. The task service calls the end before it
  writes the freeze, and what throws there stops no freeze.
- A receipt says `covered` with the earlier proof and never `proven`. The history of actions names that proof. The history
  of tasks does not, so for an approval only the receipt has it.
- Two covered actions of one browser can wait at the same time. A freeze is counted apart from them.

For the joining step: the stored minutes, the call of the freeze, a look after a change of the minutes, and the list with
"End now" at the machine. Remote access must not be turned on before the freeze is connected.

Checks: both typechecks pass, all 2,193 tests of the full root suite, 918 of them `ar11`, none skipped, and all 1,244 unit
tests of the dashboard. 44 planted faults, one at a time in a copy of the built files, were each caught by a failed
assertion, four of them only after tests or the planted fault itself were corrected.

Not run: a browser, a phone, a real passkey, the real credential store, Windows, and anything in the assembled program.

Next permitted step: the security review of this step, then the merge into `epic/ar11`.

## 2026-12-26 · AR11.4 step A: fixes after the security review

Scope: the findings of the review of step A and of a second reader. It is still not joined to the program.

- The minutes and the listener for a freeze are now one option, `covering`. The windows register the listener themselves
  before the door is taken. Without the option there are no windows, and a registration that throws leaves no door. This
  replaces the note in the entry of step A that the joining step has to connect the freeze.
- 120 minutes are the most in `window.ts` too. Any other value than a whole number from 0 to 120 counts as 0.
- When the door refuses the proven action itself with 401 or 403, the time that this proof began ends. When only the action
  layer denies the action, the time stays.
- The shown end never says more than the steady clock leaves. Before, a clock that was set back made it too late.
- At a reload the page loses the value, and the service keeps the time until its end. The page slice has to send
  `end_window` after a reload, so that a reload ends the minutes as decision 16 says.

Checks: both typechecks pass, all 2,199 tests of the full root suite, 924 of them `ar11`, none skipped, and all 1,271
unit tests of the dashboard. 18 planted faults, one at a time in a copy of the built files, were each caught by a failed
assertion.

Not run: a browser, a phone, a real passkey, the real credential store, Windows, and anything in the assembled program.

Next permitted step: the check of these fixes, then the merge into `epic/ar11`.

## 2026-12-26 · AR11.4 step 5a: the local route for remote access

Scope: the way from the page at the machine to the stored state and the enrolments. There is no page yet,
and the assembly does not join it. The shipped program answers 404 on its path, as for one that nobody knows.

- `/api/remote` stands behind the same checks as the other local routes: the address, the origin and the proof of a
  sign-in at the machine. They are asked again once the body has arrived. No door and no frame is given this route, so a
  remote browser cannot name what it does. A body that is no request is refused without saying what was wrong in it.
- Each answer to a request also says how remote access stands after it. The link of an enrolment is in one answer only.
- "Let back in" names the epoch that the page showed. After a later revoke it does nothing.
- **"Try again" for an old key.** When the credential store did not delete the secret of a revoke, the state says so. One
  request makes one attempt and ends at the first failure, because each can open a dialog. It says "done"
  only when the store has confirmed all of it. The same attempt covers the secrets of removed browsers and old passwords.
- The address of the relay is brought into one form before it is stored. It needs TLS and a hostname. Before, another
  spelling counted as another relay and removed every browser, and `file:///etc` was taken.
- When a replaced browser cost the permit, the answer of the confirmation says so.

How the connection to the relay stands is given from outside. The joining step has to give it.

Checks: both typechecks, 2,184 of 2,184 root tests, 909 of 909 in the AR11 files, 1,244 of 1,244 unit tests of the
dashboard and 130 of 130 browser checks of the small run. 56 planted faults in a copy were each caught, among them a missing
check of the machine for each of the 17 changing requests. One of them made a test wait without end, so it was run
again with only the tests that check it.

Not run: this route from a real page, a phone, a passkey, the real credential store, Windows and the full browser run.

**After the security review.** The review found no way in and nothing that had to be fixed first. A second model read
the step too, and four of its points were right. What changed:

- A changed address raises the epoch also when access had ended before. A page that still shows the old addresses can
  then let nobody back in at the new ones. This changes step 4b in the stricter direction, and one expectation there.
- A deletion that is under way is told apart from one that failed. The store is asked once for each, whoever wants it.
- "Start over" refuses stored addresses that would not be taken today. "Set up" writes nothing over a damaged row.
- The request `start` says ok only when access is open, and does nothing unless the mode is "on".
- A link whose state cannot be read is told as broken, so a revoke that worked never ends in an error for that reason. A
  session that ended while its request waited gets no answer to it.

Checks after the merge of `epic/ar11`: both typechecks, 2,191 of 2,191 root tests and 916 of 916 in the AR11 files. 18
planted faults for these changes were each caught.

Checks after step 7a was merged in as well: both typechecks, 2,212 of 2,212 root tests, 937 of 937 in the AR11 files,
1,272 of 1,272 unit tests of the dashboard and 130 of 130 browser checks of the small run.

The short check of the changes found nothing more. With main and the page of a remote browser merged in, both typechecks
pass, 2,281 of 2,281 root tests and 1,328 of 1,328 unit tests of the dashboard. The browser checks were not run again.

Next permitted step: the merge into `epic/ar11`.

## 2026-12-26 · AR11.5: from the button to the proof

Scope: the slice of the page work of [issue #50](https://github.com/avidars2/AgentRelay/issues/50) in which today's dialog
asks for the passkey. The page side is built against `shared/proof.ts`. The sign-in part of
[issue #49](https://github.com/avidars2/AgentRelay/issues/49) fills it in, and until then the preview has a double whose
touch always holds.

- A browser opens the prompt of the device only directly in the tap. So the dialog asks for the request when it opens, and
  the button only touches. The action has its id before it is pressed.
- The request is for exactly what the dialog shows. With another text or another view it is given back, and the button
  waits for the new one. One that runs out is renewed. Only the retry of a lost answer keeps the id.
- When the rules or the task changed, the dialog says so before a touch. The operator looks at the latest state and presses
  again. Nothing repeats the touch by itself.
- A prompt that was closed, or a connection that was lost before, sends nothing and leaves no notice.
- While the prompt is open the fields are locked, and after a lost answer they stay so. The dialog keeps showing what was
  proved. Closing the dialog closes the prompt, and nothing is sent.
- A retry that needs a proof asks in a dialog that shows what was sent and the message, the request or the task that it is
  about.
- The page names the passkey or the password, whichever this browser has. Both are named only while it does not know.

## 2026-12-26 · AR11.4 step 5b: "Remote access" in Settings

Scope: the page at the machine for setting up, on and off, the link, the workspace id, the addresses and the
password. The shipped program does not join the route, so its Settings say "Not part of this version yet" and send
nothing. The preview shows 22 invented situations.

- The page draws only what the service last said. When no answer comes it says that nobody knows what happened, and
  looks again. It also looks every ten seconds while it is in sight.
- One line above every page at the machine tells of damage, of an end that is not saved, of an old key that was not
  deleted and of a relay that refuses. It can be closed. It comes back after a reload if the problem is still there.
- New addresses name every browser that goes, and ask first. After that only "Let back in" opens access, so the page
  offers no "Turn on".
- A password is typed twice and read once. Its fields are empty after each try, and no state of the page holds it.
- "Start over" takes new addresses where the stored ones are missing or would not be taken today. Before, such a state
  had no way out. Good stored addresses are never replaced this way, and new ones are checked before the first write.
- The local source has one new member for the route. It keeps the proof of the session inside. The source of a
  remote browser does not have it.

The list of browsers, "Revoke all", "Let back in" and "Add a browser" are only named places. Steps 5c and 5d build them.

One test of Settings changed its expectation: without remote access the group used to be absent, and now it says that
it is not part of this version. The control check of the browser tests now types into password fields. These are
the first ones in the dashboard, and it had only clicked them.

Checks: both typechecks, 2,320 of 2,320 root tests, 1,356 of 1,356 unit tests of the dashboard and 130 of 130 browser
checks of the small run. 47 planted faults in a copy were each caught, 11 of them for "Start over".

Not run: the page on a joined route, a phone, a passkey, the real credential store, Windows and the full browser run.

Next permitted step: the review of step 5b.

## 2026-12-26 · AR11.4 step 5b: the page after its review

Scope: the points of the review about the page of remote access in Settings. The service is not touched here.

- What was said about one request goes when the next one starts, also from a dialog. That "Start over" was not finished is
  said only while every browser is removed, and a new set-up ends it.
- The page says that it has looked again only when that look worked. Otherwise it says that it could not.
- A closed line about a relay that refuses stays closed while the link tries again. It counts as over when the link is
  connected or access is closed.
- "Turn off" is not offered over anything damaged while access is closed. The preview no longer repairs damaged numbers
  that way, because the service does not.
- Access that is on and closed names no cause. "Try again" gives the reason.
- Stored addresses are shown as plain text, as names are.

One expectation of an older test changed with the sentence about access that is on and closed. A new test holds that the
shipped program asks nothing about remote access.

Checks: both typechecks, 1,397 of 1,397 unit tests of the dashboard and 130 of 130 browser checks of the small run. 18
planted faults in a copy were each caught. The root suite was not run, because no file of the service changed.

Next permitted step: the merge into the branch of step 5b.

## 2026-12-26 · AR11.4, step 7b: enrolments on the link to the relay

Scope: the step of [issue #49](https://github.com/avidars2/AgentRelay/issues/49) that lets a browser with a one-time
link reach the enrolments through the relay. Nothing in the shipped program makes a link or turns remote access on.
Joining the parts is step 7c.

- **A way of its own.** `src/dashboard/remote/index.ts` asks the enrolments for the shared key by the digest that the
  relay named, before anything is computed. Such a connection never reaches the sign-in, a first view or the door, and
  the service never sends it a `bye`. The copy of the shared key is overwritten before the first message is read, also
  when no end was made.
- **One place.** Only a finished handshake that the enrolments accept takes it. The older connection is closed first.
  Unfinished ones have the limits of every digest and hold up nobody.
- **One knock at any time.** `enrol.ts` listed two digests for up to two seconds when a new link was made while the last
  message of the old one was leaving, and the network part took one. Now the new link opens when the old message is out,
  after two seconds at most.
- **The list of knocks** goes to the relay only when it differs from the last one of that link.
- **A repeated ephemeral key** ends the enrolment too, with its shared key, and no new link can be made.
- **The browser's handshake code** refuses a call that comes while another is at work. Before, such a call could finish
  first and give a result.
- `docs/ar11/channel.md` says what holds now, and has the four sentences that the review of 7a asked for.

Checks: both typechecks, all 2,275 tests of the full root suite, 932 of them `ar11`, none skipped, and all 1,328 unit
tests of the dashboard. 40 faults were planted one at a time in a copy. The tests caught 35, and 3 more after they
were completed. Of the other two one makes no difference, and one showed a needless `catch`, which is gone.

Not run: a browser, Safari and Firefox, Windows, and the enrolments of the product through the real relay. Through the
real relay the enrolments were a stand-in, and the page's end was the product's.

After the security review, which found no fault in the program: a test now holds that `enrol.ts` overwrites its own
copy of the shared key in each of 17 ways to end an enrolment. Without the overwrite it fails. Two sentences in
`docs/ar11/channel.md` are more exact.

A second reader found three orders of calls that the product does not reach today. A finished handshake whose
connection is over takes the one place from nobody, a stop inside the question for the shared key ends the new
connection too, and a connection counts only once its end is there. Each has a test, and so has the memory of used
keys over a lost link. After that: both typechecks, 2,343 of 2,343 root tests and 1,328 of 1,328 of the dashboard.

Next permitted step: the merge of this step, then 7c.

## 2026-12-26 · AR11.4 step 6a: the account of the remote page, without screens

Scope: the page's side of the sign-in and of the proof for one action, for [issue #49](https://github.com/avidars2/AgentRelay/issues/49).
`account.ts` is the listener that `source.ts` has a place for, and `proof.ts` beside it computes what a passkey signs.
Nothing in the built page makes an account yet. Steps 6c and 6d join it to the screens and to the dialog.

- The state says whether this connection is locked or signed in, or which goodbye ended it. Before the service has told
  the account of this very connection, nothing counts as signed in or covered.
- A dialog asks for the request when it opens. The challenge is computed then, so the prompt of the device opens inside
  the tap. A request belongs to one text. As soon as another text is asked for, the old one opens no prompt.
- A prompt closes when its dialog closes, its text changes or its connection ends. A touch that comes later is not sent.
- One request is open at a time, because a refusal names none. One that has left keeps its place until its answer or the
  end of the connection.
- A proof that has left without an answer may have done its action. A refused retry does not change that.
- The name of an action gets its `relay:` in one function, for a proof, a plain action and each retry.
- After "removed", "revoked", "locked", "off" and "idle" the page connects again only when the operator asks for it.
- [channel.md](ar11/channel.md) said that the challenge is asked for at the first press. It is asked for when the dialog
  opens, and the three minutes count from there.

Open for the joining: `source.ts` does not know the frame `window` and lets no `end_window` out. As it is, the page would
end the connection at the first proof that covers other actions, before it hears what came of the action. The record of
the enrolment does not give out the id of the browser, and without it no passkey can be used.

Checks: both typechecks pass, 2,317 of 2,317 root tests, 1,358 of 1,358 unit tests of the dashboard and 130 of 130 browser
checks of the small run. 38 planted faults were each caught by a test. The first full run failed on two rules about who may
import what. The new files broke both, so they were changed and the rules stayed. One new test did not wait for a
computation and failed once under load. It waits now, and 24 runs under load passed.

Not run: a prompt of a real browser, Safari, a phone, a real passkey, and anything in the assembled program.

The review found nothing that must change. Two smaller points are fixed: a prompt that is answered after two minutes sends
nothing and says so, and three protections have a test now. Four more planted faults were each caught. With the dialog's way
to the proof merged in, the account fits `shared/proof.ts`. Both typechecks pass, 2,317 of 2,317 root tests, 1,389 of 1,389
unit tests of the dashboard and 130 of 130 browser checks of the small run.

Step 6d must give `source.ts` and the account one shared memory of the actions that may have happened. Today a plain attempt
without an answer, followed by a refused proof of the same action, is told as "denied".

Next permitted step: the merge into `epic/ar11`, then 6b, 6c and 6d.

## 2026-12-26 · AR11.4 step 6b: the enrolment in the remote browser

Scope: what the page of a remote browser does to be enrolled, without screens. No page calls it yet, so the shipped
program behaves as before. The code is in `enrol.ts`, `enrol-link.ts` and `enrol-store.ts` in `dashboard/src/live/remote/`.

- The one-time link leaves the address and its history entry before it is read. A damaged link, one of another version and
  one for another workspace or another page are refused before a key is made or a connection is opened.
- The key of the service comes from the link and from nowhere else.
- Before the link is used, the browser writes its new key into its storage and takes it out again in one transaction. A
  browser that cannot keep such a key therefore uses no link up.
- The fingerprint appears after the sealed `enrol_wait` and goes when the connection ends.
- **The record is written once, whole, after the sealed `enrol_done`.** The design wrote it as "waiting" before the
  confirmation. Now there is never a half record. The price: when `enrol_done` is lost, the machine lists a browser that
  cannot connect. The page then says that the list at the machine has to be looked at.
- Every other end fails and is final. The page does not connect a second time with the same link, although the service
  would allow it for the same key.
- A knock that the relay refuses is tried again each second for six seconds, because a new link can take four seconds to
  open. After that the page says that the link does not work, and does not try again by itself.
- The record keeps the id by which the service knows this browser, and `keys.ts` hands it on. A passkey signs that id, so
  a record without it is unreadable.
- An enrolment that exists is replaced only after a question, and stays until the new one is confirmed.

After the security review, which asked for no change that had to come before the merge:

- Tests hold on to every buffer that held a link. A secret that is not overwritten is now noticed at every end.
- A sealed frame whose type is `null` ends the enrolment while the page waits for a tap.
- A browser without credentials counts as one without passkeys. After a cancel while the key is made, the page leaves the
  storage alone. The address is changed with its whole text. A link that is opened after the end changes nothing.

Checks, with step 6a merged in: both typechecks, 2,374 of 2,374 root tests, 1,394 of 1,394 unit tests of the dashboard,
130 of 130 browser checks of the small run and 10 of 10 of the remote page. 71 planted faults, one at a time in a copy,
were each caught by a failed assertion. The list of files that may import the page's end of the channel, in `tests/ar11-ends.test.ts`, has `enrol.ts`
as a third name.

Not run: Web Crypto, the storage and the passkey prompt of a real browser, Safari, a phone and a real relay. In the tests
the storage, the passkey and the relay are doubles. The service's end of the channel and its enrolments are the real ones.

Next permitted step: the merge into `epic/ar11`, then 6c with the screens.

## 2026-12-26 · AR11.5: the minutes after a proof

Scope: the slice of the page work of [issue #50](https://github.com/avidars2/AgentRelay/issues/50) for the time in which one
proof covers other actions in the same browser. The page side is `shared/cover.ts`. The sign-in part of
[issue #49](https://github.com/avidars2/AgentRelay/issues/49) feeds it with the frames of the channel, and until then the
preview has a double.

- The dialog says before the tap whether a touch will be asked for, and for how many minutes it would count. What is never
  covered asks for its own touch and says why.
- The page takes the end of the time from the service and never from its own clock. Nothing is shown as covered before the
  service has said so. When the time ends while a dialog is open, the dialog says so and waits for a new request.
- The time left and "End now" stand above every page while the time runs, also when only another tab can use it. An end
  counts only when the service names no time any more. Until then it is shown as not confirmed and is asked for again. The
  time left is rounded down.
- A reload ends the time for every tab of the browser. The value goes to other tabs only when it arrives. No tab can ask
  for it.
- "End the time when I leave this page" is off at first and is kept in the browser. A stored choice that cannot be read
  counts as on.
- The source of a remote page now lets the frame `window` in, with exactly the fields of the channel, and `end_window` out
  after the first view. Every other new kind still ends the connection.
- A covered action goes out beside `submit()`, with the same size, time limits and doubt. The source takes its outcome out
  by its name, because the account ends the connection at an outcome that it did not ask for.
- What the dialog says about the touch stands below the part that scrolls, so it is in sight on a phone.

## 2026-12-26 · AR11.4 step 6d: the touch in the dialogs of a remote page

Scope: today's dialog asks for a real proof on the page of a relay, for [issue #49](https://github.com/avidars2/AgentRelay/issues/49).

- The page of a relay gets its account when it is opened. The local page has none, and the preview keeps its double.
- In a browser without a passkey the dialog has a password field. The password stands only in that field and leaves it
  with the attempt, before any answer.
- `source.ts` and the account share one memory of attempts. An action that left without an answer in one way is not told
  as "not done" when the other way is refused. An answer that comes too late to be shown takes nothing out of it.
- The operator's own retry goes under the same name. Nothing repeats an action by itself.
- The whole page is tested with the real dialog, source and account: what the passkey signs is what stands in the dialog,
  and another text, a closed dialog or a new connection ends the request.

A passkey is refused in words until the record of the enrolment holds the id of the browser (step 6b). The screens for the
locked page and the sign-out come with step 6c.

Checks: both typechecks pass, 2,343 of 2,343 root tests, 1,400 of 1,400 unit tests of the dashboard and 130 of 130 browser
checks of the small run. 22 planted faults were each caught. The first full run failed on the rule about who may name the
sealed channel, because the new test did. The test was changed and the rule stayed.

Not run: a prompt of a real browser, a password manager, Safari, a phone, and the assembled program.

The review found nothing that must change. Two tests are added: a retry that never left keeps the doubt about the first
attempt, and a locked page keeps no view in its store. With step 6b and the minutes after a proof merged in, the id of the
browser comes from its record, and the password field is there only while no earlier proof covers the action. Six more
planted faults were each caught. Both typechecks pass, 2,374 of 2,374 root tests, 1,460 of 1,460 unit tests of the dashboard
and 130 of 130 browser checks of the small run.

Next permitted step: the merge into `epic/ar11`, then 6c with the screens.

## 2026-12-26 · AR11.4, step 7c: the parts of remote access joined

Scope: the step of [issue #49](https://github.com/avidars2/AgentRelay/issues/49) that joins the stored state, the
enrolments, the sign-in with the time after a proof, the revoke, the freeze, the page at the machine and the link.
Nothing in the shipped program turns it on. No page changed. The contract of the page at the machine got the word
`bad_address`.

- **One place.** `src/dashboard/remote/join.ts` makes each part once for one service. The assembly reaches it only
  through its option `remoteAccess`, which `src/dashboard.ts` does not give. The old option `remote`, the link
  alone, stays, and both together are refused.
- **Links come and go.** Each opening of access makes a new link behind the one door of the host. There are never
  two. All of them share the memory of used ephemeral keys, and after a repeated key, a refused list or a link that
  cannot be made none comes until the program starts anew.
- **After a restart** access that was on comes back by itself. The stored addresses are looked at first. A bad one
  gets no link, also after On and Let back in, and the page at
  the machine hears `bad_address`. The service does not wait for the credential store.
- **The end of access** sends no list. The pages hear why, and the link goes two seconds later.
- **A freeze** at the machine, from a page or with "Revoke all" ends every time after a proof, with the real task
  service. Other minutes and "End now" end one at once.
- **The stop** goes from the enrolments over the revoke and the pages to the state and the link. Whoever waits for
  the answer to a revoke gets it first.


Not run: a browser, a real passkey, a real credential store, a relay on another computer, Windows. The relay of these
tests is in memory. The rule for a handoff to a chat on another computer was not tried in the joined service.

The security review found no musts. After it: a link that is still connecting, or is lost during the last words, is
given up when access has ended. When remote access breaks, each stored sign-in ends once, so every browser needs a new
proof after the restart. "On", "Try again" and
"Let back in" still ask the credential store before they notice a bad address, and make no link then.

Runs, with the epic and step 6b merged in: both typechecks, 2,414 of 2,414 root tests, 1,071 of them in the `ar11` files,
and 1,394 of 1,394 of the dashboard. 50 planted faults: 44 were caught at once, five after their tests were completed,
and one makes no difference because a second guard holds.

Next permitted step: the merge of this step, then 7d. The pages need words for `bad_address` and `broken` before step
5b can be merged on top.

## 2026-12-26 · AR11.4, step 7d, first half: a practice try, and remote access in Chromium

Scope: the starter for the first try on one computer, and the browser run of
[issue #49](https://github.com/avidars2/AgentRelay/issues/49) as far as it goes without the pages that are not in yet.

- **The starter** is in `try/`, outside the program. `node dist/try/main.js` starts the service on a practice
  workspace with made-up agents and tasks, and the real relay as a process beside it, on loopback only. It takes only
  a folder that is new, empty or its own. Ctrl+C ends all of it, and the relay ends also when the command is killed.
- **The gate.** Nothing that ships names that folder, and the shipped program runs from a copy without it. The
  starter is the one place outside the tests that gives `remoteAccess` and `localPage`.
- **The browser run** `dashboard/e2e/path.config.ts` has two browsers: the machine, and the phone behind the relay with
  a virtual passkey. It shows the page of the relay, Off and On, Off without a relay, a link that breaks, and
  the return after a restart of either program. What a page will do later is marked `STAND-IN`.
- The assembly returns the public name of the service at the relay, for whoever sets up a relay.

Checks: both typechecks, the 7 tests of the new browser run, all 2,423 tests of the full root suite, 1,080 of them `ar11`,
none skipped, and all 1,460 unit tests of the dashboard. 19 planted faults: 15 were caught at once. 4 only made a test
hang, so the tests got limits and clean up after themselves, and now all 4 fail.

After the review of this half:

- The folder check compares folders by device and file number, because a Mac knows one folder under several
  names. It also refuses links in the state of a practice.
- The practice has its own name in the credential store. A test shows that the entries of a real workspace and of
  linked computers stay the same, whatever the practice does.
- The practice relay holds both addresses of `localhost`. A relay that never answers ends the start after ten seconds,
  and Ctrl+C ends the command at any time.

Checks after that: both typechecks, the 7 tests of the browser run, all 2,430 tests of the full root suite, 1,087 of them
`ar11`, none skipped, and all 1,460 unit tests of the dashboard. 21 more planted faults: 19 were caught, one only
made a test hang and is caught since the test was fixed, and one makes no difference because a second guard holds.

**With steps 5b, 5c and 6c merged in.** The page has its own `remoteAccess`, a request to the route of remote access. So
the test of the gate keeps its exact list for the service, and shows that no file and no configuration of the page
leads outside the dashboard. The browser run looks for the new words of the phone. Checks: both typechecks, 7 of 7 of
the browser run and 2,467 of 2,467 root tests. Three planted faults were each caught.

The form in Settings takes no address at `http://localhost`, so the first try cannot be done by clicks yet. The second half
changes that, for the starter alone.

Not run: the real credential store, a real passkey, Safari, Firefox, Windows. No browser was enrolled in this run.

Next permitted step: the review of this half. The second half needs the pages in Settings and on the phone.

## 2026-12-26 · AR11.5: what the view did not say yet

Slice 4 of the page for a remote browser. Three facts are new in the view:

- `waitingFromAfar`: how many messages that the operator wrote in remote browsers wait. The same condition counts them for the view and for
  `chain_resume`. The view takes the number from a query that it makes anyway. Every page gets the number, and nothing of any message with it.
- `named`: whether the name of an agent is stored. A session that was started from a terminal has only a label. The page said "a proof"
  for a confirmed secret to such an agent, and the service said "only at the machine". Now both say the same.
- `tierFromAfar`: whether the tier of now was last set from a remote browser. Only the page at the machine gets it, because a tier is raised
  only there. It shows it beside the tier and in the dialog that raises one. A partial index on `dash_actions` finds the row.

What cannot be read is `null`, and the page then says that it is not known. Who chose the last tier is read for each new view and not kept,
which is one more statement (62 for a send, 97 for a wait that gets a text).

"Let them go on" now stands beside the message box of a remote browser, with the number, and works there with a proof. The action names the
number that the dialog shows. If the number moves meanwhile, the dialog stops and asks again with the new one. Without a known number the
button stays off.

After two reviews: a retry is compared by the number that it names itself, so it does not go out when another number waits now. A tier whose
stored origin is damaged or missing is not known. The dialog says why messages can wait on, and what a freeze holds.

## 2026-12-26 · AR11.4 step 5b: words for a link that cannot come back

Scope: the page for the two values of the link that the joining in step 7c gives, `bad_address` and `broken`, and the
sentences for every other value without a connection. The page only; the service is not touched.

- Both have a sentence in Settings and in the line above every page. Bad addresses lead to "Change addresses". After a
  fault only a new start of AgentRelay helps, and the page says so, also in the dialog of "Turn on".
- With either the page no longer says that a browser can get in, although the mode can still be on. "Try again" is not
  offered, because it makes no link. "Turn off", "Start over" and "Change addresses" stay.
- Only with a connection does the page say that a browser can get in. While the relay is away, does not know this
  computer, belongs to another copy or is just being connected to, it says so and that no browser gets in.
- A service that another copy replaced tries again by itself, so the line above every page stays silent about it, as it
  does while the relay is away. Settings says that turning access off and on takes the place back at once.
- Each new try of the service is `connecting` for a moment. While the relay stays away the page keeps the words of the
  outage, so they do not change with every try. Decisions read the real value.
- "Can get in" and the mark "On" belong to `connected` alone. For a value that the page does not know it says so.
- Over damaged data the page does not send the operator to "Change addresses", which cannot be used then.
- One function says whether a browser can be added now: only with a connection. Steps 5c and 5d use it.
- At 360 pixels the line stays inside the window in all four designs, also where the page itself is wider.
- The preview has a situation for bad addresses, and its fault now lasts as in the service.

Checks, with the epic merged in: both typechecks, 1,513 of 1,513 unit tests of the dashboard and 130 of 130 browser
checks of the small run. 39 planted faults in a copy were each caught, one of them only after a test was completed.

Not run: the page on the joined service, a phone, Windows, the root tests after the merge and the full browser run.

Next permitted step: the merge with the service side of step 5b, then the root tests.

## 2026-12-26 · AR11.4 step 5b: "Start over" after the security review

Scope: the service's side of the review. All of it can be reached only at the machine, and most of it only after somebody
edited the database. The page is fixed on a branch of its own.

- "Start over" writes over damaged numbers only when they are damaged at that moment. Before, one read that failed at the
  start looked like damage, and new addresses were then written over good ones.
- Where the number of the key set was taken out of the database, "Start over" said ok while the browsers, their pins and
  the access secret stayed. "Let back in" or an old copy of the files could bring the browsers back. Now all of them go.
- Without a credential store it changes nothing and says so.
- After a revoke over damaged numbers and "Start over", "Try again" says that it is done.
- It asks the store to delete the entries of every stored number, whatever mode stands in the database. Before, the old
  access secret stayed where somebody had written "revoked" or "locked" into it, and an old copy of the files could use it.

Known limit: an old access secret that is gone already is noted once more. When the store then refuses the deletion, the page
names the old key of a revoke although there is none, until "Try again" worked.

A limit that is older than this: "Start over" can only delete entries whose numbers and rows are still in the database. If
somebody changes the numbers of the epoch and of the keys there, and later puts back old files with their permit, access
opens with nobody in, and when the rows of the browsers were deleted too, the browsers come back. The credential store
gives no list, so the service cannot find such entries.

One expectation of an older test changed. While "Start over" deletes old entries, the page hears of "access" and "service"
in place of "service" alone.

Checks: the typecheck and all 2,328 tests of the full root suite pass, none skipped. 12 planted faults, one at a time in a
copy of the built files, were each caught by a failed assertion. After that one test was added and two were extended, for
three more faults, each caught. No program code changed, and only the `ar11-remote-*` files ran again: 516 of 516.

Not run: the unit tests of the dashboard, a joined route, a phone, a passkey, the real credential store and Windows.

Next permitted step: the check of this round by the reviewer.

## 2026-12-26 · AR11.4 step 6c: the screens of the remote page

Scope: what the page of a remote browser shows instead of the workspace, for
[issue #49](https://github.com/avidars2/AgentRelay/issues/49). It joins the enrolment (6b), the account (6a) and the dialogs (6d).

- `dashboard/src/live/remote/page.ts` decides which screen stands there. The screens are in `dashboard/src/shell/remote-gate.tsx`, and
  their words in `remote-words.ts`. They read `dashboard/src/shared/remote-page.ts` and never import the live client.
- **The screen follows the account and not the store.** After a lock, a removal, a revoke, a switch-off or ten idle minutes the
  page drops the view, the drafts, the selection and an open dialog. Before this step the last view stayed on the screen.
- The page takes a one-time link out of the address before anything else reads it, or takes a pasted one. Each step of the
  enrolment and each way to fail has a sentence. The operator is asked to compare all five groups.
- The page asks the browser to keep the screen on while the fingerprint is there, and says not to lock the device when it cannot.
- The sign-in opens no prompt by itself. The password leaves its field with each try, before any answer.
- A sign-out that was not saved says so on the page after it.
- The preview shows every screen with invented data, for example at `?remote&screen=compare#/A/overview`.
- The minutes after a proof work on the page of a relay. `minutes.ts` joins them with the account and the source. Their end is the
  one of the service's clock. An end counts only at an `account` without a time, and is asked for again on the next connection.
- An added browser writes one fixed mark, `agentrelay.window.here`, into the storage of its tab. By it a page that is opened again
  knows that its value is lost, and ends the time. The mark holds no time, no id and nothing of the account.

Two tests expected the heading "Connection problem" in a browser without an entry. It is now "This browser has not been added yet".
One browser check expected an empty storage of the tab. It now names the one mark. No other expectation changed.

Checks: both typechecks pass, 2,374 of 2,374 root tests, 1,493 of 1,493 unit tests of the dashboard, 130 of 130 browser checks of
the small run, 10 of 10 of the remote page and 9 of 9 of its screens, in the four designs at 360 and 1280 pixels. Of 41 planted
faults 37 were caught at once and two after a test was corrected. The other two changed nothing that the page does.

Not run: a prompt of a real browser, a real wake lock, a password manager, Safari, a phone and a real relay.

The review found one thing that had to change, and it is done:

- **A confirmed sign-out clears the page at once.** Before, the view and the minutes stayed until the goodbye after it, and a relay can
  hold that back. A sign-out that was not saved says so at the same moment.
- After another view was chosen at the machine the old view and an open dialog go at once. The new view comes by itself.
- Without a connection the view goes when the time of the sign-in is over. The page measures it from what the service said, so a clock
  that is set wrong changes nothing. This is a ruling of the orchestrator, listed for the owner.
- The screens of a browser that is not added have their own sentences, so two tests look for those now. A second link during an
  enrolment is told as dropped. A refused request empties the password field.

Checks after it, with step 7c merged in: both typechecks, 2,414 of 2,414 root tests, 1,512 of 1,512 unit tests of the dashboard,
132 of 132 browser checks of the small run, which now has two of these screens, 10 of 10 of the remote page and 9 of 9 of its screens.
23 more planted faults: 21 were caught at once and two after a test was completed.

A short check of these changes asked for three small additions. A later stop, a busy machine or too many tabs no longer takes "You are
signed out" away, nor the warning that the sign-out was not saved. Tests now show that such a goodbye holds through a broken
connection and ends with the next account, and that the sign-in also runs out while the clock on the wall stands still or goes back. After it:
the typecheck of the dashboard, 1,524 of 1,524 of its unit tests and 132 of 132 of the small run. Six more planted faults were each caught.

Next permitted step: the merge into `epic/ar11`, after step 5c, because two texts send the operator to "Let back in".

## 2026-12-26 · AR11.4 step 5c: the list of remote browsers

Scope: the list at the machine with rename and remove, "Revoke all", "Let back in" and the last events. Before that,
one change of the stored state. As in step 5b only the preview shows the page.

**The name and the date of the enrolment are sealed.** The operator chooses by them whom to let back in, and an
edited database could change both. They are in the second seal now.

- An entry with an edited or swapped name or date is out at the next start, and "Let back in" refuses it.
- A new name is sealed again, only over an entry that is whole. For a browser that is not in, the credential store
  is asked for its key. When that or the database fails, the name and the seal stay as they were.
- The old name of a browser with the seal that belonged to it brings that name back. The last connection,
  the last use and the state are not sealed.
- Nobody uses remote access yet, so nothing is converted. An entry from before this change counts as changed.

After the security review of the seal:

- Two rows with one id, or a row whose method or state is none, count as damaged, and access stays closed. Before, a
  table that was made again without its key could show one browser under a second name, and the operator would have let
  in the other one. A method that is none made the start throw.
- An entry that was changed is marked in the list and logged once for each run. The start and "Turn on" find it. After a
  revoke, "Let back in" first asks the service to hold each suspended entry against its key, and shows nobody before.
- Without a credential store a new name says so. It no longer says that the key is missing.

**The page.**

- "Let back in" chooses nothing at first, and its button is off until browsers or "Nobody yet" are chosen, so no key
  opens access by itself. It shows only what is sealed: name, method and the day the browser was added.
  It names the end of access that was shown, and another end takes every choice away.
- A changed entry can only be removed. When the entries cannot be checked, no browser is shown to choose.
- Each result of a removal has its sentence, also when the browser may come back after a restart.
- "Revoke all" waits for nothing else and does not ask about the freeze. It is there also while "Turn on" or "Let
  back in" still waits for the credential store, and ends that. After one of them got no answer it stays until access
  is open or an end is answered.
- Without a browser to let back in the dialog says why: after other addresses, or after a "Start over" that was not
  finished.
- "Add a browser" is a named place for step 5d.

Checks, with step 7b merged in: both typechecks, 2,362 of 2,362 root tests, 1,425 of 1,425 unit tests of the dashboard
and 130 of 130 browser checks of the small run. 103 planted faults in a copy were each caught: 50 at first, 21 after the
review of the page and 32 after that of the seal, two of these only after a test was added or both of two looks were
taken out.

Not run: the page on a joined route, a phone, a passkey, the real credential store, Windows and the full browser run.

**With step 5b merged in.** The place for adding a browser is there only while access is open and connected. Where it
is not, the page says why. "Let back in" says that a browser can be added once there is a connection, and over a fault
that none can be added. Its dialog says over a fault, as "Turn on" does, that nobody gets in before a new start. Three
older expectations changed: the preview has 32 situations, and right after a return the page says that the service is
connecting. Checks: both typechecks, 2,449 of 2,449 root tests, 1,577 of 1,577 unit tests of the dashboard and 130 of
130 browser checks of the small run. The root tests ran before the last change, which is only in the page. Eight
planted faults in a copy were each caught.

Next permitted step: the merge of step 5c, then step 5d.

## 2026-12-26 · AR11.4 step 5d: "Add a browser" at the machine

Scope: the QR code and the dialog in Settings that makes a one-time link, shows the fingerprint of the browser that used
it and adds that browser. The shipped program does not join the route, so the button is only in the preview.

- The code is made in the page by an encoder of our own: bytes only, error correction level M, versions 1 to 10. A
  longer link is refused, and the dialog then shows only the text. That starts at a hostname of 68 characters.
- The link is shown once. It is in the memory of the open dialog and goes when a browser uses it, when its time is over
  and when the dialog closes. Closing also ends it at the service.
- The dialog asks the service once a second. This question and the end of a link stand beside the rule of one request at a
  time. They wait for nothing, hold nothing back and leave the known state of remote access as it is.
- The fingerprint is shown only while the service says that a browser waits. The operator types its last two groups anew
  for each try.
- "Added" needs an answer that says so. When none comes the dialog says that nobody knows, and asks again.
- The time left follows whichever clock is ahead, as it does in the service.
- The preview has 15 more situations with an invented phone.

Two lines of the test of step 5b changed: "Add a browser" is no longer a missing button, and the names of its 22
situations are checked in place of their number.

Checks: both typechecks, 2,320 of 2,320 root tests, 1,413 of 1,413 unit tests of the dashboard and 130 of 130 browser
checks of the small run. 51 planted faults in a copy were each caught. For the longest text of each version the encoder
gives the same modules as the generator of macOS, and three of those codes are in the tests. The reader of macOS read the
codes from pictures of the preview in all four designs.

Not run: a camera of a phone, Safari, a joined route, a passkey, Windows and the full browser run.

The review found no must. After it:
- "Copy the link" says so also where the browser gives the page no clipboard.
- After a lost answer to "Add", neither a second try nor closing the dialog says that nothing was added. Closing tells
  what the service knows.
- A link in a form that cannot be right is not shown, and its enrolment is ended.
- Four protections that had no test have one.

Checks after it: both typechecks, 1,419 of 1,419 unit tests of the dashboard and 130 of 130 browser checks of the small
run. 10 more planted faults were each caught. The root suite was not run again.

**With steps 5b, 5c and 6c merged in.**

- The dialog stands once in the list of remote browsers, outside its rows. "Add a browser" opens it, and so does "Replace"
  in each row. It keeps a copy of the name, so it stays when the row goes.
- Both buttons are there only while access is open and connected. When the connection goes while the dialog is open, it says
  so, shows nothing of the link and offers only to close. Nothing is ended for it, and it goes on when the connection is
  back in time.
- When the removal of a replaced browser may not last, the dialog says it with the words of step 5c for a removal. Other
  sentences that steps 5b and 5c already had are theirs now too.
- The keyboard goes back to the button that was pressed. When that went with its row, it goes to "Add a browser".

Older expectations changed with this: where the button stands, one row about a relay that cannot be reached, the shared
sentences, the 47 situations of the preview, and "Revoke all" and "Add a browser", which are no longer missing.

Checks: both typechecks, 2,449 of 2,449 root tests, 1,680 of 1,680 unit tests of the dashboard, 132 of 132 browser checks
of the small run. Six more planted faults were each caught. Of the full browser run only the 15 tests over the ordinary day
were run, which open Settings too, and 13 passed. The control check of designs A and C fails in Overview, where clicks in
an open dialog run out of time. It fails in the same places on `epic/ar11` without this step. Settings has no dead control.

Not run: a real relay with this page, a phone, Safari and Windows.

Next permitted step: the merge into `epic/ar11`.

## 2026-12-26 · AR11.5: a limit for actions without a proof

A remote browser could send free actions as fast as they were done. The worst case was setting an agent to the tier that
it already had. Each one raised the version of the access rules, so approvals ended and the operator at the machine was
refused each time as out of date: 116 of 116 tries in one minute.

- The door of the relay counts actions without a proof of their own: 10 at once and 5 a minute for one browser, 15 and
  10 a minute for all together. The strict numbers, until the owner has chosen. They stand in one constant.
- "Freeze all", ending remote access and an action with its own proof are never refused by it. What an earlier proof
  covers counts.
- The same tier or role communication limit from a remote browser keeps its row and raises no version.
- "Freeze all" from a remote browser while everything is frozen raises no version and leaves no row, so "Revoke all" with
  a freeze then leaves only the record of the revoke. At the machine it does both, as before.

Six older test files changed in how they are set up, because they send
more than ten free actions on a clock that stands still. One test resumes work first, because the freeze after it left no
row otherwise. The rules are in
[the channel document](ar11/channel.md#actions-without-a-proof-of-their-own).

Open for the owner: the numbers, whether pausing or revoking one chat should count, whether a message that no chat has a
place for should be refused, and whether the machine should show that a browser ran into the limit.

After the security review, which found no way around the count:

- A second "Freeze all" no longer stopped a resume that was waiting for its touch. Now every freeze ends the open requests
  for a proof of an action, and at the machine a repeated one raises the version again.
- "Nothing changed" from a remote browser no longer marks the tier as last set from there.
- A refused action could throw out the entry of another browser, which then had its ten back. Room is made only for an
  action that goes on, and whether a browser is signed in is asked by its id.

Known: when the steady clock gives no number, no session holds, so everything from a remote browser is refused, the two
stops too. It was so before this step. While one browser freezes without end, no other one can finish a proof. The machine can.

Checks after it, with the epic merged in: both typechecks, 2,491 of 2,491 root tests. Ten more planted faults in a copy were each
caught by a failed assertion. One test of this step was turned round: the same tier from afar leaves the mark as it is. "Freeze on"
costs 7 statements again. In a flood of one minute no try of the operator at the machine was refused over the same tier, and one of
119 over the freeze, the one that met the first freeze.

Not run: a browser, a phone, a real passkey, the real credential store, a real relay and Windows.

Next permitted step: the check of this round by the reviewer.

## 2026-12-26 · AR11.4 step 5d: the page after its review

- "Replace" said "Remove it first" whatever had happened to the old browser. When that one was removed meanwhile, the
  dialog now says so and offers only to close, because a new link for it would be refused. When it was signed out or
  suspended, it offers a new link. The page reads the list again at that end, since its copy can be 10 seconds old.
- "It takes the place of …" goes when the link is over.
- When the connection goes after "Add" was pressed, the dialog says that the answer can still come and that the list
  shows whether the browser was added. Until now it said that no browser can be added.
- A new test covers a connection that goes while the link is still asked for. That already worked.

Not built: "stopped" still always reads as a fault, also when the service is only being stopped. The service tells them
apart by the link in its answer, "broken" only after a fault, and the page leaves that out. No service answers this page
yet, so it belongs to the step that joins them. The link also stays on the page after 90 seconds without an answer,
when the service has ended it.

Two older expectations changed, both for the sentence "Remove it first". Checks: both typechecks, 1,685 of 1,685 unit
tests of the dashboard, 132 of 132 browser checks of the small run. Four planted faults in a copy were each caught. The root
tests were not run, because the change is only in the page.

## 2026-12-26 · AR11.4 step 6e: "Revoke all" on the remote page

Scope: a remote browser can end all remote access, for [issue #49](https://github.com/avidars2/AgentRelay/issues/49). The service has
had its side since step 4b, and nothing changed there.

- "Revoke all" is in the menu "This browser" and on the page of the sign-in, so also after a sign-out and without a proof. It always
  asks first, also whether to freeze all work. The button that does it never has the focus when the question opens.
- **Only the sealed answer of the service is "Done".** It has to name the request, come on the connection on which that was said, and
  have exactly the right form. A goodbye, a closed connection or a time that is over never says it. The page then clears the view.
- `dashboard/src/live/remote/revoke.ts` keeps the request and sends it again on each new connection for ten minutes, also after a
  reload. It is in the local storage: a random id, the epoch, the freeze, the time and the workspace. None of them is a secret.
- A sealed goodbye `revoked` or `locked` without the answer stops it. The page says that access has ended, and with a freeze that
  nobody here knows whether work is frozen. `off`, `removed` and `idle` do not stop it.
- After ten minutes the request is gone and the page says "Not confirmed". A new one needs the question again. The design wanted "Send
  it now?" for the old one. The orchestrator ruled that an entry older than ten minutes is dropped.
- When access was let back in since, the service refuses the old request by its epoch, and the page says that it did nothing.
- One line in `source.ts` lets the two answers through to their reader.

No expectation of an older test changed.

Checks: both typechecks, 2,433 of 2,433 root tests, 1,631 of 1,631 unit tests of the dashboard, 132 of 132 browser checks of the small
run, 11 of 11 of the remote page and 17 of 17 of its screens, in the four designs at 360 and 1280 pixels. Of 28 planted faults 26 were
caught at once. One showed a test that was not complete, and it was caught after that. One showed a check that was made twice in the
code, and the second is gone. Five more runs after these two changes were each caught.

Not run: a real service behind a real relay with this page, Safari, a phone and a screen reader.

What stays open: between a goodbye and the next connection the page says "You are signed out" or "Reconnecting" and has no "Revoke all".
Part 5's slice 6 adds it there. A relay can hold back every request, and then only the machine helps.

The review asked for small changes, and they are done:

- "Agents keep working." stood where the page cannot know it, because the work can have been frozen before. The question, the answer and
  the screen for "off" now say only that this did not freeze the work.
- When access was let back in, the page says that the machine does not carry out this request now, and that an earlier try may have
  ended access. Before, it said that the request did nothing.
- "Try now" is there only without a connection. Beside "Stop sending it" the page says that the revoke may still happen.
- A kept request from a clock that was set back since is still not sent. The page now says that it was never confirmed.

Four lines in the tests of this step changed with that: three stated the old sentences or the button, and one said that such a request
goes without a word. Two more name a new field. Three protections that had no test have one. A second tab that was loaded with the same request goes on sending it
after "Stop sending it" in the first one. It shows its own screen.

The counts of the runs on the merged revision are in the pull request.

Next permitted step: the merge into `epic/ar11`.

## 2026-12-26 · AR11: the browser check for dead controls starts at the machine again

Since the page of a remote browser came into the preview (#177), the check could choose that page in the menu "Simulate"
and stayed on it. "Reset" keeps that choice on purpose. What works only at the machine was off from then on, so designs A
and C failed in Overview, and the sections after it were checked only as in a remote browser, in all four designs. The
check now goes back to the page at the machine before each control. The page is not changed.

Checks: both typechecks, 1,641 of 1,641 unit tests of the dashboard, 133 of 133 browser checks of the small run and 314 of
314 of the full run. The new test of the check fails without the change. The root tests did not run.

## 2026-12-26 · AR11.5: the owner's numbers for actions without a proof

The owner raised the limit, because ten actions at once are too few. One browser now has 20 at once and 10 a minute, and
all together have 30 and 20 a minute. Before it was 10 and 5, and 15 and 10. What counts, what never counts, the two
answers and the entries for each browser are as before.

So one browser can do at most 620 of these actions in its first hour and 600 in each one after it, and all together 1,230
and then 1,200. With the largest text to four chats, the costliest case measured, that is about 5 MB and 11 MB an hour
in the store. Sending the same value again still ends no approval.

The tests follow the numbers and prove the same things. A new one lets 400 browsers come and go and finds eight entries.
The test of the request frames is again as it was before the limit, since 14 bodies fit into 20.

Not run: a browser, a phone, a real passkey, the real credential store, a real relay and Windows.

Next permitted step: the merge into `epic/ar11`.

## 2026-12-26 · AR11.4, step 7d, second half: the whole path by clicks

Scope: the rest of the practice try and of its browser run, [issue #49](https://github.com/avidars2/AgentRelay/issues/49).

- **Addresses at localhost in the form.** The service tells the page at the machine that they are allowed. It does so only
  when the assembly was given `localPage`, which only the starter gives. The form then takes `http://localhost` and
  `ws://localhost`. The service still decides by itself, and the shipped program refuses them as before.
- **The browser run** goes the whole way by clicks: set up, turn on, the link and its QR code, the passkey, the groups, an
  approval with a proof, a button that is off with its reason, the relay away and back, "Revoke all", "Let back in".
  One stand-in stays, for a computer whose cryptography fails.
- **A sign-out through a relay that drops the answer** ends in the sign-in screen, in three tests. A relay that also keeps the
  connection open delays it by up to a minute.
- **`node dist/try/main.js remove`** removes the practice folder and its entries in the credential store. The practice
  notes the name of each entry before it makes it. Only those names are deleted, and only with the id of this practice in
  them. It lists them, asks once, and refuses while the practice runs. It touches no passkey. It cannot
  reach a real entry, because the store of the practice has another service name.

Found, and not changed here:

- When no answer to a sign-out comes and the relay lets no new connection through, the page keeps the old view on the
  screen, with buttons that are off. The service has ended the sign-in.
- On a phone of 390 points the design "Catch-up" is 1004 wide. A high dialog then ends below the screen until one zooms
  out. "Workspace" and "Mission Control" fit.
- In "Command Center" the page Overview has three columns side by side. On a phone only the first is seen in full.
- Later: both designs fit a phone since the entry
  "2026-12-26 · AR11.5: the four designs at the width of a phone".

After the security review:

- `remove` works after a crash. It passes a lock that a crash left with two names, and it repairs the database. When a
  lock is left whose process number belongs to a program that runs, it says so and names the file to delete. The lock
  of the service is not changed.
- It takes the lock first and reads the names under it, and again after the yes. A practice without a state folder gets
  one for the lock, so no other start gets a folder that is going.
- A copy of a practice folder is refused, because its entries belong to the original too. The practice notes the number
  of its folder in `origin.json` before it has an id. A copy brings the file along and has another number.
- Only what the practice made is deleted. Everything else stays and is named, also inside `state`, and also when it came
  while the question stood. The mark goes last, so the next `remove` finishes what one before it began.
- When something stops it, it says how many entries are deleted already.
- "Command Center" fits a phone of 390 points: its readings in the top strip now scroll inside the strip. The browser run
  needs no zoom any more and checks the width of every page.
- The test that lists who names the fact about localhost also finds the name when it is put together from parts.

The planted faults and the runs are in the pull request, because they were made on the merged revision.

Not run: the real credential store, a real passkey, a camera, Safari, Firefox, a phone, Windows.

Next permitted step: the review of this half. Then the owner's first try.

## 2026-12-26 · AR11.4: no stop without a sign-in

The owner decided that a remote browser whose sign-in has ended can neither freeze all work nor revoke all remote access.
"Freeze all" already needed a sign-in. "Revoke all" did not, and that was in two places of the service:

- A locked page could send it. Now it gets the fixed refusal of a failed proof, whatever else is in the request, and nothing is done.
  The connection stays, because the page can hold a request from before the lock and the operator signs in on that connection. The
  refusals count among the 32 texts before the first view, and the ten minutes of a locked page do not get longer.
- A page whose 30 days ended while it was connected could still send it. Now it hears `expired`, as for everything else.

A signed-in browser revokes as before, without a proof, also with a request that was refused on the locked page. "Revoke all" and
"Freeze all" at the machine are not changed. The decision is noted in ADR 0003, the brief and `channel.md`.

The review found an older fault, and it is fixed. When the time after a proof had just ended and the line of the page was full, a
revoke was carried out and its page heard `slow` in place of the answer. The revoke now comes before the look at that time.

What a lost sign-in costs: in an emergency the operator signs in first, or goes to the machine.

Expectations of older tests changed where they stated that such a page may revoke. The pull request names each.

Not changed here: the remote page. It still offers "Revoke all" on the page of the sign-in, and it takes the refusal there for a fault
and connects again. Its own change belongs into `epic/ar11` together with this one.

Next permitted step: the security review.

## 2026-12-26 · AR11.5 step 6: a remote page without a current view, and the goodbyes

The owner decided today that a browser whose sign-in has ended has neither "Freeze all" nor "Revoke all". This turns his earlier answer
around, and step 6e with it.

- The page of the sign-in, and every other screen without a sign-in, has no stop. One line says that both are there after the sign-in.
- A "Revoke all" that got no answer is kept for its ten minutes as before. It is sent only while this browser is signed in. On the page of
  the sign-in it says that it goes out right after the sign-in, and "Stop sending it" is there. The sign-in stands in front of it now,
  because the old order would have hidden the way in. After a sign-in on the same connection it waits for the first view, because the
  tries of the sign-in count among the 32 texts before that one. When no view comes for 8 seconds, the page makes a new connection and
  sends it there at once.
- "Sign out" puts the view away with the press. The page says "Signing out" and claims nothing more until the machine has answered. Without an
  answer it says that nobody here knows, also when no new connection comes through. Before, the old view could stay for minutes.
- A sign-out that got lost is not forgotten. A mark in the storage of the address is set with the press. As long as it is there, the page shows
  no view and sends the sign-out again on each connection that is signed in, also after a reload and after access was switched off and on. It
  goes with the confirmation or when the machine says that this browser is not signed in, so a later sign-in stays. Without an answer for 20
  seconds the page makes a new connection.
- A signed-in page has both stops before its first view. "Freeze all" goes with the lowest versions, and the dialog says that the page does
  not know whether everything is frozen already. A lost answer is retried there with the same identity.
- With an old view after a reconnect the page says from when it is. Only a freeze, a pause, a rejection and the end of a working
  session can be sent, and only after this connection has said that he is signed in. The source refuses every action before that, whatever
  a button offers. Without a connection nothing can be sent.
- After a goodbye the page ignores every view until the source reports something else. The source drops a view that comes
  without a sign-in, so a page that is drawn anew finds none either.
- After a new sign-in an action without an answer has a general sentence. The service's text from before could name something that a stricter
  view hides. While the page is locked, an action whose answer is still awaited is told too.
- "Agents keep working." is gone from the menu and the pages of the sign-in. They say only that this did not freeze the work.

The refusal of the service for a stop from a locked page is the step above. It names no request, so
the page takes a refusal during a sign-in for the answer to that sign-in only.

The browser run of the whole path now also loses the sign-out itself: in a relay that drops every text of the page from then on, with a
reload in between, and in one that lets no new connection through. The old view that step 7d still found on the screen there is gone.

Not tried: Safari, a phone and a screen reader. The counts of the runs on the merged revision are in the pull request.

Next permitted step: the review of this step.

## 2026-12-26 · AR11.4: five wrong passwords end only their own browser

The owner decided that five wrong passwords end remote access only for the browser they came from. Before, five of all
browsers together ended it for everyone. That mode of all remote access, "locked", is gone.

- The fifth wrong password suspends its browser. Its connections all hear `locked`, its sign-in and the time after a proof end, and
  the relay's next list leaves it out. No password of it is checked any more.
- The other browsers keep their connections, sign-ins and minutes. Remote access, its epoch and its access secret stay.
- The count belongs to the browser. A new connection, a second tab, the proof of an action and a restart do not start it again. A count of
  five that a crash left behind suspends that browser at the next start.
- It comes back only by "Let back in" at the machine, with no proof and no tries. The bound of five passwords that wait or are being
  hashed for all browsers together is as before.
- When the database cannot take the suspension, the machine says that it is not saved, and it is repeated each minute. The others are not
  touched, also not by a restart. At first the permit was destroyed then, as for a removal, and the review found that one browser could
  so end access for all. The permit protected nothing: a try is stored before its password is checked.
- A browser that is out keeps its count until it is let back in. The list of "Let back in" says it there too.
- Settings says at that browser why it is suspended, and the log names it. The page of the browser says that access ended for this
  browser. Nothing else of the pages changed.

ADR 0003 has this decision and the owner's answer that a one-time key counts as a sign-in, if not more. No one-time key is built.

What it costs: each browser with a password has five guesses of its own now.

Expectations of older tests changed where they stated the old rule. The pull request names each.

Next permitted step: the security review.

## 2026-12-26 · AR11.4: an unsaved removal takes no later permit

The review of the step above found an older fault. Where the folder of the service cannot be synced, a removed browser stays noted as
not saved for sure. When the operator then opened access again, the repeat a minute later destroyed the new permit, and nothing said so.
The next restart ended access for everyone.

Now "On" and "Let back in" first finish such a removal: they write it again and ask the credential store again to delete the key of that
browser. When the folder is synced or the key is gone, the removal holds, and its repeat leaves the new permit alone. When neither
worked, they write no permit, access stays closed, and the page says why and what to do. The same goes for what an earlier run left, because
a new run cannot know whether its removals were synced. A removal after the return closes as before.

What it costs: where the folder can never be synced and the store never deletes that key, access cannot be opened again. Where only
the folder fails, nothing is refused.

One limit stays, and it is older than this step. Access was off before the removal, neither the disk nor the store took it, and then the power
fails, or the service restarts when the database could not be written. Nothing is left that knows of the removal. That browser is in the
list again, and the next "On" lets it in. Until then the machine says that the removal is not saved.

Next permitted step: the security review.

## 2026-12-26 · AR11.5 step 6: "Sign out" is for every tab

The check of the step before found that another open tab of the same browser kept its view, and could still freeze, while a
sign-out was lost.

- A tab hears of the mark by the storage event of the browser. It puts its view away at once. After two seconds without an end it sends
  the sign-out itself, once on each connection. The tab with the press goes first, because only its answer says whether the sign-out was saved.
- When the mark is gone and the tab has heard no end, it makes a new connection, which tells how it stands.
- With a mark no view is shown before the account of a new connection, also after "Try again". The service sends its account first, so this
  could not happen with it.
- A sign-in made in a tab takes the mark of another tab away. Before, such a mark could end the new sign-in.
- Without a storage no other tab hears of it, and the tab with the press can end a later sign-in made in another one. That stays so,
  because it errs on the safe side.

Not tried: Safari and a phone.

Next permitted step: the read of this step.

## 2026-12-26 · AR11.5 step 8: the browser checks of the remote page

Tests, and one sentence of the page.

- **The page of a remote browser in the matrix.** All designs and scenarios at 1280 pixels, one with the stricter view, and at 390 what
  fits a phone today. The smoke set has one cell for each design, so it has 137 tests and takes as long as before.
- **The control check from afar** in five scenarios for each design. All 11 passed once in each design, and they would nearly double the
  full run. "Let them go on" is on from the start in only one of them, "Your own computers", so the check looks at its dialog there.
- **In the preview:** the minutes after a proof together with "Freeze all", "Let them go on" with its number, and the line about remote
  access above every page at the machine.
- **The built page under the policy of the relay:** both stops before the first view and none without a sign-in, an old view with its
  time, twelve goodbyes, "End now", and a dialog and the menu in each design.
- **The whole path:** five wrong passwords suspend only their browser, the other one keeps its connection, and "Let back in" brings it
  back. A new tab and a reload hear the same after a removal, a suspension and "Turn off".

What does not fit a phone at 390 pixels, and is a step of its own: design "Catch-up" is 1031 wide, and Overview of "Command Center" cuts
off its second and third column. Most controls of the workspace are lower than 44 pixels. No test expects this.

Two more gaps at 390 pixels, both in the matrix of the preview. Overview of "Mission Control" is left out, because on its map the focus
lies outside the window in some runs and not in others. "Workspace" is left out on every page, because two controls that
only the preview has make its bar wider than a phone. Its built page is checked at 390 and fits.

Later: the entry "2026-12-26 · AR11.5: the four designs at the width of a phone" closes these gaps, and the matrix
has all four designs on a phone. That entry names what is still lower than 44 pixels.

The sentence: the service gives a browser that is out no answer, so a new tab or a reload cannot know why it gets no connection. It said
that the browser may have been removed. Now it says "removed or suspended", and also that remote access may be switched off there. The
words are the same in every case.

Not tried: Safari, a phone and a screen reader.

Next permitted step: the review of this step.

## 2026-12-26 · AR11.5: the four designs at the width of a phone

Styles, tests and one line of code. From 360 pixels up no page of a design is wider than its window at normal text size, and the keyboard
reaches every control. With a mouse nothing changes at 1280 and 1600.

Decisions:

- Each design stacks in its own way. "Command Center" keeps its rail at the side and has one column on its Overview below 1200.
  "Workspace" lets the words of its navigation flow. "Mission Control" has its tabs in a grid and the panel above the map. "Catch-up"
  keeps its three groups, and its navigation wraps below 1100. What the four share is in `dashboard/src/styles/narrow.css`.
- Controls are 44 pixels high up to 768 pixels and on every screen that is touched. Lower are a link inside a sentence, the parts of the map
  of "Mission Control", and the name of a task whose whole card or row opens it.
- The line of code is in "Mission Control": when the keyboard gives the focus to a part of the map, the page scrolls the map into view.
- On a phone a machine is a block with all six values, each under the name of its column. A test compares these names with the
  heads of the table, because they stand in the style file a second time.
- A name of 40 characters and a folder of 200 break inside the page.
- A section keeps a height that grows with the text. When the bar and the navigation leave less than that, the frame around them scrolls.
  Before, text at 200 percent left about 80 pixels of a section.
- The limits are in pixels, so a desktop with large text keeps its layout. No test covers that.
- There is one matrix. It has every page at 360 and 390 in all scenarios, and at 430, 768, 1024 and 1100 in two, each at the machine and in
  a remote browser. `dashboard/e2e/widths.spec.ts` has dialogs, menus, long names, large text, the map and the touch.
- Tests of step 8 became stricter and none looser. They now include every design on a phone.

Results on `21af1ed`. The commit after it changes only this log. The browser commands run in `dashboard/`.

| Command | Result |
| --- | --- |
| `npm run typecheck`, in the root and in `dashboard/` | pass |
| `npm test` in the root | 2534 of 2534 |
| `npm test` in `dashboard/` | 1779 of 1779 |
| `npm run e2e` | 141 of 141 |
| `npm run e2e:full`, with the matrix and `widths.spec.ts` | 710 of 710, in 18 minutes |
| `npx playwright test -c e2e/remote.config.ts` | 28 of 28 |
| `npx playwright test -c e2e/integration.config.ts` | 15 of 15 |
| `npx playwright test -c e2e/path.config.ts` | 18 of 18 |

At 1280 and 1600 the place and the computed style of 549,930 elements were compared with `d9b4492`. None differed. Each of 25 planted
faults was caught, seven of them only after a check was made stricter or the fault was planted correctly.

Limits:

- With text at 200 percent, in a window of 390 by 844, a section is 656 to 736 pixels high. That is its size. Before any scrolling 102 to
  261 pixels of it are in sight, and none in "Catch-up" outside the Overview. After one swipe the page is usable.
- At 200 percent Agents, Approvals and Settings of "Command Center" scroll sideways inside the page, by 39, 63 and 66 pixels. The page
  itself does not.
- In a short window the frame scrolls, and the bar with it. With the line about the last proof, "Freeze all" can leave the window in
  "Catch-up" at 390 by 664, and in "Workspace" and "Catch-up" at 360 by 560. One swipe brings it back. The tests use a height of
  844 only, so they show that it stays in the window at that height.
- A screen reader that moves from cell to cell can hear the name of a machine's column twice. This was seen in the tree that Chromium
  gives to a screen reader.
- Not run: a real phone, Safari, Firefox and a screen reader. For a phone held sideways nothing was built.

Next permitted step: the merge of this step into the epic branch.

## 2026-12-26 · A working session without an end

Scope: a step of its own that the owner decided today. A working session had one of five lengths, 7 days at most. For a chat on
a computer that stands next to him he wants one that goes on until he ends it.

- **The choice.** "No end" stands beside the five lengths, when a working session starts and when it is extended. Eight hours stay
  the default. The pages show "No end" in place of a time.
- **Who can have it.** Chats of this computer, and chats of a computer that both sides have marked as the operator's own. A
  chat of any other paired computer never can. When it is not known where a chat joined, the answer is no.
- **Tier C.** A working session at tier C without an end needs a confirmation of its own, `noEndConfirmed`, beside the one of
  tier C. It is asked at the start, at an extension and at a raise to tier C. The terminal can neither create such a
  working session nor raise one to tier C.
- **What ends it.** Revoke, a length that is chosen later, and for a chat of an own computer the end of the mark, of the trust or
  of the pairing on this computer. The service checks this again at each start. "Freeze all" stops it from sending, as before.
- **Removing the mark** ends the working sessions of that computer at once, and its dialog says how many end and how many of them have no end.
- **Between own computers** the message about a chat says `noEnd` beside a `left` of 7 days. A computer with an older AgentRelay
  reads the 7 days, counted again from each message. Tier C falls back to B on the other computer until it is confirmed there.
- **When home goes silent.** Home alone ends a copy, and after the trust was removed there it cannot say so. So a copy without an end
  ends here when home was not heard for 7 days, the longest time that every copy had before. It comes back by itself when home is
  heard again and still keeps it. A new table, `dash_own_heard`, holds the time. The security review found this, and the
  orchestrator chose the strict way.
- **The store.** `task_grants.expires` may now be empty. The table is rebuilt once at the start, in one transaction. If that
  fails the old table stays, and the page says why "No end" is not offered.
- **Words.** The entry "Working session" in [CONTEXT.md](../CONTEXT.md) names the bounded length as the default and this as the
  exception, in the words of the owner.

Unchanged: the five lengths, tiers, role communication limits, wakes and chains. A chat that returns or replaces
another starts at 8 hours.

Not run: a try with real chats or with two real computers.

The security review found no fault that had to be fixed and four that should be. They are fixed, with a test each.

Next permitted step: a short check of the fixes, then the owner decides about the merge.

## 2026-12-26 · AR11: main with the working session without an end is merged in

Scope: `main` at `8489488` is merged into the epic. Both sides had changed eleven files, and both meanings stay. The code of AR11 read an
end as a number. In JavaScript `null` compares as 0, so a working session without an end counted there as one that was long over.

- **What the rule reads.** The service and the page now ask the helpers of `session-end.ts`. A chat without an end runs, holds its role
  and gets the messages for it. Any length is an earlier end for it, so to choose one from a remote browser is free, as every earlier end is.
- **With a proof.** The owner decided on 27 December 2026 that a remote browser can take the end of a working session away and start one
  again without an end, also at tier C, see [decision 22](adr/0004-remote-browser-moves.md#22-a-working-session-can-lose-its-end-for-one-proof). The move is `no_end`. It always needs a proof of its own, like a later end. The service decides as before which chats may have none.
- **Only at the machine.** A new client gets no working session from a remote browser, with any length
  ([decision 23](adr/0004-remote-browser-moves.md#23-a-new-client-is-let-in-only-at-the-machine-with-any-length)). A change of tier that carries
  `noEndConfirmed` counts as a raise, also when the tier goes down. That word beside a length is the move `no_end_mixed`, which no page
  sends. The door refuses these, and the action layer refuses them again.
- **Copies.** A copy from the operator's other computer arrives with no end and with what its home says. Its home alone gives it a length.
  The 7 days without a word from home are unchanged.
- **The practice.** The made-up agents of the starter in `try/` have eight hours, and nothing there reads an end.

The scan for comparisons without the helpers knows eight more lines by file and exact text. All of them are about a sign-in, a proof
request or a one-time link.

## 2026-12-26 · Remove an old chat from the list

Scope: an action for the operator that takes a chat off the list of agents, and a page that says what keeps a chat there. The owner
asked for it, because his old chats stay with "Working session expired".

- **What keeps a chat on the list.** The rule is the old one: a running working session, a connection, the place of a primary, or an open
  task that the chat owns or directs. The page counted only tasks that a chat owns. Machines and Agents now name every reason.
- **What the action does.** In one transaction it closes every open task of the chat as replaced, ends the leftover working session and
  so lets the rule drop the chat. There is no new table and no migration. The history, the messages and the closed tasks stay, and what
  the chat left behind keeps its name, marked "no longer listed". A page of History brings the names of its agents, so
  an entry keeps its name also after the view has no task or message of the chat any more.
- **What refuses.** A running or paused working session, also one without an end, the place of a primary, a connected chat, a task that runs or has an unknown
  outcome, a task shared with a chat whose working session runs, more than 50 open tasks, and anything that changed since the dialog
  opened. The service checks each of them again. The page shows the reason as text beside the grey button.
- **A chat that connects again** is a new client. It gets no role, task or approval back.
- **A chat of another computer** is removed from this list only. The other computer is not told of the removal. It learns that
  the chat has no work here any more. A chat of a
  computer marked as his own comes back here with a new working session there. With the same one it stays out while the pairing
  lasts, as after "Revoke".
- **The preview** follows the listing rule of the service from now on. Eight expectations that an agent without work stays listed were
  changed for that, with the agreement of the orchestrator.

Not built: a block on the return of a chat, and removal from another computer or by an agent.

Known limits: an old builder whose orchestrator still works cannot be removed before its shared task is closed, handed over or the
builder is replaced. A task that starts to require a closing one after the dialog opened is not named, and the service does not check it.

Not run: a try with real chats or with two real computers. No person looked at the page in a browser.

The security review found nothing that had to be fixed and one point that should be: a removed chat of an own computer came back by
itself when a second session of it, which was over and not listed, was extended at home. It stays out now, and "Revoke" follows the
same rule. The dialog also names the other chat of each task, and the page names a replacement of the agent as a way out.

Next permitted step: a short check of the fixes, then the word of the owner about the merge.

## 2026-12-26 · AR11: main with the removal of an old chat is merged in

Scope: `main` at `a84902c` is merged into the join of AR11, as a second merge commit, so one review covers both.

- **With a proof.** The owner decided on 27 December 2026 that a remote browser can remove an old chat from the list, see
  [decision 24](adr/0004-remote-browser-moves.md#24-an-old-chat-is-removed-from-the-list-with-one-proof). The move is `remove`. A proof for something
  else, given within the set minutes, is enough. The action checks every rule itself, as for a removal at the machine, and the dialog on the
  phone names every task that closes.
- **Names of chats that are gone.** The view and a page of History send them like the name of any other agent: as they are in the full
  view, masked in the stricter one. Their ids and the id of their computer are sent as they are.
- **A page of History** has a list of its fields now, like the view. A new field in the contract stops the build until somebody decides about it.

One more decision of the same day came with the join, as a commit of its own. A remote browser can raise an agent from tier A to B with a proof of
its own, see [decision 25](adr/0004-remote-browser-moves.md#25-an-agent-is-raised-from-tier-a-to-b-with-one-proof). The move is `tier_to_b`,
decided from the stored tier. A raise to tier C stays at the machine, and a lower tier stays free.

The rule now has 75 moves: 24 are free, 17 cost a proof and 34 are only at the machine. Before the joins it had 71, 24, 14 and 33. The
orchestrator was told of each existing expectation that changed. Which of the new moves an earlier proof covers is a ruling of the
orchestrator that the owner has not confirmed.

After the security review `no_end`, `remove` and `tier_to_b` got a second guard. The action asks in its transaction whether a proof stands
behind it, and for a tier it reads what is stored then. So a request that was judged while the agent had a higher tier raises nothing. The
review found nothing that had to be fixed. Old sentences in the records about what is built are corrected too: remote access is
joined into the program and not switched on.

The owner also tried remote access at the machine that day with a second browser and a passkey, said that it passed, and opened 11.6 to 11.8.
The records of AR11 say so now.

Not run: a phone, Safari, a real passkey, the real credential store, Windows, the starter, and real chats without an end.

Next permitted step: a short check of the second guard, then the merge into `epic/ar11`.

## 2026-12-26 · AR11.7: the practice starter without a relay of its own

Scope: a second way to start the practice workspace of `try/`, for stage 2. The owner reaches it from his phone through a relay that
runs somewhere else.

- **`node dist/try/main.js own-relay`** starts the service on the practice workspace and no relay. The operator types the addresses of
  the page and the relay in Settings, as in the program later. Nothing about the relay stands on the command line or in the environment.
- **Addresses.** `localPage` is off, so the rule of the shipped program decides, and it was not changed. It refuses `localhost`, names that end in
  it and loopback numbers. The two sentences in Settings for a refused address now name localhost and numbers
  such as 127.0.0.1, but not in the usual way, where localhost can be used.
- **The same practice.** The folder, its checks and the store label `practice` are those of the usual way. The port of the practice relay does not
  have to be free. Addresses at `localhost` from an earlier try open nothing, until "Change addresses" replaces them. The command says so.
- **One way at a time.** The usual start refuses a practice whose stored page or relay is somewhere else, before anything of it runs, and names
  the word. The security review found that such a practice connected by itself, while the screen spoke only of localhost and `relay off` did not cut it.
- **Words of the command.** `link` stays. `relay off` and `relay on` answer that the relay is not a part of the program.
- **`remove`** clears a practice of either way. Before it asks, it names what it cannot remove: the passkey for a page somewhere else, and
  what runs at the hosts of the page and the relay, which still knows the id of the workspace.

But for that refusal the command works without a word as before, and its tests are unchanged. The shipped program still cannot turn remote access on.

Known limits: a name that leads to this computer through the name service is not noticed. In the usual way the settings still take addresses
somewhere else. Whoever changes to them while it runs is connected there, and `relay off` does not cut that. The command says so with the host
when the service first turns to that relay. After `relay off` it says so again, with the two ways to end it: "Turn off" in the
settings, or a stop of the command. The next usual start is refused.

Not run: the starter with the real credential store, a connection to a relay on a real host, TLS, a phone.

Next permitted step: a short check of the changes after the security review, then the merge into `epic/ar11`.

## 2026-12-26 · AR11: the relay is measured and tried behind a router that ends TLS

Scope: step S2 of the way to stage 2, for [#52](https://github.com/avidars2/AgentRelay/issues/52). The relay's product code is unchanged.
Everything ran on one computer over loopback.

- **A stand-in for the host's router**, in `tests/ar11-relay-host-kit.ts`. It is made with Node alone, with a certificate that the test makes. It
  ends TLS, sets `X-Forwarded-Proto`, can cut a quiet connection and can start the relay for a request that finds none. Eight tests in
  `tests/ar11-relay-host.test.ts` run the relay behind it, two of them with the relay as its own process.
- **Four properties of the host are assumptions:** `PORT`, TLS and `X-Forwarded-Proto` at the router, a cut after about a minute without
  traffic, and a stop after 30 minutes without a web request. Nobody looked them up or tried them.
- **The cut of a quiet connection is no problem.** Relay, service and page each send something every 20 seconds, in both
  directions of both connections. The test runs the real times ten times as fast.
- **The stop after 30 minutes is not prevented by the service.** Its WebSocket makes no further web request. When the process ends, the service asks
  for a challenge after 1 to 1.5 seconds and wakes the relay with that. So the relay hardly sleeps while the service runs, and
  every 30 minutes without a request all connections break for some seconds.
- **Figures** are in [relay/README.md](../relay/README.md#measured), with the command that measures them again: 66 MB with the service alone, 99 MB with
  32 pages, and 23 ms of processor time in a quiet minute with 32 pages.

A first run of the measurement showed no processor time at all. Two questions to the process at once had shifted its answers by one. Each
question has a number now, and the figures are those of the second run.

Not run: a real host, Linux, a container, a phone, and the shipped service as a process. A start of the process that takes longer than the 5 seconds for a
challenge is described from the code.

Next permitted step: a review of this step, then the guide for the deployment. A deployment needs the word of the owner.

## 2026-12-26 · AR11: the attack run before the relay gets a real host

Scope: step S3d of the way to stage 2, for [#52](https://github.com/avidars2/AgentRelay/issues/52). Somebody who built none of it tried
to get past the rules. No product code changed. Everything ran on one computer over loopback.

- **`tests/ar11-attack-moves.test.ts`** has the relay as its own process behind the stand-in for the host's router, the assembled
  service, and a phone written by hand that sends what the page never would. It sends each of the 34 actions that belong to the
  machine in six ways, and each of the 17 that cost a proof without one, with that of another action and for another version. It also sends a
  heard proof again, comes as a stranger, as a removed browser and with an expired sign-in, and asks the door of the relay in 41 ways.
- **`dashboard/e2e/attack.live.ts`** has the real page in Chromium and a relay between it and the service that changes, repeats, swaps, loses
  and delays messages, also while the page sleeps. That relay is a stand-in: Playwright's route of a WebSocket, which has whole messages.
- **No attack got through.** Nothing gave a stranger or a removed browser anything, and no stop was told as done when it was not.
- **Known and confirmed:** a file under `/assets/` stays in the browser for a year. In Chromium a script that a taken-over relay had served under
  such a name still ran after the repair, also after a reload. The way back after a takeover has to say so.
- **Accepted before, and shown by the run:** with the unlocked phone and no proof somebody can write to an agent of tier C, and can create a task to deploy
  that is called an edit. See [ADR 0004](adr/0004-remote-browser-moves.md).

Three of the new tests were too weak at first, and planted faults showed it. Two spoke before they had heard the service, and the channel ended
the line for that reason. One moved the clock of the page by a minute at once, and then another rule ended the line. All three are corrected.

Not run: a real host, a real router, a phone, Safari, a real passkey, the real credential store. The flood was small on purpose: 2,000 connections
in some seconds. It says nothing about a large one.

Next permitted step: a review of this step. A deployment needs the word of the owner.

## 2026-12-26 · AR11.7: the guides for the relay on a host, and the folder that is pushed there

Scope: step S4 of the way to stage 2, for [#52](https://github.com/avidars2/AgentRelay/issues/52). Nothing was deployed.
No command of the host was run, and no account or app was made.

- **[deploy.md](ar11/deploy.md)** goes from nothing to a relay that answers under its own name on a Heroku Eco dyno, as
  the owner chose: the workspace id, the app and the kind of its dyno, the settings, the push, the name with its
  certificate, twelve checks, the practice workspace, the dyno hours, how to stop it and how to remove everything.
- **[recovery.md](ar11/recovery.md)** says what to do at the machine and at the host after a lost phone, a page in other
  hands, a relay that does not answer, a wrong name or certificate, a workspace id that got out, and "Revoke all".
  Access comes back only at the machine, because one-time keys are not built.
- **What the host does** comes from its own pages, read on 26 December 2026. Every such statement is marked "not tried",
  and each guide lists them with what would settle each. Among what the pages do not say: whether an open WebSocket
  keeps the dyno awake.
- **`relay/assemble.mjs`** makes a folder with the built relay, the built page, a `package.json` with Node 24 and one
  library, its lock file and a `Procfile`. That folder is pushed as a repository of its own, so the host builds nothing.
  The other way, a `Procfile` and a build hook in the root, was turned down. The host would install the development
  packages of the root and the dashboard, and the root `package.json` would change.
- **Tests.** `tests/ar11-relay-deploy.test.ts` makes the folder from a stand-in page, starts the relay from it on
  loopback with made-up settings, and checks `/health`, the page and the end of the process. A second test checks that
  the script writes over nothing and leaves nothing after a page that the relay would refuse.

The relay's code and everything that ships are unchanged.

After the review of this step:

- **After a takeover the guide asks for a new name.** The review showed in the pinned Chromium that a hostile script
  stays in the browser's cache, because the relay serves `/assets/*` as immutable for a year and the same revision gives
  the same file names. It still ran after the relay was repaired and after the website data was cleared, and it went
  only with the cached files. A hostile service worker stays too. If the old name must stay, the guide asks to clear
  website data and cached files in every browser. A build with other file names is only a second safeguard. Another
  browser engine was not tried.
- **The script refuses** a clone with changes or new files in `relay/` or `dashboard/`, also with a source file that a
  Git rule ignores, a page without its script, and a page that names a missing file or names one in an unknown way. It
  copies only what the page names, and says the revision and the number of files. The `.gitignore` of the folder keeps
  the relay in when a rule of the computer leaves out `dist`, and the guide compares the number before the commit.
- **The test** compares the whole folder, both package files with the version of `ws`, and a second run. A third test
  covers a clone with changes.
- **The guides** ask for a second factor on both accounts, for a sign-out of the host's command line program, and for a
  wait until the DNS record has expired before the app is deleted. The step with the practice workspace quotes what the
  starter prints.
- **Node** stays at `24.x`, so a push brings the fixes of Node 24. Tested was 24.19.0.

The host's rules forbid security tests without its written consent, so an attack run belongs on one computer and not on
the host.

Not run: every step on the host, the script on Linux, and the recovery with a real phone.

Next permitted step: a text review of both guides and a security review of the recovery. A deployment needs the word of
the owner.

## 2026-12-26 · AR11.7: the guide for the relay is split by host

Scope: [#52](https://github.com/avidars2/AgentRelay/issues/52). The owner keeps Heroku as the named host and wants room
for guides for other hosts. Text was moved, and no statement changed its meaning. Nothing was deployed.

- **[deploy.md](ar11/deploy.md)** has what holds for every host. New is a list of what a host has to offer, for a reader
  whose host has no guide, and the steps of "Add a browser" as Settings shows them.
- **[The Heroku guide](ar11/hosts/heroku.md)** has every `heroku` command, the costs, the certificate and the numbered
  list of what nobody has tried, in the same order of steps. The numbers are the old ones. "In an emergency" comes first
  and has the commands that recovery needs.
- **[recovery.md](ar11/recovery.md)** keeps the steps at the machine and links to those commands. Its table of untried
  statements is now in the Heroku guide too.
- **[hosts/README.md](ar11/hosts/README.md)** says what the next guide has to contain.

Not run: every step on the host.

Next permitted step: a text review of the split. A deployment needs the word of the owner.

## 2026-12-26 · Approve without a note

Scope: what the operator has to type for a decision about a request. The owner asked for this after a first try of the pages, because
every approval wanted a reason.

- **Approving** an assignment or the start of work needs no note any more. "What you checked" is optional. Without one nothing is
  stored, and the task and History show the decision alone.
- **Rejecting** still needs a reason, because the chat reads it on the task. The field starts with "Rejected for now.", which can
  be sent, changed or replaced. An empty reason is refused.
- **Confirming a result** still needs what was checked, and nothing stands in the field. The note is the evidence for the result.
- **The service decides this**, whatever a page sends. A note of spaces counts as none. The task service takes the command
  `approve` without evidence now, so the operator's own console can leave it out too. No chat can approve.
- **What a chat reads.** A task whose last change was such an approval has no evidence, as after an offer or an acceptance.

"Latest evidence" on a task is the last note that somebody wrote there. After an approval without a note it can still show an
older one. Agents calls the same text "Last note" now, where it said "Last decision or hold". What a chat reads has no older note.

Unchanged: the checks for an old version, old rules and a freeze, the receipts, and the fields of the record. No migration.

Not run: a try with real chats. No person looked at the page in a browser.

Next permitted step: the word of the owner about the merge.

## 2026-12-26 · AR11: main with the approval without a note is merged in

Scope: `main` at `0989b1e` is merged into `epic/ar11`. An approval needs no note any more, and the remote role stays as it was.

- **No move changed.** An approval from a remote browser costs a proof with a note, with an empty one and without one, and a request
  with a hidden part is approved only at the machine. An earlier proof covers the same kinds of work as before. A rejection is free.
  [Decision record 4](adr/0004-remote-browser-moves.md) says nothing about notes, so no sentence of it changed.
- **What the proof is for.** A proof for an approval with a note does not count for the same approval without it, or the other way
  round. The page asks for the proof when the dialog opens now, because nothing has to be written first. A note that is written
  after that needs a new request, as another text did before.
- **The service still refuses** a rejection without a reason and a confirmed result without a note, from a remote browser too. The
  second refusal comes after the proof. The page does not send such an action.
- **One list for both.** `dashboard/src/shared/decision-cases.test-support.ts` names every decision with every kind of note, what it
  costs from a remote browser and the answer. The tests of the service and of the preview both go through it, for both views.
- **On the phone** the three dialogs fit at 360 and 390 wide in the four designs, with nothing written and with the longest note.

Some page tests used the note to make the dialog ready. They confirm a result now, or leave the note out. Their expectations are unchanged.

Not run: a phone, Safari, a real passkey, and real chats.

Next permitted step: a review of this join, then the merge into `epic/ar11`.

## 2026-12-26 · AR11: more browser tests through the real relay

Scope: step S3a, for [#52](https://github.com/avidars2/AgentRelay/issues/52). Tests only, no product code. Everything ran on one computer over
loopback, with Chromium and its virtual passkey. The tests are `dashboard/e2e/path.live.ts` and `dashboard/e2e/path-designs.live.ts`.

- **The four designs** at 390 by 844 and 1280 by 800: every section opens, fits, can be read and is reached with the keyboard. The checks are those of the
  preview. "Command Center" also runs at 360 by 640 and 390 by 664, with the line about the last proof.
- **"Revoke all" and "Freeze all" from the phone,** each three times: with the answer held back, with the request lost, and with the
  answer lost. In the last two the relay is stopped after the press. The page never says that it is done before the machine has said so. A lost
  "Revoke all" is sent again by itself. A lost "Freeze all" waits for "Retry same request".
- **When the answer to "Revoke all" is lost,** the machine lets that browser in no more, so the page can never learn it and stays at "Not confirmed".
- **A restart of the service.** The page connects again by itself and is still signed in. Only the minutes after a proof are over.
- **What each move costs:** each one is tried with a wrong finger. The free ones and those inside the minutes work all the same, and the ones that
  need a proof change nothing. A freeze ends the minutes, so a resume always costs a touch.
- **Approving without a note** costs the same proof as with one. A rejection is free and starts with "Rejected for now.". A result cannot be confirmed
  without a note.
- **The stricter view** takes a folder path and a likely secret off the phone's screen without a reload.
- **A full workspace** of 200 open tasks and 100 long messages gives a view just under its limit of 983,040 bytes, and the phone gets it.

Found, and not changed here: with the line about the last proof, "Freeze all" leaves the window partly at 360 by 640 in Overview, in "Workspace" and
in "Catch-up", and completely at 390 by 664 in Agents in "Catch-up". Only the last one was known. No test for it is on the branch, because it would fail.

An older test counted every frame of the connection from the moment the phone was added and wanted two after a sign-out. A beat or a change of the view
before the click made it fail under load. It counts from the click now, and wants the answer, the goodbye right after it, and nothing after that.

24 planted faults, one at a time in a copy, were each caught by a failed assertion. One of them, pages that are not ended after another view was
chosen, was caught only once the test kept an older list of History open.

Not run: a real phone, Safari, a real passkey, the real credential store and a real host.

Next permitted step: a review of these tests, then the merge into `epic/ar11`.

## 2026-12-27 · AR11: "Freeze all" stays in the window of a phone

Scope: the fault that the browser tests of step S3a found, for [#52](https://github.com/avidars2/AgentRelay/issues/52). It was measured through the real
relay in Chromium, with the line about the last proof showing, in all eight sections of the four designs.

- **The cause.** On a phone a section never got lower than 328 px and its padding. Together with the bar and the navigation that is more than a short window
  has. The whole frame then scrolled by up to 86 px in "Workspace", and in "Catch-up" by up to 98 px in Overview and 202 px in the other sections. "Freeze all"
  stands 82 px from the top, so it could leave the window. The frame of "Command Center" and "Mission Control" scrolled too, by at most 56 px, which left the button in sight.
- **The section gives way.** In a remote browser, in a window up to 768 px wide and lower than 844 px, a section may now shrink to 96 px and its padding.
  With letters twice as large it keeps the height it had. At 360 by 640, connected, every section still has 200 px or more. While the page
  is updating, or the connection is lost or off, the lowest one in "Catch-up" has 136 px with its padding, and the frame scrolls a little.
- **One row less in the bar.** In such a window up to 429 px wide, the state of the connection stands beside the designs. "Freeze all", "Alerts" and "This browser"
  then share one row, which gives the section 54 px. The order for the keyboard and for a screen reader is unchanged.
- **Where nothing changes.** The page at the machine has none of these rules. At 390 by 844 every measured place is as before.
- **The tests.** `dashboard/e2e/path-designs.live.ts` holds every design at 360 by 640 and 390 by 664, at the top and at the end of each section, "End now" included.
  `dashboard/e2e/widths.spec.ts` holds the same in the preview, and one of its cases is in the small run. Both also check that the frame does not scroll at all.
  The preview also holds the buttons while the page is updating and while the connection is lost, and that the reason then has a row of its own.

Not changed: with letters twice as large at 360 by 640, the bar alone is about 570 px high and the frame scrolls by 750 to 1,350 px, so "Freeze all" leaves the
window in every design. That needs another bar and is left for a later step. The same goes for a phone on its side at 640 by 360, where it can leave the window
in "Command Center" and, by 2 px, in "Catch-up".

Still open, found by the review of this fix. "Freeze all" can leave the window in these states:

- "Catch-up" at 360 by 640 while the page is updating, with the line about the last proof, an agent or a task selected, and the list in the line
  "Since your mark" open. The button stands at 125 px. With an agent selected the frame scrolls by 155 px, against 391 px before this change, and at
  390 by 664 by 110 px, against 346 px. With a task selected it is up to 176 px. The list with an agent is only about 60 px high there, so its limit of
  11rem is not the cause: the frame scrolls by 89 px with the list closed. This stays open, because the ways that would
  help change how "Catch-up" works.
- "Catch-up" in a window from 844 px high, with the line about the last proof and that list open. The new rules end at 843 px.
- "Command Center" at 360 by 560 and 375 by 553, while the page is updating.
- Letters of 18 and 20 px, depending on the design and the window.
- The page at the machine at 360 by 640 in "Catch-up".

Found, and not changed here: after an approval, "Dismiss" in the line "Confirmed by the service." breaks inside the word in Approvals at 360 and 390 wide.

Not run: a real phone, and Safari.

Next permitted step: a review of this fix, then the merge into `epic/ar11`.

## 2026-12-27 · AR11.8: the compact view "Needs you", the first two of six steps

Scope: for [#54](https://github.com/avidars2/AgentRelay/issues/54), the parts that the view for a phone stands on. The view itself is not there yet,
and no page looks or works differently.

The owner decided on 27 December: the view is one of its own beside the four designs, is called "Needs you" and is only for a remote browser. He
approves straight from its list, with the same dialog and the same passkey as on the full page.

- **One dialog for a decision.** It moved out of the Approvals page into `useDecision`, so the view can open the same one. It stays about the request
  that the operator read when he opened it. When the request changes meanwhile, the page at the machine sends the version that he read, which the
  service refuses. A remote browser sends nothing before he has looked at the latest state.
- **"Let them go on" and "Extend"** can now be used by other pages too.
- **What the view lists** is in `dashboard/src/compact/model.ts`. The items are the alerts that the bell has, in the same order. A failed task that is
  older than a day folds away. Messages to the operator, a limit that stopped messages, paused agents and a freeze stand there too and do not count.
- **What is not known is said.** When the service does not say how many messages from remote browsers wait, the view does not say that nothing
  needs him. With old data the heading speaks of the time when the page last heard, and the clock alone adds no item after that.
- **The view may not act by itself.** A test reads its files and fails when one of them builds or sends an action.

14 planted faults, one at a time in a copy, were each caught by a failed assertion.

Not run: a phone, Safari, a real passkey and real chats.

Next permitted step: a review of these two steps, then the address and the frame of the view.

## 2026-12-27 · AR11.8: the compact view "Needs you", steps three to five of six

Scope: for [#54](https://github.com/avidars2/AgentRelay/issues/54), the view itself: its address and frame, what stands on it, and the ways in and
out. Only the page of a remote browser has it. At the machine its address opens the Overview, and nothing leads to it.

- **Start.** A remote browser whose window is at most 768 px wide starts in the view, unless the address names a page. Only the start asks for the
  width, so turning the phone switches nothing. After a sign-out and a sign-in the operator is where he was.
- **The way back.** In a narrow window the bar of the full pages has the button "Needs you". Its number comes from the model of the view. When nothing
  waits, or when a count is not known, there is no number.
- **"Freeze all" stays in the window**, also at 360 by 560 and with letters twice as large. The bar holds the state of the connection, the freeze and
  "This browser". The name of the workspace and the lines about old data and about the time of a proof come first in what scrolls.
- **The buttons open the dialogs of the full pages.** A test compares the gate of each button that opens a dialog with the one on the full page: with a
  view of now, while updating, without a connection, frozen, and with a hidden part. A dialog stays open when its row goes away.
- **The rule that the view does not act by itself** is a test of its source text. The files of the folder, their imports and the names that each import
  takes are exactly those of a list. The word "import" and text that begins like a path (`./` or `../`) stand nowhere else in the files. The words of
  an action, `submit` first, stand nowhere. The test does not see a name or a path that is put together from parts, nor what a function on the list
  does inside.
- **What is not known.** The service always tells a remote browser which chains a limit has stopped. When that is missing, the view says that it does not
  know. When the connection goes, a failure that had folded can stand in full again, because its age counts up to when the page last heard.

The review found four things to change, and they are changed:

- **The button "Needs you" pushed the bar down when letters are twice as large.** The name of the workspace now flows around the button. At 360 by 560,
  with a name of 40 letters, "Freeze all" and "This browser" are in the window at the top of the page: connected, updating and after the connection was
  lost. Further down the page the bar scrolls away with letters that large, as before.
- **What a freeze says of its tasks** is a true sentence for none, one and many.
- **The numbers at the links to the pages** are quiet and say what they count, such as "2 on hold or to settle". They can stand beside "Nothing needs you
  now.", because they count other things than the view.
- **The rule above** did not see an import with a comment inside. Now it does.

While the page updates, the view names only what can be done there, and says on which page the rest is. "Older failures" is called "Failures older than
a day". The button says when older rows are left out of its count.

A phone in the test of the whole path now starts in the view. One test there goes to the Overview first, and its expectation is the same as before.

9 planted faults, one at a time in a copy, were each caught by a failed assertion.

Not run: a phone, Safari, a real passkey and real chats.

Next permitted step: the sixth, which puts the view in the tests of all widths and of the whole path.

## 2026-12-27 · AR11.8: the compact view "Needs you", the last of six steps

Scope: for [#54](https://github.com/avidars2/AgentRelay/issues/54), the view in the browser tests of all widths, of the relay's page and of the whole
path. One fault of the dialogs came up and is fixed.

- **All widths.** 45 cells more, all of a remote browser: the 11 scenarios at 360, 390 and 430 with the longest names, the four designs with two scenarios
  each and the stricter view, and four cells at 360 by 560 with letters twice as large. At the machine one test holds that the view and its button are
  not there.
- **A small window.** At 360 by 560 the dialog of an approval shows what it asks for, the field for the password and both buttons without scrolling.
- **The dialogs with large letters.** With letters twice as large, "Keep as is" and "Approve" below a password lay outside a window of 360 by 560, and
  nothing could bring them in. In a narrow window a dialog that is too high now scrolls as a whole, and some lines of the request stay readable. This
  holds for the dialogs of every page.
- **The relay's page.** A phone starts in the view under the policy that the relay sends. The view stays while the connection goes and comes back.
- **The whole path**, with the service, the real relay and a virtual passkey: a phone that was just added approves two requests from the list, one with
  the passkey and one in the minutes after it, freezes and resumes. A second test restarts the service. The view says old data in the past meanwhile
  and comes back without a press.

"End now" and the lines about old data come first in what scrolls. Further down the page they are out of sight, and "Freeze all" and "This browser" are not.

12 planted faults, for the points of the review and for three of the new checks, one at a time in a copy, were each caught by a failed assertion.

Not run: a phone, Safari, a real passkey and real chats.

Next permitted step: a review of this step, then the merge into `epic/ar11`.

## 2026-12-27 · AR11.8: the dialogs with large letters

Scope: for [#54](https://github.com/avidars2/AgentRelay/issues/54), what the second review of "Needs you" found. All of it is about letters twice as large
in a small window, except for one very low window. It concerns the dialogs of every page.

- **Every width.** The rule that lets a dialog scroll as a whole held only up to 768 px. On a phone on its side the password and the buttons of
  "Approve" and "Extend" could still not be reached. Now it holds everywhere, also for dialogs without a proof, some of which had shown one line of their text or less.
- **What he approves stays in sight while he types.** The title stays at the top of a dialog that scrolls. "Approve", "Reject" and "Retry same request" have
  a title that names nothing, so the row "Action" stays with it. It is the same row as before and stands there once. In a narrow dialog with large
  letters its name is only for a screen reader, so that its text needs fewer lines. A text that is too long for the window scrolls at its place.
- **A window at most 360 px high** has less space between the parts of a dialog. With letters of the usual size, the buttons of "Approve" are in sight at
  360 by 300 again.
- **Letters of the usual size.** Nine dialogs were measured in four designs at 1280 by 800, 1440 by 900 and four windows of a phone. No dialog, title, proof
  or button moved. In "Approve" and "Reject" the row "Action" no longer scrolls away with the rest.
- **The rule that the view does not act by itself** is a guard against accidents. It now forbids letters that are written as numbers, such as `\u0073`. It does
  not see a name that is put together from parts, nor what the shell hands to the view.
- "End now" on the full pages can lie below a small window with large letters. A test holds that it can be scrolled to.
- "1 with a changed identity" in "Needs you" is now "1 where another key was shown".

Still so: with large letters in a small window the buttons of most dialogs come only after scrolling, now also where there is no proof. Before, they were
in sight at once and the text above them had almost no room. At 360 by 300 only a part of the title and none of the action stays in sight. The titles of "Start a working session",
"Let agents go on writing" and "Send this instruction" do not name what they are about, and there only the title stays. The two dialogs "Revoke all" and "Freeze all" from
before a view, and those of "Remote access" in Settings, keep nothing at the top. They ask for no proof.

Not run: a phone, Safari, a real passkey and real chats.

A page review of this fix found nothing that has to change before the merge. It noted that with large letters one press of Page Down moves a dialog
less than before, and that after going round with Tab the first control can have the focus while it is out of sight.

Next permitted step: the merge into `epic/ar11`.

## 2026-12-27 · AR11.6: a lasting key for the task client and the managed guest

Scope: for [#51](https://github.com/avidars2/AgentRelay/issues/51), the first two of the three slices that are left. `tasks.js client` and
`coordinate.js join` take `--name`, the option and the name rule of the connector. The length of life and the turns of a guest (decision 12) are not part of this.

- **One flow for all three.** The connector's way of reading and keeping a secret is now a function that `src/connector/client-key.ts` uses too. The keys
  of chats are the same as before.
- **Each kind for itself.** The entries are `task.<name>` and `guest.<name>`, and each key is made with a fixed text for its kind. A
  secret that was copied from one kind to the other gives another key.
- **Kept after the service took the client.** For the task client that is the answer to its proof. For a guest it is the registration, or the word that it is
  carried to another machine. Until then a guest names no fingerprint. If another process was faster with the same name, the client connects again with
  the key that is kept.
- **A damaged or locked store** ends the client with a reason and exit code 1, and a guest starts no provider when that shows at the start.
  If a locked store shows only when a new key is to be kept, the provider runs already and is ended.
- **The service did not change.** It already refuses a second connection with a key in use, treats a key after a revoke as a stranger's, and leaves an
  ended working session ended. Tests now show this with kept keys.
- **After a crash of a guest** the next start is the same agent and takes no messages, because the service ends the text session when another process
  comes with the same key. One more start in order gives a new one.
- **Unknown words** on the command line of the task client are refused now. Before, they were ignored.

The tests use a stand-in for the credential store that several processes share. No real store was touched.

10 planted faults, one at a time in a copy, were each caught by a failed assertion. Two of them were in the service: a kept key that still works after a
revoke, and a second connection that is let in with a key in use.

Not run: a real credential store, Windows, Linux, a real provider and an older version with a kept key.

Next permitted step: a security review of these two slices, then the merge into `epic/ar11`.

## 2026-12-27 · AR11.6: guests wait for their lasting key, and what the review asked for

Scope: the second round for [#51](https://github.com/avidars2/AgentRelay/issues/51). The security review of the entry above found nothing that had to change
before the merge. It asked for the points below, and the owner decided two questions.

- **Guests wait.** Each start of a guest has a fresh two hours and 20 turns, so with a kept key a restart would renew both without the operator. A constant in
  `src/dashboard/text/guest.ts` keeps `--name` of `coordinate.js join` off until the service counts both across restarts. The command then ends with one
  sentence and exit code 1 before it asks for a store, a service or a provider. The code stays, and its tests turn the option on.
  Two things have to be there before anybody turns it on: that count in the service, and the run id of a guest crossing the link to a paired
  machine. Without the second the service there cannot see a restart and leaves the guest at tier C.
- **Tier C does not come back by itself.** Each start of the task client and of a guest makes a random run id and sends it beside its proof. The
  service keeps the last one of each working session. Another one, or none, is a restart. In one transaction the service then lowers tier C to
  B and writes that as its own act, with the actor `service`. That row never counts as the operator's last choice of a tier.
- **Unused approvals** for the tasks of that agent end as at a new working session: the policy version goes up, and that ends every unused approval in the
  workspace. So it goes up only when the agent falls from C or has such an approval. A client at tier A or B that starts again and again ends nothing.
- **Chats are left alone.** The connector sends no run id and opens the socket like the others. What tells it apart is the kind that the service stored when
  it said hello. The service reads that from its store, because it takes connections before it can say where a chat joined.
- **What this does not stop.** The lowering guards against an ordinary restart. A program behind the task client that says hello, or that stores and repeats
  its run id, keeps tier C for that working session. A test shows both, so that nobody takes the rule for more than it is.
- **A grant that is older than this change** has no run id, so its client counts as restarted once, unless it is a chat.
- **One fixture changed.** `peer()` in `tests/ar4-sessions-fixture.ts` sends a run id that belongs to its key. Four tests reconnect a client at tier C
  there and expect it to stay. No expectation changed.
- **A stop while the store is slow** starts no provider of a guest any more and keeps no name. The same holds when its time is over by then.
- **Command lines.** A second `--name` is refused. The usage of `join` says that a machine name beginning with `-` has to follow `--`.
- **A secret of another form** gives no key and counts as damaged. The real store refused one already.
- **Documents.** The handoff says what to do about a copied key, in order. Four documents still said that the task client has no lasting key.

Left as they are: a frame that arrives while the task client keeps its key, the raw message of an error of `join` without a name, and the word "waiting" for
an agent whose guest is carried to another machine.

Not run: a real credential store, Windows, Linux and a real provider.

Next permitted step: one security review of this round, then the merge into `epic/ar11`.
