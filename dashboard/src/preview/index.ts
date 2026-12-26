import { scenarios, type Scenario } from "../contracts";
import { previewSource } from "./source";
import type { PreviewSource } from "./types";

export type { PreviewSource } from "./types";

const slug = (scenario: Scenario) => scenario.toLowerCase().replaceAll(" ", "-");

// The address looks like "#/B/tasks/build-failure". With "?remote" in front of it the page is the one
// of a remote browser, and with "?remote=stricter" that one with the stricter view.
export function createPreview(hash: string, query = location.search): PreviewSource {
  const wanted = hash.split("/").at(-1)?.toLowerCase();
  const remote = new URLSearchParams(query).get("remote");
  return previewSource(scenarios.find(scenario => slug(scenario) === wanted) ?? "Normal day",
    remote === null ? null : remote === "stricter" ? "stricter" : "full");
}
