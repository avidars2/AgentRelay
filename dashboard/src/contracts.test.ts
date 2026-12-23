import { expect, test } from "vitest";
import { capability, type IntentKind, type WorkspaceView } from "./contracts";
import { fixture } from "./fixtures";

test("an unlisted action is unavailable with a reason, whatever its name", () => {
  const view: WorkspaceView = { ...fixture("Normal day"), capabilities: {
    freeze: { available: true }, device: { available: false, reason: "The credential store is locked." } } };
  expect(capability(view, "freeze")).toEqual({ available: true });
  expect(capability(view, "device")).toEqual({ available: false, reason: "The credential store is locked." });
  // The kind can come from a request, so names of built-in members must not match.
  for (const kind of ["grant", "constructor", "__proto__", "toString", "hasOwnProperty", ""]) {
    expect(capability(view, kind as IntentKind)).toEqual(
      { available: false, reason: "This workspace service does not support that action." });
  }
});
