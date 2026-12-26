// Stands for the relay and the service together, on loopback with a free port. The page and
// its headers are those that the relay writes, the sealed end is the service's own, and what
// the service says is up to the test. All keys are made up.
import type { BrowserContext } from "@playwright/test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { createPublicKey } from "node:crypto";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import { loadPage, pageHeaders } from "../../../relay/src/page";
import { createServiceEnds, type ServiceEnd } from "../../../src/dashboard/remote/channel";
import { privateKeyOf } from "../../../src/dashboard/remote/seal";
import type { WorkspaceView } from "../../src/contracts";
import { fixture } from "../../src/fixtures";
import { subprotocols } from "../../src/live/contracts/channel";
import { protocolVersion } from "../../src/live/contracts/wire";
import { recordPlace } from "../../src/live/remote/keys";
import { browserId, mayComeEarly } from "./remote-tab";

export const dist = fileURLToPath(new URL("../../dist", import.meta.url));
export const workspace = Buffer.alloc(32, 1).toString("base64url");
export const knock = Buffer.alloc(32, 2).toString("base64url");
const key = privateKeyOf(Buffer.alloc(32, 7));
const servicePublic = [...Buffer.from(createPublicKey(key).export({ format: "jwk" }).x!, "base64url")];

export type Text = { type: string; id: number; body: string; query: string };
export type Tab = { socket: WebSocket; end: ServiceEnd; browserKey: string; texts: Text[] };
type Options = {
  // Leaves out what only a header can forbid, as a host that serves files only might.
  frameable?: boolean;
  // As the service of this computer writes the page: no word of a relay.
  local?: boolean;
  // Sends the first view at once.
  first?: boolean;
  onText?(tab: Tab, text: Text): void;
};

export async function serve(options: Options = {}) {
  if (!existsSync(`${dist}/index.html`)) throw Error("Run npm run build in the dashboard folder first");
  const { first = true } = options;
  let answer: (request: IncomingMessage, response: ServerResponse) => void = (_, response) => { response.end(); };
  const server = createServer((request, response) => answer(request, response));
  await new Promise<void>(done => { server.listen(0, "127.0.0.1", done); });
  const name = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  const own = { name, rooms: [workspace], secure: false };
  const files = loadPage(dist, own);
  const headers = pageHeaders(own).filter(([title]) => !options.frameable || !["Content-Security-Policy", "X-Frame-Options"].includes(title));
  const asked: string[] = [];
  answer = (request, response) => {
    const target = request.url!;
    asked.push(target);
    // Only so that a test can write the record under this address before the page is there.
    if (target === "/blank") return void response.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html><title>x</title>");
    const file = files.get(target);
    if (!file) return void response.writeHead(404).end();
    const body = options.local && target === "/"
      ? readFileSync(`${dist}/index.html`, "utf8").replace('content="preview"', 'content="live"') : file.body;
    response.writeHead(200, [...headers, ["Content-Type", file.type], ["Cache-Control", file.cache]].flat()).end(body);
  };

  const steady = { wall: () => Date.now(), steady: () => performance.now() };
  const timers = { set: (run: () => void, ms: number) => setTimeout(run, ms), clear: (handle: unknown) => clearTimeout(handle as NodeJS.Timeout) };
  const ends = createServiceEnds({ key, workspace: Buffer.alloc(32, 1), clocks: steady, timers, onRepeatedKey() {} });
  const tabs: Tab[] = [];
  const offers: string[] = [];
  let view: WorkspaceView = { ...fixture("Normal day"), mode: "live", name: "River Studio" };
  const say = (tab: Tab, frame: object) => tab.end.say(JSON.stringify(frame));
  const snapshot = (tab: Tab) => {
    say(tab, { type: "snapshot", protocol: protocolVersion, now: view.now, view });
    tab.end.doorStarted();
  };
  const sockets = new WebSocketServer({ noServer: true, perMessageDeflate: false, handleProtocols: names => [...names][0]! });
  server.on("upgrade", (request, socket, head) => {
    const offered = request.headers["sec-websocket-protocol"] ?? "";
    offers.push(`${request.url} ${offered}`);
    // As the document says: exactly these three, from the page's own origin.
    if (request.url !== "/" || offered.replaceAll(" ", "") !== [subprotocols.channel, workspace, knock].join(",") || request.headers.origin !== `http://${name}`) {
      return void socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    }
    sockets.handleUpgrade(request, socket, head, opened => {
      const tab = { socket: opened, browserKey: "", texts: [] } as unknown as Tab;
      tab.end = ends.open({
        socket: { send: bytes => opened.send(bytes), close: () => opened.close() }, extensions: opened.extensions, early: mayComeEarly,
        arrived(browserKey) {
          tab.browserKey = Buffer.from(browserKey).toString("hex");
          tabs.push(tab);
          // As the service does: first how this browser stands, and without that the page sends no action.
          if (first) queueMicrotask(() => {
            say(tab, { type: "account", now: view.now, epoch: 1, state: "signed_in", expires: view.now + 9_000_000, why: null, needs: "passkey", window: null });
            snapshot(tab);
          });
          return "accept";
        },
        onText(text) {
          const frame = JSON.parse(text) as Text;
          tab.texts.push(frame);
          options.onText?.(tab, frame);
        },
        onReady() { while (tab.end.step()); }, onEnd() {}
      })!;
      opened.on("message", (data, binary) => tab.end.receive(binary ? new Uint8Array(data as Buffer) : String(data)));
      opened.on("close", () => tab.end.closed());
      opened.on("error", () => {});
    });
  });

  return {
    origin: `http://${name}`, name, asked, offers, tabs, say, snapshot,
    change(fields: Partial<WorkspaceView>) { view = { ...view, version: view.version + 1, ...fields }; },
    // Without a goodbye, as when a network goes away.
    cut() { for (const { socket } of tabs) socket.terminate(); },
    // Writes the record of #49 before the page loads. The key is made in the browser and never leaves it.
    async enrol(context: BrowserContext) {
      const page = await context.newPage();
      await page.goto(`http://${name}/blank`);
      const shown = await page.evaluate(async ({ place, servicePublic, workspace, knock, browser }) => {
        const pair = await crypto.subtle.generateKey({ name: "X25519" }, false, ["deriveBits"]) as CryptoKeyPair;
        const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
        await new Promise<void>((done, failed) => {
          const opening = indexedDB.open(place.database, 1);
          opening.onupgradeneeded = () => { opening.result.createObjectStore(place.store); };
          opening.onerror = () => failed(opening.error);
          opening.onsuccess = () => {
            const writing = opening.result.transaction(place.store, "readwrite");
            writing.objectStore(place.store).put({ privateKey: pair.privateKey, publicKey, servicePublic: new Uint8Array(servicePublic), workspace, knock, browser }, place.key);
            writing.oncomplete = () => { opening.result.close(); done(); };
          };
        });
        return [...publicKey];
      }, { place: recordPlace, servicePublic, workspace, knock, browser: browserId });
      await page.close();
      return Buffer.from(shown).toString("hex");
    },
    async stop() {
      ends.stop();
      for (const client of sockets.clients) client.terminate();
      sockets.close();
      server.closeAllConnections();
      await new Promise(done => { server.close(done); });
    }
  };
}
export type Served = Awaited<ReturnType<typeof serve>>;

// The files of the build that hold the code of the sealed channel.
export const sealedFiles = () => readdirSync(`${dist}/assets`)
  .filter(file => file.endsWith(".js") && readFileSync(`${dist}/assets/${file}`, "utf8").includes(subprotocols.channel)).map(file => `/assets/${file}`);
