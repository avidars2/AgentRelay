import { scenarios, type Scenario } from "../contracts";
import { previewSource } from "./source";
import type { PreviewSource } from "./types";

export type { PreviewSource } from "./types";

const slug = (scenario: Scenario) => scenario.toLowerCase().replaceAll(" ", "-");

// The address looks like "#/B/tasks/build-failure".
export function createPreview(hash: string): PreviewSource {
  const wanted = hash.split("/").at(-1)?.toLowerCase();
  return previewSource(scenarios.find(scenario => slug(scenario) === wanted) ?? "Normal day");
}
