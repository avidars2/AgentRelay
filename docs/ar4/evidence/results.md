# Results of the browser matrix

Written by the evidence run. Do not edit. [README.md](README.md) explains it.

- Run: passed. Tests: 166 passed.
- Not passed, and therefore without a row below: nothing.
- Last commit that changed `dashboard/src`: c362cbd AR4.20 integrate the polish fixes for times, wording and waiting text.
- Browser: Chromium 161.0.8219.4, headless. System: darwin arm64, Node v24.19.0.

## Recorded failures

| Failure | Designs | Section | Text | Cells where it was seen |
| --- | --- | --- | --- | --- |
| R1 | B, C, D | Tasks | Title, instruction or name | 48 |
| R2 | C | Overview | React Flow | 16 |
| R3 | see Controls | any | a notice over a control | 25 of 32 scenarios under Controls |
| R4 | B at 1280x800 | Approvals | a refused decision | 28 px below the edge of the dialog |

## Cells

Each row passed all checks of the matrix in all eight sections, apart from the recorded failures. Contrast is the
lowest ratio in the sections without a recorded failure.

| Design | Scenario | Size | Texts measured | Lowest contrast | Tab stops | Recorded failures |
| --- | --- | --- | --- | --- | --- | --- |
| A | Normal day | 1280x800 | 1518 | 4.54 | 350 | none |
| A | Overnight | 1280x800 | 1455 | 4.54 | 341 | none |
| A | Build failure | 1280x800 | 1505 | 4.54 | 350 | none |
| A | Quota exhausted | 1280x800 | 1537 | 4.54 | 352 | none |
| A | Laptop offline | 1280x800 | 1520 | 4.54 | 349 | none |
| A | Approvals pending | 1280x800 | 1505 | 4.54 | 349 | none |
| A | Conflicting instructions | 1280x800 | 1492 | 4.54 | 348 | none |
| A | Completed | 1280x800 | 1257 | 4.54 | 313 | none |
| B | Normal day | 1280x800 | 1207 | 5.56 | 311 | R1 |
| B | Overnight | 1280x800 | 1140 | 5.41 | 295 | R1 |
| B | Build failure | 1280x800 | 1176 | 5.56 | 309 | R1 |
| B | Quota exhausted | 1280x800 | 1223 | 5.56 | 312 | R1 |
| B | Laptop offline | 1280x800 | 1203 | 5.56 | 309 | R1 |
| B | Approvals pending | 1280x800 | 1186 | 5.56 | 307 | R1 |
| B | Conflicting instructions | 1280x800 | 1155 | 5.41 | 305 | R1 |
| B | Completed | 1280x800 | 1027 | 5.56 | 278 | R1 |
| C | Normal day | 1280x800 | 1226 | 5.35 | 305 | R1, R2 |
| C | Overnight | 1280x800 | 1146 | 5.35 | 288 | R1, R2 |
| C | Build failure | 1280x800 | 1213 | 5.35 | 305 | R1, R2 |
| C | Quota exhausted | 1280x800 | 1244 | 5.35 | 307 | R1, R2 |
| C | Laptop offline | 1280x800 | 1222 | 5.35 | 304 | R1, R2 |
| C | Approvals pending | 1280x800 | 1217 | 5.35 | 302 | R1, R2 |
| C | Conflicting instructions | 1280x800 | 1187 | 5.35 | 301 | R1, R2 |
| C | Completed | 1280x800 | 1060 | 5.35 | 277 | R1, R2 |
| D | Normal day | 1280x800 | 1290 | 5.31 | 321 | R1 |
| D | Overnight | 1280x800 | 1248 | 5.31 | 301 | R1 |
| D | Build failure | 1280x800 | 1273 | 5.31 | 317 | R1 |
| D | Quota exhausted | 1280x800 | 1296 | 5.31 | 318 | R1 |
| D | Laptop offline | 1280x800 | 1272 | 5.31 | 317 | R1 |
| D | Approvals pending | 1280x800 | 1253 | 5.31 | 309 | R1 |
| D | Conflicting instructions | 1280x800 | 1230 | 5.31 | 312 | R1 |
| D | Completed | 1280x800 | 1065 | 5.31 | 275 | R1 |
| A | Normal day | 1600x1000 | 1533 | 4.54 | 350 | none |
| A | Overnight | 1600x1000 | 1470 | 4.54 | 341 | none |
| A | Build failure | 1600x1000 | 1520 | 4.54 | 350 | none |
| A | Quota exhausted | 1600x1000 | 1553 | 4.54 | 352 | none |
| A | Laptop offline | 1600x1000 | 1535 | 4.54 | 349 | none |
| A | Approvals pending | 1600x1000 | 1520 | 4.54 | 349 | none |
| A | Conflicting instructions | 1600x1000 | 1507 | 4.54 | 348 | none |
| A | Completed | 1600x1000 | 1272 | 4.54 | 313 | none |
| B | Normal day | 1600x1000 | 1207 | 5.56 | 311 | R1 |
| B | Overnight | 1600x1000 | 1140 | 5.41 | 295 | R1 |
| B | Build failure | 1600x1000 | 1176 | 5.56 | 309 | R1 |
| B | Quota exhausted | 1600x1000 | 1223 | 5.56 | 312 | R1 |
| B | Laptop offline | 1600x1000 | 1203 | 5.56 | 309 | R1 |
| B | Approvals pending | 1600x1000 | 1186 | 5.56 | 307 | R1 |
| B | Conflicting instructions | 1600x1000 | 1155 | 5.41 | 305 | R1 |
| B | Completed | 1600x1000 | 1027 | 5.56 | 278 | R1 |
| C | Normal day | 1600x1000 | 1226 | 5.35 | 305 | R1, R2 |
| C | Overnight | 1600x1000 | 1146 | 5.35 | 288 | R1, R2 |
| C | Build failure | 1600x1000 | 1213 | 5.35 | 305 | R1, R2 |
| C | Quota exhausted | 1600x1000 | 1244 | 5.35 | 307 | R1, R2 |
| C | Laptop offline | 1600x1000 | 1222 | 5.35 | 304 | R1, R2 |
| C | Approvals pending | 1600x1000 | 1217 | 5.35 | 302 | R1, R2 |
| C | Conflicting instructions | 1600x1000 | 1187 | 5.35 | 301 | R1, R2 |
| C | Completed | 1600x1000 | 1060 | 5.35 | 277 | R1, R2 |
| D | Normal day | 1600x1000 | 1290 | 5.31 | 321 | R1 |
| D | Overnight | 1600x1000 | 1248 | 5.31 | 301 | R1 |
| D | Build failure | 1600x1000 | 1273 | 5.31 | 317 | R1 |
| D | Quota exhausted | 1600x1000 | 1296 | 5.31 | 318 | R1 |
| D | Laptop offline | 1600x1000 | 1272 | 5.31 | 317 | R1 |
| D | Approvals pending | 1600x1000 | 1253 | 5.31 | 309 | R1 |
| D | Conflicting instructions | 1600x1000 | 1230 | 5.31 | 312 | R1 |
| D | Completed | 1600x1000 | 1065 | 5.31 | 275 | R1 |

## Controls

| Design | Scenario | Used, each with an effect | Unavailable, each with a reason | Already chosen | Under a notice (R3) |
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
| D | Approvals pending | 445 | 39 | 13 | 2 |
| D | Conflicting instructions | 451 | 37 | 13 | 1 |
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
