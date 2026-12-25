// #48, step 4a. The relay as its own app over HTTP: its answers, the page and the limits of
// connections. Every server and client is on loopback with a free port. No program is started.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { claimHeader, subprotocols } from "../dashboard/src/live/contracts/channel.js";
import { httpLimits } from "../relay/src/limits.js";
import { loadPage } from "../relay/src/page.js";
import { createRelay } from "../relay/src/server.js";
import { OptionError } from "../relay/src/core.js";
import { relayLimits } from "../relay/src/wire.js";
import {
  arrive, ask, browser, builtPage, challengeOf, claimFor, dial, eventually, key, name, offerOf, pageFolder, pair, readAnswer, requestText, script,
  service, startRelay, temporary, upgradeLines
} from "./ar11-relay-app-kit.js";
import { claimOf, createRig, entry, made, roomKey } from "./ar11-relay-kit.js";

const host = `Host: ${name}`;
const refusal = ["Content-Length: 0", "Cache-Control: no-store"];

test("the document names the limits of the app", () => {
  const text = readFileSync("docs/ar11/channel.md", "utf8").split("### The relay as its own app")[1]!.split("\n## ")[0]!;
  const n = (value: number) => value.toLocaleString("en");
  for (const row of [
    `| Time for the headers of a request | ${n(httpLimits.headersMs)} ms, looked at every ${n(httpLimits.checkMs)} ms | 408 |`,
    `| Time for an answer to leave | ${n(httpLimits.answerMs)} ms | The connection is cut |`,
    `| Target and headers of a request | Fewer than ${n(httpLimits.headerBytes)} bytes together, without the \`: \` and the line ends | 431 |`,
    `| Connections that are no WebSocket | ${n(httpLimits.ordinary)} | The oldest without an answer is cut. If more than ${httpLimits.answers} have an answer on its way, the oldest of those |`,
    `| WebSockets | ${n(httpLimits.webSockets)} | 503 |`,
    `| Connections in all | ${n(httpLimits.sockets)} | The new one is closed without an answer |`,
    `| Files that the system lets the process open | At least ${n(httpLimits.openFiles)} | The relay does not start |`,
    `| Pings and pongs of one WebSocket | ${httpLimits.pingsAtOnce} at once, and one more for every second | It is cut without a code |`,
    `| Pieces of one message | ${httpLimits.fragments} frames, and ${n(httpLimits.chunks)} parts as they come from the network | 4102, or 4001 for the service |`
  ]) assert.ok(text.includes(row), row);
  assert.equal(httpLimits.pingsPerSecond, 1);
  // Room for the connections that are closing, so that WebSockets alone never fill the server.
  assert.ok(httpLimits.webSockets + 2 * httpLimits.ordinary <= httpLimits.sockets);
  assert.ok(httpLimits.sockets + 100 <= httpLimits.openFiles);
  assert.equal(2 * httpLimits.answers, httpLimits.ordinary);
  // A room is a sixteenth of all, and there may be sixteen.
  assert.equal(relayLimits.connections * relayLimits.rooms, httpLimits.webSockets);
  assert.ok(text.includes("at most 512 files and 67,108,864 bytes"));
});

test("Q1 to Q3: name, target and method, in this order", async t => {
  const { port, log, relay } = await startRelay(t);
  const other = "Host: other.example.com";
  const cases: [string, string[] | undefined, number][] = [
    ["GET /challenge HTTP/1.1", [], 421],
    ["GET /challenge HTTP/1.0", [], 421],
    ["GET /challenge HTTP/1.1", [host, host], 421],
    ["GET /challenge HTTP/1.1", [host, other], 421],
    ["GET /challenge HTTP/1.1", ["Host: Agents.example.com"], 421],
    ["GET /challenge HTTP/1.1", [`${host}.`], 421],
    ["GET /challenge HTTP/1.1", [`${host}:443`], 421],
    ["GET /challenge HTTP/1.1", [`${host}:8443`], 421],
    ["GET /challenge HTTP/1.1", ["Host:"], 421],
    // Node by itself drops what comes after the first 1,000 headers.
    ["GET /challenge HTTP/1.1", [host, ...Array.from({ length: 2_000 }, () => "a: b"), host], 421],
    ["GET /challenge HTTP/1.1", [other], 421],
    ["GET /challenge HTTP/1.1", [other, `X-Forwarded-Host: ${name}`], 421],
    [`GET https://${name}/challenge HTTP/1.1`, [host], 421],
    [`GET https://${name}/challenge HTTP/1.1`, [other], 421],
    ["OPTIONS * HTTP/1.1", [host], 421],
    [`CONNECT ${name}:443 HTTP/1.1`, [host], 421],
    ["GET / HTTP/1.1", [other], 421],
    ["GET /x HTTP/1.1", [other], 421],
    ["POST /challenge HTTP/1.1", [other], 421],
    ...["/Challenge", "/challenge/", "/challenge?", "/challenge?a=1", "/%63hallenge", "//challenge", "/x", "/index.html", "/?a=1", "/health?", "/health/", "/assets", "/assets/"]
      .map((target): [string, undefined, number] => [`GET ${target} HTTP/1.1`, undefined, 404]),
    ["POST /x HTTP/1.1", undefined, 404],
    ...["HEAD", "POST", "OPTIONS", "PUT", "DELETE", "TRACE"].flatMap(method => ["/challenge", "/health", "/", "/assets/index-A1_b-2.js"]
      .map((target): [string, undefined, number] => [`${method} ${target} HTTP/1.1`, undefined, 405])),
    ["POST /challenge HTTP/1.1", [host, "Content-Length: 5"], 405],
    // Node alone would answer these two with 100 and 417.
    ["POST /challenge HTTP/1.1", [host, "Expect: 100-continue", "Content-Length: 5"], 405],
    ["POST /challenge HTTP/1.1", [host, "Expect: something"], 405]
  ];
  for (const [first, lines, status] of cases) {
    const answer = await ask(t, port, first, lines);
    assert.deepEqual({ status: answer.status, headers: answer.headers, body: answer.body },
      { status, headers: [...refusal, ...(status === 405 ? ["Allow: GET"] : []), "Connection: close"], body: "" }, `${first} ${lines ?? ""}`);
  }
  await relay.stop();
  const counted = Object.fromEntries(log.flatMap(item => item.event === "refused" ? [[item.kind, item.times]] : []));
  assert.deepEqual(counted, Object.fromEntries([["otherName", 421], ["path", 404], ["method", 405]].map(([kind, status]) => [kind, cases.filter(item => item[2] === status).length])));
});

test("GET /health answers under every name, and nothing else does", async t => {
  const { port } = await startRelay(t);
  for (const lines of [[host], ["Host: 10.0.0.1:8080"], ["Host: other.example.com"]]) {
    const answer = await ask(t, port, "GET /health HTTP/1.1", lines);
    assert.deepEqual(answer, { status: 200, first: "HTTP/1.1 200 OK", body: "ok",
      headers: ["Content-Type: text/plain", "Content-Length: 2", "Cache-Control: no-store", "X-Content-Type-Options: nosniff", "Connection: close"] });
  }
  for (const [first, lines, status] of [["GET /health HTTP/1.1", [], 421], ["GET /health HTTP/1.1", [host, host], 421], ["GET /health? HTTP/1.1", ["Host: a"], 421],
    ["HEAD /health HTTP/1.1", ["Host: a"], 421], ["POST /health HTTP/1.1", ["Host: a"], 421], ["GET http://a/health HTTP/1.1", ["Host: a"], 421],
    ["GET /health HTTP/1.1", ["Host: a", ...upgradeLines], 421], ["GET /health HTTP/1.1", [host, ...upgradeLines], 404]] as const) {
    assert.equal((await ask(t, port, first, lines)).status, status, first);
  }
});

test("the good answer to GET /challenge, also to a request with a body that never comes", async t => {
  const { port } = await startRelay(t);
  const seen = new Set<string>();
  for (const lines of [[host, "Accept-Encoding: identity"], [host, "Content-Length: 1000000"], [host, "Transfer-Encoding: chunked"], [host, "Expect: 100-continue", "Content-Length: 9"]]) {
    const answer = await ask(t, port, "GET /challenge HTTP/1.1", lines);
    assert.equal(answer.first, "HTTP/1.1 200 OK");
    assert.deepEqual(answer.headers, ["Content-Type: application/octet-stream", "Content-Length: 56", "Cache-Control: no-store", "X-Content-Type-Options: nosniff", "Connection: close"]);
    assert.equal(answer.body.length, 56);
    seen.add(answer.body);
  }
  assert.equal(seen.size, 4);
});

test("a request that is no HTTP gets a short answer, and so does one that is too large", async t => {
  const { port } = await startRelay(t);
  for (const [text, status] of [
    ["\x16\x03\x01\x02\x00\x01\x00\x01\xfc\x03\x03\r\n\r\n", 400], ["GET /\0 HTTP/1.1\r\n\r\n", 400], ["GET /assets/\xe9 HTTP/1.1\r\n\r\n", 400], ["hello\r\n\r\n", 400],
    // A folded line and a bare line end.
    [requestText("GET / HTTP/1.1", [host, "Origin: https://a", " b"]), 400], [`GET / HTTP/1.1\n${host}\n\n`, 400],
    [requestText("GET /challenge HTTP/1.1", [host, "Content-Length: 1", "Content-Length: 2"]), 400],
    [requestText("GET /challenge HTTP/1.1", [host, "Content-Length: 1", "Transfer-Encoding: chunked"]), 400],
    [requestText("GET /challenge HTTP/1.1", [host, `Cookie: ${"a".repeat(httpLimits.headerBytes)}`]), 431],
    [`GET /${"a".repeat(httpLimits.headerBytes)}`, 431]
  ] as const) {
    const answer = readAnswer((await dial(t, port, text).ended).text);
    assert.deepEqual(answer, { status, first: status === 400 ? "HTTP/1.1 400 Bad Request" : "HTTP/1.1 431 Request Header Fields Too Large", headers: [...refusal, "Connection: close"], body: "" }, JSON.stringify(text.slice(0, 40)));
  }
  // At the bound. Only the target, the names and the values count.
  const rest = httpLimits.headerBytes - ["/challenge", "Host", name, "Cookie"].join("").length;
  for (const [size, status] of [[rest - 1, 200], [rest, 431]] as const) {
    assert.equal((await ask(t, port, "GET /challenge HTTP/1.1", [host, `Cookie: ${"a".repeat(size)}`])).status, status);
  }
});

test("a connection gets one answer, whatever else it asks", async t => {
  const { port } = await startRelay(t);
  const one = requestText("GET /health HTTP/1.1");
  for (const more of [one, requestText("GET / HTTP/1.1", [host, ...upgradeLines]), "rubbish\r\n\r\n"]) {
    const { text } = await dial(t, port, one + more).ended;
    assert.equal(text.split("HTTP/1.1").length, 2);
    assert.ok(text.endsWith("\r\n\r\nok"));
  }
});

test("what comes after a request neither cuts its answer nor counts", async t => {
  const folder = pageFolder(t);
  writeFileSync(join(folder, "assets", "large.txt"), Buffer.alloc(8 * 1_048_576, "a"));
  const { port, relay, log } = await startRelay(t, { page: { folder } });
  const large = await dial(t, port, `${requestText("GET /assets/large.txt HTTP/1.1")}rubbish\r\n\r\n`).ended;
  assert.equal(readAnswer(large.text).body.length, 8 * 1_048_576);
  await dial(t, port, requestText("GET /x HTTP/1.1") + requestText("GET /x HTTP/1.1")).ended;
  await relay.stop();
  assert.deepEqual(log.filter(item => item.event === "refused"), [{ event: "refused", kind: "path", times: 1 }]);
});

test("a client that resets its connection ends nothing else and is no refusal by itself", async t => {
  const { port, relay, log } = await startRelay(t);
  const half = dial(t, port, "GET / HT");
  await half.open;
  await eventually(() => relay.counts().connections === 1, "it is open");
  half.socket.resetAndDestroy();
  await eventually(() => relay.counts().connections === 0, "it is gone");
  for (let i = 0; i < 100; i++) {
    const one = dial(t, port);
    await one.open;
    one.socket.write(requestText("GET /x HTTP/1.1", [host, ...upgradeLines]), () => one.socket.resetAndDestroy());
    await one.ended;
  }
  assert.equal((await ask(t, port, "GET /health HTTP/1.1")).status, 200);
  await relay.stop();
  assert.ok(!log.some(item => item.event === "refused" && item.kind === "badRequest"));
});

test("a stopped core counts no refusal and leaves no timer", () => {
  const { core, time, log } = createRig();
  core.refused("path");
  core.stop();
  core.refused("path");
  assert.deepEqual([time.pending(), log.at(-1)], [0, { event: "stopped" }]);
});

test("the page is served from memory by exact path with its headers", async t => {
  const folder = pageFolder(t);
  writeFileSync(join(folder, ".hidden.js"), "hidden");
  mkdirSync(join(folder, ".git"));
  writeFileSync(join(folder, ".git", "config.txt"), "hidden");
  writeFileSync(join(folder, "robots.txt"), "robots");
  mkdirSync(join(folder, "assets", "more"));
  writeFileSync(join(folder, "assets", "more", "a.txt"), "more");
  const { port } = await startRelay(t, { page: { folder } });
  rmSync(folder, { recursive: true });
  const policy = `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; worker-src 'none'; connect-src wss://${name}; manifest-src 'self'; base-uri 'none'; form-action 'none'`;
  const headers = (type: string, length: number, cache: string) => [`Content-Type: ${type}`, `Content-Length: ${length}`, `Cache-Control: ${cache}`,
    `Content-Security-Policy: ${policy}; frame-ancestors 'none'`, "X-Frame-Options: DENY", "X-Content-Type-Options: nosniff", "Referrer-Policy: no-referrer",
    "Cross-Origin-Opener-Policy: same-origin", "Cross-Origin-Resource-Policy: same-origin", "Strict-Transport-Security: max-age=31536000", "Connection: close"];
  const page = await ask(t, port, "GET / HTTP/1.1");
  assert.equal(page.body, builtPage
    .replace("<head>", `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`)
    .replace('<meta name="agentrelay-mode" content="preview" />', `<meta name="agentrelay-mode" content="live" />
    <meta name="agentrelay-relay" content="wss://${name}" />
    <meta name="agentrelay-workspace" content="${key.workspace}" />`));
  assert.deepEqual([page.status, page.headers], [200, headers("text/html; charset=utf-8", page.body.length, "no-store")]);
  const asset = await ask(t, port, "GET /assets/index-A1_b-2.js HTTP/1.1");
  assert.deepEqual([asset.status, asset.body, asset.headers], [200, script, headers("text/javascript; charset=utf-8", script.length, "private, max-age=31536000, immutable")]);
  assert.deepEqual((await ask(t, port, "GET /robots.txt HTTP/1.1")).headers[2], "Cache-Control: no-store");
  // Only the names directly in assets/ come from the build.
  assert.deepEqual((await ask(t, port, "GET /assets/more/a.txt HTTP/1.1")).headers[2], "Cache-Control: no-store");
  // An Upgrade to something else is an ordinary request, and so is one that Connection does not name.
  const upgrade = "Connection: Upgrade";
  for (const lines of [["Upgrade: h2c", upgrade], ["Upgrade: websocket, h2c", upgrade], ["Upgrade: websocket", "Upgrade: websocket", upgrade], ["Upgrade: websocket", "Upgrade: h2c", upgrade],
    ["Upgrade: websocket"], ["Upgrade: websocket", "Connection: keep-alive"], ["Upgrade: websocket", "Connection: close"]]) {
    assert.equal((await ask(t, port, "GET / HTTP/1.1", [host, ...lines, ...upgradeLines.slice(2)])).status, 200, `${lines}`);
  }
  for (const target of ["/.hidden.js", "/.git/config.txt", "/assets/../index.html", "/assets/../../page/index.html", "/../page/index.html", "/..", "/%2e%2e/page/index.html", "/assets/%2e%2e/index.html",
    "/assets%2findex-A1_b-2.js", "/assets\\index-A1_b-2.js", "/assets/index-A1_b-2.js%00", "/assets/index-A1_b-2.js?a", "/ASSETS/index-A1_b-2.js", "/assets//index-A1_b-2.js", "/./", "/__proto__", "/constructor"]) {
    const answer = await ask(t, port, `GET ${target} HTTP/1.1`);
    assert.deepEqual([answer.status, answer.body], [404, ""], target);
  }
});

test("a folder that holds anything but a fresh page is refused, without a path in the error", t => {
  const options = { name, rooms: [key.workspace, made("two").toString("base64url")], secure: true };
  const read = loadPage(pageFolder(t), options);
  assert.ok(read.get("/")!.body.toString().includes(`content="${options.rooms.join(" ")}"`));
  const outside = join(temporary(t), "outside.txt");
  writeFileSync(outside, "outside");
  const large = 64 * 1_048_576;
  const sizeOf = (folder: string) => statSync(join(folder, "index.html")).size + script.length;
  const faults: ((folder: string) => void)[] = [
    folder => symlinkSync(outside, join(folder, "assets", "a.txt")),
    folder => symlinkSync(join(folder, "assets"), join(folder, "more")),
    folder => writeFileSync(join(folder, "a.php"), ""),
    folder => writeFileSync(join(folder, "noend"), ""),
    folder => writeFileSync(join(folder, "a b.js"), ""),
    folder => writeFileSync(join(folder, "a%2e.js"), ""),
    folder => rmSync(join(folder, "index.html")),
    folder => writeFileSync(join(folder, "index.html"), "<html></html>"),
    folder => writeFileSync(join(folder, "index.html"), builtPage + builtPage),
    folder => writeFileSync(join(folder, "index.html"), builtPage.replace("<head>", "")),
    folder => writeFileSync(join(folder, "index.html"), builtPage.replace(/<meta name="agentrelay-mode".*>/, "")),
    folder => writeFileSync(join(folder, "index.html"), builtPage.replace("</head>", '<meta name="agentrelay-mode" content="live" /></head>')),
    folder => writeFileSync(join(folder, "index.html"), read.get("/")!.body),
    folder => { for (let i = 0; i < 511; i++) writeFileSync(join(folder, `${i}.txt`), ""); },
    folder => {
      writeFileSync(join(folder, "a.txt"), "");
      truncateSync(join(folder, "a.txt"), large - sizeOf(folder) + 1);
    },
    // Neither can be read, so it was refused by the sizes alone.
    folder => {
      writeFileSync(join(folder, "a.txt"), "a");
      chmodSync(join(folder, "a.txt"), 0);
      writeFileSync(join(folder, "z.txt"), "");
      truncateSync(join(folder, "z.txt"), 8 * 1_073_741_824);
    }
  ];
  const texts = [/a link/, /a link/, /a kind of file/, /a kind of file/, /a name/, /a name/, /no built page/, ...Array.from({ length: 6 }, () => /no fresh build/), /is larger/, /is larger/, /is larger/];
  assert.equal(texts.length, faults.length);
  for (const [i, fault] of faults.entries()) {
    const folder = pageFolder(t);
    fault(folder);
    assert.throws(() => loadPage(folder, options), (error: Error) => error instanceof OptionError && texts[i]!.test(error.message) && !error.message.includes(folder), `${i}`);
  }
  assert.throws(() => loadPage(join(outside, "..", "none"), options), { code: "ENOENT" });
  const exact = pageFolder(t);
  writeFileSync(join(exact, "a.txt"), "");
  truncateSync(join(exact, "a.txt"), large - sizeOf(exact));
  assert.equal(loadPage(exact, options).get("/a.txt")!.body.length, large - sizeOf(exact));
  const most = pageFolder(t);
  for (let i = 0; i < 510; i++) writeFileSync(join(most, `${i}.txt`), "");
  assert.equal(loadPage(most, options).size, 512);
});

test("a relay whose page is elsewhere serves none, and lets in browsers of that origin", async t => {
  const { port } = await startRelay(t, { page: { origin: "https://page.example.com" } });
  for (const target of ["/", "/index.html", "/assets/index-A1_b-2.js"]) assert.equal((await ask(t, port, `GET ${target} HTTP/1.1`)).status, 404, target);
  const knock = made("knock elsewhere");
  await service(t, port, entry(knock));
  await arrive(() => browser(t, port, knock, { Origin: "https://page.example.com" }));
  assert.equal((await browser(t, port, knock)).status, 403);
});

test("behind a proxy only https passes, and without one the header says nothing", async t => {
  const proxied = await startRelay(t, { behindProxy: true });
  for (const [first, target] of [["GET / HTTP/1.1", "/"], ["GET /challenge HTTP/1.1", "/challenge"], ["GET /assets/index-A1_b-2.js HTTP/1.1", "/assets/index-A1_b-2.js"],
    ["POST /challenge HTTP/1.1", "/challenge"], ["GET /secret?a=b HTTP/1.1", "/"], ["GET //evil.example.com HTTP/1.1", "/"]] as const) {
    for (const lines of [["X-Forwarded-Proto: http"], [], ["X-Forwarded-Proto: HTTPS"], ["X-Forwarded-Proto: https, http"], ["X-Forwarded-Proto: https", "X-Forwarded-Proto: https"]]) {
      const answer = await ask(t, proxied.port, first, [host, ...lines]);
      assert.deepEqual([answer.first, answer.headers], ["HTTP/1.1 308 Permanent Redirect", [...refusal, `Location: https://${name}${target}`, "Connection: close"]]);
    }
  }
  const secure = [host, "X-Forwarded-Proto: https"];
  assert.equal((await ask(t, proxied.port, "GET / HTTP/1.1", secure)).status, 200);
  assert.equal((await ask(t, proxied.port, "GET /secret HTTP/1.1", secure)).status, 404);
  for (const lines of [["Host: a", "X-Forwarded-Proto: http"], [host, "X-Forwarded-Proto: http"], [host]]) {
    assert.equal((await ask(t, proxied.port, "GET /health HTTP/1.1", lines)).body, "ok");
  }
  assert.equal((await ask(t, proxied.port, "GET / HTTP/1.1", ["Host: a", "X-Forwarded-Proto: http"])).status, 421);
  // A claim that came over http is not looked at, and is still good over https.
  const challenge = readAnswer((await dial(t, proxied.port, requestText("GET /challenge HTTP/1.1", secure)).ended).text).body;
  const lines = [host, ...upgradeLines, `Sec-WebSocket-Protocol: ${subprotocols.room}`, `${claimHeader}: ${claimOf(key, Buffer.from(challenge, "latin1"))}`];
  assert.equal((await ask(t, proxied.port, "GET / HTTP/1.1", [...lines, "X-Forwarded-Proto: http"])).status, 308);
  const right = dial(t, proxied.port, requestText("GET / HTTP/1.1", [...lines, "X-Forwarded-Proto: wss"]));
  await eventually(() => right.got().includes("\r\n\r\n"), "an answer");
  assert.ok(right.got().startsWith("HTTP/1.1 101 "));

  const direct = await startRelay(t);
  assert.equal((await ask(t, direct.port, "GET / HTTP/1.1", [host, "X-Forwarded-Proto: http"])).status, 200);
});

test("an upgrade: target, method, key, version and body come before the claim, which stays good", async t => {
  const { port, relay } = await startRelay(t);
  const right = [host, ...upgradeLines, `Sec-WebSocket-Protocol: ${subprotocols.room}`, `${claimHeader}: ${await claimFor(t, port)}`];
  const without = (start: string) => right.filter(line => !line.startsWith(start));
  const cases: [string, string[], number][] = [
    ["GET / HTTP/1.1", right.slice(1), 421],
    ["GET /challenge HTTP/1.1", right, 404], ["GET /x HTTP/1.1", right, 404], ["GET /?a=1 HTTP/1.1", right, 404], ["POST /x HTTP/1.1", right, 404],
    ["POST / HTTP/1.1", right, 405], ["HEAD / HTTP/1.1", right, 405],
    ["GET / HTTP/1.0", right, 400], ["GET / HTTP/2.0", right, 400],
    ["GET / HTTP/1.1", without("Sec-WebSocket-Key"), 400], ["GET / HTTP/1.1", [...without("Sec-WebSocket-Key"), "Sec-WebSocket-Key: short=="], 400],
    ["GET / HTTP/1.1", [...right, upgradeLines[3]!], 400],
    ["GET / HTTP/1.1", without("Sec-WebSocket-Version"), 400], ["GET / HTTP/1.1", [...without("Sec-WebSocket-Version"), "Sec-WebSocket-Version: 8"], 400],
    ["GET / HTTP/1.1", [...right, upgradeLines[2]!], 400],
    ["GET / HTTP/1.1", [...right, "Content-Length: 5"], 400], ["GET / HTTP/1.1", [...right, "Transfer-Encoding: chunked"], 400],
    // Two lines of the claim, and one with a comma.
    ["GET / HTTP/1.1", [...right, right.at(-1)!], 403], ["GET / HTTP/1.1", [...right.slice(0, -1), `${right.at(-1)}, ${right.at(-1)!.split(": ")[1]}`], 403],
    ["GET / HTTP/1.1", [...right, `Sec-WebSocket-Protocol: ${subprotocols.room}`], 403],
    ["GET / HTTP/1.1", without("Sec-WebSocket-Protocol"), 403],
    ["GET / HTTP/1.1", [...without("Sec-WebSocket-Protocol"), `Sec-WebSocket-Protocol: a${" ".repeat(16_384)}b`], 403],
    ["GET / HTTP/1.1", [...without("Sec-WebSocket-Protocol"), `Sec-WebSocket-Protocol: ${offerOf(made("x")).join(", ")}`], 403]
  ];
  for (const [first, lines, status] of cases) {
    const answer = await ask(t, port, first, lines);
    assert.deepEqual([answer.status, answer.body, answer.headers], [status, "", [...refusal, ...(status === 405 ? ["Allow: GET"] : []), "Connection: close"]], `${first} ${status}`);
  }
  assert.deepEqual([relay.counts().rooms, relay.counts().rememberedChallenges], [0, 0]);

  // The same claim, now right in all. Every extension that is offered stays without an answer.
  // The letters of the word do not matter.
  const taken = dial(t, port, requestText("GET / HTTP/1.1", [...right.map(line => line === "Upgrade: websocket" ? "Upgrade: WebSocket" : line), "Sec-WebSocket-Extensions: permessage-deflate; client_max_window_bits, x-other"]));
  await eventually(() => taken.got().includes("\r\n\r\n"), "an answer");
  assert.deepEqual(readAnswer(taken.got()), { status: 101, first: "HTTP/1.1 101 Switching Protocols", body: "",
    headers: ["Upgrade: websocket", "Connection: Upgrade", "Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=", `Sec-WebSocket-Protocol: ${subprotocols.room}`] });
  const again = await ask(t, port, "GET / HTTP/1.1", right);
  assert.deepEqual([again.status, again.headers], [401, [...refusal, "WWW-Authenticate: AgentRelay-Claim", "Connection: close"]]);
  const other = [host, ...upgradeLines, `Sec-WebSocket-Protocol: ${subprotocols.room}`, `${claimHeader}: ${await claimFor(t, port, { process: made("other").subarray(0, 16) })}`];
  const held = await ask(t, port, "GET / HTTP/1.1", other);
  assert.deepEqual([held.status, held.headers, held.body], [409, [...refusal, "Connection: close"], ""]);
  assert.equal(relay.counts().rooms, 1);
});

test("a browser: one right Origin, the known knock, the first name as answer, and 503 for the fifth that waits", async t => {
  const { port } = await startRelay(t);
  const knock = made("knock origins");
  await service(t, port, entry(knock));
  const lines = [host, ...upgradeLines, `Sec-WebSocket-Protocol: ${offerOf(knock).join(", ")}`];
  const origin = `Origin: https://${name}`;
  const first = await arrive(() => browser(t, port, knock));
  assert.deepEqual([first.socket.protocol, first.socket.extensions], [subprotocols.channel, ""]);
  const wrong = [[], [origin, origin], ["Origin: null"], [`${origin}/`], ["Origin: https://other.example.com"], ["Origin: http://agents.example.com"], [origin, "Origin: https://other.example.com"]];
  const answers = [];
  for (const origins of wrong) answers.push(await ask(t, port, "GET / HTTP/1.1", [...lines, ...origins]));
  answers.push(await ask(t, port, "GET / HTTP/1.1", [...lines.slice(0, -1), `Sec-WebSocket-Protocol: ${offerOf(made("unknown")).join(", ")}`, origin]));
  for (const answer of answers) assert.deepEqual(answer, { status: 403, first: "HTTP/1.1 403 Forbidden", headers: [...refusal, "Connection: close"], body: "" });
  for (let i = 0; i < 3; i++) await arrive(() => browser(t, port, knock));
  const full = await ask(t, port, "GET / HTTP/1.1", [...lines, origin]);
  assert.deepEqual([full.status, full.headers, full.body], [503, [...refusal, "Connection: close"], ""]);
});

test("slow and silent connections end in time, before and after the headers", async t => {
  const quick = { headersMs: 400, requestMs: 800, checkMs: 50 };
  const { port, relay } = await startRelay(t, {}, quick);
  for (const text of ["", "GET / HT", `GET /challenge HTTP/1.1\r\n${host}\r\nX-A: `]) {
    const { text: got, ms } = await dial(t, port, text).ended;
    assert.equal(readAnswer(got).status, 408, text);
    assert.ok(ms >= 390 && ms < 2_000, `${ms}`);
  }
  // One byte at a time earns no more time.
  const slow = dial(t, port, "GET / HTTP/1.1\r\nX-A: ");
  const drip = setInterval(() => { if (slow.socket.writable) slow.socket.write("a"); }, 20);
  const { ms } = await slow.ended;
  clearInterval(drip);
  assert.ok(ms >= 390 && ms < 2_000, `${ms}`);
  // One that has its answer and stays is closed too.
  const stays = dial(t, port, requestText("GET /health HTTP/1.1"));
  stays.socket.removeAllListeners("end");
  await eventually(() => relay.counts().connections === 0, "the relay has closed it");
});

test("with the shipped limits a silent connection ends after 5 to 7 seconds", async t => {
  const { port } = await startRelay(t);
  const { ms } = await dial(t, port).ended;
  assert.ok(ms >= 4_990 && ms < 9_000, `${ms}`);
});

test("an answer that nobody reads is cut when its time is over", async t => {
  const folder = pageFolder(t);
  writeFileSync(join(folder, "assets", "large.txt"), Buffer.alloc(32 * 1_048_576, "a"));
  const { port, relay } = await startRelay(t, { page: { folder } }, { answerMs: 600 });
  const { socket, open } = dial(t, port, requestText("GET /assets/large.txt HTTP/1.1"));
  socket.pause();
  await open;
  const started = performance.now();
  await eventually(() => relay.counts().connections === 1, "it is open");
  await eventually(() => relay.counts().connections === 0, "the relay has cut it");
  const ms = performance.now() - started;
  assert.ok(ms >= 500 && ms < 3_000, `${ms}`);
  // Whoever reads gets all of it.
  const whole = await ask(t, port, "GET /assets/large.txt HTTP/1.1");
  assert.equal(whole.body.length, 32 * 1_048_576);
});

test("one ordinary connection too many closes the oldest, and never a WebSocket", async t => {
  const { port, relay, log } = await startRelay(t, {}, { ordinary: 3, answers: 1 });
  const { home, page } = await pair(t, port);
  const waiting = [];
  for (let i = 0; i < 3; i++) {
    const one = dial(t, port);
    // Ends nothing by itself, so only the relay can.
    one.socket.removeAllListeners("end");
    await one.open;
    waiting.push(one);
    await eventually(() => relay.counts().ordinary === i + 1, "it is open");
  }
  assert.equal(relay.counts().connections, 5);
  assert.equal((await ask(t, port, "GET /health HTTP/1.1")).status, 200);
  const asked = performance.now();
  await eventually(() => relay.counts().connections === 4, "the oldest is gone");
  // One that was only told to go would stay until the time for its headers is over.
  assert.ok(performance.now() - asked < 2_000);
  waiting[0]!.socket.end();
  assert.equal((await waiting[0]!.ended).text, "");
  assert.deepEqual(waiting.map(one => one.socket.destroyed), [true, false, false]);
  assert.deepEqual([home.socket.readyState, page.socket.readyState], [1, 1]);
  await relay.stop();
  assert.ok(log.some(item => item.event === "refused" && item.kind === "connections" && item.times === 1));
});

// A page with one file that no buffer of the network takes whole.
function largePage(t: TestContext) {
  const folder = pageFolder(t);
  writeFileSync(join(folder, "assets", "large.txt"), Buffer.alloc(48 * 1_048_576, "a"));
  return { folder };
}
const large = requestText("GET /assets/large.txt HTTP/1.1");

test("a flood of silent connections does not cut a long answer that is on its way", async t => {
  const { port, relay } = await startRelay(t, { page: largePage(t) }, { ordinary: 16, answers: 8 });
  const page = dial(t, port, large);
  page.socket.pause();
  await eventually(() => page.socket.bytesRead > 0 || relay.counts().ordinary === 1, "it is open");
  for (let i = 0; i < 100; i++) await dial(t, port).open;
  await eventually(() => relay.counts().connections === 16, "the flood has cut its own");
  page.socket.resume();
  assert.equal(readAnswer((await page.ended).text).body.length, 48 * 1_048_576);
});

test("answers that nobody reads take half of the places, and a request that comes late still gets in", async t => {
  const { port, relay } = await startRelay(t, { page: largePage(t) }, { ordinary: 16, answers: 8 });
  const slow = [];
  for (let i = 0; i < 16; i++) {
    const one = dial(t, port, large);
    one.socket.pause();
    slow.push(one);
    await eventually(() => relay.counts().ordinary === i + 1, "it is open");
  }
  // Each time an old answer goes, down to half of the places. Then the oldest silent one goes.
  const quiet: ReturnType<typeof dial>[] = [];
  for (let i = 0; i < 12; i++) {
    quiet.push(dial(t, port));
    await quiet[i]!.open;
  }
  await eventually(() => quiet.filter(one => one.socket.destroyed).length === 4, "four of the silent ones are cut");
  assert.deepEqual(quiet.map(one => one.socket.destroyed), quiet.map((_, i) => i < 4));
  quiet.at(-1)!.socket.write(requestText("GET /challenge HTTP/1.1"));
  assert.equal(readAnswer((await quiet.at(-1)!.ended).text).status, 200);
  // Those that were cut are gone, and none of them still waits for its reader.
  assert.deepEqual([relay.counts().ordinary, relay.counts().connections], [15, 15]);
  // The youngest eight answers are still whole.
  slow.at(-8)!.socket.resume();
  assert.equal(readAnswer((await slow.at(-8)!.ended).text).body.length, 48 * 1_048_576);
});

test("one room takes 240 connections, and then another room still gets its service", async t => {
  const other = roomKey("app two");
  const { port, relay } = await startRelay(t, { rooms: [key.workspace, other.workspace] }, { webSockets: 242 });
  const knocks = Array.from({ length: 64 }, (_, i) => made(`many ${i}`));
  await service(t, port, ...knocks.map(knock => entry(knock)));
  await arrive(() => browser(t, port, knocks[0]!));
  const answers = [];
  for (let i = 1; i < 256; i++) answers.push((await browser(t, port, knocks[i % 64]!)).status);
  assert.deepEqual([answers.filter(status => status === 101).length, answers.filter(status => status === 503).length], [239, 16]);
  const lines = [host, ...upgradeLines, `Sec-WebSocket-Protocol: ${subprotocols.room}`, `${claimHeader}: ${claimOf(other, await challengeOf(t, port))}`];
  const second = dial(t, port, requestText("GET / HTTP/1.1", lines));
  await eventually(() => second.got().includes("\r\n\r\n"), "an answer");
  assert.equal(second.got().split(" ")[1], "101");
  assert.deepEqual([relay.counts().rooms, relay.counts().webSockets], [2, 242]);
});

test("no offer of names gets an answer from the library", async t => {
  const { port, relay } = await startRelay(t);
  const id = Buffer.from(key.workspace, "base64url");
  const good = made("knock offers");
  await service(t, port, entry(id), entry(good));
  await arrive(() => browser(t, port, good));
  const offers = [offerOf(id), offerOf(good)].flatMap(([first, room, knock]) => [
    `${first}, ${room}, ${knock}`, `${first},${room},${knock}`, `${first}\t,\t${room} , ${knock}`, `${first}, ${room}, ${knock} `, `${first}, ${room}, ${knock},`, `,${first}, ${room}, ${knock}`,
    `${first}, ${first}, ${knock}`, `${first}, ${room}, ${first}`, `${first},, ${knock}`, `${first} ${room} ${knock}`, `"${first}", ${room}, ${knock}`, `${first}, ${room}, ${knock}\u00e9`,
    `${subprotocols.enrol}, ${room}, ${knock}`, `${subprotocols.room}, ${subprotocols.room}`, first!, ""]);
  const seen = new Map<string, number>();
  for (const offer of offers) for (const lines of [[offer], offer.split(",")]) {
    const one = dial(t, port, requestText("GET / HTTP/1.1", [host, ...upgradeLines, `Origin: https://${name}`, ...lines.map(line => `Sec-WebSocket-Protocol: ${line}`)]));
    await eventually(() => one.got().includes("\r\n\r\n") || one.socket.destroyed, "an answer");
    const { status, headers } = readAnswer(one.got());
    assert.ok(!/html/i.test(one.got()), offer);
    if (status !== 101) assert.deepEqual(headers, [...refusal, "Connection: close"], offer);
    one.socket.destroy();
    seen.set(offer, status);
    await eventually(() => relay.counts().webSockets === 2, "it is gone");
  }
  // The right offer with the room's own id as knock is refused, and costs that knock nothing.
  assert.equal(seen.get(offers[0]!), 403);
  assert.ok([101, 503].includes(seen.get(offers[16]!)!));
});

test("an error while a request is decided gives 503, and nobody hears what it was", async t => {
  // The system's source of random bytes fails. Nothing else in a decision can throw.
  const real = crypto.randomBytes;
  let broken = false;
  const set = (made: unknown) => {
    crypto.randomBytes = made as typeof real;
    syncBuiltinESMExports();
  };
  set((size: number) => {
    if (broken) throw new Error("a secret value");
    return real(size);
  });
  t.after(() => set(real));
  const { port, relay, log } = await startRelay(t);
  broken = true;
  const answer = await ask(t, port, "GET /challenge HTTP/1.1");
  broken = false;
  assert.deepEqual(answer, { status: 503, first: "HTTP/1.1 503 Service Unavailable", headers: [...refusal, "Connection: close"], body: "" });
  assert.equal((await ask(t, port, "GET /challenge HTTP/1.1")).status, 200);
  await relay.stop();
  assert.deepEqual(log, [{ event: "started" }, { event: "stopped" }]);
});

test("a relay that has stopped listens no more, and stop() lets a listen() under way settle", async t => {
  const { relay } = await startRelay(t);
  await relay.stop();
  await assert.rejects(relay.listen(0, "127.0.0.1"), /has stopped/);
  assert.equal(relay.counts().connections, 0);
  const next = createRelay({ name, rooms: [key.workspace], page: { folder: pageFolder(t) }, behindProxy: false, log: () => {} });
  const starting = next.listen(0, "127.0.0.1").then(port => ({ port }), (error: Error) => error.message);
  await next.stop();
  assert.equal(await starting, "The relay has stopped.");
});

test("WebSockets have a limit of their own, and so have all connections together", async t => {
  const knock = made("knock many");
  const few = await startRelay(t, {}, { webSockets: 2 });
  await service(t, few.port, entry(knock));
  await arrive(() => browser(t, few.port, knock));
  assert.equal((await browser(t, few.port, knock)).status, 503);
  // The claim of a service is not used up by that.
  const lines = [host, ...upgradeLines, `Sec-WebSocket-Protocol: ${subprotocols.room}`, `${claimHeader}: ${await claimFor(t, few.port)}`];
  assert.equal((await ask(t, few.port, "GET / HTTP/1.1", lines)).status, 503);
  assert.equal(few.relay.counts().rememberedChallenges, 1);
  assert.equal((await ask(t, few.port, "GET /health HTTP/1.1")).status, 200);
  assert.equal(few.relay.counts().webSockets, 2);
  await few.relay.stop();
  assert.deepEqual(few.log.filter(item => item.event === "refused" && item.kind === "connections"), [{ event: "refused", kind: "connections", times: 2 }]);

  const { port, relay, log } = await startRelay(t, {}, { sockets: 2 });
  const held = [dial(t, port), dial(t, port)];
  await Promise.all(held.map(one => one.open));
  await eventually(() => relay.counts().connections === 2, "both are open");
  assert.equal((await dial(t, port, requestText("GET /health HTTP/1.1")).ended).text, "");
  assert.equal(relay.counts().connections, 2);
  held[0]!.socket.destroy();
  await eventually(() => relay.counts().connections === 1, "one has left");
  assert.equal((await ask(t, port, "GET /health HTTP/1.1")).status, 200);
  await relay.stop();
  assert.ok(log.some(item => item.event === "refused" && item.kind === "connections"));
});

test("stop() ends the listener and every connection, before and after an upgrade", async t => {
  const { port, relay, log } = await startRelay(t);
  const { home, page } = await pair(t, port);
  const idle = dial(t, port, "GET / HT");
  await idle.open;
  await eventually(() => relay.counts().connections === 3, "all are open");
  await Promise.all([relay.stop(), relay.stop(), home.closed, page.closed, idle.ended]);
  assert.deepEqual([relay.counts().connections, relay.counts().sockets, relay.counts().rooms], [0, 0, 0]);
  assert.equal((await dial(t, port, "GET").ended).text, "");
  assert.deepEqual(log.at(-1), { event: "stopped" });
});

test("nothing of a request is in a log line or an answer", async t => {
  const { port, relay, log } = await startRelay(t);
  const { knock, home, page, n } = await pair(t, port);
  const claim = await claimFor(t, port, { takeover: 1 });
  const secret = made("a secret value").toString("base64url");
  let answers = "";
  for (const text of [
    requestText("GET / HTTP/1.1", [host, ...upgradeLines, `Sec-WebSocket-Protocol: ${subprotocols.room}`, `${claimHeader}: ${claim}`, `${claimHeader}: ${claim}`]),
    requestText("GET / HTTP/1.1", [host, ...upgradeLines, `Sec-WebSocket-Protocol: ${offerOf(knock).join(", ")}`, `Origin: https://${secret}.example.com`]),
    requestText(`GET /${secret} HTTP/1.1`, [host, `Cookie: ${secret}`]), requestText("GET / HTTP/1.1", [`Host: ${secret}`]), `${secret} \0\r\n\r\n`,
    requestText("GET / HTTP/1.1", [host, `${secret}: ${"a".repeat(30_000)}`])
  ]) answers += (await dial(t, port, text).ended).text;
  page.socket.send(secret);
  await page.closed;
  home.say({ kind: "data", n: n + 1, bytes: made("frame") });
  await home.closed;
  await relay.stop();
  const all = answers + JSON.stringify(log);
  for (const text of [claim, claim.slice(0, 43), knock.toString("base64url"), knock.toString("hex"), key.workspace, secret, name, "127.0.0.1", "node", process.version, "Server:", "Date:"]) assert.ok(!all.includes(text), text);
  assert.ok(log.every(item => Object.values(item).every(value => typeof value === "number" || /^[a-zA-Z]+$/.test(value))));
});

test("the plain form for tests works for this computer only", async t => {
  assert.throws(() => createRelay({ name, rooms: [key.workspace], page: { folder: pageFolder(t) }, behindProxy: false, log: () => {}, plain: true }), /must be https/);
  // Also when the page is elsewhere, so that its own origin is right.
  assert.throws(() => createRelay({ name, rooms: [key.workspace], page: { origin: "https://page.example.com" }, behindProxy: false, log: () => {}, plain: true }), /must be https/);
  const local = "127.0.0.1:8080";
  const { port } = await startRelay(t, { name: local, plain: true });
  const page = await ask(t, port, "GET / HTTP/1.1", [`Host: ${local}`]);
  assert.ok(page.body.includes(`<meta name="agentrelay-relay" content="ws://${local}" />`));
  assert.ok(page.headers.some(line => line.includes(`connect-src ws://${local};`)));
  assert.ok(!page.headers.some(line => line.startsWith("Strict-Transport-Security")));
});
