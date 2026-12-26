import { expect, test } from "vitest";
import { scenarios, type Scenario, type WorkspaceView } from "../../contracts";
import { fixture } from "../../fixtures";
import { moment } from "../../shared/format";
import { alertKinds, deriveAlerts, deriveCompletions } from "./alerts";

const keys = (view: WorkspaceView) => deriveAlerts(view).map(alert => alert.key);
const task = (view: WorkspaceView, id: string) => view.tasks.find(item => item.id === id)!;
const agent = (view: WorkspaceView, id: string) => view.agents.find(item => item.id === id)!;

// The cause of every alert, most pressing first.
const expected: Record<Scenario, string[]> = {
  "Normal day": ["approval:seam-merge:work:1"],
  "Overnight": ["uncertain:load-stall", "session:sable", "identity:render"],
  "Build failure": ["uncertain:seam-fix", "uncertain:canyon-lights", "failure:demo-1", "blocked:canyon-parts", "blocked:playtest-upload"],
  "Quota exhausted": ["quota:flint", "quota:sable", "approval:seam-merge:work:1"],
  "Laptop offline": ["uncertain:demo-1", "offline:mobile", "approval:seam-merge:work:1"],
  "Approvals pending": ["approval:load-stall:work:1", "approval:demo-1:work:1", "approval:seam-merge:work:1",
    "approval:site-publish:human_check:1", "approval:press-kit:assignment:1"],
  "Conflicting instructions": ["conflict:demo-1", "conflict:seam-fix", "uncertain:canyon-lights",
    "stopping:load-stall", "identity:render"],
  "Completed": [],
  "Joined chats": ["approval:seam-merge:work:1"],
  "Paired computers": ["approval:seam-merge:work:1"],
  "Your own computers": ["unnamed:part-tools", "question:question-maps", "question:question-notes", "question:question-river", "approval:seam-merge:work:1"],
  "Files on the way": ["transfer:mobile way-failed", "question:question-maps", "question:question-notes", "question:question-river", "approval:seam-merge:work:1"]
};

test.each(scenarios)("%s raises one alert for each cause, most pressing first", scenario => {
  const view = fixture(scenario);
  const alerts = deriveAlerts(view);
  expect(alerts.map(alert => alert.key)).toEqual(expected[scenario]);
  expect(new Set(alerts.map(alert => alert.key)).size).toBe(alerts.length);
  const ranks = alerts.map(alert => alertKinds.indexOf(alert.kind));
  expect(ranks).toEqual(ranks.toSorted((a, b) => a - b));
  for (const alert of alerts) {
    expect(alert.urgent).toBe(["conflict", "uncertain", "failure", "interrupted"].includes(alert.kind));
    // Every alert leads to something that this view really has.
    const { section, selection } = alert.target;
    if (section === "Tasks") expect(view.tasks.map(item => item.id)).toContain(selection.task);
    if (section === "Agents") expect(view.agents.map(item => item.id)).toContain(selection.agent);
    if (section === "Machines") expect(view.machines.map(item => item.id)).toContain(selection.machine);
    if (section === "Approvals") expect([...view.approvals, ...view.transferQuestions ?? []].map(item => item.id)).toContain(selection.approval ?? selection.question);
    // Times come from the view, so they are never later than its clock.
    if (alert.at !== null) expect(alert.at).toBeLessThanOrEqual(view.now);
  }
});

test("finished work is listed quietly and is never an alert", () => {
  for (const scenario of scenarios) {
    const view = fixture(scenario);
    const done = view.tasks.filter(item => item.phase === "completed").map(item => item.id);
    expect(deriveCompletions(view).map(item => item.target.selection.task).toSorted()).toEqual(done.toSorted());
    for (const alert of deriveAlerts(view)) expect(done).not.toContain(alert.target.selection.task);
  }
  const finished = deriveCompletions(fixture("Completed"));
  expect(finished.length).toBeGreaterThan(3);
  expect(finished.map(item => item.at)).toEqual(finished.map(item => item.at).toSorted((a, b) => b - a));
});

test("a later view of the same causes gives the same alerts", () => {
  for (const scenario of scenarios) {
    const view = fixture(scenario);
    const later = structuredClone(view);
    later.version += 3;
    later.now += 240_000;
    // Another window touched every task. Approval ids follow the task version.
    for (const item of later.tasks) item.version++;
    for (const item of later.approvals) {
      item.taskVersion++;
      item.id = `gate-${item.taskId}-${item.taskVersion}`;
    }
    if (view.approvals.length) expect(later.approvals[0]!.id).not.toBe(view.approvals[0]!.id);
    expect(keys(later)).toEqual(keys(view));
  }
});

test("no alert counts down, so an old view does not state a wrong time left", () => {
  for (const scenario of scenarios) {
    const view = fixture(scenario);
    const later = { ...view, now: view.now + 600_000 };
    expect(deriveAlerts(later).map(alert => alert.detail)).toEqual(deriveAlerts(view).map(alert => alert.detail));
  }
});

test("a cause is one alert, whatever it holds up", () => {
  const view = fixture("Quota exhausted");
  // Both tasks on hold belong to agents without quota. The quota is the cause.
  expect(task(view, "demo-1")).toMatchObject({ hold: "blocked", owner: "flint" });
  expect(keys(view)).not.toContain("blocked:demo-1");
  const [flint, sable] = deriveAlerts(view);
  expect(flint).toMatchObject({ title: "Flint", kind: "quota", urgent: false,
    detail: `100 of 100 % of the weekly quota. Resets ${moment(agent(view, "flint").usage!.resetsAt!)}. 1 task is on hold.`,
    target: { section: "Agents", selection: { agent: "flint" } } });
  expect(sable!.detail).toBe(`400 of 400 requests. Resets ${moment(agent(view, "sable").usage!.resetsAt!)}. 1 task is on hold.`);
  // The hold stays after the quota is back, and then it is its own cause.
  agent(view, "flint").usage!.used = 20;
  expect(keys(view)).toEqual(["blocked:demo-1", "quota:sable", "approval:seam-merge:work:1"]);

  // Two agents with work on one machine are one alert for that machine.
  const offline = fixture("Laptop offline");
  task(offline, "export-guide").owner = "heron";
  task(offline, "export-guide").phase = "accepted";
  const alert = deriveAlerts(offline).find(item => item.key === "offline:mobile")!;
  expect(alert).toMatchObject({ kind: "interrupted", label: "Offline", title: "Build laptop",
    detail: "4 open tasks stay with Flint, Heron. Nothing was moved.",
    target: { section: "Machines", selection: { machine: "mobile" } } });
  expect(deriveAlerts(offline).filter(item => item.target.section === "Machines")).toHaveLength(1);
});

test("what the view does not report is said, not guessed", () => {
  const view = fixture("Quota exhausted");
  agent(view, "flint").usage!.resetsAt = null;
  expect(deriveAlerts(view)[0]!.detail).toContain("Reset time not reported.");
  // A limit that is not reported is no exhausted quota.
  agent(view, "sable").usage!.limit = null;
  expect(keys(view)).not.toContain("quota:sable");

  // An offline machine without work, and an ended session without work, wait quietly.
  const night = fixture("Overnight");
  expect(agent(night, "wren").state).toBe("expired");
  expect(keys(night)).not.toContain("session:wren");
  expect(night.machines.find(item => item.id === "remote")!.connected).toBeNull();
  expect(keys(night)).not.toContain("offline:remote");
  // Work on a machine whose connection is not known is an alert that says so.
  task(night, "playtest-upload").owner = "moss";
  task(night, "playtest-upload").phase = "accepted";
  expect(deriveAlerts(night).find(item => item.key === "offline:remote")).toMatchObject(
    { label: "Connection not known", tone: "unknown", urgent: true });
  // A session that was removed keeps its open work visible.
  agent(night, "sable").session = null;
  expect(deriveAlerts(night).find(item => item.key === "session:sable")).toMatchObject({ label: "No working session", at: null });
});

test("a correction whose earlier revision is still active asks for its outcome", () => {
  const view = fixture("Build failure");
  expect(task(view, "seam-fix")).toMatchObject({ phase: "correction", revision: 2, activeRevision: 1 });
  expect(deriveAlerts(view)[0]).toMatchObject({ key: "uncertain:seam-fix", kind: "uncertain", urgent: true,
    label: "Earlier attempt not settled", detail:
      "Revision 1 may have had effects. Settle its outcome so that revision 2 can start.",
    target: { section: "Tasks", selection: { task: "seam-fix" } } });
  // Once settled, the owner takes the new instruction on alone.
  task(view, "seam-fix").activeRevision = null;
  expect(keys(view)).not.toContain("uncertain:seam-fix");
});

test("an ended session is an alert for the work it directs, not only for the work it owns", () => {
  const view = fixture("Normal day");
  const session = agent(view, "iris").session!;
  session.expires = view.now;
  const directed = view.tasks.filter(item => item.origin === "iris" &&
    !["completed", "cancelled", "failed", "superseded"].includes(item.phase)).length;
  expect(directed).toBeGreaterThan(1);
  const alert = deriveAlerts(view).find(item => item.key === "session:iris");
  expect(alert).toMatchObject({ kind: "interrupted", urgent: true, label: "Working session ended",
    detail: `It directs ${directed} open tasks. New work there waits.` });
  // Owning and directing is still one alert.
  task(view, "export-guide").owner = "iris";
  task(view, "export-guide").phase = "accepted";
  const both = deriveAlerts(view).filter(item => item.key === "session:iris");
  expect(both.map(item => item.detail)).toEqual([
    `1 open task waits. The work stays assigned. It directs ${directed - 1} open tasks. New work there waits.`]);
});

test("work without a profile waits for the operator, behind everything urgent", () => {
  const view = fixture("Normal day");
  task(view, "playtest-upload").pending = "profile_required";
  expect(deriveAlerts(view).find(item => item.key === "profile:playtest-upload")).toMatchObject({
    kind: "approval", urgent: false, label: "Profile needed", detail: "No upload profile is set up, so this cannot start." });
});

test("a lost instruction of the operator is one alert for each message, and agent messages stay quiet", () => {
  const view = fixture("Normal day");
  const states = view.messages.flatMap(item => item.deliveries.map(delivery => delivery.state));
  expect(states).toEqual(expect.arrayContaining(["failed", "unknown"]));
  expect(keys(view).filter(key => key.startsWith("delivery:"))).toEqual([]);

  const sent = { ...view.messages[0]!, id: "m-lost", sender: "operator", kind: "instruction" as const,
    to: { kind: "group" as const, ids: ["flint", "sable", "moss"] }, text: "Private words" };
  view.messages.push({ ...sent, deliveries: [
    { agent: "flint", state: "failed", reason: "Flint refused the connection." },
    { agent: "sable", state: "failed", reason: null }, { agent: "moss", state: "delivered", reason: null }] });
  const found = () => deriveAlerts(view).filter(item => item.key.startsWith("delivery:"));
  expect(found()).toEqual([expect.objectContaining({ key: "delivery:m-lost", kind: "failure", urgent: true,
    label: "Delivery failed", title: "Your instruction to Flint, Sable",
    detail: "Flint refused the connection. It did not arrive.",
    target: { section: "Messages", selection: { message: "m-lost" } } })]);
  // The same message with another result is still the same cause.
  view.messages.at(-1)!.deliveries[1]!.state = "unknown";
  expect(found()).toEqual([expect.objectContaining({ key: "delivery:m-lost", kind: "uncertain", label: "Delivery not known" })]);
  expect(JSON.stringify(found())).not.toContain("Private words");
  // Waiting is no failure.
  for (const delivery of view.messages.at(-1)!.deliveries) delivery.state = "queued";
  expect(found()).toEqual([]);
});

test("a role text that never left names the role and no former holder", () => {
  const view = fixture("Normal day");
  const title = (agentId: string, state: "failed" | "unknown") => {
    view.messages = [{ ...view.messages[0]!, id: "m-role", sender: "operator", kind: "instruction", to: { kind: "role", role: "builder" },
      deliveries: [{ agent: agentId, state, reason: null }] }];
    return deriveAlerts(view).find(item => item.key === "delivery:m-role")!.title;
  };
  expect(title("flint", "failed")).toBe("Your instruction to Flint");
  expect(title("sable", "failed")).toBe("Your instruction to the builder role");
  expect(title("next primary builder", "failed")).toBe("Your instruction to the next primary builder");
  // It left, and nobody knows whether it arrived. That is about the one it went to.
  expect(title("sable", "unknown")).toBe("Your instruction to Sable");
});

test("an agent that does not respond is an alert only while work depends on it", () => {
  const view = fixture("Normal day");
  agent(view, "flint").state = "unresponsive";
  const owned = view.tasks.filter(item => item.owner === "flint" &&
    !["completed", "cancelled", "failed", "superseded"].includes(item.phase)).length;
  expect(owned).toBeGreaterThan(1);
  // Interrupted work comes before the approval that waits.
  expect(deriveAlerts(view)[0]).toMatchObject({ key: "unresponsive:flint", kind: "interrupted", urgent: true,
    label: "Not responding", detail: `${owned} open tasks stay with it. Nothing was moved.` });
  // The offline machine and the ended session each already say why.
  view.machines.find(item => item.id === "mobile")!.connected = false;
  expect(keys(view)).toContain("offline:mobile");
  expect(keys(view)).not.toContain("unresponsive:flint");
  view.machines.find(item => item.id === "mobile")!.connected = true;
  agent(view, "flint").session!.expires = view.now;
  expect(keys(view)).toContain("session:flint");
  expect(keys(view)).not.toContain("unresponsive:flint");

  // The directing agent counts too. An agent without work, or one that is busy elsewhere, does not.
  const other = fixture("Normal day");
  agent(other, "iris").state = "unresponsive";
  agent(other, "wren").state = "unresponsive";
  agent(other, "flint").state = "busy externally";
  expect(keys(other).filter(key => key.startsWith("unresponsive:"))).toEqual(["unresponsive:iris"]);
  // Its builders may still start what they accepted, so nothing more is claimed.
  expect(deriveAlerts(other).find(item => item.key === "unresponsive:iris")!.detail).toMatch(/^It directs \d+ open tasks\.$/);
});

test("another key for a connected machine is one alert, for as long as the warning is open", () => {
  const view = fixture("Laptop offline");
  const machine = view.machines.find(item => item.id === "mobile")!;
  const warning = { fingerprint: "aaaa-bbbb-cccc", attempts: 1, firstAt: view.now - 60_000, lastAt: view.now };
  Object.assign(machine, { connected: true, presentedFingerprint: "aaaa-bbbb-cccc", identityWarning: warning });
  const alert = () => deriveAlerts(view).filter(item => item.kind === "identity");
  expect(alert()).toMatchObject([{ key: "identity:mobile", label: "Another key was shown", tone: "warn", at: warning.firstAt, urgent: false }]);
  // Away, the same cause reads as a changed identity, and its work still waits.
  Object.assign(machine, { connected: false, trust: "changed" });
  expect(alert()).toMatchObject([{ key: "identity:mobile", label: "Identity changed", tone: "danger" }]);
  expect(keys(view)).toContain("offline:mobile");
  // The trusted key is back, so nothing says that it shows another one.
  Object.assign(machine, { presentedFingerprint: machine.fingerprint });
  expect(alert()).toMatchObject([{ key: "identity:mobile", label: "Another key was shown", tone: "warn",
    detail: expect.stringContaining("its approval could not be confirmed") }]);
  Object.assign(machine, { trust: "paired", identityWarning: null });
  expect(alert()).toEqual([]);
});

test("an approval that could not be confirmed is an alert of its own, without another key", () => {
  const view = fixture("Normal day");
  Object.assign(view.machines.find(item => item.id === "mobile")!, { trust: "changed", connected: false });
  expect(deriveAlerts(view).find(item => item.kind === "identity")).toMatchObject({ key: "identity:mobile",
    label: "Needs approval again", detail: "Its stored approval could not be confirmed. Compare its fingerprint and approve it again." });
});
