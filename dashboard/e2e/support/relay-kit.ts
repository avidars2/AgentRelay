// The real relay of this repository and the service's own remote access, in this process, on
// loopback with a free port. What the host knows and does with an action is a double, and so is
// who may come in (#49). All keys are made up. No program is started.
import type { BrowserContext } from "@playwright/test";
import { createHash, createPublicKey } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { createRelay, type Relay } from "../../../relay/src/server";
import { createAccess, type RelayDoor } from "../../../src/dashboard/host/access";
import { defaults } from "../../../src/dashboard/host/index";
import { createRemote, type Line, type RemoteEvent } from "../../../src/dashboard/remote/index";
import { privateKeyOf } from "../../../src/dashboard/remote/seal";
import type { WorkspaceView } from "../../src/contracts";
import { fixture } from "../../src/fixtures";
import type { StateProvider } from "../../src/live/contracts/service";
import { diff } from "../../src/live/contracts/wire";
import { recordPlace } from "../../src/live/remote/keys";
import { dist } from "./remote-kit";
import { browserId } from "./remote-tab";

const roomKey = Buffer.alloc(32, 5), serviceKey = Buffer.alloc(32, 7);
export const knock = Buffer.alloc(32, 3).toString("base64url");
const servicePublic = [...Buffer.from(createPublicKey(privateKeyOf(serviceKey)).export({ format: "jwk" }).x!, "base64url")];
const hourMs = 3_600_000;

// The relay's name has its port, so that is chosen first.
async function freePort() {
  const server = createServer();
  await new Promise<void>(done => { server.listen(0, "127.0.0.1", done); });
  const { port } = server.address() as AddressInfo;
  await new Promise(done => { server.close(done); });
  return port;
}

export async function serveRelay() {
  if (!existsSync(`${dist}/index.html`)) throw Error("Run npm run build in the dashboard folder first");
  const port = await freePort();
  const name = `127.0.0.1:${port}`;
  const steady = { wall: () => Date.now(), steady: () => performance.now() };
  const timers = { set: (run: () => void, ms: number) => setTimeout(run, ms), clear: (handle: unknown) => clearTimeout(handle as NodeJS.Timeout) };

  let view: WorkspaceView = { ...fixture("Normal day"), mode: "live", name: "River Studio" };
  const listeners = new Set<Parameters<StateProvider["onDelta"]>[0]>();
  function change(fields: Partial<WorkspaceView>) {
    const next = { ...view, ...fields, version: view.version + 1 };
    const delta = diff(view, next);
    view = next;
    for (const listener of [...listeners]) listener(delta, view);
  }
  const actions: { kind: string; operationId: string }[] = [];
  const access = createAccess({
    state: {
      snapshot: () => view, history: () => ({ entries: [], next: null }), invalidate() {}, close() {},
      onDelta(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; }
    },
    actions: { capabilities: () => ({}), async submit(input) {
      actions.push(input as { kind: string; operationId: string });
      change({ frozen: true });
      return { status: "confirmed", duplicate: false, version: view.version, summary: "All work is frozen." };
    } },
    clock: steady.wall, steady: steady.steady, timers, bounds: defaults
  });

  let door!: RelayDoor;
  const pages: { line: Line; key: string; texts: string[] }[] = [];
  const log: RemoteEvent[] = [];
  const remote = createRemote({
    relay: `ws://${name}`, roomKey, serviceKey, knocks: [], clocks: steady, timers, log: event => { log.push(event); },
    takesDoor(take) { door = take({ mayAct: () => true, why: () => null, sent: { view: view => view, page: page => page, answer: outcome => outcome, search: true }, history: true }); },
    arrived(line, { browser, key }) {
      const session = door.begin({ id: `${browser}-${pages.length}`, expires: Date.now() + hourMs });
      const connection = session && door.open({ get waiting() { return line.waiting; }, send: text => line.send(text), close: () => line.finish(), cut: () => line.cut() }, session);
      if (!connection) return null;
      const page = { line, key: Buffer.from(key).toString("hex"), texts: [] as string[] };
      pages.push(page);
      // As the service does: first how this browser stands, and without that the page sends no action.
      line.send(JSON.stringify({ type: "account", now: view.now, epoch: 1, state: "signed_in", expires: view.now + 9_000_000, why: null, needs: "passkey", window: null }));
      line.firstView(connection.start);
      return { early: () => true, onText(text) { page.texts.push(text); connection.receive(text); }, closed: () => connection.closed() };
    }
  });
  remote.takeDoor(access.relay);
  let relay: Relay;
  async function start() {
    relay = createRelay({ name, rooms: [remote.workspace], page: { folder: dist }, behindProxy: false, log() {}, plain: true });
    await relay.listen(port, "127.0.0.1");
  }
  await start();
  remote.start();

  return {
    origin: `http://${name}`, workspace: remote.workspace, remote, pages, actions, log, change,
    // As a new start of the app at its host does. Nothing is kept.
    async restart() {
      await relay.stop();
      await start();
    },
    // Writes the record of #49 before the page loads, and tells the service whose key it is.
    async enrol(context: BrowserContext) {
      const blank = `http://${name}/blank`;
      await context.route(blank, route => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>x</title>" }));
      const page = await context.newPage();
      await page.goto(blank);
      const shown = await page.evaluate(async ({ place, servicePublic, workspace, knock, browser }) => {
        const pair = await crypto.subtle.generateKey({ name: "X25519" }, false, ["deriveBits"]) as CryptoKeyPair;
        const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
        await new Promise<void>((done, failed) => {
          const opening = indexedDB.open(place.database, 1);
          opening.onupgradeneeded = () => { opening.result.createObjectStore(place.store); };
          opening.onerror = () => failed(opening.error);
          opening.onblocked = () => failed(new Error("The database is in use"));
          opening.onsuccess = () => {
            const writing = opening.result.transaction(place.store, "readwrite");
            writing.objectStore(place.store).put({ privateKey: pair.privateKey, publicKey, servicePublic: new Uint8Array(servicePublic), workspace, knock, browser }, place.key);
            writing.onabort = () => failed(writing.error);
            writing.oncomplete = () => { opening.result.close(); done(); };
          };
        });
        return [...publicKey];
      }, { place: recordPlace, servicePublic, workspace: remote.workspace, knock, browser: browserId });
      await page.close();
      const digest = createHash("sha256").update(Buffer.from(knock, "base64url")).digest();
      remote.knocks([{ purpose: "browser", digest, key: Uint8Array.from(shown), browser: browserId }]);
      return Buffer.from(shown).toString("hex");
    },
    async stop() {
      try { await remote.stop(); } finally { await relay.stop(); }
    }
  };
}
