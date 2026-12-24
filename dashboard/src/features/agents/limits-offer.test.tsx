import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { afterEach, expect, test } from "vitest";
import type { Intent, IntentBody, Outcome, WorkspaceView } from "../../contracts";
import { OverlayRoot } from "../../components/overlay";
import { previewSource } from "../../preview/source";
import type { PreviewSource } from "../../shared/preview";
import { WorkspaceProvider } from "../../shared/workspace";
import { sections } from "./index";

const Agents = sections!.Agents!;
let source: PreviewSource;
afterEach(() => { cleanup(); source.close(); });

// The preview engine behind the real section. lateBy: the view arrives this much
// after the answer, as over the socket of the service.
function World({ lateBy }: { lateBy: number }) {
  const [view, setView] = useState<WorkspaceView>();
  useEffect(() => {
    void source.snapshot().then(setView);
    return source.subscribe(next => { if (lateBy) setTimeout(() => setView(next), lateBy); else setView(next); });
  }, [lateBy]);
  return view && <WorkspaceProvider source={source} view={view} connection={{ state: "online" }}>
    <OverlayRoot><main id="content" tabIndex={-1}><Agents /></main></OverlayRoot></WorkspaceProvider>;
}

let others = 0;
async function start({ lateBy = 0, answer }: { lateBy?: number; answer?: (intent: Intent, real: () => Promise<Outcome>) => Promise<Outcome> } = {}) {
  location.hash = "#/A/agents";
  source = previewSource("Joined chats");
  const sent: Intent[] = [];
  const real = source.submit;
  source.submit = intent => { sent.push(intent); return answer ? answer(intent, () => real(intent)) : real(intent); };
  render(<World lateBy={lateBy} />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: /^Start a working session for client/ }));
  const dialog = within(screen.getByRole("dialog"));
  await user.type(dialog.getByLabelText("Name"), "Juniper");
  return { user, dialog, sent,
    pick: (name: string) => user.click(dialog.getByRole("checkbox", { name })),
    list: () => dialog.queryByRole("list", { name: "Limits between roles" }),
    go: () => user.click(dialog.getByRole("button", { name: "Start working session" })),
    closed: () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull(), { timeout: 4_000 }) };
}
// An action of the same operator in another window.
async function elsewhere(body: IntentBody) {
  const view = await source.snapshot();
  return { ...body, policyVersion: view.policyVersion, operationId: `other-${++others}`, expectedVersion: view.version } as Intent;
}
const limits = async () => Object.fromEntries((await source.snapshot()).routes.map(rule => [`${rule.from} ${rule.to}`, rule.tier]));
const before = { "orchestrator builder": "B", "builder reviewer": "A", "builder orchestrator": "B" };

test("nothing is added unless a role is chosen", async () => {
  const { dialog, sent, go, closed, list } = await start();
  for (const name of ["Orchestrators", "Builders", "Reviewers"]) expect(dialog.getByRole("checkbox", { name })).not.toBeChecked();
  expect(list()).toBeNull();
  await go();
  await closed();
  expect(sent.map(intent => intent.kind)).toEqual(["grant"]);
  expect(await limits()).toEqual(before);
});

test("the page names each limit before, adds the missing ones at tier B and leaves the others", async () => {
  const { user, dialog, sent, pick, go, closed, list } = await start({ lateBy: 80 });
  await pick("Reviewers");
  // For a builder one direction has a limit already, and that one refuses text.
  expect(list()).toHaveTextContent("There is already a limit from builder to reviewer with tier A. It stays as it is. " +
    "No agent that is a builder may write text to a reviewer. Tier A refuses text. You can change it in Approvals.");
  expect(list()).toHaveTextContent("Adds a limit from reviewer to builder with tier B.");
  // The choice stays when the role changes, and the limits follow the role.
  await user.selectOptions(dialog.getByLabelText("Role"), "orchestrator");
  await pick("Orchestrators");
  expect(within(list()!).getAllByRole("listitem").map(item => item.querySelector("strong")!.textContent)).toEqual([
    "Adds a limit from orchestrator to orchestrator with tier B.",
    "Adds a limit from orchestrator to reviewer with tier B.",
    "Adds a limit from reviewer to orchestrator with tier B."]);
  expect(dialog.getByText(/It counts for every agent of the two roles, stays after this session/)).toBeVisible();
  expect(sent).toEqual([]);
  await go();
  await closed();
  expect(sent.map(intent => intent.kind)).toEqual(["grant", "route", "route", "route"]);
  expect(await limits()).toEqual({ ...before, "orchestrator orchestrator": "B", "orchestrator reviewer": "B", "reviewer orchestrator": "B" });
  // One operation each, so history and the checks are those of “Add limit”.
  expect(new Set(sent.map(intent => intent.operationId)).size).toBe(4);
  const { entries } = await source.history({ limit: 50 });
  expect(entries.filter(entry => entry.action === "route")).toHaveLength(3);
});

test("limits that are there already are not sent, and the page says that nothing changes", async () => {
  const { dialog, sent, pick, go, closed, list } = await start();
  await pick("Orchestrators");
  expect(list()!.textContent!.match(/It stays as it is/g)).toHaveLength(2);
  expect(list()).not.toHaveTextContent("Adds");
  expect(dialog.queryByText(/It counts for every agent/)).toBeNull();
  await go();
  await closed();
  expect(sent.map(intent => intent.kind)).toEqual(["grant"]);
});

test("a session at tier A is told that it can write nothing itself", async () => {
  const { user, dialog, pick } = await start();
  await pick("Reviewers");
  expect(dialog.queryByText(/starts at tier A/)).toBeNull();
  await user.selectOptions(dialog.getByLabelText("Permission tier"), "A");
  expect(dialog.getByText("This session starts at tier A, so it can hear from others but write no text itself.")).toBeVisible();
});

test("a limit that somebody else sets meanwhile is not overwritten, and the dialog says so", async () => {
  const { dialog, sent, pick, go } = await start({ answer: async (intent, real) => {
    const outcome = await real();
    if (intent.kind === "grant") {
      await source.submit(await elsewhere({ kind: "route", from: "reviewer", to: "builder", tier: "C", policyVersion: 0 }));
      // The page has seen it. Before that the service would refuse the older rules.
      await new Promise(done => setTimeout(done, 60));
    }
    return outcome;
  } });
  await pick("Reviewers");
  await go();
  expect(await dialog.findByRole("alert")).toHaveTextContent("Confirmed, but not everything after it was done." +
    "The limit from reviewer to builder was not added. There is one with tier C now, and it stays as it is.");
  expect(sent.filter(intent => intent.kind === "route")).toHaveLength(1);
  expect(await limits()).toEqual({ ...before, "reviewer builder": "C" });
  // The session is there, so it cannot be started a second time from here.
  expect(dialog.queryByRole("button", { name: "Start working session" })).toBeNull();
});

test("a refused limit and one without an answer are named, and the next one is still tried", async () => {
  let routes = 0;
  const { user, dialog, sent, pick, go } = await start({ answer: async (intent, real) => {
    if (intent.kind !== "route") return real();
    return ++routes === 1 ? { status: "denied", code: "failed", message: "Not this one." }
      : routes === 2 ? { status: "unknown", message: "Nothing came." } : real();
  } });
  await user.selectOptions(dialog.getByLabelText("Role"), "reviewer");
  await pick("Orchestrators");
  await pick("Reviewers");
  await go();
  const alert = await dialog.findByRole("alert");
  expect(alert).toHaveTextContent("The limit from reviewer to orchestrator was not added. Not this one.");
  expect(alert).toHaveTextContent("No answer about the limit from orchestrator to reviewer. It may have been added. Check it in Approvals.");
  expect(sent.map(intent => intent.kind)).toEqual(["grant", "route", "route", "route"]);
  expect(await limits()).toEqual({ ...before, "reviewer reviewer": "B" });
});

test("without a confirmed session no limit is added", async () => {
  const refused = await start({ answer: async () => ({ status: "denied", code: "stale", message: "The rules changed." }) });
  await refused.pick("Reviewers");
  await refused.go();
  expect(await refused.dialog.findByRole("alert")).toHaveTextContent("Not done. The rules changed.");
  expect(refused.sent).toHaveLength(1);
  cleanup();
  source.close();
  const lost = await start({ answer: async () => ({ status: "unknown", message: "Nothing came." }) });
  await lost.pick("Reviewers");
  await lost.go();
  expect(await lost.dialog.findByRole("alert"))
    .toHaveTextContent("No limit between roles was added. If the session has started, add them in Approvals.");
  expect(lost.sent).toHaveLength(1);
});

test("a service that takes no limits now says why, and nothing can be chosen", async () => {
  location.hash = "#/A/agents";
  source = previewSource("Joined chats");
  const view = await source.snapshot();
  view.capabilities.route = { available: false, reason: "Not here." };
  render(<WorkspaceProvider source={source} view={view} connection={{ state: "online" }}><OverlayRoot><Agents /></OverlayRoot></WorkspaceProvider>);
  await userEvent.setup().click(screen.getByRole("button", { name: /^Start a working session for client/ }));
  const offer = within(screen.getByRole("group", { name: /^Let it write to and hear from/ }));
  expect(offer.getByRole("checkbox", { name: "Builders" })).toBeDisabled();
  expect(offer.getByText("Not here.")).toBeVisible();
});
