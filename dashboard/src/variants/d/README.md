# Design D · Catch-up

A briefing for someone who comes back. The page is ordered by what the
operator needs to know after time away, not by agent, task or place.

- **Waits for you**: open decisions, failures and interruptions.
- **Not known**: outcomes, stops, deliveries and statuses that nobody
  confirmed. Always hatched and dashed, never mixed with active work.
- **Changed since your mark**: what was recorded and asks nothing.
- **Nothing new**: open work without a recorded change.

Every open task is in one of these places. The sections of the navigation
follow the same order: Catch up, Decide, Look up.

## The new interaction: the mark

**Problem.** After a night or a meeting the operator has to work out which
of forty entries are news. A feed starts at "now" and a badge counts
everything that is open, so both make the operator do that comparison.

**What it is.** A tape shows the recorded activity over time. The operator
slides a mark to the moment they left off, and the briefing is written again
from the entries after it. Yellow means one thing on every page: recorded
after your mark.

- It starts at the operator's own last recorded action and says so. The
  service does not know when a person was away, so the page does not claim to.
- Drag it, use the arrow, Page, Home and End keys, or choose one of your
  recorded actions from the menu. The tape covers 2 hours to 30 days.
- "Caught up" puts the mark at now. "Back to" takes that back.
- The mark goes along into every section. With a task, approval or agent
  selected, the line under the navigation shows what was recorded about it.
- Your own actions do not move it. A scenario or workspace reset clears it.

## In the eight scenarios

The first mark, and what the briefing says from there.

| Scenario | Mark | Changes | Waits | Not known |
| --- | --- | --- | --- | --- |
| Normal day | 40 min ago | 6 | An approval from before the mark | One delivery between agents |
| Overnight | 5 h 18 min ago | 16 | Ended session, changed identity | The loading test, a delivery, two silent agents |
| Build failure | 1 h 20 min ago | 11 | Failed package, two blocked tasks | Two attempts, a delivery |
| Quota exhausted | 54 min ago | 4 | Two agents without quota, an approval | Nothing |
| Laptop offline | 33 min ago | 4 | The laptop with its work, an approval | The package that was running |
| Approvals pending | 44 min ago | 3 | Five requests, one after the mark | Nothing |
| Conflicting instructions | 34 min ago | 2 | Two conflicts, changed identity | A partly done bake, an unconfirmed stop |
| Completed | 55 min ago | 0 | Nothing | Nothing. Move the mark back to read the finished work |

## What it deliberately does not do

- It never hides or clears what waits or is not known. The mark only sorts
  those into before and after.
- It is not a read receipt and sends nothing. No agent or service learns of it.
- It does not rebuild an earlier state. It lists recorded entries next to the
  current state, because the service records changes and not past views.
- It loads up to 200 entries. Time that is not loaded is hatched and counts
  say "at least". Without history it says that the changes are not known.
- It stays in this page. Reloading starts again from your last recorded action.
