# AR4 evidence of the four designs

Browser evidence for [#40](https://github.com/avidars2/AgentRelay/issues/40) under the
[AR4 brief](../../milestones/AR4.md). Everything comes from the preview with
synthetic data. It shows no live service, client, account or machine.

[results.md](results.md) holds the measured tables, the counts and the commit they were made at. A run writes it. This page is written by hand.
The evidence shows the code of the epic at `ffb79be`. The commit in `results.md` adds only the tests of this branch.

![The four designs in the same two scenarios](contact-sheet.png)

## Run it

From `dashboard/`, with Node 24.19.0 and the Chromium of Playwright 1.66.1 installed:

| Command | Runs | Time on an 18-core Mac |
| --- | --- | --- |
| `npm run e2e` | The smoke set, 45 tests | About 34 seconds with 2 workers |
| `npm run e2e:full` | Every check, 183 tests | 29 minutes with 2 workers, about 10 with 9 |
| `DASHBOARD_EVIDENCE=1 npm run e2e:full` | The same and the contact sheet, 184 tests. It replaces every picture here and writes `results.md` | As above |

**CI runs only the smoke set.** The whole matrix does not fit in the 10 minutes of the CI job, so a person starts it.
It last passed at the commit in [results.md](results.md). A change after that commit has only the smoke set behind it until someone runs the matrix again.

The smoke set is every test with the tag `@smoke`:

- all sections of each design in Normal day at 1280x800, with contrast, keyboard, overflow, console and requests;
- the five workflows of each design at 1280x800;
- the four findings below. The confirmation of R3 only at 1280x800;
- the self-tests and `preview.spec.ts`.

It leaves to the full run: the other seven scenarios of the matrix, the larger size of the matrix and the workflows, the search for dead controls in the application,
the focus after every dialog and menu, and the state across designs.

The first two commands change no tracked file. An evidence run refuses a filter, because the pictures of the tests that it leaves out would be lost.

| Variable | Effect |
| --- | --- |
| `DASHBOARD_EVIDENCE=1` | Also write the files in this folder. Only with `e2e:full` |
| `DASHBOARD_E2E_PORT=4197` | Another loopback port than 4173 |
| `PLAYWRIGHT_BROWSERS_PATH` | Where the browser is installed |

The run starts and stops its own server. Vite allows one server for each checkout,
so stop a preview of the same checkout first, also when it uses another port.
The browser starts with `--in-process-gpu`, because the separate GPU process of headless
Chromium crashed on the Mac used here. Pages use UTC and British English, so that times look the same everywhere.

## What is checked

| Check | Where | How |
| --- | --- | --- |
| A to D in all nine scenarios at 1280x800 and 1600x1000, all eight sections | `matrix.spec.ts` | 72 cells. No console error or warning, no failed view, no sideways page scroll, no text cut without a sign, no request or socket to another origin |
| Contrast | `matrix.spec.ts` | No text is excused. Every drawn text against the colours painted behind it. Limit 4.5:1, and 3:1 from 24 px or from 18.66 px bold (WCAG 2.2 AA, 1.4.3). In a pattern the worst colour counts. Unavailable controls are exempt |
| Keyboard | `matrix.spec.ts` | Tab from the top to the end, then the arrow keys in lists and on the map. Every control is reached, in the window, with a visible mark of at least 2 px |
| Focus after dialogs and menus | `focus.spec.ts` | Every dialog button and menu of all sections in two scenarios, at both sizes. Focus enters, a dialog keeps it, Escape returns it |
| No dead controls | `controls.spec.ts` | Uses the controls of every section in each design and scenario, and what they open, three steps deep. Controls with the same name, tag and place in a section count as one and are used once. A control that another step makes available, or no longer chosen, is used then. The page, a field, the address, storage or focus must change. Scrolling alone does not count. An unavailable control must give its reason. Some never become available in three steps, mostly the last button of a dialog with several fields. They are not used, and `results.md` lists them |
| The checks themselves | `selftest.spec.ts` | Faults put into a page on purpose, among them a dead button outside the window, one that is unavailable at first, a request to another origin and faint text. Each must be found |
| The four findings below | `findings.spec.ts`, and `workflows.spec.ts` for R4 | Each is measured again, and fails when it comes back |
| State | `state.spec.ts` | Section and scenario survive every switch of design and a reload. Selection, filter and unfinished text survive a round through all designs. Reset restores the scenario |
| Workflows | `workflows.spec.ts` | Normal, failure, refresh, denial and reconnect in each design at both sizes |

The workflows:

- **Normal.** Create a task, approve a request and send a message. Each is confirmed first, and the message shows its own delivery result.
- **Failure.** A failed task shows its recorded reason. An action whose answer is lost is called unknown, and repeating the same request settles it.
- **Refresh.** A reload keeps design, section and scenario. The preview stores nothing, so its data starts again from the seed.
- **Denial.** The target changes just before a decision. The refusal gives its reason, the same requests still wait, and a second look can decide.
- **Reconnect.** Offline, the page says that the data is old and from when, and Freeze all is off with a reason. Back online all of that ends. After the laptop returns, its interrupted task is still "Outcome unknown".

## Files

All are PNG in the size that their name ends with. The contact sheet is 2640x1043. `A` to `D` is the design. The `fixed-R1` and `fixed-R2` files are parts of a page at 1280x800.

| Files | Show |
| --- | --- |
| `contact-sheet.png` | The Overview of all four designs in Normal day and Laptop offline, 2640 px wide |
| `overview-<design>-<scenario>-1280x800.png` | The Overview in each scenario of AR4, so without Joined chats of AR12 |
| `overview-<design>-<scenario>-1600x1000.png` | The same at the larger size, for Normal day and Laptop offline, and in B for Quota exhausted |
| `agents-`, `tasks-` and `approvals-<design>-normal-day-1280x800.png` | Three shared sections in each design |
| `tasks-B-quota-exhausted-1280x800.png` and `-1600x1000.png` | Blocked work in B |
| `workflow-<design>-normal-1280x800.png` | After the message was sent |
| `workflow-<design>-failure-1280x800.png` | The failed task, and the notice of the lost answer |
| `workflow-<design>-denial-1280x800.png` | The refused decision in its dialog |
| `workflow-<design>-offline-1280x800.png` | The Overview while the service is offline |
| `fixed-R1-<design>-` | The search field of Tasks with its hint |
| `fixed-R2-C-` | The credit at the edge of the map |
| `fixed-R3-B-staying-` | Machines, scrolled to its end, under a notice that stays |
| `fixed-R3-B-confirmation-` | The same under a confirmation, which leaves after 6 seconds |

The pictures are a selection to keep the folder small, about 15 MB. The other cells were checked in the same run, but not
pictured: the larger size in the other scenarios, the workflows at the larger size, and the sections Messages, Machines, History and Settings.

The design issues ask for these captures. Each file exists at 1280x800 and at 1600x1000.

| Issue | Asks for | Files, before the size |
| --- | --- | --- |
| [#24](https://github.com/avidars2/AgentRelay/issues/24), design A | Normal and interrupted | `overview-A-normal-day-`, `overview-A-laptop-offline-` |
| [#25](https://github.com/avidars2/AgentRelay/issues/25), design B | Normal and blocked | `overview-B-normal-day-`, `overview-B-quota-exhausted-`, `tasks-B-quota-exhausted-` |
| [#26](https://github.com/avidars2/AgentRelay/issues/26), design C | Normal and offline | `overview-C-normal-day-`, `overview-C-laptop-offline-` |
| [#27](https://github.com/avidars2/AgentRelay/issues/27), design D | Two scenarios | `overview-D-normal-day-`, `overview-D-laptop-offline-` |

Quota exhausted stands for blocked work, because there the two tasks that need attention are both "Blocked" and both in sight in Tasks. In Build
failure one of the two blocked tasks is below the edge at 1280x800. Approvals pending and Conflicting instructions have no task called "Blocked".

## Comparison

| | A Command Center | B Workspace | C Mission Control | D Catch-up |
| --- | --- | --- | --- | --- |
| Idea | Everything on one dense, dark screen | A calm page to read from top to bottom | A map of who directs whom, with a list as the alternative | What changed since a mark in time that the operator sets |
| First thing seen | Needs you, beside the chain of command | One headline and one lead card | What needs you, beside the map | What waits, what is not known, and the time tape |
| Overview at 1280x800 | Fits. Its panels scroll inside | The page scrolls. With five needs, the work starts below the edge | Fits. The panel scrolls inside | The page scrolls. Lists start in the lower half |
| Unknown outcomes | Own group with a dashed edge, first unless instructions conflict | In the needs, and left out of the work in progress | Dashed cards and lines | Own list with a dashed, hatched card |
| Delegation on the Overview | Yes, as a tree | No, one step away in Agents | Yes, as a map | No, one step away in Agents |
| Offline | A readout "May be old" | A note under the headline | "Not live now" beside the map | A note, and the counts in the past tense |

The lowest contrast of each design and the number of controls are in `results.md`. All four share the sections apart from the Overview,
so differences there are colours, type and spacing.

## Findings

The first run, at `057d419`, found four presentation failures. Its pictures of them are in that commit, as `failure-R1` to `failure-R3`
and `workflow-B-denial`. The merge `ffb79be` fixed R1, R2 and R4, and R3 for every notice that stays. No failure is excused by the checks any more.

| | Found | Now |
| --- | --- | --- |
| R1 | The hint in the search field of Tasks had a contrast of 3.06:1 (B), 3.14:1 (C) and 3.15:1 (D). It needs 4.5:1 | Fixed. A 6.98:1, B 6.19:1, C 6.74:1, D 7.4:1. [B](fixed-R1-B-normal-day-1200x99.png) |
| R2 | The credit "React Flow" on the map of C had 2.72:1 | Fixed. 6.74:1. [C](fixed-R2-C-normal-day-296x119.png) |
| R3 | The notice with the result of an action lay over controls in the lower right corner, also with the page scrolled to its end. All designs at 1280x800, B also at 1600x1000 | Fixed for a refusal and a lost answer, which stay until they are answered: the page scrolls on until every control is free, in all sections, designs and sizes. [Picture](fixed-R3-B-staying-1280x800.png). A confirmation takes no room on purpose, so that nothing moves. It can still cover something until it leaves after 6 seconds or is dismissed. In Machines, scrolled to the end, it lies over the two "Grant a session in Agents" buttons: in all designs at 1280x800 and in A and B at 1600x1000. These buttons open no dialog, they go to Agents. A click on the covered middle of one does nothing, because the notice takes the click. In A at 1600x1000 the middle is free. [Picture](fixed-R3-B-confirmation-1280x800.png). A confirmation also keeps its place when one below it has left. After a message is sent, it can so lie [over the message field](workflow-B-normal-1280x800.png), and in B and D also over the task field. `results.md` lists both for each design and size |
| R4 | In B at 1280x800, the approval dialog with a refusal in it was 28 px too high, and "Approve" was cut | Fixed. The dialog and its buttons are in sight as a whole in every design and size. Only its text scrolls. [Picture](workflow-B-denial-1280x800.png) |

Seen and accepted in earlier reviews: at 1280x800 the task board scrolls sideways inside its own area, and in B at 1600x1000
the Tasks page starts further left than the page header.

## Known gaps

The last review of the notices left these open. This matrix does not check them.

- A notice can arrive over a pointer that rests there.
- New data that comes without a retry can move the list of Messages.
- A double click on empty room under the list of Messages, after a retry, can send another lost message again. It goes out under its own
  operation id, so it cannot happen twice. Seen in A, C and D at one of 16 window heights.
- A message that is retried from its notice loses its row in the composer at once.
- The title "No answer. It may have happened." can stand above a text of the service that says that it was done.

## Limits

- Only headless Chromium on macOS (arm64). Not tested: Firefox, Safari, Windows, Linux, classic scroll bars that take width, and a real screen reader. Fonts differ on those systems, so widths can too.
- Only the preview. The live page, sign-in and real reconnects belong to #41.
- Contrast is computed from styles. A coloured strip at the edge of a list, the colours of icons and lines, and the contrast of the focus mark were not measured.
- Long names, many agents and other sizes, zoom levels and touch were not part of this matrix.
- The dead control check runs at 1280x800, because the size does not change which controls exist. It does not follow the "React Flow" link, which is the only way out of the page. "Reset", "Search", "Clear form", "Fit" and a link to the agent that is already open do nothing while nothing is to be changed. They are tried after a change.
- A reload drops selection, filters, drafts and simulated changes. This is how the preview works, and the check expects it.
- Dragging was not tested. Its keyboard and menu paths were.
