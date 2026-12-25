import assert from "node:assert/strict";
import { chmodSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { connect } from "node:net";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { eventsProtocol, limits, paths, proofHeader } from "../dashboard/src/live/contracts/wire.js";
import { loadAssets } from "../src/dashboard/host/assets.js";
import { createGate } from "../src/dashboard/host/gate.js";
import { createHost, defaults } from "../src/dashboard/host/index.js";
import { acquireLock, lockName, takeoverName, type LockProbe } from "../src/dashboard/host/lock.js";
import type { Sessions } from "../src/dashboard/host/sessions.js";
import { call, json, openTab, parked, place, raw, signIn, start, tab, tokenOf, turn, until, within } from "./ar4-host-support.js";

const freeze = { operationId: "op-1", expectedVersion: 1, kind: "freeze", enabled: true, policyVersion: 1 };
const reaches = (port: number, address: string) => new Promise<boolean>(resolve => {
  const socket = connect({ port, host: address, timeout: 500 });
  socket.on("connect", () => { socket.destroy(); resolve(true); });
  socket.on("timeout", () => { socket.destroy(); resolve(false); });
  socket.on("error", () => resolve(false));
});

test("the built page is served in live mode with strict headers", async t => {
  const { host } = await start(t);
  const index = await call(host, "/");
  assert.equal(index.status, 200);
  assert.equal(index.headers["content-type"], "text/html; charset=utf-8");
  assert.equal(index.headers["cache-control"], "no-store");
  assert.match(index.text, /<meta name="agentrelay-mode" content="live" \/>/);
  assert.doesNotMatch(index.text, /preview/);
  assert.equal(index.headers["content-security-policy"],
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; " +
    `connect-src 'self' ws://127.0.0.1:${host.port}; manifest-src 'self'; ` +
    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  assert.equal(index.headers["x-frame-options"], "DENY");
  assert.equal(index.headers["x-content-type-options"], "nosniff");
  assert.equal(index.headers["referrer-policy"], "no-referrer");
  assert.equal(index.headers["cross-origin-resource-policy"], "same-origin");
  assert.equal(index.headers["access-control-allow-origin"], undefined);
  assert.equal((await call(host, "/index.html")).text, index.text);

  const script = await call(host, "/assets/app.js");
  assert.equal(script.headers["content-type"], "text/javascript; charset=utf-8");
  assert.equal(script.headers["x-content-type-options"], "nosniff");
  assert.equal(script.text, "console.log('app')");
  assert.equal((await call(host, "/assets/app.css")).headers["content-type"], "text/css; charset=utf-8");

  const head = await call(host, "/", { method: "HEAD" });
  assert.deepEqual([head.status, head.text, head.headers["content-length"]], [200, "", String(index.text.length)]);
  assert.equal((await call(host, "/", { method: "POST" })).status, 405);
  assert.equal((await call(host, "/missing.js")).status, 404);
});

test("no request path leaves the built directory", async t => {
  const { host, assets } = await start(t);
  assert.deepEqual([...loadAssets(assets).keys()].sort(),
    ["/", "/assets/app.css", "/assets/app.js", "/index.html"]);
  for (const path of [
    "/../outside.txt", "/assets/../../outside.txt", "/%2e%2e/outside.txt", "/assets/..%2f..%2foutside.txt",
    "/assets/%2e%2e/%2e%2e/outside.txt", "//outside.txt", "/assets\\..\\..\\outside.txt", "/..%5coutside.txt",
    "/leak.txt", "/assets/app.js/..", "/assets/app.js%00.html", "/./index.html", "/assets/", "/assets",
    "/assets/../index.html", "/api/../index.html", "/API/session"
  ]) {
    const reply = await call(host, path);
    assert.equal(reply.status, 404, path);
    assert.doesNotMatch(reply.text, /outside the build|agentrelay-mode/, path);
  }
  const authority = `127.0.0.1:${host.port}`;
  assert.match(await raw(host, `GET http://${authority}/../outside.txt HTTP/1.1\r\nHost: ${authority}\r\n\r\n`), / 404 /);
});

test("only the exact Host is answered", async t => {
  const { host, actions } = await start(t);
  const session = await signIn(host);
  for (const name of [`localhost:${host.port}`, "127.0.0.1", `127.0.0.1:${host.port + 1}`, `evil.test:${host.port}`,
    `127.0.0.1:${host.port}.evil.test`]) {
    assert.equal((await call(host, "/", { headers: { host: name } })).status, 421, name);
    assert.equal((await call(host, paths.session, { headers: { ...session.read, host: name } })).status, 421, name);
    assert.equal((await call(host, paths.intents, json(freeze, { ...session.write, host: name }))).status, 421, name);
  }
  assert.match(await raw(host, "GET / HTTP/1.1\r\n\r\n"), / 400 /);
  const authority = `127.0.0.1:${host.port}`;
  assert.match(await raw(host, `GET / HTTP/1.1\r\nHost: ${authority}\r\nHost: evil.test\r\n\r\n`), / (400|421) /);
  assert.equal(actions.calls.length, 0);
});

test("the launch link is exchanged once for a protected session", async t => {
  const { host, time } = await start(t);
  const link = host.launch();
  assert.match(link, new RegExp(`^http://127\\.0\\.0\\.1:${host.port}/#launch=[A-Za-z0-9_-]{43}$`));
  const exchange = (token: unknown) => call(host, paths.session, json({ token }, { origin: host.origin }));

  for (const wrong of ["A".repeat(43), "", tokenOf(link).slice(1), `${tokenOf(link)}x`, 7, null]) {
    const refused = await exchange(wrong);
    assert.deepEqual([refused.status, refused.json()], [401, { error: "launch" }]);
  }
  assert.equal((await call(host, paths.session, {
    method: "POST", headers: { origin: host.origin, "content-type": "text/plain" }, body: tokenOf(link)
  })).status, 415);

  const granted = await exchange(tokenOf(link));
  assert.equal(granted.status, 200);
  assert.equal(granted.headers["cache-control"], "no-store");
  // The proof is in the body only. Nothing is left for a browser to send by itself.
  assert.equal(granted.headers["set-cookie"], undefined);
  const reply = granted.json();
  assert.deepEqual(Object.keys(reply).sort(), ["expires", "proof"]);
  assert.match(reply.proof, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(!JSON.stringify(granted.headers).includes(reply.proof));
  assert.equal(reply.expires, time.clock() + defaults.sessionMs);
  assert.notEqual(reply.proof, tokenOf(link));

  assert.equal((await exchange(tokenOf(link))).status, 401);
  // Asking again needs the proof and never hands it out.
  const again = await call(host, paths.session, { headers: { [proofHeader]: reply.proof, "sec-fetch-site": "same-origin" } });
  assert.deepEqual([again.status, again.json()], [200, { expires: reply.expires }]);
  assert.equal(again.headers["set-cookie"], undefined);
});

test("a replaced or late launch link is refused", async t => {
  const { host, time } = await start(t);
  const exchange = (link: string) => call(host, paths.session, json({ token: tokenOf(link) }, { origin: host.origin }));
  const first = host.launch();
  const second = host.launch();
  assert.equal((await exchange(first)).status, 401);
  assert.equal((await exchange(second)).status, 200);

  const late = host.launch();
  time.advance(defaults.launchMs - 1);
  const justInTime = host.launch();
  time.advance(1);
  assert.equal((await exchange(late)).status, 401);
  assert.equal((await exchange(justInTime)).status, 200);
  const expired = host.launch();
  time.advance(defaults.launchMs);
  assert.equal((await exchange(expired)).status, 401);
});

test("nothing but the proof in its header is accepted", async t => {
  const { host, actions, state } = await start(t);
  const session = await signIn(host);
  const ended = await signIn(host);
  await call(host, paths.session, { method: "DELETE", headers: ended.write });
  const others: Record<string, string>[] = [
    {}, { [proofHeader]: "" }, { [proofHeader]: "A".repeat(43) }, { [proofHeader]: ended.proof },
    { [proofHeader]: session.proof.slice(1) }, { [proofHeader]: `${session.proof}, ${session.proof}` },
    // What a browser would send without being asked, or a client might try.
    { cookie: `agentrelay-${host.port}=${session.proof}` }, { cookie: `${proofHeader}=${session.proof}` },
    { authorization: `Bearer ${session.proof}` }, { "x-agentrelay-csrf": session.proof },
    { "sec-websocket-protocol": `${eventsProtocol}, ${session.proof}` }
  ];
  const read = { "sec-fetch-site": "same-origin" };
  const write = { origin: host.origin };
  for (const other of others) {
    const label = JSON.stringify(Object.keys(other));
    for (const refused of [
      await call(host, paths.session, { headers: { ...read, ...other } }),
      await call(host, paths.history, { headers: { ...read, ...other } }),
      await call(host, paths.intents, json(freeze, { ...write, ...other })),
      await call(host, paths.session, { method: "DELETE", headers: { ...write, ...other } })
    ]) assert.deepEqual([refused.status, refused.json()], [401, { error: "session" }], label);
  }
  for (const path of [paths.session, paths.history]) {
    assert.equal((await call(host, `${path}?proof=${session.proof}`, { headers: read })).status, 401);
  }
  const authority = `127.0.0.1:${host.port}`;
  assert.match(await raw(host, `POST ${paths.intents} HTTP/1.1\r\nHost: ${authority}\r\nOrigin: ${host.origin}\r\n` +
    `${proofHeader}: ${session.proof}\r\n${proofHeader}: ${session.proof}\r\n` +
    "Content-Type: application/json\r\nContent-Length: 2\r\n\r\n{}"), / 401 /);
  assert.equal(actions.calls.length, 0);
  assert.equal(state.queries.length, 0);
  assert.equal((await call(host, paths.session, { headers: session.read })).status, 200);
});

test("a wrong or missing Origin is refused", async t => {
  const { host, actions, state } = await start(t);
  const session = await signIn(host);
  const { origin: _, ...noOrigin } = session.write;
  const wrong: Record<string, string>[] = [
    noOrigin, { ...noOrigin, origin: `http://127.0.0.1:${host.port + 1}` }, { ...noOrigin, origin: `http://localhost:${host.port}` },
    { ...noOrigin, origin: `https://127.0.0.1:${host.port}` }, { ...noOrigin, origin: "null" },
    { ...noOrigin, origin: `${host.origin}.evil.test` }, { ...noOrigin, origin: `${host.origin}/` },
    { ...noOrigin, origin: "http://evil.test", "sec-fetch-site": "same-origin" },
    // A read's proof of origin does not cover a write.
    { ...noOrigin, "sec-fetch-site": "same-origin" }
  ];
  for (const headers of wrong) {
    const label = JSON.stringify([headers.origin, headers["sec-fetch-site"]]);
    const refused = await call(host, paths.intents, json(freeze, headers));
    assert.deepEqual([refused.status, refused.json()], [403, { error: "origin" }], label);
    assert.equal((await call(host, paths.session, { method: "DELETE", headers })).status, 403, label);
  }
  const twice = `POST ${paths.intents} HTTP/1.1\r\nHost: 127.0.0.1:${host.port}\r\nOrigin: ${host.origin}\r\n` +
    `Origin: ${host.origin}\r\n${proofHeader}: ${session.proof}\r\n` +
    "Content-Type: application/json\r\nContent-Length: 2\r\n\r\n{}";
  assert.match(await raw(host, twice), / 403 /);
  const { "sec-fetch-site": __, ...bare } = session.read;
  const unread: Record<string, string>[] = [bare, { ...bare, origin: "http://evil.test" },
    { ...bare, "sec-fetch-site": "none" }, { ...bare, "sec-fetch-site": "same-site" },
    { ...session.read, origin: "http://evil.test" }];
  for (const headers of unread) {
    assert.equal((await call(host, paths.history, { headers })).status, 403);
    assert.equal((await call(host, paths.session, { headers })).status, 403);
  }
  assert.equal((await call(host, paths.history, { headers: session.read })).status, 200);
  assert.equal((await call(host, paths.history, { headers: { ...bare, origin: host.origin } })).status, 200);

  // A cross-site attempt must not use up the operator's launch link.
  const link = host.launch();
  assert.equal((await call(host, paths.session, json({ token: tokenOf(link) }, { origin: "http://evil.test" }))).status, 403);
  assert.equal((await call(host, paths.session, json({ token: tokenOf(link) }, {}))).status, 403);
  assert.equal((await call(host, paths.session, json({ token: tokenOf(link) }, { origin: host.origin }))).status, 200);
  assert.equal(actions.calls.length, 0);
  assert.equal(state.queries.length, 2);
  assert.equal((await call(host, paths.session, { headers: session.read })).status, 200);
});

test("a cookie planted by another port changes nothing", async t => {
  const { host, actions } = await start(t);
  const planted = `agentrelay-${host.port}=junk; agentrelay-${host.port}=${"A".repeat(43)}`;
  // As many and as large as a browser keeps for one address.
  const flood = Array.from({ length: 180 }, (_, i) => `c${i}=${"x".repeat(4090 - String(i).length)}`).join("; ");
  for (const cookie of [planted, flood]) {
    assert.equal((await call(host, "/", { headers: { cookie } })).status, 200);
    const signed = await call(host, paths.session, json({ token: tokenOf(host.launch()) }, { origin: host.origin, cookie }));
    assert.equal(signed.status, 200);
    const proof = { [proofHeader]: signed.json().proof };
    const read = { ...proof, cookie, "sec-fetch-site": "same-origin" };
    assert.equal((await call(host, paths.session, { headers: read })).status, 200);
    assert.equal((await call(host, paths.history, { headers: read })).status, 200);
    const open = await openTab(host,
      { origin: host.origin, cookie, "sec-websocket-protocol": `${eventsProtocol}, ${signed.json().proof}` });
    assert.equal(typeof open === "object" && (await open.next()).type, "snapshot");
    const write = { ...proof, cookie, origin: host.origin };
    assert.equal((await call(host, paths.intents, json(freeze, write))).json().status, "confirmed");
    assert.equal((await call(host, paths.session, { method: "DELETE", headers: write })).status, 200);
  }
  assert.equal(actions.calls.length, 2);
});

test("an action whose body arrives after the session ended is not carried out", async t => {
  const { host, actions, time } = await start(t);
  const waits = async (session: Awaited<ReturnType<typeof signIn>>) => {
    const sent = parked(host, paths.intents, json(freeze, session.write));
    // Another request is answered only after the parked one was let in.
    await call(host, paths.session, { headers: session.read });
    return sent;
  };
  const leaving = await signIn(host);
  const first = await waits(leaving);
  assert.equal((await call(host, paths.session, { method: "DELETE", headers: leaving.write })).status, 200);
  first.finish();
  assert.deepEqual(await first.reply, { status: 401, body: { error: "session" } });

  // The expiry timer is late here, so only the clock can tell.
  const second = await waits(await signIn(host));
  time.jump(defaults.sessionMs);
  second.finish();
  assert.deepEqual(await second.reply, { status: 401, body: { error: "session" } });
  assert.equal(actions.calls.length, 0);

  const third = await waits(await signIn(host));
  third.finish();
  assert.equal((await third.reply).body.status, "confirmed");
  assert.equal(actions.calls.length, 1);
});

test("silent and unfinished connections are cut close to their limit", async t => {
  const { host } = await start(t);
  const session = await signIn(host);
  const began = performance.now();
  const lifetime = (text: string) => within(new Promise<number>((resolve, reject) => {
    const socket = connect(host.port, "127.0.0.1", () => { if (text) socket.write(text); });
    socket.on("error", reject);
    socket.on("close", () => resolve(performance.now() - began));
    socket.resume();
  }), "an unfinished connection to be cut", 25_000);
  const head = `POST ${paths.intents} HTTP/1.1\r\nHost: 127.0.0.1:${host.port}\r\nOrigin: ${host.origin}\r\n`;
  const [silent, partial, body] = await Promise.all([
    lifetime(""), lifetime(head),
    lifetime(`${head}${proofHeader}: ${session.proof}\r\nContent-Type: application/json\r\nContent-Length: 9\r\n\r\n{`)
  ]);
  // Node alone would need 30 s. Generous room above for a busy machine.
  const most = defaults.checkMs + 5_000;
  for (const [lived, limit] of [[silent, defaults.headersMs], [partial, defaults.headersMs], [body, defaults.requestMs]] as const) {
    assert.ok(lived > limit - 500 && lived < limit + most, `lived ${lived} ms with a limit of ${limit} ms`);
  }
});

test("an intent reaches the action provider unchanged and its outcome comes back", async t => {
  const { host, actions } = await start(t);
  const session = await signIn(host);
  const confirmed = await call(host, paths.intents, json(freeze, session.write));
  assert.deepEqual([confirmed.status, confirmed.json()],
    [200, { status: "confirmed", duplicate: false, version: 2, summary: "Done." }]);
  assert.equal(confirmed.headers["cache-control"], "no-store");
  assert.deepEqual(actions.calls, [freeze]);

  actions.answer = async () => ({ status: "denied", code: "frozen", message: "Dispatch is frozen." });
  const denied = await call(host, paths.intents, json({ ...freeze, actor: "moss" }, session.write));
  assert.deepEqual([denied.status, denied.json()], [200, { status: "denied", code: "frozen", message: "Dispatch is frozen." }]);
  // The body is passed on as data. Who acts is never taken from it.
  assert.deepEqual(actions.calls[1], { ...freeze, actor: "moss" });

  const post = (body: string | Buffer, type = "application/json") => call(host, paths.intents, {
    method: "POST", headers: { ...session.write, "content-type": type }, body
  });
  const invalid: [number, string | Buffer, string?][] = [
    [415, JSON.stringify(freeze), "text/plain"], [415, JSON.stringify(freeze), "application/x-www-form-urlencoded"],
    [400, "{"], [400, ""], [400, "[1]"], [400, '"freeze"'], [400, "null"], [400, Buffer.from([0x7b, 0xff, 0x7d])]
  ];
  for (const [status, body, type] of invalid) {
    const refused = await post(body, type);
    assert.equal(refused.status, status, String(body));
    assert.deepEqual([refused.json().status, refused.json().code], ["denied", "invalid"]);
  }
  assert.equal(actions.calls.length, 2);
  assert.equal((await call(host, paths.intents, { headers: session.read })).status, 405);
  assert.equal((await call(host, "/api/unknown", { headers: session.read })).status, 404);
  assert.equal((await call(host, paths.events, { headers: session.read })).status, 426);
});

test("oversized bodies are refused before they reach a provider", async t => {
  const { host, actions } = await start(t);
  const session = await signIn(host);
  const empty = Buffer.byteLength(JSON.stringify({ ...freeze, pad: "" }));
  const sized = (bytes: number) => ({ ...freeze, pad: "x".repeat(bytes - empty) });
  assert.equal(Buffer.byteLength(JSON.stringify(sized(limits.intentBytes))), limits.intentBytes);
  assert.equal((await call(host, paths.intents, json(sized(limits.intentBytes), session.write))).status, 200);

  const declared = await call(host, paths.intents, json(sized(limits.intentBytes + 1), session.write));
  assert.deepEqual([declared.status, declared.json().code, declared.headers.connection], [413, "invalid", "close"]);
  const streamed = await call(host, paths.intents, {
    method: "POST", body: JSON.stringify(sized(limits.intentBytes * 4)),
    headers: { ...session.write, "content-type": "application/json", "transfer-encoding": "chunked" }
  });
  assert.deepEqual([streamed.status, streamed.json().code], [413, "invalid"]);
  assert.equal(actions.calls.length, 1);

  // Only a role prompt may be larger. Any other action is refused as before, also one
  // that names both kinds or is no JSON.
  assert.equal(limits.rolePromptBytes, 64_384);
  const padded = (body: string, bytes: number) => body + " ".repeat(bytes - Buffer.byteLength(body));
  const post = (body: string | Buffer, headers = {}) => call(host, paths.intents,
    { method: "POST", body, headers: { ...session.write, "content-type": "application/json", ...headers } });
  const prompt = JSON.stringify({ kind: "role_prompt", prompt: "x" });
  for (const other of [JSON.stringify(freeze), '{"kind":"role_reminder"}', '{"kind":"role_prompt","kind":"message"}', '{"kind":["role_prompt"]}', '["role_prompt"]', "null", "{"]) {
    for (const bytes of [limits.intentBytes + 1, limits.rolePromptBytes]) {
      const refused = await post(padded(other, bytes));
      assert.deepEqual([refused.status, refused.json().code, refused.headers.connection], [413, "invalid", "close"], other);
    }
  }
  for (const headers of [{}, { "transfer-encoding": "chunked" }]) {
    assert.equal((await post(padded(prompt, limits.rolePromptBytes + 1), headers)).status, 413);
    assert.equal((await post(padded(prompt, limits.rolePromptBytes), headers)).status, 200);
  }
  for (const bytes of [limits.intentBytes + 1, limits.rolePromptBytes]) {
    assert.equal((await post(padded(JSON.stringify(freeze), bytes), { "transfer-encoding": "chunked" })).status, 413);
  }
  // Bytes that are no text are too large before they are no JSON.
  const garbled = Buffer.concat([Buffer.from(prompt), Buffer.alloc(limits.intentBytes, 0xff)]);
  assert.equal((await post(garbled)).status, 413);
  // Nobody who is not signed in gets that far.
  const unknown = await call(host, paths.intents, { method: "POST", body: padded(prompt, limits.rolePromptBytes),
    headers: { origin: host.origin, "content-type": "application/json" } });
  assert.equal(unknown.status, 401);
  assert.equal(actions.calls.length, 3);

  const link = host.launch();
  const big = await call(host, paths.session, json({ token: tokenOf(link), pad: "x".repeat(1024) }, { origin: host.origin }));
  assert.equal(big.status, 413);
  assert.equal((await call(host, paths.session, json({ token: tokenOf(link) }, { origin: host.origin }))).status, 200);
});

test("a failing or silent action provider is reported as unknown", async t => {
  const { host, actions, time } = await start(t);
  const session = await signIn(host);
  actions.answer = async () => { throw Error("database path /secret/store"); };
  const failed = await call(host, paths.intents, json(freeze, session.write));
  assert.deepEqual([failed.status, failed.json()],
    [500, { status: "unknown", message: "The service could not confirm the action." }]);
  actions.answer = () => { throw Error("thrown before any promise"); };
  assert.equal((await call(host, paths.intents, json(freeze, session.write))).json().status, "unknown");

  let reached = () => {};
  const called = new Promise<void>(done => { reached = done; });
  actions.answer = () => {
    reached();
    return new Promise(() => {});
  };
  const waiting = call(host, paths.intents, json(freeze, session.write));
  await called;
  time.advance(defaults.actionMs - 1);
  assert.equal(time.pending, 2);
  time.advance(1);
  const silent = await waiting;
  assert.deepEqual([silent.status, silent.json().status], [504, "unknown"]);
  // Only the session deadline is left.
  assert.equal(time.pending, 1);
});

test("history queries are validated and bounded", async t => {
  const { host, state } = await start(t);
  const session = await signIn(host);
  const get = (query: string) => call(host, `${paths.history}${query}`, { headers: session.read });
  const page = await get("?search=build%20failed&taskId=t-1&importantOnly=true&cursor=abc&limit=8");
  assert.deepEqual([page.status, page.json()], [200, { entries: [], next: null }]);
  assert.equal(page.headers["cache-control"], "no-store");
  assert.equal((await get("")).status, 200);
  assert.equal((await get(`?limit=${limits.historyPage}&importantOnly=false`)).status, 200);
  assert.deepEqual(state.queries, [
    { search: "build failed", taskId: "t-1", importantOnly: true, cursor: "abc", limit: 8 }, {},
    { limit: limits.historyPage, importantOnly: false }
  ]);
  for (const query of [
    "?limit=0", `?limit=${limits.historyPage + 1}`, "?limit=abc", "?limit=1.5", "?limit=-1", "?limit=1e1", "?limit=",
    "?importantOnly=yes", "?unknown=1", "?actor=operator", `?search=${"x".repeat(201)}`, "?limit=5&limit=6",
    "?cursor=", "?taskId=", `?cursor=${"x".repeat(513)}`, `?search=a&${"&".repeat(2048)}`, "?__proto__=1"
  ]) {
    const refused = await get(query);
    assert.deepEqual([refused.status, refused.json()], [400, { error: "query" }], query);
  }
  assert.equal(state.queries.length, 3);
  assert.equal((await call(host, paths.history, json({}, session.write))).status, 405);
});

test("a session ends at its expiry and on sign-out", async t => {
  const { host, actions, time } = await start(t);
  const session = await signIn(host);
  assert.equal(time.pending, 1);
  time.advance(defaults.sessionMs - 1);
  assert.equal((await call(host, paths.session, { headers: session.read })).status, 200);
  time.advance(1);
  assert.equal(time.clock(), session.expires);
  assert.equal(time.pending, 0);
  assert.equal((await call(host, paths.session, { headers: session.read })).status, 401);
  assert.equal((await call(host, paths.history, { headers: session.read })).status, 401);
  assert.equal((await call(host, paths.intents, json(freeze, session.write))).status, 401);
  assert.equal(actions.calls.length, 0);

  // A late timer must not keep a session alive.
  const overdue = await signIn(host);
  time.jump(defaults.sessionMs);
  assert.equal((await call(host, paths.session, { headers: overdue.read })).status, 401);
  assert.equal((await call(host, paths.intents, json(freeze, overdue.write))).status, 401);
  assert.equal(await openTab(host, overdue.upgrade), 401);
  time.advance(0);
  assert.equal(time.pending, 0);

  const next = await signIn(host);
  const other = await signIn(host);
  const out = await call(host, paths.session, { method: "DELETE", headers: next.write });
  assert.equal(out.status, 200);
  assert.equal(out.headers["set-cookie"], undefined);
  assert.equal((await call(host, paths.session, { headers: next.read })).status, 401);
  assert.equal((await call(host, paths.intents, json(freeze, next.write))).status, 401);
  assert.equal((await call(host, paths.session, { headers: other.read })).status, 200);
  assert.equal((await call(host, paths.session, { method: "DELETE", headers: other.write })).status, 200);
  assert.equal(time.pending, 0);
});

test("the oldest session gives way when too many are open", async t => {
  const { host } = await start(t, { bounds: { maxSessions: 2 } });
  const first = await signIn(host);
  const live = await tab(host, first);
  await live.next();
  const second = await signIn(host);
  const third = await signIn(host);
  assert.equal((await call(host, paths.session, { headers: first.read })).status, 401);
  assert.deepEqual(await live.next(), { type: "bye", reason: "expired" });
  assert.equal((await call(host, paths.session, { headers: second.read })).status, 200);
  assert.equal((await call(host, paths.session, { headers: third.read })).status, 200);
});

test("a second host for the same workspace is refused", async t => {
  const first = await start(t);
  const again = () => createHost({
    state: first.state.provider, actions: first.actions.provider, clock: first.time.clock, timers: first.time.timers,
    assets: first.assets, stateDirectory: first.stateDirectory
  });
  await assert.rejects(again(), new RegExp(
    `^Error: Another dashboard host is already running for this workspace \\(process ${process.pid}\\)\\. Stop it first\\.`));
  assert.equal((await call(first.host, "/")).status, 200);
  assert.equal(first.state.listeners, 1);
  assert.ok(existsSync(join(first.stateDirectory, lockName)));
  await first.host.stop();
  assert.ok(!existsSync(join(first.stateDirectory, lockName)));
  const second = await again();
  assert.equal((await call(second, "/")).status, 200);
  await second.stop();
});

test("the lock replaces a dead owner and fails closed on anything unclear", t => {
  const { stateDirectory, assets } = place(t);
  const path = join(stateDirectory, lockName);
  const probe = (alive: boolean, more: Partial<LockProbe> = {}): LockProbe =>
    ({ platform: process.platform, pid: 4242, uid: process.getuid!(), alive: () => alive, ...more });

  writeFileSync(path, JSON.stringify({ pid: 999, id: "gone" }));
  assert.throws(() => acquireLock(stateDirectory, probe(true)), /already running for this workspace \(process 999\)/);
  const release = acquireLock(stateDirectory, probe(false));
  assert.equal(JSON.parse(readFileSync(path, "utf8")).pid, 4242);
  assert.equal(statSync(path).mode & 0o077, 0);
  assert.throws(() => acquireLock(stateDirectory, probe(true)), /process 4242/);
  release();
  assert.ok(!existsSync(path));

  for (const unclear of ["", "not json", "{}", '{"pid":"7"}', '{"pid":-1}', '{"pid":1.5}']) {
    writeFileSync(path, unclear);
    assert.throws(() => acquireLock(stateDirectory, probe(false)),
      /already running for this workspace\. Stop it first\. If none is running, delete dashboard-host\.lock/);
    assert.equal(readFileSync(path, "utf8"), unclear);
  }

  // A release never removes a lock that now belongs to someone else.
  writeFileSync(path, JSON.stringify({ pid: 999, id: "gone" }));
  const mine = acquireLock(stateDirectory, probe(false));
  writeFileSync(path, JSON.stringify({ pid: 5, id: "theirs" }));
  mine();
  assert.equal(JSON.parse(readFileSync(path, "utf8")).id, "theirs");

  assert.throws(() => acquireLock(join(stateDirectory, "missing"), probe(false)), /does not exist/);
  assert.throws(() => acquireLock(join(assets, "index.html"), probe(false)), /does not exist/);
  const shared = join(stateDirectory, "..", "dist");
  chmodSync(shared, 0o755);
  assert.throws(() => acquireLock(shared, probe(false)), /must belong to this user and be closed to others/);
  assert.throws(() => acquireLock(stateDirectory, probe(false, { uid: process.getuid!() + 1 })), /must belong to this user/);
  // Of several hosts that judge the same dead owner only one may replace it.
  writeFileSync(path, JSON.stringify({ pid: 999, id: "gone" }));
  let winner = () => {};
  assert.throws(() => acquireLock(stateDirectory, probe(false, {
    pid: 11,
    alive() {
      winner = acquireLock(stateDirectory, probe(false, { pid: 12 }));
      return false;
    }
  })), /already running for this workspace/);
  assert.equal(JSON.parse(readFileSync(path, "utf8")).pid, 12);
  winner();
  // While one is replacing it, the others touch nothing.
  writeFileSync(path, JSON.stringify({ pid: 999, id: "gone" }));
  writeFileSync(join(stateDirectory, takeoverName), "{}");
  assert.throws(() => acquireLock(stateDirectory, probe(false)), /is starting for this workspace.*delete dashboard-host\.takeover/);
  assert.equal(JSON.parse(readFileSync(path, "utf8")).pid, 999);
  assert.deepEqual(readdirSync(stateDirectory).sort(), [lockName, takeoverName].sort());

  // Windows has no mode bits or user ids to check.
  acquireLock(shared, probe(false, { platform: "win32", uid: undefined }))();
  assert.ok(!existsSync(join(shared, lockName)));
});

test("an unbuilt dashboard or a taken port stops the start and leaves no lock", async t => {
  const first = await start(t);
  const other = place(t);
  const options = {
    state: first.state.provider, actions: first.actions.provider, clock: first.time.clock, timers: first.time.timers,
    assets: other.assets, stateDirectory: other.stateDirectory
  };
  await assert.rejects(createHost({ ...options, port: first.host.port }), new RegExp(`Port ${first.host.port} is already in use`));
  for (const port of [-1, 65_536, 1.5, Number.NaN]) await assert.rejects(createHost({ ...options, port }), /between 0 and 65535/);
  await assert.rejects(createHost({ ...options, port: 80 }), /cannot use port 80/);
  // A provider that fails at the last step must not leave a listener behind.
  await assert.rejects(createHost({
    ...options, state: { ...options.state, onDelta() { throw Error("no subscription"); } }
  }), /no subscription/);
  // Only the first host still listens.
  await until(() => process.getActiveResourcesInfo().filter(name => name === "TCPServerWrap").length === 1);
  assert.ok(!existsSync(join(other.stateDirectory, lockName)));
  await assert.rejects(createHost({ ...options, assets: join(other.root, "nowhere") }), /The dashboard is not built/);
  await assert.rejects(createHost({ ...options, assets: other.stateDirectory }), /The dashboard is not built/);
  writeFileSync(join(other.assets, "index.html"), "<html></html>");
  await assert.rejects(createHost({ ...options }), /no agentrelay-mode tag/);
  assert.ok(!existsSync(join(other.stateDirectory, lockName)));
  assert.equal(first.state.listeners, 1);
});

test("the host listens on loopback only", async t => {
  const { host } = await start(t);
  assert.match(host.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(await reaches(host.port, "127.0.0.1"), true);
  assert.equal(await reaches(host.port, "::1"), false);
  const elsewhere = Object.values(networkInterfaces()).flat()
    .filter(item => item && !item.internal && item.family === "IPv4").map(item => item!.address);
  for (const address of elsewhere) assert.equal(await reaches(host.port, address), false, address);
});

test("stopping leaves no listener, timer, lock or subscription", async t => {
  const { host, time, state, stateDirectory } = await start(t);
  const session = await signIn(host);
  const open = await tab(host, session);
  await open.next();
  assert.equal(time.pending, 1);
  assert.equal(state.listeners, 1);
  const stopped = host.stop();
  assert.equal(host.stop(), stopped);
  assert.deepEqual(await open.next(), { type: "bye", reason: "shutdown" });
  assert.deepEqual(await open.end(), { code: 1001, reason: "shutdown" });
  await within(stopped, "the host to stop");
  assert.equal(time.pending, 0);
  assert.equal(state.listeners, 0);
  assert.ok(!existsSync(join(stateDirectory, lockName)));
  assert.equal(await reaches(host.port, "127.0.0.1"), false);
  await turn();
  assert.deepEqual(process.getActiveResourcesInfo().filter(name => /TCPServerWrap|Timeout/.test(name)), []);
});

test("connections that ignore shutdown are cut off after the grace period", async t => {
  const { host, time, actions } = await start(t);
  const session = await signIn(host);
  // An action that never answers holds its request open.
  let reached = () => {};
  const called = new Promise<void>(done => { reached = done; });
  actions.answer = () => {
    reached();
    return new Promise(() => {});
  };
  const hanging = call(host, paths.intents, json(freeze, session.write)).then(() => "answered", () => "cut");
  await called;
  const stuck = connect(host.port, "127.0.0.1");
  const answer = new Promise<string>(resolve => stuck.once("data", chunk => resolve(String(chunk))));
  stuck.write(`GET ${paths.events} HTTP/1.1\r\nHost: 127.0.0.1:${host.port}\r\nOrigin: ${host.origin}\r\n` +
    `Sec-WebSocket-Protocol: ${eventsProtocol}, ${session.proof}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
    "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n");
  assert.match(await answer, /^HTTP\/1\.1 101 /);
  const gone = new Promise<void>(resolve => stuck.on("close", () => resolve()));
  let done = false;
  const stopped = host.stop().then(() => { done = true; });
  for (let i = 0; i < 20; i++) await turn();
  assert.equal(done, false);
  time.advance(defaults.closeMs);
  await within(stopped, "the host to stop");
  await within(gone, "the stuck connection to end");
  assert.equal(await hanging, "cut");
  assert.equal(time.pending, 0);
});

test("a list of subprotocols that is too long is refused before it is read", () => {
  const origin = "http://127.0.0.1:4180";
  const asked: string[] = [];
  const session = { expires: 1 };
  const gate = createGate(origin, { find(proof: string) { asked.push(proof); return session; } } as unknown as Sessions);
  const admit = (list: string) => gate.admit({ headersDistinct: { host: ["127.0.0.1:4180"], origin: [origin],
    "sec-websocket-protocol": [list] } } as unknown as IncomingMessage, { write: true, proof: "protocol" });
  const start = `${eventsProtocol}, `;
  const longest = start + "p".repeat(128 - start.length);
  assert.deepEqual(admit(longest), { session });
  assert.deepEqual(admit(longest + "p"), { status: 401, error: "session" });
  assert.equal(asked.length, 1);
});
