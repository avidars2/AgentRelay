import { scenarios, type Scenario } from "../contracts";
import type { PagedSource } from "../shared/remote-page";
import { previewPage } from "./remote-page";
import { previewSource } from "./source";
import type { PreviewSource } from "./types";

export type { PreviewSource } from "./types";

const slug = (scenario: Scenario) => scenario.toLowerCase().replaceAll(" ", "-");

// The address looks like "#/B/tasks/build-failure". With "?remote" in front of it the page is the one
// of a remote browser, and with "?remote=stricter" that one with the stricter view. "?remote&screen=not-added"
// shows what that page has instead of the workspace, see remote-page.ts.
export function createPreview(hash: string, query = location.search): PreviewSource & Partial<PagedSource> {
  const wanted = hash.split("/").at(-1)?.toLowerCase();
  const asked = new URLSearchParams(query), remote = asked.get("remote"), screen = asked.get("screen");
  const source = previewSource(scenarios.find(scenario => slug(scenario) === wanted) ?? "Normal day",
    remote === null ? null : remote === "stricter" ? "stricter" : "full");
  return remote === null || screen === null ? source : Object.assign(source, { page: previewPage(screen) });
}
