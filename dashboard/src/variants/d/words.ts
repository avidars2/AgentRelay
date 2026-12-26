// Every text of this design that is not data or a shared label. Each one has a
// row in words.test.tsx with the condition in the view that makes it true, and
// that test fails for a text without a row. Write no text anywhere else.
export const count = (total: number, one: string, more = one + "s") => `${total} ${total === 1 ? one : more}`;
const atLeast = (whole: boolean) => whole ? "" : "at least ";

export const words = {
  // Frame
  name: "Catch-up",
  summary: "A briefing for coming back: what waits for you, what is not known, what changed and what else is open",
  sections: "Sections",
  groupCatchUp: "Catch up",
  groupDecide: "Decide",
  groupLookUp: "Look up",

  // The mark, in every other section
  lineName: "Since your mark",
  lineBack: "Briefing",
  lineSince: "Since your mark at",
  lineCount: (whole: boolean, total: number) => `: ${atLeast(whole)}${count(total, "change")} recorded`,
  lineReading: "Reading what changed",
  lineUnknown: "What changed is not known",
  lineOnTask: (whole: boolean, total: number, title: string) => `${atLeast(whole)}${total} on “${title}”`,
  lineByAgent: (whole: boolean, total: number, name: string) => `${atLeast(whole)}${total} by “${name}”`,
  lineList: (subject: string) => `Since your mark: ${subject}`,
  // On a task, or by an agent. What others did to an agent is not found here.
  lineNone: (link: "on" | "by", subject: string) => `None recorded ${link} “${subject}”`,
  lineNoneLoaded: (link: "on" | "by", subject: string) => `None loaded ${link} “${subject}”`,
  lineNewer: "The view shows a later change of this task or a later message about it. No entry for it is loaded.",

  // Headline
  // Null when the page never was online.
  lastView: (time: string | null) => `This is the last view that arrived${time === null ? ". It is not known here when." : `, from ${time}.`}`,
  lastViewAfter: "What happened after it is not known.",
  thingsWait: (total: number, current: boolean) => `${current ? count(total, "thing waits", "things wait")
    : `${count(total, "thing")} waited`} for you.`,
  nothingWaits: (current: boolean) => `Nothing ${current ? "is" : "was"} listed as waiting for you.`,
  thingsUnknown: (total: number, current: boolean) => `${current ? count(total, "thing is", "things are")
    : count(total, "thing was", "things were")} not known.`,
  since: (time: string) => `Since ${time}, `,
  changes: (whole: boolean, total: number) => `${atLeast(whole)}${count(total, "change")}`,
  recordedIn: (total: number, name: string) => `${total === 1 ? "was" : "were"} recorded in ${name}.`,
  nothingRecorded: (name: string) => `nothing was recorded in ${name}.`,
  noChangeLoaded: (name: string) => `no change is loaded for ${name}.`,
  newerBelow: "The lists below show something newer that has no entry here.",
  newHere: "The lists below show something that was not here when you set the mark.",
  reading: "Reading what changed.",
  changesUnknown: "What changed is not known.",
  leftOut: (tasks: number, messages: number) => `This view leaves out ${count(tasks, "older task")} and ${
    count(messages, "message")}, so the counts here do not cover them. Look for them in History.`,

  // Why the loaded activity can miss a change
  gapOld: "The recorded activity is from an earlier load, so newer changes can be missing.",
  gapLoading: "The recorded activity is older than this view, so newer changes can be missing.",
  gapShort: "The loaded activity does not reach back past your mark, so earlier changes can be missing.",
  gapUnreadable: "Something here has no readable time, so changes can be missing.",

  // Tape
  tape: "Where you left off",
  tapeReading: "Reading the recorded activity",
  tapeUnknown: "It is not known what changed.",
  tryAgain: "Try again",
  setToAction: "Set to this recorded action of yours:",
  setToUnloadedAction: "Set to a recorded action of yours.",
  ifLater: "Move it if you left later.",
  noAction: "No action of yours is recorded.",
  noActionLoaded: "No action of yours is in the loaded activity.",
  startedBack: "The mark started 12 hours back. Move it to when you left.",
  setByYou: "Set by you. Reloading the page forgets it.",
  yourActions: "Your actions",
  yourActionsLabel: "Move the mark to one of your actions",
  noneRecorded: "None recorded",
  noneLoaded: "None in the loaded activity",
  noneRecordedWhy: "The record holds no action of yours.",
  noneLoadedWhy: "Other activity can be missing here.",
  span: "Tape",
  spanLength: (length: string) => length,
  back: (time: string) => `Back to ${time}`,
  caughtUp: "Caught up",
  nothingAfter: "Nothing is recorded after your mark.",
  nothingAfterLoaded: "Nothing after your mark is loaded.",
  beforeFirst: "Before the first record",
  noRecord: "Nothing is recorded",
  notLoaded: "Not loaded",
  // The age is left out while the view is not current.
  position: (time: string, age: string | null, whole: boolean, total: number) =>
    `${time}, ${age === null ? "" : `${age}, `}${atLeast(whole)}${count(total, "change")} recorded since`,
  keyYou: "You",
  keyImportant: "Others, important",
  keyOther: "Others",
  // The view can be older than this moment, also while it is connected.
  viewEnd: (time: string) => `${time}, time of this view`,
  partLost: "Part of the recorded activity could not be loaded.",
  canBeMissing: "Changes can be missing here.",
  onlyNewest: (total: number) => `Only the newest ${count(total, "entry", "entries")} are loaded. History can load more.`,

  // Lists
  waits: "Waits for you",
  waitsHint: "Decisions, failures, holds and warnings.",
  unknown: "Not known",
  unknownHint: "Not confirmed. Do not count it as done, and check before any retry.",
  emptyList: "Nothing is listed here.",
  changed: "Changed since your mark",
  total: (whole: boolean, total: number) => `${atLeast(whole)}${total}`,
  changedHint: "This list is for what came after your mark. A message can be listed here and also with its delivery item.",
  changedUnknown: "Not known. The recorded activity is not loaded.",
  noOtherLoaded: "No other change is loaded.",
  noOtherRecorded: "No other change is recorded.",
  above: (total: number) => `${count(total, "more change belongs", "more changes belong")} to items under “Waits for you” or “Not known”.`,
  openHistory: "Open history",
  nothingNew: "Nothing new",
  otherWork: "Other open work",
  unchanged: "No recorded change since your mark.",
  maybeUnknown: "Whether it changed is not known.",
  maybeGap: "No change is loaded, but the activity here is not complete, so it can have changed.",
  maybeLeftOut: "No change is loaded, but this view leaves out older work and messages.",
  frozen: "New work waits until you resume.",

  // One item
  timeNotReported: "Time not reported",
  timeNotKnown: "Time not known",
  lastContact: (age: string) => `Last contact ${age}`,
  lastChange: (age: string) => `Last change ${age}`,
  sent: (age: string) => `Sent ${age}`,
  isSince: "Since your mark",
  isBefore: "Before your mark",
  isNew: "New here since you set the mark",
  openWork: (titles: string) => `Open work: ${titles}`,
  onHold: (titles: string) => `On hold: ${titles}`,
  elsewhere: (total: number) => `${count(total, "more task")} listed separately`,
  afterMark: "After your mark:",
  earlierSteps: (total: number) => `${total} earlier`,
  openTask: "Open task",
  review: "Review",
  seeAgent: "See agent",
  seeMachine: "See machine",
  seeMessage: "See message",
  seeTransfer: "See transfer",
  openFiles: "Open Files",
  openAgents: "Open Agents",
  openNamed: (open: string, title: string) => `${open}: ${title}`,
  assigned: (total: number, names: string) => `${count(total, "open task is", "open tasks are")} assigned to ${names}.`,
  directs: (total: number) => `It directs ${count(total, "open task")}.`,
  lastWorking: "Last reported as working",
  lastWorkingWhy: (name: string | null) => `${name ?? "Its owner"} is not confirmed to be working on it now.`,
  delivery: "Delivery not known",
  deliveryFromTo: (from: string, to: string) => `${from} to ${to}`,
  deliveryWhy: (names: string[]) => `It is not known whether the message reached ${names.length > 1 ? "them" : names[0]}.`,
  silent: "Status unknown",
  silentWhy: "No current status is reported.",

  // One change
  kindTask: "Other task activity",
  kindAuthority: "Access and permissions",
  kindMessage: "Messages",
  kindDevice: "Machines",
  deviceNote: "These entries name a machine only in words, so they are not matched to an item.",
  goneTask: (id: string) => `Task ${id}, not in this view`,
  progressOf: (title: string) => `Progress of ${title}`,
  showEntries: (total: number, title: string) => `Show ${count(total, "entry", "entries")} for ${title}`,
  noEntry: "The view shows something newer than your mark. No entry after your mark is loaded for it.",

  // One other task
  noOther: "No other open task is in this view.",
  noOwner: "No owner",
  ownerState: (state: string) => `Owner: ${state}`,
  prerequisites: (total: number) => `${count(total, "prerequisite")} not reported as done`,
  overdue: "Overdue",
  moreTasks: (total: number) => `${count(total, "more open task")}`,

  // The workspace
  workspace: "The workspace now",
  workspaceThen: "The workspace in the last view",
  asReported: "As last reported.",
  agents: "Agents",
  states: (list: string) => list,
  none: "None",
  machines: "Machines",
  connected: (connected: number, paired: number) => `${connected} of ${paired} paired connected`,
  notKnown: (total: number) => `${total} not known`,
  messages: "Messages",
  failed: (total: number) => `${count(total, "message")} from agents with a failed delivery`
};
