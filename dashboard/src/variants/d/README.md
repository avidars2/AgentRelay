# Design D · Catch-up

A briefing for someone who comes back. The page is ordered by what the
operator needs to know after time away, not by agent, task or place.

- **Waits for you**: decisions, failures, holds and warnings.
- **Not known**: outcomes, stops, deliveries and statuses that nobody
  confirmed. Always hatched and dashed, never mixed with active work.
- **Changed since your mark**: what else was recorded, also a message about a
  task. A message can be shown with its delivery item too, and counts once.
- **Nothing new**: open work without a recorded change. This name appears only
  when the loaded activity reaches back to the mark, is current, and the view
  leaves nothing out. Otherwise the list is "Other open work" and says why.

Every open task is in exactly one of these places, the most pressing one. An
item about an agent or a machine names the open tasks it speaks for. The sections of the navigation
follow the same order: Catch up, Decide, Look up.

## The new interaction: the mark

**Problem.** After a night or a meeting the operator has to work out which
of forty entries are news. A feed starts at "now" and a badge counts
everything that is open, so both make the operator do that comparison.

**What it is.** A tape shows the recorded activity over time. The operator
slides a mark to the moment they left off, and the briefing is written again
from the entries after it. Yellow means one thing on every page: later than
your mark.

- When this briefing first opens, it starts at the newest recorded action of the
  operator from the last 30 days and says which one it is. The
  service does not know when a person was away, so the page does not claim to.
- Drag it, use the arrow, Page, Home and End keys, or choose one of your
  recorded actions from the menu. The tape covers 2 hours to 30 days.
- "Caught up" puts the mark at now. "Back to" takes that back. The mark
  remembers the newest entry seen, so a later event at the same clock time is news.
- If the last action is on a later page of the record, the mark waits for that
  page. Without one it starts 12 hours back and says whether the record holds no
  action of yours or it is only not loaded.
- The mark goes along into every section. With a task, approval or agent
  selected, the line under the navigation shows what was recorded about it.
- Your own actions do not move it. A scenario or workspace reset clears it.

## Wording

Every text of this design is in `words.ts`. `words.test.tsx` has one row for each
with the condition in the view that makes it true. It draws the page in all ten
scenarios, in many states of the source and at several marks, and fails when a text
shows without its condition, is missing, or has no row. `numbers.test.tsx` works out
every count, time and name again from the view and the record, and compares the page
with them. Labels and details of the shared alerts are not part of it.

- Each item says what its time is: the last change of a task, when a message was sent
  or the last contact with a machine. A plain time is the one that the view gives for the item.
- "Since your mark" needs a time after the mark. "Before your mark" needs an item that
  arose no later than its time. The view does not prove that for an approval, and does not
  say when a delivery was lost, when an agent went silent or when a session or policy began to hold a task, so those get
  no label.
- "New here since you set the mark" is an item that was not on the page when the mark
  was put at now, and whose time is older or missing.
- When the connection is not online, the page gives clock times instead of ages and speaks
  of the last view in the past tense. The tape ends at the "time
  of this view" in every state.
- The clock of the view goes on without a connection. This design then takes the time at
  which the last view arrived, the same as the shared bar, so the lists, the times and
  "Caught up" all belong to that view, also when the design is chosen during the outage.

## In the ten scenarios

The first mark, and what the briefing says from there.

| Scenario | Mark | Changes | Waits | Not known |
| --- | --- | --- | --- | --- |
| Normal day | 40 min ago | 6 | An approval | One delivery between agents |
| Overnight | 5 h 18 min ago | 16 | Ended session, changed identity | The loading test, a delivery, two silent agents |
| Build failure | 1 h 20 min ago | 11 | Failed package, two blocked tasks | Two attempts, a delivery |
| Quota exhausted | 54 min ago | 4 | Two agents without quota, an approval | Nothing |
| Laptop offline | 33 min ago | 4 | The laptop with its work, an approval | The package that was running |
| Approvals pending | 44 min ago | 3 | Five requests, one after the mark | Nothing |
| Conflicting instructions | 34 min ago | 2 | Two conflicts, changed identity | A partly done bake, an unconfirmed stop |
| Completed | 55 min ago | 0 | Nothing | Nothing. Move the mark back to read the finished work |
| Joined chats | 55 min ago | 13 | An approval | One delivery between agents |
| Paired computers | 55 min ago | 9 | An approval | One delivery between agents |

## What it deliberately does not do

- It never hides or clears what waits or is not known. The mark only labels
  those that it can place before or after it.
- It is not a read receipt and sends nothing. No agent or service learns of it.
- It does not rebuild an earlier state. It lists recorded entries next to the
  current state, because the service records changes and not past views.
- It loads up to 200 entries. Time that is not loaded is hatched and counts
  say "at least". A failed load says so and offers a retry. Without history it
  says that the changes are not known.
- It does not match a recorded entry to a machine, because an entry names the
  machine only in words. Those entries stay in the group "Machines". An item
  about a machine that is not connected shows its last contact.
- It stays in this page, and the page says so. Reloading starts again from your last recorded action.
