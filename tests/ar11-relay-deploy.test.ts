// #52. The folder that relay/assemble.mjs makes for a host: what is in it, and that the relay starts from it
// alone with the command and the settings of docs/ar11/deploy.md. The page is a small stand-in for the built
// one, and no host is asked. The tests start that script, its compiler and the relay, each on loopback, with an
// environment of its own and with the stand-in for the store of keys. All values are made up.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { ask, builtPage, key, name, pageFolder, script, temporary } from "./ar11-relay-app-kit.js";
import { noStore } from "./helpers.js";

type Package = { engines: unknown; scripts?: unknown; dependencies: Record<string, string> };
type Lock = { packages: Record<string, Package> };
const json = <T>(...path: string[]) => JSON.parse(readFileSync(join(...path), "utf8")) as T;
const list = (folder: string) => readdirSync(folder, { recursive: true, encoding: "utf8" }).sort();
// The compiler that the script starts gets the stand-in too.
const env = { NODE_OPTIONS: noStore().join(" ") };
function assemble(...args: string[]) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join("relay", "assemble.mjs"), ...args], { env, encoding: "utf8", timeout: 60_000 });
  return { status, text: stdout + stderr };
}

test("the folder for a host has the relay, the page and one web process, and the relay starts from it alone", async t => {
  const page = pageFolder(t), to = join(temporary(t), "relay-host");
  writeFileSync(join(page, ".left-behind"), "made up");
  assert.deepEqual(assemble(page, to), { status: 0, text: "" });
  assert.deepEqual(readdirSync(to).sort(), [".gitignore", "Procfile", "dist", "package-lock.json", "package.json", "page"]);
  assert.deepEqual(list(join(to, "page")), ["assets", join("assets", "index-A1_b-2.js"), "index.html"]);
  // As it was built. The settings come at the start and are nowhere in the folder.
  assert.equal(readFileSync(join(to, "page", "index.html"), "utf8"), builtPage);

  // A host runs a script named "build" by itself, and takes another major version of Node without this line.
  const made = json<Package>(to, "package.json"), lock = json<Lock>(to, "package-lock.json"), own = json<Lock>("relay", "package-lock.json");
  assert.deepEqual([made.scripts, made.engines], [undefined, { node: "24.x" }]);
  // What npm ci asks of the two files, and the one library as the repository has it.
  assert.deepEqual(lock.packages[""]!.dependencies, made.dependencies);
  assert.deepEqual(Object.keys(lock.packages), ["", "node_modules/ws"]);
  assert.deepEqual(lock.packages["node_modules/ws"], own.packages["node_modules/ws"]);

  const [, file] = /^web: node (\S+)\n$/.exec(readFileSync(join(to, "Procfile"), "utf8"))!;
  // In place of npm ci, which needs the network.
  mkdirSync(join(to, "node_modules"));
  symlinkSync(dirname(createRequire(import.meta.url).resolve("ws/package.json")), join(to, "node_modules", "ws"));
  const relay = start(t, to, file!);
  const port = await relay.port();
  assert.equal((await ask(t, port, "GET /health HTTP/1.1", ["Host: any.example.org"])).body, "ok");
  const secure = [`Host: ${name}`, "X-Forwarded-Proto: https"];
  const shown = await ask(t, port, "GET / HTTP/1.1", secure);
  assert.equal(shown.status, 200);
  assert.ok(shown.body.includes(`<meta name="agentrelay-relay" content="wss://${name}" />`) && shown.body.includes(`content="${key.workspace}"`));
  assert.equal((await ask(t, port, "GET /assets/index-A1_b-2.js HTTP/1.1", secure)).body, script);
  assert.equal((await ask(t, port, "GET / HTTP/1.1")).status, 308);
  relay.child.kill("SIGTERM");
  assert.equal(await relay.ended, 0, relay.out());
});

function start(t: TestContext, folder: string, file: string) {
  const child = spawn(process.execPath, [file], { cwd: folder, stdio: ["ignore", "pipe", "pipe"], env: { ...env,
    AGENTRELAY_RELAY_NAME: name, AGENTRELAY_RELAY_ROOMS: key.workspace, AGENTRELAY_RELAY_PAGE: "page", AGENTRELAY_RELAY_BEHIND_PROXY: "yes", AGENTRELAY_RELAY_HOST: "127.0.0.1", PORT: "0" } });
  t.after(() => { child.kill("SIGKILL"); });
  let out = "";
  const ended = new Promise<number | string | null>(done => child.once("close", (code, signal) => done(code ?? signal)));
  const listening = new Promise<number>((done, failed) => {
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (text: string) => {
      out += text;
      const found = /"port":(\d+)/.exec(out);
      if (found) done(Number(found[1]));
    });
    void ended.then(() => failed(Error(`The relay ended: ${out}`)));
  });
  return { child, ended, out: () => out, port: () => listening };
}

test("the script writes over nothing, and leaves nothing after a page that the relay would refuse", t => {
  const page = pageFolder(t), place = temporary(t), old = join(place, "old"), to = join(place, "new");
  mkdirSync(old);
  writeFileSync(join(old, "kept"), "made up");
  assert.deepEqual(assemble(page, old), { status: 1, text: "The new folder could not be made. The system said EEXIST.\n" });
  assert.deepEqual(list(old), ["kept"]);
  // A page that a relay has already given its tags is no fresh build.
  writeFileSync(join(page, "index.html"), builtPage.replace("<head>", '<head><meta name="agentrelay-relay" content="wss://old.example.org" />'));
  assert.deepEqual(assemble(page, to), { status: 1, text: "Nothing was made. The page is no fresh build of the dashboard.\n" });
  for (const args of [[], [page], [page, to, "more"]]) assert.equal(assemble(...args).status, 1);
  assert.deepEqual(readdirSync(place), ["old"]);
});
