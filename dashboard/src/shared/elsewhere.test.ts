import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "vitest";
import type { Claims } from "../contracts";
import { fixture } from "../fixtures";
import { elsewhere, onlySupporting, ownOperator } from "./elsewhere";

const source = (name: string) => readFileSync(resolve("../src/dashboard", name), "utf8").replace(/" \+\s*"/g, "");
const claims: Claims = { client: "codex", version: null, folder: null, wake: "none" };

test("both sentences are those of the service", () => {
  expect(source("text/chats.ts")).toContain(`"${ownOperator}"`);
  expect(source("actions/authority.ts")).toContain(`"${onlySupporting}"`);
});

test("a chat on another computer is told from a guest and from a chat of this one", () => {
  const view = fixture("Normal day");
  const own = { available: false, reason: ownOperator } as const;
  expect(elsewhere(view, { machine: "remote", claims })).toBe("Design PC");
  // It is away, so the service forgot what it said. The reason is still there.
  expect(elsewhere(view, { machine: "remote", claims: null, messaging: own })).toBe("Design PC");
  expect(elsewhere(view, { machine: null, claims: null, messaging: own })).toBe("a computer that is not reported");
  expect(elsewhere(view, { machine: "studio", claims })).toBeNull();
  expect(elsewhere(view, { machine: "remote", claims: null, messaging: { available: true } })).toBeNull();
  expect(elsewhere(view, { machine: "remote" })).toBeNull();
  expect(elsewhere(view, { machine: null, claims })).toBeNull();
});
