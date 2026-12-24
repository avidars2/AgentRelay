# Results of the browser matrix

Written by the evidence run. Do not edit. [README.md](README.md) explains it.
This is the full run, which a person starts. CI runs only the smoke set.

- Run: passed. Tests: 184 passed. It took 10.3 minutes with 9 workers.
- Not passed, and therefore without a row below: nothing.
- Made at commit: 914b4c3.
- Last commit that changed `dashboard/src`: e999fac AR4.20 keep an answered message in its row, and the words of the service after a retry.
- Browser: Chromium 161.0.8219.4, headless. System: darwin arm64, Node v24.19.0.

## Findings, measured again

R1 to R4 are explained in the README.

| Finding | Design | Size | Measured | Value |
| --- | --- | --- | --- | --- |
| R1 | A | 1280x800 | contrast of the search hint | 6.98:1 |
| R1 | B | 1280x800 | contrast of the search hint | 6.19:1 |
| R1 | C | 1280x800 | contrast of the search hint | 6.74:1 |
| R1 | D | 1280x800 | contrast of the search hint | 7.4:1 |
| R2 | C | 1280x800 | contrast of the credit | 6.74:1 |
| R3 | A | 1280x800 | “Grant a session” buttons of Machines under a confirmation, for 6 seconds at most | 2, 2 of them with the middle |
| R3 | B | 1280x800 | “Grant a session” buttons of Machines under a confirmation, for 6 seconds at most | 2, 2 of them with the middle |
| R3 | C | 1280x800 | “Grant a session” buttons of Machines under a confirmation, for 6 seconds at most | 2, 2 of them with the middle |
| R3 | D | 1280x800 | “Grant a session” buttons of Machines under a confirmation, for 6 seconds at most | 2, 2 of them with the middle |
| R3 | A | 1600x1000 | “Grant a session” buttons of Machines under a confirmation, for 6 seconds at most | 2, 0 of them with the middle |
| R3 | B | 1600x1000 | “Grant a session” buttons of Machines under a confirmation, for 6 seconds at most | 2, 2 of them with the middle |
| R3 | C | 1600x1000 | “Grant a session” buttons of Machines under a confirmation, for 6 seconds at most | 0 |
| R3 | D | 1600x1000 | “Grant a session” buttons of Machines under a confirmation, for 6 seconds at most | 0 |
| R3 | A | 1280x800 | controls under a notice that stays, all sections | 0 |
| R3 | B | 1280x800 | controls under a notice that stays, all sections | 0 |
| R3 | C | 1280x800 | controls under a notice that stays, all sections | 0 |
| R3 | D | 1280x800 | controls under a notice that stays, all sections | 0 |
| R3 | A | 1600x1000 | controls under a notice that stays, all sections | 0 |
| R3 | B | 1600x1000 | controls under a notice that stays, all sections | 0 |
| R3 | C | 1600x1000 | controls under a notice that stays, all sections | 0 |
| R3 | D | 1600x1000 | controls under a notice that stays, all sections | 0 |
| R3 | A | 1280x800 | fields and buttons of Messages in part under the confirmation of the last message | Message |
| R3 | B | 1280x800 | fields and buttons of Messages in part under the confirmation of the last message | Message, About a task (optional) |
| R3 | C | 1280x800 | fields and buttons of Messages in part under the confirmation of the last message | Message |
| R3 | D | 1280x800 | fields and buttons of Messages in part under the confirmation of the last message | Message, About a task (optional) |
| R3 | A | 1600x1000 | fields and buttons of Messages in part under the confirmation of the last message | Message |
| R3 | B | 1600x1000 | fields and buttons of Messages in part under the confirmation of the last message | Message, About a task (optional) |
| R3 | C | 1600x1000 | fields and buttons of Messages in part under the confirmation of the last message | Message |
| R3 | D | 1600x1000 | fields and buttons of Messages in part under the confirmation of the last message | Message, About a task (optional) |
| R4 | A | 1280x800 | text of the refused dialog that has to be scrolled | 0 px |
| R4 | B | 1280x800 | text of the refused dialog that has to be scrolled | 28 px |
| R4 | C | 1280x800 | text of the refused dialog that has to be scrolled | 0 px |
| R4 | D | 1280x800 | text of the refused dialog that has to be scrolled | 0 px |
| R4 | A | 1600x1000 | text of the refused dialog that has to be scrolled | 0 px |
| R4 | B | 1600x1000 | text of the refused dialog that has to be scrolled | 0 px |
| R4 | C | 1600x1000 | text of the refused dialog that has to be scrolled | 0 px |
| R4 | D | 1600x1000 | text of the refused dialog that has to be scrolled | 0 px |

## Cells

Each row passed all checks of the matrix in all eight sections. Contrast is the lowest ratio.

| Design | Scenario | Size | Texts measured | Lowest contrast | Tab stops |
| --- | --- | --- | --- | --- | --- |
| A | Normal day | 1280x800 | 1518 | 5.69 | 350 |
| A | Overnight | 1280x800 | 1455 | 5.69 | 341 |
| A | Build failure | 1280x800 | 1505 | 5.69 | 350 |
| A | Quota exhausted | 1280x800 | 1537 | 5.69 | 352 |
| A | Laptop offline | 1280x800 | 1520 | 5.69 | 349 |
| A | Approvals pending | 1280x800 | 1505 | 5.69 | 349 |
| A | Conflicting instructions | 1280x800 | 1492 | 5.69 | 348 |
| A | Completed | 1280x800 | 1257 | 6.22 | 313 |
| B | Normal day | 1280x800 | 1207 | 5.14 | 311 |
| B | Overnight | 1280x800 | 1140 | 5.14 | 295 |
| B | Build failure | 1280x800 | 1176 | 5.14 | 309 |
| B | Quota exhausted | 1280x800 | 1223 | 5.14 | 312 |
| B | Laptop offline | 1280x800 | 1203 | 5.14 | 309 |
| B | Approvals pending | 1280x800 | 1186 | 5.14 | 307 |
| B | Conflicting instructions | 1280x800 | 1155 | 5.14 | 305 |
| B | Completed | 1280x800 | 1027 | 5.14 | 278 |
| C | Normal day | 1280x800 | 1226 | 4.75 | 305 |
| C | Overnight | 1280x800 | 1146 | 4.75 | 288 |
| C | Build failure | 1280x800 | 1213 | 4.75 | 305 |
| C | Quota exhausted | 1280x800 | 1244 | 4.75 | 307 |
| C | Laptop offline | 1280x800 | 1222 | 4.75 | 304 |
| C | Approvals pending | 1280x800 | 1217 | 4.75 | 302 |
| C | Conflicting instructions | 1280x800 | 1187 | 4.75 | 301 |
| C | Completed | 1280x800 | 1060 | 4.75 | 277 |
| D | Normal day | 1280x800 | 1290 | 4.71 | 321 |
| D | Overnight | 1280x800 | 1248 | 4.71 | 301 |
| D | Build failure | 1280x800 | 1273 | 4.71 | 317 |
| D | Quota exhausted | 1280x800 | 1296 | 4.71 | 318 |
| D | Laptop offline | 1280x800 | 1272 | 4.71 | 317 |
| D | Approvals pending | 1280x800 | 1253 | 4.71 | 309 |
| D | Conflicting instructions | 1280x800 | 1230 | 4.71 | 312 |
| D | Completed | 1280x800 | 1065 | 4.71 | 275 |
| A | Normal day | 1600x1000 | 1533 | 5.69 | 350 |
| A | Overnight | 1600x1000 | 1470 | 5.69 | 341 |
| A | Build failure | 1600x1000 | 1520 | 5.69 | 350 |
| A | Quota exhausted | 1600x1000 | 1553 | 5.69 | 352 |
| A | Laptop offline | 1600x1000 | 1535 | 5.69 | 349 |
| A | Approvals pending | 1600x1000 | 1520 | 5.69 | 349 |
| A | Conflicting instructions | 1600x1000 | 1507 | 5.69 | 348 |
| A | Completed | 1600x1000 | 1272 | 6.22 | 313 |
| B | Normal day | 1600x1000 | 1207 | 5.14 | 311 |
| B | Overnight | 1600x1000 | 1140 | 5.14 | 295 |
| B | Build failure | 1600x1000 | 1176 | 5.14 | 309 |
| B | Quota exhausted | 1600x1000 | 1223 | 5.14 | 312 |
| B | Laptop offline | 1600x1000 | 1203 | 5.14 | 309 |
| B | Approvals pending | 1600x1000 | 1186 | 5.14 | 307 |
| B | Conflicting instructions | 1600x1000 | 1155 | 5.14 | 305 |
| B | Completed | 1600x1000 | 1027 | 5.14 | 278 |
| C | Normal day | 1600x1000 | 1226 | 4.75 | 305 |
| C | Overnight | 1600x1000 | 1146 | 4.75 | 288 |
| C | Build failure | 1600x1000 | 1213 | 4.75 | 305 |
| C | Quota exhausted | 1600x1000 | 1244 | 4.75 | 307 |
| C | Laptop offline | 1600x1000 | 1222 | 4.75 | 304 |
| C | Approvals pending | 1600x1000 | 1217 | 4.75 | 302 |
| C | Conflicting instructions | 1600x1000 | 1187 | 4.75 | 301 |
| C | Completed | 1600x1000 | 1060 | 4.75 | 277 |
| D | Normal day | 1600x1000 | 1290 | 4.71 | 321 |
| D | Overnight | 1600x1000 | 1248 | 4.71 | 301 |
| D | Build failure | 1600x1000 | 1273 | 4.71 | 317 |
| D | Quota exhausted | 1600x1000 | 1296 | 4.71 | 318 |
| D | Laptop offline | 1600x1000 | 1272 | 4.71 | 317 |
| D | Approvals pending | 1600x1000 | 1253 | 4.71 | 309 |
| D | Conflicting instructions | 1600x1000 | 1230 | 4.71 | 312 |
| D | Completed | 1600x1000 | 1065 | 4.71 | 275 |

## Controls

| Design | Scenario | Used, each with an effect | Unavailable, each with a reason | Already chosen | Never available within three steps | Under a confirmation until it leaves (R3) |
| --- | --- | --- | --- | --- | --- | --- |
| A | Normal day | 532 | 59 | 70 | 44 | 1 |
| A | Overnight | 479 | 69 | 59 | 55 | 0 |
| A | Build failure | 527 | 59 | 65 | 47 | 1 |
| A | Quota exhausted | 535 | 61 | 69 | 46 | 1 |
| A | Laptop offline | 534 | 60 | 67 | 45 | 1 |
| A | Approvals pending | 524 | 65 | 68 | 47 | 1 |
| A | Conflicting instructions | 528 | 58 | 61 | 46 | 0 |
| A | Completed | 378 | 47 | 52 | 35 | 1 |
| B | Normal day | 440 | 40 | 60 | 29 | 1 |
| B | Overnight | 398 | 48 | 54 | 38 | 0 |
| B | Build failure | 433 | 39 | 57 | 31 | 1 |
| B | Quota exhausted | 440 | 41 | 59 | 30 | 1 |
| B | Laptop offline | 435 | 41 | 58 | 30 | 1 |
| B | Approvals pending | 437 | 44 | 60 | 31 | 1 |
| B | Conflicting instructions | 434 | 38 | 53 | 30 | 0 |
| B | Completed | 327 | 32 | 52 | 24 | 1 |
| C | Normal day | 635 | 62 | 111 | 51 | 1 |
| C | Overnight | 561 | 75 | 97 | 63 | 0 |
| C | Build failure | 625 | 62 | 107 | 54 | 1 |
| C | Quota exhausted | 637 | 63 | 110 | 52 | 1 |
| C | Laptop offline | 635 | 64 | 107 | 53 | 1 |
| C | Approvals pending | 622 | 67 | 111 | 53 | 1 |
| C | Conflicting instructions | 631 | 62 | 102 | 54 | 0 |
| C | Completed | 456 | 49 | 89 | 41 | 1 |
| D | Normal day | 484 | 41 | 60 | 29 | 1 |
| D | Overnight | 436 | 49 | 54 | 38 | 0 |
| D | Build failure | 474 | 40 | 57 | 31 | 1 |
| D | Quota exhausted | 478 | 42 | 59 | 30 | 1 |
| D | Laptop offline | 477 | 42 | 58 | 30 | 1 |
| D | Approvals pending | 465 | 45 | 60 | 31 | 1 |
| D | Conflicting instructions | 468 | 39 | 53 | 30 | 0 |
| D | Completed | 359 | 33 | 52 | 24 | 1 |

These never became available within three steps in at least one row, so there the check read their reason but did not use them.
Most confirm a dialog that needs more than one field.

| Section | Controls |
| --- | --- |
| Overview | Accept new identity, Approve, Change instruction, Close task, Confirm result, Forget (machine), Hand a task to (agent), Hand off, Hand over, Hand over to (agent), Make (agent) primary builder, Make (agent) primary orchestrator, Make supporting reviewer, Reconcile outcome, Reject, Remove trust in (machine), Replace (agent), Replace (agent) with (agent), Resolve hold, Review the new identity of (machine), Trust this machine |
| Agents | Hand a task to (agent), Hand over, Hand over to (agent), Make (agent) primary orchestrator, Make supporting reviewer, Replace (agent), Replace (agent) with (agent) |
| Tasks | Change instruction, Close task, Confirm result, Hand off, Reconcile outcome, Resolve hold, Review and create |
| Messages | Review and send |
| Machines | Forget (machine), Remove trust in (machine), Review the new identity of (machine), Trust this machine |
| Approvals | Confirm result |

## Focus

| Design | Size | Dialogs opened and left | Menus opened and left |
| --- | --- | --- | --- |
| A | 1280x800 | 76 | 48 |
| B | 1280x800 | 68 | 48 |
| C | 1280x800 | 68 | 48 |
| D | 1280x800 | 68 | 50 |
| A | 1600x1000 | 76 | 48 |
| B | 1600x1000 | 68 | 48 |
| C | 1600x1000 | 68 | 48 |
| D | 1600x1000 | 68 | 50 |

## Workflows

| Design and size | normal | failure | refresh | denial | reconnect |
| --- | --- | --- | --- | --- | --- |
| A at 1280x800 | passed | passed | passed | passed | passed |
| A at 1600x1000 | passed | passed | passed | passed | passed |
| B at 1280x800 | passed | passed | passed | passed | passed |
| B at 1600x1000 | passed | passed | passed | passed | passed |
| C at 1280x800 | passed | passed | passed | passed | passed |
| C at 1600x1000 | passed | passed | passed | passed | passed |
| D at 1280x800 | passed | passed | passed | passed | passed |
| D at 1600x1000 | passed | passed | passed | passed | passed |
