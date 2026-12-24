// Where the service runs from is for the signed-in page only.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { test } from "node:test";
import { paths } from "../dashboard/src/live/contracts/wire.js";
import { runsFrom } from "../src/dashboard/program.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { call, signIn } from "./ar4-host-support.js";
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
  for (const name of ['a"b', "a`b", "a$(b)", "a\nb", "a\u202eb", "a\\b", "a<b"]) assert.equal(runsFrom(node, made(name), "linux"), undefined, name);
  assert.equal(runsFrom("node", plain, "linux"), undefined);
  assert.equal(runsFrom(`/${"n".repeat(500)}`, plain, "linux"), undefined);
  assert.equal(runsFrom(node, root, "linux"), undefined);
});

test("only a signed-in page gets the paths: no chat, no paired machine, no history and nothing stored", async t => {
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
  assert.equal(has([sable.frames, stranger.frames, line.frames]), false);

  const session = await signIn(f.app);
  const history = await call(f.app, paths.history, { headers: session.read });
  assert.equal(history.status, 200);
  assert.equal(has(history.text), false);
  // Without the proof nothing of the host names them either.
  assert.equal(has((await call(f.app, "/")).text), false);
  assert.equal(has((await call(f.app, paths.history, { headers: { "sec-fetch-site": "same-origin" } })).text), false);
  assert.equal(has(f.terminal), false);
  for (const file of readdirSync(f.stateDirectory, { recursive: true, withFileTypes: true })) {
    if (file.isFile()) assert.equal(has(readFileSync(join(file.parentPath, file.name), "latin1")), false, file.name);
  }
});

test("a service that was not told says nothing", async t => {
  const f = await assembled(t);
  assert.equal("runsFrom" in (await f.tab()).view, false);
});
