# AR4 · Handoff for the owner's review

For the owner, who decides whether AR4 is accepted, and for later contributors.
[Epic #21](https://github.com/avidars2/AgentRelay/issues/21) ·
[Milestone](../milestones/AR4.md) · [How to run the dashboard](../../dashboard/README.md) ·
[Verification](verification.md) · [Evidence](evidence/)

**State: ready to review as a preview, not complete.** Described is the branch
`epic/21-operator-dashboard` at `e524750`, 23 December 2026. Three parts are
still open there: the browser checks of the four designs (#40), the merge of the
verification of the service (#41) and text from the dashboard to agents (part of
#39). Nothing has run on Windows. No real credential store, second computer or
model was used.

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

Results in a new clone of this branch on 23 December 2026, with the code of
`e524750`:

| Check | Result |
| --- | --- |
| Install, root and dashboard | 129 and 205 packages |
| Types, root and dashboard | pass |
| Root tests | 406 pass, 0 fail |
| Dashboard tests | 783 pass in 40 files |
| Dashboard build | pass |
| Preview | answers. Run with `-- --port 4198`, not on the default port 4173 |
| Browser test (`npm run e2e`) | 1 pass, with a copy of its configuration set to port 4198 |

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
| Trust between two machines | until you remove it or a key changes | Reconnects by itself, also after a restart |
| Working session of an agent | 30 minutes, 2, 8 or 24 hours, as you choose | Extend it, or start a new one |
| A client process | until it ends | A new process has a new key and needs a new working session |

Trusting a machine never gives an agent a working session. The reconnection of
machines was tested only within one computer.

## Integration checklist

State at `e524750`. "Reviewed" is the last revision that a separate reviewer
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
| Text to agents (part of #39) | **open** | none approved | not merged | Last review, at `d316f13`: a frozen machine still starts model turns for another one. A fix exists and waits for review. |
| #40 Verify four designs and cross-platform usability | **open** | none | not merged | No result yet. |
| #41 Verify service integration, test-repo rehearsal and cost | **open** | none | not merged | Written at `bac333e`, on an epic without design D. Must be repeated on the final epic. |
| #42 Package previews and the integrated epic for owner review | **open** | none | not merged | This document and the README. |

## Decisions to confirm

These were made during the build. Confirm or overrule each one.

**Sign-in**

1. A sign-in lasts eight hours and cannot be extended.
2. A link works once, for five minutes, and is printed only in the terminal of
   the service. The service refuses to start without a terminal. Any program of
   the same user can cause a new link, once in 30 seconds. It cannot read the
   link, but it cancels one that you have not used.
3. The page keeps its proof in the storage of the tab, not in a cookie. Other
   tabs of the same browser get it from an open tab.

**Machines**

4. Pairing is off without `--lan`. Then no change to a machine is possible,
   not even removing trust. The one exception is "Keep current identity".
5. A warning about another key does not cut off a machine that proves its old
   key. Only you end the warning.
6. Accepting another key ends all working sessions of that machine.
7. A replaced key needs revoke, forget and a new pairing. After forget, a
   revoked key may be paired again.

**Authority and work**

8. Tier C always needs a separate confirmation, also to extend an ended session.
   A role change sets the tier back to B. On the terminal of the AR3 service a
   tier C session lasts at most two hours.
9. At most 200 open tasks, for you and the agents together.
10. Revoking an agent makes the outcome of its running work unknown. An agent
    whose session has expired cannot report either.
11. A paused agent, or one with used-up quota, takes no new work. It may still
    report.
12. Sessions last 30 minutes, 2 hours (default), 8 hours or 24 hours.
13. If the clock of the computer was set back while the service was down, the
    service accepts the new time.

**Messages**

14. Text that cannot be delivered waits at most two hours and then fails. Text to
    a role without a holder goes to the next primary.
15. While frozen, a message waits and is sent after resume.
16. A reply does not count as acknowledgment of a task.
17. Text that looks like a password or token is refused.
18. Agents cannot write text to each other through AR6 sessions.
19. For text to agents, once merged: a pause also holds text, a guest on another
    machine needs its own service there with `--lan`, and a guest lives two hours.

## Unsupported and known limits

**Not supported**

- Text to agents at `e524750`. The page shows it as unsupported. Tasks work.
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
- *Pairing.* Sixteen trusted but idle clients can hold every place. The older AR5
  listener (`src/lan-peer.ts`) still keeps idle connections open.
- *Cost.* Each change builds the whole view again, for a message twice. That is
  8 SQL statements plus 2 for each open task. 200 open tasks were not measured.
- *Tests.* Two deliberate faults were not caught by a test: the end of the slider
  in design D, and one check for changed tasks in `shared/workspace.tsx`.
- *Console.* The strict content policy of the live page causes one console
  message for each dialog. It has no visible effect.
- *AR3 guide.* `docs/milestones/AR3.md` still says that a session lasts at most
  two hours. It is now 24.

**Not checked:** Windows, Linux outside the root tests in CI, Firefox, Safari,
screen readers, real desktop notifications and sleep and wake of a computer.

## Checks that only the owner can do

All **not run here**. They touch real credentials, a second computer or a model.

- [ ] **Credential store, Mac and Windows.** Choose a label of 4 to 20 letters
      and digits. The probe writes only entries with this label and removes them.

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
- [ ] **A real model turn**, after text to agents is merged. It needs a
      profile and a budget that you approved. One text gives one turn. While
      frozen there is none.
- [ ] **Text between two machines**, after the same merge. Interrupt the
      connection during a turn: first the outcome is unknown, then it is
      delivered, and still only one turn ran.
- [ ] **Your own browser**, with sleep and wake of the computer.

## Rollback

### What the merge changes without the dashboard

AR1, AR5 and AR6 behave as before. **The AR3 task service
(`node dist/src/tasks.js operator`) does not**, because the dashboard shares its
code. From the merge on, also when nobody starts the dashboard:

- it adds tables with the prefix `dash_` to its store at the first start,
- it refuses new tasks above 200 open ones,
- a session may last up to 24 hours, with tier C up to two,
- the terminal also accepts `create` and `role`,
- revoking an agent makes its running tasks uncertain,
- the route from orchestrator to builder always applies, and removing a route
  that does not exist is an error,
- an ended session stays ended when the clock is set back,
- a socket file left by a crash is replaced by itself,
- a client that does not read its answers is disconnected,
- on Windows it uses a named pipe and `%LOCALAPPDATA%`.

The merge also adds one dependency to the root, `ws`.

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

### Take it back

1. If you used `--lan`: in the dashboard, remove trust and forget each machine.
   This deletes its key here.
2. Stop the dashboard with Ctrl+C.
3. Revert the one pull request on a branch, and merge that:

   ```sh
   git revert -m 1 <merge commit of the pull request>
   ```

   Leave out `-m 1` if the pull request was squashed. Not run here, because the
   pull request does not exist yet.
4. Install and build again: `npm ci --ignore-scripts` and `npm run build`.
5. Keep the workspace. The older version ignores the `dash_` tables. Checked: the
   build of `d92f829` opened a store that the dashboard had written, granted a
   session and answered its client, and the store stayed intact. Put the copy
   back only if you want to lose everything since then. **Do not delete the
   directory to remove the dashboard. It also holds the AR3 tasks.**
6. If you used `--lan`, the own identity of the computer stays in the credential
   store. To remove it, delete the entries of the service `agentrelay.devices`
   in Keychain Access, or the Windows folder above. Not run here.

After a crash the older version needs its socket file removed by hand, as
[AR3](../milestones/AR3.md) describes.
