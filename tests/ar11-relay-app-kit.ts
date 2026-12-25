// The relay as its own app for tests: a real server on loopback with a free port, clients that
// write their bytes by hand, and WebSockets of `ws`. All of it ends with the test. No program
// is started. All keys are made up.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { WebSocket } from "ws";
import { claimHeader, subprotocols } from "../dashboard/src/live/contracts/channel.js";
import type { LogEntry } from "../relay/src/rooms.js";
import { httpLimits, type HttpLimits } from "../relay/src/limits.js";
import { createRelay, type RelayOptions } from "../relay/src/server.js";
import { encode, readFromRelay, type FromRelay, type FromService, type KnockEntry } from "../relay/src/wire.js";
import { claimOf, entry, made, roomKey, type ClaimFields } from "./ar11-relay-kit.js";

export const name = "agents.example.com";
export const pageOrigin = `https://${name}`;
export const key = roomKey("app");
export const script = "console.log(1);\n";
export const builtPage = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="agentrelay-mode" content="preview" />
    <script type="module" crossorigin src="/assets/index-A1_b-2.js"></script>
  </head>
  <body><div id="root"></div></body>
</html>
`;

export function temporary(t: TestContext) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "agentrelay-relay-")));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}
export function pageFolder(t: TestContext) {
  const folder = join(temporary(t), "page");
  mkdirSync(join(folder, "assets"), { recursive: true });
  writeFileSync(join(folder, "index.html"), builtPage);
  writeFileSync(join(folder, "assets", "index-A1_b-2.js"), script);
  return folder;
}

export async function startRelay(t: TestContext, more: Partial<RelayOptions> = {}, limits: Partial<HttpLimits> = {}) {
  const log: LogEntry[] = [];
  const relay = createRelay({ name, rooms: [key.workspace], page: { folder: pageFolder(t) }, behindProxy: false, log: item => log.push(item), ...more },
    { ...httpLimits, ...limits });
  t.after(() => relay.stop());
  const port = await relay.listen(0, "127.0.0.1");
  return { relay, port, log };
}
export type Running = Awaited<ReturnType<typeof startRelay>>;

// A connection whose bytes the test writes. `ended` resolves when it is closed, with all that came.
export function dial(t: TestContext, port: number, text = "") {
  const socket: Socket = connect({ port, host: "127.0.0.1", allowHalfOpen: true });
  t.after(() => socket.destroy());
  const started = performance.now();
  let got = "";
  socket.setEncoding("latin1");
  socket.on("data", data => { got += data; });
  socket.on("error", () => {});
  socket.on("end", () => socket.end());
  if (text) socket.write(text, "latin1");
  const ended = new Promise<{ text: string; ms: number }>(done => socket.on("close", () => done({ text: got, ms: performance.now() - started })));
  return { socket, ended, got: () => got, open: new Promise<void>(done => socket.once("connect", () => done())) };
}
export type Lines = readonly string[];
export const requestText = (first: string, lines: Lines = [`Host: ${name}`], body = "") => `${[first, ...lines].join("\r\n")}\r\n\r\n${body}`;
export function readAnswer(text: string) {
  const at = text.indexOf("\r\n\r\n");
  assert.ok(at > 0, `an answer came: ${JSON.stringify(text.slice(0, 80))}`);
  const [first, ...headers] = text.slice(0, at).split("\r\n");
  return { status: Number(first!.split(" ")[1]), first: first!, headers, body: text.slice(at + 4) };
}
export async function ask(t: TestContext, port: number, first: string, lines?: Lines, body?: string) {
  return readAnswer((await dial(t, port, requestText(first, lines, body)).ended).text);
}

export const upgradeLines = ["Upgrade: websocket", "Connection: Upgrade", "Sec-WebSocket-Version: 13", "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ=="];
export async function challengeOf(t: TestContext, port: number) {
  const { status, body } = await ask(t, port, "GET /challenge HTTP/1.1");
  assert.equal(status, 200);
  return Buffer.from(body, "latin1");
}
export const claimFor = async (t: TestContext, port: number, fields: ClaimFields = {}) => claimOf(key, await challengeOf(t, port), fields);

export type Client = ReturnType<typeof watch>;
function watch(t: TestContext, socket: WebSocket) {
  t.after(() => socket.terminate());
  const heard: Buffer[] = [];
  let changed = () => {};
  socket.on("message", data => { heard.push(data as Buffer); changed(); });
  socket.on("error", () => {});
  const closed = new Promise<{ code: number; reason: string }>(done => socket.on("close", (code, reason) => {
    done({ code, reason: reason.toString() });
    changed();
  }));
  return {
    socket, heard, closed,
    async until(ready: () => boolean) {
      const late = setTimeout(() => socket.terminate(), 10_000);
      while (!ready()) {
        assert.notEqual(socket.readyState, WebSocket.CLOSED, "closed while the test waited");
        await new Promise<void>(done => { changed = done; });
      }
      clearTimeout(late);
    }
  };
}
// The status is 101, that of a refusal, or 0 when the connection ended without an answer.
async function open(t: TestContext, port: number, protocols: string[], headers: Record<string, string>) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/`, protocols, { headers: { Host: name, ...headers } });
  const client = watch(t, socket);
  const status = await new Promise<number>(done => {
    socket.once("open", () => done(101));
    socket.once("unexpected-response", (_, response) => { done(response.statusCode!); socket.terminate(); });
    socket.once("close", () => done(0));
  });
  return { ...client, status };
}
export async function service(t: TestContext, port: number, ...knocks: KnockEntry[]) {
  const client = await open(t, port, [subprotocols.room], { [claimHeader]: await claimFor(t, port) });
  assert.equal(client.status, 101);
  const items = (): FromRelay[] => client.heard.map(bytes => readFromRelay(bytes)!);
  const say = (item: FromService) => client.socket.send(encode(item));
  say({ kind: "knocks", entries: knocks });
  const opened = () => items().filter(item => item.kind === "open");
  return {
    ...client, say, items, opened,
    async admit(count: number) {
      await client.until(() => opened().length >= count);
      const n = opened()[count - 1]!.n;
      say({ kind: "admit", n });
      return n;
    }
  };
}
export const offerOf = (knock: Uint8Array) => [subprotocols.channel, key.workspace, Buffer.from(knock).toString("base64url")];
export const browser = (t: TestContext, port: number, knock: Uint8Array, headers: Record<string, string> = {}) =>
  open(t, port, offerOf(knock), { Origin: pageOrigin, ...headers });
// A service and an admitted browser. The first answer of the service has shown that the list of
// knocks has arrived.
export async function pair(t: TestContext, port: number) {
  const knock = made("knock app");
  const home = await service(t, port, entry(knock));
  const page = await arrive(() => browser(t, port, knock));
  const n = await home.admit(1);
  // The relay takes what one socket sends in order, so what comes back shows that it has admitted.
  home.say({ kind: "data", n, bytes: Uint8Array.of(1) });
  await page.until(() => page.heard.length === 1);
  return { knock, home, page, n };
}
// The list of knocks travels on another connection, so the first tries may be too early.
export async function arrive<T extends { status: number }>(go: () => Promise<T>): Promise<T> {
  for (let tries = 0; ; tries++) {
    const client = await go();
    if (client.status !== 403 || tries > 50) {
      assert.equal(client.status, 101);
      return client;
    }
    await new Promise(done => setTimeout(done, 10));
  }
}
export async function eventually(ready: () => boolean, what: string) {
  for (let waited = 0; !ready(); waited += 10) {
    assert.ok(waited < 10_000, what);
    await new Promise(done => setTimeout(done, 10));
  }
}
