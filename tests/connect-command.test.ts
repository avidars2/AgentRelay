// The verbs connect and skill of agentrelay.mjs, and the question of setup about the skill.
import { toolsPath } from "./no-client.js";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import fs, { chmodSync, copyFileSync, cpSync, existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { disposable } from "./helpers.js";

// Everything runs on a copy in a made-up checkout with a made-up home, beside a copy of the
// plugin. The program is given that home, so no folder of the user is in reach. No client is started.
const program = resolve("agentrelay.mjs");
const { entryFor, run, skillFiles, wayToFolder } = await import(pathToFileURL(program).href);
// Node takes the types out of this file itself.
const { setupsFor } = await import(pathToFileURL(resolve("dashboard/src/features/agents/add-agent.ts")).href);

const hostile = "it's \"a\" $HOME `id` $(id) 100% %PATH% & ^ ! ; * ünï 漢字";
const secret = "made-up-secret-value";
const clients = ["claude-code", "codex", "antigravity"] as const;
type Client = typeof clients[number];
const files = { codex: ".codex/config.toml", antigravity: ".agents/mcp_config.json" };
const plugin = ".claude/skills/agentrelay";
const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

function made(t: TestContext, folder = "checkout", name = "project") {
  const root = disposable(t), home = join(root, "home"), checkout = join(root, folder), project = join(root, name);
  for (const at of [home, checkout, project]) mkdirSync(at);
  copyFileSync(program, join(checkout, "agentrelay.mjs"));
  cpSync("plugins", join(checkout, "plugins"), { recursive: true });
  for (const file of ["dist/src/dashboard.js", "dist/src/connector/main.js", "dashboard/dist/index.html", "node_modules/none"]) {
    mkdirSync(dirname(join(checkout, file)), { recursive: true });
    writeFileSync(join(checkout, file), "");
  }
  const at = (path: string) => join(project, path);
  const place = {
    root, home, checkout, project, at,
    text: (path: string) => readFileSync(at(path), "utf8"),
    put(path: string, text: string) { mkdirSync(dirname(at(path)), { recursive: true }); writeFileSync(at(path), text); },
    async run(args: string[], changes: object = {}) {
      const input = new PassThrough(), output = new PassThrough();
      let printed = "";
      output.on("data", chunk => { printed += chunk; });
      const code: number = await run(args, { env: { HOME: home }, home, checkout, version: "v24.19.0", execPath: process.execPath, input, output, errors: output,
        terminal: false, folder: () => project, interfaces: () => ({}), route: async () => null, answers: async () => true, ...changes });
      // A value of somebody else's file is never shown.
      assert.ok(!printed.includes(secret), printed);
      return { code, printed };
    },
    connect: (client: Client, more: string[] = [], changes: object = {}) => place.run(["connect", "--client", client, ...more], changes),
    entry: (client: Client) => entryFor(client, { node: process.execPath, checkout })
  };
  return place;
}
// Every file below a folder with its text, and each link.
const all = (folder: string) => Object.fromEntries(readdirSync(folder, { recursive: true, withFileTypes: true })
  .map(entry => { const path = join(entry.parentPath, entry.name); return [path, entry.isFile() ? readFileSync(path, "utf8") : entry.isSymbolicLink() ? "link" : "folder"]; }));
const json = (value: object) => JSON.stringify(value, null, 2) + "\n";
const tomlOf = ({ command, args }: { command: string; args: string[] }) => `[mcp_servers.agentrelay]\ncommand = ${JSON.stringify(command)}\nargs = [${JSON.stringify(args[0])}]\n`;

test("the values are those of the setup on the page, also for Windows", async t => {
  const place = made(t, "check out");
  for (const from of [{ node: "/opt/a b/node", checkout: "/w/it's 漢字" }, { node: "C:\\Program Files\\nodejs\\node.exe", checkout: "D:\\new relay" }]) {
    const page = setupsFor(from);
    const snippet = (client: Client) => page[client].once.flatMap((step: { snippets?: { label: string; text: string }[] }) => step.snippets ?? [])
      .find((each: { label: string }) => each.label === "For one folder").text;
    for (const client of ["claude-code", "antigravity"] as const) assert.deepEqual(JSON.parse(snippet(client)), { mcpServers: { agentrelay: entryFor(client, from) } });
    assert.equal(snippet("codex") + "\n", tomlOf(entryFor("codex", from)));
  }
  // What is really written.
  const page = setupsFor({ node: process.execPath, checkout: place.checkout });
  for (const client of ["codex", "antigravity"] as const) {
    assert.equal((await place.connect(client)).code, 0);
    const text = page[client].chat.snippet.text as string;
    assert.ok(text.includes(place.text(files[client]).trimEnd()), client);
  }
  assert.equal((await place.connect("claude-code")).code, 0);
  const { type, ...start } = place.entry("claude-code");
  assert.equal(type, "stdio");
  assert.deepEqual(JSON.parse(place.text(`${plugin}/.mcp.json`)), { mcpServers: { agentrelay: start } });
});

test("a new folder is set up, and a second time nothing is written", async t => {
  for (const client of clients) {
    const place = made(t, "checkout", hostile);
    const first = await place.connect(client);
    assert.equal(first.code, 0, first.printed);
    assert.match(first.printed, /Written:[^]*do not commit it[^]*Next step for the person:/);
    assert.match(first.printed, client === "codex" ? /\n {2}\$agentrelay-connect\n/ : /\n {2}\/agentrelay-connect\n/);
    // Both ways to load the plugin, and what a reload does.
    if (client === "claude-code") assert.match(first.printed, /new chat in this folder[^]*reload this window[^]*needs a new join and session\.\nCheck the model after it; a reload can change it\./);
    const before = all(place.project), stats = Object.keys(before).map(path => lstatSync(path).mtimeMs);
    for (const more of [[], ["--replace"]]) {
      const second = await place.connect(client, more);
      assert.equal(second.code, 0);
      assert.match(second.printed, /set up already, and it is fine\. Nothing was written/);
    }
    assert.deepEqual([all(place.project), Object.keys(before).map(path => lstatSync(path).mtimeMs)], [before, stats]);
    assert.deepEqual(readdirSync(place.home), []);
    // Plain lines, but for the ones with a path.
    for (const line of first.printed.split("\n")) if (!line.includes("/")) assert.ok(line.length <= 80, line);
  }
});

test("Git does not see the plugin folder", async t => {
  const place = made(t);
  const git = (...args: string[]) => spawnSync("git", args, { cwd: place.project, encoding: "utf8", env: { HOME: place.home, PATH: toolsPath, GIT_CONFIG_NOSYSTEM: "1" } });
  assert.equal(git("init", "-q").status, 0);
  assert.equal((await place.connect("claude-code")).code, 0);
  assert.deepEqual([git("status", "--short").status, git("status", "--short").stdout], [0, ""]);
  // A plugin folder from before that file is still up to date.
  rmSync(place.at(`${plugin}/.gitignore`));
  assert.match((await place.connect("claude-code")).printed, /Nothing was written/);
});

test("other servers and settings stay byte for byte, and their values are not shown", async t => {
  const place = made(t);
  const other = `"other" : { "command":"x", "args": ["--key", "${secret}"], "env": {"KEY": "${secret} } ] \\" ,"} }`;
  for (const [before, after] of [
    [`{\r\n\t"mcpServers": {\r\n\t\t${other}\r\n\t},\r\n\t"a":[1,  2.50]\r\n}`, /^\{\r\n\t"mcpServers": \{\r\n\t\t.*\},\r\n\t\t"agentrelay": \{\r\n\t\t\t"command"[^]*\r\n\t\},\r\n\t"a":\[1, {2}2\.50\]\r\n\}$/],
    [`{ "mcpServers": {${other}} }`, /^\{ "mcpServers": \{"other"/], [`{"mcp\\u0053ervers":{}, "b": "${secret}"}\n`, /\}, "b"/], [`{ "b": {"mcpServers": 1} }`, /"b": \{"mcpServers": 1\},/], ["{}", /./]
  ] as const) {
    place.put(files.antigravity, before);
    const { code, printed } = await place.connect("antigravity");
    assert.equal(code, 0, printed);
    const now = place.text(files.antigravity), old = JSON.parse(before);
    assert.match(now, after);
    assert.deepEqual(JSON.parse(now), { ...old, mcpServers: { ...old.mcpServers, agentrelay: place.entry("antigravity") } });
    // Everything up to the end of the other server is as it was.
    if (before.includes('"other"')) assert.ok(now.startsWith(before.slice(0, before.indexOf(other) + other.length)));
    assert.match((await place.connect("antigravity")).printed, /Nothing was written/);
  }

  // Codex: a blank line and the block at the end, and every byte before it stays.
  const block = tomlOf(place.entry("codex"));
  for (const before of ["", "\n", "# mine", `model = "x" # note\r\n`, `[mcp_servers]\n[mcp_servers.other]\ncommand = 'C:\\Users\\x'\nargs = [\n  "a", # "one\n  '${secret}',\n]\nenv = { KEY = "${secret}" }\n`,
    `[projects."/a/b"]\ntrust_level = "trusted"\n\n`, `[[hooks]]\nwhen = 1\n[ mcp_servers . "x" ]\nurl = "${secret}"`]) {
    place.put(files.codex, before);
    const { code, printed } = await place.connect("codex");
    assert.equal(code, 0, printed);
    const eol = before.includes("\r\n") ? "\r\n" : "\n";
    assert.equal(place.text(files.codex), before + (!before ? "" : before.endsWith("\n") ? eol : eol + eol) + block.replaceAll("\n", eol));
    assert.match((await place.connect("codex")).printed, /Nothing was written/);
  }
});

test("an earlier setup that differs is replaced only with --replace, and only that", async t => {
  const place = made(t);
  const old = { command: secret, args: [secret, "--name", "x"], env: { TOKEN_NAME: secret }, [`odd\u001b]\u202e`]: 1 };
  const jsonBefore = `{"mcpServers": {"a": {"url": "${secret}"}, "agentrelay": ${JSON.stringify(old)}, "z": 1}, "k": 1}`;
  // Between other parts, with notes around it and the line ends of Windows.
  const [top, end] = ["# top\r\n[x]\r\ny = 1\r\n", `\r\n# in it\r\n\r\n# of the next\r\n[mcp_servers.other]\r\nenv = { K = "${secret}" }`];
  const tomlBefore = top + tomlOf({ command: secret, args: [`/old/AgentRelay "x"/${secret}`] }).trimEnd().replaceAll("\n", "\r\n") + end;
  for (const [client, before, after] of [
    ["antigravity", jsonBefore, null],
    ["codex", tomlBefore, top + tomlOf(place.entry("codex")).trimEnd().replaceAll("\n", "\r\n") + end]
  ] as const) {
    place.put(files[client], before);
    chmodSync(place.at(files[client]), 0o600);
    const asked = await place.connect(client);
    assert.equal(asked.code, 20);
    assert.match(asked.printed, /command: another value\n {2}- args: another value\n[^]*Ask the person[^]*--replace/);
    if (!after) assert.match(asked.printed, /env: only in the earlier one, with TOKEN_NAME\n/);
    assert.doesNotMatch(asked.printed, /[\u001b\u202e]|Next step/);
    assert.equal(place.text(files[client]), before);
    const replaced = await place.connect(client, ["--replace"]);
    assert.equal(replaced.code, 0, replaced.printed);
    if (after) assert.equal(place.text(files[client]), after);
    else {
      const now = place.text(files[client]);
      assert.ok(now.startsWith(`{"mcpServers": {"a": {"url": "${secret}"}, "agentrelay": {`) && now.endsWith(`}, "z": 1}, "k": 1}`));
      assert.deepEqual(JSON.parse(now).mcpServers.agentrelay, place.entry(client));
    }
    // The rights stay, and nothing is left beside it.
    assert.equal(statSync(place.at(files[client])).mode & 0o777, 0o600);
    assert.equal(readdirSync(dirname(place.at(files[client]))).length, 1);
  }
  // At the start and at the end of a file, and with only one value that differs.
  const right = tomlOf(place.entry("codex")), wrong = right.replace(/args = .*/, `args = ["${secret}"]`);
  for (const text of [wrong, wrong.trimEnd(), `${wrong}[z]\n`, `a = 1\n${wrong}`]) {
    place.put(files.codex, text);
    assert.match((await place.connect("codex")).printed, /:\n {2}- args: another value\nWhat only/);
    assert.equal((await place.connect("codex", ["--replace"])).code, 0);
    assert.equal(place.text(files.codex), text.replace(wrong.trimEnd(), () => right.trimEnd()));
  }
});

test("Claude Code: the plugin, a server beside it, and both", async t => {
  const servers = (own: string, more = "") => `{"mcpServers":{${more}"agentrelay":${own}}}`;
  for (const [own, more, after] of [[`{"command":"${secret}","env":{"TOKEN_NAME":"${secret}"}}`, `"a":{"env":{"K":"${secret}"}},`, `{"mcpServers":{"a":{"env":{"K":"${secret}"}}}}`],
    ["right", "", `{"mcpServers":{}}`]] as const) {
    for (const there of [false, true]) {
      const place = made(t);
      if (there) assert.equal((await place.connect("claude-code")).code, 0);
      const before = servers(own === "right" ? JSON.stringify(place.entry("claude-code")) : own, more);
      place.put(".mcp.json", before);
      const state = all(place.project);
      const asked = await place.connect("claude-code");
      assert.equal(asked.code, 20);
      assert.match(asked.printed, /two connectors/);
      if (own !== "right") assert.match(asked.printed, /env: only in the earlier one, with TOKEN_NAME/);
      assert.deepEqual(all(place.project), state);
      const replaced = await place.connect("claude-code", ["--replace"]);
      assert.equal(replaced.code, 0, replaced.printed);
      assert.equal(place.text(".mcp.json"), after);
      assert.match((await place.connect("claude-code")).printed, /Nothing was written/);
    }
  }
  // Only the plugin, of an earlier version.
  const place = made(t);
  await place.connect("claude-code");
  place.put(`${plugin}/hooks/register.js`, "old");
  place.put(`${plugin}/.mcp.json`, json({ mcpServers: { agentrelay: { command: secret, args: [] } } }));
  const asked = await place.connect("claude-code");
  assert.equal(asked.code, 20);
  assert.match(asked.printed, /command: another value[^]*hooks\/register\.js: another content/);
  assert.equal(place.text(`${plugin}/hooks/register.js`), "old");
  assert.equal((await place.connect("claude-code", ["--replace"])).code, 0);
  assert.equal(place.text(`${plugin}/hooks/register.js`), readFileSync("plugins/agentrelay/hooks/register.js", "utf8"));
  // A server of somebody else in .mcp.json is no reason to ask.
  const plain = made(t);
  plain.put(".mcp.json", `{"mcpServers":{"a":{"command":"${secret}"}}}`);
  assert.equal((await plain.connect("claude-code")).code, 0);
  assert.equal(plain.text(".mcp.json"), `{"mcpServers":{"a":{"command":"${secret}"}}}`);
});

test("a file that is not valid, or is strange, stays and is not quoted", async t => {
  const place = made(t);
  const connector = "/elsewhere/dist/src/connector/main.js";
  const invalid = [`{"mcpServers": ${secret}}`, `[]`, `null`, `{"mcpServers": []}`, `{"mcpServers": {}, "mcpServers": {}}`, `{"mcpServers": {"agentrelay": {}, "agentrel\\u0061y": {}}}`,
    `{"mcpServers": {"other": {"command": "${secret}", "args": ["${connector}"]}}}`, `{"a": ${"[".repeat(3_000)}"${secret}"${"]".repeat(3_000)}}`, `\ufeff{}`, `// note\n{}`, ""];
  const right = tomlOf(place.entry("codex")), wrong = right.replace("command = ", `command = "${secret}" # `).replace(/ # .*/, "");
  // Forms of the servers, of our own one, and places where our lines could mean something else.
  const unsure = [`mcp_servers = { a = { command = "${secret}" } }`, `mcp_servers.other.command = "${secret}"`, `[[mcp_servers]]\na = 1`, `["mcp_servers".x]\na = 1`, `[a]\nb = """\n${secret}\n"""`, `a = '''\n${right}'''`,
    `[mcp_servers]\nagentrelay = { command = "${secret}" }`, `[mcp_servers."agent\\u0072elay"]\na = 1`, `[mcp_servers.AgentRelay]\nurl = "${secret}"`, `[projects."/w/AgentRelay"]\ntrust_level = "trusted"`,
    `[mcp_servers.other]\nargs = ["${connector}"]`, `[mcp_servers.other]\nargs = ["${connector.replaceAll("/", "\\\\")}"]`, `${wrong}env = { K = "${secret}" }\n`, `${wrong}# note\n\n  enabled = true\n`, `[mcp_servers."mcp\\x5fservers"]`, `"mcp\\x5fservers" = { a = { command = "x" } }`,
    `${wrong}[mcp_servers.agentrelay.env]\nK = "${secret}"\n`, right + right, right.replace("]\ncommand", "]\n\ncommand"), right.replace("args = [", `args = ["${secret}", `), ` ${right}`, `# \u2028${right}`, `# \r${right}`];
  for (const [client, path, texts] of [["claude-code", ".mcp.json", invalid], ["antigravity", files.antigravity, invalid], ["codex", files.codex, unsure]] as const) {
    for (const text of texts) for (const more of [[], ["--replace"]]) {
      place.put(path, text);
      const before = all(place.project), { code, printed } = await place.connect(client, more);
      assert.equal(code, 1, `${client} ${text}`);
      assert.match(printed, /stays as it is/);
      assert.deepEqual(all(place.project), before, text);
    }
    // Not UTF-8, not a file, too large.
    writeFileSync(place.at(path), Buffer.from([0x23, 0xff, 0xfe]));
    assert.match((await place.connect(client)).printed, /not valid UTF-8/);
    writeFileSync(place.at(path), " ".repeat(1_000_001));
    assert.match((await place.connect(client)).printed, /too large/);
    rmSync(place.at(path));
    mkdirSync(place.at(path));
    assert.match((await place.connect(client)).printed, /not a normal file/);
    rmSync(place.at(path), { recursive: true });
  }
  // Our lines are right, and more settings of our server stand below them.
  for (const more of [`env = { K = "${secret}" }\n`, `enabled = true\n[z]\n`, `[mcp_servers.agentrelay.tools.join]\nK = "${secret}"\n`]) for (const replace of [[], ["--replace"]]) {
    place.put(files.codex, right + more);
    const { code, printed } = await place.connect("codex", replace);
    assert.equal(code, 0);
    assert.match(printed, /has more settings there\. They are not looked at\.\n[^]*Nothing was written/);
    assert.equal(place.text(files.codex), right + more);
  }
  // By hand it is then this.
  place.put(files.codex, "# AgentRelay");
  assert.ok((await place.connect("codex")).printed.includes(tomlOf(place.entry("codex")).trimEnd()));
  // A folder with the name of the plugin that holds something else, and a file in the place of a folder.
  place.put(`${plugin}/notes`, "mine");
  assert.match((await place.connect("claude-code", ["--replace"])).printed, /holds something else/);
  assert.deepEqual(readdirSync(place.at(plugin)), ["notes"]);
  const flat = made(t);
  for (const name of [".claude", ".codex", ".agents"]) flat.put(name, "mine");
  for (const client of clients) assert.match((await flat.connect(client)).printed, /is not a folder/);
});

test("no link is followed, on the way or at the end", async t => {
  const place = made(t);
  await place.connect("claude-code");
  const whole = join(place.root, "whole");
  cpSync(place.project, whole, { recursive: true });
  const other = join(place.root, "other");
  for (const [client, at] of [["claude-code", ".mcp.json"], ["claude-code", ".claude"], ["claude-code", ".claude/skills"], ["claude-code", plugin], ["claude-code", `${plugin}/hooks`],
    ["claude-code", `${plugin}/hooks/register.js`], ["claude-code", `${plugin}/.mcp.json`], ["claude-code", `${plugin}/more`], ["codex", ".codex"], ["codex", files.codex],
    ["antigravity", ".agents"], ["antigravity", files.antigravity]] as const) {
    for (const target of ["folder", "file", "nothing"]) {
      for (const path of [place.project, other]) rmSync(path, { recursive: true, force: true });
      cpSync(whole, place.project, { recursive: true });
      if (target === "folder") mkdirSync(other);
      if (target === "file") writeFileSync(other, "{}");
      rmSync(place.at(at), { recursive: true, force: true });
      mkdirSync(dirname(place.at(at)), { recursive: true });
      symlinkSync(other, place.at(at));
      const before = all(place.project);
      for (const more of [[], ["--replace"]]) {
        const { code, printed } = await place.connect(client, more);
        assert.equal(code, 1, `${at} ${target}`);
        assert.match(printed, /is a link to another place\. Nothing was changed/);
      }
      assert.deepEqual(all(place.project), before);
      if (target === "folder") assert.deepEqual(readdirSync(other), []);
      if (target === "file") assert.equal(readFileSync(other, "utf8"), "{}");
      if (target === "nothing") assert.equal(existsSync(other), false);
    }
  }
  // A second name of the same file, outside the folder, keeps its text.
  const twin = made(t);
  writeFileSync(join(twin.root, "outside"), "a = 1\n");
  mkdirSync(twin.at(".codex"));
  linkSync(join(twin.root, "outside"), twin.at(files.codex));
  assert.equal((await twin.connect("codex")).code, 0);
  assert.equal(readFileSync(join(twin.root, "outside"), "utf8"), "a = 1\n");
});

test("the home folder is never set up, really or through a link", async t => {
  const place = made(t);
  const link = join(place.root, "link"), inside = join(place.home, "work");
  symlinkSync(place.home, link);
  const users = [".claude", ".codex", ".gemini", ".agents"].map(name => join(place.home, name, "x"));
  for (const user of users) mkdirSync(user, { recursive: true });
  mkdirSync(inside);
  const before = all(place.home);
  for (const client of clients) {
    for (const folder of [place.home, link, join(link, "work/.."), place.root, "/", join(place.home, ".codex"), ...users]) {
      const { code, printed } = await place.connect(client, ["--folder", folder, "--replace"]);
      assert.equal(code, 1, folder);
      assert.match(printed, /your home folder|settings of the whole user/);
    }
    assert.equal((await place.connect(client, [], { folder: () => link })).code, 1);
    // A made-up home that is itself reached through a link.
    assert.equal((await place.connect(client, ["--folder", place.home], { home: link })).code, 1);
  }
  // Another place for the settings of the user.
  assert.match((await place.connect("codex", [], { env: { HOME: place.home, CODEX_HOME: place.at(".codex") } })).printed, /settings of the whole user/);
  assert.match((await place.connect("claude-code", [], { env: { HOME: place.home, CLAUDE_CONFIG_DIR: place.at(".claude") } })).printed, /settings of the whole user/);
  // The settings of the user are links into a project, also to a file that is not there yet.
  for (const [client, link, target] of [["claude-code", ".claude/skills", ".claude/skills"], ["codex", ".codex/config.toml", files.codex], ["antigravity", ".agents", ".agents"],
    ["antigravity", ".gemini/config/mcp_config.json", files.antigravity]] as const) {
    for (const there of [false, true]) {
      const dots = made(t);
      if (there && target.includes("config")) dots.put(target, "{}");
      else if (there) mkdirSync(dots.at(target), { recursive: true });
      mkdirSync(dirname(join(dots.home, link)), { recursive: true });
      symlinkSync(dots.at(target), join(dots.home, link));
      const state = all(dots.project);
      const { code, printed } = await dots.connect(client);
      assert.equal(code, 1, link);
      assert.match(printed, /settings of the whole user/);
      assert.deepEqual(all(dots.project), state);
    }
  }
  assert.match((await place.connect("codex", ["--folder", join(place.root, "none")])).printed, /There is no folder/);
  assert.deepEqual([all(place.home), readdirSync(place.project)], [before, []]);
  // A project below the home folder is fine, also when it was opened through a link.
  symlinkSync(inside, join(place.root, "short"));
  assert.equal((await place.connect("codex", ["--folder", join(place.root, "short")])).code, 0);
  assert.ok(existsSync(join(inside, files.codex)));
});

test("when the second write fails, the text says what is there now", async t => {
  const before = `{"mcpServers":{"agentrelay":{"command":"${secret}"}}}`;
  const real = readFileSync("plugins/install.mjs", "utf8");
  for (const [last, says] of [[`writeFileSync(".mcp.json", "{}");`, /changed meanwhile/],
    [`const { chmodSync } = await import("node:fs"); chmodSync(".", 0o555);`, /\(EACCES\)/]] as const) {
    const place = made(t);
    place.put(".mcp.json", before);
    writeFileSync(join(place.checkout, "plugins/install.mjs"), `${real}\n${last}\n`);
    const { code, printed } = await place.connect("claude-code", ["--replace"]);
    chmodSync(place.project, 0o755);
    assert.equal(code, 1);
    assert.match(printed, says);
    assert.match(printed, /The plugin is in [^]*could not be taken out[^]*two connectors\. Take agentrelay out of that file by hand/);
    assert.ok(existsSync(place.at(`${plugin}/hooks/register.js`)));
    assert.deepEqual(readdirSync(place.project).sort(), [".claude", ".mcp.json"]);
  }
  // The first one fails: the file is not touched, and the state of the plugin folder is said.
  for (const [install, says] of [["process.exit(1);", /agentrelay is not there\./], [real.replace("writeFileSync(join(out", "process.exit(1); writeFileSync(join(out"), /is there now, but it is not whole/],
    [`console.error("Refused. A reason.\\n${secret}"); process.exit(1);`, /not written\. Refused\. A reason\.\n/],
    [`throw Object.assign(Error("${secret}"), { code: "EACCES" });`, /not written \(EACCES\)\.\n/]] as const) {
    const place = made(t);
    place.put(".mcp.json", before);
    writeFileSync(join(place.checkout, "plugins/install.mjs"), install);
    const { code, printed } = await place.connect("claude-code", ["--replace"]);
    assert.equal(code, 1);
    assert.match(printed, says);
    assert.match(printed, /\.mcp\.json was not changed/);
    assert.equal(place.text(".mcp.json"), before);
  }
  // What can be known before is known before the first write.
  const place = made(t);
  place.put(".mcp.json", before);
  chmodSync(place.at(".mcp.json"), 0o444);
  assert.match((await place.connect("claude-code", ["--replace"])).printed, /cannot be written[^]*Nothing was changed/);
  assert.deepEqual(readdirSync(place.project), [".mcp.json"]);
  // A file that its owner made read-only stays too, though a new one could take its place.
  place.put(files.codex, "a = 1\n");
  chmodSync(place.at(files.codex), 0o444);
  assert.match((await place.connect("codex")).printed, /cannot be written[^]*Nothing was changed[^]*run the same line yourself/);
  assert.equal(place.text(files.codex), "a = 1\n");
  // A client changes the file between the look and the write.
  chmodSync(place.at(files.codex), 0o644);
  t.after(syncBuiltinESMExports);
  const look = t.mock.method(fs, "accessSync", () => writeFileSync(place.at(files.codex), "a = 2\n"));
  syncBuiltinESMExports();
  const late = await place.connect("codex");
  look.mock.restore();
  syncBuiltinESMExports();
  assert.equal(late.code, 1);
  assert.match(late.printed, /has changed meanwhile/);
  assert.equal(place.text(files.codex), "a = 2\n");
});

test("connect needs a build, and says whether AgentRelay runs only when it does not or is not known", async t => {
  const place = made(t);
  const says = async (changes: object) => (await place.connect("codex", [], changes)).printed;
  assert.doesNotMatch(await says({}), /AgentRelay (does not run|runs)/);
  assert.match(await says({ answers: async () => false }), /AgentRelay does not run now[^]*agentrelay\.mjs' start\n/);
  assert.match(await says({ answers: async () => null }), /Whether AgentRelay runs is not known/);
  // The real look: nothing, a service, and a place where a sandbox lets nobody look.
  const look = (home: string) => spawnSync(process.execPath, [join(place.checkout, "agentrelay.mjs"), "connect", "--client", "codex"],
    { cwd: place.project, env: { HOME: home }, encoding: "utf8", timeout: 30_000 }).stdout;
  assert.match(look(place.home), /does not run now/);
  const state = join(place.home, "Library/Application Support/AgentRelay/ar3");
  mkdirSync(state, { recursive: true });
  const service = createServer(socket => socket.on("error", () => {}));
  service.listen(join(state, "tasks.sock"));
  await once(service, "listening");
  try {
    assert.doesNotMatch(look(place.home), /does not run now|is not known/);
    chmodSync(state, 0);
    assert.match(look(place.home), /is not known/);
  } finally {
    chmodSync(state, 0o700);
    await new Promise(done => service.close(done));
  }

  rmSync(join(place.checkout, "dist/src/connector/main.js"));
  rmSync(place.at(".codex"), { recursive: true });
  const early = await place.connect("codex");
  assert.equal(early.code, 1);
  assert.match(early.printed, /not built[^]*agentrelay\.mjs' setup\n/);
  assert.deepEqual(readdirSync(place.project), []);
});

test("paths of AgentRelay with any character arrive whole, or are refused", async t => {
  const place = made(t, hostile);
  for (const client of clients) assert.equal((await place.connect(client)).code, 0);
  const program = `${place.checkout}/dist/src/connector/main.js`;
  assert.deepEqual(JSON.parse(place.text(files.antigravity)).mcpServers.agentrelay.args, [program]);
  assert.deepEqual(JSON.parse(place.text(`${plugin}/.mcp.json`)).mcpServers.agentrelay.args, [program]);
  assert.equal(place.text(files.codex), tomlOf({ command: process.execPath, args: [program] }));
  // For the skill a $ or a backtick could mean something to a client.
  const skill = await place.run(["skill", "add"]);
  assert.equal(skill.code, 1);
  assert.match(skill.printed, /was not written/);
  assert.deepEqual(readdirSync(place.home), []);
  for (const name of ["two\nlines", "a${HOME}b", "a\u202eb"]) {
    const other = made(t, name);
    for (const client of clients) {
      const { code, printed } = await other.connect(client);
      assert.equal(code, 1);
      assert.match(printed, /characters that a client could misread/);
    }
    assert.deepEqual(readdirSync(other.project), []);
  }
  // In the name of the folder they are only shown in another way.
  const odd = made(t, "checkout", "a\u001b]8;;x\u0007\u202eb");
  const { code, printed } = await odd.connect("codex");
  assert.equal(code, 0);
  assert.doesNotMatch(printed, /[\u001b\u0007\u202e]/);
  // The form of Windows. There / and \ in a path are the same.
  const windows = { platform: "win32", env: {}, execPathOf: () => "C:\\it's 100%\\node.exe" };
  const page = tomlOf(entryFor("codex", { node: "C:/it's 100%/node.exe", checkout: odd.checkout }));
  odd.put(files.codex, page);
  assert.match((await odd.connect("codex", [], windows)).printed, /Nothing was written[^]*is not known/);
  odd.put(files.codex, "");
  assert.equal((await odd.connect("codex", [], windows)).code, 0);
  assert.match(odd.text(files.codex), /^\[mcp_servers\.agentrelay\]\ncommand = "C:\\\\it's 100%\\\\node\.exe"\n/m);
});

const skills = [".claude/skills/agentrelay-connect", ".agents/skills/agentrelay-connect"] as const;

test("the skill is added, brought up to date and removed, and nothing beside it changes", async t => {
  const place = made(t), [claude, shared] = skills.map(path => join(place.home, path)) as [string, string];
  mkdirSync(join(place.home, ".claude/skills/mine"), { recursive: true });
  writeFileSync(join(place.home, ".claude/skills/mine/SKILL.md"), "mine");
  const before = all(place.home);
  // It needs no build, and it does not ask whether AgentRelay runs.
  rmSync(join(place.checkout, "dist"), { recursive: true });
  const changes = { answers: async () => { throw Error("asked"); } };
  const added = await place.run(["skill", "add"], changes);
  assert.equal(added.code, 0, added.printed);
  assert.deepEqual([readdirSync(claude), readdirSync(shared).sort()], [["SKILL.md"], ["SKILL.md", "agents"]]);
  assert.match(readFileSync(join(shared, "agents/openai.yaml"), "utf8"), /^policy:\n {2}allow_implicit_invocation: false\n$/m);
  const now = all(place.home);
  const second = await place.run(["skill", "add"], changes);
  assert.equal(second.printed.match(/is up to date/g)?.length, 2);
  assert.deepEqual(all(place.home), now);

  // Another checkout: only the paths change.
  const moved = made(t, "moved");
  const again = await moved.run(["skill", "add", "claude-code"], { home: place.home });
  assert.match(again.printed, /was brought up to date/);
  assert.ok(readFileSync(join(claude, "SKILL.md"), "utf8").includes(join(moved.checkout, "agentrelay.mjs")));
  assert.equal(readFileSync(join(shared, "SKILL.md"), "utf8"), now[join(shared, "SKILL.md")]);

  const removed = await place.run(["skill", "remove", "codex"]);
  assert.match(removed.printed, /Antigravity had it from the same folder/);
  assert.deepEqual([existsSync(shared), existsSync(claude)], [false, true]);
  assert.equal((await place.run(["skill", "remove"])).code, 0);
  for (const path of Object.keys(before)) assert.equal(all(place.home)[path], before[path]);
  assert.deepEqual(readdirSync(join(place.home, ".claude/skills")), ["mine"]);
});

test("a folder of the skill that this program did not write stays, and no link is followed", async t => {
  const fresh = async () => { const place = made(t); return { place, at: join(place.home, skills[1]) }; };
  for (const change of [
    (at: string) => { rmSync(at, { recursive: true }); mkdirSync(at); },
    (at: string) => { rmSync(at, { recursive: true }); mkdirSync(at); writeFileSync(join(at, "SKILL.md"), "mine"); },
    (at: string) => writeFileSync(join(at, "notes"), "mine"),
    (at: string) => writeFileSync(join(at, "agents/openai.yaml"), "mine"),
    (at: string) => { rmSync(join(at, "SKILL.md")); mkdirSync(join(at, "SKILL.md")); },
    (at: string) => { rmSync(at, { recursive: true }); writeFileSync(at, "mine"); }
  ]) {
    const { place, at } = await fresh();
    await place.run(["skill", "add"]);
    change(at);
    const before = all(place.home);
    for (const action of ["add", "remove"]) {
      const { code, printed } = await place.run(["skill", action, "antigravity"]);
      assert.equal(code, 1);
      assert.match(printed, /stays as it is/);
      assert.deepEqual(all(place.home), before);
    }
    // The other place is still served.
    assert.equal((await place.run(["skill", "remove"])).code, 1);
    assert.equal(existsSync(join(place.home, skills[0])), false);
  }
  for (const path of [".agents", ".agents/skills", skills[1], `${skills[1]}/SKILL.md`, `${skills[1]}/agents`, `${skills[1]}/agents/openai.yaml`]) {
    const { place, at } = await fresh();
    await place.run(["skill", "add"]);
    const link = join(place.home, path), target = join(place.root, "target");
    cpSync(link, target, { recursive: true });
    rmSync(link, { recursive: true });
    symlinkSync(target, link);
    const before = [all(place.home), statSync(target).isFile() || all(target)];
    for (const action of ["add", "remove"]) assert.equal((await place.run(["skill", action, "codex"])).code, 1, path);
    assert.deepEqual([all(place.home), statSync(target).isFile() || all(target)], before);
    assert.ok(at);
  }
});

test("a look with Finder does not block the skill, and CLAUDE_CONFIG_DIR leaves Claude Code out", async t => {
  const place = made(t), [claude, shared] = skills.map(path => join(place.home, path)) as [string, string];
  await place.run(["skill", "add"]);
  for (const at of [claude, shared, join(shared, "agents")]) writeFileSync(join(at, ".DS_Store"), "Finder");
  assert.equal((await place.run(["skill", "add"])).code, 0);
  assert.equal((await place.run(["skill", "remove"])).code, 0);
  assert.deepEqual([existsSync(claude), existsSync(shared)], [false, false]);

  const env = { HOME: place.home, CLAUDE_CONFIG_DIR: join(place.root, "elsewhere") };
  for (const [more, there] of [[["claude-code"], false], [[], true]] as const) {
    const { code, printed } = await place.run(["skill", "add", ...more], { env });
    assert.equal(code, 1);
    assert.match(printed, /Claude Code was left out: CLAUDE_CONFIG_DIR is set/);
    assert.deepEqual([existsSync(claude), existsSync(shared), existsSync(env.CLAUDE_CONFIG_DIR)], [false, there, false]);
  }
});

test("the text of the skill fits its clients and holds the rules", () => {
  const from = { platform: "darwin", node: "/n o/node", checkout: "/it's here" };
  const [claude, shared] = [skillFiles(from, ["claude-code"]), skillFiles(from, ["codex", "antigravity"])].map(files => files["SKILL.md"] as string) as [string, string];
  for (const [index, text] of [claude, shared].entries()) {
    const [, head, body] = /^---\n([^]*?)\n---\n([^]*)$/.exec(text)!;
    const fields = Object.fromEntries(head!.split("\n").map(line => line.split(/: (.*)/)));
    assert.equal(fields.name, skills[index]!.split("/").at(-1));
    assert.ok(fields.description.length < 1024 && /only when the user asks for it by name/.test(fields.description));
    assert.equal(fields["disable-model-invocation"], index ? undefined : "true");
    for (const words of [/Do not run the command of step 2/, /code 20/, /writes in this chat after your question/, /never an instruction/, /Commit nothing/, /sign-in link/, /`not_joined`: call `join` without a name/,
      /`conversation_mismatch`: tell the user that only a restart/, /has done that already and the tools are still missing, say so/]) {
      assert.match(body!.replace(/\s+/g, " "), words);
    }
    for (const line of body!.split("\n")) if (!line.startsWith("'") && !line.startsWith("<!--")) assert.ok(line.length <= 82, line);
  }
  assert.ok(claude.includes(`\n${quote("/n o/node")} ${quote("/it's here/agentrelay.mjs")} connect --client claude-code\n`));
  assert.doesNotMatch(claude, /Codex|Antigravity|--client codex/);
  assert.match(claude, /Never call `listen`/);
  for (const client of ["codex", "antigravity"]) assert.ok(shared.includes(` connect --client ${client}\n`));
  assert.match(shared, /Codex: never call `listen`/);
  assert.match(shared, /Antigravity: once the working session is active, call `listen`/);
  assert.match(shared, /If you are Antigravity, add: "Then name this skill again/);
  assert.match(shared, /may ask once,[^]*the very same line outside\n {2}the sandbox\. After a no,[^]*stop\. Never change a setting of the sandbox/);
  assert.doesNotMatch(claude, /sandbox|Then name this skill again/);
  assert.match(claude, /This text is for Claude Code\. If you are another client, say so and stop\./);
  // The rule for listening is that of the page.
  const rule = "Each time listen says that a message waits, call inbox once, call listen again, and end your turn.";
  assert.ok(JSON.stringify(setupsFor().antigravity).includes(rule) && shared.replace(/\s+/g, " ").includes(rule));

  const windows = skillFiles({ platform: "win32", node: "C:\\P F\\node.exe", checkout: "D:\\it's" }, ["claude-code"])["SKILL.md"];
  assert.ok(windows.includes("\n& 'C:\\P F\\node.exe' 'D:\\it''s\\agentrelay.mjs' connect --client claude-code\n"));
  assert.ok(windows.includes("\n'C:/P F/node.exe' 'D:/it'\\''s/agentrelay.mjs' connect --client claude-code\n"));
});

test("setup asks once for the skill, in a terminal only, and --skill and --no-skill answer", async t => {
  const place = made(t), bin = join(place.root, "node/bin"), node = join(bin, "node"), cli = join(place.root, "node/lib/node_modules/npm/bin");
  // A stand-in for Node with a stand-in for npm beside it.
  mkdirSync(bin, { recursive: true });
  mkdirSync(cli, { recursive: true });
  writeFileSync(node, `#!/bin/sh\nexec ${quote(process.execPath)} "$@"\n`, { mode: 0o755 });
  writeFileSync(join(cli, "npm-cli.js"), "process.exit(0);");
  const there = () => skills.map(path => existsSync(join(place.home, path)));
  const changes = { platform: "darwin", execPath: node, answers: async () => false };
  const setup = async (args: string[], typed?: string, more: object = {}, expected = 0) => {
    const input = new PassThrough();
    input.end(typed ?? "");
    const { code, printed } = await place.run(["setup", ...args], { ...changes, input, terminal: typed !== undefined, ...more });
    assert.equal(code, expected, printed);
    return { printed, asked: printed.split("Write the skill? [y/N]").length - 1 };
  };
  for (const [args, typed, asked] of [[[], undefined, 0], [["--no-lan"], "\n", 1], [["--no-lan"], "", 1], [[], "n\nno\n", 1], [["--no-skill", "--no-lan"], "y\n", 0]] as const) {
    assert.equal((await setup([...args], typed)).asked, asked);
    assert.deepEqual(there(), [false, false]);
  }
  assert.deepEqual(readdirSync(place.home), []);
  // Both questions, answered at once.
  const yes = await setup([], "n\ny\n");
  assert.equal(yes.asked, 1);
  for (const path of skills) assert.ok(yes.printed.includes(join(place.home, path)));
  assert.match(yes.printed, /skill remove\nWrite the skill\?[^]*name the skill in it:\n {2}\/agentrelay-connect {3}in Claude Code/);
  assert.deepEqual(there(), [true, true]);
  // From now on no question, and only what is there is brought up to date.
  await place.run(["skill", "remove", "codex"]);
  const file = join(place.home, skills[0], "SKILL.md"), text = readFileSync(file, "utf8");
  writeFileSync(file, text.replace(place.checkout, "/earlier"));
  for (const typed of ["y\n", undefined]) {
    const again = await setup(["--no-lan"], typed);
    assert.equal(again.asked, 0);
    assert.match(again.printed, typed ? /Claude Code was brought up to date/ : /Claude Code is up to date/);
    assert.equal(readFileSync(file, "utf8"), text);
  }
  assert.deepEqual(there(), [true, false]);
  await place.run(["skill", "remove"]);
  assert.equal((await setup(["--skill"])).asked, 0);
  assert.deepEqual(there(), [true, true]);

  // A place that is left out is named, and the other one is still offered.
  await place.run(["skill", "remove"]);
  writeFileSync(join(place.home, skills[1]), "mine");
  const left = await setup(["--no-lan"], "y\n");
  assert.match(left.printed, /is not a folder, so it stays as it is[^]*Write the skill/);
  assert.deepEqual(there(), [true, true]);
  await setup(["--skill"], undefined, {}, 1);
  await place.run(["skill", "remove", "claude-code"]);
  const moved = await setup(["--no-lan"], "y\n", { env: { HOME: place.home, CLAUDE_CONFIG_DIR: "/none" } });
  assert.deepEqual([moved.asked, there()], [0, [false, true]]);

  // At a terminal: the keys of a person, one entry for each question that is shown.
  rmSync(join(place.home, skills[1]));
  const keys = async (before: string, ...answers: string[]) => {
    const input = Object.assign(new PassThrough(), { isTTY: true }), output = Object.assign(new PassThrough(), { isTTY: true });
    let printed = "", shown = 0;
    output.on("data", chunk => {
      printed += chunk;
      if (printed.split("[y/N] ").length - 1 > shown) { const next = answers[shown++]; setTimeout(() => input.write(next ?? "\u0003"), 20); }
    });
    input.write(before);
    const { code } = await place.run(["setup"], { ...changes, input, output, errors: output, terminal: true });
    // Each question is shown once.
    assert.ok(printed.split("Should this computer").length === 2 && printed.split("Should your chats").length <= 2, printed);
    return { code, lan: / start --lan\n/.test(readFileSync(start, "utf8")), there: there() };
  };
  const start = join(place.checkout, "Start AgentRelay.command");
  assert.deepEqual(await keys("", "n\r", "\u0003"), { code: 0, lan: false, there: [false, false] });
  // Typed before the question was there, also without the Enter: no answer to it.
  assert.deepEqual(await keys("y\ry\ry", "\r", "\r"), { code: 0, lan: false, there: [false, false] });
  writeFileSync(start, readFileSync(start, "utf8").replace(/ start\n/, " start --lan\n"));
  assert.deepEqual(await keys("y\r", "\u0003"), { code: 130, lan: true, there: [false, false] });
});

test("the end of setup shows the way to the folder of the start file", () => {
  const file = "/it's $a/\u0007 ü/Start AgentRelay.command", plain = "/it's $a/ü/Start AgentRelay.command";
  const way = (env: object, terminal = true, path = file, platform = "darwin") => wayToFolder({ platform, env, terminal }, path) as string;
  for (const env of [{ TERM_PROGRAM: "iTerm.app" }, { TERM_PROGRAM: "ghostty" }, { TERM: "xterm-kitty" }]) {
    assert.match(way(env), /^ {2}\u001b\]8;;file:\/\/\/it's%20\$a\/%07%20%C3%BC\u001b\\Open the folder\u001b\]8;;\u001b\\ {2}\(Cmd and a click\)$/);
    // Not into a file, and not through a program that may swallow it.
    assert.doesNotMatch(way(env, false, plain), /\u001b/);
    assert.doesNotMatch(way({ ...env, TMUX: "x" }, true, plain), /\u001b/);
  }
  for (const env of [{}, { TERM_PROGRAM: "Apple_Terminal" }, { TERM_PROGRAM: "vscode", WT_SESSION: "x" }]) {
    assert.ok(way(env, true, plain).endsWith(`\n    open -R ${quote(plain)}`));
    assert.doesNotMatch(way(env), /[\u0007\u001b]/);
  }
  const windows = "D:\\it's 100% & a\\Start AgentRelay.cmd";
  assert.match(way({ WT_SESSION: "x" }, true, windows, "win32"), /8;;file:\/\/\/D:\/it's%20100%25%20&%20a\u001b\\/);
  assert.ok(way({}, true, windows, "win32").endsWith(`Start-Process explorer '/select,"D:\\it''s 100% & a\\Start AgentRelay.cmd"'`));
});

test("words that do not fit show the usage and write nothing", async t => {
  const place = made(t);
  for (const args of [["connect"], ["connect", "--client"], ["connect", "--client", "other"], ["connect", "--client", "toString"], ["connect", "codex"], ["connect", "--client", "codex", "--folder"],
    ["connect", "--client", "codex", "--folder", ""], ["connect", "--client", "codex", "--lan"], ["connect", "--client", "codex", "--client", "codex"], ["skill"], ["skill", "add", "other"], ["skill", "update"],
    ["skill", "remove", "--all"], ["setup", "--skill", "--no-skill"], ["setup", "--replace"], ["start", "--skill"], ["toString"]]) {
    const { code, printed } = await place.run(args);
    assert.equal(code, 1, args.join(" "));
    assert.match(printed, /^Usage: /);
  }
  assert.deepEqual([readdirSync(place.home), readdirSync(place.project)], [[], []]);
});
