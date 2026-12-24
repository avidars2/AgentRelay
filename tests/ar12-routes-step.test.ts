// A new session and the limits that let its chat write and hear, as the page sends
// them: one action after the other, each with the rules that the last one left.
import assert from "node:assert/strict";
import { test } from "node:test";
import { confirmed } from "./ar4-actions-fixture.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { chat, opId } from "./ar12-text-kit.js";

test("after a session starts, the page can add both limits, and only then text passes", async t => {
  const f = await assembled(t);
  const page = await f.tab();
  const iris = await chat(f);
  const irisId = await f.start(iris, "Iris", "reviewer");
  const sable = await chat(f);
  const opened = f.view();
  const started = await f.submit({ kind: "grant", clientId: sable.fingerprint, name: "Sable", role: "builder", tier: "B",
    confirmed: false, durationMs: 7_200_000 });
  confirmed(started);
  const sableId = f.agent("Sable").id;
  const send = (from: typeof sable, agent: string) => from.call("send", { opId: opId(), to: { agent }, text: "Hello" });
  assert.equal((await send(sable, irisId)).error, "no_route");

  // The rules that the operator saw before are old now.
  const first = { kind: "route", from: "builder", to: "reviewer", tier: "B" };
  const late = await f.submit({ ...first, policyVersion: opened.policyVersion });
  assert.ok(late.status === "denied" && late.code === "stale");
  let { version } = started as { version: number };
  for (const way of [first, { ...first, from: "reviewer", to: "builder" }]) {
    // The version in the answer is that of a view which the page gets.
    const view = await page.shows(seen => seen.version >= version, "the view after the last action");
    const outcome = await f.submit({ ...way, policyVersion: view.policyVersion });
    confirmed(outcome);
    ({ version } = outcome as { version: number });
  }
  assert.equal((await send(sable, irisId)).error, undefined);
  assert.equal((await send(iris, sableId)).error, undefined);
  const { entries } = await f.history();
  assert.equal(entries.filter(entry => entry.action === "route").length, 2);
});
