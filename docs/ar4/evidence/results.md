# Results of the browser matrix

Written by the evidence run. Do not edit. [README.md](README.md) explains it.

- Run: passed. Tests: 183 passed.
- Not passed, and therefore without a row below: nothing.
- Made at commit: 2cc93f5.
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
| R3 | A | 1280x800 | controls of Machines under a confirmation, for 6 seconds at most | 2 |
| R3 | B | 1280x800 | controls of Machines under a confirmation, for 6 seconds at most | 2 |
| R3 | C | 1280x800 | controls of Machines under a confirmation, for 6 seconds at most | 2 |
| R3 | D | 1280x800 | controls of Machines under a confirmation, for 6 seconds at most | 2 |
| R3 | A | 1600x1000 | controls of Machines under a confirmation, for 6 seconds at most | 2 |
| R3 | B | 1600x1000 | controls of Machines under a confirmation, for 6 seconds at most | 2 |
| R3 | C | 1600x1000 | controls of Machines under a confirmation, for 6 seconds at most | 0 |
| R3 | D | 1600x1000 | controls of Machines under a confirmation, for 6 seconds at most | 0 |
| R3 | A | 1280x800 | controls under a notice that stays, all sections | 0 |
| R3 | B | 1280x800 | controls under a notice that stays, all sections | 0 |
| R3 | C | 1280x800 | controls under a notice that stays, all sections | 0 |
| R3 | D | 1280x800 | controls under a notice that stays, all sections | 0 |
| R3 | A | 1600x1000 | controls under a notice that stays, all sections | 0 |
| R3 | B | 1600x1000 | controls under a notice that stays, all sections | 0 |
| R3 | C | 1600x1000 | controls under a notice that stays, all sections | 0 |
| R3 | D | 1600x1000 | controls under a notice that stays, all sections | 0 |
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

| Design | Scenario | Used, each with an effect | Unavailable, each with a reason | Already chosen | Under a confirmation until it leaves (R3) |
| --- | --- | --- | --- | --- | --- |
| A | Normal day | 514 | 51 | 14 | 1 |
| A | Overnight | 463 | 64 | 13 | 0 |
| A | Build failure | 511 | 52 | 13 | 1 |
| A | Quota exhausted | 517 | 53 | 14 | 1 |
| A | Laptop offline | 516 | 52 | 14 | 1 |
| A | Approvals pending | 504 | 55 | 13 | 1 |
| A | Conflicting instructions | 511 | 53 | 13 | 0 |
| A | Completed | 362 | 40 | 12 | 1 |
| B | Normal day | 422 | 36 | 14 | 1 |
| B | Overnight | 382 | 47 | 13 | 0 |
| B | Build failure | 417 | 36 | 13 | 1 |
| B | Quota exhausted | 422 | 37 | 14 | 1 |
| B | Laptop offline | 417 | 37 | 14 | 1 |
| B | Approvals pending | 417 | 39 | 13 | 1 |
| B | Conflicting instructions | 417 | 37 | 13 | 0 |
| B | Completed | 311 | 29 | 12 | 1 |
| C | Normal day | 616 | 58 | 16 | 1 |
| C | Overnight | 541 | 73 | 15 | 0 |
| C | Build failure | 608 | 59 | 15 | 1 |
| C | Quota exhausted | 618 | 59 | 16 | 1 |
| C | Laptop offline | 616 | 60 | 16 | 1 |
| C | Approvals pending | 601 | 61 | 15 | 1 |
| C | Conflicting instructions | 613 | 61 | 15 | 0 |
| C | Completed | 439 | 46 | 14 | 1 |
| D | Normal day | 466 | 36 | 14 | 1 |
| D | Overnight | 420 | 47 | 13 | 0 |
| D | Build failure | 458 | 36 | 13 | 1 |
| D | Quota exhausted | 460 | 37 | 14 | 1 |
| D | Laptop offline | 459 | 37 | 14 | 1 |
| D | Approvals pending | 445 | 39 | 13 | 1 |
| D | Conflicting instructions | 451 | 37 | 13 | 0 |
| D | Completed | 341 | 30 | 12 | 1 |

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
