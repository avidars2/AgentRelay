import { expect, test } from "vitest";
import type { Intent } from "../contracts";
import { seed } from "../fixtures";
import { noEndBar, onlyOwn } from "../shared/no-end";
import { apply } from "./engine";
import type { State } from "./types";

const agent = (state: State, id: string) => state.view.agents.find(item => item.id === id)!;
let operation = 0;
function sends(state: State, body: object) {
  const { outcome, state: next } = apply(state, { operationId: `n-${++operation}`, expectedVersion: state.view.version,
    policyVersion: state.view.policyVersion, confirmed: false, ...body } as Intent);
  return { next, code: outcome.status === "denied" ? outcome.code : outcome.status };
}
const extend = (agentId: string, extra: object = {}) => ({ kind: "session", agentId, durationMs: null, ...extra });

test("the preview starts and extends without an end by the rules of the service", () => {
  let state = seed("Joined chats");
  const start = { kind: "grant", clientId: state.view.clients[0]!.id, name: "Juniper", role: "builder", tier: "C", durationMs: null };
  expect(sends(state, { ...start, confirmed: true }).code).toBe("confirmation_required");
  expect(sends(state, { ...start, noEndConfirmed: true }).code).toBe("confirmation_required");
  ({ next: state } = sends(state, { ...start, confirmed: true, noEndConfirmed: true }));
  expect(agent(state, "juniper")).toMatchObject({ tier: "C", session: { expires: null } });
  expect(sends(state, extend("juniper")).code).toBe("confirmation_required");
  expect(sends(state, extend("juniper", { noEndConfirmed: true })).code).toBe("confirmed");
  ({ next: state } = sends(state, extend("flint")));
  expect(agent(state, "flint").session!.expires).toBeNull();
  const raise = { kind: "tier", agentId: "flint", tier: "C", confirmed: true };
  expect(sends(state, raise).code).toBe("confirmation_required");
  expect(sends(state, { ...raise, noEndConfirmed: true }).code).toBe("confirmed");
  ({ next: state } = sends(state, extend("flint", { durationMs: 1_800_000 })));
  expect(agent(state, "flint").session!.expires).toBe(state.view.now + 1_800_000);
});

test("it is refused for a guest, a paired computer and an older service", () => {
  const guests = seed("Normal day"), paired = seed("Paired computers"), own = seed("Your own computers");
  expect(sends(guests, extend("iris")).code).toBe("forbidden");
  expect(sends(guests, extend("heron")).code).toBe("unavailable");
  expect(noEndBar(paired.view, agent(paired, "heron"))).toBe(onlyOwn);
  expect(sends(paired, extend("heron")).code).toBe("forbidden");
  expect(noEndBar(own.view, agent(own, "heron"))).toBeNull();
  own.view.machines.find(machine => machine.id === "mobile")!.own!.agreed = false;
  expect(noEndBar(own.view, agent(own, "heron"))).toBe(onlyOwn);
  own.view.noEnd = { available: false, reason: "The store." };
  expect(noEndBar(own.view, agent(own, "iris"))).toBe("The store.");
  delete own.view.noEnd;
  expect(noEndBar(own.view, agent(own, "iris"))).toMatch(/has no working sessions without an end/);
});
