// #49, step 7d. The fact that lets the form at the machine take addresses at localhost: who gives it, that the
// service decides without it, and that a remote page never hears of it.
import "./no-client.js";
import "./no-store.js";
import { addresses, joinedKit } from "./ar11-joined-kit.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { call, json } from "./ar4-host-support.js";
import { paths } from "../dashboard/src/live/contracts/wire.js";

const here = { page: "http://localhost:50123", relayAddress: "ws://localhost:50123", way: "alone" } as const;

test("a service that was not started for a practice try gives no such fact and refuses localhost, whatever a page says", async t => {
  const it = await joinedKit(t);
  assert.equal("localAddresses" in await it.read(), false);
  assert.deepEqual(await it.ask({ do: "set_up", addresses: here }), { ok: false, why: "address" });
  assert.deepEqual(await it.ask({ do: "set_up", addresses: { ...addresses, relayAddress: here.relayAddress } }), { ok: false, why: "relay" });
  // Saying it is no request at all.
  for (const claim of [{ do: "set_up", addresses: here, localAddresses: true }, { do: "set_up", addresses: { ...here, localAddresses: true } }]) {
    assert.equal((await call(it.app, paths.remote, json(claim, it.session.write))).status, 400);
  }
  // With nothing stored yet it is the address that this is refused for.
  assert.deepEqual(await it.ask({ do: "start_over", addresses: here }), { ok: false, why: "address" });
  await it.on();
  assert.deepEqual(await it.ask({ do: "change_addresses", addresses: here }), { ok: false, why: "address" });
  // This one takes other addresses only when the stored ones cannot be used.
  assert.equal((await it.ask({ do: "start_over", addresses: here })).ok, false);
  const now = await it.read();
  assert.deepEqual([now.addresses, now.mode, "localAddresses" in now], [addresses, "on", false]);
});

test("the starter's service gives it to the page at the machine, and nothing that a remote page gets has it", async t => {
  const it = await joinedKit(t, { seams: { localPage: true } });
  assert.equal((await it.read()).localAddresses, true);
  assert.deepEqual(await it.ask({ do: "set_up", addresses: here }), { ok: true });
  assert.deepEqual((await it.read()).addresses, here);
  // Its relay is in memory, and its phone knows the usual address.
  assert.deepEqual(await it.ask({ do: "change_addresses", addresses }), { ok: true });
  assert.deepEqual(await it.ask({ do: "let_back_in", epoch: (await it.read()).epoch, browsers: [] }), { ok: true });
  it.accept();
  const line = await it.visit(await it.enrol("Phone"));
  await line.prove(null);
  const frames = line.frames();
  assert.ok(frames.some(({ type }) => type === "snapshot") && frames.some(({ type }) => type === "proved"), line.types().join());
  assert.doesNotMatch(JSON.stringify(frames), /localAddresses|localPage/);
  assert.doesNotMatch(JSON.stringify(it.app.state.snapshot()), /localAddresses|localPage/);
});
