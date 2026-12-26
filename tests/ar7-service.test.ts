// Approved folders and transfer questions in the assembled service: over the page's own address,
// with real sessions, and with what the history and the audit list keep of them.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { paths } from "../dashboard/src/live/contracts/wire.js";
import { transferNotices } from "../dashboard/src/shared/transfer.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { call, json } from "./ar4-host-support.js";
import { unmark } from "./ar12-own-kit.js";
import { across } from "./ar12-machines-kit.js";
import { folderActions, madeUp, sending } from "./ar7-service-kit.js";

const long = { timeout: 120_000 };
const kinds = ["folder_look", "folder_add", "folder_users", "folder_secrets", "folder_remove", "transfer_allow", "transfer_refuse"] as const;

test("the assembled service answers each new action, and its own yes is the only one", long, async t => {
  const f = await sending(t), { host, sable } = f, { capabilities } = host.view();
  assert.deepEqual(kinds.filter(kind => !capabilities[kind]?.available), []);
  const asked = await f.question(f.put("users/me/work/art/river.png"));
  const waits = () => assert.deepEqual(host.view().transferQuestions!.map(row => [row.id, row.state]), [[asked.id, "asked"]]);
  // No other action answers it.
  refused(await host.submit({ kind: "decide", approvalId: asked.id, taskId: asked.id, taskVersion: 1, approved: true, note: "Go" }), "unknown_target");
  waits();
  // Nor a chat, over the socket of the connector or that of guests.
  const guest = await host.peer();
  for (const op of ["transfer_allow", "transfer_refuse", "folder_add", "folder_look", "files", "ask"]) {
    assert.ok((await sable.call(op, { questionId: asked.id, questionVersion: 1, add: null })).error, op);
    assert.ok((await guest.call({ op, questionId: asked.id, questionVersion: 1, add: null })).error, op);
  }
  // Nor a request without the proof of the page.
  const body = { operationId: "no-proof", expectedVersion: host.view().version, policyVersion: host.view().policyVersion, kind: "transfer_allow", questionId: asked.id, questionVersion: 1, add: null };
  const { origin } = host.session.write;
  for (const headers of [{}, { origin }] as Record<string, string>[]) assert.notEqual((await call(host.app, paths.intents, json(body, headers))).status, 200);
  waits();
  // An old version of it, old rules and a folder that was not offered.
  refused(await host.submit({ kind: "transfer_allow", questionId: asked.id, questionVersion: 2, add: null }), "stale");
  refused(await host.submit({ kind: "transfer_allow", questionId: asked.id, questionVersion: 1, add: null, policyVersion: 1 }), "stale");
  refused(await host.submit({ kind: "transfer_allow", questionId: asked.id, questionVersion: 1, add: join(f.home, "work") }), "stale");
  waits();
  confirmed(await host.submit({ kind: "transfer_allow", questionId: asked.id, questionVersion: 1, add: asked.add!.path }));
  await until(() => f.sent.length === 1, "the transfer");
  assert.equal(f.sent[0]!.to.session, f.irisThere);
  assert.deepEqual(host.view().approvedFolders!.map(entry => [entry.path, entry.secrets]), [[asked.add!.path, true]]);
  assert.deepEqual(f.told, [transferNotices.allowed]);
});

test("only a chat that joined on this computer sends, and its session and the mark have to hold", long, async t => {
  const f = await sending(t), { host, irisThere, sable } = f, path = f.put("users/me/work/art/river.png");
  const guest = await host.peer(), guestId = await host.start(guest, "Fern", "builder");
  const code = async (answer: ReturnType<typeof f.ask>) => { const got = await answer; return got.ok ? got.state : got.code; };
  assert.equal(await code(f.ask(path, guestId)), "session");
  assert.equal(await code(f.ask(path, irisThere, irisThere)), "session");
  assert.equal(await code(f.ask(path, sable.id, guestId)), "receiver");
  // A yes ends with a pause, also when the agent goes on at once.
  f.control.ready = false;
  const first = await f.question(path);
  confirmed(await host.submit({ kind: "transfer_allow", questionId: first.id, questionVersion: 1, add: null }));
  for (const paused of [true, false]) confirmed(await host.submit({ kind: "pause", agentId: sable.id, paused }));
  assert.deepEqual(host.view().transferQuestions, []);
  // The tier of either side asks also inside an approved folder.
  confirmed(await host.submit({ kind: "folder_look", path: join(f.home, "work", "art") }));
  confirmed(await host.submit({ kind: "folder_add", lookId: host.view().folderLook!.id, path: join(f.home, "work", "art"), users: { kind: "every" } }));
  assert.equal(await code(f.ask(path)), "waiting");
  assert.deepEqual(host.view().transferQuestions, []);
  confirmed(await host.submit({ kind: "tier", agentId: sable.id, tier: "A", confirmed: false }));
  assert.deepEqual(host.view().transferQuestions!.map(row => [row.tierA, row.outside]), [[true, 0]]);
  // Without the mark the other computer is not one of the operator.
  confirmed(await unmark(host, f.awayId));
  assert.deepEqual(host.view().transferQuestions, []);
  assert.equal(await code(f.ask(path)), "receiver");
  confirmed(await host.submit({ kind: "revoke", agentId: sable.id }));
  assert.equal(await code(f.ask(path)), "session");
  assert.equal(f.sent.length, 0);
});

test("neither the audit list nor the history nor a message holds a path or a name of a file", long, async t => {
  const f = await sending(t), { host } = f, art = join(f.home, "work", "zebra-art");
  await folderActions(host, f.game);
  const one = await f.question(f.put("users/me/work/zebra-art/giraffe.png")), two = await f.question(f.put("users/me/work/zebra-art/lion.png"));
  confirmed(await host.submit({ kind: "transfer_allow", questionId: one.id, questionVersion: 1, add: art }));
  confirmed(await host.submit({ kind: "transfer_refuse", questionId: two.id, silence: true }));
  await until(() => f.sent.length === 1, "the transfer");
  // Refusals too, also of a path that is not there.
  for (const path of [join(f.home, ".ssh"), join(art, "nothing"), "zebra"]) {
    const no = refused(await host.submit({ kind: "folder_look", path }), "unavailable");
    assert.doesNotMatch(no.message, /zebra|\.ssh|\//);
  }
  const rows = host.app.actions.audit(null, 50), { entries } = await host.history("?limit=50");
  assert.deepEqual(kinds.filter(kind => !rows.some(row => row.kind === kind) || !entries.some(entry => entry.action === kind)), []);
  const kept = JSON.stringify([rows, entries, host.view().messages, f.told]);
  for (const word of [f.root, "zebra", "giraffe", "lion", "rock.txt", f.game, "Iris needs it"]) assert.ok(!kept.includes(word), word);
  // The view has them, in fields of their own only.
  const { approvedFolders, folderLook, transferQuestions, received: _, ...others } = host.view();
  assert.ok(JSON.stringify([approvedFolders, folderLook, transferQuestions]).includes("zebra"));
  assert.ok(!JSON.stringify(others).includes("zebra") && !JSON.stringify(others).includes(f.root));
  // The other computer was told a number and a size, and the page there shows nothing of it.
  assert.ok(f.offers.every(offer => Object.keys(offer).sort().join() === "bytes,files"));
  assert.ok(!JSON.stringify(f.away.view()).includes("zebra"));
});

// Nothing sends files yet, so the action exists and is always refused. The next slice fills it in.
test("cancelling a transfer is refused, changes nothing and leaves no row, like every refused action", long, async t => {
  const f = await sending(t), { host } = f, words = "Sending files is not connected to this workspace service.";
  const asked = await f.question(f.put("users/me/work/art/river.png")), machine = host.view().machines.find(item => item.host)!.id;
  assert.deepEqual(host.view().capabilities.transfer_cancel, { available: false, reason: words });
  const state = () => { const { now: _, ...view } = host.view(); return JSON.stringify([view, host.app.actions.audit(null, 50)]); }, before = state();
  // One that the record knows, by its id and its computer, and one that nobody knows.
  for (const body of [{ machine, transferId: asked.id }, { machine: f.awayId, transferId: "6f8d2c1e-4b3a-4d5e-8f70-1a2b3c4d5e6f" }]) {
    assert.equal(refused(await host.submit({ kind: "transfer_cancel", ...body }), "unavailable").message, words);
  }
  // Only the two ids, in the forms of the record.
  const good = { kind: "transfer_cancel", machine, transferId: asked.id } as const;
  for (const wrong of [{ transferId: "1" }, { transferId: `${asked.id}0` }, { machine: "" }, { machine: "x".repeat(101) }, { machine: "a b" }, { path: "/work" }, { policyVersion: 1 }]) {
    refused(await host.submit({ ...good, ...wrong } as typeof good), "invalid");
  }
  assert.equal(state(), before);
  assert.deepEqual(host.view().transferQuestions!.map(row => [row.id, row.state]), [[asked.id, "asked"]]);
});

test("approved folders are kept over a start of the service and looked at again", long, async t => {
  const made = madeUp(t), f = await assembled(t, { files: { places: made.places } });
  confirmed(await f.submit({ kind: "folder_look", path: made.game }));
  confirmed(await f.submit({ kind: "folder_add", lookId: f.view().folderLook!.id, path: made.game, users: { kind: "every" } }));
  const before = f.view().approvedFolders!;
  await f.restart();
  await until(() => f.view().approvedFolders?.[0]?.state === "works", "the look at the start");
  assert.deepEqual(f.view().approvedFolders!.map(({ lookedAt: _, ...row }) => row), before.map(({ lookedAt: _, ...row }) => row));
  assert.equal(f.view().folderLook, null);
  assert.deepEqual(f.view().transferQuestions, []);
  refused(await f.submit({ kind: "folder_add", lookId: "00000000-0000-4000-8000-000000000000", path: made.game, users: { kind: "named", roles: [], agents: [] } }), "invalid");
});

test("a chat on a paired computer without both marks is no reader", long, async t => {
  const { host, sable, irisThere } = await across(t), path = join(madeUp(t).game, "rock.txt");
  assert.ok(host.agent("Iris"));
  const asked = await host.app.files.ask(sable.id, { what: { kind: "file", path }, to: { kind: "agent", id: irisThere }, reason: null });
  assert.equal(asked.ok ? "ok" : asked.code, "receiver");
});
