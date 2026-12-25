# AR4 · Verification of the assembled dashboard

Evidence for [#41](https://github.com/avidars2/AgentRelay/issues/41) under
[epic #21](https://github.com/avidars2/AgentRelay/issues/21). It covers the
composed service (`src/dashboard/assembly.ts`) and the built page together.
All data is synthetic. No model, real credential store, second machine or
`--lan` was used, and nothing was spent.

Measured on 23 December 2026 on one Apple M5 Pro Mac with macOS 26.5.1,
Node 24.19.0 and headless Chromium from Playwright 1.66.1. The base is epic
commit `04b6f9a`, with design D and text to managed sessions. **Windows and Linux were not run.**

## What was run

Start in the AgentRelay checkout after `npm ci` in the root and in
`dashboard/`, both with `--ignore-scripts --no-audit --no-fund`.

| Check | Command | Result |
| --- | --- | --- |
| Types | `npm run typecheck` | pass |
| Root tests | `npm test` | 471 pass, 0 fail, 0 skipped. 7 are new here |
| Page build | `npm --prefix dashboard run build` | pass, with a notice about one large chunk |
| Page tests | `npm --prefix dashboard test` | 790 pass in 41 files |
| Live page | `npx playwright test -c e2e/integration.config.ts` in `dashboard/` | 15 pass, 0 skipped |
| Fixtures | `python3 ../AgentRelayTest/verify.py` | 5 OK at `a98988b07a3959491ce7b5f9aba22a9651d57ee1` |
| Rehearsal | `node --test dist/tests/ar4-integration-rehearsal.js` | 1 pass |
| Measurements | `node dist/tests/ar4-integration-measure.js 60` | tables below |

The last four rows are opt-in. `npm test` needs neither the sibling checkout
nor a browser. For AR4 the live page stays outside CI and `npm run e2e`, by
decision of the orchestrator. With both builds done, one command runs it from
`dashboard/`: `npx playwright test -c e2e/integration.config.ts`.

## What the tests show

`tests/ar4-integration.test.ts` runs the composed service in process with a
real store and sockets, two signed-in browsers and a clock that the test moves.

- A freeze with three tabs is one transaction and one update for each tab.
  Half an hour without activity runs no statement and sends no frame.
- Refused actions leave every row of every table as it was and reach no tab.
  Covered are old versions, unknown fields such as `actor`, an unavailable
  action, a wrong state, a foreign origin and a missing or false proof.
- A client that lost its connection gets one snapshot, equal to what the
  other client followed by updates. The snapshot comes from the cache. In the
  test it runs no SQL. When more than a minute has passed since the service last
  stored the time, a new tab also causes one transaction of 5 statements for that.
- An action whose answer was lost happened once, also when it is repeated
  after a restart. The operation cannot be reused for something else.
- Freeze from one client binds the other before it has heard of it. Running
  work still reports. Only the current rules lift the freeze.
- A freeze and eight sends at the same time end in one order for everybody.
- A repository name and a commit travel as plain text and survive a restart.

`dashboard/e2e/integration.live.ts` runs the built page against the service in
a process of its own, with agents on the private socket.

- In each of the designs A, B, C and D: create, send, accept, start, report and verify a task, and
  freeze and resume, in two browsers.
- A decision on an old view and an approval that was already rejected are
  refused, and the page says so.
- A cut event socket comes back by itself with what was missed. A reload keeps
  the sign-in. After a stop the old data is marked and actions wait. A new link
  in the same tab then shows the stored, still frozen state.
- A lost answer stays unknown until the same request is repeated.
- The page contacted only its own address, and no script error occurred.

Text to a managed session is covered by tests that came with that feature, so
none was added here. They run the same composed service in process, with the
real guest code and a small script as the provider. No model is called.

- `tests/ar4-assembly-text.test.ts`, "a guest without a session gets no text,
  and with one it answers exactly once" and "freeze holds text and resume sends
  it once". While frozen the text stays queued and the provider sees nothing.
- `tests/ar4-assembly-text-machines.test.ts`, "a guest on a paired machine
  registers, waits for a session and answers once" and "pause, expiry, freeze
  and revoke hold for a guest on another machine", over a loopback link.

At base `e9d62ac`, four faults were put into the compiled service one at a time: no receipts, no
cached view, no update after a commit, and any origin accepted. Each made at
least one new root test fail.

## Rehearsal with AgentRelayTest

The rehearsal checks that the sibling is at fixtures-v1 and clones it into a
temporary directory. All writing happens there. It then

1. runs `verify.py` on the copy, with five OK lines,
2. runs `managed-probe.js --offline --ar3` next to the copy. It reported
   `live: false`, `replayDenied: true`, `recovered: 1` and `contentVerified: true`,
3. sends a task that names `AgentRelayTest@a98988b…` through the composed
   service. The test plays the agent: it changes one file in the copy, commits
   and reports the commit. The operator checks parent, changed file and content,
   and then verifies. The reference is still there after a restart,
4. confirms that commit, status and refs of the sibling are unchanged.

Run directly, the probe writes to `scratch/` of the sibling. The
rehearsal avoids that. Set `AGENTRELAY_TEST_REPO` for a sibling elsewhere.

## Measurements

The service ran in its own process with two agents. Bytes are everything on the
dashboard port, headers included. SQL counts every statement, `BEGIN` and
`COMMIT` included. Frames are those sent to all tabs together. CPU includes
about 2.4 ms for each reading of the counters. Rows with several runs are means.

| Step | Runs | HTTP | Bytes in | Bytes out | Frames | SQL | Transactions | CPU ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Start, empty store | 1 | 0 | 0 | 0 | 0 | 32 | 3 | 150 |
| Idle 60 s, no tab | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 8.9 |
| Idle 60 s, one tab | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 5.6 |
| Idle 60 s, three tabs | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 5.4 |
| Sign in | 1 | 1 | 211 | 654 | 0 | 0 | 0 | 3.5 |
| Event socket and snapshot, 40 tasks | 1 | upgrade | 353 | 21,544 | 1 | 0 | 0 | 3.3 |
| Create, three tabs | 10 | 1 | 471 | 2,548 | 3 | 114 | 1 | 6.7 |
| Send to the builder, three tabs | 10 | 1 | 338 | 2,527 | 3 | 123 | 1 | 6.3 |
| Freeze or resume, three tabs | 10 | 1 | 322 | 1,165 | 3 | 121 | 1 | 6.6 |
| Message that cannot be delivered, three tabs | 5 | 1 | 429 | 2,301 | 3 | 236 | 3 | 9.1 |
| Agent accepts, three tabs | 1 | 0 | 0 | 3,318 | 3 | 126 | 1 | 5.8 |
| Agent starts, three tabs | 1 | 0 | 0 | 3,306 | 3 | 123 | 1 | 5.7 |
| Agent reports, three tabs | 1 | 0 | 0 | 3,369 | 3 | 118 | 1 | 6.2 |
| Verify, three tabs | 1 | 1 | 358 | 3,961 | 3 | 121 | 1 | 6.2 |
| The same verify again | 1 | 1 | 358 | 678 | 0 | 1 | 0 | 3.8 |
| A denied action | 1 | 1 | 338 | 653 | 0 | 7 | 1, rolled back | 3.2 |
| History, one page of 8 | 1 | 1 | 173 | 2,893 | 0 | 8 | 0 | 6.6 |
| Reconnect of one tab, 51 tasks | 1 | 1 and upgrade | 518 | 29,941 | 1 | 0 | 0 | 3.4 |
| Fresh snapshot on request | 1 | 0 | 23 | 29,169 | 1 | 0 | 0 | 3.4 |
| Batch of 100 creates, each | 100 | 1 | 472 | 2,557 | 3 | 223 | 1 | 5.7 |
| Batch of 96 sends, 16 at a time, each | 96 | 1 | 340 | 2,542 | 3 | 322 | 1 | 7.6 |
| **At the limit:** send, three tabs | 10 | 1 | 340 | 2,543 | 3 | 422 | 1 | 18.0 |
| **At the limit:** message, three tabs | 5 | 1 | 431 | 2,313 | 3 | 832 | 3 | 28.8 |
| **At the limit:** freeze or resume, three tabs | 10 | 1 | 325 | 1,176 | 3 | 419 | 1 | 17.4 |

The limit is a view with 200 open and 50 closed tasks. The next create is then
refused. Wall time there was 12.4 ms for a send, 23.4 ms for a message and
11.3 ms for a freeze, updates to three tabs included. In the batches one create
took 6.4 ms and one send 8.3 ms. A snapshot has 20.8 KiB with 40 tasks and
124.7 KiB at the limit. The store then had 740 KiB.

Memory: 16 to 19 MiB of JavaScript heap after a collection. Resident memory was
95 to 102 MiB in normal use, with a peak of 148 MiB at the limit.

The page in a browser, with 40 tasks:

| Step | Requests | Bytes out | Frames | SQL | Until the tasks show |
| --- | --- | --- | --- | --- | --- |
| First load with a link, empty cache | 6 | 1,016,441 | 1 | 0 | about 140 ms |
| Reload | 2 | 22,068 | 1 | 0 | about 60 ms |
| Second tab of the same browser | 2 | 22,064 | 1 | 0 | about 90 ms |

Requests are those that reached the service, without the upgrade. Files come
uncompressed. On loopback that costs little.

What this means for the [budget](../milestones/AR4.md#load-and-storage-budget):

- Met: no idle SQL or frames, one cached snapshot for each reconnect, and one
  action, one transaction and three updates for a freeze with three tabs.
- A cached snapshot runs no view SQL. A new tab can still cause the 5 statements
  that store the time, at most about once a minute. The rows above with 0 were
  measured within that minute.

Two findings about cost. Neither gives a wrong result.

1. **Every commit rebuilds the whole view, and that grows with the open tasks.**
   It takes about 8 statements plus 2 for each open task.

   | Open tasks | Closed tasks | Statements | Time |
   | --- | --- | --- | --- |
   | 40 | 0 | 87 | 2.1 ms |
   | 150 | 1 | 308 | 7.2 ms |
   | 200 | 50 | 408 | 8.2 ms |

   At the limit this is 408 of the 419 statements of a freeze. All tasks were
   new or sent. Time varied by a factor of two between runs, statements did not.
2. **A message rebuilds the view twice**, although the tabs get one update. At
   the limit it runs 832 statements, against 419 for a freeze.

## Rollback to main with tasks

Tried on this Mac in temporary directories. The build of `04b6f9a` wrote a
store with twelve tasks in different states and three sessions of 8 and 24
hours. The build of main (`d92f829`) opened it with `tasks.js operator`. A second
store tried the protections named below, most of which the independent review
found first. These were manual checks with scripts outside the repository.

**Before a rollback:** finish or stop running work and reconcile it. Revoke
every agent that must not work. Do not rely on a pause. Then freeze, and stop the
service with Ctrl+C. Revoke sessions of 7 days above all: one that is forgotten stays
valid on main for the rest of its week. Freeze and revocation both held on main. Before you lift the
freeze there, check the open tasks, because the lost protections then matter.

What works:

- Main lists all twelve tasks. States, holds, reports, reservations and the
  freeze are kept. The running task becomes `uncertain`, as after any restart.
- Main keeps the stored sessions and roles, also longer ones than it would
  grant itself. They only help a client that still has its key. The shipped
  client does not, see below.
- **That includes sessions of 7 days, with their tier.** The independent review of
  `2e77837` tried this on a temporary copy. Main (`d92f829`) kept the full 7 days
  and tier C, and a client that had kept its key pushed there without approval.
  `revoke` worked on main.
- **With a test client that kept its keys**, every open task could be finished
  on main: new, sent, accepted, reported, corrected, blocked, uncertain, and a
  push that was approved before the rollback. A push without approval was still
  refused until main approved it. The running task was closed as stopped.
- Main could add a task. The new build then opened the store again with all 13
  tasks, the names of the sessions and the message. SQLite reported no damage.

What does not:

- **A pause is lost.** An agent that was paused in the dashboard could accept
  and start work on main.
- **The stop for used-up usage is lost.** An agent that had reported 5 of 5
  turns was refused as `paused` before, and could accept work on main.
- **A tier limit can be lost.** With orchestrator to builder limited to tier A
  and the creator of the task moved to the reviewer role, `start` asked for
  approval before. On main it ran without approval.
- **Revoking on main does not stop the record of running work.** The task of the
  revoked agent stayed `running`. The new build makes it `uncertain`.
- **Agents that use the shipped client need a new grant.** `tasks.js client` makes
  a new key at each start and ends with the service. On main its second start had
  another key and was `unpaired`. Tasks accepted under the old key stay with the
  old session. The new session of that agent was refused when it read one. Main
  has a `handoff` command for this, which was not tried here.
- After the service was killed instead of stopped, main refuses to start with
  `EADDRINUSE` until `tasks.sock` is removed by hand. After a clean stop it starts.
- Main lists tasks by id. Title and repository only appear when one is read.
  It has no messages, machines or dashboard history, which stay in the store.
  The operator of main cannot create a task directly.

## Not known

- **Windows, native.** Nothing ran there: neither the service with its named
  pipe, nor file protection, the terminal, or the credential store.
- **Linux** for these new files. Pull request CI runs the root tests there.
- Browsers other than headless Chromium, and screen readers.
- CPU and memory of the browser, energy use, and a day of continuous use.
- Cost on another computer. Times above are single runs on a busy machine.
- SQL inside SQLite, such as page reads and syncs. Only statements are counted.
- Cost of traffic between machines and of text sessions. Only their behavior is tested.
- **What the shared code changes for AR3.** Merging this epic also changes the
  AR3 task service when the dashboard is never started, because both use the same
  files, such as `task-service.ts`, `task-authority.ts` and `task-socket.ts`. The
  handoff lists the changes. They were not compared with AR3 in real use.
- Rollback with a paired machine, a managed text session, or a store that
  was in long use, and a revert of the merge itself. Only the case above was tried.

## Checks that only the owner can do

- [ ] First start with `--lan` on macOS: the Keychain prompt, and the identity after a restart.
- [ ] The same on Windows with its credential store, and the private pipe under a second Windows user.
- [ ] Pairing, reconnect, changed identity and revocation between the Mac and the Windows computer.
- [ ] A real model turn through a managed text session, with an approved profile and budget.
- [ ] The page in the browsers in daily use, including sleep and wake of the computer.

## Reproduce on a Mac

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm --prefix dashboard ci --ignore-scripts --no-audit --no-fund
npm run typecheck && npm test
npm --prefix dashboard run build && npm --prefix dashboard test

# The live page. Uses port 4194, or the one in AGENTRELAY_E2E_PORT.
cd dashboard
npx playwright install chromium --only-shell
npx playwright test -c e2e/integration.config.ts
cd ..

# With a clean AgentRelayTest at fixtures-v1 next to this checkout.
git -C ../AgentRelayTest rev-parse HEAD
python3 ../AgentRelayTest/verify.py
node --test dist/tests/ar4-integration-rehearsal.js

# About four minutes and up to the limit of 200 open tasks. The argument is the length of each idle step in seconds.
node dist/tests/ar4-integration-measure.js 60
```

Every run uses its own temporary directory and home. The real state directory
is not opened. The live page config starts the browser with `--in-process-gpu`,
because its separate GPU process did not start in the shell used here.

## Reproduce on Windows

**Untested.** These steps follow from the code and were not tried.

The root tests, the live page, the rehearsal and the measurements need Unix
sockets and `/tmp`. Run them in WSL2 with the Mac commands above. That is
evidence for Linux, not for Windows. Natively, in PowerShell with Node 24.19.0:

```powershell
npm ci --ignore-scripts --no-audit --no-fund
npm --prefix dashboard ci --ignore-scripts --no-audit --no-fund
npm run typecheck
npm run build
npm --prefix dashboard run build
npm --prefix dashboard test
py -3 ..\AgentRelayTest\verify.py
npm run dashboard
```

The last command opens the workspace of the signed-in user, not a disposable
one. Without `--lan` it serves this computer only. It uses the credential store then
only when you remove trust in a machine or forget one, to delete its secret.
Open the printed link, freeze, resume, reload and stop with Ctrl+C. Record the
Windows version and what happened in the pull request.
