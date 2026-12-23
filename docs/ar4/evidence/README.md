# AR4 evidence of the four designs

Browser evidence for [#40](https://github.com/avidars2/AgentRelay/issues/40) under the
[AR4 brief](../../milestones/AR4.md). Everything comes from the preview with
synthetic data. It shows no live service, client, account or machine.

[results.md](results.md) holds the measured tables and the source revision. A run writes it. This page is written by hand.

![The four designs in the same two scenarios](contact-sheet.png)

## Renew it

From `dashboard/`, with Node 24.19.0 and the Chromium of Playwright 1.66.1 installed:

```sh
DASHBOARD_EVIDENCE=1 npm run e2e
```

This runs all checks, replaces every picture here and writes `results.md`. It takes
about seven minutes. Without the variable, `npm run e2e` runs the same checks and changes no tracked file.
Always run it whole: a run with a filter removes the pictures of the tests it leaves out.

| Variable | Effect |
| --- | --- |
| `DASHBOARD_EVIDENCE=1` | Also write the files in this folder |
| `DASHBOARD_E2E_PORT=4197` | Another loopback port than 4173 |
| `PLAYWRIGHT_BROWSERS_PATH` | Where the browser is installed |

The run starts and stops its own server. Vite allows one server for each checkout,
so stop a preview of the same checkout first, also when it uses another port.
The browser starts with `--in-process-gpu`, because the separate GPU process of headless
Chromium crashed on the Mac used here. Pages use UTC and British English, so that times look the same everywhere.

## What is checked

| Check | Where | How |
| --- | --- | --- |
| A to D in all eight scenarios at 1280x800 and 1600x1000, all eight sections | `matrix.spec.ts` | 64 cells. No console error or warning, no failed view, no sideways page scroll, no text cut without a sign, no request or socket to another origin |
| Contrast | `matrix.spec.ts` | Every drawn text against the colours painted behind it. Limit 4.5:1, and 3:1 from 24 px or from 18.66 px bold (WCAG 2.2 AA, 1.4.3). In a pattern the worst colour counts. Unavailable controls are exempt |
| Keyboard | `matrix.spec.ts` | Tab from the top to the end, then the arrow keys in lists and on the map. Every control is reached, in the window, with a visible mark of at least 2 px |
| Focus after dialogs and menus | `focus.spec.ts` | Every dialog button and menu of all sections in two scenarios, at both sizes. Focus enters, a dialog keeps it, Escape returns it |
| No dead controls | `controls.spec.ts` | Uses every control of every section in each design and scenario, and what it opens, three steps deep. The page, a field, the address, storage or focus must change. Scrolling alone does not count. An unavailable control must give its reason |
| The checks themselves | `selftest.spec.ts` | Faults put into a page on purpose, among them a dead button outside the window, a request to another origin and faint text. Each must be found |
| State | `state.spec.ts` | Section and scenario survive every switch of design and a reload. Selection, filter and unfinished text survive a round through all designs. Reset restores the scenario |
| Workflows | `workflows.spec.ts` | Normal, failure, refresh, denial and reconnect in each design at both sizes |

The workflows:

- **Normal.** Create a task, approve a request and send a message. Each is confirmed first, and the message shows its own delivery result.
- **Failure.** A failed task shows its recorded reason. An action whose answer is lost is called unknown, and repeating the same request settles it.
- **Refresh.** A reload keeps design, section and scenario. The preview stores nothing, so its data starts again from the seed.
- **Denial.** The target changes just before a decision. The refusal gives its reason, the same requests still wait, and a second look can decide.
- **Reconnect.** Offline, the page says that the data is old and from when, and Freeze all is off with a reason. Back online all of that ends. After the laptop returns, its interrupted task is still "Outcome unknown".

## Files

All are PNG in the size that their name ends with. `A` to `D` is the design.

| Files | Show |
| --- | --- |
| `contact-sheet.png` | The Overview of all four designs in Normal day and Laptop offline, 2640 px wide |
| `overview-<design>-<scenario>-1280x800.png` | The Overview in each of the eight scenarios |
| `overview-<design>-<scenario>-1600x1000.png` | The same at the larger size, for Normal day and Laptop offline |
| `agents-`, `tasks-` and `approvals-<design>-normal-day-1280x800.png` | Three shared sections in each design |
| `workflow-<design>-normal-1280x800.png` | After the message was sent |
| `workflow-<design>-failure-1280x800.png` | The failed task, and the notice of the lost answer |
| `workflow-<design>-denial-1280x800.png` | The refused decision in its dialog |
| `workflow-<design>-offline-1280x800.png` | The Overview while the service is offline |
| `failure-R1` to `failure-R3` | The recorded failures below |

The pictures are a selection to keep the folder below 15 MB. The other cells were checked in the same run, but not
pictured: the larger size in six scenarios, the workflows at the larger size, and the sections Messages, Machines, History and Settings.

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

## Recorded failures

These are presentation failures in `dashboard/src/`. This issue records them and does not fix them.
The checks know R1 and R2 by name, in `e2e/support/known.ts`, and fail on any other text below the limit.

| | Design | Scenario and size | What is wrong |
| --- | --- | --- | --- |
| R1 | B, C, D | All, both sizes | The hint "Title, instruction or name" in the search field of Tasks has a contrast of 3.06:1 (B), 3.14:1 (C) and 3.15:1 (D). It needs 4.5:1. A has 4.54:1. The hint takes half of the text colour, and no design sets its own. [Picture](failure-R1-B-normal-day-1280x800.png) |
| R2 | C | All, both sizes | The credit "React Flow" at the edge of the map has 2.72:1. It is a link and needs 4.5:1. The colour comes from the style of the library. [Picture](failure-R2-C-normal-day-1280x800.png) |
| R3 | All at 1280x800, B also at 1600x1000 | Seen in 25 of 32 pairs of design and scenario, in each design. Pictured in Normal day | The notice with the result of an action lies over controls in the lower right corner, also when the page is scrolled to its end. After revoking a session in Machines it hides "Grant a session in Agents". A confirmation leaves after 6 seconds. A refusal or a lost answer stays until it is dismissed. [1280](failure-R3-B-normal-day-1280x800.png), [1600](failure-R3-B-normal-day-1600x1000.png) |
| R4 | B | Approvals pending, 1280x800 | With a refusal in it, the approval dialog is 28 px higher than its space in the window. The lower edge of "Approve" is cut until the dialog is scrolled. [Picture](workflow-B-denial-1280x800.png) |

Seen and accepted in earlier reviews: at 1280x800 the task board scrolls sideways inside its own area, and in B at 1600x1000
the Tasks page starts further left than the page header.

No regression was found against the behaviour that the design reviews describe.

## Limits

- Only headless Chromium on macOS (arm64). Not tested: Firefox, Safari, Windows, Linux and a real screen reader. Fonts differ on those systems, so widths can too.
- Only the preview. The live page, sign-in and real reconnects belong to #41.
- Contrast is computed from styles. A coloured strip at the edge of a list, the colours of icons and lines, and the contrast of the focus mark were not measured.
- Long names, many agents and other sizes, zoom levels and touch were not part of this matrix.
- The dead control check runs at 1280x800, because the size does not change which controls exist. It does not follow the "React Flow" link, which is the only way out of the page. "Reset", "Search", "Clear form", "Fit" and a link to the agent that is already open do nothing while nothing is to be changed. They are tried after a change.
- A reload drops selection, filters, drafts and simulated changes. This is how the preview works, and the check expects it.
- Dragging was not tested. Its keyboard and menu paths were.
