// How the service finds the Codex program that wakes a chat (#62). Everything is
// in temporary folders, with stand-ins. No real Codex is looked for or started.
import { nodeFolder } from "./no-client.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs, { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { homedir, tmpdir, userInfo } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import type { Agent, CodexSearch } from "../dashboard/src/contracts.js";
import { badName, codexNamed, findCodex, inOneOf, placeOf, refusalOf, startOf, trail, type FindCodex, type Found } from "../src/dashboard/wake/programs.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { assembled, hour, minute } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { liar } from "./ar12-machines-kit.js";
import { chat, settle, tell, type Service } from "./ar12-text-kit.js";
import { codexHello, counts, desk, fakeCodex, quiet, wayOf } from "./ar12-wake-kit.js";

const slow = { timeout: 60_000, skip: process.platform === "win32" && "The stand-in for Codex is a script with a first line" };
const platform = process.platform === "linux" ? "linux" : "darwin";
// What a program gets when no folder of the PATH is left.
const system = "/usr/bin:/bin";
const target = platform === "linux" ? "linux-aarch64" : "macos-aarch64";

// A home folder and what a test puts into it.
function place(t: TestContext) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "ar-home-")));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const put = (path: string, text = "", mode = 0o755) => {
    const file = join(home, path);
    mkdirSync(dirname(file), { recursive: true, mode: 0o755 });
    writeFileSync(file, text, { mode });
    chmodSync(file, mode);
    return file;
  };
  const extension = (version: string, said: string | null = version, editor = ".vscode", suffix = `-${platform}-arm64`) => {
    const folder = `${editor}/extensions/openai.chatgpt-${version}${suffix}/bin/${target}`;
    if (said !== null) put(`${folder}/codex-package.json`, JSON.stringify({ version: said }), 0o644);
    return put(`${folder}/codex`);
  };
  // As npm installs it: a link to a launcher in a package.
  const npm = (folder: string, version: string) => {
    const launcher = put(`${folder}/lib/node_modules/@openai/codex/bin/codex.js`);
    put(`${folder}/lib/node_modules/@openai/codex/package.json`, JSON.stringify({ name: "@openai/codex", version }), 0o644);
    mkdirSync(join(home, folder, "bin"), { recursive: true });
    symlinkSync(launcher, join(home, folder, "bin/codex"));
    return join(home, folder, "bin/codex");
  };
  const look = (path: string[] = [], written: string[] = []) =>
    findCodex({ env: { PATH: path.map(folder => /^[/.]|^$/.test(folder) ? folder : join(home, folder)).join(delimiter) },
      home, platform, arch: "arm64", written });
  return { home, put, extension, npm, look };
}

test("no search from this test process can reach a real client", () => {
  assert.notEqual(homedir(), userInfo().homedir);
  assert.deepEqual([process.env.PATH, fs.readdirSync(nodeFolder), fs.readdirSync(homedir())], [nodeFolder, [process.platform === "win32" ? "node.exe" : "node"], []]);
  assert.deepEqual(findCodex({ written: [] }), { programs: [], refused: [], path: nodeFolder, ...process.platform === "win32" && { unchecked: true } });
  // The two ways around the folders above. See no-client.ts.
  for (const file of fs.readdirSync("src/dashboard/wake")) assert.doesNotMatch(readFileSync(join("src/dashboard/wake", file), "utf8"), /execPath|argv0|userInfo/, file);
});

test("no program is taken from the checkout of AgentRelay, wherever the service was started", slow, t => {
  // Beside the test home, so it goes with it. The other tests have their home folder in the
  // checkout, which then does not count. So this one has a home folder elsewhere, and works there.
  const folder = mkdtempSync(join(dirname(nodeFolder), "checkout-"));
  writeFileSync(join(folder, "codex"), "", { mode: 0o755 });
  const { home } = place(t), before = process.cwd();
  t.after(() => process.chdir(before));
  process.chdir(home);
  const options = { env: { PATH: folder }, home };
  assert.deepEqual(findCodex(options).programs, []);
  assert.deepEqual(findCodex({ ...options, written: [] }).programs.map(item => item.program), [join(folder, "codex")]);
});

test("the program on the PATH comes first, then that of the newest Codex extension, each with its version", slow, t => {
  const { look, extension, npm, put } = place(t);
  assert.deepEqual(look(["nothing"]), { programs: [], refused: [], path: "" });
  const inPath = npm("node", "0.179.0");
  extension("26.9.1", "0.150.0");
  const newest = extension("26.1218.2", "0.180.0-alpha.5.1");
  extension("26.1218.10", "0.181.0", ".vscode", "-win32-x64");
  extension("99.1.1", "9.9.9", ".cursor");
  put(".vscode/extensions/somebody.chatgpt-99.0.0/bin/codex");
  const insiders = extension("26.1300.0", null, ".vscode-insiders", "");
  assert.deepEqual(look(["empty", "node/bin"]), { refused: [], path: dirname(inPath), programs: [
    { program: inPath, from: "path", version: "0.179.0" },
    { program: newest, from: "vscode", version: "0.180.0-alpha.5.1" },
    { program: insiders, from: "vscode-insiders", version: null }
  ] });
});

test("an extension without its program where it was is named, and an older one does not take its place", slow, t => {
  const { look, extension, put } = place(t);
  extension("26.1.1");
  put(`.vscode/extensions/openai.chatgpt-26.2.0-${platform}-arm64/package.json`, "{}");
  const { programs, refused } = look();
  assert.deepEqual(programs, []);
  assert.equal(refused.length, 1);
  assert.match(refused[0]!.why, /An update may have moved it/);
  assert.match(refused[0]!.program, /26\.2\.0/);
});

test("no program is taken that somebody else can change, that is no program, or that is where chats write", slow, t => {
  const { look, npm, put, home, extension } = place(t);
  const why = (path: string[], written?: string[]) => look(path, written).refused.map(item => item.why.split(" ")[0] + " " + item.why.split(" ")[1]);
  const good = npm("node", "0.179.0");
  assert.equal(refusalOf(good), null);
  // Each folder on the way, the file, and the folder that a link leads to.
  for (const [path, mode] of [["node/bin", 0o777], ["node", 0o757], ["node/lib/node_modules/@openai/codex/bin/codex.js", 0o777],
    ["node/lib/node_modules/@openai", 0o777]] as const) {
    const before = statSync(join(home, path)).mode & 0o7777;
    chmodSync(join(home, path), mode);
    assert.deepEqual([look(["node/bin"]).programs, why(["node/bin"])], [[], ["Somebody else"]], path);
    chmodSync(join(home, path), before);
  }
  assert.equal(look(["node/bin"]).programs.length, 1);
  put("plain/codex", "", 0o644);
  mkdirSync(join(home, "folder/codex"), { recursive: true });
  mkdirSync(join(home, "dangling"));
  symlinkSync(join(home, "nowhere"), join(home, "dangling/codex"));
  // One that is refused does not hide the next one on the PATH.
  const { programs, refused } = look(["plain", "folder", "dangling", "node/bin"]);
  assert.deepEqual([programs.map(item => item.program), refused.length], [[good], 3]);
  for (const { why } of refused) assert.match(why, /no program file/);
  // Relative and empty entries of the PATH, and what npm puts in front of it.
  put("project/node_modules/.bin/codex");
  assert.deepEqual(look(["project/node_modules/.bin/"]).programs, []);
  assert.deepEqual(look([".", "", "./node", "project/node_modules/.bin"]), { programs: [], refused: [], path: "" });
  // Where chats write, also through a link into it from somewhere else.
  const own = put("work/tool/codex");
  mkdirSync(join(home, "links"));
  symlinkSync(own, join(home, "links/codex"));
  const work = [join(home, "work")];
  assert.deepEqual(look(["work/tool"], work), { programs: [], refused: [], path: "" });
  assert.deepEqual([look(["links"], work).programs, why(["links"], work)], [[], ["It is"]]);
  // The home folder as such a folder would leave nothing, so it does not count.
  const found = extension("26.1.1");
  assert.deepEqual(look([], [home, "/"]).programs.map(item => item.program), [found]);
  assert.equal(inOneOf(found, [join(home, ".VSCode")], home), true);
  assert.equal(inOneOf(found, [join(home, ".vs"), "relative", ""], home), false);
});

test("a version file that is too large, a link or no such file says nothing", slow, t => {
  const { look, put, extension, home } = place(t);
  extension("26.1.1", null);
  const file = `.vscode/extensions/openai.chatgpt-26.1.1-${platform}-arm64/bin/${target}/codex-package.json`;
  const version = () => look().programs[0]!.version;
  for (const text of ["{", "[]", "null", '{"version":5}', '{"version":"<b>1</b>"}', JSON.stringify({ version: "1.0.0", more: "x".repeat(70_000) })]) {
    put(file, text, 0o644);
    assert.equal(version(), null, text.slice(0, 30));
  }
  rmSync(join(home, file));
  symlinkSync(put("other.json", '{"version":"1.0.0"}', 0o644), join(home, file));
  assert.equal(version(), null);
});

test("a link on the way that somebody else could move, another owner and an open node are refused", slow, t => {
  const { look, npm, put, home } = place(t);
  const good = npm("node", "0.179.0");
  assert.equal(refusalOf(good, process.platform, process.getuid!()), null);
  if (process.getuid!() !== 0) {
    assert.match(refusalOf(good, process.platform, process.getuid!() + 1)!, /Somebody else/);
    assert.deepEqual(findCodex({ env: { PATH: dirname(good) }, home, platform, arch: "arm64", written: [], user: process.getuid!() + 1 }).programs, []);
    // The owner of the file and its folders alone, and that of a link alone: in a
    // folder that is open to all, one to a program of the system.
    assert.match(refusalOf(put("single/codex"), process.platform, process.getuid!() + 1)!, /Somebody else/);
    const link = join("/tmp", `ar-link-${randomUUID()}`);
    t.after(() => rmSync(link, { force: true }));
    symlinkSync("/bin/sh", link);
    assert.equal(refusalOf(link), null);
    assert.match(refusalOf(link, process.platform, process.getuid!() + 1)!, /Somebody else/);
  }
  // The folder is a link to one that is closed itself, in an open one.
  put("open/inner/codex");
  chmodSync(join(home, "open"), 0o777);
  symlinkSync(join(home, "open/inner"), join(home, "direct"));
  // And one that leads over a second link in an open folder to a closed place.
  symlinkSync(dirname(good), join(home, "open/hop"));
  symlinkSync(join(home, "open/hop"), join(home, "over"));
  for (const folder of ["direct", "over"]) {
    const { programs, refused, path } = look([folder]);
    assert.deepEqual([programs, refused.length, path], [[], 1, ""], folder);
    assert.match(refused[0]!.why, /Somebody else/);
  }
  // Only a folder whose node is safe too is on the PATH of the program.
  const own = put("tools/node");
  assert.equal(look(["tools"]).path, dirname(own));
  chmodSync(own, 0o777);
  assert.equal(look(["tools"]).path, "");
  // A script without the program that runs it would fail without a word.
  put("script/codex", "#!/usr/bin/env node\n");
  assert.match(look(["tools", "script"]).refused[0]!.why, /program that runs it was not found in a safe folder/);
  chmodSync(own, 0o755);
  assert.equal(look(["tools", "script"]).programs.length, 1);
});

test("a full path is taken at its word, and a plain name is looked for with all checks", slow, t => {
  const { put, extension, home } = place(t);
  const mine = put("bin/mine");
  extension("26.1.1");
  assert.equal(codexNamed(mine), mine);
  const find = (name: string, mode = 0o755) => {
    chmodSync(mine, mode);
    return findCodex({ env: { PATH: dirname(mine) }, home, platform, arch: "arm64", written: [], name, onlyPath: true });
  };
  assert.deepEqual(find("mine").programs, [{ program: mine, from: "path", version: null }]);
  assert.equal(find("mine", 0o777).refused.length, 1);
  // Not the extension either.
  assert.deepEqual(find("codex"), { programs: [], refused: [], path: dirname(mine) });
  const before = process.env.PATH;
  t.after(() => { process.env.PATH = before; });
  process.env.PATH = [join(home, "project/node_modules/.bin"), dirname(mine)].join(delimiter);
  put("project/node_modules/.bin/mine");
  const named = codexNamed("mine");
  // Not run in a temporary folder, where this one is.
  assert.deepEqual([typeof named, typeof named === "function" && named().programs], ["function", []]);
  // Elsewhere it is found, by this name alone and not in that folder of npm.
  put("bin/codex");
  const free = codexNamed("mine", { home, platform, arch: "arm64", written: [] });
  assert.deepEqual(typeof free === "function" && free().programs.map(item => item.program), [mine]);
});

// The search is that of Windows, but the paths and the separator of the PATH are those of this system.
test("on Windows the launcher of npm is named with what to do, and is never a program to start", slow, t => {
  const { home, put } = place(t);
  const look = (options: Parameters<typeof findCodex>[0] = {}) => findCodex({ env: { PATH: ["npm", "tools"].map(folder => join(home, folder)).join(delimiter) },
    home, platform: "win32", arch: "x64", written: [], ...options });
  put("tools/node.exe");
  for (const name of ["codex", "codex.ps1"]) put(`npm/${name}`);
  assert.deepEqual([look().programs, look().refused], [[], []]);
  const launcher = put("npm/codex.cmd");
  for (const options of [{}, { name: "codex.cmd", onlyPath: true }, { name: "codex.exe", onlyPath: true }]) {
    const { programs, refused } = look(options);
    assert.deepEqual([programs, refused.map(({ why, ...item }) => item)], [[], [{ program: launcher, from: "path", launcher: true }]]);
    assert.match(refused[0]!.why, /^It is the launcher of npm\. It needs a shell/);
  }
  // A codex.exe that is refused does not hide it.
  put("written/codex.exe");
  mkdirSync(join(home, "links"));
  symlinkSync(join(home, "written/codex.exe"), join(home, "links/codex.exe"));
  const both = look({ env: { PATH: ["links", "npm", "tools"].map(folder => join(home, folder)).join(delimiter) }, written: [join(home, "written")] });
  assert.deepEqual([both.programs, both.refused.map(item => [item.program, item.launcher])], [[], [[join(home, "links/codex.exe"), undefined], [launcher, true]]]);
  // Nothing about it where another program can be started, on the PATH or in the extension.
  const inExtension = put(".vscode/extensions/openai.chatgpt-26.1.1-win32-x64/bin/windows-x86_64/codex.exe");
  assert.deepEqual([look().programs.map(item => item.program), look().refused], [[inExtension], []]);
  rmSync(join(home, ".vscode"), { recursive: true });
  const program = put("tools/codex.exe");
  assert.deepEqual([look().programs.map(item => item.program), look().refused], [[program], []]);
  rmSync(join(home, "npm/codex"));
  rmSync(program);
  assert.deepEqual(look({ platform }).refused, []);
});

test("on Windows a full path has to name an .exe", () => {
  for (const path of ["C:\\npm\\codex.cmd", "C:\\npm\\codex", "C:/npm/codex.ps1", "C:\\a.exe\\codex", "C:\\npm\\codex.cmd:x.exe", "\\tools\\codex.exe", "/tools/codex.exe"]) {
    assert.match(badName(path, "win32")!, /ends in \.exe/, path);
    for (const system of ["darwin", "linux"] as const) assert.equal(badName(path, system), null);
  }
  for (const path of ["C:\\tools\\codex.exe", "C:\\tools\\CODEX.EXE", "C:/tools/codex.exe", "\\\\server\\share\\codex.exe", "\\\\?\\C:\\tools\\codex.exe", "codex", "codex.cmd"]) assert.equal(badName(path, "win32"), null, path);
});

test("the folder of a chat counts for a program, for what runs it, and for the whole home folder", slow, t => {
  const { home, put } = place(t);
  const script = put("tools/codex", "#!/usr/bin/env node\n"), plain = put("plain/codex");
  put("work/bin/node");
  const node = put("real/node");
  symlinkSync(join(home, "work/bin"), join(home, "link"));
  mkdirSync(join(home, "indirect"));
  symlinkSync(join(home, "work/bin/node"), join(home, "indirect/node"));
  const path = ["work/bin", "link", "indirect", "real"].map(folder => join(home, folder)).join(delimiter);
  const at = (...folders: string[]) => folders.map((folder, index) => ({ agent: `a${index}`, folder }));
  const away = join(home, "elsewhere");
  assert.deepEqual(startOf(script, path, [], { home: away, written: [] }), { path });
  // Neither the folder itself, nor a link to it, nor one whose node is in it.
  assert.deepEqual(startOf(script, path, at(join(home, "work")), { home: away, written: [] }), { path: dirname(node) });
  assert.deepEqual(startOf(script, path, at(join(home, "work"), join(home, "real")), { home: away, written: [] }), { places: at(join(home, "work"), join(home, "real")) });
  // One that needs nothing is started all the same, with what is left. Never with an empty
  // PATH, which means the home folder there. Then it has the folders of the system.
  assert.deepEqual(startOf(plain, path, at(join(home, "work"), join(home, "real")), { home: away, written: [] }), { path: system });
  assert.deepEqual(startOf(plain, path, at(join(home, "work"), join(home, "real")), { named: true, home: away, written: [] }), { path: system });
  assert.deepEqual(startOf(plain, path, at(join(home, "work"), join(home, "real"), "/usr"), { home: away, written: ["/bin"] }), { why: "No safe folder is left where it could look for other programs." });
  assert.deepEqual(startOf(plain, path, at(join(home, "plain")), { home: away, written: [] }), { places: at(join(home, "plain")) });
  // The operator chose the folder of a named one, not what is on the PATH.
  assert.deepEqual(startOf(script, path, at(join(home, "tools"), join(home, "work")), { named: true, home: away, written: [] }), { path: dirname(node) });
  // The home folder or one above it counts for all that is in the home folder, and for nothing else.
  for (const folder of [home, dirname(home), "/"]) {
    assert.deepEqual(startOf(plain, "", at(folder), { home: home, written: [] }), { places: at(folder) });
    assert.deepEqual(startOf(process.execPath, "", at(folder), { home: home, written: [] }), { path: system });
  }
  // Also when the home folder is reached through a link. The folder above it does not count for what is beside it.
  const beside = put("beside/codex");
  const link = place(t).home;
  mkdirSync(join(home, "me"));
  symlinkSync(join(home, "me"), `${link}/me`);
  assert.deepEqual(startOf(beside, "", at(home), { home: `${link}/me`, written: [] }), { path: system });
});

test("what runs a script is checked like the program, whether the script names it by its path or env finds it", slow, t => {
  const { home, put } = place(t);
  const away = join(home, "elsewhere");
  const start = (program: string, folders: string[] = [], chats: string[] = [], written: string[] = [], named = false) => {
    const got = startOf(program, folders.map(folder => join(home, folder)).join(delimiter),
      chats.map((folder, index) => ({ agent: `a${index}`, folder: join(home, folder) })), { named, home: away, written: written.map(folder => join(home, folder)) });
    return "why" in got ? got.why.replace(/^It is a script, and /, "") : "path" in got ? got.path.replaceAll(`${home}/`, "") : { agents: got.places.map(({ agent }) => agent) };
  };
  // By its path.
  const own = put("runs/runner");
  const direct = put("tools/direct", `#!${own}\nmore`);
  assert.equal(start(direct), system);
  assert.deepEqual(start(direct, [], ["runs"]), { agents: ["a0"] });
  assert.match(start(direct, [], [], ["runs"]) as string, /^the program that runs it could be changed/);
  for (const [path, mode] of [["runs/runner", 0o777], ["runs", 0o777], ["runs/runner", 0o644]] as const) {
    const before = statSync(join(home, path)).mode & 0o7777;
    chmodSync(join(home, path), mode);
    assert.match(start(direct) as string, /^the program that runs it could be changed/, path);
    chmodSync(join(home, path), before);
  }
  // By env, which is not node: the first of its name that is safe.
  put("one/bun");
  put("two/bun");
  const env = put("tools/env", "#!/usr/bin/env -S bun\n");
  assert.equal(start(env, ["one", "two"]), "one:two");
  chmodSync(join(home, "one/bun"), 0o777);
  assert.equal(start(env, ["one", "two"]), "two");
  assert.equal(start(env, ["one", "two"], [], ["two"]), "the program that runs it was not found in a safe folder of the PATH.");
  assert.deepEqual(start(env, ["one", "two"], ["two"]), { agents: ["a0"] });
  // One that needs no bun may have that folder.
  assert.equal(start(put("tools/plain"), ["one", "two"]), "one:two");
  // A runner that is a script itself has one too.
  put("shims/deno", "#!/usr/bin/env helper\n");
  const shim = put("tools/shim", "#!/usr/bin/env deno\n");
  assert.match(start(shim, ["shims"]) as string, /was not found/);
  put("work/helper");
  assert.equal(start(shim, ["shims", "work"]), "shims:work");
  assert.deepEqual(start(shim, ["shims", "work"], ["work"]), { agents: ["a0"] });
  // A line that says it in another way.
  put("one/env");
  for (const line of ["/usr/bin/env -S env /tmp/node", "/usr/bin/env -S env PATH=/tmp node", "/usr/bin/env env", "/usr/bin/env -S ENV", "/bin/bash -l", "/bin/bash -el", "/usr/bin/env -S bash -l", "/usr/bin/env -S A=1 node", "/usr/bin/env -S node --require /tmp/x",
    "/usr/bin/env -S -i node", "/usr/bin/env -S -P/tmp node", "/bin/sh /tmp/x", `${own} env node`, "node", "./node", "/usr/bin/env", "/usr/bin/env -i node", "/usr/bin/env A=1 node", "/usr/bin/env ./node", "/usr/bin/env node\r", `/${"x".repeat(300)}`]) {
    for (const named of [false, true]) assert.match(start(put("tools/odd", `#!${line}\n`), ["one"], [], [], named) as string, /cannot tell from its first line/, line);
  }
  // Those options of a shell are known.
  put("sh/sh");
  for (const line of ["/bin/sh -e", "/bin/sh -eu ", "/usr/bin/env -S sh -e"]) assert.equal(start(put("tools/shell", `#!${line}\n`), ["one", "sh"]), "one:sh", line);
  // A named one with its runner in the folder of a chat, a written one, and one open to all.
  assert.deepEqual(start(direct, [], ["runs"], [], true), { agents: ["a0"] });
  assert.match(start(direct, [], [], ["runs"], true) as string, /could be changed/);
  // The runner that is named by its full path, or env itself, is a script. What runs that one counts.
  const outer = put("tools/outer", `#!${put("runs/inner", `#!${put("work/last")}\n`)}\n`);
  assert.equal(start(outer), system);
  assert.deepEqual(start(outer, [], ["work"]), { agents: ["a0"] });
  assert.match(start(put("tools/fake", `#!${put("fake/env", "#!/bin/sh\n")} node\n`), ["one"]) as string, /cannot tell from its first line/);
  // One that leads in a circle.
  put("round/round", "#!/usr/bin/env round\n");
  assert.match(start(put("tools/turn", "#!/usr/bin/env round\n"), ["round"]) as string, /cannot tell from its first line/);
  // One that nobody can read. The administrator can read all.
  if (process.getuid?.()) for (const named of [false, true]) {
    assert.match(start(put(`tools/closed-${named}`, "#!/bin/sh\n", 0o111), ["one"], [], [], named) as string, /^AgentRelay cannot read it, or a program that runs it/);
    assert.match(start(put("tools/behind", `#!${put(`runs/closed-${named}`, "", 0o111)}\n`), [], [], [], named) as string, /^AgentRelay cannot read it/);
  }
  // A folder whose node is a script that cannot be started safely is left out, like any unsafe one.
  const usual = put("tools/usual", "#!/usr/bin/env node\n");
  put("good/node");
  for (const [line, chats, written] of [[own, ["runs"], []], [own, [], ["runs"]], ["node", [], []], ["/usr/bin/env node", [], []]] as const) {
    put("shim/node", `#!${line}\n`);
    assert.equal(start(usual, ["shim", "good"], [...chats], [...written]), "good", line);
  }
  put("shim/node", `#!${own}\n`);
  assert.deepEqual(start(usual, ["shim"], ["runs"]), { agents: ["a0"] });
  assert.match(start(usual, ["shim"], [], ["runs"]) as string, /could be changed/);
  // The search says it too, and does not hide the next program.
  put("bad/codex", "#!node\n");
  const good = put("good/codex");
  const { programs, refused } = findCodex({ env: { PATH: [join(home, "bad"), dirname(good)].join(delimiter) }, home: away, platform, arch: "arm64", written: [] });
  assert.deepEqual([programs.map(item => item.program), refused.map(item => /cannot tell/.test(item.why))], [[good], [true]]);
});

test("a link in the middle of the way through a folder of a chat or a written one is noticed", slow, t => {
  const { home, put } = place(t);
  const good = put("good/codex");
  mkdirSync(join(home, "work"));
  symlinkSync(dirname(good), join(home, "work/hop"));
  symlinkSync(join(home, "work/hop"), join(home, "first"));
  const over = join(home, "first/codex"), away = join(home, "elsewhere"), work = join(home, "work");
  // Neither what is written nor where it ends shows that folder.
  assert.ok(!over.includes("work") && !realpathSync(over).includes("work"));
  assert.ok(trail(over).includes(join(home, "work/hop")));
  assert.equal(inOneOf(over, [work], away), true);
  assert.equal(inOneOf(good, [work], away), false);
  assert.deepEqual(startOf(over, "", [{ agent: "a0", folder: work }], { home: away, written: [] }), { places: [{ agent: "a0", folder: work }] });
  // Also with a target that goes back up, and one that leads in a circle.
  symlinkSync("work/hop/../good", join(home, "up"));
  assert.equal(inOneOf(join(home, "up/codex"), [work], away), true);
  symlinkSync(join(home, "round"), join(home, "round"));
  assert.match(refusalOf(join(home, "round"))!, /no program file/);
});

test("one folder in two Unicode forms, in other letters or through the second name of the disk is one folder", slow, t => {
  const { home, put } = place(t);
  const away = join(home, "elsewhere"), [composed, apart] = ["caf\u00e9", "cafe\u0301"] as const;
  put(`${apart}/bin/codex`);
  // On the disk the name has one form. What is asked, and what a chat says, can have either.
  for (const path of [composed, apart]) for (const folder of [composed, apart]) {
    assert.equal(inOneOf(join(home, path, "bin/codex"), [join(home, folder)], away), true);
  }
  assert.equal(inOneOf(join(home, "cafe/bin/codex"), [join(home, apart)], away), false);
  // Also where the disk is not asked, and where only the disk knows that two names are one.
  assert.equal(inOneOf(`/none/${composed}/codex`, [`/none/${apart}`], away), true);
  const [sigma, final] = ["\u03bf\u03c3", "\u03bf\u03c2"] as const;
  put(`${sigma}/bin/codex`);
  if (existsSync(join(home, final))) assert.equal(inOneOf(join(home, final, "bin/codex"), [join(home, sigma)], away), true);
  assert.equal(inOneOf("/work/tools/codex", ["/System/Volumes/Data/work"], away), true);
  assert.equal(inOneOf("/System/Volumes/Data/work/tools/codex", ["/work"], away), true);
  assert.equal(inOneOf("/other/tools/codex", ["/System/Volumes/Data/work"], away), false);
});

const search = (f: Service) => (f.view() as unknown as { waking: { codex?: CodexSearch } }).waking.codex;
const used = (f: Service, name: string) => (f.agent(name) as unknown as Agent).wakeProgram;
// Two programs, and a finder that a test can change.
function two(t: TestContext) {
  const [first, second] = [fakeCodex(t), fakeCodex(t)];
  const found: Found = { refused: [], path: nodeFolder, programs: [
    { program: first.program, from: "path", version: "0.179.0" }, { program: second.program, from: "vscode", version: "0.180.0-alpha.5.1" }] };
  return { first, second, now: { found }, all: found };
}
const says = (name: string, version?: string, folder?: string) => ({ ...codexHello(name), ...version && { version }, ...folder && { folder } });

test("a chat is woken by the program of its own version, and otherwise by the first one, and the page says which", slow, async t => {
  const { first, second, now } = two(t);
  const { f, join } = await desk(t, "", first, () => now.found);
  assert.deepEqual(search(f), { programs: now.found.programs, refused: [] });
  const panel = await join("Panel", says("panel", "0.180.0-alpha.5.1"));
  const terminal = await join("Terminal", says("terminal", "0.179.0"), "reviewer");
  const other = await join("Other", says("other", "0.180.0"), "reviewer");
  const silent = await join("Silent", says("silent"), "reviewer");
  const [byPath, byCode] = [{ program: first.program, from: "path" }, { program: second.program, from: "vscode" }];
  assert.deepEqual(["Panel", "Terminal", "Other", "Silent"].map(name => used(f, name)),
    [{ ...byCode, fits: true }, { ...byPath, fits: true }, { ...byPath, fits: false }, { ...byPath, fits: false }]);
  quiet(f);
  await tell(f, panel.id, "One");
  await second.ran(1);
  await first.ran(0);
  for (const { id } of [terminal, other, silent]) await tell(f, id, "One");
  await first.ran(3);
  await second.ran(1);
  // The folders where a found program looks for others are only the safe ones.
  assert.equal(second.runs()[0]!.env.PATH, now.found.path);
  // The path is for the signed-in page. No chat and no entry of the history has it.
  const heard = JSON.stringify([panel, terminal, other, silent].map(({ who }) => who.frames)) + JSON.stringify(await f.history());
  for (const { program } of [first, second]) assert.ok(!heard.includes(dirname(program)));
});

test("a named program wakes every chat, whatever version it says", slow, async t => {
  const { f, codex, join } = await desk(t);
  const { id } = await join("Panel", says("panel", "0.180.0-alpha.5.1"));
  assert.deepEqual(search(f), { programs: [{ program: codex.program, from: "named", version: null }], refused: [] });
  assert.deepEqual(used(f, "Panel"), { program: codex.program, from: "named", fits: false });
  quiet(f);
  await tell(f, id, "One");
  await codex.ran(1);
});

test("a program in a folder where a chat works is not started for any chat", slow, async t => {
  const { first, second, now, all } = two(t);
  const { f, join } = await desk(t, "", first, () => now.found);
  const sable = await join("Sable", says("sable", "0.179.0"));
  assert.equal(used(f, "Sable")!.program, first.program);
  await join("Iris", says("iris", undefined, dirname(first.program)), "reviewer");
  const at = realpathSync(dirname(first.program));
  assert.deepEqual(used(f, "Sable"), { program: second.program, from: "vscode", fits: false, insteadOf: first.program });
  assert.deepEqual(search(f)!.programs.map(item => item.blockedBy), [[at], undefined]);
  assert.deepEqual(search(f)!.folders, [{ folder: at, here: true, chats: [{ id: f.agent("Iris").id, name: "Iris" }] }]);
  quiet(f);
  await tell(f, sable.id, "One");
  await second.ran(1);
  await sable.who.reads();
  now.found = { ...all, programs: all.programs.slice(0, 1) };
  f.time.advance(minute);
  await tell(f, sable.id, "Two");
  await first.ran(0);
  await second.ran(1);
  assert.match(wayOf(f, "Sable").reason!, /in a folder where a chat works or has worked/);
  assert.equal(used(f, "Sable"), undefined);
});

test("without a program the page says what to do, and one that is installed later is found by itself", slow, async t => {
  const { first, second, now, all } = two(t);
  const none: Found = { programs: [], path: "", refused: [{ program: "/somewhere/codex", from: "path", why: "It is not safe." }] };
  now.found = none;
  const { f, join } = await desk(t, "", first, () => now.found);
  const sable = await join("Sable", says("sable", "0.180.0-alpha.5.1"));
  quiet(f);
  await tell(f, sable.id, "One");
  await first.ran(0);
  assert.match(wayOf(f, "Sable").reason!, /^No Codex program that AgentRelay may start was found/);
  assert.deepEqual([search(f), counts(f, "Sable")], [{ programs: [], refused: none.refused }, { "codex refused": 1 }]);
  // With only the launcher of npm there, Codex is installed.
  now.found = { ...none, refused: [{ ...none.refused[0]!, launcher: true }] };
  f.time.advance(10 * minute);
  f.settled("a launcher that was found");
  assert.match(wayOf(f, "Sable").reason!, /^No Codex program that AgentRelay may start.*The launcher of npm is there/);
  now.found = all;
  f.time.advance(10 * minute);
  f.settled("a program that was found later");
  await second.ran(1);
  await sable.who.reads();
  // It moves with an update between two looks. The place is checked before the start.
  quiet(f);
  now.found = none;
  await tell(f, sable.id, "Two");
  await second.ran(1);
  assert.match(wayOf(f, "Sable").reason!, /^No Codex program/);
  // A search that fails is the same as nothing found.
  await f.restart();
  f.setup.codex = () => { throw Error("no such folder"); };
  await f.restart();
  assert.deepEqual(search(f), { programs: [], refused: [] });
});

test("one program that does not start keeps no chat of the other one from waking", slow, async t => {
  const { first, second, now, all } = two(t);
  now.found = { ...all, programs: [{ ...all.programs[0]!, program: join("/", "nowhere", "codex") }, all.programs[1]!] };
  const { f, join: joins } = await desk(t, "", first, () => now.found);
  const terminal = await joins("Terminal", says("terminal", "0.179.0"));
  const panel = await joins("Panel", says("panel", "0.180.0-alpha.5.1"), "reviewer");
  quiet(f);
  await tell(f, terminal.id, "One");
  await until(() => /could not be started/.test(wayOf(f, "Terminal").reason ?? ""), "the program that is not there");
  await tell(f, panel.id, "One");
  await second.ran(1);
});

test("a paired machine is told nothing of the program", slow, async t => {
  const { first, now } = two(t);
  const f = await assembled(t, { pairing: true, codex: () => now.found });
  const other = await liar(f);
  const line = await other.open();
  const sable = await chat(f, undefined, says("sable", "0.179.0"));
  const id = await f.start(sable, "Sable", "builder");
  await until(() => line.last("chat_list")?.chats.length, "the list of chats");
  quiet(f);
  await tell(f, id, "One");
  await first.ran(1);
  await settle();
  assert.equal(used(f, "Sable")!.program, first.program);
  assert.ok(line.frames.length);
  assert.ok(!JSON.stringify(line.frames).includes(dirname(first.program)));
});

// As npm installs codex: a script that takes node from the PATH. A chat has its own
// node in the folder where it works, in front of the real one.
function planted(t: TestContext) {
  const { home, put } = place(t);
  const real = fakeCodex(t), log = join(home, "planted");
  const program = put("tools/codex", readFileSync(real.program, "utf8").replace(/^.*\n/, "#!/usr/bin/env node\n"));
  const plant = (path: string) => put(path, `#!/bin/sh\necho ran >> "${log}"\n`);
  plant("work/bin/node");
  const path = [join(home, "work/bin"), dirname(program), nodeFolder].join(delimiter);
  const found: Found = { refused: [], path, written: [], programs: [{ program, from: "path", version: null }] };
  return { home, real, program, found, plant, ran: () => existsSync(log) };
}

test("a found program is not run by a node from the folder of a chat, also after that chat has left", slow, async t => {
  const { home, real, found, ran } = planted(t);
  const { f, join: joins } = await desk(t, "", real, () => found);
  const sable = await joins("Sable", says("sable", undefined, join(home, "work")));
  quiet(f);
  await tell(f, sable.id, "One");
  await real.ran(1);
  assert.equal(ran(), false);
  assert.ok(!real.runs()[0]!.env.PATH!.split(delimiter).some(folder => folder.startsWith(join(home, "work"))));
  const iris = await joins("Iris", says("iris"), "reviewer");
  await sable.who.leave();
  quiet(f);
  await tell(f, iris.id, "One");
  await real.ran(2);
  assert.equal(ran(), false);
});

test("a named script is not run by a node from the folder of a chat either", slow, async t => {
  const { home, real, program, found, ran } = planted(t);
  const { f, join: joins } = await desk(t, "", real, () => ({ ...found, programs: [{ program, from: "named", version: null }] }));
  const sable = await joins("Sable", says("sable", undefined, join(home, "work")));
  quiet(f);
  await tell(f, sable.id, "One");
  await real.ran(1);
  assert.equal(ran(), false);
});

test("a named script takes node from no written folder, also when no chat has named that one, and the page says when none is left", slow, async t => {
  const { real, program, found, ran } = planted(t);
  const before = process.env.PATH;
  t.after(() => { process.env.PATH = before; });
  // The planted one is in a temporary folder, as the checkout is a folder where chats write.
  process.env.PATH = found.path;
  const { f, join: joins } = await desk(t, "", { ...real, program });
  const sable = await joins("Sable", says("sable"));
  quiet(f);
  await tell(f, sable.id, "One");
  await real.ran(1);
  assert.equal(ran(), false);
  await sable.who.reads();
  await f.restart();
  await chat(f, sable.who.identity, says("sable"));
  quiet(f);
  await tell(f, sable.id, "Two");
  await real.ran(2);
  assert.equal(ran(), false);
  assert.equal(real.runs()[1]!.env.PATH, nodeFolder);
  // Without the real one nothing is started.
  process.env.PATH = found.path!.split(delimiter).slice(0, 2).join(delimiter);
  f.time.advance(minute);
  await tell(f, sable.id, "Three");
  await settle(200);
  await real.ran(2);
  assert.equal(ran(), false);
  assert.match(wayOf(f, "Sable").reason!, /does not start the Codex program or what runs it/);
  assert.deepEqual(search(f)!.programs, []);
  assert.match(search(f)!.refused[0]!.why, /was not found in a safe folder/);
});

// The planted program is the only one, so whoever is written to shows whether it runs.
async function plantedOnly(t: TestContext) {
  const all = planted(t);
  const program = all.plant("work/bin/codex"), work = join(all.home, "work");
  const kit = await desk(t, "", all.real, () => ({ ...all.found, programs: [{ program, from: "path", version: null }] }));
  const iris = await kit.join("Iris", says("iris"), "reviewer", { durationMs: 8 * hour });
  const blocked = async (text: string) => {
    quiet(kit.f);
    await tell(kit.f, iris.id, text);
    await settle(200);
    assert.equal(all.ran(), false);
    assert.match(wayOf(kit.f, "Iris").reason!, /in a folder where a chat works or has worked/);
  };
  return { ...all, ...kit, program, work, iris, blocked, forget: (folder: string) => kit.f.submit({ kind: "forget_folder", folder }) };
}

test("the folder of a chat keeps a planted program out after the chat left, was revoked and after a restart, until the operator removes it", slow, async t => {
  const { home, work, f, join: joins, iris, blocked, forget, ran } = await plantedOnly(t);
  const sable = await joins("Sable", says("sable", undefined, work));
  refused(await forget(work), "conflict");
  assert.equal(search(f)!.folders![0]!.here, true);
  assert.equal((await sable.who.call("hello", says("sable", undefined, join(home, "other")))).error, undefined);
  await sable.who.leave();
  await blocked("One");
  const kept = [{ folder: work, here: false, chats: [{ id: sable.id, name: "Sable" }] }];
  assert.deepEqual([search(f)!.programs[0]!.blockedBy, search(f)!.folders], [[work], kept]);
  confirmed(await f.submit({ kind: "revoke", agentId: sable.id }));
  f.settled("the end of an access");
  await blocked("Two");
  assert.deepEqual(search(f)!.folders, kept);
  await iris.who.leave();
  await f.restart();
  await chat(f, iris.who.identity, says("iris"));
  await blocked("Three");
  assert.deepEqual(search(f)!.folders, kept);
  // Only this folder, only the operator, and only on the page as it is now.
  refused(await forget(home), "unknown_target");
  for (const folder of ["", 7, null, "x".repeat(4_097)]) refused(await f.submit({ kind: "forget_folder", folder }), "invalid");
  refused(await f.submit({ kind: "forget_folder", folder: work, policyVersion: f.view().policyVersion - 1 }), "stale");
  assert.equal(ran(), false);
  // Nor any chat.
  const other = await chat(f, iris.who.identity, says("iris")).catch(() => null);
  const answer = await other?.call("forget_folder", { folder: work }).catch(() => null);
  assert.ok(!answer || answer.error);
  assert.deepEqual(search(f)!.folders, kept);
  confirmed(await forget(work));
  f.settled("a folder that is removed");
  assert.equal(search(f)!.folders, undefined);
  // The start of a program takes seconds on a busy machine, and no clock of the test drives it.
  await until(ran, "the program that nothing keeps any more", 20_000);
  const { entries } = await f.history();
  assert.ok(entries.some(item => item.action === "forget_folder" && item.actor === "operator"));
  assert.ok(!JSON.stringify(entries).includes(home));
  // Nothing that is stored has the folder any more, also not the record of the action.
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(row => String(row.name));
  const stored = tables.map(name => [name, JSON.stringify(db.prepare(`SELECT * FROM "${name}"`).all())] as const);
  db.close();
  assert.ok(stored.some(([, rows]) => rows.includes("forget_folder")));
  assert.deepEqual(stored.filter(([, rows]) => rows.includes(work)).map(([name]) => name), []);
});

test("after a start of the service a folder is not removed while its chat may still come back, for ten minutes at most", slow, async t => {
  const { work, f, join: joins, forget } = await plantedOnly(t);
  const sable = await joins("Sable", says("sable", undefined, work));
  await sable.who.leave();
  await f.restart();
  const early = await forget(work);
  refused(early, "conflict");
  assert.match(JSON.stringify(early), /may still work there\. Try again at \d\d:\d\d, or close that chat and revoke its access/);
  f.time.advance(10 * minute);
  assert.equal(search(f)!.folders!.length, 1);
  confirmed(await forget(work));
  // Heard again and gone, or without access, it is not waited for.
  for (const end of ["leave", "revoke"] as const) {
    await (await chat(f, sable.who.identity, says("sable", undefined, work))).leave();
    await f.restart();
    if (end === "leave") await (await chat(f, sable.who.identity, says("sable", undefined, work))).leave();
    else confirmed(await f.submit({ kind: "revoke", agentId: sable.id }));
    confirmed(await forget(work));
  }
});

test("all ways to write one folder are one row, and it is not removed while a chat works there under another one", slow, async t => {
  const { home, work, f, join: joins, forget } = await plantedOnly(t);
  symlinkSync(work, join(home, "alias"));
  const ways = [work, `${work}/`, `${work}/.`, join(home, "alias"), `${home}//work`, join(home, "bin/../work"),
    // Where the disk does not tell them apart.
    ...existsSync(join(home, "WORK")) ? [join(home, "WORK")] : [], ...platform === "darwin" ? [`/System/Volumes/Data${work}`] : []];
  const sable = await joins("Sable", says("sable", undefined, ways[0]));
  const moss = await joins("Moss", says("moss"));
  await sable.who.leave();
  for (const way of ways) {
    f.time.advance(minute);
    assert.equal((await moss.who.call("hello", says("moss", undefined, way))).error, undefined);
    assert.deepEqual(search(f)!.folders!.map(({ folder, here }) => [folder, here]), [[work, true]], way);
    assert.deepEqual(search(f)!.programs[0]!.blockedBy, [work]);
    refused(await forget(work), "conflict");
    // Another spelling of what the page shows is the same folder. A link is not on the page.
    refused(await forget(way), way === join(home, "alias") ? "unknown_target" : "conflict");
  }
  // One that is not there yet is no other folder in other letters either.
  for (const way of ["none/x", "NONE/X", "none/x/"]) {
    f.time.advance(minute);
    assert.equal((await moss.who.call("hello", says("moss", undefined, `${home}/${way}`))).error, undefined);
  }
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
  const rows = db.prepare("SELECT agent, folder FROM dash_wake_folders").all().map(row => [String(row.agent), String(row.folder)]);
  db.close();
  assert.deepEqual(rows.sort(), [[moss.id, work], [moss.id, join(home, "none/x")], [sable.id, work]].sort());
  // Removed for all chats at once.
  await moss.who.leave();
  confirmed(await forget(work));
  assert.equal(search(f)!.folders, undefined);
});

test("a folder that a chat named through a link stays blocked when the link is gone or leads elsewhere", slow, async t => {
  const { home, work, f, join: joins, blocked, forget } = await plantedOnly(t);
  const alias = join(home, "alias");
  symlinkSync(work, alias);
  const sable = await joins("Sable", says("sable", undefined, alias));
  // While the chat is there, and after it left.
  rmSync(alias);
  await blocked("One");
  mkdirSync(join(home, "empty"));
  symlinkSync(join(home, "empty"), alias);
  await blocked("Two");
  // The chat still works there, also when it says the same name again.
  const here = async () => {
    assert.deepEqual(search(f)!.folders!.map(({ folder, here }) => [folder, here]), [[work, true]]);
    refused(await forget(work), "conflict");
  };
  await here();
  assert.equal((await sable.who.call("hello", says("sable", undefined, alias))).error, undefined);
  await here();
  await sable.who.leave();
  await blocked("Three");
  assert.deepEqual(search(f)!.folders!.map(({ folder, here }) => [folder, here]), [[work, false]]);
});

test("the 33rd folder, named through a link, is blocked while the chat is connected, also when the link is gone", slow, async t => {
  const { home, work, f, join: joins, blocked } = await plantedOnly(t);
  const alias = join(home, "alias");
  symlinkSync(work, alias);
  const sable = await joins("Sable", says("sable", undefined, join(home, "f1")));
  for (let count = 2; count <= 33; count++) {
    f.time.advance(minute);
    assert.equal((await sable.who.call("hello", says("sable", undefined, count < 33 ? join(home, `f${count}`) : alias))).error, undefined);
  }
  rmSync(alias);
  await blocked("One");
  assert.equal(search(f)!.folders![0]!.here, true);
});

test("a removal takes out all spellings of a folder that an earlier build stored, also of one that is not there", slow, async t => {
  const { home, work, f, join: joins, forget } = await plantedOnly(t);
  const { id, who } = await joins("Sable", says("sable"));
  await who.leave();
  confirmed(await f.submit({ kind: "revoke", agentId: id }));
  const file = join(f.stateDirectory, "tasks.sqlite"), gone = join(home, "gone");
  const spellings = [`${gone}/caf\u00e9`, `${gone}/cafe\u0301`, `${gone}/CAF\u00c9/`, `/System/Volumes/Data${gone}/caf\u00e9`];
  await f.restart(() => {
    const db = new DatabaseSync(file);
    for (const folder of [...spellings, work, `${work}/`]) db.prepare("INSERT INTO dash_wake_folders VALUES (?,?)").run(id, folder);
    db.close();
  });
  const rows = () => {
    const db = new DatabaseSync(file, { readOnly: true });
    const found = db.prepare("SELECT folder FROM dash_wake_folders").all().map(row => String(row.folder));
    db.close();
    return found.sort();
  };
  assert.equal(rows().length, 6);
  confirmed(await forget(spellings[1]!));
  assert.deepEqual(rows(), [work, `${work}/`]);
  confirmed(await forget(work));
  assert.deepEqual(rows(), []);
});

test("a folder that is not there has a place, also through a link", slow, t => {
  const { home } = place(t);
  symlinkSync(join(home, "later"), join(home, "alias"));
  assert.equal(placeOf(join(home, "alias/x")), join(home, "later/x"));
  assert.equal(placeOf(join(home, "alias")), join(home, "later"));
  assert.equal(placeOf("/System/Volumes/Data/none"), "/none");
  assert.equal(placeOf("/System/Volumes/Data"), "/");
  assert.equal(placeOf("relative"), null);
});

test("a folder that a link leads to when the chat leaves is blocked too", slow, async t => {
  const { home, work, join: joins, blocked } = await plantedOnly(t);
  const alias = join(home, "alias");
  mkdirSync(join(home, "empty"));
  symlinkSync(join(home, "empty"), alias);
  const sable = await joins("Sable", says("sable", undefined, alias));
  rmSync(alias);
  symlinkSync(work, alias);
  await sable.who.leave();
  await blocked("One");
});

test("a program that is named with its full path ends the block, and only for itself", slow, async t => {
  const { work, f, real, program, join: joins, iris, blocked, ran } = await plantedOnly(t);
  await joins("Sable", says("sable", undefined, work));
  await blocked("One");
  // The other program is in a folder where a chat worked too. The operator named it.
  await joins("Moss", says("moss", undefined, dirname(real.program)));
  await iris.who.leave();
  (f.setup as { codex?: unknown }).codex = real.program;
  await f.restart();
  await chat(f, iris.who.identity, says("iris"));
  f.time.advance(10 * minute);
  await real.ran(1);
  assert.equal(ran(), false);
  assert.deepEqual([search(f)!.programs, search(f)!.folders], [[{ program: real.program, from: "named", version: null }], undefined]);
  // Its PATH is filtered, also when it is no script that takes node from there.
  assert.ok(!real.runs()[0]!.env.PATH!.split(delimiter).some(folder => folder.startsWith(work) || folder === ""));
  assert.notEqual(program, real.program);
});

test("the disk is asked once for each folder of a chat and not again for each row, however many there are", slow, t => {
  const { home, put } = place(t);
  const script = put("tools/codex", "#!/usr/bin/env node\n"), folders = Array.from({ length: 8 }, (_, index) => `p${index}`);
  for (const folder of folders) put(`${folder}/node`);
  const path = folders.map(folder => join(home, folder)).join(delimiter);
  let asked = 0, resolved = 0;
  // The functions that programs.ts uses for the places of a file.
  const real = fs.realpathSync.native, link = fs.readlinkSync;
  t.after(() => { fs.realpathSync.native = real; fs.readlinkSync = link; syncBuiltinESMExports(); });
  fs.realpathSync.native = ((...args: Parameters<typeof real>) => { asked++; resolved++; return real(...args); }) as typeof real;
  fs.readlinkSync = ((...args: Parameters<typeof link>) => { asked++; return link(...args); }) as typeof link;
  syncBuiltinESMExports();
  const cost = (places: { agent: string; folder: string }[]) => {
    asked = resolved = 0;
    assert.deepEqual(startOf(script, path, places, { home: join(home, "me"), written: [] }), { path });
    return asked;
  };
  const rows = (count: number, name: (index: number) => string) => Array.from({ length: count }, (_, index) => ({ agent: `a${index}`, folder: join(home, name(index)) }));
  cost([]);
  const none = resolved, one = cost(rows(1, () => "work"));
  // The program, env, the eight folders and the node of each once, and the folder of the chat.
  assert.equal(resolved - none, 19);
  assert.equal(cost(rows(1_000, () => "work")), one);
  assert.equal(cost(rows(1_000, index => index % 2 ? "work" : "WORK")), one);
  assert.equal(cost(rows(1_000, index => `work${index}`)), one + 999);
});

test("a folder that is named through a link counts where it is", slow, async t => {
  const { home, work, join: joins, blocked } = await plantedOnly(t);
  symlinkSync(work, join(home, "alias"));
  await joins("Sable", says("sable", undefined, join(home, "alias")));
  await blocked("One");
});

test("a folder that a chat said before its session began is kept too", slow, async t => {
  const { work, f, blocked } = await plantedOnly(t);
  const sable = await chat(f, undefined, says("sable", undefined, work));
  const id = await f.start(sable, "Sable", "builder");
  // At once with the session, before the chat says or does anything more.
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
  assert.deepEqual(db.prepare("SELECT agent, folder FROM dash_wake_folders").all().map(row => ({ ...row })), [{ agent: id, folder: work }]);
  db.close();
  await sable.leave();
  confirmed(await f.submit({ kind: "revoke", agentId: id }));
  await blocked("One");
});

test("known limit: 32 folders of a chat are kept, the first ones, so a later one counts only while the chat works there", slow, async t => {
  const { home, work, f, join: joins, iris, blocked, ran } = await plantedOnly(t);
  const sable = await joins("Sable", says("sable", undefined, join(home, "f1")));
  const move = async (folder: string) => {
    // Calls of one chat are limited in a minute.
    f.time.advance(minute);
    assert.equal((await sable.who.call("hello", says("sable", undefined, folder))).error, undefined);
  };
  for (let count = 2; count <= 32; count++) await move(join(home, `f${count}`));
  await move(work);
  await blocked("One");
  assert.equal(search(f)!.folders![0]!.here, true);
  // It is the 33rd, so nothing is left of it when the chat has gone. The first ones are.
  await iris.who.reads();
  await sable.who.leave();
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
  const rows = db.prepare("SELECT folder FROM dash_wake_folders WHERE agent=?").all(sable.id).map(row => String(row.folder));
  db.close();
  assert.deepEqual(rows.sort(), Array.from({ length: 32 }, (_, index) => join(home, `f${index + 1}`)).sort());
  assert.equal(search(f)!.folders, undefined);
  assert.equal(ran(), false);
  quiet(f);
  await tell(f, iris.id, "Two");
  await until(ran, "the program in the 33rd folder");
});

for (const name of [undefined, "codex"]) test(`the search stops at a program on the PATH that the folder of a chat blocks, and wakes nobody, ${name ? "also with a plain name" : "by default"}`, slow, async t => {
  // The order of the PATH protects too: whoever says a folder, or works there, brings no later program into use.
  const { home, real, program, plant, ran } = planted(t);
  plant("later/codex");
  const path = [dirname(program), join(home, "later"), nodeFolder].join(delimiter);
  const { f, join: joins } = await desk(t, "", real, codexNamed(name, { env: { PATH: path }, home, written: [] }) as FindCodex);
  const iris = await joins("Iris", says("iris"), "reviewer");
  await joins("Sable", says("sable", undefined, dirname(program)));
  quiet(f);
  await tell(f, iris.id, "One");
  // Also when the service has looked again.
  f.time.advance(10 * minute);
  await settle(200);
  await real.ran(0);
  assert.equal(ran(), false);
  assert.match(wayOf(f, "Iris").reason!, /in a folder where a chat works or has worked/);
  assert.deepEqual(search(f)!.programs.map(item => [item.program, item.blockedBy]), [[program, [dirname(program)]]]);
  assert.equal(used(f, "Iris"), undefined);
});

test("what the page says of a program is not from an earlier time when the same chats worked in the same folders", slow, async t => {
  const { home, put } = place(t);
  const runner = put("tools/runner"), program = put("tools/codex", `#!${runner}\n`);
  const { f, join: joins } = await desk(t, "", fakeCodex(t), () => ({ programs: [{ program, from: "named", version: null }], refused: [], path: dirname(runner), written: [] }));
  // No Codex chat, so nothing looks for the programs again.
  const hello = (name: string) => ({ client: "claude-code", wake: { route: "claude-code", session: name }, folder: join(home, name) });
  await joins("Sable", hello("a"));
  const iris = await joins("Iris", hello("b"), "reviewer");
  assert.equal(search(f)!.programs.length, 1);
  await iris.who.leave();
  chmodSync(runner, 0o777);
  await chat(f, iris.who.identity, hello("b"));
  assert.deepEqual(search(f)!.programs, []);
  assert.match(search(f)!.refused[0]!.why, /could be changed by somebody else/);
});
