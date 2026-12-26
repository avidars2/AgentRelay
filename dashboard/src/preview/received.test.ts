import { expect, test } from "vitest";
import type { DenialCode, Intent, IntentBody, Outcome } from "../contracts";
import { seed } from "../fixtures";
import { receivedRefusals } from "../shared/received";
import { apply } from "./engine";
import { setConnected } from "./people";
import { changeReceived, folderEvents, type FolderEvent } from "./received";
import { derive } from "./rules";
import type { State } from "./types";

const GB = 1_000_000_000;
const own = () => seed("Your own computers");
let count = 0;
const run = (state: State, body: IntentBody, operationId = `own-${++count}`) => apply(state, { ...body, operationId, expectedVersion: state.view.version } as Intent);
function done(state: State, body: IntentBody) {
  const result = run(state, body);
  expect(result.outcome).toMatchObject({ status: "confirmed" });
  return result.state;
}
function refused(state: State, body: IntentBody, code: DenialCode, text?: string) {
  const before = structuredClone(state), result = run(state, body);
  expect(result.outcome).toMatchObject({ status: "denied", code });
  if (text) expect((result.outcome as Extract<Outcome, { status: "denied" }>).message).toContain(text);
  expect(result.state).toEqual(before);
}
const rules = (state: State) => ({ policyVersion: state.view.policyVersion });
const after = (event: FolderEvent, start = own()) => { const state = structuredClone(start); changeReceived(state, event); derive(state); return state; };
const row = (state: State, id = "mobile") => state.view.receives!.find(item => item.machine === id)!;
const on = (state: State, path: string | null = "/work/received", machineId = "mobile"): IntentBody => ({ kind: "receive_from", machineId, enabled: true, path, ...rules(state) });
const switchOff = (state: State): IntentBody => ({ kind: "receive_from", machineId: "mobile", enabled: false, path: null, ...rules(state) });
const look = (path: string): IntentBody => ({ kind: "received_look", path });
const choose = (state: State, more = {}): IntentBody => ({ kind: "received_choose", lookId: state.view.received!.look?.id ?? "none", path: state.view.received!.look?.path ?? "", filled: false, endRunning: false, ...rules(state), ...more });
const withoutParts = () => done(own(), { kind: "received_delete", partId: "part-tools", ...rules(own()) });

test("an action is done once, also when it is sent again", () => {
  const first = run(own(), { kind: "received_name", partId: "part-tools", ...rules(own()) }, "same");
  expect(first.outcome).toMatchObject({ status: "confirmed", duplicate: false });
  expect(run(first.state, { kind: "received_name", partId: "part-tools", ...rules(own()) }, "same").outcome).toMatchObject({ status: "confirmed", duplicate: true });
});

test("receiving goes on only for the path that was shown, and off at any time", () => {
  const off = done(own(), switchOff(own()));
  expect(row(off)).toMatchObject({ on: false, bar: null });
  refused(off, on(off, "/work/other"), "stale");
  refused(off, on(off, null), "stale");
  refused(off, { ...on(off), policyVersion: 1 } as IntentBody, "stale");
  expect(row(done(off, on(off)))).toMatchObject({ on: true, bar: null });
  // Off is never too old.
  expect(row(done(own(), { ...switchOff(own()), policyVersion: 1 } as IntentBody)).on).toBe(false);
  refused(off, on(off, "/work/received", "nobody"), "unknown_target");
});

test("a failed test of the folder leaves receiving off", () => {
  for (const event of ["slow", "denied", "missing", "space"] as const) {
    const state = after(event, done(own(), switchOff(own())));
    refused(state, on(state), "unavailable", "receiving stays off");
  }
});

test("without a mark on both sides it cannot be switched on, and a lost mark switches it off", () => {
  expect(row(own(), "remote")).toMatchObject({ on: false, bar: "not_own" });
  refused(own(), on(own(), "/work/received", "remote"), "unavailable", "marked as your own first");
  const unmarked = done(own(), { kind: "device", machineId: "mobile", action: "disown", fingerprint: null });
  expect(row(unmarked)).toMatchObject({ on: false, bar: "not_own" });
  const untrusted = done(own(), { kind: "device", machineId: "mobile", action: "revoke", fingerprint: null });
  expect(untrusted.view.receives!.map(item => item.machine)).toEqual(["remote"]);
});

test("a lost connection leaves receiving on, and holds back a new switch-on", () => {
  const away = own();
  setConnected(away, "mobile", false);
  derive(away);
  expect(row(away)).toMatchObject({ on: true, bar: null });
  const off = done(away, switchOff(away));
  expect(row(off)).toMatchObject({ on: false, bar: "not_connected" });
  refused(off, on(off), "unavailable", "not connected");
});

test("the first switch-on makes the proposed folder", () => {
  const fresh = after("fresh");
  expect(fresh.view.received).toMatchObject({ state: "off", path: null, proposed: "/work/downloads/AgentRelay" });
  refused(fresh, { kind: "received_check" }, "unavailable", receivedRefusals.off);
  const state = done(fresh, on(fresh, "/work/downloads/AgentRelay"));
  expect(state.view.received).toMatchObject({ state: "ready", path: "/work/downloads/AgentRelay", proposed: null });
});

test("another folder needs a look, no approved folder near it, a yes when it is filled and no transfer without a name", () => {
  let state = done(own(), look("/work/arrivals"));
  refused(state, choose(state), "unavailable", receivedRefusals.unnamed);
  state = done(withoutParts(), look("/work/arrivals"));
  refused(state, choose(state, { lookId: "other" }), "stale");
  refused(state, choose(state, { path: "/work/other" }), "stale");
  expect(done(state, choose(state)).view.received).toMatchObject({ path: "/work/arrivals", state: "ready", look: null });
  const old = structuredClone(state);
  old.view.now += 600_001;
  refused(old, choose(old), "stale");
  for (const path of ["/work/art", "/work/art/in", "/work/usb-notes/a"]) {
    state = done(withoutParts(), look(path));
    expect(state.view.received!.look!.near, path).toEqual(["approved"]);
    refused(state, choose(state), "unavailable", receivedRefusals.approved);
  }
  state = done(withoutParts(), look("/work/old-files"));
  refused(state, choose(state), "unavailable", receivedRefusals.filled);
  done(state, choose(state, { filled: true }));
  refused(own(), look("arrivals"), "unavailable", receivedRefusals.path);
  refused(own(), look("/other"), "unavailable", receivedRefusals.missing);
});

test("the reserve is 5 GB at least, and decides about the space", () => {
  refused(own(), { kind: "received_reserve", bytes: 5 * GB - 1, ...rules(own()) }, "unavailable", receivedRefusals.reserve);
  const full = after("space");
  expect(full.view.received).toMatchObject({ state: "space", problem: { needed: 0, reserve: 20 * GB, missing: 8 * GB } });
  expect(done(full, { kind: "received_reserve", bytes: 5 * GB, ...rules(full) }).view.received).toMatchObject({ state: "ready", problem: null, reserve: 5 * GB });
});

test("a transfer without its final name gets it or is deleted, and only while the folder works", () => {
  const broken = after("denied"), name = (state: State): IntentBody => ({ kind: "received_name", partId: "part-tools", ...rules(state) });
  refused(broken, name(broken), "unavailable", receivedRefusals.denied);
  const named = done(own(), name(own()));
  expect(named.view.received).toMatchObject({ unnamed: [], holds: { transfers: 4, bytes: 1_326_000_000 } });
  refused(named, name(named), "unavailable", receivedRefusals.unknown);
  expect(withoutParts().view.received).toMatchObject({ unnamed: [], holds: { transfers: 3 } });
});

test("a test changes nothing but its time while the trouble is there, and an approved folder that is back works", () => {
  const broken = after("missing");
  broken.view.now += 60_000;
  const tested = done(broken, { kind: "received_check" });
  expect(tested.view.received).toMatchObject({ state: "missing", testedAt: tested.view.now });
  const folder = (state: State, id: string) => state.view.approvedFolders!.find(item => item.id === id)!.state;
  expect(folder(done(own(), { kind: "folder_check", folderId: "folder-notes" }), "folder-notes")).toBe("works");
  expect(folder(done(own(), { kind: "folder_check", folderId: "folder-maps" }), "folder-maps")).toBe("moved");
  refused(own(), { kind: "folder_check", folderId: "none" }, "unknown_target");
});

test("without this part each action is refused with the reason, and each event of the menu changes the view", () => {
  const plain = seed("Normal day");
  expect([plain.view.received, plain.view.receives]).toEqual([undefined, undefined]);
  for (const body of [{ kind: "received_check" }, look("/work/a"), on(plain)] as IntentBody[]) refused(plain, body, "unavailable", "Receiving files is not connected to this workspace service.");
  for (const event of Object.keys(folderEvents) as FolderEvent[]) {
    const start = event === "works" ? after("slow") : own();
    expect(after(event, start).view.received, event).not.toEqual(start.view.received);
  }
});
