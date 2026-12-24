import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "vitest";
import { held } from "./held";

test("each sentence about held text is one that the service writes", () => {
  const source = ["assembly.ts", "text-links.ts", "messages/coordination.ts", "messages/provider.ts", "text/client-transport.ts"]
    .map(name => readFileSync(resolve("../src/dashboard", name), "utf8")).join("\n")
    // Long ones are written in parts.
    .replace(/" \+\s*"/g, "");
  for (const sentence of Object.values(held)) expect(source).toContain(`"${sentence}"`);
});
