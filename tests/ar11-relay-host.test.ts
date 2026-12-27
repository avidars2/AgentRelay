// #52. The relay behind a host's router: TLS ends in front of it, X-Forwarded-Proto says how a request
// came, a connection without traffic is cut after 55 seconds, and the host may stop the process. The
// router is a stand-in made with Node alone, so this shows what the relay and the service do and not
// what a certain host does. Loopback and free ports only.
import assert from "node:assert/strict";
import { connect as connectPlain } from "node:net";
import { connect as connectTls } from "node:tls";
import { test, type TestContext } from "node:test";
import { claimHeader, subprotocols } from "../dashboard/src/live/contracts/channel.js";
import { readConfig } from "../relay/src/config.js";
import { createRelay } from "../relay/src/server.js";
import { name, pageFolder, readAnswer, requestText, script, startRelay, upgradeLines, type Lines } from "./ar11-relay-app-kit.js";
import { createRouter, openTab, realTime, startProgram, startService, until, type Router, type RouterOptions } from "./ar11-relay-host-kit.js";
import { person, room } from "./ar11-link-kit.js";
import { claimOf } from "./ar11-relay-kit.js";

const host = `Host: ${name}`;
const settings = (folder: string) => ({ AGENTRELAY_RELAY_NAME: name, AGENTRELAY_RELAY_ROOMS: room.workspace, AGENTRELAY_RELAY_PAGE: folder, PORT: "0" });

// The relay with the settings of the environment, and the router before it.
async function hosted(t: TestContext, more: Partial<RouterOptions> = {}, env: Record<string, string> = { AGENTRELAY_RELAY_BEHIND_PROXY: "yes" }) {
  const { port: wanted, host: address, ...options } = readConfig({ ...settings(pageFolder(t)), ...env });
  const relay = createRelay({ ...options, log() {} });
  t.after(() => relay.stop());
  const target = await relay.listen(wanted, address);
  return { relay, router: await createRouter(t, { target, ...more }) };
}
// One request through a door of the router. The answer ends with the connection, or with its head when
// it is a 101.
function ask(t: TestContext, router: Router, first: string, lines: Lines = [host], door: "https" | "http" = "https") {
  return new Promise<ReturnType<typeof readAnswer>>((done, failed) => {
    const socket = door === "http" ? connectPlain({ host: "127.0.0.1", port: router.httpPort })
      : connectTls({ host: "127.0.0.1", port: router.port, ca: router.cert, servername: name });
    t.after(() => socket.destroy());
    let got = "";
    socket.setEncoding("latin1");
    socket.on("error", failed);
    socket.on("data", data => { if ((got += data).startsWith("HTTP/1.1 101 ") && got.includes("\r\n\r\n")) done(readAnswer(got)); });
    socket.on("close", () => { try { done(readAnswer(got)); } catch (error) { failed(error as Error); } });
    socket.write(requestText(first, lines), "latin1");
  });
}
const claimLines = (challenge: string) => [host, ...upgradeLines, `Sec-WebSocket-Protocol: ${subprotocols.room}`, `${claimHeader}: ${claimOf(room, Buffer.from(challenge, "latin1"), { name })}`];

test("behind a router that ends TLS the relay answers under its own name only, and /health under every name", async t => {
  const { router } = await hosted(t);
  assert.equal((await ask(t, router, "GET /challenge HTTP/1.1")).body.length, 56);
  const other = "Host: other.example.com";
  for (const lines of [[other], [host, host], [host, other], [other, host], [other, `X-Forwarded-Host: ${name}`]]) for (const target of ["/", "/challenge"]) {
    const { status, body } = await ask(t, router, `GET ${target} HTTP/1.1`, lines);
    assert.deepEqual([status, body], [421, ""], `${target} ${lines}`);
  }
  assert.equal((await ask(t, router, "GET / HTTP/1.1", [other, ...upgradeLines])).status, 421);
  for (const door of ["https", "http"] as const) for (const line of [host, other]) {
    const { status, body } = await ask(t, router, "GET /health HTTP/1.1", [line], door);
    assert.deepEqual([status, body], [200, "ok"]);
  }
  assert.equal((await ask(t, router, "GET /health HTTP/1.1", [host, host])).status, 421);
});

test("the page comes through the router with the headers that the relay gives it", async t => {
  const { relay, router } = await hosted(t);
  const direct = await startRelay(t, { rooms: [room.workspace] });
  for (const target of ["/", "/assets/index-A1_b-2.js"]) {
    const page = await ask(t, router, `GET ${target} HTTP/1.1`);
    assert.equal(page.status, 200);
    // The same as without a router, whose headers another test compares with the document.
    const socket = connectPlain({ host: "127.0.0.1", port: direct.port });
    let text = "";
    socket.setEncoding("latin1").on("data", data => { text += data; });
    socket.write(requestText(`GET ${target} HTTP/1.1`));
    await new Promise(done => socket.on("close", done));
    assert.deepEqual(page, readAnswer(text));
  }
  const page = await ask(t, router, "GET / HTTP/1.1");
  assert.ok(page.body.includes(`<meta name="agentrelay-relay" content="wss://${name}" />`));
  for (const start of ["Content-Security-Policy: default-src 'none'", "X-Frame-Options: DENY", "Strict-Transport-Security: max-age=31536000", "Cache-Control: no-store"]) {
    assert.ok(page.headers.some(line => line.startsWith(start)), start);
  }
  assert.equal((await ask(t, router, "GET /assets/index-A1_b-2.js HTTP/1.1")).body, script);
  await until(() => relay.counts().connections === 0, "no connection stays");
});

test("what came over http is sent on to https, also when the client says that it came over https", async t => {
  const { relay, router } = await hosted(t);
  const pretends = "X-Forwarded-Proto: https";
  for (const lines of [[host], [host, pretends], [host, pretends, pretends]]) {
    for (const [target, to] of [["/", "/"], ["/challenge", "/challenge"], ["/secret?a=b", "/"]] as const) {
      const { status, headers, body } = await ask(t, router, `GET ${target} HTTP/1.1`, lines, "http");
      assert.deepEqual([status, headers.find(line => line.startsWith("Location: ")), body], [308, `Location: https://${name}${to}`, ""]);
    }
  }
  // A claim is not looked at there, and is still good over https.
  const lines = claimLines((await ask(t, router, "GET /challenge HTTP/1.1")).body);
  assert.equal((await ask(t, router, "GET / HTTP/1.1", [...lines, pretends], "http")).status, 308);
  assert.deepEqual([relay.counts().rooms, relay.counts().rememberedChallenges], [0, 0]);
  assert.equal((await ask(t, router, "GET / HTTP/1.1", lines)).status, 101);
  assert.equal(relay.counts().rooms, 1);
});

test("a router that adds its header to the client's, or sets none, gets no page and no WebSocket out of the relay", async t => {
  for (const [forwarded, lines, status] of [
    ["add", [], 200], ["add", ["X-Forwarded-Proto: https"], 308], ["add", ["X-Forwarded-Proto: http"], 308],
    ["none", [], 308], ["none", ["X-Forwarded-Proto: https", "X-Forwarded-Proto: https"], 308], ["none", ["X-Forwarded-Proto: https, https"], 308]
  ] as const) {
    const { router } = await hosted(t, { forwarded });
    assert.equal((await ask(t, router, "GET / HTTP/1.1", [host, ...lines])).status, status, `${forwarded} ${lines}`);
    const upgrade = await ask(t, router, "GET / HTTP/1.1", [host, ...lines, ...upgradeLines]);
    // 403: it was looked at, and offers no name.
    assert.equal(upgrade.status, status === 200 ? 403 : 308, `${forwarded} ${lines}`);
  }
});

test("without the setting for a proxy the forwarded header changes nothing", async t => {
  for (const env of [{}, { AGENTRELAY_RELAY_BEHIND_PROXY: "no" }] as Record<string, string>[]) {
    const { router } = await hosted(t, { forwarded: "none" }, env);
    const answers = [];
    for (const lines of [[], ["X-Forwarded-Proto: https"], ["X-Forwarded-Proto: http"], ["X-Forwarded-Proto: https", "X-Forwarded-Proto: http"]]) {
      answers.push(await ask(t, router, "GET / HTTP/1.1", [host, ...lines]));
    }
    // So behind a router it would serve the page over http too. The setting is needed there.
    assert.deepEqual(answers.map(answer => answer.status), [200, 200, 200, 200]);
    for (const answer of answers) assert.deepEqual(answer, answers[0]);
  }
});

test("the service and a page of the product meet through TLS and the router, and a large view passes", async t => {
  const { relay, router } = await hosted(t);
  const view = 900_000, who = person("phone");
  const service = startService(t, router, [who], realTime(), { view });
  await service.online();
  const tab = await openTab(t, router, who, realTime());
  await tab.live();
  assert.deepEqual([tab.views.map(text => text.length), relay.counts().webSockets], [[view], 2]);
  // The page's own text went the other way: without it the service would not have let the view through its window.
  const [, , line] = router.passed;
  assert.ok(line!.upgrade && line!.bytes.down > view && line!.bytes.up > 0, JSON.stringify(line));
  assert.ok(router.passed.every(item => item.door === "https"));
  service.state.change({ frozen: true });
  await until(() => service.remote.state === "connected" && tab.online, "both stay");
});

// Every time of the relay, the service and the page is that of the product, ten times as fast.
const speed = 10;
const idleMs = 55_000 / speed;

test("the beats keep every connection open at a router that cuts after 55 seconds without a frame", async t => {
  const program = await startProgram(t, pageFolder(t), { speed });
  const router = await createRouter(t, { target: program.port, idleMs });
  // The same relay behind a router that is less patient than the beat of 20 seconds.
  const hasty = await createRouter(t, { target: program.port, idleMs: 15_000 / speed });
  const people = [person("phone"), person("laptop")], [phone, laptop] = people as [typeof people[0], typeof people[0]];
  const service = startService(t, router, people, realTime(speed), { waits: browser => browser === "laptop" });
  await service.online();
  const tab = await openTab(t, router, phone!, realTime(speed));
  await tab.live();
  // One whose first view has not begun. There the channel sends the beats, and here the door.
  const waits = await openTab(t, router, laptop!, realTime(speed));
  await until(() => (waits.seen.at(-1) as { connected?: true }).connected === true, "the other page is connected");
  const cut = await openTab(t, hasty, phone!, realTime(speed));
  await cut.live();
  // A service without any page, on a relay of its own. Here nothing but the beats of the two passes.
  const quiet = await createRouter(t, { target: (await startProgram(t, pageFolder(t), { speed })).port, idleMs });
  const alone = startService(t, quiet, people, realTime(speed));
  await alone.online();
  const requests = router.passed.length + quiet.passed.length;
  const lines = [...router.passed, ...quiet.passed].filter(item => item.upgrade && !item.over);
  assert.equal(lines.length, 4);
  // Two and a half times as long as the router waits.
  await new Promise(done => setTimeout(done, 2.5 * idleMs));
  for (const line of lines) {
    assert.deepEqual([line.over, line.idle], [false, false], JSON.stringify(line));
    // In each of the two ways, so it does not matter which of them a router counts.
    assert.ok(line.longest.up < idleMs && line.longest.down < idleMs, JSON.stringify(line));
  }
  assert.equal(tab.online, true);
  for (const { remote, log } of [service, alone]) assert.deepEqual([remote.state, log.map(item => item.event)], ["connected", ["connected"]]);
  // None of it is a web request. A host that counts only those would call the relay unused.
  assert.equal(router.passed.length + quiet.passed.length, requests);
  // The router does cut, and the silence before it was the pause between two beats.
  assert.ok(hasty.passed.some(item => item.upgrade && item.idle));
});

test("when the host stops the relay, the service asks for it again by itself and so wakes it, and its pages come back", async t => {
  const folder = pageFolder(t);
  const programs = [await startProgram(t, folder)];
  const router = await createRouter(t, { target: programs[0]!.port, async wake() {
    programs.push(await startProgram(t, folder));
    return programs.at(-1)!.port;
  } });
  const stopRelay = () => {
    router.options.target = null;
    return programs.at(-1)!.stop();
  };
  const who = person("phone");
  const service = startService(t, router, [who], realTime());
  await service.online();
  const before = router.passed.length;
  assert.equal(await stopRelay(), 0);
  await until(() => service.log.length > 1 && service.remote.state === "connected", "the service is back");
  // No page and no person was there. The first request is the one that wakes the relay.
  const requests = router.passed.slice(before).map(item => item.first);
  assert.deepEqual([programs.length, requests[0], requests.at(-1)], [2, "GET /challenge HTTP/1.1", "GET / HTTP/1.1"]);
  // Its first wait is 1 to 1.5 seconds. The timer may be a little early by the other clock.
  const [, lost] = service.log;
  assert.ok(lost!.event === "lost" && service.log.at(-1)!.at - lost!.at >= 990, JSON.stringify(service.log));

  // The same with a page that is open. It has a wait of its own and may come before the service.
  const tab = await openTab(t, router, who, realTime());
  await tab.live();
  assert.equal(await stopRelay(), 0);
  await until(() => !tab.online, "the page has noticed");
  await tab.live();
  assert.deepEqual([service.remote.state, programs.length, tab.views.length], ["connected", 3, 2]);
});
