// Two browsers and what stands between them, for path.live.ts: "the machine" with the page of this
// computer, and "the phone", which reaches the service only through the relay. The starter of the first try
// runs both programs, in a process of its own with a stand-in for the credential store.
import { test as base, expect, type BrowserContext, type CDPSession, type Page } from "@playwright/test";
import { fork } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { WorkspaceView } from "../../src/contracts";
import type { RemoteAccess, RemoteAnswer, RemoteAsk, RemoteDo, RemoteLink } from "../../src/live/contracts/remote";
import { paths, proofHeader } from "../../src/live/contracts/wire";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const child = join(root, "dist", "tests", "ar11-try-child.js"), assets = join(root, "dashboard", "dist");

// The root build has no types here. This is what the tests use of it.
type Answers = { start: { origin: string; page: string; relayAddress: string }; stop: null; launch: string; link: RemoteLink; view: WorkspaceView;
  relayOff: null; relayOn: null; told: { said: string[]; log: string[] }; breakLink: null };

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
      // As when the computer starts again. The store keeps what it has, and so does the folder.
      async restart() { await tell("stop"); at = await tell("start"); origins.push(at.origin); }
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
    // The next touch is somebody else's finger, or the right one again.
    async finger(right: boolean) { await session.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: right }); }
  };
}

export type Machine = {
  page: Page;
  // STAND-IN for the clicks in Settings, "Remote access" (5b, 5c, 5d). It is the request that those pages send,
  // from the signed-in page itself, so the checks of the route are the real ones.
  ask<K extends RemoteDo>(body: RemoteAsk<K>): Promise<RemoteAnswer<K>>;
  read(): Promise<RemoteAccess>;
  // STAND-IN for the form in Settings and its switch (5b).
  setUpAndTurnOn(): Promise<void>;
  // With a new link from the terminal. After a restart of the service the old sign-in is over.
  signIn(): Promise<void>;
};
type Kit = {
  programs: Programs; problems: string[];
  machine: Machine;
  // The phone opens the address that the relay serves.
  phone: { context: BrowserContext; open(hash?: string): Promise<Page> };
};

export const connection = (page: Page) => page.locator(".connection").first();

export const test = base.extend<Kit>({
  programs: async ({}, use) => {
    const programs = await startPrograms();
    try { await use(programs); } finally { await programs.end(); }
  },
  // What a script threw, what the policy stopped and what was asked of another address than the two.
  problems: async ({}, use) => {
    const problems: string[] = [];
    await use(problems);
    expect(problems).toEqual([]);
  },
  machine: async ({ browser, programs, problems }, use) => {
    const context = await watched(browser.newContext(), problems, () => programs.origins);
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
    const call = async (body: object | null) => {
      const answer = await page.evaluate(async ({ path, header, proof, body }) => {
        const reply = await fetch(path, { method: body ? "POST" : "GET", headers: { [header]: proof, ...body && { "content-type": "application/json" } }, ...body && { body: JSON.stringify(body) } });
        return { status: reply.status, body: await reply.json() as unknown };
      }, { path: paths.remote, header: proofHeader, proof, body });
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      return answer.body;
    };
    const machine: Machine = {
      page, signIn,
      ask: async body => (await call(body) as { answer: never }).answer,
      read: async () => await call(null) as RemoteAccess,
      async setUpAndTurnOn() {
        const { page, relayAddress } = programs.at;
        expect(await machine.ask({ do: "set_up", addresses: { page, relayAddress, way: "alone" } })).toEqual({ ok: true });
        expect(await machine.ask({ do: "on" })).toEqual({ ok: true });
        await expect.poll(() => programs.tell("link")).toBe("connected");
      }
    };
    await use(machine);
    await context.close();
  },
  phone: async ({ browser, programs, problems }, use) => {
    const context = await watched(browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), problems,
      () => [programs.at.page, programs.at.relayAddress]);
    await use({ context, async open(hash = "") {
      const page = await context.newPage();
      await page.goto(`${programs.at.page}/${hash}`);
      return page;
    } });
    await context.close();
  }
});
async function watched(made: Promise<BrowserContext>, problems: string[], own: () => string[]) {
  const context = await made;
  await context.exposeBinding("tellTest", (_, what: string) => { problems.push(what); });
  await context.addInitScript(() => {
    addEventListener("securitypolicyviolation", event => { void (window as unknown as { tellTest(what: string): void }).tellTest(`policy ${event.violatedDirective} ${event.blockedURI}`); });
  });
  const elsewhere = (url: string) => { if (/^(https?|wss?):/.test(url) && !own().some(at => new URL(url).host === new URL(at).host)) problems.push(`asked ${url}`); };
  context.on("page", page => {
    page.on("pageerror", error => problems.push(error.message));
    page.on("request", request => elsewhere(request.url()));
    page.on("websocket", socket => elsewhere(socket.url()));
  });
  return context;
}
export { expect };
