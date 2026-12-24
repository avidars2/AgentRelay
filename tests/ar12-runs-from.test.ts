// Where the service runs from is for the signed-in page only.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { test, type TestContext } from "node:test";
import { paths } from "../dashboard/src/live/contracts/wire.js";
import { createPlaceholderProviders } from "../src/dashboard/host/placeholders.js";
import { runsFrom } from "../src/dashboard/program.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { call, json, signIn } from "./ar4-host-support.js";
import { liar, openRoutes, joins } from "./ar12-machines-kit.js";
import { chat } from "./ar12-text-kit.js";
import { until } from "./ar4-devices-kit.js";
import { disposable } from "./helpers.js";

const invented = { node: "/invented-node/bin/node", checkout: "/invented-checkout" };

test("the paths are those of this Node and this checkout", () => {
  const found = runsFrom()!;
  assert.equal(found.node, process.execPath);
  assert.ok(isAbsolute(found.checkout));
  assert.equal(JSON.parse(readFileSync(join(found.checkout, "package.json"), "utf8")).name, "agentrelay");
});

test("a path that would not survive between quotes, or a checkout without the connector, is not given", t => {
  const root = disposable(t);
  const made = (name: string) => {
    const folder = join(root, name);
    for (const file of ["dist/src/connector/main.js", "plugins/install.mjs"]) {
      mkdirSync(join(folder, file, ".."), { recursive: true });
      writeFileSync(join(folder, file), "");
    }
    return folder;
  };
  const node = "/opt/node/bin/node";
  const plain = made("with a space");
  assert.deepEqual(runsFrom(node, plain, "linux"), { node, checkout: plain });
  for (const name of ['a"b', "a`b", "a$(b)", "a\nb", "a\u202eb", "a\\b", "a<b", "a%b%", "a!b",
    "a\u201cb", "a\u201db", "a\u201eb", "a\u3164b", "a\ufe0fb", "a\u034fb", "a\u200bb"]) assert.equal(runsFrom(node, made(name), "linux"), undefined, name);
  assert.equal(runsFrom("node", plain, "linux"), undefined);
  assert.equal(runsFrom(`/${"n".repeat(500)}`, plain, "linux"), undefined);
  assert.equal(runsFrom(node, root, "linux"), undefined);
});

// Everything that this process prints from here to the end of the test. It still prints.
function printed(t: TestContext) {
  const lines: string[] = [];
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write;
    stream.write = ((chunk: string | Uint8Array, ...rest: never[]) => {
      lines.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("latin1"));
      return write.call(stream, chunk, ...rest);
    }) as typeof write;
    t.after(() => { stream.write = write; });
  }
  return lines;
}

test("only a signed-in page gets the paths: no chat, no paired machine, no history, no log and nothing stored", async t => {
  const output = printed(t);
  console.log("The test hears what is printed");
  assert.match(output.join(""), /hears what is printed/);
  const f = await assembled(t, { pairing: true, runsFrom: invented });
  const { view } = await f.tab();
  assert.deepEqual(view.runsFrom, invented);
  const has = (value: unknown) => /invented-(node|checkout)/.test(typeof value === "string" ? value : JSON.stringify(value));

  const other = await liar(f);
  const sable = await joins(f, "Sable", "builder");
  await openRoutes(f);
  const line = await other.open();
  line.list(["ab".repeat(16)]);
  line.state();
  await until(() => line.last("chat_state") && line.last("chat_list")?.chats.length, "the frames of the link");
  const stranger = await chat(f);
  for (const name of ["status", "agents", "inbox"]) {
    await sable.call(name);
    await stranger.call(name);
  }
  assert.ok(sable.frames.length > 2 && line.frames.length > 1);
  // Also hello, pending and ready, which come before any chat.
  for (const op of ["hello", "pending", "ready", "data"]) assert.ok(other.heard.some(text => JSON.parse(text).op === op), op);
  assert.equal(has([sable.frames, stranger.frames, line.frames, other.heard]), false);

  const session = await signIn(f.app);
  const history = await call(f.app, paths.history, { headers: session.read });
  assert.equal(history.status, 200);
  assert.equal(has(history.text), false);
  // Without the proof nothing of the host names them either.
  assert.equal(has((await call(f.app, "/")).text), false);
  assert.equal(has((await call(f.app, paths.history, { headers: { "sec-fetch-site": "same-origin" } })).text), false);
  const launch = await call(f.app, paths.session, json({ token: "x".repeat(43) }, { origin: f.app.origin }));
  assert.equal(launch.status, 401);
  const nowhere = await call(f.app, "/nowhere", { headers: session.read });
  assert.equal(nowhere.status, 404);
  assert.equal(has([launch.text, launch.headers, nowhere.text, nowhere.headers]), false);
  assert.equal(has([f.terminal, output]), false);
  for (const file of readdirSync(f.stateDirectory, { recursive: true, withFileTypes: true })) {
    if (file.isFile()) assert.equal(has(readFileSync(join(file.parentPath, file.name), "latin1")), false, file.name);
  }
});

test("a service that was not told says nothing", async t => {
  const f = await assembled(t);
  assert.equal("runsFrom" in (await f.tab()).view, false);
});

test("the demo says nothing", () => {
  assert.equal("runsFrom" in createPlaceholderProviders(Date.now).state.snapshot(), false);
});
