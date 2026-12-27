// Approved folders and the question to the operator (AR7, slice 2), against the disk and the store.
import assert from "node:assert/strict";
import { chmodSync, linkSync, mkdirSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { askLimits, askRefusals, noRoomWords, shortPath, shownPath, transferNotices, transferRefusals } from "../dashboard/src/shared/transfer.js";
import { refusal } from "../src/dashboard/transfer/contract.js";
import { createGate, gateLimits, tooFast } from "../src/dashboard/transfer/gate.js";
import { broad, touches } from "../src/dashboard/transfer/places.js";
import { openRecord } from "../src/dashboard/transfer/record.js";
import { until } from "./ar4-devices-kit.js";
import { denied, every, minute, only, world, type World } from "./ar7-desk-kit.js";
import { computer, madeUpToken, ownFolder } from "./ar7-kit.js";

const long = { timeout: 120_000 };
const state = (answer: { ok: boolean; state?: string; code?: string }) => answer.ok ? answer.state : answer.code;
const outside = (f: World, name = "river.png", folder = "art") => f.put(`users/me/work/${folder}/${name}`, `picture ${name}`);
// Asks for a file outside and gives the question.
async function question(f: World, path: string | object = outside(f), from = f.sable, to = f.heron) {
  const asked = await f.ask(from, path, to);
  assert.equal(state(asked), "asked", JSON.stringify(asked));
  return (asked as { id: string }).id;
}

test("a folder is added in two steps, with the real place that was shown", long, async t => {
  const f = world(t), { actions } = f.desk;
  f.put("users/me/work/game/.git/config");
  symlinkSync(f.game, join(f.home, "work", "short"));
  const seen = await actions.look(join(f.home, "work", "short"));
  assert.equal(f.desk.view().folderLook, null, "nothing is shown before the commit");
  (seen as () => void)();
  const look = f.desk.view().folderLook!;
  assert.deepEqual([look.path, look.given, look.files, look.whole, look.closed, look.moreClosed], [f.game, join(f.home, "work", "short"), 1, true, [".git"], 0]);
  assert.deepEqual(f.desk.view().approvedFolders, []);
  // Another path than the one that was shown, and a link that leads elsewhere by now.
  assert.equal(denied(await actions.beforeAdd(look.id, join(f.home, "work"))), "stale");
  assert.equal(denied(actions.add(look.id, join(f.home, "work"), every, f.now)), "stale");
  assert.equal(denied(actions.add("another", look.path, every, f.now)), "stale");
  rmSync(join(f.home, "work", "short"));
  symlinkSync(join(f.home, "work", "game-keys"), join(f.home, "work", "short"));
  assert.equal(denied(await actions.beforeAdd(look.id, look.path)), "stale");
  await f.approve(f.game, only("builder"));
  const [entry] = f.desk.view().approvedFolders;
  assert.deepEqual([entry!.path, entry!.users, entry!.secrets, entry!.state, entry!.version, entry!.usedAt], [f.game, only("builder"), true, "works", 1, null]);
  // The same folder for others is another entry. The same for the same users is not.
  await f.approve(f.game, only("reviewer"));
  (await actions.look(f.game) as () => void)();
  const again = f.desk.view().folderLook!;
  assert.equal(denied(actions.add(again.id, f.game, only("builder"), f.now)), "conflict");
  for (const agents of [["nobody"], [f.heron]]) assert.equal(denied(actions.add(again.id, f.game, { kind: "named", roles: [], agents }, f.now)), "unknown_target");
  f.pass(10 * minute + 1);
  assert.equal(denied(await actions.beforeAdd(again.id, f.game)), "stale");
});

test("a home, a closed place and a name that cannot be read are not added", long, async t => {
  const f = world(t), { actions } = f.desk;
  for (const path of [f.home, join(f.home, ".ssh"), f.at("data"), f.at("users"), "/", "work", join(f.game, "rock.txt"), join(f.game, "nothing")]) assert.equal(denied(await actions.look(path)), "unavailable", path);
  f.put("users/me/work/ga\u202eme/x");
  assert.equal(denied(await actions.look(join(f.home, "work", "ga\u202eme"))), "invalid");
  assert.equal(f.desk.view().folderLook, null);
});

test("the short look counts, stays out of closed places and tells when it is not whole", long, async t => {
  const f = computer(t, ownFolder(t));
  for (const name of ["a/1", "a/2", ".git/x", "b/.ssh/key"]) f.put(`users/me/work/game/${name}`, "12345");
  symlinkSync(join(f.home, ".ssh"), join(f.game, "way"));
  const disk = f.disk(), whole = disk.survey(f.game, 5_000);
  assert.ok(whole.ok);
  assert.deepEqual([whole.files, whole.bytes, whole.whole, whole.closed.map(parts => parts.join("/")).sort()], [3, 16n, true, [".git", "b/.ssh"]]);
  const some = disk.survey(f.game, 5_000, 2);
  assert.ok(some.ok && !some.whole);
  const none = disk.survey(f.game, -1);
  assert.ok(none.ok && !none.whole && none.files === 0);
  // A folder that is swapped for a link to a closed one meanwhile tells nothing of it.
  const sub = join(f.game, "a");
  const swapped = f.disk({ folder(path) { if (path === sub) { renameSync(sub, f.at("aside")); symlinkSync(join(f.home, ".ssh"), sub); } } }).survey(f.game, 5_000);
  assert.ok(swapped.ok && !swapped.whole);
  assert.equal(swapped.files, 1);
});

test("a file in an approved folder goes without a question, and only for those that may use it", long, async t => {
  const f = world(t), rock = join(f.game, "rock.txt"), id = await f.approve(f.game, only("builder"));
  assert.equal(state(await f.ask(f.sable, rock)), "started");
  assert.deepEqual(f.sent.map(({ from, to, files }) => [from, to.session, to.key, files.map(file => [file.real, file.within, file.secrets])]), [[f.sable, f.heron, "k1", [[rock, f.game, true]]]]);
  assert.ok(f.desk.view().approvedFolders[0]!.usedAt);
  // Another role, and an agent that is named.
  assert.equal(state(await f.ask(f.iris, rock)), "asked");
  assert.equal(f.desk.actions.setUsers(id, 1, { kind: "named", roles: [], agents: [f.iris] }, f.now), null);
  f.desk.review();
  assert.equal(state(await f.ask(f.moss, rock)), "asked");
  assert.equal(state(await f.ask(f.iris, rock, f.wren)), "started");
  // Guests, chats of another computer and ended sessions are no chat here, also with an entry for every chat.
  await f.approve(f.game, every);
  for (const session of [f.heron, "nobody"]) assert.equal(state(await f.ask(session, rock)), "session");
  assert.equal(state(await f.ask(f.sable, rock, f.moss)), "receiver");
  f.control.tier = null;
  assert.equal(state(await f.ask(f.sable, rock)), "route");
});

test("an entry never follows a link that took the place of its folder", long, async t => {
  const f = world(t), rock = join(f.game, "rock.txt");
  await f.approve(f.game);
  renameSync(f.game, f.at("aside"));
  symlinkSync(join(f.home, "work", "game-keys"), f.game);
  assert.equal(state(await f.ask(f.sable, rock)), "leads_out");
  assert.deepEqual(f.questions(), []);
  assert.equal(f.desk.view().approvedFolders[0]!.state, "moved");
  // The page knows it after a start too, without a wish of a chat.
  rmSync(f.game);
  f.restart();
  assert.equal(f.desk.view().approvedFolders[0]!.state, null);
  await f.desk.open();
  assert.equal(f.desk.view().approvedFolders[0]!.state, "away");
  renameSync(f.at("aside"), f.game);
  assert.equal(state(await f.ask(f.sable, rock)), "started");
  assert.equal(f.desk.view().approvedFolders[0]!.state, "works");
  assert.equal(f.sent.length, 1);
});

test("the secret check is off only when each entry of this chat has it off", long, async t => {
  const f = world(t), env = f.put("users/me/work/game/sub/.env", "x"), sub = join(f.game, "sub");
  const outer = await f.approve(f.game, only("builder"));
  assert.equal(state(await f.ask(f.sable, env)), "secret");
  // Off for others lends nothing.
  await f.approve(f.game, only("reviewer"), false);
  assert.equal(state(await f.ask(f.sable, env)), "secret");
  assert.equal(f.desk.actions.setSecrets(outer, 1, false, f.now), null);
  assert.equal(state(await f.ask(f.sable, env)), "started");
  assert.deepEqual(f.sent.at(-1)!.files.map(file => file.secrets), [false]);
  // An entry in it or around it with the check on counts, for the file and for the folder that holds it.
  const inner = await f.approve(sub, only("builder"));
  assert.equal(state(await f.ask(f.sable, env)), "secret");
  assert.equal(state(await f.ask(f.sable, { kind: "folder", path: f.game })), "secret");
  assert.equal(f.desk.actions.setSecrets(inner, 1, false, f.now), null);
  assert.equal(state(await f.ask(f.sable, { kind: "folder", path: f.game })), "started");
  // Outside it is always on, also after the yes, and the name is refused before the question.
  assert.equal(state(await f.ask(f.sable, outside(f, ".env"))), "secret");
  const id = await question(f);
  assert.equal(await f.allow(id), "started");
  assert.deepEqual(f.sent.at(-1)!.files.map(({ within, secrets }) => [within, secrets]), [[null, true]]);
  // Turning it on works from a view that is out of date, turning it off does not.
  assert.equal(denied(f.desk.actions.setSecrets(outer, 1, false, f.now)), "stale");
  assert.equal(f.desk.actions.setSecrets(outer, 1, true, f.now), null);
});

test("a question holds the facts, and the other computer hears only how much would come", long, async t => {
  const f = world(t), path = f.put("users/me/work/art/river.txt", `text with ${madeUpToken}`);
  symlinkSync(join(f.home, "work", "art"), join(f.game, "way"));
  const asked = await f.ask(f.sable, join(f.game, "way", "river.txt"), f.heron, `  Heron needs it,\n see ${madeUpToken} \u202e `);
  assert.equal(state(asked), "asked");
  assert.deepEqual(f.offers, [{ files: 1, bytes: statSync(path).size }]);
  const [shown] = f.questions();
  assert.deepEqual({ ...shown!.places[0], modifiedAt: 0 }, { path, given: join(f.game, "way", "river.txt"), outside: "place", bytes: statSync(path).size, modifiedAt: 0 });
  assert.deepEqual([shown!.from, shown!.role, shown!.to, shown!.machine, shown!.files, shown!.outside, shown!.tierA, shown!.state], [f.sable, "builder", f.heron, "laptop", 1, 1, false, "asked"]);
  assert.deepEqual([shown!.add, shown!.noAdd], [{ path: join(f.home, "work", "art"), files: 1 }, null]);
  assert.ok(!shown!.reason!.includes(madeUpToken) && !shown!.reason!.includes("\u202e") && shown!.reason!.startsWith("Heron needs it, see "));
  // Asked twice it is one question. What cannot be taken is no question.
  assert.deepEqual(await f.ask(f.sable, path), asked);
  assert.equal(f.questions().length, 1);
  f.control.takes = false;
  assert.equal(state(await f.ask(f.sable, outside(f))), "unavailable");
  assert.equal(state(await f.ask(f.sable, path, f.heron, "x".repeat(askLimits.reason + 1))), "invalid");
  assert.equal(f.sent.length, 0);
});

test("a yes is for one transfer, also after a restart", long, async t => {
  const f = world(t), id = await question(f);
  assert.equal(await f.allow(id), "started");
  assert.deepEqual([f.sent.length, f.sent[0]!.id, f.sent[0]!.files.length], [1, id, 1]);
  assert.deepEqual(f.told, [[f.sable, transferNotices.allowed]]);
  for (let turn = 0; turn < 2; turn++) {
    assert.equal(await f.desk.begin(id), "over");
    assert.equal(denied(f.desk.actions.allow(id, 1, null, f.now)), "unknown_target");
    f.restart();
  }
  assert.equal(f.sent.length, 1);
  assert.deepEqual(f.questions(), []);
  // The same again needs another yes.
  await question(f, outside(f));
});

test("a yes waits for the other computer, and ends after ten minutes or with a pause", long, async t => {
  const f = world(t);
  f.control.ready = false;
  const first = await question(f);
  assert.equal(await f.allow(first), "waiting");
  assert.equal(f.questions()[0]!.state, "allowed");
  f.restart();
  f.control.ready = true;
  assert.equal(await f.desk.begin(first), "started");
  f.control.ready = false;
  const late = await question(f, outside(f, "2.png"));
  await f.allow(late);
  f.pass(askLimits.holds - 1);
  assert.equal(f.questions().length, 1);
  f.pass(1);
  f.control.ready = true;
  assert.equal(await f.desk.begin(late), "over");
  assert.equal(f.told.at(-1)![1], transferNotices.late);
  // A pause ends it, also when the agent goes on at once. So do an ended session and another key of the reader.
  const ends: [string, () => void, () => void][] = [
    ["paused", () => f.held.set(f.sable, "paused"), () => f.held.delete(f.sable)], ["reader paused", () => f.held.set(f.heron, "paused"), () => f.held.delete(f.heron)],
    ["ended", () => f.roles.delete(f.sable), () => f.roles.set(f.sable, "builder")],
    ["mark lost", () => f.readers.delete(f.heron), () => f.readers.set(f.heron, { role: "reviewer", key: "k1", machine: "laptop" })],
    ["key", () => f.readers.set(f.heron, { role: "reviewer", key: "k9", machine: "laptop" }), () => f.readers.set(f.heron, { role: "reviewer", key: "k1", machine: "laptop" })]];
  for (const [what, begin, end] of ends) {
    f.control.ready = false;
    const id = await question(f, outside(f, `${what}.png`));
    await f.allow(id);
    begin();
    f.desk.review();
    end();
    f.control.ready = true;
    assert.equal(await f.desk.begin(id), "over", what);
  }
  assert.equal(f.sent.length, 1);
});

test("a yes is for this file in this state, for one reader", long, async t => {
  const f = world(t), path = outside(f), { mtime, atime } = statSync(path), id = await question(f, path);
  // Another content of the same length, with the old time put back.
  writeFileSync(path, "Picture river.png");
  utimesSync(path, atime, mtime);
  assert.equal(await f.allow(id), "over");
  assert.equal(f.told.at(-1)![1], transferNotices.changed);
  const second = await question(f, path);
  assert.equal(await f.allow(second), "started");
  assert.equal(f.sent[0]!.to.session, f.heron);
  // Another reader is another question, and so is a role that somebody else holds later.
  const role = await f.desk.ask(f.sable, { what: { kind: "file", path }, to: { kind: "role", role: "reviewer" }, reason: null });
  assert.equal(state(role), "asked");
  f.primary.set("reviewer", f.wren);
  assert.equal(f.questions()[0]!.to, f.heron);
  assert.equal(state(await f.ask(f.sable, path, f.wren)), "asked");
  assert.equal(f.questions().length, 2);
});

test("with the yes only the real folder of the file can be approved, for the role that asked", long, async t => {
  const f = world(t), path = outside(f), art = join(f.home, "work", "art");
  symlinkSync(art, join(f.game, "way"));
  const asked = await f.ask(f.sable, join(f.game, "way", "river.png")), { id } = asked as { id: string };
  for (const wrong of [join(f.game, "way"), join(f.home, "work"), join(f.game)]) assert.equal(denied(await f.allow(id, wrong)), "stale", wrong);
  assert.equal(denied(f.desk.actions.allow(id, 1, join(f.home, "work"), f.now)), "stale");
  assert.deepEqual(f.desk.view().approvedFolders, []);
  assert.equal(await f.allow(id, art), "started");
  const [entry] = f.desk.view().approvedFolders;
  assert.deepEqual([entry!.path, entry!.users, entry!.secrets], [art, only("builder"), true]);
  assert.equal(state(await f.ask(f.moss, path)), "started");
  assert.equal(state(await f.ask(f.iris, path)), "asked");
});

test("the folder is not offered where it would bring more than was asked for", long, async t => {
  const f = world(t);
  f.put("users/me/work/repo/.git/config");
  const bars: [string | object, string][] = [
    [f.put("users/me/Documents/letter.txt"), "wide"], [f.put("users/me/loose.txt"), "wide"], [f.put("users/me/Dropbox/x.txt"), "wide"],
    [outside(f, "x.txt", "repo"), "closed"], [{ kind: "files", paths: [outside(f, "a", "one"), outside(f, "b", "two")] }, "several"],
    [f.put("users/me/work/a\u202eb/x.txt"), "name"]];
  for (const [what, bar] of bars) {
    const asked = await f.ask(f.sable, what);
    assert.equal(state(asked), "asked", bar);
    const { id } = asked as { id: string }, shown = f.questions().find(row => row.id === id)!;
    assert.deepEqual([shown.add, shown.noAdd], [null, bar]);
    if (typeof what === "string") assert.equal(denied(await f.allow(id, join(what, ".."))), "stale");
    assert.equal(await f.allow(id), "started");
  }
  // One that got a closed place after the question.
  const id = await question(f, outside(f)), art = join(f.home, "work", "art");
  f.put("users/me/work/art/.git/config");
  assert.equal(denied(await f.allow(id, art)), "conflict");
  assert.equal(await f.allow(id), "started");
  assert.deepEqual(f.desk.view().approvedFolders, []);
});

test("what was refused is not asked again by another way in, and a chat can be told to stop", long, async t => {
  const f = world(t), path = outside(f), art = join(f.home, "work", "art"), id = await question(f, path);
  assert.deepEqual(f.refuse(id), { from: f.sable });
  assert.equal(f.told.length, 0);
  f.desk.review();
  assert.deepEqual(f.told, [[f.sable, transferNotices.refused]]);
  for (let turn = 0; turn < 2; turn++) {
    for (const what of [path, { kind: "folder", path: art }, { kind: "folder", path: join(f.home, "work") }, { kind: "files", paths: [outside(f, "a", "one"), path] }])
      assert.equal(state(await f.ask(f.sable, what)), "refused_before", JSON.stringify(what));
    assert.equal(state(await f.ask(f.sable, path, f.wren)), "refused_before");
    f.restart();
  }
  // Beside it, and for another chat, it is a new question.
  const beside = await question(f, outside(f, "b.png")), other = await question(f, path, f.moss);
  await question(f, outside(f, "c.png"));
  f.control.ready = false;
  await f.allow(f.questions().at(-1)!.id);
  assert.deepEqual(f.refuse(beside, true), { from: f.sable });
  assert.deepEqual(f.questions().map(row => [row.from, row.state]), [[f.moss, "asked"], [f.sable, "allowed"]]);
  f.pass(askLimits.holds);
  assert.deepEqual(f.questions().map(row => row.id), [other]);
  f.restart();
  assert.equal(state(await f.ask(f.sable, outside(f, "d.png"))), "silenced");
  // A yes that nothing started on can be taken back.
  await f.allow(other);
  assert.deepEqual(f.refuse(other), { from: f.moss });
  f.control.ready = true;
  assert.equal(await f.desk.begin(other), "over");
  assert.equal(f.sent.length, 0);
});

test("the limits against flooding are stored", long, async t => {
  const f = world(t);
  assert.deepEqual([askLimits.open, askLimits.openInAll, askLimits.hourly, askLimits.cleared], [3, 10, 10, 10]);
  for (let at = 0; at < 3; at++) await question(f, outside(f, `${at}`));
  f.restart();
  assert.equal(state(await f.ask(f.sable, outside(f, "more"))), "too_many_open");
  await question(f, outside(f, "more"), f.moss);
  // A yes that has not started counts as open.
  f.control.ready = false;
  await f.allow(f.questions()[0]!.id);
  assert.equal(state(await f.ask(f.sable, outside(f, "more"))), "too_many_open");
  f.control.ready = true;
  await f.desk.begin(f.questions()[0]!.id);
  for (let at = 3; at < 10; at++) {
    const id = await question(f, outside(f, `${at}`));
    f.pass(30_000);
    assert.equal(await f.allow(id), "started");
  }
  f.restart();
  assert.equal(state(await f.ask(f.sable, outside(f, "late"))), "too_many_asked");
  f.pass(60 * minute);
  assert.equal(state(await f.ask(f.sable, outside(f, "late"))), "asked");
  // Ten of the whole computer, of chats that have fewer than three each.
  const row = f.db.prepare("SELECT * FROM dash_transfer_requests WHERE state='open' LIMIT 1").get()!;
  const open = () => Number(f.db.prepare("SELECT count(*) AS n FROM dash_transfer_requests WHERE state='open'").get()!.n);
  for (let at = 0; open() < 10; at++) f.db.prepare(`INSERT INTO dash_transfer_requests (id,session,state,version,under,made,asked,ends,facts) VALUES (?,?,'open',1,'B',?,?,?,?)`)
    .run(`made-${at}`, f.moss, f.now, 1, f.now + minute, String(row.facts));
  assert.equal(state(await f.ask(f.iris, outside(f, "eleven"))), "too_many_open");
});

test("what needs no answer has a limit too while it waits", long, async t => {
  const f = world(t);
  await f.approve(f.game);
  f.control.ready = false;
  for (let at = 0; at < askLimits.cleared; at++) {
    assert.equal(state(await f.ask(f.sable, f.put(`users/me/work/game/${at}`))), "waiting");
    f.pass(30_000);
  }
  assert.deepEqual(f.questions(), []);
  assert.equal(state(await f.ask(f.sable, f.put("users/me/work/game/more"))), "too_many_open");
});

test("tiers: the strictest since the question counts, and a change answers nothing", long, async t => {
  const f = world(t), rock = join(f.game, "rock.txt"), folder = await f.approve(f.game);
  // Asked at tier A, then raised.
  f.control.tier = "A";
  const first = await question(f, rock);
  assert.deepEqual([f.questions()[0]!.tierA, f.questions()[0]!.outside, f.questions()[0]!.noAdd], [true, 0, "tier"]);
  f.control.tier = "B";
  f.desk.review();
  assert.equal(await f.desk.begin(first), "waiting");
  assert.deepEqual([f.questions()[0]!.state, f.questions()[0]!.tierA, f.sent.length], ["asked", true, 0]);
  // Not started at tier B, then lowered: it asks. Raised again it still does.
  f.control.ready = false;
  const second = await f.ask(f.sable, f.put("users/me/work/game/2"));
  assert.equal(state(second), "waiting");
  assert.equal(f.questions().length, 1);
  f.control.tier = "A";
  f.desk.review();
  f.control.tier = "B";
  f.control.ready = true;
  assert.equal(await f.desk.begin((second as { id: string }).id), "waiting");
  assert.deepEqual([f.questions().length, f.sent.length], [2, 0]);
  // Allowed, then lowered: the yes holds.
  f.control.ready = false;
  assert.equal(await f.allow(first), "waiting");
  f.control.tier = "A";
  f.desk.review();
  f.control.ready = true;
  assert.equal(await f.desk.begin(first), "started");
  assert.equal(f.sent[0]!.under, "A");
  // The role communication limit or the folder is gone.
  const third = await question(f, outside(f));
  f.control.tier = null;
  f.desk.review();
  assert.deepEqual(f.questions(), []);
  assert.equal(await f.desk.begin(third), "over");
  f.control.tier = "A";
  const inside = await question(f, rock);
  assert.equal(f.desk.actions.setUsers(folder, 1, only("reviewer"), f.now), null);
  f.desk.review();
  assert.equal(f.questions().length, 0);
  assert.equal(await f.desk.begin(inside), "over");
  assert.equal(f.told.at(-1)![1], transferNotices.rules);
});

test("a transfer that waits ends when its folder is taken off the list or leads elsewhere", long, async t => {
  const f = world(t), folder = await f.approve(f.game);
  f.control.ready = false;
  const first = await f.ask(f.sable, join(f.game, "rock.txt")) as { id: string };
  assert.equal(f.desk.actions.remove(folder), null);
  assert.equal(denied(f.desk.actions.remove(folder)), "unknown_target");
  f.control.ready = true;
  assert.equal(await f.desk.begin(first.id), "over");
  // The folder changes its place between the wish and the start, and comes back as a link to itself.
  await f.approve(f.game);
  f.control.ready = false;
  const second = await f.ask(f.sable, join(f.game, "rock.txt")) as { id: string };
  renameSync(f.game, f.at("aside"));
  symlinkSync(f.at("aside"), f.game);
  f.control.ready = true;
  assert.equal(await f.desk.begin(second.id), "over");
  assert.equal(f.sent.length, 0);
});

test("while everything is frozen a yes is refused and a no works", long, async t => {
  const f = world(t), first = await question(f), second = await question(f, outside(f, "2"));
  for (const session of [f.sable, f.heron]) f.held.set(session, "frozen");
  assert.equal(denied(await f.allow(first)), "frozen");
  assert.deepEqual(f.refuse(first), { from: f.sable });
  assert.equal(state(await f.ask(f.sable, outside(f, "3"))), "held");
  f.held.clear();
  // A freeze after the yes holds the start back and does not end the yes.
  f.control.ready = false;
  await f.allow(second);
  f.control.ready = true;
  f.held.set(f.heron, "frozen");
  assert.equal(await f.desk.begin(second), "waiting");
  f.held.clear();
  assert.equal(await f.desk.begin(second), "started");
});

test("names and paths are shown so that nothing in them is hidden", long, async t => {
  const f = world(t);
  await question(f, outside(f, "river.png", "art\u202egnp"));
  assert.ok(f.questions()[0]!.places[0]!.path.endsWith("/art\\u{202e}gnp/river.png"));
  // A refusal names nothing to the chat, only which of its own paths it is.
  const no = await f.ask(f.sable, outside(f, "river\u202egnp.exe", "odd"));
  assert.deepEqual(no, { ok: false, code: "name", words: transferRefusals.name });
  f.put("users/me/work/art/customer/.env");
  const folder = await f.ask(f.sable, { kind: "folder", path: join(f.home, "work", "art") }), files = await f.ask(f.sable, { kind: "files", paths: [outside(f), outside(f, ".env")] });
  assert.deepEqual([folder, files], [{ ok: false, code: "secret", words: transferRefusals.secret }, { ok: false, code: "secret", words: transferRefusals.secret }]);
  assert.equal(shownPath("a\u0000b\u200bc\u00a0d e\u0301 界"), "a\\u{0}b\\u{200b}c\\u{a0}d e\u0301 界");
  assert.equal(shortPath("/work/short", 20), "/work/short");
  const cut = shortPath(`/start/${"x".repeat(200)}/end.txt`, 40);
  assert.ok([...cut].length === 40 && cut.startsWith("/start/") && cut.endsWith("/end.txt") && cut.includes("…"));
  for (const words of [...Object.values(askRefusals), ...Object.values(transferNotices)]) assert.match(words, /^[A-Z].*\.$/);
});

test("a question shows every file with those outside first, and too much is no question", long, async t => {
  const f = world(t), deep = Array(3).fill("d".repeat(200)).join("/");
  await f.approve(f.game);
  const inside = Array.from({ length: 48 }, (_, at) => f.put(`users/me/work/game/in-${at}`)), out = [outside(f, "x"), outside(f, "y")];
  assert.equal(state(await f.ask(f.sable, { kind: "files", paths: [...inside, ...out] })), "asked");
  const [shown] = f.questions();
  assert.deepEqual([shown!.places.length, shown!.more, shown!.outside, shown!.files], [50, 0, 2, 50]);
  assert.deepEqual(shown!.places.map(place => place.outside).slice(0, 3), ["place", "place", null]);
  assert.equal(state(await f.ask(f.sable, { kind: "files", paths: [...inside, f.put("users/me/work/game/one-more"), ...out] })), "too_large");
  const large = (from: string) => f.ask(from, { kind: "files", paths: Array.from({ length: 50 }, (_, at) => f.put(`users/me/work/art/${deep}/${from.slice(0, 8)}-${at}`)) });
  assert.equal(state(await large(f.sable)), "too_large");
  assert.equal(state(await large(f.moss)), "too_large");
  assert.equal(f.questions().length, 1);
});

// The fix round after the review.
test("more than 50 files are sent without a question or not at all", long, async t => {
  const f = world(t), many = Array.from({ length: 51 }, (_, at) => f.put(`users/me/work/game/in-${at}`));
  await f.approve(f.game);
  const wish = { kind: "files", paths: many };
  assert.equal(state(await f.ask(f.sable, wish)), "started");
  // One that waits is no question either when a tier asks for one now.
  f.control.ready = false;
  assert.equal(state(await f.ask(f.sable, wish)), "waiting");
  f.control.tier = "A";
  f.desk.review();
  assert.deepEqual([f.questions(), f.told.at(-1)], [[], [f.sable, transferNotices.rules]]);
  assert.equal(state(await f.ask(f.sable, wish)), "too_large");
  // A link in the approved folder that leads outside is seen only at the disk.
  f.control.tier = "B";
  symlinkSync(outside(f), join(f.game, "way.png"));
  assert.equal(state(await f.ask(f.sable, { kind: "files", paths: [...many.slice(1), join(f.game, "way.png")] })), "leads_out");
  // One plain file outside among 51 is too much for a question.
  assert.equal(state(await f.ask(f.sable, { kind: "files", paths: [...many.slice(1), outside(f)] })), "too_large");
  assert.deepEqual([f.questions().length, f.sent.length], [0, 1]);
});

test("a refused place stays refused when the tier is raised, and goes once its folder is approved after that", long, async t => {
  const f = world(t), rock = join(f.game, "rock.txt"), path = outside(f);
  await f.approve(f.game);
  f.control.tier = "A";
  f.refuse(await question(f, rock));
  f.control.tier = "B";
  f.desk.review();
  assert.equal(state(await f.ask(f.sable, rock)), "refused_before");
  // By a link that is no part of the text, and the folder around it.
  symlinkSync(rock, join(f.game, "way.txt"));
  assert.equal(state(await f.ask(f.sable, join(f.game, "way.txt"))), "refused_before");
  rmSync(join(f.game, "way.txt"));
  assert.equal(state(await f.ask(f.sable, { kind: "folder", path: f.game })), "refused_before");
  f.refuse(await question(f, path));
  await f.approve(join(f.home, "work", "art"));
  for (let turn = 0; turn < 2; turn++) {
    assert.equal(state(await f.ask(f.sable, path)), "started");
    f.restart();
  }
  // What is beside it goes, and another chat was refused nothing.
  assert.equal(state(await f.ask(f.sable, outside(f, "hill.png"))), "started");
  assert.equal(state(await f.ask(f.moss, path)), "started");
  // One that waited beside the question about the same place does not go out either.
  const hill = outside(f, "lake.png");
  f.control.ready = false;
  const waits = await f.ask(f.sable, hill, f.wren) as { id: string };
  f.control.tier = "A";
  const asked = await f.ask(f.sable, hill) as { id: string };
  // As if tier A came from the other reader alone: this one was never under it.
  f.db.prepare("UPDATE dash_transfer_requests SET state='clear', asked=NULL, under='B' WHERE id=?").run(waits.id);
  f.control.tier = "B";
  f.refuse(asked.id);
  f.control.ready = true;
  assert.equal(await f.desk.begin(waits.id), "over");
  assert.equal(f.sent.length, 4);
});

test("a chat that may not ask gets the same answer whatever lies there, and no look at the disk", long, async t => {
  const f = world(t), there = outside(f), missing = join(f.home, "work", "art", "none");
  f.put("users/me/work/keys/id_rsa", "closed");
  const rows: (string | object)[] = [there, missing, { kind: "folder", path: join(f.home, "work", "keys") }, { kind: "files", paths: [there, missing] }];
  const same = async (code: string, from = f.sable) => {
    const before = f.looks, answers = [];
    for (const what of rows) answers.push(await f.ask(from, what));
    assert.deepEqual(answers, rows.map(() => ({ ok: false, code, words: askRefusals[code as keyof typeof askRefusals] })));
    assert.equal(f.looks, before);
  };
  // Three open.
  const open = [];
  for (const name of ["1", "2", "3"]) open.push(await question(f, outside(f, name, `open-${name}`)));
  await same("too_many_open");
  // The same wish again is the same question, also when its file is gone.
  const looks = f.looks;
  rmSync(join(f.home, "work", "open-1", "1"));
  assert.deepEqual(await f.ask(f.sable, join(f.home, "work", "open-1", "1")), { ok: true, id: open[0], state: "asked" });
  assert.equal(f.looks, looks);
  // Told to ask no more. In an approved folder nothing changes for it, but tier A asks there too.
  f.refuse(open[0]!, true);
  await same("silenced");
  await f.approve(f.game);
  const rock = join(f.game, "rock.txt"), gone = join(f.game, "gone");
  assert.deepEqual([state(await f.ask(f.sable, rock)), state(await f.ask(f.sable, gone))], ["started", "missing"]);
  f.control.tier = "A";
  assert.deepEqual([state(await f.ask(f.sable, rock)), state(await f.ask(f.sable, gone))], ["silenced", "silenced"]);
  // A refused place, by the text that the chat wrote.
  f.control.tier = "B";
  const link = join(f.home, "work", "way");
  symlinkSync(join(f.home, "work", "keys"), link);
  f.put("users/me/work/keys/map.png");
  f.refuse(await question(f, join(link, "map.png"), f.moss));
  rmSync(link);
  const before = f.looks;
  assert.equal(state(await f.ask(f.moss, join(link, "map.png"))), "refused_before");
  assert.equal(f.looks, before);
});

test("looks at places outside that end in a refusal have a limit for each hour", long, async t => {
  const f = world(t);
  assert.equal(askLimits.failedLooks, 10);
  await f.approve(f.game);
  for (let at = 0; at < 15; at++) assert.equal(state(await f.ask(f.sable, join(f.game, `none-${at}`))), "missing");
  f.pass(minute);
  for (let at = 0; at < 10; at++) assert.equal(state(await f.ask(f.sable, join(f.home, "work", `none-${at}`))), "missing");
  f.restart();
  const looks = f.looks;
  for (const path of [join(f.home, "work", "none"), outside(f)]) assert.equal(state(await f.ask(f.sable, path)), "too_many_asked");
  assert.equal(f.looks, looks);
  // Another chat, and an approved folder, are not touched by it.
  assert.equal(state(await f.ask(f.moss, join(f.home, "work", "none"))), "missing");
  assert.equal(state(await f.ask(f.sable, join(f.game, "rock.txt"))), "started");
  f.pass(60 * minute);
  assert.equal(state(await f.ask(f.sable, join(f.home, "work", "none"))), "missing");
  assert.equal(Number(f.db.prepare("SELECT count(*) AS n FROM dash_transfer_failed_looks").get()!.n), 1);
});

test("a yes that adds a folder never says that a check is on that is off", long, async t => {
  const f = world(t), path = outside(f), art = join(f.home, "work", "art"), aside = f.at("aside");
  await f.approve(art, only("builder"), false);
  // The entry leads nowhere while the chat asks, so the file is outside.
  renameSync(art, aside);
  symlinkSync(aside, art);
  rmSync(art);
  f.put("users/me/work/art/river.png", "picture");
  const entry = f.desk.view().approvedFolders[0]!;
  f.db.prepare("UPDATE dash_approved_folders SET path=? WHERE id=?").run(join(f.home, "work", "gone"), entry.id);
  const id = await question(f, path);
  f.db.prepare("UPDATE dash_approved_folders SET path=? WHERE id=?").run(art, entry.id);
  const answer = await f.allow(id, art);
  assert.equal(denied(answer), "conflict");
  assert.match((answer as { words: string }).words, /check off.*Allow only this transfer/);
  assert.deepEqual([f.sent.length, f.questions().map(row => [row.id, row.state]), f.desk.view().approvedFolders.map(row => row.secrets)], [0, [[id, "asked"]], [false]]);
  // With the check on it is what he was told, and the entry is there once.
  assert.equal(f.desk.actions.setSecrets(entry.id, entry.version, true, f.now), null);
  assert.equal(await f.allow(id, art), "started");
  assert.deepEqual([f.sent[0]!.files.map(file => file.secrets), f.desk.view().approvedFolders.length], [[true], 1]);
});

test("an entry with the check on counts in every spelling of its name", long, async t => {
  const f = world(t), sub = join(f.game, "Sub"), small = join(f.game, "sub");
  f.put("users/me/work/game/Sub/.env", "x");
  await f.approve(f.game, only("builder"), false);
  await f.approve(sub, only("builder"));
  assert.equal(state(await f.ask(f.sable, join(sub, ".env"))), "secret");
  renameSync(sub, f.at("aside"));
  renameSync(f.at("aside"), small);
  assert.equal(state(await f.ask(f.sable, join(small, ".env"))), "secret");
  assert.equal(state(await f.ask(f.sable, { kind: "folder", path: small })), "secret");
  assert.equal(state(await f.ask(f.sable, { kind: "folder", path: f.game })), "secret");
  assert.equal(f.sent.length, 0);
});

test("a folder that took the place of the one that was shown is not added", long, async t => {
  const f = world(t), { actions } = f.desk;
  (await actions.look(f.game) as () => void)();
  const look = f.desk.view().folderLook!;
  assert.ok(!("mark" in look) && !("typed" in look));
  renameSync(f.game, f.at("aside"));
  f.put("users/me/work/game/other.txt");
  assert.equal(denied(await actions.beforeAdd(look.id, look.path)), "stale");
  rmSync(f.game, { recursive: true });
  renameSync(f.at("aside"), f.game);
  assert.equal(await actions.beforeAdd(look.id, look.path), null);
});

test("each chat has its own room for questions, and three full ones fit beside each other", long, async t => {
  const f = world(t), { chatBytes, questionBytes } = askLimits;
  assert.ok(3 * chatBytes <= questionBytes);
  const deep = Array(2).fill("d".repeat(200)).join("/"), room = () => Buffer.byteLength(JSON.stringify(f.questions()));
  await f.approve(f.game);
  f.control.ready = false;
  const waits = await f.ask(f.moss, join(f.game, "rock.txt")) as { id: string };
  // Large questions until one is refused at the third of this chat. Gives the answer to each.
  const fill = async (from: string, name: string) => {
    const before = room(), answers = [];
    for (const size of [24, 12, 6, 24]) {
      const paths = Array.from({ length: size }, (_, at) => f.put(`users/me/work/art/${deep}/${name}-${answers.length}-${at}`));
      answers.push(state(await f.ask(from, { kind: "files", paths })));
    }
    assert.ok(room() - before <= chatBytes && room() - before > chatBytes / 2, `${room() - before}`);
    return answers;
  };
  const full = await fill(f.sable, "sable");
  assert.deepEqual([full[0], full.at(-1)], ["asked", "too_large"]);
  // A second and a third chat ask as much.
  assert.deepEqual(await fill(f.iris, "iris"), full);
  // The transfer that waited becomes a question and does not end.
  f.control.tier = "A";
  f.desk.review();
  assert.deepEqual(f.questions().filter(row => row.from === f.moss).map(row => [row.id, row.state]), [[waits.id, "asked"]]);
  assert.deepEqual(f.told, []);
  f.control.tier = "B";
  assert.equal((await fill(f.moss, "moss"))[0], "asked");
  assert.ok(room() <= questionBytes);
});

test("a yes covers exactly the 50 files that were shown, and a folder says how many files it has", long, async t => {
  const f = world(t), paths = Array.from({ length: 50 }, (_, at) => outside(f, `f-${at}`));
  const id = await question(f, { kind: "files", paths }), [shown] = f.questions();
  assert.deepEqual([shown!.places.map(place => place.path), shown!.more, shown!.files], [paths, 0, 50]);
  assert.equal(await f.allow(id), "started");
  assert.deepEqual(f.sent[0]!.files.map(file => file.real), paths);
  for (let at = 0; at < 10; at++) outside(f, `g-${at}`);
  await question(f, { kind: "folder", path: join(f.home, "work", "art") });
  const [folder] = f.questions();
  // One place, the number and the size. No name of a file in it stands there as if it were all.
  assert.deepEqual([folder!.kind, folder!.places.map(place => place.path), folder!.more, folder!.files, folder!.bytes],
    ["folder", [join(f.home, "work", "art")], 0, 60, Array.from({ length: 50 }, (_, at) => `picture f-${at}`).join("").length + 10 * "picture g-0".length]);
  assert.doesNotMatch(JSON.stringify(folder), /\/[fg]-\d/);
});

test("a file on another drive than the sent folder is refused, and a drive in a looked at folder is told", long, async t => {
  const f = world(t);
  await f.approve(f.game);
  f.swapped.list = answer => answer.ok ? { ...answer, rows: answer.rows.map(row => row.kind === "file" ? { ...row, print: { ...row.print, device: row.print.device + 1n } } : row) } : answer;
  assert.equal(state(await f.ask(f.sable, { kind: "folder", path: f.game })), "other_device");
  f.swapped.list = null;
  assert.equal(state(await f.ask(f.sable, { kind: "folder", path: f.game })), "started");
  // As the system would show a drive that is mounted there.
  f.put("users/me/work/game/drive/x");
  const drive = join(f.game, "drive"), seen = f.disk({ stat(stats, path) { if (path === drive) stats.dev += 1n; return stats; } }).survey(f.game, 5_000);
  assert.ok(seen.ok && !seen.whole);
  assert.equal(seen.files, 1);
});

test("empty characters and other slashes are shown as numbers, and a long reason is cut after that", long, async t => {
  assert.equal(shownPath("/a\u2800b\u2215c\u2044d\uff0fe\u29f8f"), "/a\\u{2800}b\\u{2215}c\\u{2044}d\\u{ff0f}e\\u{29f8}f");
  const f = world(t);
  f.put("users/me/work/ga\u2215me/x");
  assert.equal(denied(await f.desk.actions.look(join(f.home, "work", "ga\u2215me"))), "invalid");
  for (const [reason, at] of [["\u202e".repeat(askLimits.reason), "1"], [`${"x".repeat(askLimits.reason - 4)}\u202e\u202e`, "2"], ["y".repeat(askLimits.reason), "3"]] as const) {
    assert.equal(state(await f.ask(f.sable, outside(f, at), f.heron, reason)), "asked");
    const shown = f.questions().at(-1)!.reason!;
    assert.ok(shown.length <= askLimits.reason, `${shown.length}`);
    // Never a part of a number.
    assert.doesNotMatch(shown.replace(/\\u\{[0-9a-f]+\}/g, ""), /[\\{}]/);
  }
  assert.equal(f.questions().at(-1)!.reason, "y".repeat(askLimits.reason));
});

test("a refusal is kept as long as the working session, and other old rows are not", long, async t => {
  const f = world(t), path = outside(f), rows = () => f.db.prepare("SELECT state FROM dash_transfer_requests ORDER BY rowid").all().map(row => row.state);
  f.refuse(await question(f, path));
  assert.equal(await f.allow(await question(f, outside(f, "2"))), "started");
  assert.deepEqual(rows(), ["refused", "used"]);
  f.pass(2 * askLimits.waits);
  assert.deepEqual(rows(), ["refused"]);
  assert.equal(state(await f.ask(f.sable, path)), "refused_before");
  f.db.prepare("DELETE FROM task_grants WHERE session=?").run(f.sable);
  f.pass(2 * 60 * minute);
  assert.deepEqual(rows(), []);
});

test("what changes in the list during the last look counts at the start", long, async t => {
  const f = world(t), sub = join(f.game, "sub");
  f.put("users/me/work/game/sub/.env", "x");
  await f.approve(f.game, only("builder"), false);
  // He adds an entry with the check on while the files are listed for the start, after the switch was looked at.
  f.control.ready = false;
  const { id } = await f.ask(f.sable, { kind: "folder", path: sub }) as { id: string };
  f.control.ready = true;
  let added = false;
  f.swapped.list = answer => {
    if (!added) {
      added = true;
      f.db.prepare("INSERT INTO dash_approved_folders VALUES ('in',?,?,1,1,?,?,NULL)").run(sub, JSON.stringify(only("builder")), f.now, f.now);
    }
    return answer;
  };
  assert.equal(await f.desk.begin(id), "over");
  f.swapped.list = null;
  assert.equal(added, true);
  assert.equal(f.sent.length, 0);
  // An entry that stopped working: the file is outside now, and he said yes to none outside.
  const rock = await f.ask(f.sable, join(f.game, "rock.txt"));
  assert.equal(state(rock), "started");
  f.control.ready = false;
  const waits = await f.ask(f.sable, join(f.game, "rock.txt"), f.wren) as { id: string };
  f.control.ready = true;
  // The folder itself is not at its place any more, and the file still is, as when a drive comes in between.
  f.swapped.look = async (answer, what) => what.kind === "folder" ? { ok: false, code: "missing", words: transferRefusals.missing } : answer;
  assert.equal(await f.desk.begin(waits.id), "over");
  assert.equal(f.sent.length, 1);
  assert.equal(f.told.at(-1)![1], transferNotices.rules);
});

test("a chat is told once, also when nobody could tell it at first", long, async t => {
  const f = world(t), id = await question(f);
  f.control.tells = false;
  f.refuse(id);
  f.desk.review();
  f.restart();
  assert.deepEqual(f.told, []);
  f.control.tells = true;
  f.desk.review();
  f.desk.review();
  assert.deepEqual(f.told, [[f.sable, transferNotices.refused]]);
});

test("a question ends when nobody answers it in a day", long, async t => {
  const f = world(t);
  await question(f);
  f.pass(askLimits.waits - 1);
  assert.equal(f.questions().length, 1);
  f.pass(1);
  assert.equal(f.questions().length, 0);
});

test("a chat cannot make the service start processes without end", long, async t => {
  let now = 0;
  const gate = createGate(() => now), one = (chat: string) => gate(chat, async step => { step(); });
  for (let at = 0; at < gateLimits.perMinute; at++) await one("a");
  await assert.rejects(one("a"), error => error === tooFast);
  await one("b");
  now = 60_000;
  await one("a");
  const f = world(t), both = await Promise.all([f.ask(f.sable, outside(f)), f.ask(f.sable, outside(f, "2"))]);
  assert.deepEqual(both.map(state).sort(), ["asked", "busy"]);
  const before = f.looks;
  for (let at = 0; at < 40; at++) await f.ask(f.sable, join(f.home, "work", `none-${at}`));
  assert.ok(f.looks - before <= gateLimits.perMinute, `${f.looks - before} looks`);
});

test("places touch in every spelling, and folders that hold everything are known by name", () => {
  assert.ok(touches("/work/art", "/Work/ART/a.png", "darwin") && touches("/work/art/a.png", "/work/art", "darwin") && touches("/a", "/a", "darwin"));
  assert.ok(!touches("/work/art", "/work/art-2/a.png", "darwin"));
  const places = { system: "darwin" as const, home: "/Users/me", homes: ["/Users"], closed: [] };
  for (const path of ["/Users/me", "/Users", "/", "/Users/me/Documents", "/Users/me/DOWNLOADS", "/Users/me/OneDrive - Studio", "/Volumes/disk/Google Drive", "/Users/me/Desktop"]) assert.ok(broad(path, places, false), path);
  assert.ok(broad("/Volumes/disk", places, true));
  for (const path of ["/Users/me/work", "/Users/me/Documents/game", "/Users/me/boxes"]) assert.ok(!broad(path, places, false), path);
});

test("a real path outside still becomes a question with its place and reason", long, async t => {
  const f = world(t), path = join(f.home, "work", "game-keys", "rock.txt");
  await f.approve(f.game);
  await question(f, path);
  assert.deepEqual(f.questions()[0]!.places.map(place => [place.path, place.outside]), [[path, "place"]]);
});

test("a link that leads out of an approved folder gives one answer whatever is there", long, async t => {
  const f = world(t), art = join(f.home, "work", "art"), locked = join(art, "locked"), way = join(f.game, "way");
  outside(f, "x", "art/folder");
  outside(f, "file");
  mkdirSync(locked);
  await f.approve(f.game);
  const targets = [...["file", "folder", "nothing", "locked", "locked/x", "folder/x"].map(name => join(art, name)), join("..", "art", "file"), join("..", "art", "nothing"),
    join(f.home, ".ssh", "id_made_up"), join(f.home, ".ssh", "nothing"), art, join(f.home, "work"), "/", ".."];
  // As the last part and on the way, for one file, several and a folder.
  const sweep = async (code: string, words: string, from = f.sable) => {
    for (const target of targets) {
      symlinkSync(target, way);
      for (const what of [way, join(way, "x"), { kind: "files", paths: [way] }, { kind: "folder", path: way }, { kind: "folder", path: join(way, "x") }]) {
        f.pass(20_000);
        const { at: _, ...answer } = await f.ask(from, what) as { at?: number };
        assert.deepEqual(answer, { ok: false, code, words }, `${target} ${JSON.stringify(what)}`);
      }
      rmSync(way);
    }
  };
  chmodSync(locked, 0);
  // The folder of the test could not be removed otherwise.
  try {
    await sweep("leads_out", transferRefusals.leads_out);
    assert.equal(f.desk.view().approvedFolders[0]!.state, "works");
    // It is no failed look at a place outside, and no question.
    assert.deepEqual([f.questions(), Number(f.db.prepare("SELECT count(*) AS n FROM dash_transfer_failed_looks").get()!.n)], [[], 0]);
    // A chat with three open questions, and one that was told to stop.
    const open = [];
    for (const name of ["1", "2", "3"]) open.push(await question(f, outside(f, name, `open-${name}`)));
    await sweep("too_many_open", askRefusals.too_many_open);
    f.refuse(open[0]!, true);
    await sweep("silenced", askRefusals.silenced);
    // In the approved folder nothing changes for it.
    symlinkSync("rock.txt", way);
    assert.equal(state(await f.ask(f.sable, way)), "started");
  } finally { chmodSync(locked, 0o700); }
});

test("a link may lead to another approved folder of the chat and to nothing in one", long, async t => {
  const f = world(t), river = outside(f), way = join(f.game, "way");
  await f.approve(f.game);
  const art = await f.approve(join(f.home, "work", "art"), only("builder"));
  const ask = async (target: string, from = f.sable) => {
    symlinkSync(target, way);
    try { return state(await f.ask(from, way, from === f.iris ? f.wren : f.heron)); } finally { rmSync(way); }
  };
  assert.deepEqual([await ask(river), await ask(join("..", "art", "river.png")), await ask("nothing"), await ask(join(f.home, "work", "art", "nothing"))], ["started", "started", "missing", "missing"]);
  assert.equal(f.sent.at(-1)!.files[0]!.real, river);
  // An entry for others lends nothing, and neither does one that is gone.
  assert.equal(await ask(river, f.iris), "leads_out");
  assert.equal(f.desk.actions.remove(art), null);
  assert.equal(await ask(river), "leads_out");
});

test("a file that was outside at the yes keeps its secret check", long, async t => {
  for (const [content, end] of [[`key ${madeUpToken}`, "secret"], ["a plain text", "ok"]] as const) {
    const f = world(t), path = f.put("users/me/work/art/notes.txt", content), art = join(f.home, "work", "art");
    const entry = await f.approve(art, every, false), place = f.db.prepare("UPDATE dash_approved_folders SET path=? WHERE id=?");
    // The entry does not work when the chat asks, and works again before the start.
    place.run(join(f.home, "work", "elsewhere"), entry);
    f.control.ready = false;
    const id = await question(f, path);
    assert.equal(await f.allow(id), "waiting");
    place.run(art, entry);
    f.control.ready = true;
    assert.equal(await f.desk.begin(id), "started");
    const [made] = f.sent, pieces: string[] = [];
    assert.deepEqual(made!.files.map(file => [file.within, file.secrets]), [[art, true]]);
    const read = await f.read(made!.files, piece => { pieces.push(String(piece)); });
    assert.equal(read.ok ? "ok" : read.code, end);
    assert.deepEqual(pieces, end === "ok" ? [content] : []);
    // The yes is used up.
    assert.equal(await f.desk.begin(id), "over");
    assert.deepEqual([f.questions(), f.sent.length], [[], 1]);
    // A new wish is covered by the entry, and there its switch counts.
    assert.equal(state(await f.ask(f.sable, path)), "started");
    assert.deepEqual(f.sent.at(-1)!.files.map(file => file.secrets), [false]);
  }
});

test("a check that was on at the question stays on for the transfer", long, async t => {
  const f = world(t), rock = join(f.game, "rock.txt"), folder = { kind: "folder", path: f.game };
  const checks = () => f.sent.at(-1)!.files.map(file => file.secrets), version = (id: string) => f.desk.view().approvedFolders.find(entry => entry.id === id)!.version;
  const turn = (id: string, on: boolean) => assert.equal(f.desk.actions.setSecrets(id, version(id), on, f.now), null);
  const entry = await f.approve(f.game);
  f.control.tier = "A";
  for (const what of [rock, { kind: "files", paths: [rock] }, folder]) {
    // On at the question, off before the yes, and the service starts again in between.
    turn(entry, true);
    const id = await question(f, what);
    turn(entry, false);
    f.restart();
    assert.equal(await f.allow(id), "started");
    assert.deepEqual(checks(), [true]);
    // The same after the yes.
    turn(entry, true);
    f.control.ready = false;
    const late = await question(f, what);
    assert.equal(await f.allow(late), "waiting");
    turn(entry, false);
    f.restart();
    f.control.ready = true;
    assert.equal(await f.desk.begin(late), "started");
    assert.deepEqual(checks(), [true]);
    // Off at the question and on before the start.
    const off = await question(f, what);
    turn(entry, true);
    assert.equal(await f.allow(off), "started");
    assert.deepEqual(checks(), [true]);
    // Off all the time is his own choice.
    turn(entry, false);
    assert.equal(await f.allow(await question(f, what)), "started");
    assert.deepEqual(checks(), [false]);
    // The entry that had it on is removed before the yes. The other one still holds the file.
    const second = await f.approve(f.game, only("builder"));
    const removed = await question(f, what);
    assert.equal(f.desk.actions.remove(second), null);
    assert.equal(await f.allow(removed), "started");
    assert.deepEqual(checks(), [true]);
    f.pass(61 * minute);
  }
});

test("a wish that becomes a question later keeps the check of that moment", long, async t => {
  const f = world(t), entry = await f.approve(f.game, every, false);
  f.control.ready = false;
  const { id } = await f.ask(f.sable, join(f.game, "rock.txt")) as { id: string };
  assert.equal(f.desk.actions.setSecrets(entry, 2, true, f.now), null);
  f.control.tier = "A";
  f.desk.review();
  assert.deepEqual(f.questions().map(row => row.id), [id]);
  assert.equal(f.desk.actions.setSecrets(entry, 3, false, f.now), null);
  f.control.ready = true;
  assert.equal(await f.allow(id), "started");
  assert.deepEqual(f.sent.at(-1)!.files.map(file => file.secrets), [true]);
});

test("a question that comes and is answered during the last look keeps its check", long, async t => {
  const f = world(t);
  await f.approve(f.game, every, false);
  f.control.ready = false;
  const { id } = await f.ask(f.sable, join(f.game, "rock.txt")) as { id: string };
  f.control.ready = true;
  let once = false;
  f.swapped.look = async answer => {
    if (once) return answer;
    once = true;
    // A second entry has its check on while the question is asked, and is gone before the yes.
    f.db.prepare("INSERT INTO dash_approved_folders VALUES ('in',?,?,1,1,?,?,NULL)").run(f.game, JSON.stringify(only("builder")), f.now, f.now);
    f.control.tier = "A";
    f.desk.review();
    assert.equal(f.desk.actions.remove("in"), null);
    f.db.exec("BEGIN IMMEDIATE");
    const done = f.desk.actions.allow(id, f.questions()[0]!.version, null, f.now);
    f.db.exec("COMMIT");
    assert.ok(!("words" in done));
    return answer;
  };
  assert.equal(await f.desk.begin(id), "started");
  assert.equal(once, true);
  assert.deepEqual(f.sent.at(-1)!.files.map(file => file.secrets), [true]);
});

test("a chat can neither set nor read whether a check was on", long, async t => {
  const f = world(t), rock = join(f.game, "rock.txt");
  await f.approve(f.game);
  f.control.tier = "A";
  for (const more of [{ secrets: false }, { places: [{ secrets: false }] }]) assert.equal(state(await f.ask(f.sable, { kind: "file", path: rock, ...more })), "invalid");
  const asked = await f.ask(f.sable, rock) as { id: string };
  assert.deepEqual(asked, { ok: true, id: asked.id, state: "asked" });
  // The same wish again, and what the page and the other computer get before the yes.
  assert.deepEqual(await f.ask(f.sable, rock), asked);
  assert.deepEqual(Object.keys(f.questions()[0]!.places[0]!).sort(), ["bytes", "given", "modifiedAt", "outside", "path"]);
  assert.ok(!("secrets" in f.questions()[0]!));
  assert.deepEqual(f.offers, [{ files: 1, bytes: 6 }]);
  assert.equal(await f.allow(asked.id), "started");
  assert.deepEqual(f.told, [[f.sable, transferNotices.allowed]]);
});

test("the check after the yes is kept for each file by itself", long, async t => {
  const f = world(t), rock = join(f.game, "rock.txt"), path = f.put("users/me/work/art/notes.txt", `key ${madeUpToken}`), art = join(f.home, "work", "art");
  const game = await f.approve(f.game, every, false);
  f.control.ready = false;
  const id = await question(f, { kind: "files", paths: [rock, path] });
  assert.equal(await f.allow(id), "waiting");
  // Now an entry with its check off holds the second one too.
  await f.approve(art, every, false);
  f.control.ready = true;
  assert.equal(await f.desk.begin(id), "started");
  assert.deepEqual(f.sent.at(-1)!.files.map(file => file.secrets), [false, true]);
  const pieces: number[] = [], read = await f.read(f.sent.at(-1)!.files, (_, at) => { pieces.push(at); });
  assert.deepEqual([read.ok ? "ok" : read.code, pieces], ["secret", [0]]);
  // One entry with the check on and one with it off do not hold each other back.
  assert.equal(f.desk.actions.setSecrets(game, 2, true, f.now), null);
  assert.equal(state(await f.ask(f.sable, { kind: "files", paths: [rock, path] })), "started");
  assert.deepEqual(f.sent.at(-1)!.files.map(file => file.secrets), [true, false]);
});

test("a file in a refused folder gets one answer whether it is there or not", long, async t => {
  const f = world(t), folder = join(f.home, "work", "art"), there = outside(f);
  f.refuse(await question(f, { kind: "folder", path: folder }));
  const looks = f.looks;
  for (const path of [there, join(folder, "nothing")]) for (const what of [path, { kind: "folder", path }, { kind: "files", paths: [path] }])
    assert.deepEqual(await f.ask(f.sable, what), { ok: false, code: "refused_before", words: askRefusals.refused_before });
  assert.equal(f.looks, looks);
});

// What the chat gets for a file, without the time limits of the questions in the way.
const again = async (f: World, what: string | object, from = f.sable) => state(await f.ask(from, what));

test("a folder that is added after a refusal, or one above it, lifts it for what lies in it", long, async t => {
  for (const above of [false, true]) {
    const f = world(t), path = outside(f), art = join(f.home, "work", "art"), line = () => f.desk.record.page().at(-1);
    f.refuse(await question(f, path));
    const before = line(), row = () => ({ ...f.db.prepare("SELECT * FROM dash_transfer_requests WHERE state='refused'").get() });
    f.desk.review();
    const stored = row();
    const id = await f.approve(above ? join(f.home, "work") : art);
    for (const what of [path, { kind: "folder", path: art }, { kind: "files", paths: [path] }]) assert.equal(await again(f, what), "started");
    f.restart();
    assert.equal(await again(f, path), "started");
    // The rules of the tier still hold.
    f.control.tier = "A";
    assert.equal(await again(f, path), "asked");
    f.control.tier = "B";
    assert.deepEqual([line(), row()], [before, stored]);
    // Without the folder the refusal is back, and one that is added once more lifts it once more.
    assert.equal(f.desk.actions.remove(id), null);
    assert.equal(await again(f, path), "refused_before");
    f.restart();
    assert.equal(await again(f, { kind: "folder", path: art }), "refused_before");
    await f.approve(art);
    assert.equal(await again(f, path), "started");
  }
});

test("a folder that the chat had at the refusal lifts nothing", long, async t => {
  const f = world(t), rock = join(f.game, "rock.txt"), id = await f.approve(f.game, only("builder"));
  f.control.tier = "A";
  f.refuse(await question(f, rock));
  f.control.tier = "B";
  const holds = async (what: string) => assert.equal(await again(f, rock), "refused_before", what);
  await holds("tier raised");
  assert.equal(f.desk.actions.setSecrets(id, 1, false, f.now), null);
  assert.equal(f.desk.actions.setSecrets(id, 2, true, f.now), null);
  await holds("check switched");
  assert.equal(f.desk.actions.setUsers(id, 3, every, f.now), null);
  await holds("for others too");
  const twice = await f.approve(f.game, only("builder", "reviewer"));
  await holds("added once more");
  assert.equal(f.desk.actions.remove(id), null);
  await holds("the older one removed");
  // Now it was gone for this chat in between.
  assert.equal(f.desk.actions.remove(twice), null);
  await f.approve(f.game);
  assert.equal(await again(f, rock), "started");
});

test("a folder lifts a refusal only for the chats that he gives it to", long, async t => {
  const f = world(t), path = outside(f), art = join(f.home, "work", "art"), id = await f.approve(art, only("reviewer"));
  for (const chat of [f.sable, f.moss]) f.refuse(await question(f, path, chat));
  assert.equal(await again(f, path), "refused_before");
  // Another role that comes later is no word of his about this folder.
  f.roles.set(f.sable, "reviewer");
  assert.equal(await again(f, path), "refused_before");
  f.roles.set(f.sable, "builder");
  assert.equal(f.desk.actions.setUsers(id, 1, { kind: "named", roles: [], agents: [f.sable] }, f.now), null);
  assert.equal(await again(f, path), "started");
  assert.equal(await again(f, path, f.moss), "refused_before");
  // A second entry for more chats takes the place of the first for this one.
  const more = await f.approve(art, only("builder"));
  assert.equal(await again(f, path, f.moss), "started");
  assert.equal(f.desk.actions.remove(id), null);
  assert.equal(await again(f, path), "started");
  assert.equal(f.desk.actions.setUsers(more, 1, only("reviewer"), f.now), null);
  assert.equal(await again(f, path), "refused_before");
  // Taken away is taken away, also when the role changes after it.
  f.roles.set(f.sable, "reviewer");
  assert.equal(await again(f, path), "refused_before");
  // The other way round: it had the folder, and with another role it has it no more.
  assert.equal(f.desk.actions.setUsers(more, 2, only("builder"), f.now), null);
  assert.equal(await again(f, path, f.moss), "started");
  f.roles.set(f.moss, "reviewer");
  assert.equal(await again(f, path, f.moss), "refused_before");
  f.roles.set(f.moss, "builder");
  assert.equal(await again(f, path, f.moss), "started");
  // A chat that does not run while he changes the users has no part in that.
  f.roles.delete(f.moss);
  assert.equal(f.desk.actions.setUsers(more, 3, every, f.now), null);
  f.roles.set(f.moss, "builder");
  assert.equal(await again(f, path, f.moss), "refused_before");
});

test("a refusal after the approval holds, and one approval lifts only what lies in it", long, async t => {
  const f = world(t), art = join(f.home, "work", "art"), one = outside(f), two = outside(f, "plan.txt", "notes");
  f.refuse(await question(f, { kind: "files", paths: [one, two] }));
  await f.approve(art);
  assert.equal(await again(f, one), "started");
  assert.equal(await again(f, two), "refused_before");
  assert.equal(await again(f, { kind: "files", paths: [one, two] }), "refused_before");
  f.control.tier = "A";
  f.refuse(await question(f, one));
  f.control.tier = "B";
  assert.equal(await again(f, one), "refused_before");
  // He refused a whole folder, and a part of it is no answer to that.
  const g = world(t), deep = g.put("users/me/work/art/deep/a.txt", "a");
  g.refuse(await question(g, { kind: "folder", path: join(g.home, "work", "art") }));
  await g.approve(join(g.home, "work", "art", "deep"));
  assert.equal(await again(g, deep), "refused_before");
});

test("a yes for another file lifts nothing, unless he adds the folder with it", long, async t => {
  const f = world(t), path = outside(f), art = join(f.home, "work", "art");
  f.refuse(await question(f, path));
  assert.equal(await f.allow(await question(f, outside(f, "b.png"))), "started");
  assert.equal(await again(f, path), "refused_before");
  assert.equal(await f.allow(await question(f, outside(f, "c.png")), art), "started");
  assert.equal(await again(f, path), "started");
});

test("a chat cannot lift a refusal by moving the file or by asking on", long, async t => {
  const f = world(t), path = outside(f), other = join(f.home, "work", "other");
  f.refuse(await question(f, path));
  mkdirSync(other);
  await f.approve(other);
  assert.equal(await again(f, path), "refused_before");
  renameSync(path, join(other, "river.png"));
  assert.equal(await again(f, join(other, "river.png")), "refused_before");
  // The first path leads to an approved folder now, and it is still what he refused.
  symlinkSync(join(other, "river.png"), path);
  assert.equal(await again(f, path), "refused_before");
  assert.equal(f.sent.length, 0);
});

test("an approval lifts neither the secret check nor the end of all questions", long, async t => {
  const f = world(t), path = outside(f), key = f.put("users/me/work/art/.env", "A=1"), art = join(f.home, "work", "art");
  assert.equal(await again(f, key), "secret");
  f.refuse(await question(f, path), true);
  await f.approve(art);
  assert.equal(await again(f, path), "started");
  assert.equal(await again(f, key), "secret");
  assert.equal(await again(f, outside(f, "plan.txt", "notes")), "silenced");
});

test("what lifted a refusal goes with it", long, async t => {
  const f = world(t), lifts = () => f.db.prepare("SELECT count(*) AS n FROM dash_transfer_lifted").get()!.n;
  f.refuse(await question(f));
  await f.approve(join(f.home, "work", "art"));
  assert.equal(lifts(), 1);
  f.pass(2 * askLimits.waits);
  assert.equal(lifts(), 1);
  f.db.prepare("DELETE FROM task_grants WHERE session=?").run(f.sable);
  f.pass(2 * 60 * minute);
  assert.equal(lifts(), 0);
});

test("a refused file that was moved away before its folder was approved stays refused", long, async t => {
  const f = world(t), path = outside(f), art = join(f.home, "work", "art"), away = join(f.game, "river.png"), loose = join(f.home, "work", "loose.png");
  await f.approve(f.game);
  f.refuse(await question(f, path));
  renameSync(path, away);
  assert.equal(await again(f, away), "refused_before");
  await f.approve(art);
  assert.equal(await again(f, away), "refused_before");
  assert.equal(await again(f, { kind: "files", paths: [join(f.game, "rock.txt"), away] }), "refused_before");
  // In no approved folder it is no new question either.
  renameSync(away, loose);
  assert.equal(await again(f, loose), "refused_before");
  assert.deepEqual([f.sent.length, f.questions().length], [0, 0]);
  // In the folder that he approved it goes, wherever it lies there.
  mkdirSync(join(art, "sub"));
  renameSync(loose, join(art, "sub", "other.png"));
  assert.equal(await again(f, join(art, "sub", "other.png")), "started");
});

test("many refusals do not make the service stand still", { timeout: 240_000 }, async t => {
  const f = world(t), ids: string[] = [];
  for (let at = 0; at < 42; at++) { mkdirSync(join(f.home, "work", "many", `d${at}`), { recursive: true }); ids.push(await f.approve(join(f.home, "work", "many", `d${at}`))); }
  await f.approve(f.game);
  f.refuse(await question(f));
  f.control.ready = false;
  for (let at = 0; at < 5; at++) assert.equal(await again(f, f.put(`users/me/work/game/w${at}.txt`)), "waiting");
  // How often the database is asked by one look after a commit, by a wish and by a change of the list.
  const { db } = f, prepare = db.prepare.bind(db);
  let asked = 0;
  db.prepare = text => { asked++; return prepare(text); };
  const cost = async (work: () => unknown) => { asked = 0; const start = performance.now(); await work(); return { asked, ms: performance.now() - start }; };
  const all = async (n: number) => [await cost(() => f.desk.review()), await cost(() => again(f, join(f.game, "rock.txt"))), await cost(() => f.desk.actions.setUsers(ids[0]!, n, every, f.now))];
  const few = await all(1);
  // 80 refused questions of 50 files each, all lifted, as after a very long day.
  const row = prepare("SELECT * FROM dash_transfer_requests WHERE state='refused'").get()!, facts = JSON.parse(String(row.facts)) as { places: object[] };
  db.exec("BEGIN");
  for (let n = 0; n < 80; n++) {
    const places = Array.from({ length: 50 }, (_, at) => { const real = join(f.home, "work", "many", `d${(n + at) % 42}`, `${n}-${at}.png`); return { ...facts.places[0], given: real, real, file: `9${n}00${at}` }; });
    prepare("INSERT INTO dash_transfer_requests SELECT ?, session, state, version, under, made - 3600000, asked, ends, over, notice, told, ? FROM dash_transfer_requests WHERE id=?").run(`many-${n}`, JSON.stringify({ ...facts, places }), row.id!);
    places.forEach((_, at) => prepare("INSERT INTO dash_transfer_lifted VALUES (?,?,?)").run(`many-${n}`, at, ids[(n + at) % 42]!));
  }
  db.exec("COMMIT");
  const many = await all(2);
  assert.equal(await again(f, f.put("users/me/work/many/d1/0-1.png")), "waiting");
  // A wish for the folder around all of it has to look at every lift.
  await f.approve(join(f.home, "work", "many"));
  many.push(await cost(async () => assert.equal(await again(f, { kind: "folder", path: join(f.home, "work", "many") }), "waiting")));
  t.diagnostic(JSON.stringify({ few, many }));
  // The number of queries does not grow with the refusals. One more wait is there after the first round, and each place that changes is one write.
  assert.ok(many[0]!.asked <= few[0]!.asked + 5, JSON.stringify({ few, many }));
  assert.ok(many[1]!.asked <= few[1]!.asked + 10, JSON.stringify({ few, many }));
  // This one was about 110. One query for each lift would be 4,000.
  assert.ok(many[3]!.asked <= 200, JSON.stringify({ few, many }));
  // At most 0.8 s each on a Mac. Before, one look took 1.5 s and a wish up to 5 s.
  for (const { ms } of many) assert.ok(ms < 3_000, JSON.stringify(many));
});

test("a sent folder tells what is left out of it and that a .git goes along", long, async t => {
  const f = world(t), plug = join(f.home, "work", "plug");
  f.put("users/me/work/plug/a.txt", "1234");
  f.put("users/me/work/plug/.git/config", "12");
  f.put("users/me/work/plug/sub/.git", "gitdir: x");
  symlinkSync(join(f.home, ".ssh"), join(plug, "keys"));
  symlinkSync("a.txt", join(plug, "b\u00a0.txt"));
  const key = { machine: "studio", id: await question(f, { kind: "folder", path: plug }) }, [shown] = f.questions();
  assert.deepEqual([shown!.files, shown!.bytes, shown!.notSent, shown!.git, shown!.leftOut], [2, 6, 3, true, 0]);
  assert.deepEqual(f.offers, [{ files: 2, bytes: 6 }]);
  const line = () => f.desk.record.page()[0]!;
  assert.deepEqual([line().notSent, line().git, line().files, openRecord(f.db, () => "studio").left(key)], [3, true, 2, []]);
  // Before it was offered, the chat hears nothing of it.
  const chat = f.desk.record.ofChat(f.sable, key)!;
  assert.ok(!("notSent" in chat.line || "git" in chat.line || "left" in chat));
  assert.equal(await f.allow(key.id), "started");
  const [sent] = f.sent, left = [{ parts: ["b\u00a0.txt"], reason: "link" }, { parts: ["keys"], reason: "link" }, { parts: ["sub", ".git"], reason: "git_pointer" }];
  assert.deepEqual([sent!.left, sent!.git, sent!.rows.map(({ parts }) => parts.join("/"))], [left, true, [".git", ".git/config", "a.txt", "sub"]]);
  assert.deepEqual(sent!.files.map(({ real, git }) => [real, git]), [[join(plug, ".git", "config"), true], [join(plug, "a.txt"), undefined]]);
  assert.ok((await f.read(sent!.files, () => {})).ok);
  // As it can be read.
  assert.deepEqual(openRecord(f.db, () => "studio").left(key), [{ parts: ["b\\u{a0}.txt"], reason: "link" }, left[1], left[2]]);
  // A transfer without either has no such field.
  const plain = await question(f, outside(f));
  assert.ok(!("notSent" in f.questions()[0]! || "git" in f.questions()[0]! || "notSent" in line() || "git" in line()));
  f.refuse(plain);
  // By itself it is closed as before, also in an approved folder.
  await f.approve(plug);
  for (const path of [join(plug, ".git", "config"), join(plug, ".git", "nothing"), join(plug, "sub", ".git")]) assert.equal(state(await f.ask(f.sable, path)), "closed");
  assert.equal(state(await f.ask(f.sable, { kind: "folder", path: join(plug, ".git") })), "closed");
});

test("an approved folder with a link, a .git and a second name is sent without a question", long, async t => {
  const f = world(t), store = f.put("users/me/store/lib.txt", "shared");
  f.put("users/me/work/game/.git/config", "12");
  symlinkSync(join(f.home, ".ssh"), join(f.game, "keys"));
  linkSync(store, join(f.game, "lib.txt"));
  await f.approve(f.game);
  assert.equal(state(await f.ask(f.sable, { kind: "folder", path: f.game })), "started");
  const [sent] = f.sent;
  assert.deepEqual([f.questions(), sent!.git, sent!.left], [[], true, [{ parts: ["keys"], reason: "link" }]]);
  assert.deepEqual(sent!.rows.map(({ parts }) => parts.join("/")), [".git", ".git/config", "lib.txt", "rock.txt"]);
  assert.ok((await f.read(sent!.files, () => {})).ok);
  const [line] = f.desk.record.page();
  assert.deepEqual([line!.by, line!.notSent, line!.git], ["folder", 1, true]);
});

test("a repository without the name .git gets the mark too", long, async t => {
  const f = world(t), tool = join(f.home, "work", "tool");
  for (const path of ["HEAD", "config", "objects/x", "refs/x"]) f.put(`users/me/work/tool/${path}`);
  await question(f, { kind: "folder", path: tool });
  assert.deepEqual([f.questions()[0]!.git, f.desk.record.page()[0]!.git], [true, true]);
});

test("a file with a second name is a question like any other, and a refusal holds for each of its names", long, async t => {
  const f = world(t), path = outside(f), other = join(f.home, "work", "second.png");
  linkSync(path, other);
  linkSync(f.put("users/me/.config/tool/settings"), join(f.home, "work", "art", "key.txt"));
  assert.equal(await f.allow(await question(f, path)), "started");
  // The other name of this one lies in a closed place. The question shows the place that was named.
  const key = await question(f, join(f.home, "work", "art", "key.txt"));
  assert.deepEqual(f.questions()[0]!.places.map(({ path, outside }) => [path, outside]), [[join(f.home, "work", "art", "key.txt"), "place"]]);
  assert.equal(await f.allow(key), "started");
  for (const { files } of f.sent) assert.ok((await f.read(files, () => {})).ok);
  f.refuse(await question(f, { kind: "files", paths: [path, other] }));
  // By a third name too, also in a folder that was approved before.
  await f.approve(f.game);
  linkSync(path, join(f.game, "third.png"));
  assert.equal(await again(f, join(f.game, "third.png")), "refused_before");
  // And with the folder that holds this name.
  const whole = { kind: "folder", path: f.game };
  assert.equal(await again(f, whole), "refused_before");
  rmSync(join(f.game, "third.png"));
  assert.equal(await again(f, whole), "started");
});

test("a refused file does not go by its other name in a folder that waited, and a folder that he approves for it lifts it there", long, async t => {
  const f = world(t), path = outside(f), whole = { kind: "folder", path: f.game };
  linkSync(path, join(f.game, "second.png"));
  await f.approve(f.game);
  const first = await question(f, path);
  f.control.ready = false;
  const waits = await f.ask(f.sable, whole);
  assert.equal(state(waits), "waiting");
  f.refuse(first);
  f.control.ready = true;
  assert.equal(await f.desk.begin((waits as { id: string }).id), "over");
  assert.deepEqual([f.sent.length, f.told.at(-1)], [0, [f.sable, transferNotices.rules]]);
  // Approving the place that he refused lifts it for that place alone.
  await f.approve(join(f.home, "work", "art"));
  assert.equal(await again(f, path), "started");
  assert.equal(await again(f, whole), "refused_before");
  // Another chat was refused nothing.
  assert.equal(await again(f, whole, f.moss), "started");
});

test("each name of a refused file in a folder counts, also when an approval lifts another one there", long, async t => {
  // The name that stays refused comes once before and once after the other one in the list.
  for (const name of ["a.png", "z.png"]) {
    const f = world(t), both = join(f.home, "work", "both"), path = f.put("users/me/work/both/sub/m.png"), whole = { kind: "folder", path: both };
    linkSync(path, join(both, name));
    f.refuse(await question(f, path));
    await f.approve(join(both, "sub"));
    assert.equal(await again(f, path), "started", name);
    assert.equal(await again(f, whole), "refused_before", name);
    rmSync(join(both, name));
    assert.equal(await again(f, whole), "asked", name);
  }
});

// What is known is the number of the folder. checks.md says so.
test("a file of a refused folder is not known by its other name", long, async t => {
  const f = world(t), path = outside(f);
  linkSync(path, join(f.game, "second.png"));
  await f.approve(f.game);
  f.refuse(await question(f, { kind: "folder", path: join(f.home, "work", "art") }));
  assert.equal(await again(f, path), "refused_before");
  assert.equal(await again(f, join(f.game, "second.png")), "started");
});

test("a question says of a file that was named by itself that it has another name", long, async t => {
  const f = world(t), one = outside(f), two = outside(f, "two.png"), plain = outside(f, "plain.png"), names = () => f.questions().at(-1)!.places.map(({ path, otherName }) => [path, otherName]);
  linkSync(one, join(f.home, "work", "elsewhere.png"));
  linkSync(two, join(f.home, "work", "art", "two-more.png"));
  await question(f, one);
  assert.deepEqual(names(), [[one, true]]);
  assert.ok(!("otherName" in f.questions()[0]! || "names" in f.questions()[0]!.places[0]!));
  // Both names of the second one are shown, so there is none that he does not see.
  await question(f, { kind: "files", paths: [one, two, join(f.home, "work", "art", "two-more.png"), plain] });
  assert.deepEqual(names().map(([, other]) => other), [true, undefined, undefined, undefined]);
  await question(f, { kind: "folder", path: join(f.home, "work", "art") });
  assert.deepEqual(names(), [[join(f.home, "work", "art"), undefined]]);
  // It is stored with the question.
  f.restart();
  assert.equal(f.questions()[0]!.places[0]!.otherName, true);
});

// A file that takes no room on the disk, with a size that is only claimed.
const huge = 2 ** 50;
const claimed = (f: World, path: string) => { const made = f.put(path, ""); truncateSync(made, huge); return made; };
test("files whose sizes cannot be counted are refused before anything is stored", long, async t => {
  const f = world(t), art = join(f.home, "work", "art"), first = claimed(f, "users/me/work/art/00"), paths = [first];
  for (let n = 1; n < 8; n++) { paths.push(join(art, `0${n}`)); linkSync(first, paths.at(-1)!); }
  const rows = () => ["dash_transfer_requests", "dash_transfer_record", "dash_transfer_record_files"].map(table => f.db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n);
  // Eight of them are 2^53, and the largest number that still counts is one less.
  for (const what of [{ kind: "folder", path: art }, { kind: "files", paths }]) assert.equal(state(await f.ask(f.sable, what)), "too_big", what.kind);
  assert.equal(denied(await f.desk.actions.look(art)), "unavailable");
  assert.deepEqual([f.desk.view().folderLook, f.questions(), f.offers, rows()], [null, [], [], [0, 0, 0]]);
  // One of them alone fits. Its folder is not offered while that is too large.
  const one = await question(f, first);
  assert.deepEqual([f.questions()[0]!.add, f.questions()[0]!.noAdd], [null, "unknown"]);
  f.refuse(one);
  // A little less fits by each of the three ways.
  truncateSync(first, huge - 1);
  assert.equal(typeof await f.desk.actions.look(art), "function");
  const other = await question(f, { kind: "folder", path: art }, f.moss);
  assert.deepEqual([f.questions()[0]!.bytes, f.desk.record.page()[0]!.bytes], [8 * (huge - 1), 8 * (huge - 1)]);
  assert.equal(await f.allow(other), "started");
  assert.equal(await again(f, { kind: "files", paths }, f.iris), "asked");
});

test("a store that holds a sum which cannot be read back opens, and its question can end", long, async t => {
  const f = world(t), id = await question(f), other = await question(f, outside(f, "two.png"), f.moss), most = Number.MAX_SAFE_INTEGER;
  // As the version before this one stored it.
  f.db.exec(`UPDATE dash_transfer_record SET bytes=${12 * huge}; UPDATE dash_transfer_record_files SET bytes=${12 * huge};
    UPDATE dash_transfer_requests SET facts=json_set(facts,'$.bytes',${12 * huge})`);
  assert.throws(() => f.desk.record.page(), RangeError);
  f.restart();
  await f.desk.open();
  assert.deepEqual(f.desk.record.page().map(line => line.bytes), [most, most]);
  assert.deepEqual(f.desk.record.rows({ machine: "studio", id }).map(row => row.bytes), [most]);
  assert.ok("from" in f.refuse(id));
  f.pass(askLimits.waits + 1);
  assert.equal(f.desk.record.page().find(line => line.id === other)!.state, "cancelled");
  assert.equal(await again(f, outside(f, "three.png")), "asked");
});

test("a yes for a folder does not hold when a link in it comes, goes or gets another name", long, async t => {
  for (const change of ["comes", "goes", "name"] as const) {
    const f = world(t), plug = join(f.home, "work", "plug");
    f.put("users/me/work/plug/a.txt");
    symlinkSync("a.txt", join(plug, "b"));
    const id = await question(f, { kind: "folder", path: plug });
    if (change === "comes") symlinkSync("a.txt", join(plug, "c")); else if (change === "goes") rmSync(join(plug, "b")); else renameSync(join(plug, "b"), join(plug, "c"));
    assert.equal(await f.allow(id), "over", change);
    assert.equal(f.sent.length, 0);
  }
});

test("no approved folder lies around the received folder or in it", long, async t => {
  const f = world(t), received = join(f.home, "work", "in", "AgentRelay"), beside = join(f.home, "work", "in", "AgentRelay2");
  f.put("users/me/work/in/AgentRelay/0012 Rock/rock.txt");
  f.put("users/me/work/in/AgentRelay2/rock.txt");
  f.control.received = received;
  for (const path of [received, join(f.home, "work"), join(f.home, "work", "in"), join(received, "0012 Rock")]) {
    const said = await f.desk.actions.look(path);
    assert.equal(denied(said), "conflict", path);
    // Why, and what to do.
    assert.match((said as { words: string }).words, /sent on without you\. Approve a folder beside it, or choose another received folder first\.$/);
  }
  assert.equal(f.desk.view().folderLook, null);
  await f.approve(beside);
  // The received folder was moved between the look and the click, and in another spelling.
  f.control.received = null;
  (await f.desk.actions.look(join(f.home, "work", "in")) as () => void)();
  const look = f.desk.view().folderLook!;
  f.control.received = received.toUpperCase();
  assert.equal(await f.desk.actions.beforeAdd(look.id, look.path), null);
  assert.equal(denied(f.desk.actions.add(look.id, look.path, every, f.now)), "conflict");
  // A question about a file in it says why its folder cannot be added.
  f.control.received = received;
  const id = await question(f, join(received, "0012 Rock", "rock.txt")), shown = f.questions().find(row => row.id === id)!;
  assert.deepEqual([shown.add, shown.noAdd], [null, "received"]);
  // One that was offered before.
  const other = await question(f), art = join(f.home, "work", "art");
  assert.equal(f.questions().find(row => row.id === other)!.add!.path, art);
  f.control.received = join(art, "AgentRelay");
  assert.equal(denied(await f.allow(other, art)), "conflict");
  assert.deepEqual([f.questions().find(row => row.id === other)!.state, f.desk.view().approvedFolders.map(({ path }) => path)], ["asked", [beside]]);
  assert.equal(await f.allow(other), "started");
});

test("a yes that only a slow disk kept back is tried again by itself, and each other thing that kept one back lets it go at once", long, async t => {
  const f = world(t);
  await f.approve(f.game);
  // The disk answers the wish and not the start.
  const slow = async () => refusal("slow");
  f.control.ready = false;
  const first = await f.ask(f.sable, join(f.game, "rock.txt"));
  assert.ok(first.ok && first.state === "waiting", JSON.stringify(first));
  f.control.ready = true;
  f.swapped.look = slow;
  assert.equal(await f.desk.begin(first.id), "waiting");
  f.swapped.look = null;
  // Not at once, also when something else happens, so a disk that hangs is not asked all the time.
  const settle = () => new Promise(done => setTimeout(done, 300));
  f.ring(14_000);
  f.desk.goOn();
  await settle();
  assert.equal(f.sent.length, 0);
  f.ring(1_000);
  await until(() => f.sent.length === 1, "the start");
  // A freeze, the turn of another one, and a store that is just writing.
  for (const [stop, go] of [[() => f.held.set(f.sable, "frozen"), () => f.held.clear()], [() => { f.control.ready = false; }, () => { f.control.ready = true; }]]) {
    f.control.ready = false;
    const next = await f.ask(f.sable, f.put(`users/me/work/game/${f.sent.length}.txt`));
    assert.ok(next.ok && next.state === "waiting", JSON.stringify(next));
    f.control.ready = true;
    stop!();
    f.desk.goOn();
    await settle();
    const before: number = f.sent.length;
    go!();
    f.tasks.batch(() => { f.desk.goOn(); });
    await until(() => f.sent.length === before + 1, "the start after it");
    // What went is not started twice.
    f.desk.goOn();
    await settle();
    assert.equal(f.sent.length, before + 1);
  }
});

test("what lets a wish go while an earlier try to start it still ends is not lost, and tries it once more", long, async t => {
  const f = world(t);
  await f.approve(f.game);
  const settle = () => new Promise(done => setTimeout(done, 300));
  let ready = false, tries = 0;
  Object.defineProperty(f.control, "ready", { get() { tries++; return ready; } });
  let names = 0;
  const wish = async () => {
    ready = false;
    const asked = await f.ask(f.sable, f.put(`users/me/work/game/again${names++}.txt`));
    assert.ok(asked.ok && asked.state === "waiting", JSON.stringify(asked));
    await settle();
    tries = 0;
    return asked.id;
  };
  const state = (id: string) => f.db.prepare("SELECT state FROM dash_transfer_requests WHERE id=?").get(id)!.state;

  // The first call finds the other computer not ready, and the second one comes before that try is over. Nothing calls after it.
  const id = await wish();
  f.desk.goOn();
  ready = true;
  f.desk.goOn();
  await settle();
  assert.deepEqual([state(id), f.sent.length], ["used", 1]);

  // However many calls come meanwhile, there is one more try, and it does not call for another.
  const waits = await wish();
  for (let at = 0; at < 20; at++) f.desk.goOn();
  await settle();
  assert.deepEqual([state(waits), tries], ["clear", 2]);

  // A try that looks at the files goes on alone, and after a start there is no other one.
  let release = () => {};
  const hold = () => { const open = new Promise<void>(done => { release = done; }); f.swapped.look = async answer => { await open; return answer; }; };
  hold();
  ready = true;
  let looks = f.looks;
  f.desk.goOn();
  await settle();
  f.desk.goOn();
  f.desk.goOn();
  await settle();
  assert.equal(f.looks, looks + 1);
  release();
  await until(() => f.sent.length === 2, "the start");
  f.swapped.look = null;
  await settle();
  // One try looks at the file and at its approved folder.
  assert.deepEqual([state(waits), f.looks, f.sent.length], ["used", looks + 2, 2]);

  // A disk that did not answer keeps its fifteen seconds, also when something else happened meanwhile.
  const slow = await wish();
  f.swapped.look = async () => refusal("slow");
  ready = true;
  looks = f.looks;
  f.desk.goOn();
  f.desk.goOn();
  await settle();
  assert.deepEqual([state(slow), f.looks], ["clear", looks + 1]);
  f.swapped.look = null;
  f.ring(15_000);
  await until(() => f.sent.length === 3, "the start after the disk");

  // A close between the two tries: there is no second one.
  const last = await wish();
  f.desk.goOn();
  ready = true;
  f.desk.goOn();
  f.desk.close();
  tries = 0;
  looks = f.looks;
  await settle();
  assert.deepEqual([state(last), f.looks, f.sent.length, tries], ["clear", looks, 3, 0]);
});

test("a wish that waits goes on waiting when the look at its approved folder was stopped, slow, busy or broken, and ends when that folder is gone", long, async t => {
  const settle = () => new Promise(done => setTimeout(done, 300));
  for (const code of ["stopped", "slow", "busy", "failed", "missing"] as const) {
    const f = world(t);
    await f.approve(f.game);
    f.control.ready = false;
    const asked = await f.ask(f.sable, join(f.game, "rock.txt"));
    assert.ok(asked.ok && asked.state === "waiting", JSON.stringify(asked));
    await settle();
    f.control.ready = true;
    // The file itself is there.
    f.swapped.look = async (answer, what) => what.kind === "folder" ? refusal(code) : answer;
    f.desk.goOn();
    await settle();
    const stands = () => Object.values(f.db.prepare("SELECT state, notice FROM dash_transfer_requests").get()!);
    if (code === "missing") { assert.deepEqual([stands(), f.sent.length], [["ended", "rules"], 0]); continue; }
    assert.deepEqual([stands(), f.sent.length], [["clear", null], 0], code);
    f.swapped.look = null;
    f.ring(15_000);
    await until(() => f.sent.length === 1, `the start after ${code}`);
  }
  // A close in the middle of that look ends nothing either.
  const f = world(t);
  await f.approve(f.game);
  f.control.ready = false;
  await f.ask(f.sable, join(f.game, "rock.txt"));
  await settle();
  f.control.ready = true;
  f.swapped.look = async (answer, what) => { if (what.kind === "folder") f.desk.close(); return answer; };
  f.desk.goOn();
  await settle();
  f.swapped.look = null;
  f.restart();
  f.desk.goOn();
  await until(() => f.sent.length === 1, "the start after the next start of the service");
});

test("a question that only the open ones leave no room for says so, and one that is too long alone says that", long, async t => {
  const f = world(t), deep = Array(2).fill("d".repeat(200)).join("/"), most = Array(4).fill("e".repeat(200)).join("/");
  const files = (count: number, name: string, folder = deep) => ({ kind: "files", paths: Array.from({ length: count }, (_, at) => f.put(`users/me/work/art/${folder}/${name}-${at}`)) });
  assert.equal(state(await f.ask(f.sable, files(24, "a"))), "asked");
  const { looks } = f, small = files(20, "b");
  assert.deepEqual(await f.ask(f.sable, small), { ok: false, code: "too_large", words: noRoomWords });
  assert.deepEqual(await f.ask(f.sable, files(50, "c", most.slice(0, 700))), { ok: false, code: "too_large", words: askRefusals.too_large });
  // The text of the paths is enough for both.
  assert.equal(f.looks, looks);
  await f.refuse(f.questions()[0]!.id);
  assert.equal(state(await f.ask(f.moss, small)), "asked");
});
