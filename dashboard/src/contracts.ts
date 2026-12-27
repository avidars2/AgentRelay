// Shared view data. Never accept a client snapshot as proof of authority.
// Both adapters (isolated preview and local service) implement WorkspaceSource.
// Null always means "not reported". Show it as unknown, never as zero or fine.
import type { TransferProgress } from "./shared/progress.js";
import type { NearCode, ReceivedState } from "./shared/received.js";
import type { TransferFilePage, TransferFileQuery, TransferLinePage, TransferLineQuery } from "./shared/transfer-record.js";
import type { AddBar, OutsideReason, TransferKind } from "./shared/transfer.js";

export const variations = ["A", "B", "C", "D"] as const;
export type Variation = typeof variations[number];
export const scenarios = [
  "Normal day", "Overnight", "Build failure", "Quota exhausted",
  "Laptop offline", "Approvals pending", "Conflicting instructions", "Completed", "Joined chats", "Paired computers",
  "Your own computers", "Files on the way"
] as const;
export type Scenario = typeof scenarios[number];
export const sections = [
  "Overview", "Agents", "Tasks", "Messages", "Approvals", "Machines", "Files", "History", "Settings"
] as const;
export type Section = typeof sections[number];

export type Tier = "A" | "B" | "C";
export const roles = ["orchestrator", "builder", "reviewer"] as const;
export type Role = typeof roles[number];
export const workKinds = [
  "research", "documentation", "edit", "build", "commit", "assign", "push", "merge",
  "upload", "spend", "deploy", "destructive", "security"
] as const;
export type Work = typeof workKinds[number];
export const phases = [
  "created", "delivered", "accepted", "running", "verification", "correction",
  "cancelling", "uncertain", "cancelled", "completed", "failed", "superseded"
] as const;
export type Phase = typeof phases[number];
export type Hold = "conflict" | "blocked" | "partial";

// A control that is not available must say why.
export type Capability = { available: true } | { available: false; reason: string };

// Working session. Separate from device trust and from being connected.
export const sessionPresets = [1_800_000, 7_200_000, 28_800_000, 86_400_000, 604_800_000] as const;
export const defaultSession = 28_800_000;
// null: without an end. Only for a chat of this computer or of another one of the operator.
export type SessionLength = typeof sessionPresets[number] | null;
export type WorkSession = {
  // null: it has no end. Compare it only through shared/session-end.ts.
  expires: number | null;
  paused: boolean;
};

// Chats that joined through a connector (AR12). Every field of this part is
// optional where it is used: a service that does not send it reports nothing.
export type WakeRoute = "claude-code" | "codex" | "listen";
// What the connector of a client says about itself. Nobody has checked it, so
// it is shown as "says it is", never as a fact. It gives no authority.
export type Claims = {
  client: "claude-code" | "codex" | "antigravity" | "other";
  version: string | null;
  folder: string | null;
  // The name that it joined with, for its key. Another chat can say the same
  // one. Absent: it joined without a name, on another computer or did not say it.
  name?: string;
  // How it says that it can be woken.
  wake: WakeRoute | "none";
};
// How a waiting text reaches this agent now. The service decides which way
// applies. In the first two the chat's client starts a turn by itself.
export const reachWays = ["wakes", "wakes while it listens", "at the next turn", "listens", "on request"] as const;
export type Reach = {
  way: typeof reachWays[number];
  // Why nothing can wake this agent now. Null while something can.
  reason: string | null;
  // Only while a limit on wakes is reached. That holds back texts of agents, not
  // one that the operator writes on this page: how that one reaches the agent.
  yours?: Omit<Reach, "yours">;
};
export type WakeSetting = {
  enabled: boolean;
  // Most wakes in one hour. The service enforces it.
  perHour: number;
};
// The limit for all agents of this workspace together, and what is spent of it.
// Wakes of another paired computer are not in it.
export type WakeTotal = {
  // Most wakes in one hour, and the highest value that the service accepts.
  perHour: number;
  most: number;
  lastHour: number;
  // When a wake is allowed again. Null while there is room.
  roomAt: number | null;
};
// The Codex programs of this computer that can wake a Codex chat. named: the
// operator named it when he started the dashboard, and then it is the only one.
// The others were found, in the order in which they are used.
export type CodexProgram = {
  program: string;
  from: "named" | "path" | "vscode" | "vscode-insiders";
  // From the file beside it. Null: not known. It was not started to ask.
  version: string | null;
};
export type CodexSearch = {
  // blockedBy: folders where a chat works or has worked, with this program in them or
  // the one that runs it. It is not started. See folders.
  programs: (CodexProgram & { blockedBy?: string[] })[];
  // Those folders, with their chats, also ones whose access was revoked. here: a chat
  // works there now. Otherwise the operator can remove it. Absent: there is none.
  // folder: where it is, not a link that the chat named.
  folders?: { folder: string; here: boolean; chats: { id: string; name: string | null }[] }[];
  // On Windows nobody can tell here who may change a program.
  unchecked?: true;
  // Found and never started, with the reason. launcher: the .cmd of npm on Windows, so
  // Codex is installed.
  refused: (Pick<CodexProgram, "program" | "from"> & { why: string; launcher?: true })[];
};
export type WakeCount = {
  // Day of the service's own calendar, as 2026-12-24.
  day: string;
  // wait: no wake, but texts handed to a call that the chat held open. It counts
  // like a wake, because it goes on using the turn that it is in. inbox: the same
  // for a look at the inbox that got texts and that no notice had paid for.
  route: WakeRoute | "wait" | "inbox";
  // read: the chat looked at its inbox afterwards, the only proof of a wake.
  // asked: no look yet. unread: it did not look within an hour. refused: a rule,
  // a switch or a limit forbade it, or the Codex program could not be started.
  // Counted once for each text. It left no notice and spends nothing of the limit.
  outcome: "read" | "asked" | "unread" | "refused";
  count: number;
  // How many of these had a Codex program that ran and ended with a failure.
  failed?: number;
};
export type Wakes = {
  lastHour: number;
  // Newest day first, only days and outcomes with a count.
  days: WakeCount[];
};
// A chain of texts between agents that reached the limit. It leaves the list
// when the operator starts all chains again.
export type EndedChain = {
  at: number;
  // The agent whose text was refused, and whom it was for.
  sender: string;
  to: Address;
  // The text that it answered, if it answered one.
  replyTo: string | null;
  // Which limit of chains it reached. Absent: that of a chain. With perAgent
  // and the operator as reader it is the count of its texts to the operator.
  limit?: "chain" | "perAgent";
  // Only another machine says that the chain was so long. This one did not count
  // it, and a chat there may just have claimed it.
  reported?: true;
};

// guest: a program that AgentRelay runs text through. client: a chat that joined
// on this machine. remote: a chat that joined on another paired machine. It is never
// the primary orchestrator. A task goes to it, and it can be the primary builder, only
// while its machine is the operator's own as well.
export type AgentKind = "guest" | "client" | "remote";

export type Agent = {
  id: string;
  // Absent: it has not said how it takes text, or it is not reported. The kind
  // stays, also while the agent is away and once its access was revoked.
  kind?: AgentKind;
  // Only for a remote chat whose machine is linked now: that machine does not list
  // this chat any more, because its session there is over for good. It never comes
  // back under this name, so the session here can be revoked. Absent: it is
  // listed, or nothing is known now.
  unlisted?: true;
  // Only for a remote chat whose session here comes from its own computer, because
  // the operator marked both as his. Its role and its end are decided there. Here it
  // can be paused, lowered or revoked. tier: what it has there, the most that it
  // can have here. paused: paused there. lowered: the operator set tier A here himself,
  // so it stays when that computer gives the chat a higher tier. Absent: he did not. Only
  // this page gets it. That computer is not told.
  home?: { tier: Tier; paused: boolean; lowered?: true };
  // Only for a chat of another computer of the operator: that computer does not list it
  // as a builder with a working session now. As a builder here it could do no task.
  takesTasks?: false;
  // Only for a chat of this machine: the operator keeps it here, so no other
  // machine is told of it.
  keptHere?: true;
  // Only for a chat of this machine: what it has to do on other computers of the
  // operator, as each of them says now. The tasks themselves are only on the page
  // there. tasks: open ones that it owns. primary: it is the primary builder there.
  // Absent: nothing, or that computer is not linked.
  worksAt?: { machine: string; tasks: number; running: number; primary: boolean; paused: boolean }[];
  name: string;
  // Only of a chat that joined on this computer: the key that has the session.
  fingerprint?: string;
  // Only of such a chat while it is not connected: since when, at the latest. The
  // service forgets it when it stops, and then counts from its next start.
  awaySince?: number;
  machine: string | null;
  role: Role;
  primary: boolean;
  tier: Tier;
  // "busy externally" and "unresponsive" are reported only when observed.
  // Silence alone is "unknown".
  state: "waiting" | "working" | "busy externally" | "unresponsive" | "offline" | "usage limited" |
    "paused" | "expired" | "unknown";
  provider: string | null;
  model: string | null;
  // Reported by the client, never inferred. used and limit share a unit.
  usage: { used: number; limit: number | null; unit: string; resetsAt: number | null } | null;
  // Who directs this session's work. Null at the top or when not known.
  reportsTo: string | null;
  session: WorkSession | null;
  // Whether this agent takes text, and why not.
  messaging: Capability;
  // How many texts wait in the store for this agent. Absent: not reported.
  // The texts are the queued deliveries in messages and in history.
  textsWaiting?: number;
  // Those of them that the operator wrote on another computer of his. Only when there are any.
  textsFromOwn?: number;
  // How many waiting texts fail when the access of this agent is revoked: those for it
  // alone and those that it wrote. Only when there are any.
  textsEnding?: number;
  // In how many transfers of files that are not over this chat takes part, as the one that
  // asks and writes or as the one that reads. It stays on the list as long. Only when there are any.
  transfersOpen?: number;
  // How many texts of other agents this session did not take in time.
  // They failed. Counted since the session began.
  textsLapsed?: number;
  // Null: nothing is known now, because it is no chat that joined, or its
  // connection ended and the service forgot what it said.
  claims?: Claims | null;
  // Absent or null: how text reaches it is not reported.
  reach?: Reach | null;
  // Null: waking does not apply to this agent, for example a managed guest.
  wake?: WakeSetting | null;
  wakes?: Wakes;
  // Only for a Codex chat of this computer that can be woken by a program now.
  // fits: the chat says that it has the version of this program.
  wakeProgram?: Omit<CodexProgram, "version"> & { fits: boolean;
    // The one that would have come first for this chat, but is blocked.
    insteadOf?: string };
  // Only for Codex, the one client that is woken by the id of its chat. Another
  // agent with a running session names the same thread, or did before its
  // connection ended. The service wakes neither of them until the operator
  // revokes the access of one. Absent: nobody does, or it is not reported.
  wakeShared?: true;
};

// A connected client that has no working session yet. It has no role, tier
// or work until the operator grants a session.
export type Client = {
  id: string;
  // Absent: it is no chat, or has not said so yet. A guest is not reported here.
  kind?: Exclude<AgentKind, "guest">;
  machine: string | null;
  fingerprint: string;
  connectedAt: number | null;
  // The operator kept the last session of this chat, or of one with its name, on this
  // computer. A new session is kept as well unless he says otherwise.
  keptBefore?: true;
  // The operator had paused this chat, and its last session ended since, but not because he
  // revoked it. A new one that he starts is not paused.
  pausedBefore?: true;
  // Null: it is connected, but said nothing about itself.
  claims?: Claims | null;
};

export type Machine = {
  id: string;
  name: string;
  platform: "macOS" | "Windows" | "Linux" | null;
  // This machine runs the workspace service.
  host: boolean;
  discovered: boolean;
  trust: "unpaired" | "paired" | "changed" | "revoked";
  connected: boolean | null;
  route: string | null;
  lastContact: number | null;
  // Short public fingerprints, for comparing two displays. Never a secret.
  fingerprint: string | null;
  presentedFingerprint: string | null;
  // Another key was presented for this machine and the operator has not
  // settled it yet. Kept while the trusted link works. Never blocks work.
  // fingerprint is the other key's, which a decision must name.
  identityWarning: { fingerprint: string; attempts: number; firstAt: number; lastAt: number } | null;
  // Whether this paired machine is the operator's own computer as well. Absent for
  // the machine of the service. here: he marked it here, also while this computer is
  // closed to others and the mark allows nothing. there: it says over the
  // link of now that he marked this one there. That alone allows nothing. Null: it
  // said nothing, or it is not linked. counts: both hold now. Only then does
  // anything cross that needs it. agreed: both were seen, and neither was taken back
  // as far as this service knows. It stays so while that machine is not linked.
  // tasks: whether its chats can take tasks of this one. false: an older AgentRelay is
  // there, which takes none. Absent: that computer has not confirmed both marks yet.
  // differing: only while the approval of its key is lost. Chats for which the operator had
  // set something stricter than what held when it was lost. version is another one after
  // each change of the list and each loss. See currentSettings of the device intent.
  own?: { here: boolean; there: boolean | null; counts: boolean; agreed: boolean; tasks?: boolean; differing?: { version: string; chats: DifferingSetting[] } };
};
// before: what was kept from an earlier working session of this chat. now: what its working
// session had when the approval was lost.
export type DifferingSetting = { name: string | null; before: { tierA: boolean; paused: boolean }; now: { tier: Tier; paused: boolean } };

export type TaskView = {
  id: string;
  version: number;
  revision: number;
  // Set while an attempt may have effects. Can differ from revision.
  activeRevision: number | null;
  title: string;
  instruction: string;
  // The competing instruction while hold is "conflict".
  alternative: string | null;
  work: Work;
  phase: Phase;
  hold: Hold | null;
  owner: string | null;
  origin: string | null;
  progress: number | null;
  repository: string | null;
  milestone: string | null;
  priority: 1 | 2 | 3 | null;
  requires: string[];
  resources: string[];
  check: "self" | "review" | "build" | "independent" | "human";
  report: string | null;
  // Why the last hold, failure or decision happened.
  evidence: string | null;
  pending: "assignment_approval" | "work_approval" | "human_check" |
    "profile_required" | "inactive_grant" | null;
  overdue: boolean;
  changedAt: number;
  // The strictest tiers that applied to an open task so far. It asks as these
  // say, also after a tier or limit was raised. work is null until it is sent.
  under: { assign: Tier; work: Tier | null } | null;
};

export type Approval = {
  id: string;
  taskId: string;
  taskVersion: number;
  revision: number;
  kind: "assignment" | "work" | "human_check";
  action: string;
  requester: string | null;
  target: string;
  scope: string[];
  tier: Tier;
  impact: string;
  requestedAt: number;
};

export type Address =
  | { kind: "agent"; id: string }
  | { kind: "role"; role: Role }
  | { kind: "group"; ids: string[] };
export type Delivery = {
  // "operator@" and the id of a machine: the operator at that other computer of
  // his, for the answer to a text that he wrote there.
  agent: string;
  // Delivered means received. Only accepted means the recipient took it on.
  state: "queued" | "delivered" | "acknowledged" | "accepted" | "failed" | "unsupported" | "unknown";
  reason: string | null;
};
export type Message = {
  id: string;
  // Agent id, or "operator" for the human.
  sender: string;
  kind: "instruction" | "message" | "coordination" | "correction";
  to: Address;
  text: string;
  at: number;
  taskId: string | null;
  replyTo: string | null;
  ackRequested: boolean;
  deliveries: Delivery[];
  // Only for a text of the operator that he wrote on another computer of his: the
  // id of that machine. This page did not send it.
  writtenOn?: string;
  // Only beside writtenOn, while it waits: its chat was woken for it already. Each message
  // passes a limit on wakes once, so this one wakes nobody any more while one is reached.
  hadWake?: true;
  // Only on a text of the operator that looks like it holds a secret, and that he
  // confirmed. Its text is not masked.
  secretConfirmed?: true;
};

// Whether a name could be read as that of the operator. No agent gets such a name.
// The page calls him “You” and “You, on” another computer, so no name starts with
// that word either. Accents, capitals, digits, signs, the common letters that look like
// Latin ones and characters that nobody sees do not hide it. The list is not complete.
const looksLike: Record<string, string> = { "0": "o", "3": "e", "4": "a", "7": "t", "@": "a",
  "\u043e": "o", "\u0440": "p", "\u0435": "e", "\u0430": "a", "\u0442": "t", "\u0433": "r",
  "\u00f8": "o", "\u1d0f": "o", "\u1d18": "p", "\u1d07": "e", "\u0280": "r", "\u1d00": "a", "\u1d1b": "t",
  "\u03bf": "o", "\u03c1": "p", "\u03b5": "e", "\u03b1": "a", "\u03c4": "t",
  "\u0443": "y", "\u028f": "y", "\u03c5": "u", "\u1d1c": "u",
  "\u03a5": "y", "\u03b3": "y", "\u0263": "y", "\u04af": "y", "\u04b1": "y", "\u057d": "u", "\u0585": "o" };
export function readsAsOperator(name: string) {
  // A capital can look like another letter than its small form, so it is asked first.
  const plain = [...name.normalize("NFKD").replace(/[\p{M}\p{C}\p{Default_Ignorable_Code_Point}]/gu, "")]
    .map(letter => looksLike[letter] ?? looksLike[letter.toLowerCase()] ?? letter.toLowerCase()).join("");
  return /^[^a-z]*y[^a-z]*o[^a-z]*u(?![a-z])/.test(plain) || plain.replace(/[^a-z]/g, "").includes("operator");
}

export type RouteRule = { from: Role; to: Role; tier: Tier };

// What the service tells the chats of one role about that role (AR12.9): what to do
// with a message. It gives no authority. The tier of the chat stays the ceiling. Only
// this page shows all three. A chat gets the one of its own role, and only from the
// service of the computer where it joined. shared/role-prompts.ts has the defaults and
// the check of a text, for the page and the service alike.
export type RolePrompt = {
  role: Role;
  // Increases with each change of anything in this row, and starts at 1. Both actions
  // name the one that the operator saw. policyVersion does not change with it.
  version: number;
  // In full, as a chat is told it. A chat with a running session hears of a change with
  // the next answer that it gets from status, inbox or wait, and not before.
  prompt: string;
  // This is the text that AgentRelay ships. It then follows an update of AgentRelay.
  promptIsDefault: boolean;
  // The short text that is repeated between two tellings of the prompt.
  reminder: string;
  reminderIsDefault: boolean;
  // The reminder goes with every so many messages that are handed to a chat since it was
  // last told the prompt or the reminder. 1: with every hand-over. Null: off.
  every: number | null;
};

// Sending files (AR7). Each path in this part is a field of its own that the service has
// cleaned with shownPath(). No summary, message or history entry holds one.
// Who may send from an approved folder. every: each chat that joined on this computer and
// has a running working session. named: at least one role or agent id.
export type FolderUsers = { kind: "every" } | { kind: "named"; roles: Role[]; agents: string[] };
export type ApprovedFolder = {
  id: string;
  // Increases with each change of users or secrets. An action names the one that the operator saw.
  version: number;
  path: string;
  users: FolderUsers;
  // Whether names and content are checked for secrets. On when it is added.
  secrets: boolean;
  // moved: the path does not lead to this folder itself any more. away: it is missing, closed
  // or cannot be read. Nothing is sent from it in both cases. Null: not looked at since the start.
  state: "works" | "moved" | "away" | null;
  lookedAt: number | null;
  addedAt: number;
  changedAt: number;
  usedAt: number | null;
};
// What the service found at a path that the operator typed. The second step names id and path.
export type FolderLook = {
  id: string;
  given: string;
  path: string;
  // Of the files that were counted. whole: false when there are more than that.
  files: number;
  bytes: number;
  whole: boolean;
  // Places in it that stay closed, relative to path, at most 20, and how many more there are.
  closed: string[];
  moreClosed: number;
  at: number;
};
export type TransferQuestion = {
  id: string;
  version: number;
  // allowed: the operator said yes and it has not started yet. It ends at ends.
  state: "asked" | "allowed";
  kind: TransferKind;
  // The real place of each named file or of the folder, those outside first. given: only
  // where the chat wrote another path. All of them are here, so more is 0. A wish with too many
  // to show is no question.
  // otherName: this file was named by itself and has one more name on the disk. AgentRelay cannot see where. Never for a folder.
  places: { path: string; given: string | null; outside: OutsideReason | null; bytes: number; modifiedAt: number; otherName?: true }[];
  more: number;
  // How many of all places no approved folder covers. tierA: a tier or role communication limit asks as well.
  outside: number;
  tierA: boolean;
  // Of everything that would be sent. leftOut: files that the system made for itself.
  files: number;
  bytes: number;
  modifiedAt: number | null;
  leftOut: number;
  // How many entries are left out and named, and whether a repository goes along. Absent: none.
  notSent?: number;
  git?: true;
  // Agent ids, the role that the sender had when it asked, and the machine of the reader.
  from: string;
  role: Role;
  to: string;
  machine: string;
  // The words of the chat, masked. Never a fact.
  reason: string | null;
  // The folder that can be approved with the yes, for that role, or why there is none.
  add: { path: string; files: number } | null;
  noAdd: AddBar | null;
  askedAt: number;
  ends: number;
  // The message that the chat names as the reason for its wish, when this chat was handed it.
  // Null: it named none, or one that it never got. sender: an agent id or "operator".
  askedBy?: { message: string; sender: string } | null;
};

// Receiving files, and the limit of transfers in a row (AR7). Only the page at the machine gets
// these: no remote browser, no chat, no other computer.
export type ReceivedView = ReceivedState & {
  // The place that would be made at the first switch-on. Null: one is chosen, or there is none to propose.
  proposed: string | null;
  // When the last test of the folder ended, and whether one runs.
  testedAt: number | null;
  testing: boolean;
  // What AgentRelay put there and still lies there, as of the last look. whole: false when there is more.
  // Null: nothing lies there, or nothing was weighed yet.
  holds: { transfers: number; bytes: number; oldest: number; whole: boolean } | null;
  // Came whole and has no final name, at most 50. name is a word of the other computer, cleaned.
  unnamed: { id: string; machine: string; name: string; files: number; bytes: number; at: number }[];
  // Names in the folder that AgentRelay does not know, cleaned, at most 20.
  strange: string[];
  look: ReceivedLook | null;
};
// What the service found at a path that may become the received folder. filled: something is in it.
export type ReceivedLook = { id: string; given: string; path: string; there: boolean; filled: boolean; cloud: boolean; near: NearCode[]; at: number };
// Whether this computer takes files from another one. One for each paired computer.
export type ReceivesFrom = {
  machine: string;
  on: boolean;
  changedAt: number | null;
  // Why it cannot be switched on now. Null: it can, or it is on.
  bar: "pairing" | "not_own" | "not_connected" | null;
};
// Transfers in a row without the operator, sent and received together.
export type TransferLimit = {
  limit: number;
  most: number;
  count: number;
  // Those that the limit stopped since it started again, oldest first, at most 50 for each place in where.
  stopped: StoppedTransfer[];
};
// Another number after each change of the record of transfers, and never because of progress alone. So
// the page knows when to read the record again. It says nothing of what is in it.
export type RecordVersion = number;
export type StoppedTransfer = {
  at: number;
  // Which computer reached its limit. there: machine is that one.
  where: "here" | "there";
  machine: string;
  // Null: only the other computer knows it.
  from: string | null;
  to: string | null;
  kind: TransferKind | null;
};

export type PastName = { id: string; name: string; machine?: string };
export type WorkspaceView = {
  id: string;
  name: string;
  // Increases with every visible change. Restarts with the service, so a
  // snapshot always replaces the view, whatever its version.
  version: number;
  // Increases when authority, tiers, routes or freeze change.
  policyVersion: number;
  mode: "preview" | "live";
  // Service clock when this view was handed out, never when it was cached.
  // Compare times with this, not with the browser clock.
  now: number;
  frozen: boolean;
  machines: Machine[];
  clients: Client[];
  agents: Agent[];
  // Open tasks up to a fixed limit, the newest closed ones and messages. A
  // service refuses new tasks at that limit. Row limits do not bound bytes,
  // so the service also leaves out the oldest closed tasks, then the oldest
  // messages, until the view fits one frame. It never leaves out an open task.
  tasks: TaskView[];
  approvals: Approval[];
  messages: Message[];
  // Names of agents that are not in agents any more, only of those that the tasks and
  // messages here name. A label and nothing else. Sent on once it was sent, like chains.
  // machine only when it was another one than that of the workspace.
  past?: PastName[];
  // How many older rows are left out. Show it. Read them through history.
  omitted: { tasks: number; messages: number };
  routes: RouteRule[];
  // Waking in the whole workspace. perHour is the start value for a new
  // session, mostPerHour the highest limit that the service accepts.
  waking?: { enabled: boolean; perHour: number; mostPerHour: number; total: WakeTotal;
    // While a limit is reached a chat still gets texts of agents when it looks at its
    // inbox, but only once in so many minutes. least and most: what is accepted.
    inboxHold: { minutes: number; least: number; most: number };
    // Paths of this computer. Absent: this service never starts Codex.
    codex?: CodexSearch };
  // Once a service has sent waking or chains it keeps sending them: a delta can
  // change a field of the view, but not take it away.
  // How many texts agents may write to each other in a row until the operator
  // takes part again, the highest limit accepted, and what ended there. perAgent:
  // how many texts one agent may write to agents without it, read or not, and as
  // many to the operator. copiesFull: agents that cannot write now, because the
  // orchestrator has too many unread copies. That ends when it reads them.
  chains?: { limit: number; mostLimit: number; perAgent?: number; mostPerAgent?: number; ended: EndedChain[];
    copiesFull?: Omit<EndedChain, "limit">[];
    // until: no chain is stopped before this time, because the operator said so.
    // null: the limit holds. mostHours: the longest that he can choose.
    unattended?: { until: number | null; mostHours: number } };
  // How many hours after it was written a text that still waits fails, and the
  // most that the service accepts. Sent on once it was sent, like chains.
  // waitingSince: when each text that waits on this machine was written, oldest
  // first, once for each reader, at most 500.
  textWait?: { hours: number; mostHours: number; waitingSince: number[] };
  // Other computers of the operator. Sent on once it was sent, like chains.
  // restarts: how often in an hour his messages from there may lift a limit here: let
  // the chains start again, or wake a chat past the limits on wakes. One message counts
  // once. Null: always. roomAt: when the next one can, or null while one can now. routes: the limits between roles that each of those
  // computers has. They count here only for texts between a chat of it and one of
  // this machine, together with the route here: one is enough, and of two the
  // stricter. Removing a route here does not close what one of these opens.
  own?: { restarts: number | null; mostRestarts: number; roomAt: number | null; routes: (RouteRule & { machine: string })[] };
  // One for each role, in the order of roles. Absent: this service has none. bounds: the
  // most characters of a prompt and of a reminder, and the highest value of every.
  rolePrompts?: { prompts: RolePrompt[]; bounds: { prompt: number; reminder: number; mostEvery: number } };
  // Approved folders, the last look at a folder that may become one, and the transfers that
  // wait for the operator or were allowed and have not started. Sent on once they were sent.
  // Absent: this service cannot send files.
  approvedFolders?: ApprovedFolder[];
  folderLook?: FolderLook | null;
  transferQuestions?: TransferQuestion[];
  // The received folder, from whom this computer takes files, and the limit of transfers. Sent on
  // once they were sent. Absent: this service cannot do it.
  received?: ReceivedView;
  receives?: ReceivesFrom[];
  transferLimit?: TransferLimit;
  recordVersion?: RecordVersion;
  // ASSUMED, no service sends these yet. Transfers that were offered and are not over, and those that
  // ended a short while ago. Progress alone changes neither recordVersion nor a version that an open dialog compares.
  transfers?: TransferProgress[];
  // Whether this service can store a working session without an end. Absent: it is an
  // older one, which cannot. Which chats may have one is another rule, see Agent.kind.
  noEnd?: Capability;
  // The Node and the checkout that the service runs from, for the setup steps.
  // Only this page gets them: no chat, no other machine, no history and no log.
  runsFrom?: { node: string; checkout: string };
  // An intent missing here is unavailable.
  capabilities: Partial<Record<IntentKind, Capability>>;
};

// Validated operator intents. No generic command string and no actor field.
// The service derives the actor from its session and rechecks every rule.
// It looks up the operation receipt first, before any version check.
// Task intents name the exact version that the operator saw. Authority intents
// name the policy version. Turning freeze on, turning pause on and revoke are
// protective. They only take authority away, so they are never refused as stale.
// The same holds for turning waking off, for one agent and for all.
type TaskTarget = { taskId: string; taskVersion: number };
type PolicyTarget = { policyVersion: number };
export type NewTask = {
  title: string;
  instruction: string;
  work: Work;
  repository: string | null;
  milestone: string | null;
  priority: 1 | 2 | 3 | null;
  requires: string[];
  resources: string[];
};
export type IntentBody =
  | ({ kind: "freeze"; enabled: boolean } & PolicyTarget)
  // note: optional for an approval. A rejection and a confirmed result are refused without one.
  | ({ kind: "decide"; approvalId: string; approved: boolean; note?: string } & TaskTarget & PolicyTarget)
  | { kind: "message"; to: Address; text: string; taskId: string | null;
      replyTo: string | null; ackRequested: boolean;
      // The operator was warned that this text looks like it holds a secret, and wants
      // to send exactly this one to exactly these agents, the ones that the page named.
      // No agent, guest or other computer has such a field.
      secretConfirmedFor?: string[] }
  | { kind: "create"; task: NewTask }
  | ({ kind: "deliver" } & TaskTarget)
  | ({ kind: "correct"; instruction: string } & TaskTarget)
  | ({ kind: "cancel" } & TaskTarget)
  | ({ kind: "interrupt" } & TaskTarget)
  | ({ kind: "verify"; evidence: string } & TaskTarget)
  | ({ kind: "resolve"; evidence: string } & TaskTarget)
  | ({ kind: "reconcile"; evidence: string;
      outcome: "no_effect" | "effect_observed" | "partial" | "stopped" } & TaskTarget)
  | ({ kind: "handoff"; target: string; evidence: string } & TaskTarget)
  | ({ kind: "retire"; outcome: "failed" | "superseded"; evidence: string } & TaskTarget)
  // Starts a session for a listed client. confirmed is required for tier C.
  // Without wake the service uses its start values. noEndConfirmed is required, here and
  // in session and tier, whenever tier C and a session without an end come together. It
  // is a second confirmation beside confirmed.
  | ({ kind: "grant"; clientId: string; name: string; role: Role; tier: Tier; confirmed: boolean;
      durationMs: SessionLength; wake?: WakeSetting; noEndConfirmed?: true;
      // Only for a chat of this machine: no other machine is told of it.
      keepHere?: boolean } & PolicyTarget)
  | ({ kind: "role"; agentId: string; role: Role; primary: boolean } & PolicyTarget)
  // Moves primary and only the listed, still unchanged tasks. All or nothing.
  | ({ kind: "replace"; agentId: string; replacementId: string; evidence: string;
      tasks: TaskTarget[] } & PolicyTarget)
  // confirmed is required when raising to C.
  | ({ kind: "tier"; agentId: string; tier: Tier; confirmed: boolean; noEndConfirmed?: true } & PolicyTarget)
  | ({ kind: "route"; from: Role; to: Role; tier: Tier | null } & PolicyTarget)
  | ({ kind: "pause"; agentId: string; paused: boolean } & PolicyTarget)
  // Sets the end to now plus duration, or takes it away. Keeps the agent id and its work, also
  // after expiry. Never happens on reconnect. confirmed is required to bring
  // back a tier C session that has expired.
  | ({ kind: "session"; agentId: string; confirmed: boolean;
      durationMs: SessionLength; noEndConfirmed?: true } & PolicyTarget)
  | ({ kind: "revoke"; agentId: string } & PolicyTarget)
  // Takes an old chat off the list by ending what holds it there. tasks: every open task
  // that it owns or directs, as the operator saw it. They close as superseded. failing:
  // how many waiting texts this will fail, as the page said it (textsEnding). Refused as
  // stale when a task is missing or changed, or when more texts would fail by now.
  // Refused as well while its session runs, while it is connected, while it holds a
  // primary place, while it takes part in a transfer that is not over, and while the outcome of a task is open. Nothing is deleted.
  | ({ kind: "remove"; agentId: string; tasks: TaskTarget[]; failing: number } & PolicyTarget)
  // Waking of one agent, and of the whole workspace.
  | ({ kind: "wake"; agentId: string } & WakeSetting & PolicyTarget)
  | ({ kind: "wake_all"; enabled: boolean } & PolicyTarget)
  // The most wakes in one hour for all agents of this workspace together.
  | ({ kind: "wake_total"; perHour: number } & PolicyTarget)
  // How long a chat at a limit waits between two looks that hand it texts.
  | ({ kind: "inbox_hold"; minutes: number } & PolicyTarget)
  // A folder where a chat worked keeps no Codex program from being started any more.
  | ({ kind: "forget_folder"; folder: string } & PolicyTarget)
  // The limit of a chain, and the step that lets ended chains go on. An operator
  // text to an agent and a resume of an agent or of everything do that too.
  | ({ kind: "chain"; limit: number } & PolicyTarget)
  | ({ kind: "chain_resume" } & PolicyTarget)
  // See own of the view. Null: without a limit.
  | ({ kind: "own_restarts"; perHour: number | null } & PolicyTarget)
  // Stops no chain for this many hours from now. null ends that at once.
  | ({ kind: "unattended"; hours: number | null } & PolicyTarget)
  // How many texts one agent may write to agents, and as many to the operator,
  // until the operator takes part.
  | ({ kind: "write_limit"; limit: number } & PolicyTarget)
  // How long a text may wait. failing: how many waiting texts this will fail, as
  // the page said it. The service refuses as stale when there are more by now.
  | ({ kind: "text_wait"; hours: number; failing: number } & PolicyTarget)
  // The role prompt of one role. Null restores the default. promptVersion is version of
  // the row that the operator saw. With another one now it is refused as stale. Refused
  // as invalid: too long, empty, a credential, or a control or format character, a mark
  // that turns the direction of text, or one that Unicode lets a program leave out.
  | ({ kind: "role_prompt"; role: Role; promptVersion: number; prompt: string | null } & PolicyTarget)
  // The reminder of one role and how often it is repeated, always both. A null reminder
  // restores its default text. A null every turns the reminder off.
  | ({ kind: "role_reminder"; role: Role; promptVersion: number; reminder: string | null; every: number | null } & PolicyTarget)
  // Approving a folder has two steps. The first looks at a path and shows in folderLook where it
  // leads. The second names that look and the real path that it showed. It is looked at again,
  // and refused when it leads elsewhere by now. The secret check of a new folder is on.
  | { kind: "folder_look"; path: string }
  | ({ kind: "folder_add"; lookId: string; path: string; users: FolderUsers } & PolicyTarget)
  | ({ kind: "folder_users"; folderId: string; folderVersion: number; users: FolderUsers } & PolicyTarget)
  // Turning the check on and removing a folder are never refused as stale.
  | ({ kind: "folder_secrets"; folderId: string; folderVersion: number; enabled: boolean } & PolicyTarget)
  | { kind: "folder_remove"; folderId: string }
  // The two answers to a transfer question. No other action answers one. add: the path of its
  // add field, to approve that folder too. Null: only this transfer, once.
  | ({ kind: "transfer_allow"; questionId: string; questionVersion: number; add: string | null } & PolicyTarget)
  // Never refused as stale, also after a yes that nothing has started on. silence: this chat
  // asks nothing more in its working session.
  | { kind: "transfer_refuse"; questionId: string; silence: boolean }
  // Ends one that was offered and is not over, on both computers. machine: the one that sends, because the
  // id counts only together with it. Only at the machine: no remote browser may send it.
  | { kind: "transfer_cancel"; machine: string; transferId: string }
  // Clears the record of transfers. What waits or runs stays, and no limit starts again.
  // Only at the machine: no remote browser may ever send it.
  | ({ kind: "record_clear" } & PolicyTarget)
  // All of these are only at the machine as well.
  // Whether this computer takes files from that one. path: the full path of the received folder
  // that he saw, which is refused as stale when it is another by now. Needed to switch on.
  // Switching off is never refused as stale.
  | ({ kind: "receive_from"; machineId: string; enabled: boolean; path: string | null } & PolicyTarget)
  // Another received folder has two steps, like approving one. filled: he saw that something is
  // in it. endRunning: transfers that run may be ended for it.
  | { kind: "received_look"; path: string }
  | ({ kind: "received_choose"; lookId: string; path: string; filled: boolean; endRunning: boolean } & PolicyTarget)
  // Tests the received folder again.
  | { kind: "received_check" }
  // The bytes that stay free on its drive.
  | ({ kind: "received_reserve"; bytes: number } & PolicyTarget)
  // A transfer that came whole and has no final name: tries that again, or deletes it.
  | ({ kind: "received_name"; partId: string } & PolicyTarget)
  | ({ kind: "received_delete"; partId: string } & PolicyTarget)
  // Looks at an approved folder again.
  | { kind: "folder_check"; folderId: string }
  // The count stays.
  | ({ kind: "transfer_limit"; limit: number } & PolicyTarget)
  // fingerprint is what the operator compared. Required to trust or accept.
  // warning names the identity warning that an accept_change answers: the
  // other key shown and when it was first seen. A decision made on an
  // older display is then refused as stale.
  // own marks a paired machine as the operator's own computer, and names the
  // approved fingerprint too. disown takes that back, which is never refused as
  // stale. The sessions of the chats of that machine end with it.
  // currentSettings is the version of own.differing that was on screen. It only goes with an
  // accept_change that approves the recorded key again. The settings of now then hold for
  // those chats. With another list by now it is refused as stale, and nothing changes. The
  // service reads the chats from its store. Absent: the stricter settings hold.
  | { kind: "device"; machineId: string; action: "trust" | "accept_change" | "revoke" | "forget" | "own" | "disown";
      fingerprint: string | null; warning?: { fingerprint: string; firstAt: number }; currentSettings?: string };
export type IntentKind = IntentBody["kind"];
export type Intent = {
  // Reuse only to retry the identical intent.
  operationId: string;
  // The view the operator acted on. Recorded for the audit trail only. The
  // target versions decide, so a restart can never block a freeze.
  expectedVersion: number;
} & IntentBody;

export type DenialCode =
  | "invalid" | "stale" | "frozen" | "forbidden" | "held" | "terminal" | "approval_required"
  | "confirmation_required" | "conflict" | "capacity" | "resource_busy" | "prerequisite"
  | "unavailable" | "unknown_target" | "expired" | "op_conflict" | "failed";

// Report success only for "confirmed". "unknown" means no answer arrived:
// inspect current state, then retry only with the same operationId.
export type Outcome =
  | { status: "confirmed"; duplicate: boolean; version: number; summary: string }
  | { status: "denied"; code: DenialCode; message: string }
  | { status: "unknown"; message: string };

export type HistoryEntry = {
  id: string;
  at: number;
  // Agent id, "operator" or "service".
  actor: string;
  category: "task" | "authority" | "message" | "device";
  action: string;
  // Full message text for category message.
  summary: string;
  taskId: string | null;
  revision: number | null;
  taskVersion: number | null;
  evidence: string | null;
  // Per-recipient results. Null for entries that are not messages.
  deliveries: Delivery[] | null;
  // Only for a message. See Message.
  writtenOn?: string;
  // Decisions, conflicts, failures and handoffs. Routine progress is false.
  important: boolean;
};
export type HistoryQuery = {
  search?: string;
  taskId?: string;
  importantOnly?: boolean;
  cursor?: string;
  // 1 to 50, default 20.
  limit?: number;
};
// A filtered page can hold few entries or none and still have a next cursor,
// because one page reads a bounded part of the history. Only a null next means
// that nothing older is left.
// names: what the agents in these entries are called, because older ones are named nowhere
// in the view. Never with a machine, and not there when none of them has a name.
export type HistoryPage = { entries: HistoryEntry[]; next: string | null; names?: PastName[] };

export type Connection =
  // signingIn while a link from the terminal is being exchanged.
  | { state: "connecting"; signingIn?: true }
  | { state: "online" }
  // tabs: the service answers, but gives this tab no live connection.
  // view: it answers, but cannot send its view. Without a cause it is silent.
  | { state: "reconnecting" | "offline"; reason: string; cause?: "tabs" | "view" }
  | { state: "error"; reason: string }
  // link: nobody signed in here yet, or the link was no longer good.
  | { state: "signed_out"; reason: string; cause?: "link" | "expired" | "operator" };

// The record of transfers for the page at the machine, as its two addresses give it.
export type TransferPages = { lines(query: TransferLineQuery): TransferLinePage; files(query: TransferFileQuery): TransferFilePage };

export interface WorkspaceSource {
  snapshot(): Promise<WorkspaceView>;
  subscribe(onChange: (snapshot: WorkspaceView) => void): () => void;
  watchConnection(onChange: (connection: Connection) => void): () => void;
  // Never rejects for a refused or lost action. See Outcome.
  submit(intent: Intent): Promise<Outcome>;
  history(query: HistoryQuery): Promise<HistoryPage>;
  // The record of transfers, newest first, and the files of one of them. Only the page at the
  // machine can ask. Absent: this source has none.
  transferRecord?(query: TransferLineQuery): Promise<TransferLinePage>;
  transferFiles?(query: TransferFileQuery): Promise<TransferFilePage>;
  close(): void;
}

// Shared by server and browser so availability always carries a reason. The
// kind may be untrusted input, so only an own entry of the view counts.
export function capability(view: WorkspaceView, kind: IntentKind): Capability {
  const listed = Object.hasOwn(view.capabilities, kind) ? view.capabilities[kind] : undefined;
  return listed ?? { available: false, reason: "This workspace service does not support that action." };
}
