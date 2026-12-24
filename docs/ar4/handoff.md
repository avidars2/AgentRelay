# AR4 · Handoff for the owner's review

For the owner, who decides whether AR4 is accepted, and for later contributors.
[Epic #21](https://github.com/avidars2/AgentRelay/issues/21) ·
[Milestone](../milestones/AR4.md) · [How to run the dashboard](../../dashboard/README.md) ·
[Verification](verification.md) · [Evidence](evidence/) (pending, comes with #40)

**State: ready to review, one part in progress.** Described is the branch
`epic/21-operator-dashboard` at `ffb79be`, 23 December 2026. The browser checks
of the four designs (#40) are still pending: their evidence is being made
again at this revision. Nothing has run on Windows. No real credential store,
second computer or model was used.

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
`ffb79be` merged:

| Check | Result |
| --- | --- |
| Install, root and dashboard | 129 and 205 packages |
| Types, root and dashboard | pass |
| Root tests | 471 pass, 0 fail, 0 skipped |
| Dashboard tests | 827 pass in 42 files |
| Dashboard build | pass |
| Preview | answers. Run with `-- --port 4198`, not on the default port 4173 |
| Browser test (`npm run e2e`) | 1 pass, with a copy of its configuration set to port 4198 |
| Live page (`npx playwright test -c e2e/integration.config.ts` in `dashboard/`) | 15 pass. It stays outside CI for AR4 |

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
| Text session of a guest (`coordinate.js join`) | two hours, also when its working session is longer | Start the guest again |
| Trust between two machines | until you remove it or a key changes | Reconnects by itself, also after a restart |
| Working session of an agent | 30 minutes, 2, 8 or 24 hours, as you choose. The cap becomes 7 days in a follow-up pull request | Extend it, or start a new one |
| A client process | until it ends, the service stops or its session is revoked | A new process has a new key and needs a new working session |

Trusting a machine never gives an agent a working session. The reconnection of
machines was tested only within one computer.

## Integration checklist

State at `ffb79be`. "Reviewed" is the last revision that a separate reviewer
approved. "Limits" means done, with an open point listed further down.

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
| #40 Verify four designs and cross-platform usability | **pending** | none | not merged | Its first run found the four faults fixed in the third polish round. The final result is not in yet. |
| #41 Verify service integration, test-repo rehearsal and cost | limits | `a485af2` | `5a4f07f` | The rollback text missed protections that are lost on `main`. See [verification](verification.md). |
| #42 Package previews and the integrated epic for owner review | **in progress** | none | not merged | This document and the README. |

## Decisions to confirm

These were made during the build. Confirm or overrule each one.

**What the merge changes in AR3**

1. The AR3 task service behaves differently after the merge, also when nobody
   starts the dashboard. This is an item to confirm at acceptance. The
   [list is under Rollback](#what-the-merge-changes-without-the-dashboard).

**Sign-in**

2. A sign-in lasts eight hours and cannot be extended.
3. A link works once, for five minutes, and is printed only in the terminal of
   the service. The service refuses to start without a terminal. Any program of
   the same user can cause a new link, once in 30 seconds. It cannot read the
   link, but it cancels one that you have not used.
4. The page keeps its proof in the storage of the tab, not in a cookie. Other
   tabs of the same browser get it from an open tab.

**Machines**

5. Pairing is off without `--lan`. Then no change to a machine is possible,
   not even removing trust. The one exception is "Keep current identity".
6. A warning about another key does not cut off a machine that proves its old
   key. Only you end the warning.
7. Accepting another key ends all working sessions of that machine.
8. A replaced key needs revoke, forget and a new pairing. After forget, a
   revoked key may be paired again.

**Authority and work**

9. Tier C always needs a separate confirmation, also to extend an ended session.
   A role change lowers tier C to B. A and B stay.
10. **Length of a session, tier C included: answered by the owner on 23 December
    2026.** The cap becomes 7 days for every tier, in a follow-up pull request
    that is not finished. Until then the dashboard allows up to 24 hours for every
    tier, and the terminal of the AR3 service up to two for tier C.
11. At most 200 open tasks, for you and the agents together.
12. Revoking an agent makes the outcome of its running work unknown. An agent
    whose session has expired cannot report either.
13. A paused agent, or one with used-up quota, takes no new work. It may still
    report.
14. Sessions last 30 minutes, 2 hours (default), 8 hours or 24 hours. The
    follow-up in decision 10 changes the longest one.
15. If the clock of the computer was set back while the service was down, the
    service accepts the new time.

**Messages**

16. Text that cannot be delivered waits at most two hours and then fails. Text to
    a role without a holder goes to the next primary.
17. While frozen, a message waits and is sent after resume.
18. A reply does not count as acknowledgment of a task.
19. Text that looks like a password or token is refused.
20. Agents cannot write text to each other through AR6 sessions.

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

**Not checked:** Windows, Linux outside the root tests in CI, Firefox, Safari,
a real screen reader, classic scroll bars, real desktop notifications and
sleep and wake of a computer.

The independent reviewer of this document could not run these either: Windows,
`--lan`, real credential stores, `join` with a real provider, and the copy and
revert commands of the rollback. The copy command was run once by the author with
a temporary home directory.

### After AR4

The owner decided that these are not part of this pull request:

- A cap of 7 days for the length of a session, for all tiers. Decided on
  23 December 2026. It is being built for a second, small pull request on top of
  the epic.
- Access to the dashboard from elsewhere, remote or hosted. A blind relay, a
  direct route from the browser and a tunnel were compared. The owner favours the
  blind relay.
- Setting up once, in three parts: standing sessions for the lower tiers, a
  lasting sign-in for the operator, and starting the service at login.

## Checks that only the owner can do

All **not run here**. They touch real credentials, a second computer or a model.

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
- a session may last up to 24 hours. Tier C started in this terminal may last up
  to two. The dashboard does not have that limit. A follow-up pull request raises
  the cap to 7 days for every tier,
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
| Keys, only after `--lan` | Keychain, service `agentrelay.devices` | `%LOCALAPPDATA%\AgentRelay\credentials` |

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
since. Step 1 is only for `--lan`.

1. If you used `--lan`: remove trust and forget each machine in the dashboard.
   This deletes its key here. Not run here with a real store.
2. Finish or stop running work and reconcile it.
3. Revoke every agent that must not work. Do not rely on a pause or
   on used-up usage. `main` ignores both.
4. Freeze, then stop the service with Ctrl+C.

A freeze and an earlier revoke hold on `main`. A freeze also ends earlier
approvals, so a push that waits must be approved again there.

### Take it back

1. Revert the one pull request on a branch, and merge that. Not run here, because
   the pull request does not exist yet.

   ```sh
   git revert -m 1 <merge commit of the pull request>
   ```

   Leave out `-m 1` if the pull request was squashed.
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
- **Agents need a new grant.** `tasks.js client` makes a new key at each start.
  Tasks accepted under the old key stay with the old session. `main`
  has a `handoff` command for this. It was not tried.
- Messages, machines and dashboard history stay in the store but are not shown.

If the service was killed instead of stopped, `main` does not start until
`tasks.sock` is removed by hand, as [AR3](../milestones/AR3.md) describes.

## Suggested pull request summary

To copy. It follows the template on the branch `docs/pr-template`. Before use:
fill in the values of #40, run the checks again on the head commit of the pull
request, and tick the open boxes only where they are true. #34 and #38 have no
`Closes` line, because they ask for Windows and nothing has run there. Add the
lines if the native Windows run counts as a separate owner check.

Suggested title: `Add a local operator dashboard for agents, tasks and machines`

```markdown
## Summary

Adds a local dashboard with which the operator sees and directs agents, tasks,
approvals, messages and machines. It has a preview with invented data and a live
mode that serves the real workspace on this computer only. The AR3 task service
shares the code, so it changes too, also when nobody starts the dashboard.

- Milestone and checklist item: AR4, 4.1 to 4.6
- Epic: #21
- Closes #22
- Closes #23
- Closes #24
- Closes #25
- Closes #26
- Closes #27
- Closes #28
- Closes #29
- Closes #30
- Closes #31
- Closes #32
- Closes #33
- Closes #35
- Closes #36
- Closes #37
- Closes #39
- Closes #41
- Risk: high (authentication, permissions, protocol, persistence, security and dependencies)

## What changed

- Four designs that share one set of data and actions, with eight scenarios, a
  way to simulate faults, and reset.
- A service on 127.0.0.1 with single-use sign-in links, live updates and history.
- Operator actions for tasks, approvals, roles, tiers, pause, revoke and freeze.
  The service decides each one.
- Working sessions with a limited length, and recovery after a restart or a crash.
- Pairing of a Mac and a Windows computer, only with `--lan`.
- Messages with a result for each recipient, and text to model sessions that the
  operator starts.
- Changes of the AR3 task service: the full list is in `docs/ar4/handoff.md`,
  "What the merge changes without the dashboard".

Out of scope: remote or hosted access, standing sessions, a lasting operator
sign-in, start at login, and the cap of 7 days for the length of a session. The
owner decided on that cap on 2026-12-23. It comes in a separate pull request that
is not finished.

## Decisions and tradeoffs

- The owner is asked to confirm the changes of the AR3 task service and the other
  decisions in `docs/ar4/handoff.md`, "Decisions to confirm".
- Sign-in uses a proof in the storage of the tab and not a cookie, because another
  program on a local port could take a cookie.
- Each change builds the whole view again. That is simple and correct, and the cost
  grows with the open tasks. Measured up to the limit of 200 in
  `docs/ar4/verification.md`.
- Remaining risks: the Windows code has never run, and no real credential store,
  second computer or model was used.
- New dependencies, both in the root. `dashboard/` adds none.

| Name | Version | License | Why |
| --- | --- | --- | --- |
| `ws` | 8.23.4 | MIT | WebSocket server for live updates. Node has only a client. |
| `@types/ws` | 8.18.2 | MIT | Its types, for development only. |

## Verification

Results so far are from epic `ffb79be`. **Run them again on the head commit.**

| Check | Command | Platform | Result (pass, fail, skipped) |
| --- | --- | --- | --- |
| Types | `npm run typecheck` and `npm --prefix dashboard run typecheck` | macOS, Node 24.19.0 | pass |
| Root tests | `npm test` | macOS, Node 24.19.0 | 471 pass, 0 fail, 0 skipped |
| Dashboard build and unit tests | `npm --prefix dashboard run build && npm --prefix dashboard test` | macOS, Node 24.19.0 | pass, 827 pass in 42 files |
| Browser tests | `npm --prefix dashboard run e2e` | macOS, headless Chromium | pending, #40 |
| Page against the live service | `npx playwright test -c e2e/integration.config.ts` in `dashboard/` | macOS, headless Chromium | 15 pass. Opt-in, not in CI |
| Rehearsal with AgentRelayTest | `node --test dist/tests/ar4-integration-rehearsal.js` | macOS, Node 24.19.0 | 1 pass at `04b6f9a`. A reviewer repeated it at `db42a71`: 1 pass |
| Rollback to `main` with tasks | by hand, see `docs/ar4/verification.md` | macOS, Node 24.19.0 | tried at `04b6f9a`. Works, with the losses listed there. Root `src/` has not changed since |

- [ ] These results are from the head commit, not an earlier one
- [ ] No test is skipped, or each skip is listed above with its reason
- [x] Failure paths are tested, and restart behaviour wherever state persists
- [x] Live checks are listed separately from simulated ones, and nothing simulated is claimed as live

Simulated: models, credential stores, second machines and all preview data. The
"live service" above is the real service with a temporary directory. Not run:
Windows, `--lan`, real credential stores, a real model turn, other browsers.

Evidence (sanitized logs, screenshots, measurements): `docs/ar4/verification.md`,
and `docs/ar4/evidence/` (pending, #40)

## Independent review

Builders and reviewers were separate Claude Opus 5.6 sessions, directed by Claude
Fable 5.2. No person has reviewed the code, and the owner has not approved it.

| Issue | Reviewed commit | Reviewer | Findings and how they were resolved |
| --- | --- | --- | --- |
| #22 | `74604e4`, fixes `14274b3` | independent Claude Opus 5.6 session | One broken control blanked the page. A closed task showed an open hold. |
| #23 | `0f9c568`, fixes `14274b3`, rules `898fd86` | independent Claude Opus 5.6 session | Role messages did not follow a new primary. The rules of preview and service were aligned with random runs. |
| #24 | `6b372a5` | independent Claude Opus 5.6 session | "Not running" was claimed for unknown work. Long names overlapped. |
| #25 | `bbdb7a1` | independent Claude Opus 5.6 session | Count of unsettled work, and folded alerts. |
| #26 | `19abba6` | independent Claude Opus 5.6 session | Long names left their cards. Labels hid lines of the map. |
| #27 | `fa0778d` | independent Claude Opus 5.6 session | Several sentences claimed more than the data proves. Six review rounds. |
| #28 | `747e71a` | independent Claude Opus 5.6 session | The tier C confirmation survived a change of the choice. |
| #29 | `8e58799` | independent Claude Opus 5.6 session | A closed task offered "Resolve hold". A lost create could be sent twice. |
| #30 | `d07a448` | independent Claude Opus 5.6 session | Reading another thread changed the recipient of a draft. |
| #31 | `639df22` | independent Claude Opus 5.6 session | Resume was unreadable when frozen and offline. |
| #32 | `eae9642` | independent Claude Opus 5.6 session | A machine row could act on the wrong machine. |
| #33 | `68eb1f8` | independent Claude Opus 5.6 session | Alerts were missing for stuck corrections and failed deliveries. |
| #34 | `497fc8a` | independent Claude Opus 5.6 session | Blocker: another program on this computer could take the sign-in cookie. It is replaced by a proof that only this page can read. |
| #35 | `c1e3e25` | independent Claude Opus 5.6 session | A large view did not fit into one message. |
| #36 | `5506b90` | independent Claude Opus 5.6 session | Blocker: a role change could drop a restrictive route. |
| #37 | `0c3398c` | independent Claude Opus 5.6 session | Blocker: 16 silent connections closed pairing. A revoked key could return under a new name. Five reviews. |
| #38 | `22a5869` | independent Claude Opus 5.6 session | Sessions survived a half-finished revoke. A clock set back revived ended sessions. |
| #39 | `46ab62f` | independent Claude Opus 5.6 session | A message could be sent twice after resume. Agents could answer each other without end. |
| Assembly of the service | `8b63586` | independent Claude Opus 5.6 session | A refused key change still ended sessions. |
| Assembly of the page | `3e1b332` | independent Claude Opus 5.6 session | The dialog for a new key did not name the sessions that it ends. |
| Polish of times and wording, two rounds | `6104513`, `5991d9f` | independent Claude Opus 5.6 session | Time of an approval, time of the last view, waiting text. |
| Polish of notices, contrast and dialogs, third round | `e999fac` | independent Claude Opus 5.6 session | The browser checks found four faults: weak contrast of the search hint and of a link in design C, notices that covered controls, and a dialog in design B that did not fit. The review also found that a second click after "Retry same request" could send a different action. |
| Text to managed guests (part of #39) | `74a53ad` | independent Claude Opus 5.6 session | A guest was bound to a machine only by name. A frozen machine still started model turns for another one. Three review rounds. |
| #40 | pending | pending | Its first run found four faults, fixed in the third polish round. Result pending. |
| #41 | `a485af2` | independent Claude Opus 5.6 session | The rollback text missed protections that are lost on `main`. Corrected. |
| #42 | pending | independent Claude Opus 5.6 session | First review at `db42a71`: the list of AR3 changes missed two, and this summary did not follow the template. Both changed, second review pending. |

Except where a row says pending, the findings named in the table were fixed and
the fix was reviewed again.
Accepted gaps are in `docs/ar4/handoff.md`. Its table has the merge commits.

- [ ] Each issue was reviewed by someone other than its author, at the commit listed
- [ ] Changes made after a review were reviewed again

## Safety

- [ ] No secrets, tokens, private paths, raw conversations or machine state in the diff, commit messages or evidence
- [x] No new paid service, billing change, live client change or deployment
- [ ] Every commit carries the `Project-owner: @avidars2` trailer

## Handoff

Remaining work:

- #40, browser checks and evidence: pending.
- #42, handoff: second review pending.
- #34 and #38 are built and reviewed, but ask for Windows. Nothing has run there.
- The cap of 7 days for the length of a session, in a separate pull request.

Known gaps: `docs/ar4/handoff.md`, "Unsupported and known limits".

Roll back: finish or stop running work, revoke agents that must not work, freeze
and stop the service. Then revert the merge commit, install and build. Keep the
workspace directory. `main` ignores a pause, used-up usage and some tier limits.
All steps and losses are in `docs/ar4/handoff.md`, "Rollback". The revert itself
was not run.

The owner must check by hand:

- the credential store on the Mac and on Windows, and a locked Keychain,
- the service on Windows, with a second Windows user,
- pairing of the two computers with `--lan`,
- one real model turn, and text between the two computers,
- the page in the browser of daily use, with sleep and wake.

Requested epic reviewer: the owner.
```
