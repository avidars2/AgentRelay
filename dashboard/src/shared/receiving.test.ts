import { expect, test } from "vitest";
import type { ReceivedView, WorkspaceView } from "../contracts";
import { deriveAlerts } from "../features/notifications/alerts";
import { fixture } from "../fixtures";
import { nearCodes, receivedRefusal, receivedRefusals, receivedStates, stateOfRefusal, type ReceivedRefusalCode } from "./received";
import { barText, cannotReceive, mayBeMac, nearText, receivedText, receivedTone, receivingPath } from "./receiving";

const GB = 1_000_000_000;
const own = (change: Partial<ReceivedView> = {}, platform: WorkspaceView["machines"][number]["platform"] = "macOS") => {
  const view = fixture("Your own computers");
  Object.assign(view.received!, change);
  view.machines.find(machine => machine.host)!.platform = platform;
  return view;
};
const text = (change: Partial<ReceivedView>, platform?: Parameters<typeof own>[1]) => { const view = own(change, platform); return receivedText(view, view.received!); };
const problem = (code: ReceivedRefusalCode, more = {}) => ({ state: stateOfRefusal(code), problem: receivedRefusal(code, more) });

test("every state has a sentence, and only ready and off are no trouble", () => {
  for (const state of receivedStates) {
    expect(text({ state }), state).toMatch(/^[A-Z].*\.$/);
    expect(cannotReceive(own({ state }).received!), state).toBe(!["ready", "off"].includes(state));
    expect(receivedTone(own({ state }).received!) === "ok", state).toBe(state === "ready");
  }
  expect(text({ testedAt: new Date(2026, 11, 26, 14, 32).getTime() })).toMatch(/^Ready\. The last test worked at 14:32( on 26 Dec)?\.$/);
  expect(text({ testedAt: null })).toBe("Ready.");
});

test("every refusal of a folder that cannot be used is given in its own words", () => {
  for (const code of Object.keys(receivedRefusals) as ReceivedRefusalCode[]) {
    if (stateOfRefusal(code) === "blocked") expect(text(problem(code)), code).toContain(receivedRefusals[code]);
  }
  expect(text(problem("missing"))).toBe(receivedRefusals.missing);
});

test("macOS is named only where this computer is or may be a Mac", () => {
  const settings = "Look at System Settings, Privacy & Security, Files and Folders.", asks = "macOS may be asking on this screen whether AgentRelay may use it.";
  expect([text(problem("denied")), text(problem("denied"), "Windows"), text(problem("denied"), null), text(problem("link"))].map(item => item.includes(settings))).toEqual([true, false, false, false]);
  expect([text(problem("slow")), text(problem("slow"), "Linux"), text(problem("slow"), null)].map(item => item.includes(asks))).toEqual([true, false, true]);
  expect(text(problem("slow"), "Windows")).toBe("The folder does not answer.");
  expect(mayBeMac(own({}, null))).toBe(true);
});

test("too little space names each number, and the reserve only when it can go down", () => {
  expect(text(problem("space", { needed: 3 * GB, reserve: 20 * GB, missing: 1.5 * GB }))).toBe("3 GB are still to come, and 20 GB have to stay free. 1.5 GB are missing. Free some space, or lower the reserve.");
  expect(text({ ...problem("space", { needed: 0, reserve: 5 * GB, missing: 2 * GB }), reserve: 5 * GB })).toBe("5 GB have to stay free. 2 GB are missing. Free some space.");
  expect(text(problem("space"))).toBe("There is too little space. 20 GB have to stay free. Free some space, or lower the reserve.");
});

test("without a folder the text says which one comes, or that one has to be chosen", () => {
  const off = { state: "off", path: null } as const;
  expect(text({ ...off, proposed: "/work/a" })).toBe("No folder is in use yet. AgentRelay makes this one when you switch receiving on.");
  expect(text({ ...off, proposed: null })).toBe("No folder is in use yet. Choose one below before you switch receiving on.");
  expect(text({ state: "off" })).toBe("This folder is not in use now.");
  expect([own(), own({ ...off, proposed: "/work/a" }), own({ ...off, proposed: null }), fixture("Normal day")].map(receivingPath)).toEqual(["/work/received", "/work/a", null, null]);
});

test("each warning and each bar has words", () => {
  for (const code of nearCodes) expect(nearText[code]).toBe(receivedRefusals[code]);
  for (const bar of ["pairing", "not_own", "not_connected"] as const) expect(barText[bar]("Build laptop"), bar).toMatch(/\.$/);
});

test("the bell rings for a folder that cannot be written only while a computer may send here", () => {
  const found = (view: WorkspaceView) => deriveAlerts(view).filter(alert => alert.key.startsWith("received:"));
  for (const state of receivedStates) {
    const view = own({ state });
    expect(found(view).map(({ key, urgent, target, at }) => [key, urgent, target, at]), state)
      .toEqual(["ready", "off"].includes(state) ? [] : [[`received:${state}`, true, { section: "Files", selection: { transfer: null, filesPart: "received" } }, null]]);
    for (const row of view.receives!) row.on = false;
    expect(found(view), state).toEqual([]);
  }
  // The path is no part of it, because a notice of the browser shows on a locked screen.
  expect(JSON.stringify(found(own(problem("denied"))))).not.toContain("/work");
});

test("a transfer that came whole without its final name rings like a failed one, and one that arrived never does", () => {
  const view = own(), found = () => deriveAlerts(view).filter(alert => alert.target.section === "Files");
  expect(found()).toEqual([{ key: "unnamed:part-tools", kind: "failure", tone: "danger", urgent: true, label: "No final name", title: "A transfer from Build laptop", given: "canyon-tools",
    detail: "All of it is here, but it could not get its final name. Under Files you try again or delete these files.", at: view.received!.unnamed[0]!.at, target: { section: "Files", selection: { transfer: null, filesPart: "received" } } }]);
  // It keeps its place when it is the only trouble of a folder from which nobody may send any more.
  for (const row of view.receives!) row.on = false;
  expect(found()).toHaveLength(1);
  // It got its name: it counts as arrived and lies in the folder.
  view.received!.unnamed = [];
  view.received!.holds!.transfers++;
  expect(found()).toEqual([]);
});
