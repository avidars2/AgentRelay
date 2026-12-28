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

## 2026-12-26 · AR12: messages between two real computers, tried by the owner

Scope: a record of a try by hand, for [#64](https://github.com/avidars2/AgentRelay/issues/64). Documents only, no code. Written on 2026-12-27 from what the owner
reported while he did it. No log and no picture of a screen was kept.

- **Where:** a Mac and a laptop with Windows 11 in one home, on one network, both on main at `2976367`.
- **Connecting:** each dashboard showed the other computer without an address being typed. He compared the fingerprints, trusted each and marked each as his own.
- **Five checks, all passed by his report:** a chat joined on each computer and was listed on the other; a message each way to an idle chat, and the chat on the laptop
  answered without a word from him; a message after the laptop had slept for a short time; a restart of each service; and "Freeze all" on the laptop.
- **During the freeze** a message into the frozen computer was held and arrived after "Resume". The chat on the frozen computer was refused when it wrote. The list for
  the try had said that both are refused, which was wrong.
- **The pages that said nobody had tried two real computers** now say what was tried: the README, the roadmap, the milestone, the guide and the evidence, which has
  [the table](ar12/evidence.md#the-owners-try-with-two-real-computers).

Not written down: the client and version of each chat and how it was signed in, the roles and tiers, how long the laptop slept.

Not tried there: tasks between the two computers, removing trust, a change of a computer's key, Antigravity, two networks, Linux.

Next permitted step: none follows from this record. #64 stays open until the owner decides.

## 2026-12-27 · An orchestrator on an own computer directs here

Scope: one rule about who directs, for [#64](https://github.com/avidars2/AgentRelay/issues/64) and [#196](https://github.com/avidars2/AgentRelay/issues/196).
The owner was asked whether an orchestrator on one of his own computers should direct the chats on the other, and answered "Yes let it direct".
A rehearsal with simulated chats had shown that a builder on the second computer was told with every message of the orchestrator on the first one that it "does not direct work here".

- **The rule.** While both computers are marked as his own, an orchestrator of one directs on the other as a supporting orchestrator does.
  It needs a working session there that is running and not paused. One mark alone gives nothing, and a chat of any other paired machine stays data.
- **The words.** Its statement is that of a supporting orchestrator, says that the chat is on another computer that the operator marked
  as his own, and that it is not the primary one. The rule of the role prompts for two orchestrators that disagree is about the primary one, so it works for it too.
- **The limit** is as before: the lowest of the two tiers and the role communication limit of the reader's computer, and the limit of the other computer where that is
  stricter. When only the other computer has a limit, the message arrives and the chat is told to ask the operator before any work.
- **The default role prompts** said that an orchestrator of another computer does not direct. They now say that an orchestrator of
  this workspace can be on another computer of the operator. Only an orchestrator that the service does not name as one of this workspace does not direct. A workspace with role prompts of its own
  keeps them, so the operator changes such a sentence there himself.
- **Who assigns work.** A chat that is told that its sender does not direct also hears that "an orchestrator assigns work here" while the only one with a running
  session is on an own computer.
- **The page** said the old rule on Agents in one sentence, which is changed. The dialog that marks a computer as his own now says that orchestrators direct across the two.

Unchanged: tasks, tiers, limits, wakes, chains, copies, and that no chat of another computer becomes the primary orchestrator.

What this costs: somebody who takes over one of the two computers can direct the chats on the other.
[frames.md](ar12/frames.md#what-an-own-computer-that-lies-can-do) says what bounds that.

Known limits: a working session that the operator started here by hand follows only what he sets here. A pause, a revoke or another role at the chat's home does not
change it, and he ends it here. After another role at home such a chat can still send a new message that counts here as one of a supporting orchestrator, when the limits at
home let it through. While the link is down, the removal of the mark at the other computer is not known here, so a message that was read before still counts until the link is back.

The review found no fault in the rule. It corrected what these documents said about a working session started by hand, and a test holds that now.

Not run: a try with real chats or with two real computers.

Next permitted step: the word of the owner about the new words of the role prompts and the merge.

## 2026-12-27 · A message beside a task step, and three texts that misled a chat

Scope: four points from a rehearsal of a day on two computers with simulated chats, for [#64](https://github.com/avidars2/AgentRelay/issues/64). The owner decided
that task steps do not wake chats: a chat that takes a step the other one must act on sends it a message that names the task.

- **Default role prompts.** The orchestrator is asked to write to the builder after it delivers or corrects a task or hears of an approval, and the builder to the
  orchestrator after it reports or blocks one. A workspace with an edited role prompt keeps its own. The [guide](ar12/guide.md#what-a-role-prompt-does) has the lines to add.
- **A message with the field `task` to a chat on another computer is still refused,** with `unknown_task`. Only the words changed: they now say what to do instead,
  which is to write the id of the task in the text. The description of the field says so too. The reason is the same whether or not there is such a task. When the sender may not read a task here, the reason also says what to do if the task is on another computer.
- **Why it is still refused:** the message frame between two computers has no field for a task and refuses fields that it does not know. To carry the
  id apart from the text needs a change of what a paired machine receives, which was not wanted here. Nothing on the link has changed.
- **Pausing a chat** no longer says that it can report without a condition. It can report on tasks of the computer where it joined, and not on those of another one.
  The answer, the list of working sessions, the dialog, the details of the agent and the preview say so.
- **`status` for an orchestrator** says that its tasks are on its own computer, and how a builder on the other one gets and sees them.

The rehearsal reported "There is no such task" for a task that exists. That was wrong: its script had sent an id that did not exist. With an id that exists the service already had other words, which said to leave the task out
and not how to name it.

Not run: a try with real chats or two real computers. The words of the default role prompts wait for the owner's reading.

An independent review found no fault in the code, and its points on the words are in. Next permitted step: the word of the owner about the merge, after he has read the new sentences of the default role prompts.

## 2026-12-27 · One command that sets AgentRelay up and starts it

Scope: `agentrelay.mjs` in the root of the repository, with `setup` and `start`. The owner had set AgentRelay up on two computers by hand, found the steps simple to follow
but tedious, and asked for one command for each computer. Nothing under `src/`, in the plugin or on the page has changed.

- **`setup`** finds a Node 24.19.x, refuses while AgentRelay runs, runs the four build steps of the [guide](ar12/guide.md#with-one-command), asks whether this computer should connect
  with another one, and writes a start file for macOS or Windows. On Linux it shows the line to type.
- **`start`** starts the dashboard that was built. It turns pairing on only with `--lan`. The dashboard has the terminal itself, so the sign-in link does not pass through this program.
- **Whether AgentRelay runs** is found out by connecting to the places where it listens and closing again. Nothing is sent, so no sign-in link is made. The program works out these places itself, because nothing is
  built on a first setup. A test holds that they are the same as those of the service, on macOS and Linux and on Windows.
- **The address** is taken only when this computer has exactly one private IPv4 address and no VPN seems to be on. Otherwise the program shows a line to paste for each address that it found.
  The setup then ends with an error code and writes no start file, because that file could not start.
- **What a yes to the other computer means.** AgentRelay can then be reached in every private network that the computer is in when it runs. The question and the guide say so, and how to start without it.
- **A file with the name of the start file** that this program did not write is never replaced.

Run on one Mac: the new test file, with 19 tests, and the type check. A real setup in a second clone with an empty home folder took 15 seconds. The start file there started the real
dashboard in a terminal, a second setup beside it was refused and made no new link, and Ctrl+C ended it with code 0. Setup under Node 22 went on with the Node 24.19.0 of nvm.

Not run: anything on Windows or Linux, a double-click in Finder, a start with `--lan`, and Node 18. The start file for Windows was checked by its text only, and a stop with Ctrl+C there only by reading.

An independent review found nothing that had to be repaired and five points that should be. All five are. Without a way to the internet the program had suspected a VPN and not started. The start file
of Windows ran `chcp` by its name, which a file beside it could have taken. The setup said that all was ready when the address was in doubt. The question did not say in which networks it holds. One test could
have run the real npm of a Linux computer.

On 28 December the owner tried it on one Windows computer, at `3252f75`, with an older Node as the usual one. The setup showed a line for an address, and he ran it. The start file ran from the folder of the
checkout, once by a double-click, and his agents and machines were there. A setup beside it was refused, Ctrl+C ended it, and it started again. Two sentences did not help him: he was not sure whose address
the line names, and after the window was closed he did not know where the start file was. Both are clearer now. Not tried there: a start file on the desktop, and a path with letters outside ASCII.

Next permitted step: the word of the owner about the merge.

## 2026-12-28 · A chat connects itself with a skill

Scope: the verbs `connect` and `skill` in `agentrelay.mjs`, a question about the skill at the end of `setup`, and two small findings of the owner. Connecting one chat took about a dozen steps by hand.
Nothing under `src/` or on the page has changed. The program checks and writes files, the chat joins, and the person reloads, compares the fingerprint and starts the working session.

- **`connect`** sets one folder up for one client, with the same checks as the setup prompts on the page: never the home folder, no link, and nothing from a file is shown but the names of its settings. When an earlier
  setup differs it changes nothing and ends with code 20. Only `--replace` goes on. The values are those of the page, and a test compares the two.
- **TOML.** There is no TOML parser. In a file of Codex the program looks for its own three lines and swaps only those, or adds them at the end of a file that does not name AgentRelay. With any doubt, such as
  `mcp_servers` in another form or a text over several lines, it changes nothing and shows the lines to add by hand. It does not notice that a file was invalid before.
- **The skill** `agentrelay-connect` is one text for Claude Code and one that Codex and Antigravity share. It is written for the user, after a yes in a terminal or with `--skill`. A folder with that name
  that this program did not write stays as it is. A later setup brings the paths in it up to date without a question.
- **The skill refuses a checkout with `$` or a backtick in its path,** because a client could read them as a command. `connect` alone takes such a path, but not one with `${` or a hidden character.
- **The plugin folder** now has a `.gitignore`, so Git does not list it.
- **The end of `setup`** has a link that opens the folder of the start file in iTerm, WezTerm, Ghostty, Kitty and Windows Terminal. Other terminals get a line to type. That includes VS Code, which is expected to open a folder in itself.

Run on one Mac, with made-up homes, folders and checkouts: the new test file with 19 tests, the tests of the setup and of the plugin, and the type check. One test of the setup now looks for the words of its
own question, because there are two. Both questions and Ctrl+C at each were tried in a pseudo-terminal with a stand-in for npm. The connector started from the files written for Claude Code and Antigravity and listed its 13 tools.

Not run: a real chat of Claude Code, Codex or Antigravity, so nobody has seen a client load the skill, follow it or load a plugin folder with the `.gitignore`. Nothing was run on Windows or Linux, and no
link was clicked in a real terminal.

An independent review found nothing that had to be repaired and four points that should be. All four are.

- A project that holds the user's own settings through a link, as with dotfiles, is refused now. `plugins/install.mjs` had the same gap from before.
- The skill tells an Antigravity user to name it once more after the working session has started. Without that the chat does not listen.
- When the sandbox of Codex or Antigravity stops the write, the chat may ask its user once to run the same line outside it.
- Several promises had no test, among them Ctrl+C at the question about the skill.

Of the smaller points, what was typed before a question is shown no longer answers it. That could have turned pairing on. With `CLAUDE_CONFIG_DIR` set, Claude Code does not get the skill, because nobody has tried that
place. One thing is left as it was: `install.mjs` can change a second name of a file in an earlier plugin folder.

Next permitted step: a try with a real chat of each client.
