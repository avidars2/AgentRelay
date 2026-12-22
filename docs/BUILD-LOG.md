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
