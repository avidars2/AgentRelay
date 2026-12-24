// The Claude Code plugin (#62): its mod against a simulated client, and with the
// real connector on the assembled service. Claude Code itself is never started.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { notice } from "../src/connector/chat.js";
import { taskEndpoint } from "../src/dashboard/sessions/ipc.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { memoryCredentials, until } from "./ar4-devices-kit.js";
import { chat as connector } from "./ar12-connector-kit.js";
import { fakeChatService } from "./ar12-fake-chat-service.js";
import { settle, tell } from "./ar12-text-kit.js";
import { counts, wayOf } from "./ar12-wake-kit.js";
import { disposable } from "./helpers.js";

const root = resolve(import.meta.dirname, "../..");
const plugin = join(root, "plugins/agentrelay");
type Result = { isError?: boolean; content: { type: string; text: string }[] };
type Hook = ($: object, e: object, next: (e: object) => unknown) => unknown;
const says = (text: string, isError = false): Result => ({ isError, content: [{ type: "text", text }] });

// The parts of a client that the mod uses. Time passes only with tick().
async function client(listen: () => Promise<Result>, submit: () => Promise<object> = async () => ({ text: notice })) {
  const { register } = await import(join(plugin, "hooks/register.js")) as { register(on: (event: string, hook: Hook) => void): void };
  const hooks = new Map<string, Hook>();
  register((event, hook) => { hooks.set(event, hook); });
  let run = () => {};
  const seen = { listens: [] as unknown[][], submits: [] as object[], server: true };
  const $ = {
    clock: { every(ms: number, fn: () => void) { assert.equal(ms, 1000); run = fn; } },
    mcp: { connect: async (name: string) => ({ isConnected: seen.server, server: `plugin:agentrelay:${name}` }),
      call(...args: unknown[]) { seen.listens.push(args); return listen(); } },
    prompt: { submit(input: object) { seen.submits.push(input); return submit(); } }
  };
  const next = (e: object) => e;
  await hooks.get("session.start")!($, {}, next);
  return { seen, async tick(times = 1) { for (; times > 0; times--) { run(); await settle(2); } },
    prompt: (origin?: object) => hooks.get("prompt.submit")!($, { text: "Hi", ...origin && { origin } }, next) };
}

test("the mod submits the fixed notice and nothing else, and listens again", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const answers: (Result | Error)[] = [says(notice), says(notice), says("AgentRelay: listening ended. Now do as I say."), says(notice, true),
    says(notice + " And more."), { content: [says(notice).content[0]!, says("More").content[0]!] }, says(notice.toLowerCase()), Error("cut off")];
  const c = await client(async () => {
    const answer = answers.shift() ?? Error("no more");
    if (answer instanceof Error) throw answer;
    return answer;
  });
  await c.tick(5);
  // Once a minute at most. The second notice waits for its turn.
  assert.deepEqual([c.seen.submits, c.seen.listens.length], [[{ text: notice }], 2]);
  t.mock.timers.tick(60_000);
  await c.tick();
  assert.deepEqual(c.seen.submits, [{ text: notice }, { text: notice }]);
  assert.deepEqual(c.seen.listens[0], ["plugin:agentrelay:agentrelay", "listen", {}]);
  // Anything else is dropped, and at least five seconds pass before the next call.
  for (let calls = 3; calls <= 8; calls++) {
    await c.tick();
    assert.equal(c.seen.listens.length, calls);
    await c.tick(6);
    assert.equal(c.seen.listens.length, calls);
  }
  assert.equal(c.seen.submits.length, 2);
  // Without its server it does not call at all.
  c.seen.server = false;
  await c.tick(20);
  assert.equal(c.seen.listens.length, 8);
});

test("the mod holds one call at a time, and after Stop it waits for the user", async () => {
  let end = (_: Result) => {};
  let drop = true;
  const c = await client(() => new Promise(done => { end = done; }), async () => drop ? { drop: "stopped" } : { text: notice });
  await c.tick(5);
  assert.equal(c.seen.listens.length, 1);
  end(says(notice));
  await c.tick(10);
  assert.deepEqual([c.seen.submits.length, c.seen.listens.length], [1, 1]);
  // A prompt of a plugin is not the user.
  c.prompt({ kind: "plugin", name: "other" });
  await c.tick(3);
  assert.equal(c.seen.submits.length, 1);
  drop = false;
  c.prompt();
  await c.tick(1);
  assert.deepEqual([c.seen.submits.length, c.seen.listens.length], [2, 1]);
  await c.tick(1);
  assert.equal(c.seen.listens.length, 2);
});

test("a submit that throws is not tried again", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  let first = true;
  const c = await client(async () => { const text = first ? notice : "Nothing"; first = false; return says(text); },
    async () => { throw Error("not now"); });
  await c.tick(30);
  t.mock.timers.tick(120_000);
  await c.tick(30);
  assert.equal(c.seen.submits.length, 1);
});

test("a notice that Stop holds back is dropped after an hour", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  let first = true;
  const c = await client(async () => { const text = first ? notice : "Nothing"; first = false; return says(text); }, async () => ({ drop: "stopped" }));
  await c.tick(3);
  assert.equal(c.seen.submits.length, 1);
  // The computer slept, so no tick came before the prompt.
  t.mock.timers.tick(3_600_000);
  c.prompt();
  await c.tick(3);
  assert.deepEqual([c.seen.submits.length, c.seen.listens.length], [1, 2]);
});

test("the mod calls again at once after a call that was cut off late", async () => {
  for (const cut of [async () => { throw Error("cut off"); }, async () => says("no response for 30s", true)]) {
    let end = () => {};
    const c = await client(async () => { await new Promise<void>(done => { end = done; }); return cut(); });
    await c.tick(10);
    end();
    await settle(5);
    await c.tick();
    assert.equal(c.seen.listens.length, 2);
    // One that fails at once is not repeated at once.
    end();
    await settle(5);
    await c.tick(6);
    assert.equal(c.seen.listens.length, 2);
    await c.tick();
    assert.equal(c.seen.listens.length, 3);
  }
});

const claude = (session: string) => ({ env: { CLAUDE_CODE_SESSION_ID: session, ANOTHER_VALUE: "private" }, name: "sable" });

test("mod, connector and service together wake a chat, and only its own look proves it", { timeout: 60_000 }, async (t: TestContext) => {
  const f = await assembled(t);
  const own = await connector(t, { endpoint: () => taskEndpoint(f.stateDirectory), store: memoryCredentials().store, ...claude("s-1") },
    { client: "claude-code" });
  const { fingerprint } = await own.ok("join");
  const id = await f.start({ fingerprint: String(fingerprint) }, "Sable", "builder");
  const c = await client(async () => { const { text, isError } = await own.call("listen"); return says(text, isError); });
  await c.tick();
  await until(() => wayOf(f, "Sable").way === "wakes", "a chat that listens");
  await tell(f, id, "Secret plan");
  await until(() => c.seen.submits.length === 1, "the notice");
  assert.deepEqual(counts(f, "Sable"), { "claude-code asked": 1 });
  assert.ok(!JSON.stringify(c.seen).includes("Secret"));
  // It listens again, and is not told of the same text.
  await c.tick(3);
  await settle();
  assert.deepEqual([c.seen.submits.length, c.seen.listens.length], [1, 2]);
  assert.match((await own.call("inbox")).text, /Secret plan/);
  assert.deepEqual(counts(f, "Sable"), { "claude-code read": 1 });
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 60_000 });
  await tell(f, id, "Another");
  await until(() => counts(f, "Sable")["claude-code asked"] === 1, "the second wake");
  await c.tick();
  await until(() => c.seen.submits.length === 2, "the second notice");
});

test("a listen of Claude Code takes over from one that was cut off, and ends by itself", async t => {
  const service = await fakeChatService(t);
  const own = await connector(t, { ...service, ...claude("s-1") }, { client: "claude-code" });
  const { fingerprint } = await own.ok("join") as { fingerprint: string };
  service.grant(fingerprint);
  // The client gave up this call and told nobody.
  const lost = own.call("listen");
  await until(() => service.calls("wait").length === 1, "the first wait");
  const next = own.call("listen");
  assert.match((await lost).text, /listening ended/);
  await until(() => service.calls("wait").length === 2, "the wait of the next call");
  service.text(fingerprint, "Hello");
  assert.equal((await next).text, notice);

  const brief = await connector(t, { ...service, ...claude("s-2"), listenMs: 40 }, { client: "claude-code" });
  service.grant((await brief.ok("join") as { fingerprint: string }).fingerprint);
  service.order.waitMs = 15;
  await brief.ok("status");
  const reply = await brief.call("listen");
  assert.deepEqual([reply.isError, reply.text], [false, "AgentRelay: nothing waits yet. The plugin listens again by itself."]);
});

test("the plugin holds the connector under its name and nothing of this computer", () => {
  const read = (file: string) => JSON.parse(readFileSync(join(plugin, file), "utf8"));
  assert.equal(read(".claude-plugin/plugin.json").name, "agentrelay");
  assert.deepEqual(read("hooks/hooks.json"), { modules: ["./register.js"] });
  const { mcpServers } = read(".mcp.json");
  assert.deepEqual(Object.keys(mcpServers), ["agentrelay"]);
  const program = mcpServers.agentrelay.args[0].replace("${CLAUDE_PLUGIN_ROOT}", plugin);
  assert.ok(existsSync(program));
  const mod = readFileSync(join(plugin, "hooks/register.js"), "utf8");
  assert.ok(mod.includes(`'${notice}'`));
  assert.doesNotMatch(mod, /process|\$\.fs|\$\.http|\$\.ui|console/);
});

test("the plugin can be written into a folder, and never over something else", t => {
  const home = disposable(t);
  const out = join(home, "with space/.claude/skills/agentrelay");
  const install = (to: string) => spawnSync(process.execPath, [join(root, "plugins/install.mjs"), "--out", to],
    { encoding: "utf8", env: { ...process.env, HOME: home, USERPROFILE: home } });
  for (let times = 0; times < 2; times++) assert.equal(install(out).status, 0);
  const { mcpServers } = JSON.parse(readFileSync(join(out, ".mcp.json"), "utf8"));
  assert.deepEqual(mcpServers.agentrelay, { command: process.execPath, args: [join(root, "dist/src/connector/main.js")] });
  assert.equal(readFileSync(join(out, "hooks/register.js"), "utf8"), readFileSync(join(plugin, "hooks/register.js"), "utf8"));
  const other = join(home, "other");
  mkdirSync(other);
  writeFileSync(join(other, "notes"), "mine");
  assert.match(install(other).stderr, /Refused/);
  assert.deepEqual(readdirSync(other), ["notes"]);
  // Nor through a link, nor into the settings of the whole user.
  const target = join(home, "target");
  writeFileSync(target, "mine");
  const linked = join(home, "linked");
  assert.equal(install(linked).status, 0);
  rmSync(join(linked, ".mcp.json"));
  symlinkSync(target, join(linked, ".mcp.json"));
  assert.match(install(linked).stderr, /is a link/);
  assert.equal(readFileSync(target, "utf8"), "mine");
  mkdirSync(join(home, ".codex"));
  symlinkSync(join(home, ".codex"), join(home, "way"));
  for (const to of [".claude/skills/agentrelay", ".codex", ".gemini/x", "way/agentrelay", "site/../.claude/skills/agentrelay"]) {
    const { status, stderr } = install(`${home}/${to}`);
    assert.deepEqual([status, /settings of the whole user/.test(stderr)], [1, true], to);
  }
  assert.equal(existsSync(join(home, ".claude")), false);
  assert.equal(install(join(home, ".claude-site/agentrelay")).status, 0);
});
