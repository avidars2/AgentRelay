# AR4 · Verification of the assembled dashboard

Evidence for [#41](https://github.com/avidars2/AgentRelay/issues/41) under
[epic #21](https://github.com/avidars2/AgentRelay/issues/21). It covers the
composed service (`src/dashboard/assembly.ts`) and the built page together.
All data is synthetic. No model, real credential store, second machine or
`--lan` was used, and nothing was spent.

Measured on 23 December 2026 on one Apple M5 Pro Mac with macOS 26.5.1,
Node 24.19.0 and headless Chromium from Playwright 1.66.1. The base is epic
commit `e9d62ac`. **Windows and Linux were not run.**

## What was run

Start in the AgentRelay checkout after `npm ci` in the root and in
`dashboard/`, both with `--ignore-scripts --no-audit --no-fund`.

| Check | Command | Result |
| --- | --- | --- |
| Types | `npm run typecheck` | pass |
| Root tests | `npm test` | 411 pass, 0 fail, 0 skipped. 7 are new |
| Page build | `npm --prefix dashboard run build` | pass, with a notice about one large chunk |
| Page tests | `npm --prefix dashboard test` | 653 pass in 35 files |
| Live page | `npx playwright test -c e2e/integration.config.ts` in `dashboard/` | 15 pass, 0 skipped |
| Fixtures | `python3 ../AgentRelayTest/verify.py` | 5 OK at `a98988b07a3959491ce7b5f9aba22a9651d57ee1` |
| Rehearsal | `node --test dist/tests/ar4-integration-rehearsal.js` | 1 pass |
| Measurements | `node dist/tests/ar4-integration-measure.js 60` | tables below |

The last three rows and the live page are opt-in. `npm test` needs neither
the sibling checkout nor a browser. `npm run e2e` does not include the live
page, because that needs both builds first.

## What the tests show

`tests/ar4-integration.test.ts` runs the composed service in process with a
real store and sockets, two signed-in browsers and a clock that the test moves.

- A freeze with three tabs is one transaction and one update for each tab.
  Half an hour without activity runs no statement and sends no frame.
- Refused actions leave every row of every table as it was and reach no tab.
  Covered are old versions, unknown fields such as `actor`, an unavailable
  action, a wrong state, a foreign origin and a missing or false proof.
- A client that lost its connection gets one snapshot, equal to what the
  other client followed by updates. The snapshot runs no SQL.
- An action whose answer was lost happened once, also when it is repeated
  after a restart. The operation cannot be reused for something else.
- Freeze from one client binds the other before it has heard of it. Running
  work still reports. Only the current rules lift the freeze.
- A freeze and eight sends at the same time end in one order for everybody.
- A repository name and a commit travel as plain text and survive a restart.

`dashboard/e2e/integration.live.ts` runs the built page against the service in
a process of its own, with agents on the private socket.

- In each design: create, send, accept, start, report and verify a task, and
  freeze and resume, in two browsers. **Design D was still a placeholder at
  this revision**, so its two passes only cover the plain layout.
- A decision on an old view and an approval that was already rejected are
  refused, and the page says so.
- A cut event socket comes back by itself with what was missed. A reload keeps
  the sign-in. After a stop the old data is marked and actions wait. A new link
  in the same tab then shows the stored, still frozen state.
- A lost answer stays unknown until the same request is repeated.
- The page contacted only its own address, and no script error occurred.

Four faults were put into the compiled service one at a time: no receipts, no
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
| Start, empty store | 1 | 0 | 0 | 0 | 0 | 31 | 3 | 253 |
| Idle 60 s, no tab | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 6.3 |
| Idle 60 s, one tab | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 5.5 |
| Idle 60 s, three tabs | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 5.3 |
| Sign in | 1 | 1 | 211 | 654 | 0 | 0 | 0 | 2.9 |
| Event socket and snapshot, 40 tasks | 1 | upgrade | 353 | 21,544 | 1 | 0 | 0 | 3.3 |
| Create, three tabs | 10 | 1 | 471 | 2,548 | 3 | 113 | 1 | 5.2 |
| Send to the builder, three tabs | 10 | 1 | 338 | 2,527 | 3 | 122 | 1 | 5.1 |
| Freeze or resume, three tabs | 10 | 1 | 322 | 1,165 | 3 | 120 | 1 | 5.9 |
| Message that cannot be delivered, three tabs | 5 | 1 | 429 | 2,301 | 3 | 235 | 3 | 7.2 |
| Agent accepts, three tabs | 1 | 0 | 0 | 3,318 | 3 | 125 | 1 | 5.7 |
| Agent starts, three tabs | 1 | 0 | 0 | 3,306 | 3 | 122 | 1 | 4.5 |
| Agent reports, three tabs | 1 | 0 | 0 | 3,369 | 3 | 117 | 1 | 5.6 |
| Verify, three tabs | 1 | 1 | 358 | 3,961 | 3 | 120 | 1 | 6.6 |
| The same verify again | 1 | 1 | 358 | 678 | 0 | 1 | 0 | 3.7 |
| A denied action | 1 | 1 | 338 | 653 | 0 | 7 | 1, rolled back | 3.2 |
| History, one page of 8 | 1 | 1 | 173 | 2,893 | 0 | 8 | 0 | 6.6 |
| Reconnect of one tab, 51 tasks | 1 | 1 and upgrade | 518 | 29,941 | 1 | 0 | 0 | 3.8 |
| Fresh snapshot on request | 1 | 0 | 23 | 29,169 | 1 | 0 | 0 | 3.3 |
| Batch of 100 creates, each | 100 | 1 | 472 | 2,557 | 3 | 222 | 1 | 6.2 |
| Batch of 96 sends, 16 at a time, each | 96 | 1 | 340 | 2,542 | 3 | 321 | 1 | 6.3 |

One create in the batch took 7.4 ms and one send 6.4 ms of wall time, updates to
three tabs included. A snapshot has 20.8 KiB with 40 tasks and 75.7 KiB with 151.
The store then had 520 KiB, without its journal files.

Memory: 16 to 19 MiB of JavaScript heap after a collection. Resident memory was
82 to 101 MiB in normal use, with a peak of 110 MiB in the batches.

The page in a browser, with 40 tasks:

| Step | Requests | Bytes out | Frames | SQL | Until the tasks show |
| --- | --- | --- | --- | --- | --- |
| First load with a link, empty cache | 6 | 973,387 | 1 | 0 | about 100 ms |
| Reload | 2 | 22,068 | 1 | 0 | about 30 ms |
| Second tab of the same browser | 2 | 22,064 | 1 | 0 | about 80 ms |

Requests are those that reached the service, without the upgrade. Files come
uncompressed. On loopback that costs little.

What this means for the [budget](../milestones/AR4.md#load-and-storage-budget):

- Met: no idle SQL or frames, cached snapshots without SQL, one snapshot for
  each reconnect, and one action, one transaction and three updates for a
  freeze with three tabs.
- **Every commit rebuilds the whole view.** A rebuild took 8 statements plus 2
  for each open task: 8, 108 and 208 with 0, 50 and 100 tasks. This explains
  the growth in the batches. The limit is 200 open tasks. The time stayed
  near 6 ms for each action with up to 151 tasks. The full limit was not measured.
- A message rebuilds the view twice, although the tabs get one update.

## Not known

- **Windows, native.** Nothing ran there: neither the service with its named
  pipe, nor file protection, the terminal, or the credential store.
- **Linux** for these new files. Pull request CI runs the root tests there.
- Browsers other than headless Chromium, and screen readers.
- CPU and memory of the browser, energy use, and a day of continuous use.
- Cost on another computer. Times above are single runs on a busy machine.
- SQL inside SQLite, such as page reads and syncs. Only statements are counted.
- Traffic between machines and text sessions with an agent. Not part of this run.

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

# About four minutes. The argument is the length of each idle step in seconds.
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
one. Without `--lan` it uses no credential store and serves this computer only.
Open the printed link, freeze, resume, reload and stop with Ctrl+C. Record the
Windows version and what happened in the pull request.
