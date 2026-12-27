// Two browsers and what stands between them, for path.live.ts: "the machine" with the page of this
// computer, and "the phone", which reaches the service only through the relay. The starter of the first try
// runs both programs, in a process of its own with a stand-in for the credential store.
import { test as base, expect, type BrowserContext, type CDPSession, type Locator, type Page } from "@playwright/test";
import { fork } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { IntentBody, WorkspaceView } from "../../src/contracts";
import { linkText } from "../../src/features/settings/remote-words";
import type { RemoteAccess, RemoteAnswer, RemoteAsk, RemoteDo, RemoteLink } from "../../src/live/contracts/remote";
import { paths, proofHeader } from "../../src/live/contracts/wire";
import { contrast } from "./audit";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const child = join(root, "dist", "tests", "ar11-try-child.js"), assets = join(root, "dashboard", "dist");

// The root build has no types here. This is what the tests use of it.
type Answers = { start: { origin: string; page: string; relayAddress: string }; stop: null; launch: string; link: RemoteLink; view: WorkspaceView;
  relayOff: null; relayOn: null; told: { said: string[]; log: string[] }; breakLink: null;
  visit: { fingerprint: string; folder: string }; leave: null; sessionsEnd: null };

async function startPrograms() {
  if (!existsSync(child)) throw Error("Run npm run build in the root folder first");
  if (!existsSync(join(assets, "index.html"))) throw Error("Run npm run build in the dashboard folder first");
  // Short, because a private socket lies in it.
  const place = mkdtempSync(join(realpathSync("/tmp"), "ar11-path-"));
  const program = fork(child, [join(place, "practice"), assets], { env: { HOME: place }, execArgv: [], stdio: ["ignore", "ignore", "inherit", "ipc"] });
  const ended = once(program, "exit");
  let line: Promise<unknown> = Promise.resolve();
  const answer = async () => {
    const early = ended.then(() => { throw Error("The programs ended early"); });
    const [reply] = await Promise.race([once(program, "message"), early]) as [{ value?: unknown; error?: string }];
    if (reply.error) throw Error(reply.error);
    return reply.value;
  };
  const tell = <K extends keyof Answers>(name: K) => {
    const job = line.then(() => { const said = answer(); program.send(name); return said; });
    line = job.catch(() => {});
    return job as Promise<Answers[K]>;
  };
  async function end() {
    try {
      if (program.connected) program.disconnect();
      const timer = setTimeout(() => program.kill("SIGKILL"), 20_000);
      await ended;
      clearTimeout(timer);
    } finally { rmSync(place, { recursive: true, force: true }); }
  }
  try {
    await answer();
    let at = await tell("start");
    // Every address that this service had. A page from before a restart goes on asking the old one.
    const origins = [at.origin];
    return {
      tell, end,
      get at() { return at; }, origins,
      // As when the computer starts again. The store keeps what it has, and so does the folder. between: while it is off.
      async restart(between?: () => Promise<unknown>) {
        await tell("stop");
        await between?.();
        at = await tell("start");
        origins.push(at.origin);
      }
    };
  } catch (error) {
    await end();
    throw error;
  }
}
export type Programs = Awaited<ReturnType<typeof startPrograms>>;

// The passkey of the phone: Chromium's own virtual one, with a finger that is always right. It is asked
// through the real navigator.credentials of the page.
export async function passkeyOf(page: Page) {
  const session: CDPSession = await page.context().newCDPSession(page);
  await session.send("WebAuthn.enable", { enableUI: false });
  const { authenticatorId } = await session.send("WebAuthn.addVirtualAuthenticator", { options: {
    protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true
  } });
  return {
    async list() { return (await session.send("WebAuthn.getCredentials", { authenticatorId })).credentials; },
    // How often it was used. A touch with the wrong finger is none.
    async touches() { return (await session.send("WebAuthn.getCredentials", { authenticatorId })).credentials[0]!.signCount; },
    // The next touch is somebody else's finger, or the right one again.
    async finger(right: boolean) { await session.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: right }); }
  };
}

// An action as the page at the machine sends it, made from the view of now.
type Act = (view: WorkspaceView) => IntentBody;
export type Machine = {
  page: Page;
  // Actions of the operator that only prepare a test, one after the other. Each has to be confirmed.
  act(...bodies: Act[]): Promise<void>;
  // What the service says of remote access, asked from the signed-in page itself.
  read(): Promise<RemoteAccess>;
  // For what no page offers, so there is nothing to click. The checks of the route are the real ones.
  ask<K extends RemoteDo>(body: RemoteAsk<K>): Promise<RemoteAnswer<K>>;
  // Settings, "Remote access". The clicks below start there.
  settings(): Promise<Locator>;
  setUp(): Promise<void>;
  turnOn(): Promise<void>;
  turnOff(): Promise<void>;
  setUpAndTurnOn(): Promise<void>;
  // The row "Relay" says this.
  says(link: RemoteLink): Promise<void>;
  // Opens "Add a browser" and reads the link as text. The dialog stays open.
  newLink(): Promise<string>;
  // With a new link from the terminal. After a restart of the service the old sign-in is over.
  signIn(): Promise<void>;
};
export type Kit = {
  programs: Programs; problems: string[];
  machine: Machine;
  // The phone opens the address that the relay serves.
  phone: Phone & { another(): Promise<Phone> };
};
type Phone = { context: BrowserContext; open(hash?: string): Promise<Page> };

export const connection = (page: Page) => page.locator(".connection").first();
export const goTo = (page: Page, section: string) => page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: new RegExp(`^${section}`) }).click();
export const button = (place: Page | Locator, name: string) => place.getByRole("button", { name, exact: true });
// Presses a button that opens a dialog, and then the confirming one in it. The dialog closes only when it was done.
export async function through(page: Page, opener: string, confirm: string, meanwhile?: (dialog: Locator) => Promise<void>) {
  await button(page, opener).click();
  const dialog = page.getByRole("dialog");
  await meanwhile?.(dialog);
  await button(dialog, confirm).click();
  await expect(dialog).toHaveCount(0);
}

// From the link in the dialog to the browser that is in. Every step is a click or typed.
export async function add<Made>({ programs, machine, phone }: Pick<Kit, "programs" | "machine"> & { phone: Pick<Phone, "open"> }, name: string, prove: (page: Page) => Promise<Made>) {
  const link = await machine.newLink(), dialog = machine.page.getByRole("dialog");
  const page = await phone.open(new URL(link).hash);
  const made = await prove(page);
  const shown = page.getByRole("group", { name: "Five groups to compare" });
  await expect(shown).toBeVisible();
  const groups = (await shown.innerText()).trim().split(/\s+/);
  expect(groups).toHaveLength(5);
  // The machine shows three of them. The other two are only on the phone.
  await expect(dialog.locator(".add-browser-groups")).toHaveText(groups.slice(0, 3).join(" "));
  for (const group of groups.slice(3)) await expect(dialog).not.toContainText(group);
  await dialog.getByLabel("The last 2 groups that the browser shows").fill(groups.slice(3).join(" "));
  await dialog.getByLabel("Name").fill(name);
  await button(dialog, "Add").click();
  await expect(dialog.getByRole("alert")).toHaveText(`${name} is added.`);
  await button(dialog, "Close").click();
  expect(new URL(link).origin).toBe(programs.at.page);
  return { page, link, made };
}
export async function addPhone(kit: Parameters<typeof add>[0], name = "The phone") {
  const { made: passkey, ...more } = await add(kit, name, async page => {
    const passkey = await passkeyOf(page);
    await button(page, "Add this browser").click();
    await button(page, "Make a passkey for this browser").click();
    await button(page, "Use it once to check").click();
    return passkey;
  });
  // The passkey that was just used counts as the sign-in. A password is typed for the first time after this.
  await expect(connection(more.page)).toHaveText("Connected");
  return { ...more, passkey };
}
export const signIn = (page: Page) => button(page, "Sign in with your passkey").click();
// pressing: right before the click that asks for it.
export async function signOut(page: Page, pressing = () => {}) {
  await button(page, "This browser").click();
  await expect(page.getByRole("menuitem", { name: /^Sign out/ })).toBeVisible();
  pressing();
  await page.getByRole("menuitem", { name: /^Sign out/ }).click();
}

const stopped = "policy style-src-elem inline", layer = { machine: "opened at the machine", phone: "opened on the phone", measured: "contrast measured on the phone" };
// The check of the contrast adds a style of its own to the page, and the policy stops that one too.
export function contrastOf(page: Page, problems: string[]) {
  problems.push(layer.measured);
  return contrast(page);
}
export const test = base.extend<Kit>({
  programs: async ({}, use) => {
    const programs = await startPrograms();
    try { await use(programs); } finally { await programs.end(); }
  },
  // What a script threw, what the policy stopped and what was asked of another address than the two. One thing
  // is known and counted: the library of the dialogs and menus adds a style for each one that it opens, and the
  // policy stops it. The page of the relay has the policy twice, in its header and in itself, so it tells it twice.
  problems: async ({}, use) => {
    const problems: string[] = [];
    await use(problems);
    const count = (what: string) => problems.filter(item => item === what).length;
    expect(count(stopped), "styles that the policy stopped").toBe(count(layer.machine) + 2 * (count(layer.phone) + count(layer.measured)));
    expect(problems.filter(item => ![stopped, ...Object.values(layer)].includes(item))).toEqual([]);
  },
  machine: async ({ browser, programs, problems }, use) => {
    const context = await watched(browser.newContext(), problems, layer.machine, () => programs.origins);
    const page = await context.newPage();
    // The proof of the sign-in is only in the memory of the page. It is taken from its own requests.
    let proof = "";
    page.on("request", request => { proof = request.headers()[proofHeader.toLowerCase()] ?? proof; });
    page.on("response", async response => {
      if (new URL(response.url()).pathname === paths.session && response.request().method() === "POST" && response.ok()) proof = ((await response.json()) as { proof: string }).proof;
    });
    async function signIn() {
      await page.goto("about:blank");
      proof = "";
      await page.goto(await programs.tell("launch"));
      await expect(connection(page)).toHaveAttribute("data-state", "online");
      await expect.poll(() => proof).not.toBe("");
    }
    await signIn();
    const call = async (path: string, body: object | null) => {
      const answer = await page.evaluate(async ({ path, header, proof, body }) => {
        const reply = await fetch(path, { method: body ? "POST" : "GET", headers: { [header]: proof, ...body && { "content-type": "application/json" } }, ...body && { body: JSON.stringify(body) } });
        return { status: reply.status, body: await reply.json() as unknown };
      }, { path, header: proofHeader, proof, body });
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      return answer.body;
    };
    let acts = 0;
    const machine: Machine = {
      page, signIn,
      async act(...bodies) {
        for (const body of bodies) {
          const view = await programs.tell("view");
          const said = await call(paths.intents, { operationId: `path-test-${++acts}`, expectedVersion: view.version, ...body(view) });
          expect(said).toMatchObject({ status: "confirmed" });
        }
      },
      ask: async body => (await call(paths.remote, body) as { answer: never }).answer,
      read: async () => await call(paths.remote, null) as RemoteAccess,
      async settings() {
        await goTo(page, "Settings");
        return page.getByRole("region", { name: "Remote access" });
      },
      async setUp() {
        await machine.settings();
        await through(page, "Set up", "Set up", async dialog => {
          await dialog.getByLabel("Address of the page").fill(programs.at.page);
          await dialog.getByLabel("Address of the relay").fill(programs.at.relayAddress);
          await dialog.getByRole("radio", { name: /^Alone/ }).check();
        });
      },
      turnOn: () => through(page, "Turn on", "Turn on"),
      async turnOff() {
        await button(page, "Turn off").click();
        await expect(page.getByText("Off. No remote browser gets in.")).toBeVisible();
      },
      async setUpAndTurnOn() {
        await machine.setUp();
        await machine.turnOn();
        await machine.says("connected");
      },
      async says(link) {
        const row = (await machine.settings()).getByText(linkText[link], { exact: true });
        await expect(row).toBeVisible({ timeout: 30_000 });
      },
      async newLink() {
        await button(page, "Add a browser").click();
        return (await page.getByRole("dialog").locator(".add-browser-link").textContent())!;
      }
    };
    await use(machine);
    await context.close();
  },
  phone: async ({ browser, programs, problems }, use) => {
    const contexts: BrowserContext[] = [];
    // Each with a storage of its own, so the service has never seen it.
    async function another(): Promise<Phone> {
      const context = await watched(browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), problems, layer.phone,
        () => [programs.at.page, programs.at.relayAddress]);
      contexts.push(context);
      return { context, async open(hash = "") {
        const page = await context.newPage();
        await page.goto(`${programs.at.page}/${hash}`);
        return page;
      } };
    }
    await use({ ...await another(), another });
    for (const context of contexts) await context.close();
  }
});
async function watched(made: Promise<BrowserContext>, problems: string[], opened: string, own: () => string[]) {
  const context = await made;
  await context.exposeBinding("tellTest", (_, what: string) => { problems.push(what); });
  await context.addInitScript(opened => {
    const tell = (what: string) => { void (window as unknown as { tellTest(what: string): void }).tellTest(what); };
    addEventListener("securitypolicyviolation", event => tell(`policy ${event.violatedDirective} ${event.blockedURI}`));
    const layers = "[role=dialog], [role=menu]";
    new MutationObserver(changes => {
      for (const node of changes.flatMap(({ addedNodes }) => [...addedNodes])) {
        if (node instanceof Element) for (const _ of [node, ...node.querySelectorAll(layers)].filter(item => item.matches(layers))) tell(opened);
      }
    }).observe(document, { childList: true, subtree: true });
  }, opened);
  const elsewhere = (url: string) => { if (/^(https?|wss?):/.test(url) && !own().some(at => new URL(url).host === new URL(at).host)) problems.push(`asked ${url}`); };
  context.on("page", page => {
    page.on("pageerror", error => problems.push(error.message));
    page.on("request", request => elsewhere(request.url()));
    page.on("websocket", socket => elsewhere(socket.url()));
  });
  return context;
}
export { expect };
