import { expect, test } from "vitest";
import { scenarios } from "./contracts";
import { fixture } from "./fixtures";

test("preview seeds are isolated and retain valid references", () => {
  for (const scenario of scenarios) {
    const state = fixture(scenario);
    expect(state.mode).toBe("preview");
    for (const task of state.tasks) {
      expect(state.agents.some(agent => agent.id === task.owner)).toBe(true);
    }
    state.tasks.splice(0);
    expect(fixture(scenario).tasks.length).toBeGreaterThan(0);
  }
});
