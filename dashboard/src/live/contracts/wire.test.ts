import { expect, test } from "vitest";
import type { WorkspaceView } from "../../contracts";
import { applyDelta, diff } from "./wire";

const base = {
  id: "w", name: "Studio", version: 4, policyVersion: 1, mode: "live", now: 10, frozen: false,
  machines: [], agents: [], tasks: [{ id: "a", version: 1 }, { id: "b", version: 1 }],
  approvals: [], messages: [{ id: "m1" }], routes: [], capabilities: {}
} as unknown as WorkspaceView;
const change = (fields: object) => ({ ...base, ...fields }) as unknown as WorkspaceView;

test("a delta reproduces the next view, including order and removals", () => {
  const next = change({
    version: 5, frozen: true, tasks: [{ id: "b", version: 2 }, { id: "c", version: 1 }]
  });
  const delta = diff(base, next);
  expect(delta.upsert).toEqual({ tasks: next.tasks });
  expect(delta.remove).toEqual({ tasks: ["a"] });
  expect(delta.set).toEqual({ version: 5, frozen: true });
  expect(applyDelta(base, delta)).toEqual(next);
  expect(base.tasks).toHaveLength(2);
});

test("gaps, repeats and stale frames ask for a fresh snapshot", () => {
  const next = change({ version: 5 });
  const later = change({ version: 6, frozen: true });
  expect(applyDelta(base, diff(next, later))).toBeNull();
  const applied = applyDelta(base, diff(base, next))!;
  expect(applyDelta(applied, diff(base, next))).toBeNull();
  expect(applyDelta(applied, { ...diff(next, later), to: 5 })).toBeNull();
  expect(applyDelta(applied, diff(next, later))).toEqual(later);
});
