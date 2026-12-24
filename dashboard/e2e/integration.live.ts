// #41. The built page against the composed service in a process of its own:
// real store, real HTTP and event socket, agents on the private socket. No
// model, no pairing, no credential store. Only shared sections and controls
// are used, so that every design has to pass the same steps.
import { test as base, expect, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { existsSync } from "node:fs";
import { variations, type WorkspaceView } from "../src/contracts";

const port = Number(process.env.AGENTRELAY_E2E_PORT ?? 4194);
const built = new URL("../../dist/tests/ar4-integration-kit.js", import.meta.url);

// The root build has no types here. This is what the tests use of it.
type Counters = { http: number; connections: number; bytesIn: number; bytesOut: number; sql: number; transactions: number };
type Service = { origin: string; newLink(): Promise<string>; view(): Promise<WorkspaceView>; counters(): Promise<Counters>; stop(): Promise<void> };
type Operator = { act(body: { kind: string; [field: string]: unknown }): Promise<void> };
type Agent = { step(service: Service, op: string, id: string, extra?: object): Promise<{ phase?: string }> };
type Place = { home: string; stateDirectory: string; remove(): void };
type Kit = {
  workspaceDirectory(): Place; openService(options: Place & { port: number }): Promise<Service>;
  operator(service: Service): Promise<Operator>; team(directory: string, as: Operator): Promise<{ builder: Agent }>;
};

type Live = {
  service: Service; operator: Operator; builder: Agent;
  restart(between?: () => void): Promise<void>;
  // A browser of its own that signs in with a new link.
  open(hash?: string): Promise<Page>;
};
const newTask = (title: string, extra: object = {}) => ({ kind: "create", task: { title, instruction: "Do it carefully",
  work: "edit", repository: null, milestone: null, priority: null, requires: [], resources: [], ...extra } });

// The page may talk to its own service only, and no script may fail.
function watch(page: Page, problems: string[]) {
  page.on("request", request => { if (new URL(request.url()).origin !== `http://127.0.0.1:${port}`) problems.push(request.url()); });
  page.on("websocket", socket => { if (new URL(socket.url()).host !== `127.0.0.1:${port}`) problems.push(socket.url()); });
  page.on("pageerror", error => problems.push(error.message));
}

const test = base.extend<{ live: Live }>({
  live: async ({ browser }, use) => {
    if (!existsSync(built)) throw Error("Run npm run build in the root folder first");
    const kit = await import(built.href) as Kit;
    const place = kit.workspaceDirectory();
    const contexts: BrowserContext[] = [];
    const problems: string[] = [];
    let service = await kit.openService({ ...place, port });
    try {
      const operator = await kit.operator(service);
      const { builder } = await kit.team(place.stateDirectory, operator);
      await use({
        get service() { return service; }, operator, builder,
        async restart(between = () => {}) {
          await service.stop();
          between();
          service = await kit.openService({ ...place, port });
        },
        async open(hash = "#/A/tasks") {
          const page = await signedIn(browser, contexts, problems, await service.newLink());
          await page.evaluate(next => { location.hash = next; }, hash);
          return page;
        }
      });
      expect(problems).toEqual([]);
    } finally {
      for (const context of contexts) await context.close();
      await service.stop();
      place.remove();
    }
  }
});

async function signedIn(browser: Browser, contexts: BrowserContext[], problems: string[], link: string) {
  const context = await browser.newContext();
  contexts.push(context);
  const page = await context.newPage();
  watch(page, problems);
  await page.goto(link);
  await online(page);
  return page;
}
const connection = (page: Page) => page.locator(".connection");
const online = (page: Page) => expect(connection(page)).toHaveAttribute("data-state", "online");
const dialog = (page: Page) => page.getByRole("dialog");
const freezeAll = (page: Page) => page.getByRole("button", { name: "Freeze all", exact: true });
const resume = (page: Page) => page.getByRole("button", { name: "Resume work", exact: true }).first();
const results = (page: Page) => page.getByRole("region", { name: "Results of your actions" });

async function openTask(page: Page, title: string): Promise<Locator> {
  await page.getByRole("button", { name: title, exact: true }).first().click();
  const detail = page.getByRole("region", { name: `Task: ${title}` });
  await expect(detail).toBeVisible();
  return detail;
}
async function confirm(page: Page, label: string, note?: string) {
  if (note !== undefined) await dialog(page).getByRole("textbox").fill(note);
  await dialog(page).getByRole("button", { name: label, exact: true }).click();
}
// The view of the service, not of a page.
const taskOf = async (service: Service, title: string) => (await service.view()).tasks.find(item => item.title === title)!;

for (const design of variations) {
  test(`design ${design}: a task from the page to a verified result, seen by two browsers`, async ({ live }) => {
    const { service, builder } = live;
    const [one, two] = [await live.open(`#/${design}/tasks`), await live.open(`#/${design}/tasks`)];
    const title = "Light the hall";
    await one.getByRole("button", { name: "New task", exact: true }).click();
    const form = one.getByRole("form", { name: "New task" });
    await form.getByLabel("Title").fill(title);
    await form.getByLabel("Instruction").fill("Use the merged change");
    await form.getByLabel("Repository").fill("AgentRelayTest@a98988b07a39");
    await form.getByRole("button", { name: "Review and create" }).click();
    await confirm(one, "Create task");
    const mine = one.getByRole("region", { name: `Task: ${title}` });
    await expect(mine).toContainText("AgentRelayTest@a98988b07a39");
    const theirs = await openTask(two, title);

    const { id } = await taskOf(service, title);
    await mine.getByRole("button", { name: /^Send/ }).click();
    await dialog(one).getByRole("button", { name: /^Send/ }).click();
    await expect.poll(async () => (await taskOf(service, title)).phase).toBe("delivered");
    await builder.step(service, "accept", id);
    await builder.step(service, "start", id);
    await expect(theirs).toContainText("This attempt is active");
    await builder.step(service, "report", id, { evidence: "commit bea33bc5645e" });
    for (const detail of [mine, theirs]) await expect(detail).toContainText("commit bea33bc5645e");
    await two.getByRole("group", { name: `Actions for ${title}` }).getByRole("button", { name: /result|verif/i }).first().click();
    await dialog(two).getByRole("textbox").fill("Looked at the commit");
    await dialog(two).locator("button[type=submit]").click();
    for (const detail of [mine, theirs]) await expect(detail).toContainText("This task is closed");
    expect((await taskOf(service, title)).phase).toBe("completed");
  });

  test(`design ${design}: freeze in one browser binds the other, and running work still reports`, async ({ live }) => {
    const { service, operator, builder } = live;
    await operator.act(newTask("Under way"));
    const { id, version } = await taskOf(service, "Under way");
    await operator.act({ kind: "deliver", taskId: id, taskVersion: version });
    await builder.step(service, "accept", id);
    await builder.step(service, "start", id);
    const [one, two] = [await live.open(`#/${design}/tasks`), await live.open(`#/${design}/tasks`)];
    await freezeAll(one).click();
    await confirm(one, "Freeze all");
    for (const page of [one, two]) await expect(resume(page)).toBeVisible();
    expect((await service.view()).frozen).toBe(true);
    const detail = await openTask(two, "Under way");
    await builder.step(service, "report", id, { evidence: "done while frozen" });
    await expect(detail).toContainText("done while frozen");
    // The other browser lifts it, and the first one follows.
    await resume(two).click();
    await confirm(two, "Resume work");
    for (const page of [one, two]) await expect(freezeAll(page)).toBeVisible();
    expect((await service.view()).frozen).toBe(false);
  });
}

test("a decision made on an old view is refused, changes nothing and can be reviewed", async ({ live }) => {
  const { service, operator } = live;
  await operator.act(newTask("Send me"));
  const page = await live.open();
  const detail = await openTask(page, "Send me");
  await detail.getByRole("button", { name: /^Send/ }).click();
  // Somebody else changes the task while the dialog is open.
  const { id, version } = await taskOf(service, "Send me");
  await operator.act({ kind: "correct", taskId: id, taskVersion: version, instruction: "Do it another way" });
  const before = await service.view();
  await dialog(page).getByRole("button", { name: /^Send/ }).click();
  await expect(dialog(page).getByRole("alert")).toContainText("Not done.");
  expect({ ...await service.view(), now: 0 }).toEqual({ ...before, now: 0 });
  await dialog(page).getByRole("button", { name: "Review the latest state" }).click();
  await dialog(page).getByRole("button", { name: /^Send/ }).click();
  await expect(dialog(page)).toBeHidden();
  expect((await taskOf(service, "Send me")).phase).toBe("delivered");
});

test("work above the tier waits: one browser rejects it, the other cannot approve it any more", async ({ live }) => {
  const { service, operator, builder } = live;
  await operator.act(newTask("Push the hall", { work: "push" }));
  const { id, version } = await taskOf(service, "Push the hall");
  await operator.act({ kind: "deliver", taskId: id, taskVersion: version });
  await builder.step(service, "accept", id);
  await expect.poll(async () => (await service.view()).approvals.length).toBe(1);
  const [one, two] = [await live.open("#/A/approvals"), await live.open("#/A/approvals")];
  await two.getByRole("button", { name: "Approve", exact: true }).click();
  await dialog(two).getByRole("textbox").fill("Looks right");
  await one.getByRole("button", { name: "Reject", exact: true }).click();
  await confirm(one, "Reject", "Not today");
  await expect.poll(async () => (await service.view()).approvals.length).toBe(0);
  await dialog(two).getByRole("button", { name: "Approve", exact: true }).click();
  await expect(dialog(two).getByRole("alert")).toContainText("Not done.");
  const task = await taskOf(service, "Push the hall");
  expect([task.phase, task.hold]).toEqual(["accepted", "blocked"]);
});

test("a lost event socket: the page says so, comes back by itself and shows what it missed", async ({ live }) => {
  const { service, operator } = live;
  const page = await live.open();
  // From the next page load on, this test can cut the event socket.
  let cut = () => {};
  let sockets = 0;
  await page.routeWebSocket(/\/api\/events$/, socket => {
    sockets++;
    const server = socket.connectToServer();
    cut = () => { void server.close(); void socket.close({ code: 4000 }); };
  });
  await page.reload();
  await online(page);
  expect(sockets).toBe(1);
  await expect(page.getByRole("button", { name: "While away", exact: true })).toHaveCount(0);
  const seen: string[] = [];
  await page.exposeFunction("sawState", (state: string) => { seen.push(state); });
  await page.evaluate(() => {
    const status = document.querySelector(".connection")!;
    new MutationObserver(() => (window as unknown as { sawState(state: string): void }).sawState(status.getAttribute("data-state")!))
      .observe(status, { attributes: true, attributeFilter: ["data-state"] });
  });
  cut();
  await operator.act(newTask("While away"));
  await expect(page.getByRole("button", { name: "While away", exact: true }).first()).toBeVisible();
  await online(page);
  expect(seen[0]).toBe("reconnecting");
  expect(sockets).toBe(2);
  expect((await service.view()).tasks).toHaveLength(1);
});

test("a reload keeps the sign-in, the section and the workspace", async ({ live }) => {
  await live.operator.act(newTask("Still here"));
  const page = await live.open("#/A/tasks");
  await expect(page.getByRole("button", { name: "Still here", exact: true }).first()).toBeVisible();
  expect(page.url()).not.toContain("launch");
  await page.reload();
  await online(page);
  await expect(page.getByRole("button", { name: "Still here", exact: true }).first()).toBeVisible();
  expect(new URL(page.url()).hash).toBe("#/A/tasks");
});

test("a stopped service: old data is marked, actions wait, and a new link in the same tab shows the stored state", async ({ live }) => {
  const { service, operator } = live;
  await operator.act(newTask("Survives"));
  await operator.act({ kind: "freeze", enabled: true });
  const page = await live.open();
  await expect(resume(page)).toBeVisible();
  await service.stop();
  await expect(connection(page)).not.toHaveAttribute("data-state", "online");
  await expect(page.getByText("Old data.")).toBeVisible();
  await expect(resume(page)).toHaveAttribute("aria-disabled", "true");
  await live.restart();
  await page.goto(await live.service.newLink());
  await online(page);
  await expect(resume(page)).toBeVisible();
  await expect(resume(page)).not.toHaveAttribute("aria-disabled", "true");
  await expect(page.getByRole("button", { name: "Survives", exact: true }).first()).toBeVisible();
});

test("a lost answer stays unknown until the same request is repeated, and it happened once", async ({ live }) => {
  const { service } = live;
  const page = await live.open();
  // The service gets the request. The page never gets the answer.
  let lose = true;
  await page.route("**/api/intents", async route => {
    if (!lose) return route.continue();
    lose = false;
    await route.fetch();
    await route.abort();
  });
  await freezeAll(page).click();
  await confirm(page, "Freeze all");
  await expect(dialog(page).getByRole("alert")).toContainText("No answer. It may have happened.");
  await dialog(page).getByRole("button", { name: "Close", exact: true }).click();
  const { policyVersion, frozen } = await service.view();
  expect(frozen).toBe(true);
  await results(page).getByRole("button", { name: "Retry same request" }).click();
  await expect(results(page).getByRole("button", { name: "Retry same request" })).toHaveCount(0);
  expect((await service.view()).policyVersion).toBe(policyVersion);
});

test("measurement: first load, reload and a second tab", async ({ live, browser }, info) => {
  for (let index = 0; index < 40; index++) await live.operator.act(newTask(`Task ${index}`));
  const context = await browser.newContext();
  const rows: Record<string, unknown>[] = [];
  async function measure(what: string, page: Page, go: () => Promise<unknown>) {
    const requests: string[] = [];
    const frames = { in: 0, out: 0, bytes: 0 };
    page.on("request", request => requests.push(new URL(request.url()).pathname));
    page.on("websocket", socket => {
      socket.on("framereceived", ({ payload }) => { frames.in++; frames.bytes += Buffer.byteLength(payload); });
      socket.on("framesent", () => { frames.out++; });
    });
    const before = await live.service.counters();
    const start = performance.now();
    await go();
    await online(page);
    await expect(page.getByText("Task 39", { exact: true }).first()).toBeVisible();
    const ms = Math.round(performance.now() - start);
    // Keep-alive connections report what they carried so far.
    const after = await live.service.counters();
    rows.push({ what, requests: requests.length, api: requests.filter(path => path.startsWith("/api/")).length,
      http: after.http - before.http, connections: after.connections - before.connections, bytesIn: after.bytesIn - before.bytesIn,
      bytesOut: after.bytesOut - before.bytesOut, framesIn: frames.in, frameBytes: frames.bytes, framesOut: frames.out,
      sql: after.sql - before.sql, ms });
    page.removeAllListeners();
  }
  const page = await context.newPage();
  const link = await live.service.newLink();
  await measure("first load with a link, empty browser cache", page, async () => {
    await page.goto(link);
    await online(page);
    await page.evaluate(() => { location.hash = "#/A/tasks"; });
  });
  await measure("reload", page, () => page.reload());
  const second = await context.newPage();
  await measure("second tab of the same browser", second, () => second.goto(`${live.service.origin}/#/A/tasks`));
  await context.close();
  for (const row of rows) expect(row).toMatchObject({ framesIn: 1, framesOut: 0, sql: 0 });
  await info.attach("page-load.json", { body: JSON.stringify(rows, null, 2), contentType: "application/json" });
  console.log(rows.map(row => JSON.stringify(row)).join("\n"));
});
