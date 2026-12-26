// The gate of AR12 with simulated clients (#65): a Codex chat and a Claude Code
// chat join, get sessions, write to each other while idle, are woken, reach the
// limits, may go on, and are frozen. Real are the built connector as a program
// of its own for each chat, the assembled service with its store and socket, and
// the mod of the plugin. Simulated are the two clients, the Codex program and the
// time of the service. No real client runs and no model answers. The chats join
// without a name, so no credential store is touched. The second test does the same
// with a chat on each of two paired services on loopback (#64), with simulated
// credential stores. No second computer is used.
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { notice } from "../src/connector/chat.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { twoMachines } from "./ar4-assembly-text-kit.js";
import { threadId } from "./ar12-connector-kit.js";
import { admits, becomes, freeze, listed, openRoutes, waits } from "./ar12-machines-kit.js";
import { route, settle, stateOf, tell } from "./ar12-text-kit.js";
import { noStore } from "./helpers.js";
import { temporaryHome } from "./temp-home.js";
import { counts, desk, fakeCodex, modClient, quiet, reported, says, wayOf } from "./ar12-wake-kit.js";

type Texts = { texts: { message: string; text: string; from: { name: string; role: string; tier: string } }[] };

// A client that starts the built connector, as its configuration would.
async function start(t: TestContext, home: string, folder: string, name: string, env: Record<string, string>, meta?: Record<string, unknown>) {
  const cwd = join(home, folder);
  mkdirSync(cwd);
  // A folder of its own, because the home is removed before the connector is closed.
  const kept = temporaryHome(), asked = join(kept, "store");
  const transport = new StdioClientTransport({ command: process.execPath, args: [...noStore(`?log=${encodeURIComponent(asked)}`), resolve("dist/src/connector/main.js")], cwd,
    env: { HOME: home, ...env }, stderr: "ignore" });
  const client = new Client({ name, version: "1.2.3" });
  await client.connect(transport);
  t.after(async () => {
    await client.close();
    const store = existsSync(asked);
    rmSync(kept, { recursive: true });
    assert.equal(store, false, "The credential store of this computer was asked for");
  });
  async function call(tool: string, args: object = {}) {
    const result = await client.callTool({ name: tool, arguments: { ...args }, ...(meta ? { _meta: meta } : {}) }, undefined, { timeout: 60_000 });
    const [{ text }] = result.content as [{ text: string }];
    return { isError: result.isError === true, text, value: (text.startsWith("{") ? JSON.parse(text) : {}) as Record<string, unknown> };
  }
  return { cwd, call,
    async ok(tool: string, args: object = {}) {
      const reply = await call(tool, args);
      assert.equal(reply.isError, false, reply.text);
      return reply.value;
    },
    async refused(tool: string, args: object = {}) {
      const reply = await call(tool, args);
      assert.equal(reply.isError, true, reply.text);
      return String(reply.value.error);
    } };
}

test("two chats join, write to each other while idle, are woken, reach the limits, go on and are frozen",
  { timeout: 120_000, skip: process.platform === "win32" && "The stand-in for Codex is a script with a first line" }, async t => {
    const { f, codex } = await desk(t, undefined, undefined, undefined, true);
    // The page of the operator, which sees only what the service sends to it.
    const page = await f.tab();

    // Both join. The page lists them with their client, folder and fingerprint.
    const sable = await start(t, f.root, "site", "codex-mcp-client", {}, { threadId: threadId("sable") });
    const iris = await start(t, f.root, "game", "claude-code", { CLAUDE_CODE_SESSION_ID: "session-iris" });
    const joined = [await sable.ok("join"), await iris.ok("join")];
    assert.deepEqual(joined.map(item => item.agent), [null, null]);
    await page.shows(view => view.clients.length === 2 && view.clients.every(item => item.claims), "two chats without a session");
    for (const [index, client, { cwd }] of [[0, "codex", sable], [1, "claude-code", iris]] as const) {
      const row = page.view.clients.find(item => item.fingerprint === joined[index]!.fingerprint)!;
      assert.deepEqual([row.claims!.client, row.claims!.folder], [client, cwd]);
    }
    assert.equal(await sable.refused("send", { toRole: "reviewer", text: "Too early" }), "no_session");

    // The operator starts both sessions. The mod of the plugin listens for Iris.
    const sableId = await f.start({ fingerprint: String(joined[0]!.fingerprint) }, "Sable", "builder");
    const irisId = await f.start({ fingerprint: String(joined[1]!.fingerprint) }, "Iris", "reviewer");
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const mod = await modClient(async () => { const { text, isError } = await iris.call("listen"); return says(text, isError); });
    await mod.tick();
    await page.shows(view => ["Sable", "Iris"].every(name => view.agents.find(item => item.name === name)?.reach?.way === "wakes"), "two ways to wake");

    // Lower limits than at the start, so that both are reached here.
    confirmed(await f.submit({ kind: "chain", limit: 10 }));
    confirmed(await f.submit({ kind: "write_limit", limit: 30 }));

    // Without a route nothing goes. With one in each direction it does.
    const first = { toRole: "reviewer", text: "Please check the hall lights." };
    assert.equal(await sable.refused("send", first), "no_route");
    await route(f, "builder", "reviewer", "B");
    await route(f, "reviewer", "builder", "B");

    // What the simulated clients do when they are woken: one look at the inbox.
    // Neither chat calls anything before its own client has got the notice.
    let submits = 0, runs = 0;
    async function irisWoken() {
      await until(() => mod.seen.submits.length === submits + 1, "the notice in the Claude Code chat");
      submits++;
      const { texts } = await iris.ok("inbox") as Texts;
      // The mod listens again, and its next notice may go after a minute.
      t.mock.timers.tick(60_000);
      await mod.tick();
      return texts;
    }
    async function sableWoken() {
      quiet(f);
      await codex.ran(++runs);
      return (await sable.ok("inbox") as Texts).texts;
    }

    // Both texts arrive while their reader is idle, and the page shows them.
    await sable.ok("send", first);
    const [asked] = await irisWoken();
    assert.deepEqual([asked!.text, asked!.from.name, asked!.from.role, asked!.from.tier], [first.text, "Sable", "builder", "B"]);
    await iris.ok("reply", { message: asked!.message, text: "Two are out." });
    const [answered] = await sableWoken();
    assert.deepEqual([answered!.text, answered!.from.name], ["Two are out.", "Iris"]);
    await page.shows(view => ["Two are out.", first.text].every(text => view.messages.some(item => item.text === text)), "both texts");
    assert.deepEqual([stateOf(f, first.text).state, stateOf(f, "Two are out.").state], ["acknowledged", "delivered"]);
    assert.deepEqual([counts(f, "Iris"), counts(f, "Sable")], [{ "claude-code read": 1 }, { "codex read": 1 }]);
    assert.deepEqual(codex.runs()[0]!.args, ["queue", "--thread", threadId("sable"), "--message", notice]);

    // They go on by themselves, a wake for each text, until the chain ends.
    let last = answered!.message;
    for (let depth = 3; depth <= 10; depth++) {
      const mine = depth % 2 === 1;
      await (mine ? sable : iris).ok("reply", { message: last, text: `Text ${depth}` });
      const [next] = await (mine ? irisWoken() : sableWoken());
      assert.equal(next!.text, `Text ${depth}`);
      last = next!.message;
    }
    assert.equal(await sable.refused("reply", { message: last, text: "Text 11" }), "chain_ended");
    assert.equal(await sable.refused("send", { toRole: "reviewer", text: "Anew" }), "chain_ended");
    await page.shows(view => view.chains!.ended.some(item => item.sender === sableId && item.limit === "chain"), "the ended chain");
    assert.deepEqual([counts(f, "Iris"), counts(f, "Sable")], [{ "claude-code read": 5 }, { "codex read": 5 }]);

    // "Let them go on". Then one of them writes until its own limit.
    const letThemGoOn = async () => confirmed(await f.submit({ kind: "chain_resume" }));
    await letThemGoOn();
    await page.shows(view => !view.chains!.ended.length, "no ended chain");
    for (let round = 0; round < 3; round++) {
      for (let count = 0; count < 10; count++) await sable.ok("send", { toRole: "reviewer", text: `Report ${round}.${count}` });
      if (round === 0) assert.equal(await sable.refused("send", { toRole: "reviewer", text: "One too many" }), "reader_full");
      // One wake covers them all.
      assert.equal((await irisWoken()).length, 10);
    }
    assert.equal(await sable.refused("send", { toRole: "reviewer", text: "Report 31" }), "write_limit");
    await page.shows(view => view.chains!.ended.some(item => item.sender === sableId && item.limit === "perAgent"), "the limit of one agent");
    assert.deepEqual(counts(f, "Iris"), { "claude-code read": 8 });
    await letThemGoOn();
    await sable.ok("send", { toRole: "reviewer", text: "Report 31" });
    assert.deepEqual((await irisWoken()).map(item => item.text), ["Report 31"]);

    // The limit of wakes in an hour. The text waits, and the page says why.
    const wakes = async (perHour: number) => confirmed(await f.submit({ kind: "wake", agentId: irisId, enabled: true, perHour }));
    await wakes(9);
    await sable.ok("send", { toRole: "reviewer", text: "Over the limit" });
    await settle(100);
    assert.equal(mod.seen.submits.length, submits);
    assert.match(wayOf(f, "Iris").reason!, /9 wake-ups in the last hour/);
    assert.equal(f.agent("Iris").textsWaiting, 1);
    await wakes(30);
    assert.deepEqual((await irisWoken()).map(item => item.text), ["Over the limit"]);

    // Freeze stops texts and wakes for both, whatever waits.
    confirmed(await f.submit({ kind: "freeze", enabled: true }));
    await tell(f, sableId, "For Sable");
    await tell(f, irisId, "For Iris");
    quiet(f);
    t.mock.timers.tick(60_000);
    await mod.tick(10);
    await settle(100);
    await codex.ran(runs);
    assert.equal(mod.seen.submits.length, submits);
    for (const who of [sable, iris]) {
      assert.equal(await who.refused("inbox"), "frozen");
      assert.equal(await who.refused("send", { toRole: "reviewer", text: "While frozen" }), "frozen");
    }
    for (const name of ["Sable", "Iris"]) {
      assert.match(wayOf(f, name).reason!, /frozen/);
      assert.equal(f.agent(name).textsWaiting, 1);
    }

    // After the resume each gets one wake and its text.
    confirmed(await f.submit({ kind: "freeze", enabled: false }));
    assert.deepEqual((await sableWoken()).map(item => item.text), ["For Sable"]);
    await mod.tick(8);
    assert.deepEqual((await irisWoken()).map(item => item.text), ["For Iris"]);
    assert.deepEqual([counts(f, "Iris"), counts(f, "Sable")],
      [{ "claude-code read": 11, "claude-code refused": 2 }, { "codex read": 6, "codex refused": 1 }]);
    assert.equal(reported(f, "Iris").wakes!.lastHour, 11);

    // Whatever was submitted or started, it was only ever the fixed notice.
    assert.ok(mod.seen.submits.every(input => JSON.stringify(input) === JSON.stringify({ text: notice })));
    assert.ok(codex.runs().every(run => run.args.join(" ") === `queue --thread ${threadId("sable")} --message ${notice}`));
  });

test("chats on two paired services join, write to each other while idle, are woken at home, and are held and frozen from the other side",
  { timeout: 120_000, skip: process.platform === "win32" && "The stand-in for Codex is a script with a first line" }, async t => {
    const programs = { host: fakeCodex(t), away: fakeCodex(t) };
    const { host, away } = await twoMachines(t, { host: programs.host.program, away: programs.away.program }, true);

    // Each joins at home. The other machine hears of it once it has a session there.
    const sable = await start(t, host.root, "site", "codex-mcp-client", {}, { threadId: threadId("sable") });
    const iris = await start(t, away.root, "game", "codex-mcp-client", {}, { threadId: threadId("iris") });
    const [sableKey, irisKey] = [await sable.ok("join"), await iris.ok("join")].map(item => ({ fingerprint: String(item.fingerprint) }));
    await settle(100);
    assert.deepEqual([listed(host, "game"), listed(away, "site")], [undefined, undefined]);
    const sableId = await host.start(sableKey!, "Sable", "builder");
    await away.start(irisKey!, "Iris", "reviewer");
    const [irisThere, sableThere] = [await admits(host, "game", "reviewer", "Iris"), await admits(away, "site", "builder", "Sable")];

    // One machine's route is not enough.
    await openRoutes(host);
    const send = (text: string) => sable.ok("send", { toAgent: irisThere, text });
    await send("Too early");
    await becomes(host, "Too early", "failed", /no role communication limit there/);
    await openRoutes(away);

    // Each text waits at its reader's home, and that service wakes the chat.
    let [runs, back] = [0, 0];
    async function irisWoken() {
      quiet(away);
      await programs.away.ran(++runs);
      return (await iris.ok("inbox") as Texts).texts;
    }
    await send("Please check the hall lights.");
    await waits(away, "Please check the hall lights.");
    const [asked] = await irisWoken();
    assert.deepEqual([asked!.text, asked!.from.name, asked!.from.role], ["Please check the hall lights.", "Sable", "builder"]);
    await iris.ok("reply", { message: asked!.message, text: "Two are out." });
    await waits(host, "Two are out.");
    quiet(host);
    await programs.host.ran(++back);
    assert.deepEqual((await sable.ok("inbox") as Texts).texts.map(item => [item.text, item.from.name]), [["Two are out.", "Iris"]]);
    await becomes(host, "Please check the hall lights.", "acknowledged");
    await becomes(away, "Two are out.", "delivered");

    // What the sender's machine holds is neither handed over nor worth a wake.
    async function held(text: string, stop: () => Promise<unknown>, reason: RegExp, go: () => Promise<unknown>) {
      await send(text);
      await waits(away, text);
      await stop();
      await until(() => reason.test(stateOf(away, text).reason ?? ""), `${text} to be held`);
      quiet(away);
      await settle(100);
      await programs.away.ran(runs);
      assert.deepEqual((await iris.ok("inbox") as Texts).texts, []);
      await go();
      await until(() => !reason.test(stateOf(away, text).reason ?? ""), `${text} to go on`);
      assert.deepEqual((await irisWoken()).map(item => item.text), [text]);
    }
    const pause = async (paused: boolean) => confirmed(await host.submit({ kind: "pause", agentId: sableId, paused }));
    await held("During a pause", () => pause(true), /holds this message|is paused/, () => pause(false));
    await held("During a freeze", () => freeze(host, true), /frozen/, () => freeze(host, false));

    // A freeze here also stops what the other chat writes.
    await freeze(host, true);
    assert.equal(await sable.refused("send", { toAgent: irisThere, text: "While frozen" }), "frozen");
    await iris.ok("send", { toAgent: sableThere, text: "To a frozen machine" });
    quiet(host);
    await settle(100);
    await programs.host.ran(back);
    assert.equal(await sable.refused("inbox"), "frozen");
    for (const program of Object.values(programs)) assert.ok(program.runs().every(run => run.args.at(-1) === notice));
    assert.deepEqual([programs.host.runs()[0]!.args[2], programs.away.runs()[0]!.args[2]], ["sable", "iris"].map(threadId));
  });
