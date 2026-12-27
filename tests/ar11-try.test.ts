// #49, step 7d, and the way with a relay somewhere else for stage 2. The starter for a try: which folder it takes, what it
// starts and what is left after it. The relay is a real process on loopback, the credential store
// is a stand-in, and the home folder is a temporary one.
import "./no-client.js";
import "./no-store.js";
import assert from "node:assert/strict";
import child, { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import dns from "node:dns";
import fs, { chmodSync, cpSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { get } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { connect, createServer, isIP, Server, type AddressInfo } from "node:net";
import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { test as plain, type TestContext } from "node:test";
import type { RemoteAccess, RemoteAnswer, RemoteAsk, RemoteDo } from "../dashboard/src/live/contracts/remote.js";
import { paths } from "../dashboard/src/live/contracts/wire.js";
import { applicationData } from "../src/paths.js";
import { entriesName, markName, openPractice, originName, practiceFolder, removePractice } from "../try/practice.js";
import { startTry, startWithoutRelay, type Try } from "../try/start.js";
import { memoryCredentials } from "./ar4-devices-kit.js";
import { call, json, signIn, within } from "./ar4-host-support.js";
import { pageFolder } from "./ar11-relay-app-kit.js";
import { cleanupChild, disposable, installedPackages, noStore } from "./helpers.js";

// Node cleans up in the order in which it was asked to, so a folder would go before the programs that use it.
// Here the last thing that was made goes first, and one that fails does not keep the others.
function test(name: string, ...rest: [(t: TestContext) => unknown] | [{ skip: string | false }, (t: TestContext) => unknown]) {
  const [options, run] = rest.length === 2 ? rest : [{}, rest[0]];
  plain(name, options, async t => {
    const made: (() => unknown)[] = [];
    t.after(async () => {
      const problems: unknown[] = [];
      for (let undo; (undo = made.pop());) try { await undo(); } catch (error) { problems.push(error); }
      if (problems.length) throw problems[0];
    });
    t.after = undo => { made.push(undo as () => unknown); };
    await run(t);
  });
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function until(check: () => unknown, what: string, ms = 15_000) {
  for (const end = Date.now() + ms; !await check();) {
    if (Date.now() > end) throw Error(`Timed out waiting for ${what}`);
    await new Promise(done => setTimeout(done, 25));
  }
}
const isFree = (port: number, host = "127.0.0.1") => new Promise<boolean>(done => {
  const server = createServer().once("error", () => done(false));
  server.listen(port, host, () => { server.close(() => done(true)); });
});
const room = "A".repeat(43);
// Whether this computer has the second address of "localhost".
const second6 = await isFree(0, "::1");
const everything = (folder: string) => readdirSync(folder, { recursive: true, encoding: "utf8" }).sort();

test("a folder with a real workspace or with anything else is refused, and nothing in it changes", async t => {
  const home = disposable(t), real = join(home, "AgentRelay");
  mkdirSync(join(real, "ar3"), { recursive: true, mode: 0o700 });
  new DatabaseSync(join(real, "ar3", "tasks.sqlite")).close();
  const other = (name: string, fill: (folder: string) => void) => {
    const folder = join(home, name);
    mkdirSync(folder, { mode: 0o700 });
    fill(folder);
    return folder;
  };
  const link = join(home, "link");
  symlinkSync(real, link);
  const refused: [string, RegExp][] = [
    [real, /belongs to your real AgentRelay/], [join(real, "ar3"), /belongs to your real/], [join(real, "practice"), /belongs to your real/], [home, /belongs to your real/],
    [link, /must not be a link/], [join(link, "practice"), /belongs to your real/],
    // A real one somewhere else, as a copy or from another user name.
    [other("copy", folder => { cpSync(join(real, "ar3"), folder, { recursive: true }); }), /no practice workspace/],
    [other("notes", folder => { writeFileSync(join(folder, "a.txt"), "a"); }), /no practice workspace/],
    [other("empty mark", folder => { writeFileSync(join(folder, markName), ""); }), /no practice workspace/],
    [other("other mark", folder => { writeFileSync(join(folder, markName), JSON.stringify({ practice: 1, port: 80, room: null })); }), /no practice workspace/],
    [other("linked mark", folder => {
      writeFileSync(join(home, "mark"), JSON.stringify({ practice: 1, port: 50_000, room: null }));
      symlinkSync(join(home, "mark"), join(folder, markName));
    }), /no practice workspace/],
    [other("open to others", folder => {
      writeFileSync(join(folder, markName), JSON.stringify({ practice: 1, port: 50_000, room: null }));
      chmodSync(folder, 0o755);
    }), /Private user-owned directory required/]
  ];
  const all = () => (readdirSync(home, { recursive: true, encoding: "utf8" })).sort();
  const before = all();
  for (const [folder, why] of refused) await assert.rejects(openPractice(folder, real), why, folder);
  assert.deepEqual(all(), before);
  // The usual one stands beside the real one.
  assert.equal(practiceFolder(), `${applicationData()} practice`);
});

test("the real folder is known under every name, and nothing in it changes", async t => {
  const home = disposable(t), made = (name: string) => { const folder = join(home, name); mkdirSync(join(folder, "ar3"), { recursive: true, mode: 0o700 }); return folder; };
  const real = made("AgentRelay"), accented = made("Agentrelay \u00e9".normalize("NFC"));
  const lower = join(home, "agentrelay"), other = join(home, basename(accented).normalize("NFD")), volume = join("/System/Volumes/Data", home);
  // What it is, the real folder, another name of it or of one around it, and what is asked for below that.
  const rows: [string, string, string, string[]][] = [
    ["letters", real, lower, []], ["letters, inside", real, join(home, "AGENTRELAY"), ["ar3", "deep", "er"]],
    ["second path", real, join(volume, "AgentRelay"), ["practice"]], ["second path, around", real, volume, []],
    ["Unicode form", accented, other, ["practice"]]
  ];
  const before = everything(home);
  // A drive that tells such names apart has no folder there, and only a Mac has the second path.
  const same = rows.filter(([, , alias]) => existsSync(alias));
  if (process.platform === "darwin") assert.equal(same.length, rows.length);
  for (const [what, own, alias, below] of same) await assert.rejects(openPractice(join(alias, ...below), own), /belongs to your real/, what);
  // Not there yet: the name decides, on every drive.
  const fresh = join(home, "Fresh \u00e9"), missing = [join(home, "fresh \u00e9"), join(home, "FRESH e\u0301", "practice"), fresh, join(fresh, "deep", "er")];
  if (process.platform === "darwin") missing.push(join(volume, "fresh \u00e9"));
  for (const path of missing) await assert.rejects(openPractice(path, fresh), /belongs to your real/, path);
  assert.deepEqual(everything(home), before);
  // Links on the way: into the real folder, and to a place that is not there.
  symlinkSync(join(real, "ar3"), join(home, "into"));
  symlinkSync(fresh, join(home, "nowhere"));
  await assert.rejects(openPractice(join(home, "into", "practice"), real), /belongs to your real/);
  for (const path of [join(home, "nowhere", "practice"), join(home, "nowhere", "a", "b")]) await assert.rejects(openPractice(path, fresh), /leads nowhere/);
  assert.deepEqual(everything(home), [...before, "into", "nowhere"].sort());
  // A name that only begins in the same way is another folder.
  assert.equal((await openPractice(join(home, "agentrelay practice"), real)).folder, join(home, "agentrelay practice"));
});

test("a folder that becomes another one after the first look gets no mark", async t => {
  const home = disposable(t), real = join(home, "real"), up = join(home, "up"), aside = join(home, "aside"), folder = join(up, "practice");
  mkdirSync(real);
  mkdirSync(up);
  const swap = () => { renameSync(up, aside); symlinkSync(real, up); }, back = () => { rmSync(up); renameSync(aside, up); };
  const { mkdirSync: make } = fs;
  t.after(() => { fs.mkdirSync = make; syncBuiltinESMExports(); });
  // It has looked once and searches a port now. Nothing else runs until this test waits.
  let opening = openPractice(folder, real);
  swap();
  await assert.rejects(opening, /belongs to your real/);
  assert.deepEqual([readdirSync(real), readdirSync(aside)], [[], []]);
  back();
  // Another folder under the same name, which is not the real one either.
  opening = openPractice(folder, real);
  renameSync(up, aside);
  mkdirSync(up);
  await assert.rejects(opening, /was changed meanwhile\. Nothing was written/);
  assert.deepEqual([readdirSync(up), readdirSync(aside)], [[], []]);
  rmdirSync(up);
  renameSync(aside, up);
  // At the last moment, when the folder itself is made: then there is an empty one, without a mark.
  fs.mkdirSync = ((...given: Parameters<typeof make>) => { swap(); return make(...given); }) as typeof make;
  syncBuiltinESMExports();
  await assert.rejects(openPractice(folder, real), /belongs to your real/);
  fs.mkdirSync = make;
  syncBuiltinESMExports();
  assert.deepEqual([everything(real), readdirSync(aside)], [["practice"], []]);
  rmdirSync(join(real, "practice"));
  back();
  // And later, when the name of the workspace is noted.
  const place = await openPractice(folder, real);
  swap();
  mkdirSync(join(real, "practice"));
  assert.throws(() => { place.room = room; }, /belongs to your real/);
  assert.deepEqual([everything(real), place.room], [["practice"], null]);
});

test("a link in the state is refused before anything is opened", async t => {
  const home = disposable(t), folder = join(home, "practice"), real = join(home, "real"), state = join(folder, "state");
  await openPractice(folder, real);
  mkdirSync(real);
  const database = join(real, "tasks.sqlite");
  new DatabaseSync(database).close();
  const bytes = readFileSync(database);
  const refused = async () => {
    const before = everything(home);
    await assert.rejects(startTry({ folder, assets: pageFolder(t), credentials: memoryCredentials().store, say() {} }).then(it => it.stop()), /has a link in it\. Nothing was opened/);
    assert.deepEqual([everything(home), readFileSync(database)], [before, bytes]);
  };
  symlinkSync(real, state);
  await refused();
  rmSync(state);
  mkdirSync(join(state, "deep"), { recursive: true, mode: 0o700 });
  for (const [make, at] of [[symlinkSync, join(state, "tasks.sqlite")], [linkSync, join(state, "tasks.sqlite")], [symlinkSync, join(state, "tasks.sqlite-wal")], [symlinkSync, join(state, "deep", "any")],
    // Whatever it is called: a Mac opens the first of these as the database.
    [linkSync, join(state, "TASKS.SQLITE")], [linkSync, join(state, "deep", "any")], [linkSync, join(folder, "notes")]] as const) {
    make(database, at);
    await refused();
    rmSync(at);
  }
});

test("a new folder gets a free port and keeps it, and a port that somebody else has is refused", async t => {
  const home = disposable(t), folder = join(home, "practice"), first = await openPractice(folder, join(home, "real"));
  assert.ok(first.port >= 1024 && ![4173, 4174, 4319].includes(first.port));
  first.room = room;
  const again = await openPractice(folder, join(home, "real"));
  assert.deepEqual([again.port, again.room], [first.port, room]);
  const other = createServer();
  t.after(() => { other.close(); });
  await new Promise<void>(done => { other.listen(first.port, "127.0.0.1", done); });
  await assert.rejects(openPractice(folder, join(home, "real")), new RegExp(`Another program uses port ${first.port}`));
  await new Promise(done => { other.close(done); });
  assert.equal((await openPractice(folder, join(home, "real"))).port, first.port);
  // A crash while the mark was written: the old one counts, and without one the folder is as good as empty.
  writeFileSync(join(folder, `${markName}.new`), "{");
  assert.equal((await openPractice(folder, join(home, "real"))).port, first.port);
  rmSync(join(folder, markName));
  await openPractice(folder, join(home, "real"));
  assert.deepEqual(readdirSync(folder), [markName]);
});

// The page at the machine, without a browser.
async function machine(it: Pick<Try, "origin" | "launch">) {
  const host = { origin: it.origin, port: Number(new URL(it.origin).port), launch: it.launch, stop: async () => {} };
  const session = await signIn(host);
  return {
    async ask<K extends RemoteDo>(body: RemoteAsk<K>) {
      const reply = await call(host, paths.remote, json(body, session.write));
      assert.equal(reply.status, 200, reply.text);
      return (reply.json() as { answer: RemoteAnswer<K> }).answer;
    },
    async read() { return (await call(host, paths.remote, { headers: session.read })).json() as RemoteAccess; }
  };
}

test("it starts the practice workspace and the real relay on loopback alone, and a stop leaves nothing", async t => {
  const folder = join(disposable(t), "practice"), assets = pageFolder(t), vault = memoryCredentials(), said: string[] = [];
  const hosts: unknown[] = [], { listen } = Server.prototype;
  t.mock.method(Server.prototype, "listen", function (this: Server, ...given: unknown[]) {
    const [first, second] = given as [{ path?: string; host?: string } | string | number, unknown];
    hosts.push(typeof first === "object" ? first.path ? "socket" : first.host : typeof first === "string" ? "socket" : second);
    return (listen as (...args: unknown[]) => Server).apply(this, given);
  });
  const options = { folder, assets, credentials: vault.store, say: (text: string) => { said.push(text); } };
  let it = await startTry(options);
  t.after(() => it.stop());
  // Until access was turned on nobody asked the store, and no relay runs, because it has no name to know.
  assert.deepEqual([it.link(), it.relayRuns, vault.kept.size, existsSync(join(folder, "state", "tasks.sqlite"))], ["none", false, 0, true]);
  let page = await machine(it);
  assert.deepEqual(await page.ask({ do: "set_up", addresses: { page: it.page, relayAddress: it.relayAddress, way: "alone" } }), { ok: true });
  assert.deepEqual(await page.ask({ do: "on" }), { ok: true });
  await until(() => it.link() === "connected", "the link");
  const port = Number(new URL(it.page).port), pid = it.relayPid!;
  const { workspace } = await page.read();
  // It is the real relay with its own policy, for this one workspace.
  const reply = await fetch(`http://localhost:${port}/`), text = await reply.text();
  assert.match(reply.headers.get("content-security-policy")!, new RegExp(`connect-src ws://localhost:${port}; .*frame-ancestors 'none'`));
  assert.ok(text.includes(workspace!) && alive(pid) && pid !== process.pid);
  assert.deepEqual([...new Set(hosts)].sort(), ["127.0.0.1", "::1", "socket"]);
  // This process only looked at the second address. The relay holds it, so nobody else can answer there.
  assert.equal(hosts.filter(host => host === "::1").length, 1);
  assert.deepEqual(JSON.parse(readFileSync(join(folder, markName), "utf8")), { practice: 1, port, room: workspace });

  if (second6) {
    assert.equal(await isFree(port, "::1"), false);
    // Whichever of the two a browser asks, it is the relay.
    const { status, body } = await new Promise<{ status?: number; body: string }>((done, failed) => {
      get({ host: "::1", port, headers: { Host: `localhost:${port}` } }, reply => {
        let body = "";
        reply.setEncoding("utf8").on("data", chunk => { body += chunk; }).once("end", () => done({ status: reply.statusCode, body }));
      }).once("error", failed);
    });
    assert.deepEqual([status, body], [200, text]);
  }

  // Ctrl+C reaches it too, and it waits for the goodbyes of the service.
  process.kill(pid, "SIGINT");
  await new Promise(done => setTimeout(done, 300));
  assert.deepEqual([alive(pid), it.link()], [true, "connected"]);
  await it.relayOff();
  assert.equal(alive(pid), false);
  await until(() => it.link() === "waiting", "the loss of the link");
  // It stays off until the operator wants it again.
  await new Promise(done => setTimeout(done, 1_000));
  assert.deepEqual([it.relayRuns, await isFree(port)], [false, true]);
  await it.relayOn();
  await until(() => it.link() === "connected", "the link again");
  const second = it.relayPid!;
  await it.stop();
  const left = alive(second);
  // A relay that is left would keep this test running.
  if (left) process.kill(second, "SIGKILL");
  assert.deepEqual([left, await isFree(port), it.stop() === it.stop()], [false, true, true]);
  await assert.rejects(fetch(it.origin));
  // Once stopped, nothing starts again.
  const how = await it.relayOn(), wrong = it.relayPid;
  if (wrong) process.kill(wrong, "SIGKILL");
  assert.deepEqual([how, wrong], ["failed", null]);

  // The same folder again: access comes back by itself, under the same address.
  it = await startTry(options);
  assert.equal(it.page, `http://localhost:${port}`);
  await until(() => it.link() === "connected", "the link after the restart");
  page = await machine(it);
  // Other keys have another name, and the relay is started for that one.
  assert.deepEqual(await page.ask({ do: "start_over" }), { ok: true });
  assert.deepEqual(await page.ask({ do: "on" }), { ok: true });
  const { workspace: next } = await page.read();
  assert.ok(next && next !== workspace);
  await until(() => fetch(`http://localhost:${port}/`).then(async reply => (await reply.text()).includes(next), () => false), "the relay with the new name");
  await it.stop();
  assert.deepEqual(said, []);
  // The store was only asked for entries of this practice workspace.
  assert.ok([...vault.kept.keys()].every(name => /^(remote\.(key|room|access)|browser)\./.test(name)));
});

test("the made-up agents take work, wait for approvals and do it, and nobody else is in there", async t => {
  const it = await startTry({ folder: join(disposable(t), "practice"), assets: pageFolder(t), credentials: memoryCredentials().store, say() {} });
  t.after(() => it.stop());
  const view = it.view;
  await until(() => view().approvals.length === 2 && view().tasks.some(task => task.phase === "running"), "the made-up work");
  assert.deepEqual(view().agents.map(({ name, role }) => [name, role]).sort(), [["Harbour lead", "orchestrator"], ["Lamp keeper", "builder"]]);
  assert.deepEqual([view().clients, view().machines.map(({ name }) => name), view().tasks.length], [[], ["Practice computer"], 4]);
  assert.equal(view().runsFrom, undefined);
});

test("a port that is taken meanwhile and a relay that dies are told, and the service goes on", async t => {
  const said: string[] = [], it = await startTry({ folder: join(disposable(t), "practice"), assets: pageFolder(t), credentials: memoryCredentials().store, say: text => { said.push(text); } });
  t.after(() => it.stop());
  const page = await machine(it), port = Number(new URL(it.page).port);
  const other = createServer(socket => socket.destroy());
  t.after(() => { other.close(); });
  await new Promise<void>(done => { other.listen(port, "127.0.0.1", done); });
  await page.ask({ do: "set_up", addresses: { page: it.page, relayAddress: it.relayAddress, way: "alone" } });
  await page.ask({ do: "on" });
  await until(() => said.length, "the word about the port");
  assert.deepEqual([said.splice(0), it.relayRuns], [["The practice relay did not start. The system said EADDRINUSE."], false]);
  await new Promise(done => { other.close(done); });
  await it.relayOn();
  await until(() => it.link() === "connected", "the link");
  process.kill(it.relayPid!, "SIGKILL");
  await until(() => said.length, "the word about the end");
  assert.deepEqual([said, it.relayRuns, (await page.read()).open], [["The practice relay has ended."], false, true]);
});

test("the second address in use is told and no relay stays, and a folder that cannot be written is told once", { skip: !second6 && "This computer has no second address for localhost" }, async t => {
  const said: string[] = [], folder = join(disposable(t), "practice"), it = await startTry({ folder, assets: pageFolder(t), credentials: memoryCredentials().store, say: text => { said.push(text); } });
  t.after(() => it.stop());
  const page = await machine(it), port = Number(new URL(it.page).port), other = createServer(socket => socket.destroy());
  t.after(() => { other.close(); });
  await new Promise<void>(done => { other.listen(port, "::1", done); });
  // In the way of the next mark.
  const draft = join(folder, `${markName}.new`);
  mkdirSync(draft);
  await page.ask({ do: "set_up", addresses: { page: it.page, relayAddress: it.relayAddress, way: "alone" } });
  await page.ask({ do: "on" });
  await until(() => said.length, "the word about the folder");
  await new Promise(done => setTimeout(done, 800));
  assert.deepEqual([said.splice(0), it.relayRuns], [["The practice folder could not be written, so the relay cannot start."], false]);
  rmdirSync(draft);
  await until(() => said.length, "the word about the port");
  assert.deepEqual([said.splice(0), it.relayRuns, await isFree(port)], [[`The practice relay did not start. Another program uses port ${port} at the second address of localhost, ::1.`], false, true]);
  assert.deepEqual([await it.relayOn(), said.splice(0).length], ["failed", 1]);
  await new Promise(done => { other.close(done); });
  assert.equal(await it.relayOn(), "on");
  await until(() => it.link() === "connected", "the link");
  assert.deepEqual(said, []);
});

// A workspace as the joined service leaves it, with a browser that was really enrolled. In a process of
// its own, because its kit lets no program start.
function joinedWorkspace(t: TestContext, stateDirectory: string) {
  const place = disposable(t), secrets = join(place, "secrets.json");
  mkdirSync(stateDirectory, { recursive: true, mode: 0o700 });
  const { status, stderr } = spawnSync(process.execPath, [...noStore(), join(import.meta.dirname, "ar11-joined-child.js"), "make", stateDirectory, secrets], { env: { HOME: place, PATH: "" }, encoding: "utf8", timeout: 60_000 });
  assert.equal(status, 0, stderr);
  return JSON.parse(readFileSync(secrets, "utf8")) as [string, string][];
}

test("even in one store without a label, the entries of a real workspace and of linked computers stay as they are, whatever the practice does", async t => {
  const home = disposable(t), folder = join(home, "practice"), place = await openPractice(folder, join(home, "real"));
  const real = joinedWorkspace(t, join(home, "real"));
  // The secret of a linked computer, the password, and what else the program keeps.
  const id = real[0]![0].split(".")[2]!, secret = (n: number) => n.toString(16).padStart(64, "0");
  real.push([`peer.${id}.${"a".repeat(32)}`, secret(1)], [`peer.${"b".repeat(32)}.${"c".repeat(32)}`, secret(2)], [`remote.pass.${id}.1`, secret(3)], [`remote.access.${id}.2`, secret(4)], ["identity", secret(5)]);
  const mine = joinedWorkspace(t, place.stateDirectory);
  // Its kit knows one address only. The browser was added for that one, so it cannot be let back in
  // here, but it can be removed with its entry.
  const db = new DatabaseSync(join(place.stateDirectory, "tasks.sqlite"));
  db.prepare("UPDATE dash_remote_self SET page = ?, relayAddress = ?").run(`http://localhost:${place.port}`, `ws://localhost:${place.port}`);
  db.close();
  const vault = memoryCredentials(Object.fromEntries([...real, ...mine])), asked = new Set<string>();
  const credentials = Object.fromEntries(Object.entries(vault.store).map(([what, run]) => [what, (...given: [string, string]) => {
    if (given.length) asked.add(given[0]);
    return (run as (...given: unknown[]) => unknown)(...given);
  }])) as unknown as typeof vault.store;
  const names = new Set(real.map(([name]) => name)), untouched = (after: string) => assert.deepEqual([...vault.kept].filter(([name]) => names.has(name)), real, after);
  const options = { folder, assets: pageFolder(t), credentials, say() {} };
  let it = await startTry(options);
  t.after(() => it.stop());
  let page = await machine(it);
  await until(() => it.link() === "connected", "the link");
  const now = () => page.read(), [phone] = (await now()).browsers;
  assert.ok(phone);
  const done: string[] = [];
  async function act<K extends RemoteDo>(body: RemoteAsk<K>) {
    const answer = await page.ask(body);
    assert.ok(answer.ok, `${body.do} ${JSON.stringify(answer)}`);
    untouched(body.do);
    done.push(body.do);
    return answer as RemoteAnswer<K> & { ok: true };
  }
  const madeUpWords = "seven lanterns over the quiet harbour";
  untouched("start");
  await act({ do: "set_password", password: madeUpWords });
  const { enrolment } = await act({ do: "enrol", replaces: null }) as { enrolment: string };
  await act({ do: "enrol_cancel", enrolment });
  await act({ do: "off" });
  await act({ do: "on" });
  await act({ do: "revoke" });
  await act({ do: "let_back_in", epoch: (await now()).epoch, browsers: [] });
  await act({ do: "remove", browser: phone.id });
  await act({ do: "remove_password" });
  // To another address of this computer, and back.
  const other = `localhost:${place.port === 65_535 ? 65_534 : place.port + 1}`;
  await act({ do: "change_addresses", addresses: { page: `http://${other}`, relayAddress: `ws://${other}`, way: "alone" } });
  await act({ do: "change_addresses", addresses: { page: it.page, relayAddress: it.relayAddress, way: "alone" } });
  await act({ do: "start_over" });
  await act({ do: "on" });
  await act({ do: "delete_old" });
  await it.stop();
  untouched("stop");
  it = await startTry(options);
  page = await machine(it);
  await until(() => it.link() === "connected", "the link after the restart");
  untouched("restart");
  await act({ do: "off" });
  await it.stop();
  untouched("the end");
  // It did not even ask for one of them, and it did delete entries of its own.
  assert.deepEqual([...asked].filter(name => names.has(name)), []);
  assert.ok(asked.size > 5 && mine.some(([name]) => !vault.kept.has(name)), done.join());
});

// A practice that had remote access on with a password, and is stopped. foreign: what else lies in the same store.
async function practised(t: TestContext, vault: ReturnType<typeof memoryCredentials>, name = "practice") {
  const home = disposable(t), real = join(home, "AgentRelay"), folder = join(home, name);
  mkdirSync(real, { mode: 0o700 });
  writeFileSync(join(real, "tasks.sqlite"), "the real one");
  const it = await startTry({ folder, assets: pageFolder(t), credentials: vault.store, say() {} });
  t.after(() => it.stop());
  const page = await machine(it);
  const madeUpWords = "seven lanterns over the quiet harbour";
  for (const body of [{ do: "set_up", addresses: { page: it.page, relayAddress: it.relayAddress, way: "alone" } }, { do: "on" }, { do: "set_password", password: madeUpWords }] as RemoteAsk<RemoteDo>[]) {
    assert.ok((await page.ask(body)).ok, body.do);
  }
  return { home, real, folder, it };
}
function removing(vault: ReturnType<typeof memoryCredentials>, real: string, answer: () => boolean = () => true) {
  const said: string[] = [], seen = { asked: 0 };
  return { said, seen, options: { credentials: vault.store, real, say: (text: string) => { said.push(text); }, sure: async () => { seen.asked++; return answer(); } } };
}
const noted = (folder: string) => (JSON.parse(readFileSync(join(folder, entriesName), "utf8")) as string[]).sort();

test("the removal takes the practice and exactly its entries, asks once, and not while the practice runs", async t => {
  const id = "d".repeat(32), foreign: Record<string, string> = Object.fromEntries([`peer.${id}.${"a".repeat(32)}`, `remote.key.${id}.1`, `remote.access.${id}.1`, `browser.${id}.${"b".repeat(32)}`, "identity"].map((name, n) => [name, `${n}`.repeat(64)]));
  const vault = memoryCredentials(foreign), other = await practised(t, vault, "another practice");
  const kept = Object.fromEntries(vault.kept), { real, folder, it } = await practised(t, vault);
  const mine = [...vault.kept.keys()].filter(name => !(name in kept)).sort(), everythingNow = () => [everything(folder), [...vault.kept], everything(real)];
  assert.ok(mine.length >= 4, mine.join());
  assert.deepEqual(noted(folder), mine);

  const early = removing(vault, real);
  await assert.rejects(removePractice(folder, early.options), /This practice is running/);
  assert.equal(early.seen.asked, 0);
  await it.stop();
  const before = everythingNow(), no = removing(vault, real, () => false);
  assert.equal(await removePractice(folder, no.options), false);
  assert.deepEqual([everythingNow(), no.said.at(-1)], [before, "Nothing was removed."]);

  // While the question stands, no start gets the folder.
  const yes = removing(vault, real);
  let refused: unknown;
  const { sure } = yes.options;
  yes.options.sure = async () => {
    refused = await startTry({ folder, assets: pageFolder(t), credentials: vault.store, say() {} }).then(early => early.stop(), error => error);
    return sure();
  };
  assert.equal(await removePractice(folder, yes.options), true);
  assert.match(String(refused), /already running in another terminal/);
  assert.equal(yes.seen.asked, 1);
  assert.ok(yes.said[0]!.includes(folder) && mine.every(name => yes.said[0]!.includes(`  ${name}\n`) || yes.said[0]!.endsWith(name)), yes.said[0]);
  assert.deepEqual(Object.fromEntries(vault.kept), kept);
  assert.equal(existsSync(folder), false);
  assert.equal(readFileSync(join(real, "tasks.sqlite"), "utf8"), "the real one");
  assert.ok(existsSync(join(other.folder, markName)));

  const again = removing(vault, real);
  assert.equal(await removePractice(folder, again.options), true);
  assert.deepEqual([again.said, again.seen.asked], [[`There is no practice in ${folder}. Nothing is left to remove.`], 0]);
  assert.deepEqual(Object.fromEntries(vault.kept), kept);
});

test("the removal refuses what it cannot show as its own, and goes on where it was stopped", async t => {
  const own = `remote.key.${"d".repeat(32)}.1`, vault = memoryCredentials({ [own]: "1".repeat(64) });
  const { home, real, folder, it } = await practised(t, vault);
  await it.stop();
  const before = [...vault.kept], names = readFileSync(join(folder, entriesName), "utf8"), whole = everything(folder);
  const refuses = async (path: string, why: RegExp, answer?: () => boolean) => {
    const { options, seen } = removing(vault, real, answer);
    await assert.rejects(removePractice(path, options), why);
    assert.deepEqual([...vault.kept], before);
    assert.equal(readFileSync(join(real, "tasks.sqlite"), "utf8"), "the real one");
    assert.equal(seen.asked, answer ? 1 : 0);
  };
  // The real folder, also as a link to it, one without the mark, and one with a link in it.
  await refuses(real, /belongs to your real AgentRelay/);
  await refuses(home, /belongs to your real AgentRelay/);
  symlinkSync(folder, join(home, "link"));
  await refuses(join(home, "link"), /must not be a link/);
  renameSync(join(folder, markName), join(home, "mark"));
  await refuses(folder, /no practice workspace/);
  renameSync(join(home, "mark"), join(folder, markName));
  symlinkSync(real, join(folder, "state", "more"));
  await refuses(folder, /has a link in it/);
  rmSync(join(folder, "state", "more"));
  // A file in place of a folder.
  await refuses(join(real, "tasks.sqlite"), /belongs to your real/);
  writeFileSync(join(home, "file"), "");
  await refuses(join(home, "file"), /^Error: This is a file\. The practice folder has to be a folder\.$/);
  // A name of something else in the list.
  writeFileSync(join(folder, entriesName), JSON.stringify([...JSON.parse(names) as string[], own]));
  await refuses(folder, /not of this practice\. Nothing was removed/);
  writeFileSync(join(folder, entriesName), names);
  // Without its database nobody can say whose the names are.
  const database = join(folder, "state", "tasks.sqlite");
  renameSync(database, join(home, "database"));
  await refuses(folder, /database of this practice cannot be read/);
  renameSync(join(home, "database"), database);
  // Another folder at its place while the question stands: a link, and one that looks the same.
  const away = join(home, "away");
  await refuses(folder, /must not be a link/, () => { renameSync(folder, away); symlinkSync(real, folder); return true; });
  rmSync(folder);
  renameSync(away, folder);
  // The lock of that attempt is still in there. After the end of its process it does not count.
  const lock = join(folder, "state", "dashboard-host.lock");
  rmSync(lock);
  await refuses(folder, /changed meanwhile/, () => { renameSync(folder, away); cpSync(away, folder, { recursive: true }); return true; });
  rmSync(folder, { recursive: true });
  renameSync(away, folder);
  rmSync(lock);
  assert.deepEqual(everything(folder), whole);

  // The store refuses after the first one. The folder keeps the names of the rest.
  let first = true;
  const store = { ...vault.store, delete: async (name: string) => { if (!first) throw Error("locked"); first = false; await vault.store.delete(name); } };
  const stuck = removing(vault, real);
  assert.equal(await removePractice(folder, { ...stuck.options, credentials: store }), false);
  assert.match(stuck.said.at(-1)!, /did not delete .* Try it again\./);
  assert.equal(noted(folder).length, before.length - 2);
  writeFileSync(join(folder, "my notes.txt"), "mine");
  const last = removing(vault, real);
  assert.equal(await removePractice(folder, last.options), true);
  assert.match(last.said[0]!, /not of the practice, so they stay.*\n {2}"my notes\.txt"/);
  assert.deepEqual([everything(folder), [...vault.kept.keys()]], [["my notes.txt"], [own]]);
});

// Addresses of a relay somewhere else. Nobody is asked for them: every name that this process looks up is
// written down and not found, so no connection leaves this computer.
const elsewhere = { page: "https://agents.example.com", relayAddress: "wss://agents.example.com", way: "alone" } as const;
function noNames(t: TestContext) {
  const asked: string[] = [], { lookup } = dns;
  t.after(() => { dns.lookup = lookup; syncBuiltinESMExports(); });
  dns.lookup = ((name: string, ...rest: unknown[]) => {
    // A number is no question to anybody. A listener asks for its own that way.
    if (isIP(name)) return (lookup as (...given: unknown[]) => unknown)(name, ...rest);
    asked.push(name);
    const done = rest.at(-1) as (error: Error) => void;
    process.nextTick(() => done(Object.assign(Error("Not in this test"), { code: "ENOTFOUND" })));
  }) as unknown as typeof lookup;
  syncBuiltinESMExports();
  return asked;
}
// What "localhost" and the loopback addresses look like when somebody types them, each with a right one beside it.
const ofThisComputer = ["localhost", "localhost:50123", "agents.localhost", "127.0.0.1", "127.0.0.1:8443", "[::1]", "[::1]:8443"].flatMap(name => [
  ...["http", "https"].map(scheme => [{ ...elsewhere, page: `${scheme}://${name}` }, "address"] as const),
  ...["ws", "wss"].map(scheme => [{ ...elsewhere, relayAddress: `${scheme}://${name}` }, "relay"] as const)
]);

test("without a relay of its own it starts no program and no listener but the service, and takes only addresses of another computer", async t => {
  const asked = noNames(t), folder = join(disposable(t), "practice"), vault = memoryCredentials(), hosts: unknown[] = [], ports: unknown[] = [];
  // A port that somebody else has is no trouble, because no relay needs it.
  const { port } = await openPractice(folder, join(folder, "..", "real")), other = createServer();
  t.after(() => { other.close(); });
  await new Promise<void>(done => { other.listen(port, "127.0.0.1", done); });
  const { listen } = Server.prototype, programs: unknown[] = [], fork = child.fork, start = child.spawn;
  t.after(() => { Object.assign(child, { fork, spawn: start }); syncBuiltinESMExports(); });
  Object.assign(child, { fork: (...given: unknown[]) => { programs.push(given[0]); return (fork as (...rest: unknown[]) => unknown)(...given); },
    spawn: (...given: unknown[]) => { programs.push(given[0]); return (start as (...rest: unknown[]) => unknown)(...given); } });
  syncBuiltinESMExports();
  t.mock.method(Server.prototype, "listen", function (this: Server, ...given: unknown[]) {
    const [first, second] = given as [{ path?: string; host?: string; port?: number } | string | number, unknown];
    const socket = typeof first === "string" || (typeof first === "object" && first.path !== undefined);
    hosts.push(socket ? "socket" : typeof first === "object" ? first.host : second);
    if (!socket) this.once("listening", () => ports.push((this.address() as AddressInfo).port));
    return (listen as (...args: unknown[]) => Server).apply(this, given);
  });
  const options = { folder, assets: pageFolder(t), credentials: vault.store };
  let it = await startWithoutRelay(options);
  t.after(() => it.stop());
  let page = await machine(it);
  // The form hears of no exception, and the service makes none.
  assert.equal("localAddresses" in await page.read(), false);
  for (const [addresses, why] of ofThisComputer) assert.deepEqual(await page.ask({ do: "set_up", addresses }), { ok: false, why }, JSON.stringify(addresses));
  assert.deepEqual([(await page.read()).addresses, vault.kept.size, asked], [null, 0, []]);
  assert.deepEqual(await page.ask({ do: "set_up", addresses: elsewhere }), { ok: true });
  for (const [addresses, why] of ofThisComputer) assert.deepEqual(await page.ask({ do: "change_addresses", addresses }), { ok: false, why }, JSON.stringify(addresses));
  assert.deepEqual([(await page.read()).addresses, asked], [elsewhere, []]);
  // Turned on, it looks for that relay and for nothing else.
  assert.deepEqual(await page.ask({ do: "on" }), { ok: true });
  await until(() => asked.length && it.link() === "waiting", "the search for the relay");
  // Longer than the starter of a relay looks for a workspace.
  await new Promise(done => setTimeout(done, 600));
  await it.stop();
  await assert.rejects(fetch(it.origin));
  assert.equal(it.stop(), it.stop());
  // Access comes back by itself, as in the program.
  asked.length = 0;
  it = await startWithoutRelay(options);
  page = await machine(it);
  await until(() => asked.length, "the search after the restart");
  assert.deepEqual((await page.read()).addresses, elsewhere);
  await it.stop();
  assert.deepEqual([[...new Set(asked)], programs], [["agents.example.com"], []]);
  assert.deepEqual([[...new Set(hosts)].sort(), hosts.filter(host => host !== "socket").length, ports.includes(port)], [["127.0.0.1", "socket"], 2, false]);
});

test("addresses at localhost from a try with the practice relay open nothing without it, and can be changed", async t => {
  const asked = noNames(t), vault = memoryCredentials(), { folder, it: before } = await practised(t, vault), { page: old } = before, events: string[] = [];
  await before.stop();
  const it = await startWithoutRelay({ folder, assets: pageFolder(t), credentials: vault.store, log: ({ event }) => { events.push(event); } });
  t.after(() => it.stop());
  const page = await machine(it), now = await page.read();
  assert.deepEqual([now.addresses?.page, now.mode, now.open, now.link, events], [old, "on", false, "bad_address", ["badAddress"]]);
  assert.deepEqual(await page.ask({ do: "change_addresses", addresses: elsewhere }), { ok: true });
  assert.deepEqual(await page.ask({ do: "let_back_in", epoch: (await page.read()).epoch, browsers: [] }), { ok: true });
  await until(() => asked.length, "the search for the new relay");
  assert.deepEqual([...new Set(asked)], ["agents.example.com"]);
});

test("the removal takes everything of a practice without a relay of its own, from the first start on", async t => {
  noNames(t);
  const kept = { [`remote.key.${"d".repeat(32)}.1`]: "1".repeat(64) }, vault = memoryCredentials(kept), home = disposable(t), real = join(home, "AgentRelay"), folder = join(home, "practice");
  const it = await startWithoutRelay({ folder, assets: pageFolder(t), credentials: vault.store });
  t.after(() => it.stop());
  const page = await machine(it), madeUpWords = "seven lanterns over the quiet harbour";
  for (const body of [{ do: "set_up", addresses: elsewhere }, { do: "on" }, { do: "set_password", password: madeUpWords }] as RemoteAsk<RemoteDo>[]) assert.ok((await page.ask(body)).ok, body.do);
  await assert.rejects(removePractice(folder, removing(vault, real).options), /This practice is running/);
  await it.stop();
  const mine = [...vault.kept.keys()].filter(name => !(name in kept)).sort(), { options, said, seen } = removing(vault, real);
  assert.ok(mine.length >= 4, mine.join());
  assert.deepEqual(noted(folder), mine);
  assert.equal(await removePractice(folder, options), true);
  assert.deepEqual([existsSync(folder), Object.fromEntries(vault.kept), seen.asked], [false, kept, 1]);
  assert.ok(mine.every(name => said[0]!.includes(`  ${name}`)), said[0]);
});

test("relay off says that a relay somewhere else goes on, when the settings were changed to one", async t => {
  const asked = noNames(t), said: string[] = [], it = await startTry({ folder: join(disposable(t), "practice"), assets: pageFolder(t), credentials: memoryCredentials().store, say: text => { said.push(text); } });
  t.after(() => it.stop());
  const page = await machine(it), off = "The practice relay is off.";
  assert.equal(await it.relayOff(), off);
  for (const body of [{ do: "set_up", addresses: { page: it.page, relayAddress: it.relayAddress, way: "alone" } }, { do: "on" }] as RemoteAsk<RemoteDo>[]) assert.ok((await page.ask(body)).ok, body.do);
  await it.relayOn();
  await until(() => it.link() === "connected", "the link");
  assert.equal(await it.relayOff(), off);
  await it.relayOn();
  assert.ok((await page.ask({ do: "change_addresses", addresses: elsewhere })).ok);
  // That ended access, so nobody gets in anywhere.
  await until(() => it.link() === "none", "the end of access");
  assert.deepEqual([await it.relayOff(), said], [off, []]);
  assert.ok((await page.ask({ do: "let_back_in", epoch: (await page.read()).epoch, browsers: [] })).ok);
  // Also without the word, once, although it is looked for again and again.
  await until(() => asked.length > 1 && said.length, "the second search for the other relay");
  assert.deepEqual(said, ['Remote access uses the relay at “agents.example.com” now. "relay off" does not end that.']);
  assert.equal(await it.relayOff(), `${off} But this workspace can still be reached through the relay at “agents.example.com”.\nTo end that, choose "Turn off" in the settings for remote access, or stop this with Ctrl+C.`);
  assert.ok((await page.ask({ do: "off" })).ok);
  await until(() => it.link() === "none", "the end of access");
  assert.equal(await it.relayOff(), off);
});

test("a practice with a page or a relay somewhere else gets no usual start, before anything of it runs, and can be removed", async t => {
  const asked = noNames(t), vault = memoryCredentials(), home = disposable(t), real = join(home, "AgentRelay"), folder = join(home, "practice"), assets = pageFolder(t), calls: string[] = [];
  const it = await startWithoutRelay({ folder, assets, credentials: vault.store });
  t.after(() => it.stop());
  const page = await machine(it);
  for (const body of [{ do: "set_up", addresses: elsewhere }, { do: "on" }] as RemoteAsk<RemoteDo>[]) assert.ok((await page.ask(body)).ok, body.do);
  await it.stop();
  const credentials = Object.fromEntries(Object.entries(vault.store).map(([what, run]) => [what, (...given: unknown[]) => { calls.push(what); return (run as (...rest: unknown[]) => unknown)(...given); }])) as unknown as typeof vault.store;
  let listeners = 0;
  const { listen } = Server.prototype;
  t.mock.method(Server.prototype, "listen", function (this: Server, ...given: unknown[]) { listeners++; return (listen as (...args: unknown[]) => Server).apply(this, given); });
  const refused = async (what: string) => {
    asked.length = 0;
    const before = everything(folder);
    await assert.rejects(startTry({ folder, assets, credentials, say() {} }).then(early => early.stop()), /^Error: This practice was set up with a relay somewhere else\. Start it with the word own-relay\./, what);
    // The time that a connection would have needed.
    await new Promise(done => setTimeout(done, 300));
    assert.deepEqual([asked, calls, listeners, everything(folder)], [[], [], 0, before], what);
  };
  await refused("both");
  // One of the two is enough, and it does not count whether access is on.
  const here = "localhost:50123", store = (what: string, ...values: string[]) => { const db = new DatabaseSync(join(folder, "state", "tasks.sqlite")); try { db.prepare(`UPDATE dash_remote_self SET ${what}`).run(...values); } finally { db.close(); } };
  store("page = ?, mode = 'off'", `http://${here}`);
  await refused("the relay");
  store("page = ?, relayAddress = ?", elsewhere.page, `ws://${here}`);
  await refused("the page");

  // What the removal cannot reach stands before the question, with each host once.
  const no = removing(vault, real, () => false), stays = async (relay: string) => {
    store("page = ?, relayAddress = ?", elsewhere.page, relay);
    no.said.length = 0;
    assert.equal(await removePractice(folder, no.options), false);
    return no.said[0]!.split("It cannot remove these. Do that yourself:\n")[1];
  };
  const passkey = "  The passkey for “agents.example.com” on your phone, or wherever you saved it.\n", still = "If it runs, it goes on, and it still knows the id of this\n  workspace until you change or remove it there.";
  assert.equal(await stays("wss://relay.example.com:8443"), `${passkey}  What you run at “agents.example.com” and at “relay.example.com:8443”. ${still}`);
  assert.equal(await stays(elsewhere.relayAddress), `${passkey}  What you run at “agents.example.com”. ${still}`);
  const yes = removing(vault, real);
  assert.equal(await removePractice(folder, yes.options), true);
  assert.deepEqual([existsSync(folder), vault.kept.size, yes.said.at(-1)], [false, 0, `These are not touched either:\n${passkey}  What you run at “agents.example.com”. ${still}`]);
});

// Every call of one function of node:fs goes through this until the test ends or undo is called.
function through<K extends "rmSync" | "rmdirSync" | "linkSync">(t: TestContext, name: K, before: (path: string) => void) {
  const usual = fs[name] as (...rest: unknown[]) => unknown, undo = () => { Object.assign(fs, { [name]: usual }); syncBuiltinESMExports(); };
  t.after(undo);
  Object.assign(fs, { [name]: (...rest: unknown[]) => { before(String(rest[name === "linkSync" ? 1 : 0])); return usual(...rest); } });
  syncBuiltinESMExports();
  return undo;
}
// As a copy that keeps the permissions.
function copied(folder: string, to: string) {
  cpSync(folder, to, { recursive: true });
  for (const place of [to, join(to, "state")]) chmodSync(place, 0o700);
}
const lockOf = (folder: string) => join(folder, "state", "dashboard-host.lock");

test("the removal works after a crash, and says what is true when a lock is left", async t => {
  const vault = memoryCredentials(), { real, folder, it } = await practised(t, vault), state = join(folder, "state"), database = join(state, "tasks.sqlite");
  await it.stop();
  // Killed in the middle of a write to its database and of placing its lock, with its socket there.
  const crash = `import { linkSync, writeFileSync } from "node:fs";
    import { createServer } from "node:net";
    import { DatabaseSync } from "node:sqlite";
    const lock = ${JSON.stringify(lockOf(folder))}, draft = lock + "." + crypto.randomUUID();
    createServer().listen(${JSON.stringify(join(state, "tasks.sock"))}, () => {
      writeFileSync(draft, JSON.stringify({ pid: process.pid, id: "a" }), { mode: 0o600 });
      linkSync(draft, lock);
      const db = new DatabaseSync(${JSON.stringify(database)});
      db.exec("PRAGMA journal_mode=TRUNCATE; PRAGMA cache_size=1; BEGIN IMMEDIATE; CREATE TABLE more (text)");
      for (let i = 0; i < 200; i++) db.prepare("INSERT INTO more VALUES (?)").run("x".repeat(4000));
      process.kill(process.pid, "SIGKILL");
    });`;
  const { signal, stderr } = spawnSync(process.execPath, [...noStore(), "--input-type=module", "-e", crash], { env: { HOME: real, PATH: "" }, encoding: "utf8", timeout: 20_000 });
  assert.equal(signal, "SIGKILL", stderr);
  assert.throws(() => { const db = new DatabaseSync(database, { readOnly: true }); try { db.prepare("SELECT machine FROM dash_device_self").get(); } finally { db.close(); } });
  assert.equal(fs.statSync(lockOf(folder)).nlink, 2);

  // The number in the lock belongs to a program that runs, here this one.
  const left = readFileSync(lockOf(folder), "utf8"), before = [...vault.kept];
  const locked = async (file: string, more: RegExp) => {
    const { options, seen } = removing(vault, real);
    await assert.rejects(removePractice(folder, options), (error: Error) => {
      assert.match(error.message, /^This folder is locked, but no practice answers in it\. Nothing was removed\./);
      assert.match(error.message, more);
      assert.ok(error.message.includes(`Then delete\n  ${file}\nand start this again.`), error.message);
      return true;
    });
    assert.deepEqual([seen.asked, [...vault.kept]], [0, before]);
  };
  writeFileSync(lockOf(folder), JSON.stringify({ pid: process.pid, id: "a" }));
  await locked(lockOf(folder), new RegExp(`It names process ${process.pid}, and that number can belong to another program by now\\.`));
  // Also one that was left while an old lock was replaced.
  writeFileSync(lockOf(folder), left);
  const takeover = join(state, "dashboard-host.takeover");
  writeFileSync(takeover, left);
  await locked(`${lockOf(folder)}\n  ${takeover}`, /If it is not, the lock is left from a crash\. Then/);
  rmSync(takeover);

  const { options, said } = removing(vault, real);
  assert.equal(await removePractice(folder, options), true, said.join());
  assert.deepEqual([existsSync(folder), vault.kept.size], [false, 0]);
  // Two names for anything else are a link, also for a lock whose other name is somewhere else.
  const other = await openPractice(folder, real);
  mkdirSync(other.stateDirectory, { mode: 0o700 });
  writeFileSync(join(real, "dashboard-host.lock"), left);
  linkSync(join(real, "dashboard-host.lock"), lockOf(folder));
  await assert.rejects(removePractice(folder, removing(vault, real).options), /has a link in it: "dashboard-host\.lock"\. .* Nothing was removed\.$/);
});

test("the removal knows its entries under the lock only, and a start in another terminal gets no folder that is going", async t => {
  const vault = memoryCredentials(), { real, folder, it } = await practised(t, vault), secret = "1".repeat(64);
  await it.stop();
  const names = noted(folder), id = names[0]!.split(".")[2]!, late = [`remote.key.${id}.77`, `remote.key.${id}.78`];
  const note = (name: string) => { vault.kept.set(name, secret); writeFileSync(join(folder, entriesName), JSON.stringify([...noted(folder), name])); };
  // The practice notes one more just before it ends, and the removal gets the lock then.
  const undo = through(t, "linkSync", to => { if (to === lockOf(folder) && !vault.kept.has(late[0]!)) note(late[0]!); });
  const first = removing(vault, real, () => { note(late[1]!); return true; });
  await assert.rejects(removePractice(folder, first.options), /entries of this practice changed while the question stood\. Nothing was removed\.$/);
  undo();
  assert.ok(first.said[0]!.includes(late[0]!), first.said[0]);
  assert.equal(vault.kept.size, names.length + 2);
  assert.equal(await removePractice(folder, removing(vault, real).options), true);
  assert.deepEqual([existsSync(folder), vault.kept.size], [false, 0]);

  // A first start that failed left no state.
  await openPractice(folder, real);
  assert.equal(await removePractice(folder, removing(vault, real, () => false).options), false);
  assert.deepEqual(readdirSync(folder), [markName]);
  const { options } = removing(vault, real);
  let refused: unknown;
  assert.equal(await removePractice(folder, { ...options, sure: async () => {
    refused = await startTry({ folder, assets: pageFolder(t), credentials: vault.store, say() {} }).then(early => early.stop(), error => error);
    return true;
  } }), true);
  assert.match(String(refused), /already running in another terminal/);
  assert.deepEqual([existsSync(folder), vault.kept.size], [false, 0]);

  // A start that comes after the lock has gone and before the mark has. It stays a practice.
  await openPractice(folder, real);
  const { stateDirectory } = await openPractice(folder, real), again = through(t, "rmSync", path => {
    if (path === join(folder, markName)) { mkdirSync(stateDirectory, { mode: 0o700 }); writeFileSync(lockOf(folder), "{}"); }
  });
  await assert.rejects(removePractice(folder, removing(vault, real).options), /was started again in another terminal while it was removed.*not completely removed/);
  again();
  assert.deepEqual(everything(folder), [originName, markName, "state", join("state", "dashboard-host.lock")]);
});

test("the removal of a copy of the folder leaves the entries of the original, and a folder that was moved is no copy", async t => {
  const vault = memoryCredentials(), { home, real, folder, it } = await practised(t, vault), copy = join(home, "copy"), before = [...vault.kept.keys()];
  await it.stop();
  copied(folder, copy);
  const { options, seen } = removing(vault, real);
  const refused = () => assert.rejects(removePractice(copy, options), /is a copy of a practice folder.*Nothing was removed\.$/);
  await refused();
  // Without that file nobody can tell.
  rmSync(join(copy, originName));
  await refused();
  assert.deepEqual([seen.asked, [...vault.kept.keys()], existsSync(copy)], [0, before, true]);
  const moved = join(home, "moved");
  renameSync(folder, moved);
  assert.equal(await removePractice(moved, options), true);
  assert.deepEqual([existsSync(moved), vault.kept.size], [false, 0]);
  // A copy made before remote access was ever on has the id already, so it must be told apart too.
  const early = join(home, "early");
  const later = await startTry({ folder: early, assets: pageFolder(t), credentials: vault.store, say() {} });
  t.after(() => later.stop());
  assert.ok(existsSync(join(early, originName)));
});

test("what is not of the practice stays wherever it is, is named, and is no trouble the next time", async t => {
  const vault = memoryCredentials(), { real, folder, it } = await practised(t, vault), state = join(folder, "state");
  await it.stop();
  mkdirSync(join(state, "mine", "deep"), { recursive: true });
  for (const file of [join(state, "mine", "deep", "a.txt"), join(state, "launch.txt"), join(folder, "b\u009b\u202e.txt")]) writeFileSync(file, "mine");
  const { options, said } = removing(vault, real, () => { for (const place of [folder, state]) writeFileSync(join(place, ".DS_Store"), "Finder"); return true; });
  assert.equal(await removePractice(folder, options), true);
  const lines = (text: string) => text.split("\n").filter(line => line.startsWith('  "')).sort();
  const mine = ['  "b\\u{9b}\\u{202e}.txt"', '  "state/launch.txt"', '  "state/mine"'];
  assert.deepEqual([lines(said[0]!), lines(said[1]!)], [mine, ['  ".DS_Store"', ...mine, '  "state/.DS_Store"'].sort()]);
  assert.match(said[2]!, /^The practice is removed\.\n/);
  const stays = [".DS_Store", "b\u009b\u202e.txt", "state", "state/.DS_Store", "state/launch.txt", "state/mine", "state/mine/deep", "state/mine/deep/a.txt"];
  assert.deepEqual([everything(folder), vault.kept.size], [stays, 0]);
  const again = removing(vault, real);
  assert.equal(await removePractice(folder, again.options), true);
  assert.deepEqual([again.said, again.seen.asked], [[`There is no practice in ${folder}. Nothing is left to remove. The folder itself stays, with all that is in it.`], 0]);
  assert.deepEqual(everything(folder), stays);
});

test("wherever the removal of the files stops, the next one finishes it, because the mark goes last", async t => {
  const vault = memoryCredentials(), { home, real, folder, it } = await practised(t, vault), entries = [...vault.kept], order: string[] = [];
  await it.stop();
  let steps = 0;
  for (let stop = 1; ; stop++) {
    // The same practice in a folder of its own.
    const round = join(home, `round ${stop}`);
    copied(folder, round);
    writeFileSync(join(round, originName), JSON.stringify(String(fs.statSync(round, { bigint: true }).ino)));
    vault.kept.clear();
    for (const [name, value] of entries) vault.kept.set(name, value);
    let count = 0;
    const step = (path: string) => {
      // Not the lock: that of a process that has ended does not count, but this process goes on.
      if (!path.startsWith(round) || path.startsWith(lockOf(round))) return;
      if (++count === stop) throw Object.assign(Error("made up"), { code: "EIO" });
      order.push(path);
    };
    const undo = [through(t, "rmSync", step), through(t, "rmdirSync", step)], { options, said } = removing(vault, real);
    const ended = await removePractice(round, options).catch((error: Error) => error);
    for (const back of undo.reverse()) back();
    if (ended === true && !existsSync(round)) break;
    steps++;
    if (ended === true) {
      // Only the empty folder is left.
      assert.deepEqual([readdirSync(round), said[1]], [[], "The folder could not be deleted. Nothing of the practice is in it, so you can delete it by hand."]);
      order.length = 0;
      continue;
    }
    assert.match(String(ended instanceof Error ? ended.message : said.at(-1)), /^Something in the folder could not be .*\(EIO\)\. \d of its \d entries .* are deleted already\. .*it goes on\.$/);
    assert.equal(await removePractice(round, removing(vault, real).options), true, `step ${stop}`);
    assert.deepEqual([existsSync(round), vault.kept.size], [false, 0], `step ${stop}`);
    order.length = 0;
  }
  assert.ok(steps > entries.length + 5, `${steps}`);
  // Only the folder itself goes after it.
  const last = join(home, `round ${steps + 1}`);
  assert.deepEqual(order.slice(-2), [join(last, markName), last]);
});

test("the removal tells what has gone already when something comes between, and writes nothing into another folder", async t => {
  const vault = memoryCredentials(), { home, real, folder, it } = await practised(t, vault), all = vault.kept.size, link = join(folder, "state", "more"), away = join(home, "away");
  await it.stop();
  const early = removing(vault, real, () => { symlinkSync(real, link); return true; });
  await assert.rejects(removePractice(folder, early.options), /has a link in it: "more"\..* Nothing was removed\.$/);
  assert.equal(vault.kept.size, all);
  rmSync(link);
  // While the store works on the first entry.
  const during = (happens: () => void) => removePractice(folder, { ...removing(vault, real).options, credentials: { ...vault.store, delete: async name => { await vault.store.delete(name); happens(); } } });
  await assert.rejects(during(() => symlinkSync(real, link)), (error: Error) => {
    assert.match(error.message, new RegExp(`has a link in it.* 1 of its ${all} entries in the credential store are deleted already\\. Start this again when that is put right, and it goes on\\.$`));
    assert.doesNotMatch(error.message, /Nothing was/);
    return true;
  });
  rmSync(link);
  writeFileSync(join(real, entriesName), "theirs");
  await assert.rejects(during(() => { renameSync(folder, away); symlinkSync(real, folder); }), /must not be a link\. 1 of its \d entries/);
  assert.equal(readFileSync(join(real, entriesName), "utf8"), "theirs");
  rmSync(folder);
  renameSync(away, folder);
  rmSync(lockOf(folder));
  // A list that cannot be read is no reason to guess.
  const names = readFileSync(join(folder, entriesName));
  writeFileSync(join(folder, entriesName), "[");
  await assert.rejects(removePractice(folder, removing(vault, real).options), /^Error: entries\.json in this folder is damaged.*Nothing was removed\.$/);
  writeFileSync(join(folder, entriesName), names);
  assert.equal(await removePractice(folder, removing(vault, real).options), true);
  assert.deepEqual([existsSync(folder), vault.kept.size], [false, 0]);
});

test("an entry gets its name into the folder before it exists, and without that it is not made", async t => {
  const home = disposable(t), folder = join(home, "practice"), place = await openPractice(folder, join(home, "real")), vault = memoryCredentials();
  const store = place.noting({ ...vault.store, set: async (name, secret) => { assert.deepEqual(noted(folder), [name]); await vault.store.set(name, secret); } });
  await store.set("remote.key.a.1", "1".repeat(64));
  vault.state.broken = true;
  await assert.rejects(store.delete("remote.key.a.1"));
  assert.deepEqual(noted(folder), ["remote.key.a.1"]);
  vault.state.broken = false;
  await store.delete("remote.key.a.1");
  assert.deepEqual([noted(folder), vault.kept.size], [[], 0]);
  chmodSync(folder, 0o500);
  t.after(() => chmodSync(folder, 0o700));
  await assert.rejects(store.set("remote.key.a.2", "1".repeat(64)));
  assert.equal(vault.kept.size, 0);
});

// The command as somebody types it. It thinks that it has a terminal, and the stand-in for the store
// ends it with 9 as soon as the program of the store is asked for.
const terminal = `data:text/javascript,${encodeURIComponent('Object.defineProperty(process.stdout, "isTTY", { value: true })')}`;
// Nothing cleans up when the test process is killed, and the command goes on without its input. So in
// a test it ends with the process that started it, and its relay with it.
const tied = ["--import", `data:text/javascript,${encodeURIComponent(`if (process.argv[1]?.endsWith("main.js")) setInterval(() => { if (process.ppid !== ${process.pid}) process.exit(1); }, 250).unref();`)}`];
function command(t: TestContext, args: string[], preloads = [...noStore(), "--import", terminal], change = (_root: string) => {}) {
  const root = disposable(t), home = join(root, "home");
  mkdirSync(home);
  // The build, with a page beside it.
  for (const name of ["src", "dashboard", "relay", "try"]) cpSync(join("dist", name), join(root, "dist", name), { recursive: true });
  cpSync(pageFolder(t), join(root, "dashboard", "dist"), { recursive: true });
  symlinkSync(installedPackages(), join(root, "node_modules"));
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  change(root);
  const child = spawn(process.execPath, [...tied, ...preloads, join(root, "dist", "try", "main.js"), ...args], { cwd: root, env: { HOME: home, PATH: "", PRACTICE_MARKER: "1" }, stdio: ["pipe", "pipe", "pipe"] });
  cleanupChild(t, child);
  let out = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { out += chunk; });
  return { root, home, child, out: () => out, ended: once(child, "exit").then(([code]) => code as number | null) };
}
// As after an earlier try, so the relay starts at once.
async function earlier(t: TestContext) {
  const home = disposable(t), folder = join(home, "practice"), place = await openPractice(folder, join(home, "real"));
  place.room = room;
  return { folder, port: place.port };
}
const answers = (port: number) => fetch(`http://127.0.0.1:${port}/health`).then(reply => reply.ok, () => false);

test("the command prints what the operator needs and no secret, takes its words, and Ctrl+C ends all of it", async t => {
  const { folder, port } = await earlier(t), run = command(t, ["--folder", folder]);
  await until(() => run.out().includes("Stop with Ctrl+C."), "the text of the command");
  await until(() => answers(port), "the relay");
  const text = run.out();
  assert.ok(text.includes(`http://localhost:${port}`) && text.includes(`ws://localhost:${port}`) && /http:\/\/127\.0\.0\.1:\d+\/#launch=[\w-]{43}\n/.test(text), text);
  // Nothing long but the sign-in link and the folder.
  assert.deepEqual(text.replace(/#launch=[\w-]{43}/, "").replaceAll(folder, "").match(/[\w-]{32,}/g), null);
  run.child.stdin.write("relay off\n");
  await until(() => run.out().includes("The practice relay is off."), "the end of the relay");
  assert.equal(await answers(port), false);
  run.child.stdin.write("relay on\n");
  await until(() => run.out().includes("The practice relay is on."), "the relay again");
  assert.equal(await answers(port), true);
  run.child.kill("SIGINT");
  assert.equal(await within(run.ended, "the end of the command", 15_000), 0, run.out());
  assert.match(run.out(), /Stopped\. Nothing of the try is running\.\n$/);
  assert.deepEqual([await answers(port), await isFree(port)], [false, true]);
  // Nothing was written into the home folder but by a try without --folder.
  assert.deepEqual(readdirSync(run.home), []);
});

// Loaded by the command and by the relay that it starts: where each listens, and what it was given.
const watching = (file: string) => ["--import", `data:text/javascript,${encodeURIComponent(`
  import { appendFileSync } from "node:fs";
  import { Server } from "node:net";
  const note = what => appendFileSync(${JSON.stringify(file)}, JSON.stringify({ pid: process.pid, ...what }) + "\\n");
  note({ given: Object.keys(process.env) });
  const { listen } = Server.prototype;
  Server.prototype.listen = function (at, host, ...rest) {
    note({ at: typeof at === "string" || at?.path ? "socket" : at?.host ?? (typeof host === "string" ? host : "every address") });
    return listen.call(this, at, host, ...rest);
  };`)}`];

test("both programs listen on this computer alone, the relay gets no variable, and a closed terminal ends all of it", async t => {
  const { folder, port } = await earlier(t), file = join(disposable(t), "seen"), run = command(t, ["--folder", folder], [...noStore(), "--import", terminal, ...watching(file)]);
  await until(() => run.out().includes("Stop with Ctrl+C."), "the text of the command");
  assert.equal(await answers(port), true);
  const seen = readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line) as { pid: number; at?: string; given?: string[] });
  const [own, relay] = [seen.filter(({ pid }) => pid === run.child.pid), seen.filter(({ pid }) => pid !== run.child.pid)];
  assert.equal(new Set(relay.map(({ pid }) => pid)).size, 1);
  assert.deepEqual([...new Set(seen.flatMap(({ at }) => at ?? []))].sort(), ["127.0.0.1", "::1", "socket"]);
  assert.deepEqual(relay.flatMap(({ at }) => at ?? []), ["127.0.0.1", "::1"]);
  assert.ok(own.find(({ given }) => given)!.given!.includes("PRACTICE_MARKER"));
  // The system adds one of its own on a Mac.
  assert.deepEqual(relay.find(({ given }) => given)!.given!.filter(name => !name.startsWith("__CF") && !name.startsWith("NODE_CHANNEL")), []);
  run.child.kill("SIGHUP");
  assert.equal(await within(run.ended, "the end of the command", 15_000), 0, run.out());
  assert.match(run.out(), /Stopped\. Nothing of the try is running\.\n$/);
  assert.deepEqual([await answers(port), await isFree(port)], [false, true]);
});

test("the command with the word own-relay starts one program, names no address of its own, and keeps to the folder and the store of the practice", async t => {
  const { folder, port } = await earlier(t), place = disposable(t), file = join(place, "seen"), calls = join(place, "calls");
  const run = command(t, ["own-relay", "--folder", folder], [...noStore(`?log=${encodeURIComponent(calls)}`), "--import", terminal, ...watching(file)]);
  await until(() => run.out().includes("Stop with Ctrl+C."), "the text of the command");
  const text = run.out(), launch = /http:\/\/127\.0\.0\.1:\d+\/#launch=[\w-]{43}/.exec(text)![0];
  assert.match(text, /Neither localhost nor a number such as 127\.0\.0\.1 is taken\./);
  assert.doesNotMatch(text, /relay off|\/\/localhost/);
  for (const word of ["relay off", "relay on"]) {
    const before = run.out().length;
    run.child.stdin.write(`${word}\n`);
    await until(() => run.out().slice(before).includes("The relay is not a part of this program."), word);
  }
  run.child.stdin.write("link\nhelp\n");
  await until(() => /Open this link once:\n {2}http:\/\/127\.0\.0\.1:\d+\/#launch=[\w-]{43}\nI know: link\. Stop with Ctrl\+C\.\n/.test(run.out()), "the new link");
  // Only a Mac has a store that this command can use. The stand-in keeps nothing, so nothing is set up.
  if (process.platform === "darwin") {
    const page = await machine({ origin: new URL(launch).origin, launch: () => /.*#launch=[\w-]{43}(?=\nI know)/.exec(run.out())![0].trim() });
    assert.equal((await page.ask({ do: "set_up", addresses: { ...elsewhere, page: "https://localhost" } })).ok, false);
    assert.equal(existsSync(calls), false);
    await page.ask({ do: "set_up", addresses: elsewhere });
    const names = readFileSync(calls, "utf8").trim().split("\n").map(line => JSON.parse(line) as string[]).filter(call => call.includes("-s")).map(call => call[call.indexOf("-s") + 1]);
    assert.deepEqual([...new Set(names)], ["agentrelay.devices.check-practice"]);
  }
  const seen = readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line) as { pid: number; at?: string });
  assert.deepEqual([...new Set(seen.map(({ pid }) => pid))], [run.child.pid]);
  assert.deepEqual([...new Set(seen.flatMap(({ at }) => at ?? []))].sort(), ["127.0.0.1", "socket"]);
  assert.equal(await isFree(port), true);
  run.child.kill("SIGINT");
  assert.equal(await within(run.ended, "the end of the command", 15_000), 0, run.out());
  assert.match(run.out(), /Stopped\. Nothing of the try is running\.\n$/);
  assert.deepEqual(readdirSync(run.home), []);
});

test("the command says in words that stored addresses cannot be used, and what to do", async t => {
  const { folder, it } = await practised(t, memoryCredentials());
  await it.stop();
  const run = command(t, ["own-relay", "--folder", folder]);
  await until(() => run.out().includes("Stop with Ctrl+C."), "the text of the command");
  assert.match(run.out(), /The stored addresses cannot be used in this mode, so remote access stays closed\.\nChoose "Change addresses" in the settings.*\n.*the word remove, to begin again\./);
  assert.doesNotMatch(run.out(), /badAddress/);
  run.child.kill("SIGINT");
  assert.equal(await within(run.ended, "the end of the command", 15_000), 0, run.out());
});

test("the word own-relay opens no real workspace and stands alone", async t => {
  const usual = command(t, ["own-relay", "--folder", "home/AgentRelay"], undefined, root => { mkdirSync(join(root, "home", "AgentRelay"), { mode: 0o700 }); new DatabaseSync(join(root, "home", "AgentRelay", "tasks.sqlite")).close(); });
  assert.equal(await within(usual.ended, "the end of the command", 15_000), 1);
  assert.match(usual.out(), /no practice workspace\. Nothing was changed/);
  // The real folder of that home, new or not.
  const own = applicationData(process.platform, {}, usual.home), real = command(t, ["own-relay", "--folder", join("home", relative(usual.home, own))]);
  assert.equal(await within(real.ended, "the end of the command", 15_000), 1);
  assert.match(real.out(), /belongs to your real AgentRelay/);
  assert.deepEqual(readdirSync(real.home), []);
  // No address and no other label on the command line, and no two words.
  for (const args of [["own-relay", "remove"], ["remove", "own-relay"], ["own-relay", "wss://agents.example.com"], ["own-relay", "--relay", "wss://agents.example.com"], ["own-relay", "--label", "a"], ["own"]]) {
    const run = command(t, args);
    assert.equal(await within(run.ended, "the end of the command", 15_000), 1, args.join(" "));
    assert.match(run.out(), /^Usage: node dist\/try\/main\.js \[own-relay \| remove\]/);
    assert.deepEqual(readdirSync(run.home), []);
  }
});

// In place of the relay: it never answers and does not hear that it should stop. When the test process
// is gone it ends, because no cleanup comes then.
function silent(t: TestContext) {
  const file = join(disposable(t), "pid");
  let known = 0;
  const pid = () => known ||= existsSync(file) ? Number(readFileSync(file, "utf8")) : 0;
  t.after(() => { if (pid() && alive(pid())) process.kill(pid(), "SIGKILL"); });
  const text = `import { writeFileSync } from "node:fs";
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => {});
    process.on("message", () => {});
    setInterval(() => { try { process.kill(${process.pid}, 0); } catch { process.exit(); } }, 250);
    writeFileSync(${JSON.stringify(file)}, String(process.pid));`;
  return { pid, text, change: (root: string) => writeFileSync(join(root, "dist", "try", "relay.js"), text) };
}

test("a relay that never answers ends the start after a time, and Ctrl+C ends it at once", async t => {
  const one = silent(t), two = silent(t), usual = [...noStore(), "--import", terminal];
  const waits = command(t, ["--folder", (await earlier(t)).folder], usual, one.change), stopped = command(t, ["--folder", (await earlier(t)).folder], usual, two.change);
  await until(() => one.pid() && two.pid(), "both relays");
  const begun = Date.now();
  stopped.child.kill("SIGINT");
  assert.equal(await within(stopped.ended, "the end after Ctrl+C", 15_000), 0, stopped.out());
  // Not after the time for the answer, which is longer.
  assert.ok(Date.now() - begun < 9_500, `${Date.now() - begun}`);
  assert.match(stopped.out(), /Stopped\. Nothing of the try is running\.\n$/);
  assert.equal(await within(waits.ended, "the end of the start", 25_000), 1, waits.out());
  assert.match(waits.out(), /The practice relay did not start\. It gave no answer\.\n$/);
  assert.deepEqual([alive(one.pid()), alive(two.pid())], [false, false]);
});

test("the store is asked under the name of the practice, and a second command on the folder is told what it is", { skip: process.platform !== "darwin" && "Only a Mac has a store that this command can use" }, async t => {
  const folder = join(disposable(t), "practice"), file = join(disposable(t), "calls");
  const run = command(t, ["--folder", folder], [...noStore(`?log=${encodeURIComponent(file)}`), "--import", terminal]);
  await until(() => run.out().includes("Stop with Ctrl+C."), "the text of the command");
  const launch = /http:\/\/127\.0\.0\.1:\d+\/#launch=[\w-]{43}/.exec(run.out())![0], page = await machine({ origin: new URL(launch).origin, launch: () => launch });
  const place = `localhost:${JSON.parse(readFileSync(join(folder, markName), "utf8")).port}`;
  await page.ask({ do: "set_up", addresses: { page: `http://${place}`, relayAddress: `ws://${place}`, way: "alone" } });
  // The stand-in keeps nothing, so this cannot go well.
  assert.equal((await page.ask({ do: "on" })).ok, false);
  const names = readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line) as string[]).filter(call => call.includes("-s")).map(call => call[call.indexOf("-s") + 1]);
  assert.ok(names.length);
  assert.deepEqual([...new Set(names)], ["agentrelay.devices.check-practice"]);
  // No relay runs yet, so the port is free and only the workspace is taken.
  const again = command(t, ["--folder", folder]);
  assert.equal(await within(again.ended, "the end of the second command", 15_000), 1);
  assert.equal(again.out(), "This try is already running in another terminal. Use it there, or stop it there first.\n");
});

test("the command with the word remove asks once, takes only yes, and names each entry to the store of the practice", { skip: process.platform !== "darwin" && "Only a Mac has a store that this command can use" }, async t => {
  const { folder, it } = await practised(t, memoryCredentials()), file = join(disposable(t), "calls"), args = ["remove", "--folder", folder];
  await it.stop();
  const names = noted(folder), before = everything(folder);
  const answer = async (text: string) => {
    const run = command(t, args, [...noStore(`?log=${encodeURIComponent(file)}`), "--import", terminal]);
    await until(() => run.out().includes("Type yes to remove it."), "the question");
    if (text) run.child.stdin.write(text); else run.child.stdin.end();
    return [await within(run.ended, "the end of the command", 15_000), run.out()] as const;
  };
  for (const text of ["\n", "y\n", "no\n", ""]) {
    const [code, out] = await answer(text);
    assert.equal(code, 1);
    assert.match(out, /Nothing was removed\.\n$/);
  }
  assert.deepEqual([everything(folder), existsSync(file)], [before, false]);
  const [code, out] = await answer("yes\n");
  assert.equal(code, 0, out);
  assert.match(out, /The practice is removed\.\nA passkey for “localhost” is not touched\. Remove it where you saved it\.\n$/);
  assert.equal(existsSync(folder), false);
  const calls = readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line) as string[]);
  assert.deepEqual(calls.sort(), names.map(name => ["/usr/bin/security", "delete-generic-password", "-a", name, "-s", "agentrelay.devices.check-practice"]));
  const again = command(t, args);
  assert.equal(await within(again.ended, "the end of the command", 15_000), 0);
  assert.match(again.out(), /^There is no practice in .*\. Nothing is left to remove\.\n/);
});

test("the relay ends within a time, also with connections that are open, however it is told", async t => {
  const place = disposable(t), pages = pageFolder(t), script = join(place, "parent.mjs"), boundMs = 5_000;
  const relays = { real: fileURLToPath(new URL("../try/relay.js", import.meta.url)), deaf: join(place, "deaf.mjs") }, deaf = silent(t);
  writeFileSync(relays.deaf, deaf.text);
  // What starts the relay. It ends when its input does.
  writeFileSync(script, `import { fork } from "node:child_process";
    const [relay, folder, port] = process.argv.slice(2);
    const child = fork(relay, [], { env: {}, execArgv: [], stdio: ["ignore", "ignore", "ignore", "ipc"] });
    child.once("message", said => console.log(JSON.stringify(said)));
    child.send({ name: "localhost:" + port, room: ${JSON.stringify(room)}, folder, port: Number(port) });
    console.log(child.pid);
    process.stdin.resume().once("end", () => process.exit(0));`);
  async function start(relay: string) {
    const server = createServer();
    await new Promise<void>(done => { server.listen(0, "127.0.0.1", done); });
    const { port } = server.address() as AddressInfo;
    await new Promise(done => { server.close(done); });
    const parent = spawn(process.execPath, [script, relay, pages, String(port)], { env: {}, stdio: ["pipe", "pipe", "inherit"] });
    let out = "", pid = 0;
    t.after(() => { if (pid && alive(pid)) process.kill(pid, "SIGKILL"); });
    cleanupChild(t, parent);
    parent.stdout.on("data", chunk => { out += chunk; pid ||= Number(/^(\d+)\n/.exec(out)?.[1] ?? 0); });
    await until(() => pid, "the relay process");
    return { port, parent, pid, out: () => out };
  }
  async function endsIn(pid: number) {
    const begun = Date.now();
    while (alive(pid) && Date.now() - begun < boundMs) await new Promise(done => setTimeout(done, 25));
    return !alive(pid);
  }
  for (const how of ["SIGTERM", "the parent ends", "the parent is killed"]) {
    const { port, parent, pid, out } = await start(relays.real);
    await until(() => out().includes("listening"), `the relay, ${how}`);
    for (const host of second6 ? ["127.0.0.1", "::1"] : ["127.0.0.1"]) {
      // Silent, half of a request, and an answer that nobody reads.
      for (const text of ["", "GET / HT", `GET / HTTP/1.1\r\nHost: localhost:${port}\r\n\r\n`]) {
        const socket = connect(port, host).on("error", () => {});
        t.after(() => { socket.destroy(); });
        await within(once(socket, "connect"), "a connection");
        socket.pause();
        if (text) socket.write(text);
      }
    }
    await new Promise(done => setTimeout(done, 200));
    if (how === "SIGTERM") process.kill(pid, "SIGTERM");
    else if (how === "the parent ends") parent.stdin.end();
    else parent.kill("SIGKILL");
    assert.equal(await endsIn(pid), true, how);
  }
  // One that does not hear it is found out by the same measure.
  const { pid } = await start(relays.deaf);
  await until(() => deaf.pid(), "the deaf one");
  process.kill(pid, "SIGTERM");
  assert.equal(await endsIn(pid), false);
});

test("the relay ends also when the command is killed", async t => {
  const { folder, port } = await earlier(t), run = command(t, ["--folder", folder]);
  await until(() => answers(port), "the relay");
  run.child.kill("SIGKILL");
  await run.ended;
  await until(async () => await isFree(port), "the end of the relay");
});

test("without a terminal, with a wrong option or on a real workspace the command does nothing", async t => {
  const none = command(t, [], noStore());
  assert.equal(await within(none.ended, "the end of the command", 15_000), 1);
  assert.match(none.out(), /Run this in a terminal/);
  const asks = command(t, ["remove"], [...noStore()]);
  assert.equal(await within(asks.ended, "the end of the command", 15_000), 1);
  assert.equal(asks.out(), "Run this in a terminal. It asks there before it removes anything.\n");
  const wrong = command(t, ["--lan", "127.0.0.1"]);
  assert.equal(await within(wrong.ended, "the end of the command", 15_000), 1);
  assert.match(wrong.out(), /^Usage: node dist\/try\/main\.js/);
  const real = disposable(t);
  new DatabaseSync(join(real, "tasks.sqlite")).close();
  const run = command(t, ["--folder", real]);
  assert.equal(await within(run.ended, "the end of the command", 15_000), 1);
  assert.match(run.out(), /no practice workspace\. Nothing was changed/);
  for (const { home } of [none, asks, wrong, run]) assert.deepEqual(readdirSync(home), []);
});

test("nothing that ships names the starter, and only the starter turns remote access on", () => {
  const read = (file: string) => readFileSync(resolve(file), "utf8");
  const listed = (folder: string) => readdirSync(folder, { recursive: true, encoding: "utf8" }).filter(file => /\.([cm]?[jt]sx?|json|sh|ps1|toml)$/.test(file) && !/(^|[\\/])(node_modules|dist)[\\/]/.test(file)).map(file => join(folder, file));
  // The package has no list of files and no program, so what is started is what its scripts name. None of
  // them names this folder, and neither does the one image that is built from here.
  const pack = JSON.parse(read("package.json")) as Record<string, unknown> & { scripts: Record<string, string> };
  assert.deepEqual([pack.private, ...["files", "bin", "main", "exports"].map(name => pack[name])], [true, undefined, undefined, undefined, undefined]);
  assert.ok(Object.values(pack.scripts).length > 5 && Object.values(pack.scripts).every(line => !/\btry\b/.test(line)));
  assert.doesNotMatch(read(join("relay", "Dockerfile")), /\btry\//);
  assert.deepEqual(readdirSync("try").sort(), ["main.ts", "practice.ts", "relay.ts", "start.ts"]);
  const shipped = ["src", join("dashboard", "src"), join("relay", "src"), "plugins", "scripts"].flatMap(listed);
  assert.ok(shipped.length > 150);
  // However it is written: in an import, or as a path to a program.
  assert.deepEqual(shipped.filter(file => /["'`/]try\/|["'`]try["'`]/.test(read(file))), []);
  // Who gives the assembly its option, who lets a page at localhost be the remote one, and who takes
  // the real store.
  const all = [...shipped, ...listed("try")], page = listed(join("dashboard", "src"));
  const naming = (what: RegExp, files = all) => files.filter(file => what.test(read(file).replace(/^\s*\/\/.*$/gm, "")));
  const start = join("try", "start.ts"), remote = join("src", "dashboard", "remote"), assembly = join("src", "dashboard", "assembly.ts");
  assert.deepEqual(naming(/\bassemble\(/), [assembly, join("src", "dashboard.ts"), start].sort());
  // On the side of the service. The page calls its own request to the route of remote access by the same word,
  // and that request can turn access on, but only where the assembly was given the option. That the shipped
  // program has no such route and answers 404 is proven in ar11-link-closed.test.ts, by "the shipped program
  // runs in every way without remote access".
  assert.deepEqual(naming(/\bremoteAccess\b/, all.filter(file => !page.includes(file))), [assembly, start]);
  // That can never be the option: no file of the page reaches one outside the dashboard, however it is
  // named. One test compares the rules of the preview with those of the service.
  const outside = page.flatMap(file => [...read(file).matchAll(/["'`](\.{1,2}\/[^"'`]*)["'`]/g)].map(([, to]) => join(file, "..", to!)).filter(to => !to.startsWith(join("dashboard", "/"))).map(to => [file, to]));
  assert.deepEqual(outside, [[join("dashboard", "src", "preview", "rules.test.ts"), join("src", "task-policy")]]);
  // Nor under another name: whatever is no path is a package of the dashboard or a part of Node, and its
  // configuration gives no name to a folder. Every package is a version from the registry.
  const board = (name: string) => read(join("dashboard", name)), own = JSON.parse(board("package.json")) as Record<string, unknown> & { dependencies: Record<string, string>; devDependencies: Record<string, string> };
  const packages = { ...own.dependencies, ...own.devDependencies };
  const bare = page.flatMap(file => [...read(file).matchAll(/(?:\bfrom|\bimport|\b(?:import|require)\()\s*["']([^."'\s][^"'\s<>(){};,]*)["']/g)].map(([, name]) => name!));
  assert.ok(bare.length > 100);
  assert.deepEqual([...new Set(bare)].filter(name => !name.startsWith("node:") && !Object.keys(packages).some(known => name === known || name.startsWith(`${known}/`))), []);
  assert.deepEqual(Object.values(packages).filter(version => !/^\d+\.\d+\.\d+$/.test(version)), []);
  assert.deepEqual(Object.keys(own).sort(), ["dependencies", "devDependencies", "engines", "name", "private", "scripts", "type", "version"]);
  assert.deepEqual(readdirSync("dashboard").filter(name => /^(vite|vitest|tsconfig|jsconfig)\b/.test(name)).sort(), ["tsconfig.json", "vite.config.ts"]);
  const { compilerOptions, ...others } = JSON.parse(board("tsconfig.json")) as { compilerOptions: Record<string, unknown> };
  assert.deepEqual(others, { include: ["src", "e2e", "*.ts"] });
  assert.deepEqual(Object.keys(compilerOptions).sort(), ["jsx", "module", "moduleResolution", "noEmit", "noUncheckedIndexedAccess", "skipLibCheck", "strict", "target", "types"]);
  const vite = board("vite.config.ts").replace(/^\s*\/\/.*$/gm, "");
  assert.deepEqual(vite.match(/^import .*$/gm), ['import { defineConfig } from "vitest/config";', 'import react from "@vitejs/plugin-react";', 'import tailwindcss from "@tailwindcss/vite";']);
  assert.deepEqual([vite.match(/^  \w+/gm), vite.match(/plugins: .*/g)], [["  plugins", "  server", "  test"], ["plugins: [react(), tailwindcss()],"]]);
  assert.doesNotMatch(vite, /alias|resolve|\.\.\//);
  assert.deepEqual(naming(/\blocalPage\b/), [join(remote, "join.ts"), join(remote, "state.ts"), start]);
  assert.deepEqual(naming(/\blocalPage: true\b/), [start]);
  // The page hears of it as localAddresses, which is made from localPage in one place. The first two are the
  // service, the others the contract, what the page keeps, its form and the test of the form.
  const web = join("dashboard", "src"), settings = join(web, "features", "settings");
  assert.deepEqual(naming(/\blocalAddresses\b/).sort(), [join(remote, "join.ts"), join(remote, "local.ts"), join(web, "live", "contracts", "remote.ts"), join(web, "shared", "remote-access.ts"),
    join(settings, "remote-forms.tsx"), join(settings, "remote-access.test.tsx")].sort());
  // Nor put together from parts. Without what stands between them the parts are the name again, whether they are added,
  // joined or set into a text. For parts that lie apart, a page file needs a name that is known only when it runs. The type
  // of the answer allows that nowhere but where it is taken for something else, and these are the files that do so.
  const parts = page.filter(file => /localaddresses/i.test(read(file).replace(/^\s*\/\/.*$/gm, "").replace(/[^A-Za-z]/g, "")));
  assert.deepEqual(parts.sort(), naming(/\blocalAddresses\b/, page).sort());
  const written = page.filter(file => !/\.(test|test-support)\.tsx?$/.test(file));
  assert.deepEqual(naming(/\bas (?:unknown as )?\(?(?:Record<string|any\b|never\b|\{ \[|keyof)|[:<,] ?any\b(?!\])|\(keyof /, written).sort(), [join(web, "live", "contracts", "wire.ts"), join(web, "live", "remote", "account.ts"),
    join(web, "shared", "plain-text.ts"), join(web, "shared", "remote-access.ts"), join(web, "shared", "remote-view.ts")].sort());
  assert.deepEqual(read(join(remote, "join.ts")).match(/localAddresses\b.*/g), ["localAddresses: localPage }),"]);
  assert.deepEqual(listed("try").filter(file => /platformCredentialStore/.test(read(file))), [join("try", "main.ts")]);
  assert.deepEqual(read(join("try", "main.ts")).match(/platformCredentialStore\(.*?\)/g), ['platformCredentialStore({ label: "practice" })']);
  // No listener for other computers, no search for them and no program of a client.
  assert.doesNotMatch(listed("try").map(read).join("\n"), /\bpairing\b|\bdiscover\b|\bcodex\b|0\.0\.0\.0|--lan/);
  assert.deepEqual(read(join("try", "relay.ts")).match(/.*\.listen\(.*/g), ['  door.listen(port, "::1", done);', '    await relay.listen(port, "127.0.0.1");']);
});
