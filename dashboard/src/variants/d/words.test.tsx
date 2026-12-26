// The table of every text of this design, with the condition that makes it
// true. The sweep below draws the page in many states and checks both ways: a
// text shows only under its condition, and always when its condition holds.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { scenarios, type HistoryEntry, type Scenario, type WorkspaceView } from "../../contracts";
import { kindText } from "../../features/history/entry";
import { deriveAlerts } from "../../features/notifications/alerts";
import { columns, pendingText } from "../../features/tasks/model";
import { previewSource } from "../../preview/source";
import { agentStatus, isOpen, taskStatus } from "../../shared/format";
import type { PreviewSource } from "../../shared/preview";
import { App } from "../../shell/app";
import { design } from ".";
import { isTime, tapeSpan, trail, type Strip } from "./model";
import { words } from "./words";

// What the page was drawn from, read where the components read it.
const seen = vi.hoisted(() => ({ state: null as ReturnType<typeof import("./mark").useMark> | null,
  view: null as WorkspaceView | null }));
vi.mock("./mark", async load => {
  const mark = await load<typeof import("./mark")>();
  return { ...mark, useMark: () => {
    seen.state = mark.useMark();
    seen.view = seen.state.view;
    return seen.state;
  } };
});

type Place = "frame" | "overview" | "line";
type Facts = {
  view: WorkspaceView; state: NonNullable<typeof seen.state>; online: boolean;
  // What the line under the navigation is about.
  about: { task?: string; agent?: string } | null;
  strips: Strip[];
};
type Row = [Place, says: RegExp, because: string, holds: (facts: Facts) => boolean];

const hour = 3_600_000;
const always = () => true;
const drawn = ({ state }: Facts) => !!state.mark && !!state.entries;
const whole = ({ state }: Facts) => state.gap === null;
const total = ({ state }: Facts) => state.since?.length ?? 0;
const mine = ({ state }: Facts) => state.entries?.filter(entry => entry.actor === "operator") ?? [];
const none = (facts: Facts) => drawn(facts) && !mine(facts).length;
const certain = (facts: Facts) => whole(facts) && facts.state.wholeRecord;
const reason = (is: string) => (facts: Facts) => drawn(facts) && facts.state.mark!.reason === is;
const side = (is: Strip["side"]) => ({ strips }: Facts) => strips.some(strip => strip.side === is);
const newer = (facts: Facts) => !!facts.state.briefing.changes?.length || side("since")(facts);
const news = (facts: Facts) => newer(facts) || side("new")(facts);
const gap = (is: string) => (facts: Facts) => drawn(facts) && facts.state.gap === is;
const omitted = ({ view }: Facts) => view.omitted.tasks + view.omitted.messages > 0;
const strip = (test: (strip: Strip, facts: Facts) => boolean) => (facts: Facts) => facts.strips.some(item => test(item, facts));
const labelled = (label: string) => strip(item => item.label === label);
const group = (key: string) => ({ state }: Facts) => !!state.briefing.changes?.some(change => change.key === key);
const change = (test: (change: NonNullable<Facts["state"]["briefing"]["changes"]>[number]) => boolean) =>
  ({ state }: Facts) => !!state.briefing.changes?.some(test);
const unloaded = ({ state, view }: Facts) => {
  if (state.wholeRecord && state.entries!.length && !isTime(state.entries!.at(-1)!.at)) return false;
  const span = tapeSpan(state.mark!, view.now).ms;
  return state.loadedFrom === null || (state.loadedFrom - (view.now - span)) / span > .14;
};
const found = ({ state, about }: Facts) => (state.since ?? []).filter(entry =>
  about?.task ? entry.taskId === about.task : entry.actor === about?.agent).length;
const asked = (facts: Facts) => !!facts.about && !!facts.state.since && !!facts.state.mark;
// The view itself shows something about the selected task after the mark.
const later = ({ view, state, about }: Facts) => !!about?.task &&
  (view.tasks.some(task => task.id === about.task && isTime(task.changedAt) && task.changedAt > state.mark!.at) ||
  view.messages.some(message => message.taskId === about.task && isTime(message.at) && message.at > state.mark!.at));
const timed = (time: Strip["time"]) => strip(item => item.time === time && item.at !== null && isTime(item.at));
const quiet = ({ state }: Facts) => state.briefing.rest.slice().sort((a, b) => order(a) - order(b) || (a.priority ?? 4) - (b.priority ?? 4)).slice(0, 7);
const order = (task: WorkspaceView["tasks"][number]) =>
  task.phase === "running" ? 0 : task.phase === "verification" ? 1 : task.phase === "created" ? 3 : 2;
const owner = (view: WorkspaceView, id: string | null) => view.agents.find(agent => agent.id === id);
const pairs = (view: WorkspaceView) => view.machines.filter(machine => machine.trust === "paired");
const section = (name: string) => strip(item => item.target.section === name);
const folded = (entries: HistoryEntry[]) => trail(entries).length > 5;
const showsTrail = (item: Strip) => item.since.length > 0 && trail(item.since).join() !== item.label;
const things = "\\d+ (?:change|changes)";

const rows: Record<keyof typeof words, Row> = {
  name: ["frame", /^Catch-up$/, "Name of the design. Claims nothing.", always],
  summary: ["frame", /^A briefing for coming back: /, "Names the four lists of the Overview, which are always drawn.", always],
  sections: ["frame", /^Sections$/, "Name of the navigation. Claims nothing.", always],
  groupCatchUp: ["frame", /^Catch up$/, "Name of a navigation group. Claims nothing.", always],
  groupDecide: ["frame", /^Decide$/, "Name of a navigation group. Claims nothing.", always],
  groupLookUp: ["frame", /^Look up$/, "Name of a navigation group. Claims nothing.", always],

  lineName: ["line", /^Since your mark$/, "Name of the line. Claims nothing.", always],
  lineBack: ["line", /^Briefing$/, "Button to the Overview.", always],
  lineSince: ["line", /^Since your mark at$/, "A mark is set and entries are loaded. The time after it is the mark.", ({ state }) => !!state.mark && !!state.since],
  lineCount: ["line", new RegExp(`^: (at least )?${things} recorded$`), "As the line above. The number is the loaded entries after the mark, with “at least” unless the loaded activity is complete back to the mark.", ({ state }) => !!state.mark && !!state.since],
  lineReading: ["line", /^Reading what changed$/, "No entries are loaded yet and no load has failed.", ({ state }) => !state.since && state.problem === null],
  lineUnknown: ["line", /^What changed is not known$/, "No entries are loaded and a load has failed.", ({ state }) => !state.since && state.problem !== null],
  lineOnTask: ["line", /^(at least )?\d+ on “.+”$/, "Loaded entries after the mark carry the id of the selected task. Same “at least” rule.", facts => asked(facts) && !!facts.about!.task && found(facts) > 0],
  lineByAgent: ["line", /^(at least )?\d+ by “.+”$/, "Loaded entries after the mark have the selected agent as actor. Same “at least” rule.", facts => asked(facts) && !!facts.about!.agent && found(facts) > 0],
  lineList: ["line", /^Since your mark: .+$/, "Name of the list of those entries.", facts => asked(facts) && found(facts) > 0],
  lineNone: ["line", /^None recorded (on|by) “.+”$/, "The loaded activity is complete back to the mark. No entry after it carries the id of the selected task, or has the selected agent as actor, and the view shows nothing later about the task.", facts => asked(facts) && !found(facts) && !later(facts) && whole(facts)],
  lineNoneLoaded: ["line", /^None loaded (on|by) “.+”$/, "No such entry is loaded, the loaded activity is not complete, and the view shows nothing later about the task.", facts => asked(facts) && !found(facts) && !later(facts) && !whole(facts)],
  lineNewer: ["line", /^The view shows a later change of this task or a later message/, "The selected task or a message about it has a time after the mark, and no such entry is loaded.", facts => asked(facts) && !found(facts) && later(facts)],

  lastView: ["overview", /^This is the last view that arrived(, from \d+ \w+, \d\d:\d\d\.|\. It is not known here when\.)$/, "The connection is not online. The date and time are those of the shared bar, when the last view arrived. Without such a moment the text says so.", ({ online }) => !online],
  lastViewAfter: ["overview", /^What happened after it is not known\.$/, "The connection is not online.", ({ online }) => !online],
  thingsWait: ["overview", /^\d+ (things? waits?|things? waited) for you\.$/, "The number is the rows of “Waits for you”, above zero. “Waited” while the connection is not online.", ({ state }) => state.briefing.waits.length > 0],
  nothingWaits: ["overview", /^Nothing (is|was) listed as waiting for you\.$/, "“Waits for you” has no row. It speaks of the list only. “Was” while the connection is not online.", ({ state }) => !state.briefing.waits.length],
  thingsUnknown: ["overview", /^\d+ things? (is|are|was|were) not known\.$/, "The number is the rows of “Not known”, above zero. “Was” or “were” while the connection is not online.", ({ state }) => state.briefing.unknown.length > 0],
  since: ["overview", /^Since .+,$/, "A mark is set and entries are loaded. The time is the mark.", drawn],
  changes: ["overview", new RegExp(`^(at least )?${things}$`), "Loaded entries after the mark, above zero. “At least” unless complete back to the mark.", facts => drawn(facts) && total(facts) > 0],
  recordedIn: ["overview", /^(was|were) recorded in .+\.$/, "As the number before it.", facts => drawn(facts) && total(facts) > 0],
  nothingRecorded: ["overview", /^nothing was recorded in .+\.$/, "Complete back to the mark, and no entry after it.", facts => drawn(facts) && !total(facts) && whole(facts)],
  noChangeLoaded: ["overview", /^no change is loaded for .+\.$/, "Not complete, and no entry after the mark is loaded.", facts => drawn(facts) && !total(facts) && !whole(facts)],
  newerBelow: ["overview", /^The lists below show something newer/, "No entry after the mark is loaded, but a row has a time after the mark.", facts => drawn(facts) && !total(facts) && newer(facts)],
  newHere: ["overview", /^The lists below show something that was not here when you set the mark\.$/, "No entry after the mark is loaded and no row has a later time, but an item was not on the page when the mark was put at now.", facts => drawn(facts) && !total(facts) && !newer(facts) && side("new")(facts)],
  reading: ["overview", /^Reading what changed\.$/, "No entries are loaded yet and no load has failed.", facts => !drawn(facts) && facts.state.problem === null],
  changesUnknown: ["overview", /^What changed is not known\.$/, "No entries are loaded and a load has failed.", facts => !drawn(facts) && facts.state.problem !== null],
  leftOut: ["overview", /^This view leaves out \d+ older tasks? and \d+ messages?, so/, "The view reports omitted tasks or messages. Both numbers are its own.", omitted],

  gapOld: ["overview", /^The recorded activity is from an earlier load/, "Entries are loaded, and the connection is not online or the last load failed.", gap("old")],
  gapLoading: ["overview", /^The recorded activity is older than this view/, "Online, and the entries were asked for with another version of the view.", gap("loading")],
  gapShort: ["overview", /^The loaded activity does not reach back past your mark/, "The record has older pages, and no loaded entry is before the mark or is the entry at the mark.", gap("short")],
  gapUnreadable: ["overview", /^Something here has no readable time/, "A loaded entry, a message or a task has a time that is no date.", gap("unreadable")],

  tape: ["overview", /^Where you left off$/, "Name of the control. Claims nothing.", always],
  tapeReading: ["overview", /^Reading the recorded activity$/, "No entries are loaded yet and no load has failed.", facts => !drawn(facts) && facts.state.problem === null],
  tapeUnknown: ["overview", /^It is not known what changed\.$/, "No entries are loaded and a load has failed.", facts => !drawn(facts) && facts.state.problem !== null],
  tryAgain: ["overview", /^Try again$/, "The last load of a page failed.", ({ state }) => state.problem !== null],
  setToAction: ["overview", /^Set to this recorded action of yours:$/, "The mark was put at an entry with the actor “operator”, that entry is loaded, and the operator did not move it.", facts => reason("action")(facts) && mine(facts).some(entry => entry.id === facts.state.mark!.seen)],
  setToUnloadedAction: ["overview", /^Set to a recorded action of yours\.$/, "As above, but that entry is not loaded now.", facts => reason("action")(facts) && !mine(facts).some(entry => entry.id === facts.state.mark!.seen)],
  ifLater: ["overview", /^Move it if you left later\.$/, "Advice. The mark is at an action.", reason("action")],
  noAction: ["overview", /^No action of yours is recorded\.$/, "The whole record is loaded and current, and no entry has the actor “operator”.", facts => reason("none")(facts) && none(facts) && certain(facts)],
  noActionLoaded: ["overview", /^No action of yours is in the loaded activity\.$/, "No loaded entry has the actor “operator”, and the record is not whole or not current.", facts => reason("none")(facts) && none(facts) && !certain(facts)],
  startedBack: ["overview", /^The mark started 12 hours back\./, "No action was found for the first mark, so it was set to 12 hours before the view clock.", reason("none")],
  setByYou: ["overview", /^Set by you\. Reloading the page forgets it\.$/, "The operator moved the mark. It is kept in memory only.", reason("moved")],
  yourActions: ["overview", /^Your actions$/, "Name of a menu with the loaded entries of the actor “operator”.", drawn],
  yourActionsLabel: ["overview", /^Move the mark to one of your actions$/, "Name of that menu.", drawn],
  noneRecorded: ["overview", /^None recorded$/, "The whole record is loaded and current, and has no entry of the operator.", facts => none(facts) && certain(facts)],
  noneLoaded: ["overview", /^None in the loaded activity$/, "No entry of the operator is loaded, and the record is not whole or not current.", facts => none(facts) && !certain(facts)],
  noneRecordedWhy: ["overview", /^The record holds no action of yours\.$/, "As “None recorded”.", facts => none(facts) && certain(facts)],
  noneLoadedWhy: ["overview", /^Other activity can be missing here\.$/, "As “None in the loaded activity”.", facts => none(facts) && !certain(facts)],
  span: ["overview", /^Tape$/, "Name of the choice of length.", drawn],
  spanLength: ["overview", /^(\d+ (hours|days))$/, "A length that the operator can choose, not a statement.", drawn],
  back: ["overview", /^Back to .+$/, "“Caught up” was used last. The time is the mark before it.", facts => drawn(facts) && facts.state.mark!.before !== null],
  caughtUp: ["overview", /^Caught up$/, "Button that puts the mark at now.", drawn],
  nothingAfter: ["overview", /^Nothing is recorded after your mark\.$/, "Complete back to the mark, no entry after it, and no newer or new row.", facts => drawn(facts) && whole(facts) && !total(facts) && !news(facts)],
  nothingAfterLoaded: ["overview", /^Nothing after your mark is loaded\.$/, "Not complete, no entry after the mark is loaded, and no newer or new row.", facts => drawn(facts) && !whole(facts) && !total(facts) && !news(facts)],
  beforeFirst: ["overview", /^Before the first record$/, "The oldest page is loaded, its first entry has a readable time, and the tape starts well before it.", facts => drawn(facts) && unloaded(facts) && facts.state.wholeRecord && facts.state.entries!.length > 0],
  noRecord: ["overview", /^Nothing is recorded$/, "The whole record is loaded and current, and has no entry.", facts => drawn(facts) && certain(facts) && !facts.state.entries!.length],
  notLoaded: ["overview", /^Not loaded$/, "Older pages exist, or an empty record is not current, and the tape starts well before the oldest loaded entry.", facts => drawn(facts) && unloaded(facts) && (!facts.state.wholeRecord || (!facts.state.entries!.length && !whole(facts)))],
  position: ["overview", new RegExp(`^.+, (at least )?${things} recorded since$`), "Time of the mark, its age while the connection is online, and the number as in the headline.", drawn],
  keyYou: ["overview", /^You$/, "Key: entries of the actor “operator”.", drawn],
  keyImportant: ["overview", /^Others, important$/, "Key: entries of other actors that the service flags as important.", drawn],
  keyOther: ["overview", /^Others$/, "Key: all other entries of other actors.", drawn],
  viewEnd: ["overview", /^\d.+, time of this view$/, "The clock of the view. While the connection is not online, the time at which the last view arrived.", drawn],
  partLost: ["overview", /^Part of the recorded activity could not be loaded\.$/, "Entries are loaded, and the last load of a page failed.", facts => drawn(facts) && facts.state.problem !== null],
  canBeMissing: ["overview", /^Changes can be missing here\.$/, "As above.", facts => drawn(facts) && facts.state.problem !== null],
  onlyNewest: ["overview", /^Only the newest \d+ (entry|entries) are loaded\. History can load more\.$/, "The record has older pages, and no loaded entry is at or before the mark. No load failed.", facts => gap("short")(facts) && facts.state.problem === null],

  waits: ["overview", /^Waits for you$/, "Name of a list: every shared alert that is not unknown, and held work.", always],
  waitsHint: ["overview", /^Decisions, failures, holds and warnings\.$/, "The kinds of rows that the list can have. It does not say that all are there.", always],
  unknown: ["overview", /^Not known$/, "Name of a list: rows with the tone “unknown”.", always],
  unknownHint: ["overview", /^Not confirmed\. Do not count it as done/, "Every row reports an outcome, a stop, a delivery or a status as unknown. The rest is advice.", always],
  emptyList: ["overview", /^Nothing is listed here\.$/, "The list has no row.", ({ state }) => !state.briefing.waits.length || !state.briefing.unknown.length],
  changed: ["overview", /^Changed since your mark$/, "Name of a list: entries after the mark that belong to no item on the left, and tasks that the view shows as newer.", always],
  total: ["overview", /^(at least )?\d+$/, "Rows of a list. “At least” when the loaded activity is not complete.", always],
  changedHint: ["overview", /^This list is for what came after your mark\. A message can be listed here/, "What the list is for, also while it is empty. “Can” holds for each message about a task without an item.", always],
  changedUnknown: ["overview", /^Not known\. The recorded activity is not loaded\.$/, "No entries are loaded.", ({ state }) => state.briefing.changes === null],
  noOtherLoaded: ["overview", /^No other change is loaded\.$/, "The list is empty and the loaded activity is not complete.", facts => facts.state.briefing.changes?.length === 0 && !whole(facts)],
  noOtherRecorded: ["overview", /^No other change is recorded\.$/, "The list is empty, the activity is complete, and items on the left have entries or are newer.", facts => facts.state.briefing.changes?.length === 0 && whole(facts) && (total(facts) > 0 || news(facts))],
  above: ["overview", /^\d+ more changes? belongs? to items under/, "Entries after the mark carry the id of a task that an item on the left covers, or are the message of an item.", ({ state }) => state.briefing.shownAbove > 0],
  openHistory: ["overview", /^Open history$/, "Button to History.", always],
  nothingNew: ["overview", /^Nothing new$/, "Complete back to the mark, nothing omitted, and no listed task has a later entry, message or change.", facts => drawn(facts) && whole(facts) && !omitted(facts)],
  otherWork: ["overview", /^Other open work$/, "Any part of the condition above is missing.", facts => !(drawn(facts) && whole(facts) && !omitted(facts))],
  unchanged: ["overview", /^No recorded change since your mark\.$/, "As “Nothing new”.", facts => drawn(facts) && whole(facts) && !omitted(facts)],
  maybeUnknown: ["overview", /^Whether it changed is not known\.$/, "No entries are loaded.", facts => !drawn(facts)],
  maybeGap: ["overview", /^No change is loaded, but the activity here is not complete/, "The loaded activity is not complete, and no later entry is loaded for a listed task.", facts => drawn(facts) && !whole(facts)],
  maybeLeftOut: ["overview", /^No change is loaded, but this view leaves out/, "Complete, but the view reports omitted rows.", facts => drawn(facts) && whole(facts) && omitted(facts)],
  frozen: ["overview", /^New work waits until you resume\.$/, "The view reports frozen, and the connection is online.", ({ view, online }) => view.frozen && online],

  timeNotReported: ["overview", /^Time not reported$/, "The view has no time for this item.", strip(item => item.at === null)],
  timeNotKnown: ["overview", /^Time not known$/, "The time that would be shown is no date.", facts => drawn(facts) && (facts.strips.some(item => item.at !== null && !isTime(item.at)) || change(item => !isTime(item.at) || item.entries.some(entry => !isTime(entry.at)))(facts))],
  lastContact: ["overview", /^Last contact .+$/, "The machine is not connected and reports a last contact, which is the time shown.", timed("contact")],
  lastChange: ["overview", /^Last change .+$/, "The item leads to a task and has no time of its own. The time is the last change of the task.", timed("change")],
  sent: ["overview", /^Sent .+$/, "The item is a delivery, and the view gives no time for its loss. The time is that of the message.", timed("sent")],
  isSince: ["overview", /^Since your mark$/, "The time shown with the item is after the mark. At the same time as the mark, an entry of that change or message follows the mark.", side("since")],
  isBefore: ["overview", /^Before your mark$/, "The item arose no later than the time shown, and that time is at or before the mark. Never for an approval, a last contact, a delivery, a session or policy that holds a task, work that is not confirmed, a lost approval of a machine, or a missing time.", side("before")],
  isNew: ["overview", /^New here since you set the mark$/, "The mark was put at now, the item was not on the page then, and its time is not after the mark.", side("new")],
  openWork: ["overview", /^Open work: .+$/, "Open tasks whose owner is that agent or on that machine, or that wait for its session.", strip(item => !item.target.selection.task && item.shared === "work" && item.tasks.length > 0)],
  onHold: ["overview", /^On hold: .+$/, "Open tasks of an agent without quota with the hold “blocked”.", strip(item => item.shared === "hold" && item.tasks.length > 0)],
  elsewhere: ["overview", /^.+: .+, \d+ more tasks? listed separately$/, "More such tasks exist, and each has an item of its own or is named by an earlier item.", strip(item => !item.target.selection.task && item.tasks.length > 0 && item.elsewhere > 0)],
  afterMark: ["overview", /^After your mark:$/, "Loaded entries after the mark belong to this item.", strip(showsTrail)],
  earlierSteps: ["overview", /^\d+ earlier$/, "The steps have more than five parts. The number is the parts that are not drawn.", facts => facts.strips.some(item => showsTrail(item) && folded(item.since)) || change(item => folded(item.entries))(facts)],
  openTask: ["overview", /^Open task$/, "Button. The item leads to a task.", section("Tasks")],
  review: ["overview", /^Review$/, "Button. The item leads to an approval.", section("Approvals")],
  seeAgent: ["overview", /^See agent$/, "Button. The item leads to an agent.", strip(item => item.target.section === "Agents" && !!item.target.selection.agent)],
  seeMachine: ["overview", /^See machine$/, "Button. The item leads to a machine.", section("Machines")],
  seeMessage: ["overview", /^See message$/, "Button. The item leads to a message.", section("Messages")],
  seeTransfer: ["overview", /^See transfer$/, "Button. The item leads to a transfer on the page Files.", strip(item => !!item.target.selection.transfer)],
  openFiles: ["overview", /^Open Files$/, "Button. The item leads to the page Files and to no transfer.", strip(item => item.target.section === "Files" && !item.target.selection.transfer)],
  openAgents: ["overview", /^Open Agents$/, "Button. The item leads to the page Agents.", strip(item => item.target.section === "Agents" && !item.target.selection.agent)],
  openNamed: ["overview", /^(Open task|Review|See agent|See machine|See message|See transfer|Open Files|Open Agents): .+$/, "Full name of such a button.", strip(always)],
  assigned: ["overview", /\d+ open tasks? (is|are) assigned to .+\./, "Open tasks in the view with that agent, or an agent on that machine, as owner.", strip((item, { view }) => /^(offline|session|unresponsive):/.test(item.key) && view.tasks.some(task => isOpen(task) && (item.target.selection.machine ? owner(view, task.owner)?.machine === item.target.selection.machine : task.owner === item.target.selection.agent)))],
  directs: ["overview", /It directs \d+ open tasks?\.$/, "Open tasks in the view with that agent as origin and another owner.", strip((item, { view }) => /^(session|unresponsive):/.test(item.key) && view.tasks.some(task => isOpen(task) && task.origin === item.target.selection.agent && task.owner !== item.target.selection.agent))],
  lastWorking: ["overview", /^Last reported as working$/, "The task is running without a hold or an alert, and its owner is not reported as working on a connected machine.", labelled(words.lastWorking)],
  lastWorkingWhy: ["overview", /^.+ is not confirmed to be working on it now\.$/, "As above.", labelled(words.lastWorking)],
  delivery: ["overview", /^Delivery not known$/, "A delivery of a message has the state “unknown”.", ({ view }) => view.messages.some(message => message.deliveries.some(item => item.state === "unknown"))],
  deliveryFromTo: ["overview", /^(?!Back to|Nothing|Decisions|Move|No action|\d|The |It ).+ to [^.]+$/, "Sender and the recipients with that state, for a sender other than the operator.", ({ view }) => view.messages.some(message => message.sender !== "operator" && message.deliveries.some(item => item.state === "unknown"))],
  deliveryWhy: ["overview", /^It is not known whether the message reached .+\.$/, "As above.", ({ view }) => view.messages.some(message => message.sender !== "operator" && message.deliveries.some(item => item.state === "unknown"))],
  silent: ["overview", /^Status unknown$/, "The agent has the state “unknown”.", ({ view }) => view.agents.some(agent => agent.state === "unknown")],
  silentWhy: ["overview", /^No current status is reported\.$/, "As above.", ({ view }) => view.agents.some(agent => agent.state === "unknown")],

  kindTask: ["overview", /^Other task activity$/, "Entries of the category “task” without a task id.", group("kind:task")],
  kindAuthority: ["overview", /^Access and permissions$/, "Entries of the category “authority” without a task id.", group("kind:authority")],
  kindMessage: ["overview", /^Messages$/, "Entries of the category “message” without a task id and without an item.", group("kind:message")],
  kindDevice: ["overview", /^Machines$/, "Entries of the category “device”.", group("kind:device")],
  deviceNote: ["overview", /^These entries name a machine only in words/, "As above. The contract has no machine id in an entry.", group("kind:device")],
  goneTask: ["overview", /^Task .+, not in this view$/, "The entries carry a task id that the view does not have.", change(item => item.key.startsWith("task:") && !item.task)],
  progressOf: ["overview", /^Progress of .+$/, "Name of a progress bar. The task is running and reports progress.", facts => change(item => item.task?.phase === "running" && !item.task.hold && item.task.progress !== null)(facts) || quiet(facts).some(task => task.phase === "running" && task.progress !== null)],
  showEntries: ["overview", /^Show \d+ (entry|entries) for .+$/, "Name of a fold. The number is the entries in it.", change(item => item.entries.length > 0)],
  noEntry: ["overview", /^The view shows something newer than your mark\./, "The task or a message about it is later than the mark, and no such entry is loaded.", change(item => !item.entries.length)],

  noOther: ["overview", /^No other open task is in this view\.$/, "Every open task of the view is in another list.", ({ state }) => !state.briefing.rest.length],
  noOwner: ["overview", /^No owner$/, "The task has no owner.", facts => quiet(facts).some(task => task.owner === null)],
  ownerState: ["overview", /^Owner: .+$/, "The owner is reported in a state other than available or working.", facts => quiet(facts).some(task => { const agent = owner(facts.view, task.owner); return !!agent && !["waiting", "working"].includes(agent.state); })],
  prerequisites: ["overview", /^\d+ prerequisites? not reported as done$/, "The task requires tasks that the view does not show as completed.", facts => quiet(facts).some(task => !["running", "verification"].includes(task.phase) && task.requires.some(id => facts.view.tasks.find(item => item.id === id)?.phase !== "completed"))],
  overdue: ["overview", /^Overdue$/, "The view reports the task as overdue.", facts => quiet(facts).some(task => task.overdue)],
  moreTasks: ["overview", /^\d+ more open tasks?$/, "The list has more than seven tasks. The number is the rest.", ({ state }) => state.briefing.rest.length > 7],

  workspace: ["overview", /^The workspace now$/, "Name of a list, under “As last reported”. The connection is online.", ({ online }) => online],
  workspaceThen: ["overview", /^The workspace in the last view$/, "Name of the same list while the connection is not online.", ({ online }) => !online],
  asReported: ["overview", /^As last reported\.$/, "Every value is a field of the view.", always],
  agents: ["overview", /^Agents$/, "Name of a row.", always],
  states: ["overview", /^\d+ (available|working|offline|busy elsewhere|not responding|out of quota|paused|working session expired|status unknown)(, |$)/, "Agents of the view, counted by their reported state.", ({ view }) => view.agents.length > 0],
  none: ["overview", /^None$/, "The view has no agent.", ({ view }) => !view.agents.length],
  machines: ["overview", /^Machines$/, "Name of a row.", always],
  connected: ["overview", /^\d+ of \d+ paired connected$/, "Paired machines, and those reported as connected.", always],
  notKnown: ["overview", /^\d+ not known$/, "Paired machines whose connection is reported as not known.", ({ view }) => pairs(view).some(machine => machine.connected === null)],
  messages: ["overview", /^Messages$/, "Name of a row. As the next text.", ({ view }) => view.messages.some(message => message.sender !== "operator" && message.deliveries.some(item => item.state === "failed"))],
  failed: ["overview", /^\d+ messages? from agents with a failed delivery$/, "Messages of the view whose sender is not the operator, with a delivery in the state “failed”.", ({ view }) => view.messages.some(message => message.sender !== "operator" && message.deliveries.some(item => item.state === "failed"))]
};
const names = Object.keys(rows) as (keyof typeof words)[];

// Every text that a person or a screen reader gets, one string for each node.
function texts(root: Element) {
  const found: string[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const { parentElement: parent, textContent } = walk.currentNode;
    if (!parent!.closest("[data-shared], script, style")) found.push(textContent!.trim());
  }
  for (const node of [root, ...root.querySelectorAll("[aria-label], [aria-valuetext]")]) {
    if (node.closest("[data-shared]")) continue;
    for (const name of ["aria-label", "aria-valuetext"]) found.push(node.getAttribute(name)?.trim() ?? "");
  }
  return found.filter(text => /[\p{L}\p{N}]/u.test(text));
}

// Data of the source and labels that the shared parts own.
function isData(view: WorkspaceView, entries: HistoryEntry[], problem: string | null) {
  const strings = new Set<string>([problem ?? "", "Progress not reported", ...Object.values(pendingText), ...columns.map(item => item.name)]);
  JSON.stringify([view, entries], (_, value) => { if (typeof value === "string") strings.add(value.trim()); return value; });
  for (const agent of view.agents) strings.add(agentStatus(agent).label);
  for (const task of view.tasks) strings.add(taskStatus(task).label);
  for (const alert of deriveAlerts(view)) for (const text of [alert.label, alert.title, alert.given, alert.detail]) strings.add(text ?? "");
  for (const entry of entries) {
    strings.add(kindText(entry).split(" · ").at(-1)!);
    // The page leaves out the name of the actor at the start.
    strings.add(entry.summary.slice(entry.summary.indexOf(" ") + 1).trim());
  }
  return (text: string) => strings.has(text) || strings.has(text.replace(/ ×\d+$/, "")) || text === "Service" ||
    /^((\d+ \w+, )?\d\d:\d\d|Time not known · .+)( · .+)?$/s.test(text) || /^(just now|(under a minute|[\d hmindays]+) ago)$/.test(text) || /^\d+%$/.test(text);
}

const shown = new Set<string>();
let context = "";
function check(place: Place, root: Element, about: Facts["about"], online: boolean, more: Element[] = []) {
  const state = seen.state!, view = seen.view!;
  const facts: Facts = { view, state, about, online, strips: [...state.briefing.waits, ...state.briefing.unknown] };
  const data = isData(view, state.entries ?? [], state.problem);
  const here = names.filter(name => rows[name][0] === place);
  const all = [root, ...more].flatMap(texts);
  for (const text of all) {
    const matching = here.filter(name => rows[name][1].test(text));
    if (data(text) && !matching.some(name => rows[name][3](facts))) continue;
    expect(matching, `${context}: no row for “${text}”`).not.toEqual([]);
    expect(matching.some(name => rows[name][3](facts)), `${context}: “${text}” is shown without its condition (${matching})`).toBe(true);
  }
  for (const name of here) {
    if (!rows[name][3](facts)) continue;
    expect(all.some(text => rows[name][1].test(text)), `${context}: ${name} is missing`).toBe(true);
    shown.add(name);
  }
}

// How the source behaves. `after` runs when the page has settled.
type Case = { name: string; change?: (view: WorkspaceView) => void; history?: (source: PreviewSource) => void;
  after?: (source: PreviewSource) => void | Promise<void>; offline?: boolean;
  // A change of the view after "Caught up" that no entry tells about.
  late?: (view: WorkspaceView) => void };
const paged = (source: PreviewSource, edit: (page: Awaited<ReturnType<PreviewSource["history"]>>) => typeof page, limit?: number) => {
  const all = source.history.bind(source);
  vi.spyOn(source, "history").mockImplementation(async query => edit(await all({ ...query, limit: limit ?? query.limit })));
};
const cases: Case[] = [
  { name: "as seeded" },
  { name: "silent after Caught up", late: view => {
    view.version++;
    for (const agent of view.agents) agent.state = "unknown";
  } },
  { name: "offline", offline: true, after: source => source.setService(false) },
  { name: "frozen, rows left out", change: view => { view.frozen = true; view.omitted = { tasks: 3, messages: 1 }; } },
  { name: "transfers stopped by a limit", change: view => { view.transferLimit = { limit: 100, most: 1_000, count: 100, stopped: [
    { at: view.now - 60_000, where: "here", machine: "mobile", from: "sable", to: "heron", kind: "file" }] }; } },
  { name: "short history", history: source => paged(source, page => ({ ...page, next: page.next ?? page.entries.at(-1)?.id ?? null }), 2) },
  { name: "failed refresh", after: async source => {
    vi.spyOn(source, "history").mockRejectedValue(Error("The record could not be read."));
    source.setMachineConnected("mobile", false);
    source.setMachineConnected("mobile", true);
  } },
  { name: "slow refresh", after: source => {
    vi.spyOn(source, "history").mockReturnValue(new Promise(() => {}));
    source.setMachineConnected("mobile", false);
    source.setMachineConnected("mobile", true);
  } },
  { name: "emptied record", after: source => {
    vi.spyOn(source, "history").mockResolvedValue({ entries: [], next: null });
    source.setMachineConnected("mobile", false);
    source.setMachineConnected("mobile", true);
  } },
  { name: "no history", history: source => { vi.spyOn(source, "history").mockRejectedValue(Error("The record could not be read.")); } },
  { name: "history never answers", history: source => { vi.spyOn(source, "history").mockReturnValue(new Promise(() => {})); } },
  { name: "empty history", history: source => { vi.spyOn(source, "history").mockResolvedValue({ entries: [], next: null }); } },
  { name: "no action of the operator", history: source => paged(source, page => ({ ...page, entries: page.entries.filter(entry => entry.actor !== "operator") })) },
  { name: "no action of the operator, offline", offline: true, after: source => source.setService(false),
    history: source => paged(source, page => ({ ...page, entries: page.entries.filter(entry => entry.actor !== "operator") })) },
  { name: "unreadable times, unknown ids", history: source => paged(source, page => ({ ...page, entries: page.entries.map((entry, index) =>
    index === 0 ? { ...entry, at: 1e20, taskId: "gone" } : index === 1 ? { ...entry, category: "task", taskId: null } : entry) })) },
  { name: "nobody", change: view => { Object.assign(view, { agents: [], messages: [], tasks: [], approvals: [], machines: [] }); } },
  { name: "received folder away", change: view => { if (view.received) Object.assign(view.received, { state: "missing", free: null }); } },
  { name: "every state", change: view => {
    const [first, ...others] = view.agents;
    first!.state = "unresponsive";
    first!.session = null;
    const states = ["paused", "unknown", "expired", "busy externally", "offline"] as const;
    others.forEach((agent, index) => { agent.state = states[index % states.length]!; });
    view.machines[0]!.identityWarning = { fingerprint: "5b07-fe19-d6a2", attempts: 2, firstAt: view.now - hour, lastAt: view.now - hour };
    const template = view.tasks[0]!;
    const task = (id: string, more: Partial<typeof template>) => view.tasks.push({ ...structuredClone(template), id, title: `Task named ${id}`,
      phase: "accepted", hold: null, pending: null, owner: null, origin: null, activeRevision: null, requires: [], evidence: null,
      overdue: false, progress: null, changedAt: view.now - 400 * hour, ...more } as typeof template);
    for (let index = 0; index < 9; index++) task(`calm-${index}`, { priority: 1, overdue: index === 0, requires: index === 1 ? ["gone"] : [], owner: index === 2 ? others[0]!.id : null });
    task("directed", { origin: first!.id, owner: others[0]!.id });
    task("loose", { phase: "running", owner: null });
    task("settle", { pending: "work_approval" });
    task("newer", { changedAt: view.now - 1000 });
    view.messages.push({ id: "own", sender: "operator", kind: "message", to: { kind: "agent", id: first!.id }, text: "Stop.", at: view.now - hour,
      taskId: "calm-3", replyTo: null, ackRequested: false, deliveries: [{ agent: first!.id, state: "failed", reason: null }] });
  } }
];

const sources: PreviewSource[] = [];
beforeEach(() => { seen.state = null; });
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  for (const source of sources.splice(0)) source.close();
});
const settle = () => act(() => new Promise(done => setTimeout(done, 5)));
const main = () => {
  const brief = document.querySelector(".d-brief")!;
  // The frozen panel is a shared part with its own texts.
  for (const panel of brief.querySelectorAll(".d-bays > div > :not(.d-bay)")) panel.setAttribute("data-shared", "");
  return brief;
};
const slider = () => document.querySelector<HTMLInputElement>(".d-track input");

async function look(online: boolean) {
  const menu = document.querySelector(`[aria-label="${words.yourActionsLabel}"]`);
  if (menu) fireEvent.keyDown(menu, { key: "Enter" });
  const items = document.querySelector(".menu");
  check("overview", main(), null, online, items ? [items] : []);
  if (items) fireEvent.keyDown(items, { key: "Escape" });
  await settle();
  expect(document.querySelector(".menu")).toBeNull();
}
async function lines(online: boolean) {
  const { view } = { view: seen.view! };
  const go = async (button: Element | null | undefined, about: Facts["about"]) => {
    if (!button) return;
    fireEvent.click(button);
    const line = document.querySelector(".d-line")!;
    for (const list of line.querySelectorAll(".d-lines")) list.setAttribute("data-shared", "");
    check("line", line, about, online);
    fireEvent.click(line.querySelector(".d-link")!);
  };
  for (const list of [".d-changes", ".d-quiet"]) {
    const link = document.querySelector(`${list} .d-link`);
    const task = view.tasks.find(item => item.title === link?.textContent);
    await go(link, task ? { task: task.id } : null);
  }
  for (const agent of view.agents) {
    const button = [...document.querySelectorAll(".d-strip .btn")].find(item => item.getAttribute("aria-label") === words.openNamed(words.seeAgent, agent.name));
    await go(button, { agent: agent.id });
  }
}
// A page that calls its activity complete must have every entry after the mark.
async function complete(all: HistoryEntry[] | null) {
  const { mark, gap, since } = seen.state!;
  if (!all || !mark || gap !== null || mark.known) return;
  expect(since!.length, context).toBe(all.filter(entry => entry.at > mark.at).length);
}

for (const scenario of scenarios) {
  test(`${scenario}: every text shows exactly under its condition`, async () => {
    for (const item of cases) {
      location.hash = `#/D/overview/${scenario.toLowerCase().replaceAll(" ", "-")}`;
      const source = previewSource(scenario);
      sources.push(source);
      const entries: HistoryEntry[] = [];
      for (let next: string | null = null; ;) {
        const page = await source.history({ limit: 50, ...(next ? { cursor: next } : {}) });
        entries.push(...page.entries);
        if (!(next = page.next)) break;
      }
      if (item.change) {
        const all = source.snapshot.bind(source);
        vi.spyOn(source, "snapshot").mockImplementation(async () => {
          const view = await all();
          item.change!(view);
          return view;
        });
      }
      item.history?.(source);
      const follow = source.subscribe.bind(source);
      const calls = new Set<(view: WorkspaceView) => void>();
      vi.spyOn(source, "subscribe").mockImplementation(call => { calls.add(call); return follow(call); });
      render(<App source={source} />);
      await waitFor(() => expect(document.querySelector(".d-brief")).not.toBeNull());
      await settle();
      const online = !item.offline;
      const step = async (mark: string) => {
        context = `${scenario}, ${item.name}, mark ${mark}`;
        await look(online);
        if (mark !== "far") await lines(online);
        if (item.name === "as seeded") await complete(entries);
      };
      if (item.after) await act(async () => { await item.after!(source); });
      await settle();
      await step("first");
      const input = slider();
      if (input) {
        const { now } = seen.view!;
        const far = document.querySelector<HTMLSelectElement>(".d-span select")!;
        fireEvent.change(far, { target: { value: String(30 * 24 * hour) } });
        fireEvent.change(slider()!, { target: { value: slider()!.min } });
        await settle();
        await step("far");
        fireEvent.change(far, { target: { value: String(30 * 24 * hour) } });
        for (const back of item.name === "as seeded" ? [12 * hour, 4 * hour] : []) {
          const { min, step: size } = slider()!;
          fireEvent.change(slider()!, { target: { value: String(Number(min) + Math.round((now - back - Number(min)) / Number(size)) * Number(size)) } });
          await settle();
          await step(`${back / hour} h`);
        }
        fireEvent.click([...document.querySelectorAll(".d-tape .btn")].find(button => button.textContent!.includes(words.caughtUp))!);
        await settle();
        await step("caught up");
        if (item.late) {
          const view = await source.snapshot();
          item.late(view);
          act(() => { for (const call of calls) call(view); });
          await settle();
          await step("caught up, then silent");
        }
      }
      cleanup();
      vi.restoreAllMocks();
      source.close();
    }
  }, 60_000);
}

test("every text of the table was drawn at least once", () => {
  expect(design.name).toMatch(rows.name[1]);
  expect(design.summary).toMatch(rows.summary[1]);
  const missing = names.filter(name => rows[name][0] !== "frame" && !shown.has(name));
  expect(missing).toEqual([]);
});

test("the components hold no text of their own", () => {
  const read = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");
  for (const name of ["./index.tsx", "./overview.tsx", "./tape.tsx"]) {
    const code = read(name).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    expect(code.match(/>\s*[A-Za-z][a-z]+ [^<>{}=;()]*</g) ?? [], name).toEqual([]);
    expect(code.match(/["`][A-Z][a-z]+ [a-z][^"`]*["`]/g) ?? [], name).toEqual([]);
    expect(code.match(/(aria-label|title|hint|label)="/g) ?? [], name).toEqual([]);
  }
});
