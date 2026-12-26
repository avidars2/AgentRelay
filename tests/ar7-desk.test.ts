// Approved folders and the question to the operator (AR7, slice 2), against the disk and the store.
import assert from "node:assert/strict";
import { renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { askLimits, askRefusals, shortPath, shownPath, transferNotices, transferRefusals } from "../dashboard/src/shared/transfer.js";
import { createGate, gateLimits, tooFast } from "../src/dashboard/transfer/gate.js";
import { broad, touches } from "../src/dashboard/transfer/places.js";
import { denied, every, minute, only, world, type World } from "./ar7-desk-kit.js";
import { computer, madeUpToken, ownFolder } from "./ar7-kit.js";

const long = { timeout: 120_000 };
const state = (answer: { ok: boolean; state?: string; code?: string }) => answer.ok ? answer.state : answer.code;
const outside = (f: World, name = "river.png", folder = "art") => f.put(`users/me/work/${folder}/${name}`, `picture ${name}`);
// Asks for a file outside and gives the question.
async function question(f: World, path = outside(f), from = f.sable, to = f.heron) {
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
  const asked = await f.ask(f.sable, rock);
  assert.equal(state(asked), "asked");
  assert.deepEqual([f.questions()[0]!.places[0]!.path, f.questions()[0]!.places[0]!.outside], [join(f.home, "work", "game-keys", "rock.txt"), "place"]);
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
  assert.deepEqual([folder, files], [{ ok: false, code: "secret", words: transferRefusals.secret }, { ok: false, code: "secret", words: transferRefusals.secret, at: 1 }]);
  assert.equal(shownPath("a\u0000b\u200bc\u00a0d e\u0301 界"), "a\\u{0}b\\u{200b}c\\u{a0}d e\u0301 界");
  assert.equal(shortPath("/work/short", 20), "/work/short");
  const cut = shortPath(`/start/${"x".repeat(200)}/end.txt`, 40);
  assert.ok([...cut].length === 40 && cut.startsWith("/start/") && cut.endsWith("/end.txt") && cut.includes("…"));
  for (const words of [...Object.values(askRefusals), ...Object.values(transferNotices)]) assert.match(words, /^[A-Z].*\.$/);
});

test("many files are cut on the page with those outside first, and too much is no question", long, async t => {
  const f = world(t), deep = Array(3).fill("d".repeat(200)).join("/");
  await f.approve(f.game);
  const inside = Array.from({ length: 58 }, (_, at) => f.put(`users/me/work/game/in-${at}`)), out = [outside(f, "x"), outside(f, "y")];
  assert.equal(state(await f.ask(f.sable, { kind: "files", paths: [...inside, ...out] })), "asked");
  const [shown] = f.questions();
  assert.deepEqual([shown!.places.length, shown!.more, shown!.outside, shown!.files], [50, 10, 2, 60]);
  assert.deepEqual(shown!.places.map(place => place.outside).slice(0, 3), ["place", "place", null]);
  const large = (from: string) => f.ask(from, { kind: "files", paths: Array.from({ length: 50 }, (_, at) => f.put(`users/me/work/art/${deep}/${from.slice(0, 8)}-${at}`)) });
  assert.equal(state(await large(f.sable)), "asked");
  assert.equal(state(await large(f.moss)), "too_large");
  assert.equal(f.questions().length, 2);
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
