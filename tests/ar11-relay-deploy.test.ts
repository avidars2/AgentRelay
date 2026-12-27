// #52. The folder that relay/assemble.mjs makes for a host: what is in it, and that the relay starts from it
// alone with the command and the settings of docs/ar11/deploy.md. The page is a small stand-in for the built
// one, and no host is asked. The script asks Git about its clone, so it runs in a small one with the relay's
// files as they are now. The tests start Git, that script, its compiler and the relay on loopback, with an
// environment of its own and with the stand-in for the store of keys. All values are made up.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { ask, builtPage, key, name, pageFolder, script, temporary } from "./ar11-relay-app-kit.js";
import { installedPackages, noStore } from "./helpers.js";

type Package = { version: string; dependencies: Record<string, string> };
type Lock = { packages: Record<string, Package> };
const json = <T>(...path: string[]) => JSON.parse(readFileSync(join(...path), "utf8")) as T;
// Every file with what is in it.
const contents = (folder: string) => Object.fromEntries(readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
  .map(({ parentPath, name }) => join(parentPath, name)).sort().map(path => [path.slice(folder.length + 1), readFileSync(path, "utf8")]));
// The compiler that the script starts gets the stand-in too. No setting of Git from this computer counts.
const env = { NODE_OPTIONS: noStore().join(" "), PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const git = (folder: string, ...args: string[]) => execFileSync("git", ["-C", folder, "-c", "user.name=made-up", "-c", "user.email=made-up@example.org", ...args], { env, encoding: "utf8" }).trim();

// What the relay is compiled from, in one commit.
function clone(t: TestContext) {
  const folder = join(temporary(t), "clone");
  for (const path of ["relay/src", "relay/assemble.mjs", "relay/tsconfig.json", "relay/package.json", "relay/package-lock.json",
    "dashboard/package.json", "dashboard/src/live/contracts/channel.ts"]) cpSync(path, join(folder, path), { recursive: true });
  symlinkSync(installedPackages(), join(folder, "node_modules"));
  git(folder, "init", "-q");
  git(folder, "add", "relay", "dashboard");
  git(folder, "commit", "-q", "-m", "made up");
  return { folder, revision: git(folder, "rev-parse", "HEAD") };
}
function assemble(clone: string, ...args: string[]) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(clone, "relay", "assemble.mjs"), ...args], { env, encoding: "utf8", timeout: 60_000 });
  return { status, text: stdout + stderr };
}
const refused = (why: string) => ({ status: 1, text: `Nothing was made. ${why}\n` });

test("the folder for a host has the relay, the page and one web process, and the relay starts from it alone", async t => {
  const { folder, revision } = clone(t), page = pageFolder(t), place = temporary(t), to = join(place, "relay-host");
  // The page names a second script, and that one a third. The others are no part of it.
  const more = { "index-A1_b-2.js": `${script}import("./view-B2.js");\n`, "view-B2.js": 'const parts = ["assets/wire-C3.js", "assets/more/list-E5.txt"];\n',
    "wire-C3.js": script, "more/list-E5.txt": "made up", "more/part-F6.js": script };
  more["wire-C3.js"] += 'import("./more/part-F6.js");\n';
  mkdirSync(join(page, "assets", "more"));
  for (const [file, text] of Object.entries(more)) writeFileSync(join(page, "assets", file), text);
  for (const file of [".left-behind", "notes.txt", "assets/old-D4.js"]) writeFileSync(join(page, file), "made up");
  assert.deepEqual(assemble(folder, page, to), { status: 0, text: `Made from revision ${revision}: 24 files.\n` });

  const own = json<Package>("relay", "package.json"), ownLock = json<Lock>("relay", "package-lock.json"), engines = { node: "24.x" };
  const { "package.json": made, "package-lock.json": lock, ...files } = contents(to);
  // In full, so nothing else gets in: no test, source map, declaration or setting.
  const compiled = ["claim", "config", "core", "index", "limits", "main", "page", "prepare", "rooms", "server", "socket", "websocket", "wire"].map(name => `dist/relay/src/${name}.js`);
  assert.deepEqual(Object.keys(files).sort(), [".gitignore", "Procfile", "dist/dashboard/src/live/contracts/channel.js", ...compiled,
    ...Object.keys(more).map(file => `page/assets/${file}`), "page/index.html"].sort());
  // As it was built. The settings come at the start and are nowhere in the folder.
  assert.equal(files["page/index.html"], builtPage);
  for (const [file, text] of Object.entries(more)) assert.equal(files[`page/assets/${file}`], text);
  // Else a rule of the owner's computer can leave the relay out of what is pushed.
  assert.equal(files[".gitignore"], "!/dist/\n!/page/\n/node_modules/\n.DS_Store\n");
  // The whole of both, with the one library in the version that the repository has. No scripts: a host runs one
  // named "build" by itself. Without "engines" it takes another major version of Node.
  assert.match(own.dependencies.ws!, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(JSON.parse(made!), { name: "agentrelay-relay", version: own.version, private: true, type: "module", engines, dependencies: { ws: own.dependencies.ws }, license: "MIT" });
  assert.deepEqual(JSON.parse(lock!), { ...ownLock, packages: { ...ownLock.packages, "": { ...ownLock.packages[""], engines } } });
  assert.deepEqual([ownLock.packages[""]!.dependencies, ownLock.packages["node_modules/ws"]!.version], [own.dependencies, own.dependencies.ws]);

  // The same revision gives the same folder.
  assert.equal(assemble(folder, page, join(place, "again")).status, 0);
  assert.deepEqual(contents(join(place, "again")), contents(to));

  const [, file] = /^web: node (\S+)\n$/.exec(files.Procfile!)!;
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
  assert.equal((await ask(t, port, "GET /assets/index-A1_b-2.js HTTP/1.1", secure)).body, more["index-A1_b-2.js"]);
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

test("the script writes over nothing, and leaves nothing after a page that is not whole or that the relay would refuse", t => {
  const { folder } = clone(t), page = pageFolder(t), place = temporary(t), old = join(place, "old"), to = join(place, "new"), index = join(page, "index.html");
  mkdirSync(old);
  writeFileSync(join(old, "kept"), "made up");
  assert.deepEqual(assemble(folder, page, old), { status: 1, text: "The new folder could not be made. The system said EEXIST.\n" });
  assert.deepEqual(contents(old), { kept: "made up" });
  // A page that a relay has already given its tags is no fresh build.
  writeFileSync(index, builtPage.replace("<head>", '<head><meta name="agentrelay-relay" content="wss://old.example.org" />'));
  assert.deepEqual(assemble(folder, page, to), refused("The page is no fresh build of the dashboard."));
  writeFileSync(index, builtPage.replace(/<script.*<\/script>/, ""));
  assert.deepEqual(assemble(folder, page, to), refused("The page names no script."));
  for (const name of ['"assets/icon.svg"', '"./icon.svg"', "/icon.svg", "'/icon.svg'", '"//cdn.example.org/icon.svg"', '"https://cdn.example.org/icon.svg"']) {
    writeFileSync(index, builtPage.replace("</head>", `<link rel="icon" href=${name}></head>`));
    assert.deepEqual(assemble(folder, page, to), refused(`The page names something in a way that is not known here: ${name}`));
  }
  writeFileSync(index, builtPage);
  writeFileSync(join(page, "assets", "index-A1_b-2.js"), 'import("./view-B2.js");');
  assert.deepEqual(assemble(folder, page, to), refused("The page names a file that is not there: assets/view-B2.js"));
  rmSync(join(page, "assets", "index-A1_b-2.js"));
  assert.deepEqual(assemble(folder, page, to), refused("The page names a file that is not there: assets/index-A1_b-2.js"));
  for (const args of [[], [page], [page, to, "more"]]) assert.equal(assemble(folder, ...args).status, 1);
  assert.deepEqual(readdirSync(place), ["old"]);
});

test("the script makes nothing from a clone with changes that are in no commit", t => {
  const { folder } = clone(t), page = pageFolder(t), place = temporary(t), to = join(place, "new");
  const dirty = refused("There are changes or new files in relay/ or dashboard/ that are in no commit.");
  for (const stray of ["relay/src/stray.ts", "dashboard/src/stray.ts"]) {
    writeFileSync(join(folder, stray), "export {};\n");
    // Such a setting of the owner would hide the file.
    git(folder, "config", "status.showUntrackedFiles", "no");
    assert.deepEqual(assemble(folder, page, to), dirty);
    rmSync(join(folder, stray));
  }
  // Git says nothing of such a file, and the compiler would take it.
  writeFileSync(join(folder, ".git", "info", "exclude"), "stray.ts\n");
  for (const [stray, seen] of [["relay/src/stray.ts", "src/stray.ts"], ["dashboard/src/stray.ts", "../dashboard/src/stray.ts"]] as const) {
    writeFileSync(join(folder, stray), "export {};\n");
    assert.equal(git(folder, "status", "--porcelain", "--untracked-files=all", "--", "relay", "dashboard"), "");
    assert.deepEqual(assemble(folder, page, to), { status: 1, text: `Nothing was made. Git ignores files that are in no commit. Seen from relay/ they are:\n${seen}\n` });
    rmSync(join(folder, stray));
  }
  appendFileSync(join(folder, "relay/src/main.ts"), "// made up\n");
  assert.deepEqual(assemble(folder, page, to), dirty);
  git(folder, "checkout", "-q", "--", ".");
  rmSync(join(folder, ".git"), { recursive: true });
  assert.deepEqual(assemble(folder, page, to), refused("Git could not tell the revision of this clone."));
  assert.deepEqual(readdirSync(place), []);
});
