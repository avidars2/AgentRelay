// The story of a fictional studio as data. fixtures.ts replays these events
// through the preview rules, so versions, holds and approvals always agree.
import type { Agent, Capability, Claims, Delivery, IntentKind, Machine, NewTask, Role, Scenario, RouteRule, Tier, Message, WorkspaceView } from "../contracts";
import { requiredCheck } from "./rules";
import type { Op } from "./tasks";

export const seedTime = Date.UTC(2026, 8, 14, 8, 30);
const minute = 60_000;

type Extra = { target?: string; progress?: number; outcome?: "no_effect" | "effect_observed" | "partial" | "stopped" };
type Sent = { task?: string; ack?: true; answers?: string; got?: Record<string, Delivery["state"]>;
  // The other computer of the operator that he wrote it on.
  on?: string };
// The first number is always minutes before the seeded time.
export type Event =
  | [ago: number, actor: string, op: "create" | Op, task: string, text?: string, extra?: Extra]
  | [ago: number, sender: string, op: "say", kind: Message["kind"], to: string, text: string, sent?: Sent]
  | [ago: number, actor: "operator", op: "primary", agent: string, role: Role]
  | [ago: number, actor: "operator", op: "tier", agent: string, tier: Tier]
  | [ago: number, actor: "operator", op: "freeze" | "resume"]
  | [ago: number, actor: "service", op: "wake", agent: string, outcome: "read" | "unread"]
  | [ago: number, actor: "service", op: "offline", machine: string];

export type Story = {
  // Tasks of the shared list that this scenario leaves out.
  without?: string[];
  // Tasks planned this morning instead of yesterday.
  recent?: string[];
  events: Event[];
  // Reported facts at the end of the story.
  agents?: Record<string, Partial<Agent>>;
  machines?: Record<string, Partial<Machine>>;
  extraMachine: Machine;
  client: string;
  // Its machine, where that is not the Design PC.
  clientOn?: string;
  // What the waiting client says about itself.
  claims?: Claims;
  // Marks: here, and what other computers say. Sessions that waiting chats of
  // others have at home. Agents here that no other computer is told of.
  own?: { settings: NonNullable<WorkspaceView["own"]>; here: string[]; marked: string[]; kept: string[] };
  homes?: Record<string, { name: string; role: Role; tier: Tier; leftMs: number }>;
  // Set when chats have joined through a connector.
  joined?: Required<Pick<WorkspaceView, "waking" | "chains" | "textWait">>;
  // What the chats that joined say about themselves, and which thread of Codex.
  // They joined on the computer that runs the workspace.
  chats?: Record<string, Claims & { perHour?: number; thread?: string }>;
  // Chats that joined on another paired computer and have a session here too.
  away?: Record<string, Claims & { machine: string; unlisted?: true }>;
  // Added to the routes that every scenario has.
  routes?: RouteRule[];
  // Whether this computer has approved folders and a transfer question.
  files?: true;
  // Transfers in every state, and a record of older ones.
  transfers?: true;
  unavailable?: Partial<Record<IntentKind, Capability>>;
};

const sameChat = { client: "codex", version: "0.180.0", folder: "/work/website", wake: "codex", thread: "website" } as const;
// The start values of the service. What is spent is counted from the events.
const waking: NonNullable<WorkspaceView["waking"]> = { enabled: true, perHour: 30, mostPerHour: 120, total: { perHour: 100, most: 600, lastHour: 0, roomAt: null },
  inboxHold: { minutes: 10, least: 5, most: 60 },
  codex: { refused: [], folders: [{ folder: "/work/old-tools", here: false, chats: [{ id: "fern", name: "Fern" }] }],
    programs: [{ program: "/work/old-tools/bin/codex", from: "path", version: "0.179.0", blockedBy: ["/work/old-tools"] },
    { program: "/Users/operator/.vscode/extensions/openai.chatgpt-26.1218.1-darwin-arm64/bin/macos-aarch64/codex", from: "vscode", version: "0.180.0" }] } };
const joinedOnly: Capability = { available: false, reason: "No chat of this workspace has joined through a connector." };
export const noChats = { wake: joinedOnly, wake_all: joinedOnly, wake_total: joinedOnly, inbox_hold: joinedOnly, forget_folder: joinedOnly, chain: joinedOnly, chain_resume: joinedOnly, unattended: joinedOnly, write_limit: joinedOnly, text_wait: joinedOnly,
  own_restarts: { available: false, reason: "Other computers of yours are not connected to this workspace service." } as Capability };

const machine = (id: string, name: string, platform: Machine["platform"], fingerprint: string): Machine => ({
  id, name, platform, host: false, discovered: true, trust: "paired", connected: true, route: "Local network",
  lastContact: seedTime - 20_000, fingerprint, presentedFingerprint: null, identityWarning: null
});
export const machines: Machine[] = [
  { ...machine("studio", "Studio Mac", "macOS", "7c1e-40ab-95d2"), host: true, route: "This machine", lastContact: seedTime },
  machine("mobile", "Build laptop", "Windows", "b83f-1d06-ce47"),
  machine("remote", "Design PC", "Windows", "2fa9-88c0-5b13")
];
const bench: Machine = { ...machine("bench", "Test bench", "Linux", ""), trust: "unpaired", connected: false, route: null,
  fingerprint: null, presentedFingerprint: "e410-6a7b-03fd" };
const renderBox: Machine = { ...machine("render", "Render box", "Linux", "91d4-c3e8-7f20"), trust: "changed", connected: false,
  route: null, lastContact: seedTime - 2_900 * minute, presentedFingerprint: "5b07-fe19-d6a2",
  identityWarning: { fingerprint: "5b07-fe19-d6a2", attempts: 3, firstAt: seedTime - 190 * minute, lastAt: seedTime - 12 * minute } };
const loaner: Machine = { ...machine("loaner", "Loaner laptop", "macOS", "0dd6-7e52-a18c"), discovered: false, trust: "revoked",
  connected: false, route: null, lastContact: seedTime - 8_600 * minute };

const agent = (id: string, name: string, machine: string, role: Role, tier: Tier, provider: string | null, model: string | null,
  usage: Agent["usage"], reportsTo: string | null, minutesLeft: number): Agent => ({
  id, name, machine, role, primary: false, tier, state: "waiting", provider, model, usage, reportsTo,
  session: { expires: seedTime + minutesLeft * minute, paused: false }, messaging: { available: true }
});
const usage = (used: number, limit: number | null, unit: string, hoursLeft: number | null): Agent["usage"] =>
  ({ used, limit, unit, resetsAt: hoursLeft === null ? null : seedTime + hoursLeft * 60 * minute });
const share = (used: number) => usage(used, 100, "% of the weekly quota", 52);

// Rowan and Sable are primary at first. The story hands over to Iris and Flint.
export const agents: Agent[] = [
  agent("iris", "Iris", "studio", "orchestrator", "B", "Claude", null, share(41), null, 340),
  { ...agent("rowan", "Rowan", "remote", "orchestrator", "B", "Codex", "gpt-6.3", null, "iris", 210), primary: true },
  agent("flint", "Flint", "mobile", "builder", "B", "Gemini", "gemini-4-neon-high", share(58), "iris", 265),
  { ...agent("sable", "Sable", "studio", "builder", "B", "Codex", "gpt-6.3", usage(212, null, "requests", null), "flint", 95), primary: true },
  agent("moss", "Moss", "remote", "builder", "A", "Gemini", "gemini-4-neon-high", share(23), "rowan", 74),
  { ...agent("wren", "Wren", "studio", "reviewer", "B", "Claude", null, null, "iris", 180), primary: true },
  { ...agent("heron", "Heron", "mobile", "reviewer", "B", null, null, null, "wren", 118),
    messaging: { available: false, reason: "This client can report work but cannot receive messages." } }
];

const game = "example-game", tools = "map-tools", site = "website";
const playtest = "Canyon playtest", refresh = "Website refresh";
const task = (title: string, instruction: string, work: NewTask["work"], repository: string, milestone: string | null,
  priority: NewTask["priority"], requires: string[] = [], resources: string[] = []): NewTask =>
  ({ title, instruction, work, repository, milestone, priority, requires, resources });
export const tasks: Record<string, NewTask> = {
  "launch-page": task("Write the canyon launch page", "Describe the canyon map in two short sections. Use the approved screenshots.",
    "documentation", site, refresh, 2, [], ["launch-page-text"]),
  "site-publish": task("Publish the launch page", "Publish the approved launch page to the studio website.",
    "deploy", site, refresh, 1, ["launch-page"], ["website-live"]),
  "press-kit": task("Collect the press kit images", "Choose eight canyon images and write one caption for each.",
    "documentation", site, refresh, 3),
  "canyon-terrain": task("Shape the canyon terrain", "Finish the river bend and the two cliff paths.",
    "edit", game, playtest, 1, [], ["canyon-mesh"]),
  "canyon-lights": task("Bake the canyon lighting", "Bake morning light for the canyon at medium quality.",
    "build", game, playtest, 2, ["canyon-terrain"], ["light-cache"]),
  "old-minimap": task("Try a round minimap", "Make a quick round version of the minimap.", "edit", game, null, 3),
  "demo-1": task("Package the canyon map", "Package the canyon map from the merged revision with compressed textures.",
    "build", game, playtest, 1, ["canyon-terrain"], ["canyon-map", "package-cache"]),
  "load-stall": task("Find the cause of the loading stall", "Measure the five second stall when the canyon loads. Do not change files.",
    "research", game, playtest, 2),
  "save-review": task("Review who can read save files", "Check the save folder permissions on both platforms.",
    "security", game, playtest, 2, [], ["save-code"]),
  "playtest-upload": task("Upload the playtest build", "Send the checked package to the private playtest channel.",
    "upload", game, playtest, 2, ["demo-1"], ["playtest-channel"]),
  "compass-icons": task("Redraw the compass icons", "Make the four compass icons readable at 24 pixels.", "edit", game, null, 3),
  "seam-fix": task("Fix tile seams in the map exporter", "Remove the one pixel gap between exported tiles. Add a test.",
    "edit", tools, playtest, 1, [], ["exporter-code"]),
  "seam-merge": task("Merge the seam fix", "Merge the checked exporter fix to the main branch.",
    "merge", tools, playtest, 1, ["seam-fix"], ["map-tools-main"]),
  "export-guide": task("Explain the export options", "Write one paragraph and one example for each option.",
    "documentation", tools, null, 3),
  "canyon-parts": task("Package the canyon in two parts", "Split the canyon at the river, then package both parts.",
    "build", game, playtest, 1, ["canyon-terrain"], ["canyon-map", "package-cache"])
};

const originOf = (id: string) => tasks[id]!.repository === site ? "rowan" : "iris";
const checkerOf = (id: string, owner: string) =>
  ({ self: owner, review: originOf(id), build: originOf(id), independent: "wren", human: "operator" })[requiredCheck(tasks[id]!.work)];

// Times per action of one task. Who acts follows from the action.
function work(id: string, owner: string, times: Partial<Record<Op, number>>, texts: Partial<Record<Op, string>> = {},
  progress?: number): Event[] {
  return (Object.entries(times) as [Op, number][]).map(([op, ago]) => [ago,
    op === "deliver" ? originOf(id) : op === "approve" || op === "cancel" || op === "supersede" ? "operator"
      : op === "verify" ? checkerOf(id, owner) : owner,
    op, id, texts[op], op === "progress" ? { progress } : undefined]);
}

export const sharedEvents: Event[] = [
  [1_500, "rowan", "create", "launch-page"],
  [1_498, "rowan", "create", "site-publish"],
  [1_496, "rowan", "create", "press-kit"],
  [1_490, "operator", "primary", "iris", "orchestrator"],
  [1_484, "iris", "create", "canyon-terrain"],
  [1_482, "iris", "create", "canyon-lights"],
  [1_480, "iris", "create", "old-minimap"],
  ...work("canyon-terrain", "sable", { deliver: 1_470, accept: 1_468, start: 1_460, report: 1_260, verify: 1_250 }, {
    report: "Both cliff paths are walkable. The terrain test passed.", verify: "Walked both paths in the test level." }),
  ...work("launch-page", "sable", { deliver: 1_240, accept: 1_236 }),
  ...work("canyon-lights", "sable", { deliver: 1_234, accept: 1_232 }),
  [1_220, "operator", "supersede", "old-minimap", "The square minimap tested better."],
  [1_210, "operator", "primary", "flint", "builder"],
  [1_200, "iris", "create", "demo-1"],
  [1_199, "iris", "create", "load-stall"],
  [1_198, "iris", "create", "save-review"],
  [1_197, "iris", "create", "playtest-upload"],
  [1_196, "iris", "create", "compass-icons"],
  [1_195, "iris", "create", "seam-fix"],
  [1_194, "iris", "create", "seam-merge"],
  [1_193, "iris", "create", "export-guide"],
  [1_205, "operator", "say", "instruction", "@builder", "The canyon playtest comes first. Leave the website for later.",
    { ack: true, got: { flint: "accepted" } }],
  [1_190, "iris", "say", "coordination", "rowan+wren", "I direct the game work. Rowan keeps the website. Wren reviews security.",
    { ack: true, got: { rowan: "acknowledged", wren: "delivered" } }],
  [1_180, "rowan", "say", "message", "heron", "Can you read the launch page when it is ready?", { task: "launch-page" }],
  [1_170, "moss", "say", "message", "sable+wren", "The new cliff textures are in the shared folder.",
    { got: { sable: "delivered", wren: "failed" } }]
];

const seamFixed = (offset: number) => work("seam-fix", "flint",
  { deliver: offset, accept: offset - 2, start: offset - 5, report: offset - 48, verify: offset - 55 },
  { report: "Tiles now meet at every zoom level. 14 tests passed.", verify: "Compared 40 exported tiles. No gaps." });
const checkMap = (ago: number): Event => [ago, "iris", "say", "instruction", "flint",
  "Package the merged revision, not your local copy.", { task: "demo-1", ack: true, got: { flint: "accepted" } }];

const normalDay: Story = {
  extraMachine: bench, client: "client-aspen", recent: ["save-review", "playtest-upload", "compass-icons"],
  events: [
    ...seamFixed(400),
    ...work("seam-merge", "flint", { deliver: 90, accept: 88 }),
    ...work("demo-1", "flint", { deliver: 82, accept: 80, start: 74, progress: 6 }, { progress: "Textures are compressed. Packing audio." }, 62),
    ...work("canyon-lights", "sable", { start: 110, report: 16 }, { report: "Lighting is baked. No dark seams near the river." }),
    ...work("load-stall", "flint", { deliver: 70, accept: 68 }),
    [62, "operator", "handoff", "load-stall", "Flint is busy with the package.", { target: "moss" }],
    ...work("load-stall", "moss", { acknowledge: 60, approve: 55, start: 53, progress: 9 }, { progress: "The stall happens while shaders load." }, 45),
    ...work("export-guide", "flint", { deliver: 30 }),
    [40, "operator", "cancel", "press-kit", "The old images are still good."],
    checkMap(79),
    [77, "flint", "say", "message", "iris", "Using the merged revision.", { task: "demo-1", answers: "iris", got: { iris: "acknowledged" } }],
    [20, "iris", "say", "correction", "sable", "Use medium quality, not high.", { task: "canyon-lights", ack: true, got: { sable: "accepted" } }],
    [4, "iris", "say", "coordination", "rowan", "The package should finish before noon.", { got: { rowan: "unknown" } }]
  ]
};

const startLimit = { restarts: 15, mostRestarts: 120, roomAt: null, routes: [] };
const pairedComputers: Story = {
  ...normalDay, client: "client-linden", own: { settings: startLimit, here: [], marked: [], kept: [] }, without: ["press-kit", "compass-icons", "export-guide", "old-minimap"],
  claims: { client: "codex", version: "0.180.0", folder: "website", wake: "none" },
  joined: { waking, textWait: { hours: 6, mostHours: 48, waitingSince: [] },
    chains: { limit: 50, mostLimit: 500, perAgent: 200, mostPerAgent: 2_000, unattended: { until: null, mostHours: 24 }, copiesFull: [], ended: [{ at: seedTime - 25 * minute,
      sender: "heron", to: { kind: "agent", id: "iris" }, replyTo: null, limit: "chain", reported: true }] } },
  routes: [{ from: "builder", to: "orchestrator", tier: "B" }, { from: "orchestrator", to: "reviewer", tier: "B" },
    { from: "reviewer", to: "orchestrator", tier: "B" }],
  chats: {
    iris: { client: "claude-code", version: "2.1.357", folder: "/work/example-game", wake: "claude-code" },
    rowan: { client: "claude-code", version: "2.1.357", folder: "/work/website", wake: "claude-code" },
    flint: { client: "antigravity", version: "1.6.4", folder: "/work/example-game", wake: "listen" },
    sable: { client: "codex", version: "0.180.0", folder: "/work/example-game", wake: "codex", thread: "game" },
    wren: { client: "claude-code", version: "2.1.357", folder: "/work/map-tools", wake: "claude-code" }
  },
  away: { heron: { machine: "mobile", client: "claude-code", version: "2.1.357", folder: "map-tools", wake: "none" },
    moss: { machine: "remote", client: "codex", version: "0.180.0", folder: "website", wake: "none", unlisted: true } },
  agents: { moss: { provider: null, model: null, usage: null } },
  events: [
    // No task goes to Moss, so Flint hands the loading stall to Sable here.
    ...normalDay.events.filter(event => event[3] !== "load-stall" || event[0] > 62),
    [62, "operator", "handoff", "load-stall", "Flint is busy with the package.", { target: "sable" }],
    ...work("load-stall", "sable", { acknowledge: 60, approve: 55, start: 53, progress: 9 }, { progress: "The stall happens while shaders load." }, 45),
    [31, "iris", "say", "message", "heron", "Can you read the exporter notes on your computer?", { got: { heron: "delivered" } }],
    [28, "heron", "say", "message", "iris", "I read them. The zoom levels are wrong in two places.",
      { answers: "iris", got: { iris: "delivered" } }],
    [28, "service", "wake", "iris", "read"]
  ]
};

// As the paired computers, but the Build laptop is the operator's own one and both sides
// are marked. Heron has its session there, with tier C. The Design PC says that it
// is marked there, and this computer has no mark for it. Flint is also the primary
// builder of the Build laptop.
const ownComputers: Story = {
  ...pairedComputers, files: true, client: "client-maple", without: pairedComputers.without?.filter(id => id !== "compass-icons"),
  own: { settings: { ...startLimit, routes: [{ machine: "mobile", from: "reviewer", to: "builder", tier: "B" }] },
    here: ["mobile"], marked: ["mobile", "remote"], kept: ["wren"] },
  homes: { "client-maple": { name: "Linden", role: "builder", tier: "B", leftMs: 200 * minute } },
  agents: { ...pairedComputers.agents, heron: { home: { tier: "C", paused: false } },
    // Without an end, which only a chat of an own computer can have.
    wren: { session: { expires: null, paused: false } },
    flint: { ...pairedComputers.agents?.flint, worksAt: [{ machine: "mobile", tasks: 2, running: 1, primary: true, paused: false }] } },
  events: [
    ...pairedComputers.events,
    // One that can be handed to the other computer.
    ...work("compass-icons", "flint", { deliver: 34, accept: 33 }),
    [22, "operator", "say", "instruction", "heron", "Write down which two zoom levels are wrong.", { got: { heron: "delivered" } }],
    [18, "operator", "say", "instruction", "iris", "Heron has the list of the zoom levels. Ask it for that.",
      { on: "mobile", got: { iris: "delivered" } }],
    [17, "service", "wake", "iris", "read"]
  ]
};

export const stories: Record<Scenario, Story> = {
  "Normal day": normalDay,
  "Overnight": {
    extraMachine: renderBox, client: "client-birch", without: ["press-kit", "compass-icons", "export-guide"],
    // The words of the service, in src/dashboard/devices/provider.ts.
    unavailable: { device: { available: false, reason: "The credential store of this computer did not answer. Unlock this computer, then restart AgentRelay to change trust." } },
    agents: {
      iris: { session: { expires: seedTime + 22 * minute, paused: false }, usage: share(77) },
      sable: { session: { expires: seedTime - 95 * minute, paused: false } },
      wren: { session: { expires: seedTime - 38 * minute, paused: false } },
      flint: { session: { expires: seedTime + 48 * minute, paused: false }, usage: share(83) }
    },
    // A locked store hides the key of this computer too.
    machines: { studio: { fingerprint: null }, remote: { connected: null, lastContact: seedTime - 190 * minute } },
    events: [
      ...seamFixed(720),
      ...work("seam-merge", "flint", { deliver: 660, accept: 658, approve: 650, start: 640, report: 610, verify: 600 },
        { approve: "The fix was checked.", report: "Merged without conflicts.", verify: "Main builds and all tests pass." }),
      ...work("canyon-lights", "sable", { start: 590, report: 400, verify: 392 },
        { report: "The bake took three hours. No dark seams.", verify: "Compared six light samples." }),
      [330, "operator", "freeze"],
      [318, "operator", "resume"],
      ...work("load-stall", "flint", { deliver: 310, accept: 308, start: 300, interrupt: 214 }, { interrupt: "The measuring tool stopped answering." }),
      ...work("save-review", "flint", { deliver: 290, accept: 288, start: 280, report: 150 },
        { report: "The save folder is private on both platforms. Notes are in the review file." }),
      ...work("demo-1", "flint", { deliver: 205, accept: 203, start: 196, report: 52 }, { report: "Package is ready, 1.8 GB. 22 checks passed." }),
      checkMap(202),
      [212, "flint", "say", "message", "iris", "The loading test stopped. I cannot tell if it wrote its log.",
        { task: "load-stall", got: { iris: "acknowledged" } }],
      [335, "operator", "say", "instruction", "@orchestrator", "Finish the package tonight. Do not publish anything.",
        { ack: true, got: { iris: "accepted" } }],
      [50, "iris", "say", "coordination", "moss", "Please test the package when you are back.", { task: "demo-1" }],
      [48, "iris", "say", "correction", "wren", "Review the save file notes, not the old draft.", { task: "save-review", got: { wren: "unknown" } }]
    ]
  },
  "Build failure": {
    extraMachine: bench, client: "client-cedar", recent: ["load-stall", "save-review", "seam-merge"], without: ["press-kit", "export-guide"],
    events: [
      [150, "iris", "create", "canyon-parts"],
      ...work("demo-1", "flint", { deliver: 190, accept: 188, start: 180, progress: 120, interrupt: 96 },
        { progress: "Textures are compressed.", interrupt: "Packaging stopped at the river tiles: out of memory after 24 minutes." }, 71),
      [84, "operator", "reconcile", "demo-1", "The output folder is empty. No package was written.", { outcome: "no_effect" }],
      [80, "operator", "fail", "demo-1", "Packaging ran out of memory twice at the river tiles. See the build log, line 4121."],
      [76, "iris", "block", "playtest-upload", "Waits for a canyon package. The last build failed."],
      [75, "iris", "block", "canyon-parts", "The river tiles must be smaller before another try."],
      ...work("canyon-lights", "sable", { start: 100, progress: 70, interrupt: 41 },
        { progress: "Half of the light map is baked.", interrupt: "The bake process closed. The light cache may be incomplete." }, 50),
      ...work("seam-fix", "flint", { deliver: 175, accept: 173, start: 72, report: 35 }, { report: "The gap is gone, but tiles are 30% larger." }),
      [28, "iris", "correct", "seam-fix", "Remove the gap without larger tiles. The package ran out of memory."],
      ...work("compass-icons", "flint", { deliver: 60, accept: 58 }),
      checkMap(187),
      [95, "flint", "say", "message", "iris+rowan", "The canyon package failed. Memory ran out at the river tiles.",
        { task: "demo-1", got: { iris: "acknowledged", rowan: "delivered" } }],
      [27, "iris", "say", "correction", "flint", "Keep the tiles small. See the new instruction.", { task: "seam-fix", ack: true, got: { flint: "acknowledged" } }],
      [25, "wren", "say", "message", "iris", "The log shows the same memory limit on both tries.", { task: "demo-1", got: { iris: "unknown" } }]
    ]
  },
  "Quota exhausted": {
    extraMachine: bench, client: "client-dogwood", recent: ["save-review", "playtest-upload", "export-guide"], without: ["press-kit"],
    agents: {
      flint: { usage: usage(100, 100, "% of the weekly quota", 31) }, sable: { usage: usage(400, 400, "requests", 3) },
      iris: { usage: share(94) }, moss: { usage: share(61) }
    },
    events: [
      ...seamFixed(500),
      ...work("seam-merge", "flint", { deliver: 200, accept: 198 }),
      ...work("demo-1", "flint", { deliver: 180, accept: 178, block: 66 },
        { block: "The weekly quota of Flint is used up. Packaging did not start." }),
      ...work("canyon-lights", "sable", { block: 58 }, { block: "The request quota of Sable is used up. It returns in three hours." }),
      ...work("load-stall", "flint", { deliver: 170, accept: 168 }),
      [64, "operator", "handoff", "load-stall", "Moss still has quota.", { target: "moss" }],
      ...work("load-stall", "moss", { acknowledge: 62, approve: 54, start: 52, progress: 12 }, { progress: "Two of five measurements are done." }, 40),
      ...work("compass-icons", "flint", { deliver: 45 }),
      checkMap(177),
      [65, "flint", "say", "message", "iris", "My quota is used up. I keep the package task until you decide.",
        { task: "demo-1", got: { iris: "acknowledged" } }],
      [57, "iris", "say", "coordination", "flint+sable+moss", "Only Moss has quota now. Do not start other work.",
        { ack: true, got: { moss: "accepted" } }],
      [50, "iris", "say", "correction", "moss", "Measure only the first load. It saves quota.", { task: "load-stall", got: { moss: "accepted" } }]
    ]
  },
  "Laptop offline": {
    extraMachine: bench, client: "client-elm", recent: ["load-stall", "save-review", "playtest-upload"], without: ["press-kit"],
    events: [
      ...seamFixed(480),
      ...work("seam-merge", "flint", { deliver: 140, accept: 138 }),
      ...work("demo-1", "flint", { deliver: 118, accept: 116, start: 108, progress: 44 }, { progress: "Textures are compressed. Packing audio." }, 62),
      ...work("compass-icons", "flint", { deliver: 100, accept: 98 }),
      ...work("canyon-lights", "sable", { start: 90, progress: 15 }, { progress: "Baking the north cliff." }, 30),
      ...work("export-guide", "flint", { deliver: 30 }),
      [38, "service", "offline", "mobile"],
      checkMap(115),
      [36, "iris", "say", "message", "flint", "Are you still packaging? The laptop stopped answering.", { task: "demo-1", ack: true }],
      [33, "operator", "say", "instruction", "flint+sable", "Do not start a second canyon package.",
        { task: "demo-1", ack: true, got: { sable: "acknowledged" } }],
      [31, "iris", "say", "correction", "flint", "After you return, check the output folder first.", { task: "demo-1" }],
      [29, "iris", "say", "coordination", "rowan+moss", "The laptop is offline. Do not take its tasks before the operator decides.",
        { got: { rowan: "acknowledged", moss: "accepted" } }]
    ]
  },
  "Approvals pending": {
    extraMachine: bench, client: "client-fir", recent: ["save-review", "playtest-upload"], without: ["export-guide", "compass-icons"],
    events: [
      ...seamFixed(620),
      ...work("launch-page", "sable", { start: 560, report: 480, verify: 470 },
        { report: "Both sections are written, 180 words.", verify: "Read it again and checked every name." }),
      ...work("site-publish", "flint", { deliver: 300, accept: 296, approve: 280, start: 270, report: 105 },
        { approve: "Publish to the live website.", report: "The page is live. Please open it and check the images." }),
      [100, "operator", "tier", "flint", "A"],
      [99, "operator", "tier", "rowan", "A"],
      ...work("seam-merge", "flint", { deliver: 92, accept: 90 }),
      ...work("demo-1", "flint", { deliver: 64, accept: 61 }),
      ...work("load-stall", "flint", { deliver: 50, accept: 48 }),
      [44, "operator", "handoff", "load-stall", "Moss knows the loading code.", { target: "moss" }],
      ...work("load-stall", "moss", { acknowledge: 42 }),
      checkMap(60),
      [59, "flint", "say", "message", "iris", "I need approval before I start the package.", { task: "demo-1", answers: "iris", got: { iris: "acknowledged" } }],
      [30, "iris", "say", "coordination", "rowan", "Several tasks wait for the operator. Do not send more.", { got: { rowan: "accepted" } }],
      [24, "rowan", "say", "correction", "flint", "Check the page on a phone too.", { task: "site-publish", ack: true, got: { flint: "acknowledged" } }]
    ]
  },
  "Conflicting instructions": {
    extraMachine: renderBox, client: "client-gorse", recent: ["playtest-upload", "compass-icons", "seam-merge"], without: ["press-kit", "export-guide"],
    agents: { rowan: { session: { expires: seedTime + 210 * minute, paused: true } } },
    events: [
      ...work("seam-fix", "flint", { deliver: 260, accept: 258 }),
      [130, "operator", "correct", "seam-fix", "Remove the gap and keep the old file names."],
      [128, "iris", "conflict", "seam-fix", "Rowan asked for new file names. The operator asked for the old ones.",
        { target: "Remove the gap and rename the files by map region." }],
      ...work("demo-1", "flint", { deliver: 88, accept: 86 }),
      [47, "flint", "conflict", "demo-1", "Iris asks for compressed textures. Rowan asks for full quality. Both cannot be true.",
        { target: "Package the canyon map with full quality textures for the press." }],
      ...work("canyon-lights", "sable", { start: 170, interrupt: 74 }, { interrupt: "Two light settings were sent. I stopped in the middle." }),
      [68, "operator", "reconcile", "canyon-lights", "The north side is baked. The south side is not.", { outcome: "partial" }],
      ...work("load-stall", "flint", { deliver: 160, accept: 158, start: 150, cancel: 34 }, { cancel: "The stall is gone in the new engine version." }),
      ...work("save-review", "flint", { deliver: 60 }),
      checkMap(85),
      [52, "rowan", "say", "message", "flint", "Please use full quality textures. The press needs them.",
        { task: "demo-1", got: { flint: "acknowledged" } }],
      [46, "flint", "say", "message", "iris+rowan", "Your texture instructions do not agree. I wait.",
        { task: "demo-1", got: { iris: "acknowledged", rowan: "delivered" } }],
      [32, "iris", "say", "coordination", "rowan", "Send texture requests to me, not to the builder.",
        { ack: true, answers: "flint", got: { rowan: "delivered" } }],
      [30, "iris", "say", "correction", "flint", "Keep the package on hold until the operator decides.", { task: "demo-1", got: { flint: "accepted" } }]
    ]
  },
  "Completed": {
    extraMachine: loaner, client: "client-hazel", without: ["press-kit", "compass-icons", "export-guide", "canyon-lights"],
    events: [
      ...seamFixed(700),
      ...work("seam-merge", "flint", { deliver: 630, accept: 628, approve: 620, start: 615, report: 590, verify: 580 },
        { approve: "The fix was checked.", report: "Merged without conflicts.", verify: "Main builds and all tests pass." }),
      [560, "operator", "cancel", "load-stall", "The merged fix also removed the stall."],
      ...work("save-review", "flint", { deliver: 540, accept: 538, start: 530, report: 450, verify: 420 },
        { report: "The save folder is private on both platforms.", verify: "Repeated the check on both platforms." }),
      ...work("demo-1", "flint", { deliver: 400, accept: 398, start: 390, report: 260, verify: 240 },
        { report: "Package is ready, 1.8 GB. 22 checks passed.", verify: "Played the packaged map from start to end." }),
      [200, "operator", "supersede", "playtest-upload", "Uploaded by hand to the private channel."],
      ...work("launch-page", "sable", { start: 380, report: 300, verify: 290 },
        { report: "Both sections are written, 180 words.", verify: "Read it again and checked every name." }),
      ...work("site-publish", "flint", { deliver: 180, accept: 178, approve: 170, start: 165, report: 130, verify: 60 },
        { approve: "Publish to the live website.", report: "The page is live.", verify: "Opened the page. Text and images are right." }),
      [238, "iris", "say", "coordination", "rowan", "The canyon map is packaged and checked.", { got: { rowan: "acknowledged" } }],
      [55, "operator", "say", "instruction", "flint+sable+moss", "The canyon playtest is ready. Thank you. No new work today.",
        { ack: true, got: { flint: "accepted", sable: "acknowledged", moss: "acknowledged" } }]
    ]
  },
  // The normal day, with five chats that joined on the Studio Mac. Iris is woken and reads. Flint
  // has had its two wakes of this hour. Sable is a Codex chat that left two wakes
  // unread. Rowan and Moss name one Codex thread, so neither of them is woken.
  "Joined chats": {
    ...normalDay, client: "client-juniper", clientOn: "studio", without: ["press-kit", "compass-icons", "export-guide", "old-minimap"],
    claims: { client: "antigravity", version: "1.6.4", folder: "/work/map-tools", wake: "listen" },
    own: { settings: startLimit, here: [], marked: [], kept: [] },
    joined: { waking, textWait: { hours: 2, mostHours: 48, waitingSince: [] },
      chains: { limit: 50, mostLimit: 500, perAgent: 200, mostPerAgent: 2_000, unattended: { until: null, mostHours: 24 }, ended: [], copiesFull: [] } },
    routes: [{ from: "builder", to: "orchestrator", tier: "B" }],
    chats: {
      iris: { client: "claude-code", version: "2.1.357", folder: "/work/example-game", wake: "claude-code" },
      flint: { client: "antigravity", version: "1.6.4", folder: "/work/example-game", wake: "listen", perHour: 2 },
      sable: { client: "codex", version: "0.180.0", folder: "/work/example-game", wake: "codex", thread: "game" },
      rowan: sameChat, moss: sameChat
    },
    agents: { sable: { textsLapsed: 2 }, moss: { provider: "Codex", model: "gpt-6.3" } },
    events: [
      // Its texts are its own: Sable has not looked since its wakes, so it cannot
      // have read the one of the normal day.
      ...normalDay.events.filter(event => event[2] !== "say"),
      [14, "sable", "say", "message", "iris", "The lighting is baked. The river has no dark seams.",
        { task: "canyon-lights", got: { iris: "acknowledged" } }],
      ...[840, 14].map((ago): Event => [ago, "service", "wake", "iris", "read"]),
      [700, "service", "wake", "iris", "unread"],
      ...[50, 35].map((ago): Event => [ago, "service", "wake", "flint", "read"]),
      ...[290, 175].map((ago): Event => [ago, "service", "wake", "sable", "unread"]),
      // Nobody has asked Moss to look, so this one is the first to become too old.
      [75, "iris", "say", "message", "moss", "Please compare the two exports when you are back."],
      [12, "iris", "say", "message", "sable", "Good. Which files did you change?", { task: "canyon-lights", answers: "sable" }],
      [6, "iris", "say", "message", "flint", "How long will the package still take?", { task: "demo-1" }]
    ]
  },
  // The normal day, with chats on three paired computers. Heron joined on the
  // Build laptop and has a session here. Moss joined on the Design PC, where its
  // session is over. The chat got a new one there, so it waits as a new client.
  "Paired computers": pairedComputers,
  "Your own computers": ownComputers,
  // The same, with files on their way in both directions.
  "Files on the way": { ...ownComputers, transfers: true }
};
