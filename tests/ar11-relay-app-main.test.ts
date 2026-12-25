// #48, step 4a. The relay as a package: its build, its start from the environment, its end, and
// the folder for a static host. The tests start the compiler, main.js and prepare.js of that build
// and nothing else, each with an environment of its own, on a free port of loopback and with the
// stand-in for the store of keys.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { enoughFiles, readConfig, tellable, type Environment } from "../relay/src/config.js";
import { OptionError } from "../relay/src/core.js";
import { httpLimits } from "../relay/src/limits.js";
import { ask, key, name, pageFolder, script, temporary } from "./ar11-relay-app-kit.js";
import { roomKey } from "./ar11-relay-kit.js";
import { noStore } from "./helpers.js";

// The package as it would be unpacked elsewhere, with the one library beside it.
const place = realpathSync(mkdtempSync(join(tmpdir(), "agentrelay-relay-")));
after(() => rmSync(place, { recursive: true, force: true }));
const { resolve } = createRequire(import.meta.url);
execFileSync(process.execPath, [...noStore(), resolve("typescript/lib/tsc.js"), "-p", "relay", "--outDir", join(place, "dist")], { stdio: "pipe" });
copyFileSync(join("relay", "package.json"), join(place, "package.json"));
mkdirSync(join(place, "node_modules"));
symlinkSync(dirname(resolve("ws/package.json")), join(place, "node_modules", "ws"));
const program = (file: string) => join(place, "dist", "relay", "src", file);

const right = (folder: string): Record<string, string> => ({ AGENTRELAY_RELAY_NAME: name, AGENTRELAY_RELAY_ROOMS: key.workspace, AGENTRELAY_RELAY_PAGE: folder, PORT: "0" });

test("the package builds and loads without the repository", async () => {
  const { main } = JSON.parse(readFileSync(join(place, "package.json"), "utf8")) as { main: string };
  const built = await import(pathToFileURL(join(place, main)).href) as object;
  assert.deepEqual(Object.keys(built), ["createRelay"]);
  const files = readdirSync(join(place, "dist"), { recursive: true, encoding: "utf8" }).filter(file => file.endsWith(".js"));
  assert.deepEqual(files.filter(file => !file.startsWith("relay")), [join("dashboard", "src", "live", "contracts", "channel.js")]);
});

function start(t: TestContext, env: Record<string, string>) {
  const child = spawn(process.execPath, [...noStore(), program("main.js")], { env, cwd: place, stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => { child.kill("SIGKILL"); });
  let out = "";
  let changed = () => {};
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (text: string) => { out += text; changed(); });
  const ended = new Promise<number | string | null>(done => child.once("close", (code, signal) => { done(code ?? signal); changed(); }));
  return {
    child, ended, out: () => out,
    async port() {
      while (!out.includes('"listening"')) {
        assert.equal(child.exitCode, null, out);
        await new Promise<void>(done => { changed = done; });
      }
      return Number(/"port":(\d+)/.exec(out)?.[1]);
    }
  };
}

test("the program starts from its environment, serves, and ends on SIGTERM and SIGINT", async t => {
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    const relay = start(t, right(pageFolder(t)));
    const port = await relay.port();
    assert.equal((await ask(t, port, "GET /health HTTP/1.1", ["Host: any"])).body, "ok");
    assert.equal((await ask(t, port, "GET /assets/index-A1_b-2.js HTTP/1.1")).body, script);
    assert.equal((await ask(t, port, "GET /secret-path HTTP/1.1")).status, 404);
    relay.child.kill(signal);
    assert.equal(await relay.ended, 0);
    assert.deepEqual(relay.out().trim().split("\n").map(line => JSON.parse(line) as unknown),
      [{ event: "started" }, { event: "listening", port }, { event: "refused", kind: "path", times: 1 }, { event: "stopped" }]);
  }
});

test("a port that is taken ends the program with the system's word for it", async t => {
  const first = start(t, right(pageFolder(t)));
  const port = await first.port();
  const second = start(t, { ...right(pageFolder(t)), PORT: `${port}` });
  assert.equal(await second.ended, 1);
  assert.equal(second.out(), '{"event":"started"}\nThe relay did not start. The system said EADDRINUSE.\n');
  first.child.kill("SIGTERM");
  await first.ended;
  // A port from the configuration is a value, so the log does not repeat it. The program also ends
  // well when nobody reads its log any more.
  const third = start(t, { ...right(pageFolder(t)), PORT: `${port}` });
  await third.port();
  assert.ok(third.out().endsWith('{"event":"listening"}\n'));
  third.child.stdout.destroy();
  third.child.kill("SIGTERM");
  assert.equal(await third.ended, 0);
});

test("a wrong configuration ends the program and names the setting, never its value", async t => {
  const folder = pageFolder(t);
  const good = right(folder);
  const without = (key: string): Environment => Object.fromEntries(Object.entries(good).filter(([name]) => name !== `AGENTRELAY_RELAY_${key}` && name !== key));
  const set = (key: string, value: string): Environment => ({ ...good, [key === "PORT" ? key : `AGENTRELAY_RELAY_${key}`]: value });
  const id = roomKey("two").workspace;
  const cases: [Environment, RegExp][] = [
    [without("NAME"), /_NAME is missing/], [set("NAME", ""), /_NAME is missing/], [without("ROOMS"), /_ROOMS is missing/], [without("PAGE"), /Exactly one of/], [without("PORT"), /PORT must/],
    ...["Secret.example.com", "https://secret.example.com", "secret.example.com:443", "secret.example.com.", "secret.example.com/x", " secret.example.com", "secret.example.com:99999"].map((value): [Environment, RegExp] => [set("NAME", value), /relay's name/]),
    ...["secret", `${key.workspace},`, `${key.workspace}, ${id}`, `${key.workspace} ${id}`, `${id}=`].map((value): [Environment, RegExp] => [set("ROOMS", value), /workspace id has/]),
    [set("ROOMS", `${id},${id}`), /named once/], [set("ROOMS", Array.from({ length: 17 }, (_, i) => roomKey(`${i}`).workspace).join(",")), /1 to 16 rooms/],
    [set("PAGE_ORIGIN", "https://secret.example.com"), /Exactly one of/], [set("PAGE", ""), /Exactly one of/],
    ...["http://127.0.0.1:8080", "http://secret.example.com", "secret.example.com"].map((value): [Environment, RegExp] => [{ ...without("PAGE"), AGENTRELAY_RELAY_PAGE_ORIGIN: value }, /_PAGE_ORIGIN must begin/]),
    ...["https://secret.example.com/", "https://Secret.example.com", "https://secret.example.com:443", "https://a@secret.example.com"].map((value): [Environment, RegExp] => [{ ...without("PAGE"), AGENTRELAY_RELAY_PAGE_ORIGIN: value }, /origin of the page/]),
    ...["", "true", "1", "YES", "secret"].map((value): [Environment, RegExp] => [set("BEHIND_PROXY", value), /_BEHIND_PROXY must/]),
    ...["", "localhost", "secret", "0.0.0", "127.0.0.1:1"].map((value): [Environment, RegExp] => [set("HOST", value), /_HOST must/]),
    ...["", "-1", "65536", "080", "1e3", "80 ", "secret"].map((value): [Environment, RegExp] => [set("PORT", value), /PORT must/]),
    [set("BEHIND_PROXI", "secret"), /is no setting/], [set("NAMEX", "secret"), /is no setting/]
  ];
  for (const [env, text] of cases) {
    assert.throws(() => readConfig(env), (error: Error) => {
      assert.ok(error instanceof OptionError);
      assert.match(error.message, text);
      assert.doesNotMatch(error.message, /secret/i);
      return true;
    }, JSON.stringify(env));
  }
  assert.deepEqual(readConfig(good), { name, rooms: [key.workspace], page: { folder }, behindProxy: false, port: 0, host: "127.0.0.1" });
  assert.deepEqual(readConfig({ ...without("PAGE"), AGENTRELAY_RELAY_PAGE_ORIGIN: "https://page.example.com", AGENTRELAY_RELAY_ROOMS: `${key.workspace},${id}`,
    AGENTRELAY_RELAY_BEHIND_PROXY: "yes", AGENTRELAY_RELAY_HOST: "::", PORT: "65535" }),
  { name, rooms: [key.workspace, id], page: { origin: "https://page.example.com" }, behindProxy: true, port: 65_535, host: "::" });
  assert.equal(tellable(new Error("secret")), "The cause is not shown, because it may hold a value.");
  assert.equal(tellable(Object.assign(new Error("secret"), { code: "ENOENT" })), "The system said ENOENT.");
  assert.doesNotMatch(tellable(Object.assign(new Error("secret"), { code: "a secret" })), /secret/);

  for (const env of [set("NAME", "Secret.example.com"), set("PAGE", join(folder, "secret")), set("PAGE", join(folder, "assets"))]) {
    const relay = start(t, env as Record<string, string>);
    assert.equal(await relay.ended, 1);
    assert.match(relay.out(), /^The relay did not start\. [^\n]+\n$/);
    assert.doesNotMatch(relay.out(), /secret|assets/i);
  }
});

test("with too few open files the program does not start, and without the number it says so once", async t => {
  const { openFiles } = httpLimits;
  for (const limit of [openFiles, openFiles + 1, "unlimited"]) assert.equal(enoughFiles(limit), true);
  for (const limit of [undefined, null, "", "4500", {}]) assert.equal(enoughFiles(limit), false);
  for (const limit of [openFiles - 1, 0, NaN]) assert.throws(() => enoughFiles(limit), (error: Error) => error instanceof OptionError && /at least 4500 files/.test(error.message));

  // Loaded before the program. It gives another report, with a secret wherever the real one could
  // have something of the environment.
  const report = join(temporary(t), "report.mjs");
  const run = (body: string) => {
    writeFileSync(report, `process.report.getReport = () => { ${body} };`);
    return start(t, { ...right(pageFolder(t)), NODE_OPTIONS: `--import=${pathToFileURL(report).href}` });
  };
  const few = run(`return { environmentVariables: { A: "secret" }, userLimits: { open_files: { soft: ${openFiles - 1}, hard: "unlimited" } } };`);
  assert.equal(await few.ended, 1);
  assert.equal(few.out(), "The relay did not start. The system must let the relay open at least 4500 files.\n");
  for (const body of ["throw new Error('secret');", "return {};", "return { userLimits: { open_files: { soft: 'secret' } } };",
    // Asked for without the two switches it would hold the environment and names of the network.
    `return process.report.excludeEnv && process.report.excludeNetwork ? {} : { userLimits: { open_files: { soft: ${openFiles} } } };`]) {
    const relay = run(body);
    const port = await relay.port();
    relay.child.kill("SIGTERM");
    assert.equal(await relay.ended, 0);
    assert.deepEqual(relay.out().trim().split("\n").map(line => JSON.parse(line) as unknown), [{ event: "openFilesUnknown" }, { event: "started" }, { event: "listening", port }, { event: "stopped" }]);
  }
});

test("a signal while the program starts ends it as later, without a fault", async t => {
  const early = join(temporary(t), "early.mjs");
  writeFileSync(early, `import { Server } from "node:net";
const { listen } = Server.prototype;
Server.prototype.listen = function (...args) { const made = listen.apply(this, args); process.emit("SIGTERM"); return made; };`);
  const relay = start(t, { ...right(pageFolder(t)), NODE_OPTIONS: `--import=${pathToFileURL(early).href}` });
  assert.equal(await relay.ended, 0);
  assert.equal(relay.out(), '{"event":"started"}\n{"event":"stopped"}\n');
});

test("an error that nobody caught ends the program with one fixed line", async t => {
  // Loaded before the program. It throws what a request could have left in an error.
  const fault = join(temporary(t), "fault.mjs");
  for (const text of ["setTimeout(() => { throw Object.assign(new Error('secret'), { rawPacket: 'secret' }); }, 1500);", "setTimeout(() => Promise.reject(new Error('secret')), 1500);"]) {
    writeFileSync(fault, text);
    const relay = start(t, { ...right(pageFolder(t)), NODE_OPTIONS: `--import=${pathToFileURL(fault).href}` });
    await relay.port();
    assert.equal(await relay.ended, 1);
    assert.equal(relay.out().trim().split("\n").at(-1), '{"event":"failed"}');
    assert.ok(!relay.out().includes("secret"));
  }
});

test("prepare makes a new folder for a static host and writes over nothing", t => {
  const from = pageFolder(t);
  const to = join(temporary(t), "static");
  const env = { AGENTRELAY_RELAY_NAME: name, AGENTRELAY_RELAY_ROOMS: key.workspace };
  const run = (args: string[], more: Record<string, string> = {}) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [...noStore(), program("prepare.js"), ...args], { env: { ...env, ...more }, cwd: place, encoding: "utf8" });
    return { status, text: stdout + stderr };
  };
  assert.deepEqual(run([from, to]), { status: 0, text: "" });
  assert.deepEqual(readdirSync(to, { recursive: true, encoding: "utf8" }).sort(), ["_headers", "assets", join("assets", "index-A1_b-2.js"), "index.html"]);
  assert.equal(readFileSync(join(to, "assets", "index-A1_b-2.js"), "utf8"), script);
  const page = readFileSync(join(to, "index.html"), "utf8");
  const policy = /<head>\n {4}<meta http-equiv="Content-Security-Policy" content="([^"]+)" \/>/.exec(page)![1]!;
  assert.ok(page.includes(`<meta name="agentrelay-relay" content="wss://${name}" />`) && page.includes(`<meta name="agentrelay-workspace" content="${key.workspace}" />`));
  assert.equal(readFileSync(join(to, "_headers"), "utf8"), `/*
  Content-Security-Policy: ${policy}; frame-ancestors 'none'
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Resource-Policy: same-origin
  Strict-Transport-Security: max-age=31536000
/assets/index-A1_b-2.js
  Cache-Control: private, max-age=31536000, immutable
/
  Cache-Control: no-store
/index.html
  Cache-Control: no-store
`);
  assert.deepEqual(run([from, to]), { status: 1, text: "Nothing usable was made. The system said EEXIST.\n" });
  const empty = temporary(t);
  assert.equal(run([from, empty]).status, 1);
  assert.deepEqual(readdirSync(empty), []);
  const other = join(dirname(to), "other");
  for (const [args, more] of [[[from], {}], [[from, other, "more"], {}], [[join(from, "assets"), other], {}], [[from, other], { AGENTRELAY_RELAY_NAME: "Secret" }]] as const) {
    const { status, text } = run([...args], more);
    assert.equal(status, 1);
    assert.ok(!text.includes(from) && !text.includes("Secret"), text);
    assert.equal(existsSync(other), false);
  }
});

test("the container file takes in named paths only, runs no install script and is not root", () => {
  const text = readFileSync(join("relay", "Dockerfile"), "utf8");
  const steps = text.split("\n").filter(line => /^[A-Z]+ /.test(line));
  assert.ok(!steps.some(line => /^(ARG|ADD|VOLUME)/.test(line) || /^COPY \. /.test(line)));
  for (const line of text.split("\n").filter(line => /npm ci/.test(line))) assert.match(line, /npm ci .*--ignore-scripts/);
  const last = steps.slice(steps.findLastIndex(line => line.startsWith("FROM ")));
  assert.ok(last.includes("USER node"));
  assert.equal(last.at(-1), 'CMD ["node", "dist/relay/src/main.js"]');
  const ignored = readFileSync(join("relay", "Dockerfile.dockerignore"), "utf8").split("\n").filter(line => line && !line.startsWith("#"));
  assert.equal(ignored[0], "*");
  // Every path that is copied from the repository exists and is let through.
  for (const line of steps.filter(line => line.startsWith("COPY ") && !line.includes("--from"))) {
    for (const path of line.split(" ").slice(1, -1)) {
      assert.ok(existsSync(path), path);
      assert.ok(ignored.includes(`!${path}`), path);
    }
  }
});
