import { expect, test } from "vitest";
import { scenarios, type Agent, type Message, type Scenario, type TaskView, type WorkspaceView } from "../contracts";
import { fixture as seeded } from "../fixtures";
import { deriveAlerts } from "../features/notifications/alerts";
import { clock } from "../shared/format";
import { plainSent, stricterSent } from "../shared/remote-view";
import { compact } from "./model";

const minute = 60_000, day = 86_400_000;
const now = (view: WorkspaceView) => compact(view, { online: true, asOf: view.now, currentAt: view.now });
const old = (view: WorkspaceView, at: number | null) => compact(view, { online: false, asOf: at ?? view.now, currentAt: at });
const listed = (view: WorkspaceView) => now(view).items.map(({ kind, alert }) => [kind, alert.key]);
const task = (view: WorkspaceView, id: string) => view.tasks.find(item => item.id === id)!;
const agent = (view: WorkspaceView, id: string) => view.agents.find(item => item.id === id)!;
// The service always says which chains a limit has stopped. The scenarios without chats that joined do not.
const fixture = (scenario: Scenario): WorkspaceView => ({ chains: { limit: 50, mostLimit: 200, ended: [] }, ...seeded(scenario) });
// A day on which nothing waits.
const quiet = () => fixture("Completed");
const say = (view: WorkspaceView, sender: string, to: Message["to"], ago: number, extra: Partial<Message> = {}) => {
  view.messages.push({ id: `new-${view.messages.length}`, sender, kind: "message", to, text: `From ${sender}`, at: view.now - ago * minute, taskId: null, replyTo: null,
    ackRequested: false, deliveries: [], ...extra });
};
const you: Message["to"] = { kind: "agent", id: "operator" };
const senders = (view: WorkspaceView) => now(view).messages.shown.map(item => item.sender);

const expected: Record<Scenario, { heading: string | null; items: string[]; paused?: string[] }> = {
  "Normal day": { heading: "One decision waits for you", items: ["approval"] },
  "Overnight": { heading: "Three things need you", items: ["outcome", "session over", "identity"] },
  "Build failure": { heading: "Five things need you", items: ["outcome", "outcome", "failed", "hold", "hold"] },
  "Quota exhausted": { heading: "Three things need you", items: ["quota", "quota", "approval"] },
  "Laptop offline": { heading: "Three things need you", items: ["outcome", "machine away", "approval"] },
  "Approvals pending": { heading: "Five decisions wait for you", items: ["approval", "approval", "approval", "result check", "approval"] },
  "Conflicting instructions": { heading: "Five things need you", items: ["hold", "hold", "outcome", "outcome", "identity"], paused: ["rowan"] },
  "Completed": { heading: "Nothing needs you now.", items: [] },
  "Joined chats": { heading: "One decision waits for you", items: ["approval"] },
  "Paired computers": { heading: "One decision waits for you", items: ["approval"] },
  "Your own computers": { heading: "One decision waits for you", items: ["approval"] }
};

test.each(scenarios)("%s: what stands there, in which order and under which heading", scenario => {
  const view = fixture(scenario), made = now(view);
  expect(made.items.map(item => item.kind)).toEqual(expected[scenario].items);
  expect(made.heading?.text ?? null).toBe(expected[scenario].heading);
  expect(made.count).toBe(made.items.length);
  expect(made.paused.map(item => item.id)).toEqual(expected[scenario].paused ?? []);
  // The bell and the designs have the same causes in the same order.
  expect(made.items.map(item => item.alert)).toEqual(deriveAlerts(view));
  expect(made.frozen).toBeNull();
  // Both sets that a remote browser can get say the same.
  for (const set of [plainSent, stricterSent]) {
    const sent = now(set.view(view));
    expect(sent.items.map(item => item.alert.key)).toEqual(made.items.map(item => item.alert.key));
    expect([sent.heading, sent.limit, sent.count]).toEqual([made.heading, made.limit, made.count]);
  }
});

type Change = (view: WorkspaceView) => void;
const withTask = (change: Partial<TaskView>): Change => view => { Object.assign(task(view, "demo-1"), { activeRevision: null, evidence: null, changedAt: view.now - 5 * minute, ...change }); };
const working = (change: Partial<Agent>): Change => view => {
  withTask({ phase: "accepted", owner: "flint" })(view);
  Object.assign(agent(view, "flint"), change);
};
test.each<[string, string, string, Change]>([
  ["hold", "conflict:demo-1", "Conflicting instructions", withTask({ phase: "accepted", hold: "conflict" })],
  ["hold", "blocked:demo-1", "Blocked", withTask({ phase: "accepted", hold: "blocked", owner: null })],
  ["outcome", "uncertain:demo-1", "Partly done", withTask({ phase: "running", hold: "partial" })],
  ["outcome", "uncertain:demo-1", "Outcome unknown", withTask({ phase: "uncertain", activeRevision: 1 })],
  ["outcome", "uncertain:demo-1", "Earlier attempt not settled", withTask({ phase: "correction", revision: 2, activeRevision: 1 })],
  ["outcome", "stopping:demo-1", "Stop not confirmed", withTask({ phase: "cancelling", activeRevision: 1 })],
  ["failed", "failure:demo-1", "Failed", withTask({ phase: "failed" })],
  ["no profile", "profile:demo-1", "Profile needed", withTask({ phase: "created", owner: null, pending: "profile_required" })],
  ["session over", "session:flint", "Working session ended", view => working({ session: { expires: view.now - minute, paused: false } })(view)],
  ["no session", "session:flint", "No working session", working({ session: null })],
  ["not responding", "unresponsive:flint", "Not responding", working({ state: "unresponsive" })],
  ["quota", "quota:flint", "Quota used up", working({ usage: { used: 5, limit: 5, unit: "requests", resetsAt: null } })],
  ["machine away", "offline:mobile", "Offline", view => { working({})(view); view.machines.find(item => item.id === "mobile")!.connected = false; }],
  ["machine away", "offline:mobile", "Connection not known", view => { working({})(view); view.machines.find(item => item.id === "mobile")!.connected = null; }],
  ["not delivered", "delivery:lost", "Delivery failed", view => say(view, "operator", { kind: "agent", id: "flint" }, 5, { id: "lost", deliveries: [{ agent: "flint", state: "failed", reason: null }] })],
  ["not delivered", "delivery:lost", "Delivery not known", view => say(view, "operator", { kind: "agent", id: "flint" }, 5, { id: "lost", deliveries: [{ agent: "flint", state: "unknown", reason: null }] })]
])("one item %s for %s, “%s”", (kind, key, label, change) => {
  const view = quiet();
  for (const item of view.agents) item.session!.expires = view.now + day;
  change(view);
  expect(now(view).items).toEqual([{ kind, alert: expect.objectContaining({ key, label }) }]);
  expect(now(view)).toMatchObject({ count: 1, heading: { text: "One thing needs you" } });
});

test("approvals and result checks alone are decisions, and one other item makes them things", () => {
  const view = fixture("Approvals pending");
  expect(now(view).heading!.text).toBe("Five decisions wait for you");
  Object.assign(task(view, "canyon-terrain"), { phase: "failed", changedAt: view.now - minute });
  expect(now(view).heading!.text).toBe("Six things need you");
});

test("nothing waits: the sentence stands with its time, and says it only of a view of now", () => {
  const view = quiet();
  expect(now(view).heading).toEqual({ text: "Nothing needs you now.", asOf: `This is as of ${clock(view.now)}.` });
  expect(old(view, view.now - 30 * minute).heading).toEqual({ text: "Nothing needed you when this page last heard.", asOf: null });
  expect(old(view, null).heading!.text).toBe("Nothing needed you when this page last heard.");
});

test("old data is told in the past, with the time of the view", () => {
  const view = fixture("Overnight"), at = view.now - 30 * minute;
  expect(old(view, at).heading!.text).toBe(`Three things needed you at ${clock(at)}`);
  expect(old(view, null).heading!.text).toBe("Three things needed you when this page last heard");
  expect(old(fixture("Approvals pending"), at).heading!.text).toBe(`Five decisions waited for you at ${clock(at)}`);
  expect(old(fixture("Normal day"), at).heading!.text).toBe(`One decision waited for you at ${clock(at)}`);
});

test("without a connection the clock alone ends no working session and makes no failure old", () => {
  const view = quiet(), heard = view.now;
  working({ session: { expires: heard + 10 * minute, paused: false } })(view);
  Object.assign(task(view, "canyon-terrain"), { phase: "failed", changedAt: heard - day + minute });
  view.now += 60 * minute;
  expect(old(view, heard).items.map(item => item.alert.key)).toEqual(["failure:canyon-terrain"]);
  expect(old(view, heard).olderFailures).toEqual([]);
  // The same view with a connection, as a check of this test.
  expect(listed(view)).toEqual([["session over", "session:flint"]]);
  expect(now(view).olderFailures).toHaveLength(1);
});

test("a failure folds once it is older than a day, and does not count any more", () => {
  const view = quiet();
  const fail = (id: string, ago: number) => Object.assign(task(view, id), { phase: "failed", changedAt: view.now - ago });
  fail("demo-1", day);
  fail("canyon-terrain", day + 1);
  fail("launch-page", 9 * day);
  const made = now(view);
  expect(made.items.map(item => item.alert.key)).toEqual(["failure:demo-1"]);
  expect(made.olderFailures.map(item => item.key)).toEqual(["failure:canyon-terrain", "failure:launch-page"]);
  expect([made.count, made.heading!.text]).toEqual([1, "One thing needs you"]);
  fail("demo-1", 2 * day);
  expect(now(view)).toMatchObject({ count: 0, items: [], heading: { text: "Nothing needs you now." } });
  expect(now(view).olderFailures).toHaveLength(3);
});

test("a failure that folded stands in full again when the connection goes, as it was when the page last heard", () => {
  const view = quiet(), heard = view.now;
  Object.assign(task(view, "canyon-terrain"), { phase: "failed", changedAt: heard - day + 10 * minute });
  view.now = heard + 20 * minute;
  expect(now(view)).toMatchObject({ count: 0, heading: { text: "Nothing needs you now." }, olderFailures: [{ key: "failure:canyon-terrain" }] });
  // It was less than a day old then, and the heading speaks of that time.
  expect(old(view, heard)).toMatchObject({ count: 1, heading: { text: `One thing needed you at ${clock(heard)}` }, olderFailures: [] });
  // One that was older than a day already stays folded.
  Object.assign(task(view, "canyon-terrain"), { changedAt: heard - day - 1 });
  expect(old(view, heard)).toMatchObject({ count: 0, olderFailures: [{ key: "failure:canyon-terrain" }] });
});

test("a clock that went back folds nothing, and a failure from later than now stands in full", () => {
  const view = quiet();
  Object.assign(task(view, "canyon-terrain"), { phase: "failed", changedAt: view.now - day - minute });
  expect(now(view).olderFailures).toHaveLength(1);
  view.now -= 2 * minute;
  expect(now(view)).toMatchObject({ count: 1, olderFailures: [] });
  view.now -= 9 * day;
  expect(now(view)).toMatchObject({ count: 1, olderFailures: [] });
});

test("only failures fold: what waits for a decision stays, however old, and so does one without a time", () => {
  const view = fixture("Approvals pending");
  view.approvals[0]!.requestedAt = view.now - 9 * day;
  Object.assign(task(view, "canyon-terrain"), { phase: "uncertain", activeRevision: 1, changedAt: view.now - 9 * day });
  say(view, "operator", { kind: "agent", id: "flint" }, 9 * 24 * 60, { id: "lost", deliveries: [{ agent: "flint", state: "failed", reason: null }] });
  expect(now(view).count).toBe(7);
  expect(now(view).olderFailures).toEqual([]);
});

test("a freeze has its numbers, and says nothing of nothing", () => {
  const view = quiet();
  view.frozen = true;
  expect(now(view)).toMatchObject({ frozen: { inFlight: 0, held: 0 }, heading: null, count: 0 });
  const busy = fixture("Approvals pending");
  busy.frozen = true;
  expect(now(busy)).toMatchObject({ frozen: { inFlight: 1, held: 7 }, heading: { text: "Five decisions wait for you" }, count: 5 });
});

test("a limit that stopped messages stands there without counting, and takes the empty sentence away", () => {
  const view = quiet();
  expect(now(view).limit).toBeNull();
  view.waitingFromAfar = 2;
  expect(now(view)).toMatchObject({ limit: { ended: 0, waiting: 2 }, heading: null, count: 0 });
  view.waitingFromAfar = 0;
  view.chains = { limit: 50, mostLimit: 200, ended: [{ at: view.now, sender: "flint", to: { kind: "agent", id: "iris" }, replyTo: null }] };
  expect(now(view)).toMatchObject({ limit: { ended: 1, waiting: 0 }, heading: null, count: 0 });
  view.chains.ended = [];
  expect(now(view)).toMatchObject({ limit: null, heading: { text: "Nothing needs you now." } });
});

test("a number that is missing is not known and never none", () => {
  const view = quiet();
  for (const value of [undefined, null, -1, 1.5]) {
    if (value === undefined) delete view.waitingFromAfar;
    else view.waitingFromAfar = value;
    expect([value, now(view)]).toMatchObject([value, { limit: { ended: 0, waiting: null }, heading: null, count: 0 }]);
  }
  // The same for what a limit has stopped, also when no message waits.
  view.waitingFromAfar = 0;
  expect(now(view)).toMatchObject({ limit: null, heading: { text: "Nothing needs you now." } });
  delete view.chains;
  expect(now(view)).toMatchObject({ limit: { ended: null, waiting: 0 }, heading: null, count: 0 });
  view.waitingFromAfar = 3;
  expect(now(view)).toMatchObject({ limit: { ended: null, waiting: 3 }, heading: null, count: 0 });
  // This scenario has a stopped chain, and its service does not say how many messages wait.
  expect(now(fixture("Paired computers")).limit).toEqual({ ended: 1, waiting: null });
});

test("rows that the view leaves out are named", () => {
  const view = quiet();
  expect(now(view).leftOut).toBeNull();
  view.omitted = { tasks: 0, messages: 4 };
  expect(now(view).leftOut).toEqual({ tasks: 0, messages: 4 });
  view.omitted = { tasks: 2, messages: 0 };
  expect(now(view).leftOut).toEqual({ tasks: 2, messages: 0 });
});

test("the newest message of each agent stands there, at most three, and none of them counts", () => {
  const view = quiet();
  say(view, "iris", you, 50, { text: "First" });
  say(view, "iris", you, 20, { text: "Second" });
  say(view, "flint", { kind: "group", ids: ["iris", "operator"] }, 10);
  expect(senders(view)).toEqual(["flint", "iris"]);
  expect(now(view).messages.shown[1]!.text).toBe("Second");
  say(view, "sable", you, 30);
  say(view, "moss", you, 40);
  say(view, "wren", you, 45);
  expect(now(view)).toMatchObject({ count: 0, heading: { text: "Nothing needs you now." }, messages: { more: 2 } });
  expect(senders(view)).toEqual(["flint", "iris", "sable"]);
});

test("a message goes away once he has written to that agent, in whatever way it reached it", () => {
  const ways: [Message["to"], Message["deliveries"]][] = [
    [{ kind: "agent", id: "flint" }, []],
    [{ kind: "group", ids: ["iris", "flint"] }, []],
    [{ kind: "role", role: "builder" }, [{ agent: "flint", state: "delivered", reason: null }]]
  ];
  for (const [to, deliveries] of ways) {
    const view = quiet();
    expect(agent(view, "flint")).toMatchObject({ role: "builder", primary: true });
    say(view, "operator", to, 30, { deliveries });
    say(view, "flint", you, 20);
    // What he wrote before is no answer.
    expect(senders(view)).toEqual(["flint"]);
    say(view, "operator", { kind: "agent", id: "sable" }, 15);
    expect(senders(view)).toEqual(["flint"]);
    say(view, "operator", to, 10, { deliveries });
    expect(senders(view)).toEqual([]);
    // And the next one is new.
    say(view, "flint", you, 5);
    expect(senders(view)).toEqual(["flint"]);
  }
});

test("a message to a role that still waits answers the one who has the role now, and nobody who had it before", () => {
  const view = quiet(), role: Message["to"] = { kind: "role", role: "builder" };
  const former = view.agents.find(item => item.role === "builder" && !item.primary)!;
  say(view, "flint", you, 30);
  say(view, former.id, you, 20);
  // It leaves for whoever is primary then, whatever agent it names meanwhile.
  say(view, "operator", role, 10, { deliveries: [{ agent: former.id, state: "queued", reason: null }] });
  expect(senders(view)).toEqual([former.id, "flint"]);
  say(view, "operator", role, 5, { deliveries: [{ agent: "flint", state: "queued", reason: null }] });
  expect(senders(view)).toEqual([former.id]);
});

test("messages between agents, of the service and his own are not written to him", () => {
  const view = quiet();
  say(view, "flint", { kind: "agent", id: "iris" }, 5);
  say(view, "flint", { kind: "role", role: "orchestrator" }, 5, { deliveries: [{ agent: "iris", state: "delivered", reason: null }] });
  say(view, "service", you, 5);
  say(view, "operator", you, 5);
  expect(now(view).messages).toEqual({ shown: [], more: 0 });
});

test("two messages of the same moment stand in the order in which they came", () => {
  const view = quiet();
  say(view, "flint", you, 5);
  say(view, "operator", { kind: "agent", id: "flint" }, 5);
  expect(senders(view)).toEqual([]);
  say(view, "flint", you, 5);
  expect(senders(view)).toEqual(["flint"]);
});

test("only agents that he paused here and whose working session runs can be resumed", () => {
  const view = quiet();
  agent(view, "iris").session = { expires: null, paused: true };
  agent(view, "flint").session = { expires: view.now, paused: true };
  Object.assign(agent(view, "moss"), { home: { tier: "A", paused: true } });
  agent(view, "wren").session = null;
  expect(now(view).paused.map(item => item.id)).toEqual(["iris"]);
  expect(now(view)).toMatchObject({ count: 0, heading: { text: "Nothing needs you now." } });
});

test("the view that came in is not changed", () => {
  const view = fixture("Build failure"), before = structuredClone(view);
  now(view);
  old(view, view.now - day);
  expect(view).toEqual(before);
});
