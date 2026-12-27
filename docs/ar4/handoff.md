# AR4 · Handoff for the owner's review

For the owner, who decides whether AR4 is accepted, and for later contributors.
[Epic #21](https://github.com/avidars2/AgentRelay/issues/21) ·
[Milestone](../milestones/AR4.md) · [How to run the dashboard](../../dashboard/README.md) ·
[Verification](verification.md) · [Evidence](evidence/README.md)

**State: ready to review.** Described is the branch
`epic/21-operator-dashboard`, 23 December 2026. All parts are merged there. The
draft pull request is [#55](https://github.com/avidars2/AgentRelay/pull/55). The
[hosted checks](#hosted-checks) found one fault of the service and two tests that
depended on timing. All three are corrected. Nothing has run on Windows. No real
credential store, second computer or model was used. The owner accepted AR4 for macOS on 2026-12-24.

"Run" below means run on one Mac with macOS 26.5, Node 24.19.0 and headless
Chromium. Everything else is marked **not run here**.

## Review in about ten minutes

The preview needs no account and changes nothing outside the page.

```sh
npm --prefix dashboard ci --ignore-scripts
npm --prefix dashboard run preview
```

Open http://127.0.0.1:4173. Stop with Ctrl+C at the end. Every
step was run, with the preview on port 4198.

1. **Four designs.** You start in design A, scenario Normal day. Open Tasks and
   search for `canyon`. Open Messages and type a draft. Change **Design** to B, C
   and D and back. The search and the draft are still there.
2. **An unknown outcome.** Scenario Normal day, Simulate, "Disconnect Build
   laptop". The task "Package the canyon map" becomes "Outcome unknown". Open it
   and choose "Reconcile outcome". The dialog asks what you found and retries
   nothing.
3. **A conflict.** Scenario Conflicting instructions. Open "Package the canyon
   map" and choose "Resolve hold". It needs a sentence about what you decided.
4. **An approval that is out of date.** Scenario Approvals pending, section
   Approvals. Choose Simulate, "Change the target before my next action", then
   approve "Start build work for Package the canyon map" with a note. The page
   says that it was not done and asks you to review the latest state.
5. **Hand over a role.** Section Agents. Open the actions menu of an agent and
   choose "Change role or position". The dialog shows the effect first.
6. **Freeze.** Choose "Freeze all" in the bar, then "Resume work". It is at the
   same place in every design.
7. **A machine with another key.** Scenario Normal day, Simulate, "Show another
   key for Build laptop". Machines shows the warning and "Keep current identity".
8. **The morning view.** Design D, scenario Overnight. It says what waits for
   you and what is not known. Move the slider to go back through the night.
9. **Reset** restores the scenario.

Then read [Decisions to confirm](#decisions-to-confirm) and
[Limits](#unsupported-and-known-limits).

## Walkthrough on a Mac

From a new clone, with Node 24.19.x. All of it was run, except where marked.

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
npm --prefix dashboard ci --ignore-scripts
npm --prefix dashboard run typecheck
npm --prefix dashboard test
npm --prefix dashboard run build
npm --prefix dashboard run preview
```

Results in a new clone of this branch on 23 December 2026, with the epic at
`ffb79be` merged. `src/` and `dashboard/src/` have not changed since. The browser
tests are newer:

| Check | Result |
| --- | --- |
| Install, root and dashboard | 129 and 205 packages |
| Types, root and dashboard | pass |
| Root tests | 471 pass, 0 fail, 0 skipped |
| Dashboard tests | 827 pass in 42 files |
| Dashboard build | pass |
| Preview | answers. Run with `-- --port 4198`, not on the default port 4173 |
| Browser smoke set (`npm run e2e` in `dashboard/`) | 45 pass at `d76fb5e` in 35 s with two workers, run by the orchestrator |
| Whole browser matrix (`npm run e2e:full`) | 183 pass at `3f760ba` in 29.0 min with two workers, run by its builder |
| The same with the evidence (`DASHBOARD_EVIDENCE=1 npm run e2e:full`) | 184 pass at `914b4c3` in 10.3 min with nine workers, run by its builder |
| Live page (`npx playwright test -c e2e/integration.config.ts` in `dashboard/`) | 15 pass. It stays outside CI for AR4 |

The browser tests use port 4173, or the one in `DASHBOARD_E2E_PORT`. The smoke set
is the only browser test in CI. The whole matrix is started by hand.
[Evidence](evidence/README.md) has 79 pictures, 15.1 MB, and says what each check
covers. The measured values are in [results](evidence/results.md).

### Hosted checks

The runs on #55:

| Check | Result |
| --- | --- |
| Secret scan, Gitleaks 8.30.1 over the history | Failed first, with four findings. All are test values. Passes with `.gitleaksignore`, see [decision 26](#decisions-to-confirm) |
| Linux, `ubuntu-latest` | Failed twice on root tests, 469 and 470 of 471. Passed at `99deee4` with the correction below: root tests, dashboard build and unit tests, and the smoke set in the browser, in 4 minutes |
| macOS, `macos-26-intel` | Root tests failed once on a time limit, and the job then reached its limit of 10 minutes in the dashboard unit tests. See below and [decision 27](#decisions-to-confirm) |

**The Linux failure, corrected in `d058948`.** Two tests in
`tests/ar4-assembly-text-machines.test.ts` failed. One showed a fault of the
service: each frame from a paired machine moved its "last contact" in the view,
and nothing announced it, so the page kept the old time until another change. The
last contact now moves at most once a second and is announced each time. The
other was a race in the test, which counted an answer before it could arrive. A
builder session reproduced both in a Linux container: 30 of 30 runs failed before
and 0 of 30 after, also with one CPU. An independent session reviewed the change
at `b4e209b` and approved it.

**The hosted Mac runner is slow.** It needs about 6 times as long for the root
tests as the Mac of the project and more for the dashboard. "a client that never
reads its answers is disconnected" took 15 s in one run and passed its limit of
20 s in another. It takes 1 s on the Mac of the project. Its limit is 60 s since
`87ce67f`. Two files of design D that try every text and every number in every
scenario need more than 10 minutes there together. They take about 90 seconds on
the Mac of the project and pass in the Linux job.

Commit `77edc30` changes test files only. The check before a push runs the tests in
a copy without `node_modules`, and three tests looked for it in the working
directory. They now search upwards. The orchestrator made this change. An
independent session reviewed it at `b4e209b` and approved it, with the higher time
limit of `87ce67f` and the change of the workflow.

### The live dashboard

The live dashboard is a separate step. **It opens your real AR3 workspace**, so
[copy it first](#before-the-first-live-start).

1. `npm run dashboard` in a terminal. It prints a link.
2. Open the link within five minutes. The bar says "live on this computer".
3. Second terminal: `node dist/src/tasks.js client`. It prints a fingerprint.
4. Agents, "Start a working session". Compare the fingerprint, choose role, tier
   and length. The client is now listed as an agent.
5. "Freeze all", reload the page: still frozen. "Resume work".
6. Second terminal: `npm run dashboard -- --link`. The new link appears in the
   first terminal.
7. Session, "Sign out". Stop the service with Ctrl+C.

These seven steps were run with a temporary home directory, never with the real
workspace.

## Walkthrough on Windows

**Untested. No step was run here.** The commands follow from the code. In
PowerShell with Node 24.19.x:

| Step | Command | State |
| --- | --- | --- |
| Install | `npm ci --ignore-scripts` | not run here |
| Build the service | `npm run build` | not run here |
| Install the page | `npm --prefix dashboard ci --ignore-scripts` | not run here |
| Test the page | `npm --prefix dashboard test` | not run here |
| Build the page | `npm --prefix dashboard run build` | not run here |
| Preview | `npm --prefix dashboard run preview` | not run here |
| Live, opens the real workspace | `npm run dashboard` | not run here |
| An agent | `node dist/src/tasks.js client` | not run here |

`npm test` in the root cannot run on Windows itself. It needs Unix sockets and
`/tmp`. Running it in WSL2 tests Linux, not Windows. Start with the preview. It
uses none of the Windows-specific code. That code is the named pipe, the check of
file permissions and the credential store.

## What stays connected

| Connection | Lasts | Then |
| --- | --- | --- |
| Your sign-in to the dashboard | 8 hours, or until the service restarts | Print a new link and open it |
| Text session of a guest (`coordinate.js join`) | two hours or 20 turns, also when its working session is longer | Start the guest again. It has a new key and needs a new working session |
| Trust between two machines | until you remove it or a key changes | Reconnects by itself, also after a restart |
| Working session of an agent | 30 minutes, 2, 8 or 24 hours, or 7 days, as you choose, or [no end](../ar12/guide.md#a-working-session-without-an-end) | Extend it, or start a new one |
| A client process | until it ends, the service stops or its session is revoked | A new process has a new key and needs a new working session, unless its key is [kept under a name](#a-client-that-keeps-its-key) |

Trusting a machine never gives an agent a working session. The reconnection of
machines was tested only within one computer.

### A client that keeps its key

Added on 27 December 2026 with [#51](https://github.com/avidars2/AgentRelay/issues/51). The
task client takes a name for its key:

```sh
node dist/src/tasks.js client --name desk
```

A name has 1 to 40 lowercase letters, digits and dots, as for the
[key of a chat](../ar12/connector.md#the-name-and-the-key).

**Guests have to wait.** The same is built for the managed guest and switched off. Each start of a guest has a fresh two hours
and 20 turns. With a kept key a restart would renew both without asking you. So `coordinate.js join` refuses `--name` until the service
counts them across restarts.

**Chats are not part of this.** The key of a chat belongs to one conversation, and a chat that comes back keeps its tier.

- **What comes back.** Start the client again with the same name, and it is the same agent. It keeps its
  working session with its end, its name, its role and its tasks, and you grant nothing again. That also holds after a
  restart of the service.
- **Tier C does not come back.** After a restart the agent is at tier B until you confirm C again. Tiers A and B stay. The history
  shows this as an act of the service. It also happens while the agent is paused or frozen, or after its time is over. A client
  that connects again by itself after it only lost its connection keeps its tier. The task client does not do that: it ends
  when its connection or the service ends, so its next start is at tier B as well.
- **Approvals.** An approval for one of its tasks that was not used yet ends at the restart. When that happens, or when tier C falls,
  **every unused approval in the workspace ends**, also for other agents, as at each new working session. You are asked again.
  A restart at tier A or B without such an approval ends nothing.
- **What this does not stop.** It guards against an ordinary restart. A program behind the task client that says hello as a chat
  does, or that stores its run id and repeats it, keeps tier C for that working session. Do not give tier C to a program that you
  do not trust with it.
- **When the key is kept.** The credential store gets the entry `task.desk` once the service has accepted the key of the client.
  If the service does not accept it, nothing is kept. An entry gives no authority by itself. Only a working session does.
- **A store that does not work.** When the entry is damaged or the store is locked, the client says so and stops. It does not go
  on with another key. On a computer without a supported store, such as Linux, it says in one line that the key is in memory only.
- **Without a name** the key is in memory, as before, and the client does not ask for the store. A mistyped option is refused.
- **After a revoke** the kept key is that of a stranger. The client is listed as waiting, with the same fingerprint as before, and has
  nothing of the old agent. A working session that ended by time stays ended until you extend it or start a new one.
- **To delete a key** on macOS: `security delete-generic-password -a task.desk -s agentrelay.devices`. On Windows delete
  `task.desk.bin` in `%LOCALAPPDATA%\AgentRelay\credentials`. *Not run here.*

**A copied key.** A second client with a key that is in use is refused. That holds only while the first one is connected. Whoever can read
the credential store, which every program of the same user may be able to, can start a client with that key once the first one has gone. It
is then that agent, with its working session and role, at tier B or lower unless it does what stands under "What this does not stop". To end that, in this order:

1. Revoke the agent. That ends its working session.
2. Delete the entry, or take another name. The old name would come back with the same key, and whoever has the copy has that key.
3. Only then start a new working session, for the client with the new key.

## Integration checklist

State at `d76fb5e`. "Reviewed" is the last revision that a separate reviewer
approved, except for #40. "Limits" means done, with an open point listed further down.

| Part | State | Reviewed | Merged | Main findings, all fixed unless marked |
| --- | --- | --- | --- | --- |
| #22 Build the shared shell and preview controls | done | `74604e4`, fixes `14274b3` | `6c3f3f8`, `221dfe9` | One broken control blanked the page. A closed task showed an open hold. |
| #23 Implement a resettable synthetic workspace | limits | `0f9c568`, fixes `14274b3`, rules `898fd86` | `34f32a3`, `221dfe9`, `18d906f` | Role messages did not follow a new primary. The rules of preview and service were aligned with random runs. |
| #24 Design A: Command Center | done | `6b372a5` | `1dfc2da` | "Not running" was claimed for unknown work. Long names overlapped. |
| #25 Design B: Workspace | done | `bbdb7a1` | `6a3c379` | Count of unsettled work, and folded alerts. |
| #26 Design C: Mission Control | done | `19abba6` | `f780519` | Long names left their cards. Labels hid lines of the map. |
| #27 Design D: Catch-up | limits | `fa0778d` | `32947b7` | Several sentences claimed more than the data proves. Six review rounds. |
| #28 Agents, hierarchy and controlled handoffs | done | `747e71a` | `c20874a` | The tier C confirmation survived a change of the choice. |
| #29 Tasks, revisions and evidence | done | `8e58799` | `d0d7dce` | A closed task offered "Resolve hold". A lost create could be sent twice. |
| #30 Messaging and intervention | done | `d07a448` | `a539ca6` | Reading another thread changed the recipient of a draft. |
| #31 Approvals, permission tiers and freeze controls | done | `639df22` | `119f3f4` | Resume was unreadable when frozen and offline. |
| #32 Machines, sessions and workspace settings | done | `eae9642` | `1213c96` | A machine row could act on the wrong machine. |
| #33 Activity, history and notification preferences | limits | `68eb1f8` | `37a9d98` | Alerts were missing for stuck corrections and failed deliveries. |
| #34 Authenticated local dashboard hosting | limits | `497fc8a` | `50a23e2` | **Blocker:** another program on this computer could take the sign-in cookie. It is replaced by a proof that only this page can read. |
| #35 Connect live snapshots, events and history | done | `c1e3e25` | `d3bdc7c` | A large view did not fit into one message. |
| #36 Server-side task and operator decisions | done | `5506b90` | `7ce7fe2` | **Blocker:** a role change could drop a restrictive route. |
| #37 Durable device pairing and revocation | limits | `0c3398c` | `b6acd22` | **Blocker:** 16 silent connections closed pairing. A revoked key could return under a new name. Five reviews. |
| #38 Session expiry, platform IPC and recovery | limits | `22a5869` | `0de9444` | Sessions survived a half-finished revoke. A clock set back revived ended sessions. |
| #39 Messaging, history and AR6 text coordination | limits | `46ab62f` | `4355fc0` | A message could be sent twice after resume. Agents could answer each other without end. |
| Assembly of the service | done | `8b63586` | `dbbaddf` | A refused key change still ended sessions. |
| Assembly of the page | done | `3e1b332` | `e9d62ac` | The dialog for a new key did not name the sessions that it ends. |
| Polish of times and wording, two rounds | done | `6104513`, `5991d9f` | `c362cbd`, `e524750` | Time of an approval, time of the last view, waiting text. |
| Polish of notices, contrast and dialogs, third round | limits | `e999fac` | `ffb79be` | The browser checks found four faults: weak contrast of the search hint and of a link in design C, notices that covered controls, and a dialog in design B that did not fit. The review also found that a second click after "Retry same request" could send a different action. |
| Text to managed guests (part of #39) | limits | `74a53ad` | `04b6f9a` | A guest was bound to a machine only by name. A frozen machine still started model turns for another one. Three review rounds. |
| #40 Verify four designs and cross-platform usability | limits | `8d21640`, changes required | `d76fb5e` | The whole matrix needs about 30 minutes with two workers, and the hosted job allows 10. CI now runs a smoke set. See below. |
| #41 Verify service integration, test-repo rehearsal and cost | limits | `a485af2` | `5a4f07f` | The rollback text missed protections that are lost on `main`. See [verification](verification.md). |
| #42 Package previews and the integrated epic for owner review | done | `a6105ec` | `6335219` | The list of AR3 changes missed two. The values of #40 and of the hosted checks were filled in after the review. |

**#40 had no second review.** The review at `8d21640` asked for six changes, one of
them blocking: the time in the hosted job. The builder answered all six in
`b4958a2` to `9e2eef7`. The orchestrator checked the scope of the diff and ran the
smoke set.

**Why design D is built as it is (#27).** After a night or a meeting, the operator
has to work out which entries are news. A feed starts at "now" and a badge counts
everything that is open, so both leave that comparison to the operator. In design
D you slide a mark to the moment you left off, and the page is written again from
the entries after it. It is ordered by what you need to know after time away, and
what nobody confirmed stays apart from active work.
[Its own page](../../dashboard/src/variants/d/README.md) says more.

## Decisions to confirm

These were made during the build. Confirm or overrule each one. Decisions 1,
10, 20, 26 and 27 are answered. The others are still open.

**What the merge changes in AR3**

1. The AR3 task service behaves differently after the merge, also when nobody
   starts the dashboard. The
   [list is under Rollback](#what-the-merge-changes-without-the-dashboard).
   The owner confirmed these changes on 24 December 2026, and the new
   dependency `ws` named there.

**Sign-in**

2. A sign-in lasts eight hours and cannot be extended.
3. A link works once, for five minutes, and is printed only in the terminal of
   the service. The service refuses to start without a terminal. Any program of
   the same user can cause a new link, once in 30 seconds. It cannot read the
   link, but it cancels one that you have not used.
4. The page keeps its proof in the storage of the tab, not in a cookie. Other
   tabs of the same browser get it from an open tab.

**Machines**

5. Pairing is off without `--lan`. Then no machine can be paired, approved or
   marked as your own computer, and there is no connection to or from one.
   **Changed by the owner on 24 December 2026**: you can still remove trust and
   forget a machine. "Keep current identity" and "Remove the mark" of your own
   computer work too. The other computer is not
   told. It still lists this one as paired, and is refused when it next tries to
   connect. Removing trust and forgetting delete the secret of that machine from the
   credential store. Nothing else uses the store then, and the start does not touch
   it. If the secret cannot be deleted, the machine stays listed without trust, and
   the page and the history say so. An older version shows that entry of the history
   under the label "Another key shown", with the right sentence.
6. A warning about another key does not cut off a machine that proves its old
   key. Only you end the warning.
7. Accepting another key ends all working sessions of that machine.
   **Added by the owner on 25 December 2026**: when you approve the same key again
   after its approval was lost, and stricter settings are kept for its chats than
   the current ones, a toggle lets you use the current ones. It is off at the
   start. See the [guide](../ar12/guide.md#an-own-computer-needs-approval-again).
8. A replaced key needs revoke, forget and a new pairing. After forget, a
   revoked key may be paired again.

**Authority and work**

9. Tier C always needs a separate confirmation, also to extend an ended session.
   A role change lowers tier C to B. A and B stay.
10. **Length of a session, tier C included: answered by the owner on 23 December
    2026.** The cap is 7 days for every tier, in the dashboard and in the terminal
    of the AR3 service. The limit of two hours for tier C in that terminal is gone.
    The change was reviewed at `2e77837`. Only documents changed after that review.
    **Since 26 December 2026** the dashboard can also start one [without an end](../ar12/guide.md#a-working-session-without-an-end),
    for chats of the operator's own computers.
11. At most 200 open tasks, for you and the agents together.
12. Revoking an agent makes the outcome of its running work unknown. An agent
    whose session has expired cannot report either.
13. A paused agent, or one with used-up quota, takes no new work. It may still
    report.
14. Sessions last 30 minutes, 2 hours, 8 hours (default), 24 hours or 7 days.
    **Changed by the owner on 24 December 2026**: the default was 2 hours.
15. If the clock of the computer was set back while the service was down, the
    service accepts the new time.

**Messages**

16. Text that cannot be delivered waits at most two hours and then fails. Text to
    a role without a holder goes to the next primary.
17. While frozen, a message waits and is sent after resume.
18. A reply does not count as acknowledgment of a task.
19. Text that looks like a password or token is refused.
    **Changed by the owner on 24 December 2026** for his own texts: the page warns
    and he can send that one text anyway. It then stays as it is in the store, on the
    page and in the history, which says that he confirmed it. It goes only to agents
    on this computer. Texts of agents are still refused.
20. Agents cannot write text to each other through AR6 sessions.
    **Changed by the owner on 24 December 2026** for chats that join through the
    connector of AR12. Once AR12 is built, they may write to each other where a
    route allows it. For guests this decision stays. See the
    [record](../adr/0002-existing-chats.md#1-messages-between-agents-are-allowed-for-joined-chats).

**Text to guests**

A guest is a model session that you start yourself with
`node dist/src/coordinate.js join`. The service never starts one.

21. A pause holds the text session and does not close it.
22. A guest on another machine needs the service of its own machine, started
    there with `--lan`.
23. A guest lives two hours from its start.
24. A client may send larger frames only after it has proven its key.
25. A frozen service passes no new text to its guests, and tells the other
    machine. A turn that already runs goes on.

**Secret scan**

26. `.gitleaksignore` names four findings by commit, file and line: the sample
    WebSocket key of RFC 6455 in three host tests, and one invented fingerprint in
    the preview tests. The orchestrator added it in `2bc8eab`. An independent
    session checked at `b4e209b` that the scan reports exactly these four findings
    without the file. Its lines name commits, so #55 needs a merge commit. After
    a squash the scan on `main` would report all four again.
    The owner agreed to keep it on 23 December 2026. The other way was to rewrite
    the history.

**Hosted checks**

27. `.github/workflows/verify.yml` changes. For a branch of this repository the
    macOS job builds the dashboard and does not run its unit tests. The Linux job
    runs them, and the project runs them on its own Mac. A pull request from a fork
    still gets them on both runners, and its macOS job may take 25 minutes instead
    of 10. The owner asked on 23 December 2026 to leave out hosted work that
    repeats local work where the time limit is the problem, for the project's own
    branches only. The limit of 25 minutes for forks is the orchestrator's
    addition, so that a contributor's check can finish. The owner confirmed it
    on 24 December 2026.

## Unsupported and known limits

**Not supported**

- Text to an agent that is not a guest, such as an ordinary Claude or Codex chat
  or `tasks.js client`. The page gives the reason. Tasks work.
- Task commands from an agent on another machine. Pairing connects machines only.
- Withdrawing a message that waits.
- Deleting old dashboard records. The tables only grow.

**Known limits**

- *Service and preview differ.* If a machine disconnects during work, the preview
  marks the outcome unknown at once. The service waits for the timeout of the task.
  The preview also accepts token-like text, and shows shorter fingerprints.
- *No regular sign of life.* After a quiet period without connection, the page
  shows the time of the last change. In design D the list can then become
  shorter while the bell keeps its count.
- *Alerts.* Which failures you have seen is not remembered for each browser.
- *Approvals.* If only a rule change made an approval necessary, its waiting
  time counts from an earlier moment and looks too long.
- *Places for clients.* Sixteen connected programs of the same user can hold every
  place, also without a working session.
- *Pairing.* With `--lan`, any computer on the network that connects can read the
  ID, name and platform of this one. The credential stores do not protect against
  other programs of the same user. A revoked machine keeps trying to connect, at
  most every five minutes. The older AR5 listener (`src/lan-peer.ts`) still keeps
  idle connections open.
- *Text to guests.* A provider that ignores its end is reported, not killed. A
  freeze on another machine shows only once a text waits for it. Showing it
  earlier needs a new field in the shared contract. A used guest must be started
  again after a restart of the service or after its session ended.
- *Cost.* Each change builds the whole view again, and a message does so twice.
  The work grows with the open tasks. The numbers, up to the limit of 200, are in
  [verification](verification.md#measurements).
- *Tests.* Two deliberate faults were not caught by a test: the end of the slider
  in design D, and one check for changed tasks in `shared/workspace.tsx`.
- *Machines.* If a link to a machine comes up and cannot be saved, its last contact
  changes without a notice to the page. A reviewer showed this with a failing
  store. The count and time of a repeated identity warning also change silently
  once 12 warnings a minute are used up, which is intended.
- *Hosted checks.* The 25 minutes for a fork on macOS are not measured. No test
  covers a clock that is set back between two frames of a machine. A pull request
  that adds a line to `.gitleaksignore` gets no high-risk warning.
- *Hosted checks.* The dashboard unit tests do not run on macOS in CI for a
  branch of this repository. Nobody enforces the local run on a Mac: the check
  before a push runs the root tests only. Under load, "texts around crossing
  machine links give one turn each" passed its limits of 5 seconds in a Linux
  container. A slow runner could do the same. See [hosted checks](#hosted-checks).
- *Browser checks.* They cover the preview in headless Chromium on macOS. CI runs
  only the smoke set, so a later change has only that behind it until somebody runs
  the whole matrix. More limits are in the [evidence](evidence/README.md#limits):
  - The search for dead controls goes three steps deep. In each design and scenario,
    24 to 63 controls never become available in that depth and are not pressed. Most
    are the last button of a dialog. [Results](evidence/results.md#controls) lists them.
  - A confirmation can cover controls for up to 6 seconds, such as "Grant a session in
    Agents" in Machines and the message field. A click on a covered place does nothing.
  - Dragging, touch, zoom, long names and many agents were not tested.
- *Notices.* A control does not move because a notice comes or goes, and a second
  click or Enter at the same place sends nothing else. These gaps remain:
  - A notice can appear over a pointer that rests.
  - New data can move the list in Messages, also without a retry.
  - After a retry in Messages, a double click on the empty room under the list can
    send another lost message again, under its same operation ID. Seen in designs
    A, C and D at one of 16 window heights.
  - A message that you retry from its notice leaves the list of the composer at once.
  - The title "No answer. It may have happened." can stay above a text of the
    service that says it was done. The text is right.
  - All notices about a lost answer look alike in their visible text.
  - Result texts in Approvals move Approve and Reject. Both open a dialog first.
- *Console.* The strict content policy of the live page causes one console
  message for each dialog. It has no visible effect.

**Not checked:** Windows, the browser tests on Linux, Firefox, Safari,
a real screen reader, classic scroll bars, real desktop notifications and
sleep and wake of a computer.

The independent reviewer of this document did not run these either: Windows,
`--lan`, real credential stores, `join` with a real provider, and the copy and
revert commands of the rollback. The copy command was run once by the author with
a temporary home directory.

### After AR4

The owner decided that these are not part of this pull request:

- Access to the dashboard from elsewhere, remote or hosted. A blind relay, a
  direct route from the browser and a tunnel were compared. The owner favours the
  blind relay.
- Setting up once, in three parts: standing sessions for the lower tiers, a
  lasting sign-in for the operator, and starting the service at login.

## Checks that only the owner can do

All **not run here**. They touch real credentials, a second computer or a model.
The owner ran the two Mac checks on 2026-12-24 and accepted AR4 for macOS. The
[build log](../BUILD-LOG.md) has the results. Everything else below is still open.

- [ ] **Credential store, Mac and Windows.** Choose a label of 4 to 20
      lower-case letters and digits. The probe writes only entries with this label and removes them.

      ```sh
      node dist/tests/ar4-devices-probe.js store check1 --real-store
      node dist/tests/ar4-devices-probe.js argv check1 --real-store
      ```

      Expect `"verdict":"pass"` twice. The second shows that no secret appears in
      a process list. `inconclusive` proves nothing, so run it again. Do Windows
      before pairing.
- [ ] **Windows service.** `npm run dashboard` starts. A second start is refused.
      `icacls "$env:LOCALAPPDATA\AgentRelay\ar3"` lists only your user. A second
      Windows user cannot open the pipe.
- [ ] **Pairing of Mac and Windows.** On each, `npm run dashboard -- --lan
      <private IPv4 of that computer>`. Allow private networks only if the
      firewall asks. Compare the fingerprints on both screens before you trust.
      Then restart one side: it reconnects without a question. Remove trust: the
      other side is disconnected at once. Forget the machine at the end.
- [ ] **Locked Keychain.** With the Keychain locked, start with `--lan`. Pairing
      must be unavailable with a reason, and no new identity may appear.
- [ ] **A real model turn on the Mac.** It needs a profile and a budget that you
      approved. Each text is one turn.
      1. `npm run dashboard`, and open the link.
      2. Second terminal: `node dist/src/coordinate.js join "$(command -v agy)"`.
         Expect `ready`, then `registered` with a fingerprint.
      3. Start a working session for that fingerprint with the role reviewer. A
         first builder would become primary and be offered tasks that it cannot take.
      4. Send `Reply only with SAMPLE-1`. Expect the answer and one `turn`.
      5. Freeze and send another text: it waits. Resume: one more `turn`.
      6. Revoke the session. Enter `stop` in the second terminal.
- [ ] **Text between two machines.** Build **the same commit on both machines and
      restart both services**. An older version on the guest's machine does not
      stop texts while it is frozen.
      1. Start both with `--lan` and pair them, as above.
      2. Windows, second terminal:

         ```powershell
         $agy = (Get-Command agy.exe -CommandType Application).Source
         node dist/src/coordinate.js join "$agy" "NAME OF THE MAC"
         ```

         Use the name that the Windows dashboard shows. Expect `carried`, and
         compare the key.
      3. On the **Mac**, start a working session for the printed fingerprint. The
         guest is also listed on Windows. Do not give it a session there.
      4. Send one text. Expect the answer.
      5. Send another. Stop the Windows service during the turn and start it
         again within three minutes. Expect an unknown outcome, then delivery, and
         only one `turn` for that text.
      6. Remove trust in Windows on the Mac. The agent loses its session at once.
- [ ] **Your own browser**, with sleep and wake of the computer.

## Rollback

### What the merge changes without the dashboard

The owner is asked to confirm this at acceptance.

On macOS, AR1, AR5 and AR6 behave as before. AR6 only gains the command `join`.
On Windows the directory of AR1 moves to `%LOCALAPPDATA%\AgentRelay`. **The AR3
task service (`node dist/src/tasks.js operator`) changes everywhere**, because the
dashboard shares its code. From the merge on, also when nobody starts the dashboard:

- it adds tables with the prefix `dash_` to its store at the first start,
- it refuses new tasks above 200 open ones,
- a session may last up to 7 days at every tier. The limit of two hours for tier C
  in this terminal is gone,
- the terminal also accepts `create` and `role`,
- an agent may report its usage. One with used-up usage, or paused in the
  dashboard, takes no new work here either. An orchestrator in that state cannot
  create or send tasks. This terminal cannot lift a pause: use the dashboard, or
  revoke the agent and grant a new session,
- revoking an agent makes its running tasks uncertain and closes its connection,
  which ends `tasks.js client`,
- the route from orchestrator to builder always applies, and removing a route
  that does not exist is an error,
- an ended session stays ended when the clock is set back,
- a socket file left by a crash is replaced by itself,
- a client that does not read its answers is disconnected,
- a client that has proven its key may send larger frames, 24,576 instead of
  8,192 bytes,
- on Windows it uses a named pipe and `%LOCALAPPDATA%`.

The merge also adds one dependency to the root, `ws`, and its types,
`@types/ws`, for development.

### Where the data is

| | macOS | Windows (not run here) |
| --- | --- | --- |
| Workspace of AR3 and the dashboard | `~/Library/Application Support/AgentRelay/ar3` | `%LOCALAPPDATA%\AgentRelay\ar3` |
| Keys: of machines only with `--lan`, of chats and clients only with a name | Keychain, service `agentrelay.devices` | `%LOCALAPPDATA%\AgentRelay\credentials` |

The browser keeps the proof of the tab, which ends with the sign-in, some state
of the page and your notification preferences.

### Before the first live start

Stop the AR3 service. Then copy the workspace, if there is one:

```sh
cp -Rp "$HOME/Library/Application Support/AgentRelay/ar3" "$HOME/agentrelay-ar3-before-ar4"
```

Run with a temporary home directory only. On Windows, copy the folder from the
table. Not run here.

### Before a rollback

These steps are the ones in [verification](verification.md#rollback-to-main-with-tasks),
where the rollback was tried with tasks at `04b6f9a`. Root `src/` has not changed
since. Step 1 is only for a computer that was paired.

1. If you paired a machine: remove trust and forget each machine in the dashboard.
   This also works without `--lan`. It deletes the secret of that machine here, and
   the system may ask you to unlock the credential store. Without `--lan` the other
   computer is not told, so remove this one there too. Not run here with a real store.
   If the system asks you to unlock the store and the page answers "Machine pairing
   did not answer", the delete may still be carried out and is then recorded, so look
   at the history. AgentRelay takes the store's word that the secret is deleted and
   does not read it again.
2. Finish or stop running work and reconcile it.
3. Revoke every agent that must not work. Do not rely on a pause or
   on used-up usage. `main` ignores both. **Revoke every task client whose key is
   [kept under a name](#a-client-that-keeps-its-key)**, and do it before you stop the service. An older version accepts a kept key too, so
   the working session would go on there. Then delete the entries `task.<name>`. *This follows from the code
   and was not tried with an older version.*
4. Freeze, then stop the service with Ctrl+C.

A freeze and an earlier revoke hold on `main`. A freeze also ends earlier
approvals, so a push that waits must be approved again there.

### Take it back

1. Revert the one pull request on a branch, and merge that. Not run here, because
   the pull request is not merged.

   ```sh
   git revert -m 1 <merge commit of the pull request>
   ```

   Do not squash the pull request, see [decision 26](#decisions-to-confirm).
2. Install and build again: `npm ci --ignore-scripts` and `npm run build`.
3. Keep the workspace. `main` opens it, keeps all tasks, holds and reports, and
   does not use the `dash_` tables. A trigger in the store still adds a row to
   `dash_past_sessions` when `main` revokes or replaces a grant. That is harmless. Put the copy back only if you want to lose
   everything since then. **Do not delete the directory to remove the dashboard.
   It also holds the AR3 tasks.**
4. Check the open tasks before you lift the freeze, because of the losses below.
5. If you used `--lan`, the own identity of the computer stays in the credential
   store. To remove it, delete the entries of the service `agentrelay.devices`
   in Keychain Access, or the Windows folder above. Not run here.

### What is lost on `main`

- **A pause.** A paused agent can accept and start work.
- **The stop for used-up usage.** Such an agent can accept work.
- **A tier limit after a role change.** If the creator of a task moved to
  another role, the limit of its route may no longer apply, and work can start
  without approval.
- **Revoking no longer marks running work.** The task stays `running` instead of
  becoming uncertain.
- **Agents need a new grant.** `tasks.js client` makes a new key at each start. That is also so for one with a kept key: the
  client of `main` does not read the store and ignores `--name`. `coordinate.js join` answers `--name` there with its usage.
  Tasks accepted under the old key stay with the old session. `main`
  has a `handoff` command for this. It was not tried.
- Messages, machines and dashboard history stay in the store but are not shown.

If the service was killed instead of stopped, `main` does not start until
`tasks.sock` is removed by hand, as [AR3](../milestones/AR3.md) describes.

## Pull request

The draft pull request is [#55](https://github.com/avidars2/AgentRelay/pull/55),
from `epic/21-operator-dashboard` to `main`. Its text is the current summary. #34
and #38 stay open there, because they ask for Windows and nothing has run there.
