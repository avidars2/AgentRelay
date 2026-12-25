import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { afterEach, expect, test } from "vitest";
import type { Intent, IntentBody, Outcome, Role, Scenario, Tier, WorkspaceView } from "../../contracts";
import { OverlayRoot } from "../../components/overlay";
import { previewSource } from "../../preview/source";
import type { PreviewSource } from "../../shared/preview";
import { WorkspaceProvider } from "../../shared/workspace";
import { Notices } from "../../shell/notices";
import { sections } from "./index";

const Agents = sections!.Agents!;
let source: PreviewSource;
afterEach(() => { cleanup(); source.close(); });

// The preview engine behind the real section. lateBy: the view arrives this much
// after the answer, as over the socket of the service.
function World({ lateBy, change }: { lateBy: number; change: (view: WorkspaceView) => void }) {
  const [view, setView] = useState<WorkspaceView>();
  useEffect(() => {
    void source.snapshot().then(first => { change(first); setView(first); });
    return source.subscribe(next => { if (lateBy) setTimeout(() => setView(next), lateBy); else setView(next); });
  }, [lateBy, change]);
  return view && <WorkspaceProvider source={source} view={view} connection={{ state: "online" }}>
    <OverlayRoot><main id="content" tabIndex={-1}><Agents /></main><Notices /></OverlayRoot></WorkspaceProvider>;
}
const same = () => {};

let others = 0;
async function start({ lateBy = 0, answer, change = same, scenario = "Joined chats" }: { lateBy?: number; scenario?: Scenario;
  // Only what the page shows first. The engine behind it stays as it is.
  change?: (view: WorkspaceView) => void; answer?: (intent: Intent, real: () => Promise<Outcome>) => Promise<Outcome> } = {}) {
  location.hash = "#/A/agents";
  source = previewSource(scenario);
  const sent: Intent[] = [];
  const real = source.submit;
  source.submit = intent => { sent.push(intent); return answer ? answer(intent, () => real(intent)) : real(intent); };
  render(<World lateBy={lateBy} change={change} />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: /^Start a working session for client/ }));
  const dialog = within(screen.getByRole("dialog"));
  await user.type(dialog.getByLabelText("Name"), "Juniper");
  return { user, dialog, sent,
    pick: (name: string) => user.click(dialog.getByRole("checkbox", { name })),
    list: () => dialog.queryByRole("list", { name: "Role communication limits" }),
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
    "No agent that is a builder may write messages to a reviewer. Tier A refuses messages. You can change it in Approvals.");
  expect(list()).toHaveTextContent("Adds a limit from reviewer to builder with tier B.");
  // The choice stays when the role changes, and the limits follow the role.
  await user.selectOptions(dialog.getByLabelText("Role"), "orchestrator");
  await pick("Orchestrators");
  expect(within(list()!).getAllByRole("listitem").map(item => item.querySelector("strong")!.textContent)).toEqual([
    "Adds a limit from orchestrator to orchestrator with tier B.",
    "Adds role communication limits in both directions between orchestrator and reviewer, with tier B."]);
  expect(dialog.getByText(/It counts for every agent of the two roles and stays after this working session/)).toBeVisible();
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
  expect(lines(list()!)).toEqual(["There are already role communication limits in both directions between builder and orchestrator, " +
    "with tier B. They stay as they are. An agent of either role may write messages to the other, unless its own tier is A."]);
  expect(list()).not.toHaveTextContent("Adds");
  expect(dialog.queryByText(/It counts for every agent/)).toBeNull();
  await go();
  await closed();
  expect(sent.map(intent => intent.kind)).toEqual(["grant"]);
});

test("a pair with limits both ways is one line, and different tiers are named by their direction", async () => {
  const set = (there: Tier, back: Tier) => (view: WorkspaceView) => {
    view.routes = [{ from: "builder", to: "reviewer", tier: there }, { from: "reviewer", to: "builder", tier: back }];
  };
  const refuses = "Tier A refuses messages. You can change it in Approvals.";
  const both = "role communication limits in both directions between builder and reviewer";
  const cases: [(view: WorkspaceView) => void, string[]][] = [
    [set("C", "C"), [`There are already ${both}, with tier C. They stay as they are. An agent of either role may write messages to the other, unless its own tier is A.`]],
    [set("A", "A"), [`There are already ${both}, with tier A. They stay as they are. No agent of one role may write a message to the other. ${refuses}`]],
    [set("B", "A"), [`There are already ${both}. They stay as they are.` +
      "From builder to reviewer, tier B: An agent that is a builder may write messages to a reviewer, unless its own tier is A." +
      `From reviewer to builder, tier A: No agent that is a reviewer may write messages to a builder. ${refuses}`,
    "From builder to reviewer, tier B: An agent that is a builder may write messages to a reviewer, unless its own tier is A.",
    `From reviewer to builder, tier A: No agent that is a reviewer may write messages to a builder. ${refuses}`]],
    [noLimits, [`Adds ${both}, with tier B. An agent of either role may write messages to the other, unless its own tier is A.`]]
  ];
  for (const [change, wanted] of cases) {
    const { pick, list } = await start({ change });
    await pick("Reviewers");
    expect(lines(list()!)).toEqual(wanted);
    cleanup();
    source.close();
  }
});

test("a session at tier A is told that it can write nothing itself", async () => {
  const { user, dialog, pick } = await start();
  await pick("Reviewers");
  expect(dialog.queryByText(/starts at tier A/)).toBeNull();
  await user.selectOptions(dialog.getByLabelText("Permission tier"), "A");
  expect(dialog.getByText("This working session starts at tier A, so it can hear from others but write no messages itself.")).toBeVisible();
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
    .toHaveTextContent("No role communication limit was added. If the working session has started, add them in Approvals.");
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

const noLimits = (view: WorkspaceView) => { view.routes = []; };
const atTierC = (...ids: string[]) => (view: WorkspaceView) => {
  noLimits(view);
  for (const agent of view.agents) agent.tier = ids.includes(agent.id) ? "C" : "B";
};
const lines = (list: HTMLElement) => within(list).getAllByRole("listitem").map(item => item.textContent);

test("only the limit from orchestrator to builder says what it does to tasks, and whom it holds back", async () => {
  const { user, dialog, pick, list } = await start({ change: atTierC("iris") });
  const already = "Now they ask already, because no orchestrator and builder are both at tier C.";
  await pick("Orchestrators");
  await pick("Reviewers");
  const tasks = "Tasks from orchestrators to builders then ask you before push and merge too.";
  // One side at tier C changes nothing, because the narrowest tier counts.
  const own = lines(list()!).filter(text => text!.includes("Tasks from"));
  expect(own).toHaveLength(1);
  expect(own[0]).toMatch(/^Adds role communication limits in both directions between builder and orchestrator, with tier B\./);
  expect(own[0]!.endsWith(already)).toBe(true);
  expect(list()).not.toHaveTextContent(tasks);
  // With the new session both sides have one.
  await user.selectOptions(dialog.getByLabelText("Permission tier"), "C");
  expect(list()).toHaveTextContent(`${tasks} Now they do not where both agents are at tier C: Iris, Juniper.`);
  expect(list()).not.toHaveTextContent(already);
  expect(dialog.queryByText(/caps the work/)).toBeNull();
  // Without that direction nothing changes for tasks.
  await pick("Orchestrators");
  expect(list()).not.toHaveTextContent("Tasks from");
});

test("the note about tasks also stands when only the direction from orchestrator to builder is new", async () => {
  const only = (from: Role, to: Role) => (view: WorkspaceView) => {
    atTierC("iris", "sable")(view);
    view.routes = [{ from, to, tier: "B" }];
  };
  const first = await start({ change: only("builder", "orchestrator") });
  await first.pick("Orchestrators");
  const [there, back, ...more] = lines(first.list()!);
  expect(more).toEqual([]);
  expect(there).toMatch(/^There is already a limit from builder to orchestrator with tier B\./);
  expect(there).not.toContain("Tasks from");
  expect(back).toMatch(/^Adds a limit from orchestrator to builder with tier B\./);
  expect(back).toContain("Tasks from orchestrators to builders then ask you before push and merge too. " +
    "Now they do not where both agents are at tier C: Iris, Sable.");
  cleanup();
  source.close();
  // The other direction alone changes nothing for tasks.
  const second = await start({ change: only("orchestrator", "builder") });
  await second.pick("Orchestrators");
  expect(lines(second.list()!)).toHaveLength(2);
  expect(second.list()).not.toHaveTextContent("Tasks from");
});

test("agents that are at tier C already are named too, and an existing limit takes nothing away", async () => {
  const first = await start({ change: atTierC("iris", "sable") });
  await first.pick("Orchestrators");
  expect(first.list()).toHaveTextContent("Now they do not where both agents are at tier C: Iris, Sable.");
  cleanup();
  source.close();
  const second = await start();
  await second.pick("Orchestrators");
  expect(second.list()).not.toHaveTextContent("Tasks from");
});

test("starting a session always says that approvals end", async () => {
  const { dialog } = await start();
  expect(dialog.getByRole("region", { name: "What changes" })).toHaveTextContent("Approvals you gave for work that has not started end.");
});

test("for a chat on another computer the offer says that its limits count here only", async () => {
  const { dialog, pick } = await start({ scenario: "Paired computers" });
  await pick("Reviewers");
  const offer = dialog.getByRole("group", { name: /^Let it write to/ });
  expect(offer).toHaveTextContent("These limits count on this computer only. The operator of Design PC has to add them there as well.");
  cleanup();
  source.close();
  const here = await start();
  await here.pick("Reviewers");
  expect(here.dialog.queryByText(/count on this computer only/)).toBeNull();
});

const gate = () => { let open!: () => void; return { wait: new Promise<void>(done => { open = done; }), open: () => open() }; };
test("while the limits are sent the button says Close, and a limit that was skipped after that is in a notice", async () => {
  const { wait, open } = gate();
  const { user, dialog, sent, pick, go } = await start({ answer: async (intent, real) => {
    const outcome = await real();
    if (intent.kind === "grant") {
      await wait;
      await source.submit(await elsewhere({ kind: "route", from: "reviewer", to: "builder", tier: "A", policyVersion: 0 }));
      await new Promise(done => setTimeout(done, 60));
    }
    return outcome;
  } });
  await pick("Reviewers");
  await go();
  // No answer to the start yet. If it is refused, no limit follows.
  expect(dialog.queryByText("If you close this, the limits are still added.")).toBeNull();
  expect(dialog.queryByRole("button", { name: "Keep as is" })).toBeNull();
  await user.click(dialog.getByRole("button", { name: "Close" }));
  open();
  expect(await screen.findByText("The limit from reviewer to builder was not added. There is one with tier A now, and it stays as it is.")).toBeVisible();
  // Only the one of the other window.
  expect(sent.filter(intent => intent.kind === "route")).toHaveLength(1);
});

test("once the session has started, the dialog says that closing it does not stop the limits", async () => {
  const { wait, open } = gate();
  const { dialog, pick, go, closed } = await start({ answer: async (intent, real) => {
    if (intent.kind === "route") await wait;
    return real();
  } });
  await pick("Reviewers");
  await go();
  expect(await dialog.findByText("If you close this, the limits are still added.")).toBeVisible();
  expect(dialog.getByRole("button", { name: "Close" })).toBeVisible();
  open();
  await closed();
  expect((await limits())["reviewer builder"]).toBe("B");
});

test("a session start without an answer tells a closed dialog's operator that no limit follows", async () => {
  const { wait, open } = gate();
  const { user, dialog, pick, go } = await start({ answer: async () => { await wait; return { status: "unknown", message: "Nothing came." }; } });
  await pick("Reviewers");
  await go();
  await user.click(dialog.getByRole("button", { name: "Close" }));
  open();
  expect(await screen.findByText("No role communication limit was added. If the working session has started, add them in Approvals.")).toBeVisible();
});

test("the dialog does not call its own limits a change of somebody else, and still names a real one", async () => {
  const said = () => screen.queryByText(/access rules changed after you opened this/);
  let shownWhile: boolean[] = [];
  const { dialog, pick, go } = await start({ answer: async (intent, real) => {
    if (intent.kind === "route" && intent.to === "orchestrator") return { status: "denied", code: "failed", message: "Not this one." };
    const outcome = await real();
    // The page has drawn the new rules by then.
    await new Promise(done => setTimeout(done, 60));
    shownWhile.push(said() !== null);
    return outcome;
  } });
  const user = userEvent.setup();
  await user.selectOptions(dialog.getByLabelText("Role"), "reviewer");
  await pick("Builders");
  await pick("Orchestrators");
  await go();
  expect(await dialog.findByRole("alert", {}, { timeout: 4_000 })).toHaveTextContent("Not this one.");
  expect((await source.snapshot()).routes).not.toHaveLength(Object.keys(before).length);
  expect(shownWhile.length).toBeGreaterThan(1);
  expect(shownWhile).not.toContain(true);
  expect(said()).toBeNull();
  cleanup();
  source.close();
  await start();
  await source.submit(await elsewhere({ kind: "route", from: "reviewer", to: "builder", tier: "B", policyVersion: 0 }));
  await waitFor(() => expect(said()).toBeVisible());
});
