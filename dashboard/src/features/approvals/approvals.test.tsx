import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState, type ReactNode } from "react";
import { afterEach, expect, test } from "vitest";
import {
  sections, type Connection, type Intent, type IntentBody, type Scenario, type WorkspaceView
} from "../../contracts";
import { OverlayRoot } from "../../components/overlay";
import { seed } from "../../fixtures";
import { apply } from "../../preview/engine";
import { previewSource } from "../../preview/source";
import { tierText } from "../../shared/format";
import type { PreviewSource } from "../../shared/preview";
import { useWorkspace, WorkspaceProvider } from "../../shared/workspace";
import { App } from "../../shell/app";
import { Notices } from "../../shell/notices";
import { SectionView } from "../../shell/section";
import { ApprovalQueue, FreezeControl, globals, sections as provided } from "./index";
import { rejectedForNow } from "./model";

const opened: PreviewSource[] = [];
afterEach(() => {
  cleanup();
  for (const source of opened.splice(0)) source.close();
});

let api!: ReturnType<typeof useWorkspace>;
function Grab() { api = useWorkspace(); return null; }

// The real preview engine behind the real section, with the global control
// in a bar like the shell's. Sections of other features may have headers of
// their own, so the bar is found by its class, never by the banner role.
function World({ source, children }: { source: PreviewSource; children?: ReactNode }) {
  const [view, setView] = useState<WorkspaceView>();
  const [connection, setConnection] = useState<Connection>({ state: "connecting" });
  useEffect(() => {
    const offView = source.subscribe(setView);
    const offConnection = source.watchConnection(setConnection);
    void source.snapshot().then(first => setView(old => old ?? first));
    return () => { offView(); offConnection(); };
  }, [source]);
  if (!view) return null;
  return <WorkspaceProvider source={source} view={view} connection={connection}>
    <OverlayRoot><Grab /><div className="shell-bar"><FreezeControl /></div>
      {children ?? <SectionView />}<Notices /></OverlayRoot>
  </WorkspaceProvider>;
}

function source(scenario: Scenario) {
  const made = previewSource(scenario);
  opened.push(made);
  const sent: Intent[] = [];
  const submit = made.submit;
  made.submit = intent => { sent.push(intent); return submit(intent); };
  return { source: made, sent, direct: submit };
}
async function open(scenario: Scenario, { children, at = "approvals" }: { children?: ReactNode; at?: string } = {}) {
  location.hash = `#/A/${at}`;
  const world = source(scenario);
  render(<World source={world.source}>{children}</World>);
  await waitFor(() => bar());
  return { ...world, user: userEvent.setup(),
    // Something that happens without this operator, such as a second window.
    elsewhere: (body: (view: WorkspaceView) => IntentBody) => act(async () => {
      const view = await world.source.snapshot();
      const outcome = await world.direct({ operationId: `elsewhere-${view.version}`, expectedVersion: view.version, ...body(view) });
      expect(outcome.status).toBe("confirmed");
    }) };
}

const settle = () => act(() => new Promise(done => setTimeout(done, 20)));
const bar = () => {
  const found = document.querySelector<HTMLElement>(".shell-bar");
  if (!found) throw Error("The bar is not on the page");
  return within(found);
};
const main = () => within(screen.getByRole("main"));
const dialog = () => within(screen.getByRole("dialog"));
const queue = () => within(screen.getByRole("list", { name: /wait for your decision/ })).getAllByRole("button");
// In the open dialog if there is one, else on the page.
const fact = (name: string) => within(screen.queryByRole("dialog") ?? document.body)
  .getByText(name, { selector: "dt" }).nextElementSibling;
const pressed = (group: string) => within(screen.getByRole("group", { name: group }))
  .getByRole("button", { pressed: true });
const listed = (title: RegExp) => screen.getByRole("heading", { name: title }).parentElement!;
async function pick(user: ReturnType<typeof userEvent.setup>, action: RegExp) {
  await user.click(queue().find(row => action.test(row.textContent))!);
}
async function decide(user: ReturnType<typeof userEvent.setup>, button: string, note: string) {
  await user.click(main().getByRole("button", { name: button }));
  await user.type(dialog().getByRole("textbox"), note);
  await user.click(dialog().getByRole("button", { name: button }));
}

test("the feature provides the Approvals section and one global control", () => {
  expect(Object.keys(provided!)).toEqual(["Approvals"]);
  expect(globals).toEqual([FreezeControl]);
});

test("the inbox shows requester, target, action, scope, revision, tier and impact before any decision", async () => {
  const { user, sent } = await open("Approvals pending");
  expect(queue()).toHaveLength(5);
  expect(queue()[0]).toHaveTextContent("Assign “Collect the press kit images”");
  expect(queue()[0]).toHaveAttribute("aria-current", "true");
  expect(screen.getByRole("article", { name: "Assign “Collect the press kit images”" })).toBeVisible();

  await pick(user, /Start build work/);
  expect(screen.getByRole("article", { name: "Start build work for “Package the canyon map”" })).toBeVisible();
  expect(fact("Requested by")).toHaveTextContent("Flint, primary builder");
  expect(fact("Target")).toHaveTextContent("example-game");
  expect(fact("Scope")).toHaveTextContent("build, canyon-map, package-cache");
  expect(fact("Revision")).toHaveTextContent("1");
  expect(fact("Tier")).toHaveTextContent("Tier A · Ask before any work");
  expect(fact("Impact")).toHaveTextContent("Uses the reserved build files until the build ends.");
  expect(fact("Instruction")).toHaveTextContent("Package the canyon map from the merged revision");

  await pick(user, /Confirm the deploy result/);
  expect(fact("Reported result")).toHaveTextContent("The page is live. Please open it and check the images.");
  expect(main().getByRole("button", { name: "Confirm result" })).toBeVisible();
  expect(sent).toEqual([]);
});

test("an approval names the versions the operator saw, takes a note and shows the service's confirmation", async () => {
  const { user, sent } = await open("Approvals pending");
  await pick(user, /Start build work/);
  await user.click(main().getByRole("button", { name: "Approve" }));
  expect(screen.getByRole("dialog", { name: "Approve this request" })).toBeVisible();
  expect(fact("Action")).toHaveTextContent("Start build work for “Package the canyon map”");
  expect(fact("Requested by")).toHaveTextContent("Flint, primary builder");
  expect(fact("Impact")).toHaveTextContent("Uses the reserved build files");
  const confirm = dialog().getByRole("button", { name: "Approve" });
  expect(confirm).not.toHaveAttribute("aria-disabled");
  expect(dialog().getByLabelText(/What you checked/)).toHaveAccessibleName(/Optional\. Recorded with your decision\./);
  expect(dialog().getByLabelText(/What you checked/)).not.toBeRequired();
  expect(dialog().getByLabelText(/What you checked/)).toHaveValue("");
  expect(sent).toEqual([]);

  await user.type(dialog().getByLabelText(/What you checked/), "The merged revision is tagged.");
  await user.click(confirm);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ kind: "decide", approvalId: "gate-demo-1-3", approved: true,
    note: "The merged revision is tagged.", taskId: "demo-1", taskVersion: 3, policyVersion: 11 });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(main().getByText("Confirmed by the service.").parentElement)
    .toHaveTextContent("Approved the build work for “Package the canyon map”.");
  expect(queue()).toHaveLength(4);
  // Nothing moves to another request by itself.
  expect(main().getByText(/no longer waiting/)).toBeVisible();
  expect(main().queryByRole("article")).toBeNull();
  await user.click(main().getByRole("button", { name: "Show the next of 4 requests" }));
  expect(screen.getByRole("article", { name: "Assign “Collect the press kit images”" })).toBeVisible();
});

test("the request shown by default is pinned: decided elsewhere, the detail says so and shows no other request", async () => {
  const { elsewhere } = await open("Approvals pending");
  await waitFor(() => expect(api.selection.approval).toBe("gate-press-kit-1"));
  expect(screen.getByRole("article", { name: "Assign “Collect the press kit images”" })).toBeVisible();
  await elsewhere(view => {
    const request = view.approvals.find(item => item.taskId === "press-kit")!;
    return { kind: "decide", approvalId: request.id, approved: true, note: "Fine.", taskId: request.taskId,
      taskVersion: request.taskVersion, policyVersion: view.policyVersion };
  });
  expect(queue()).toHaveLength(4);
  expect(main().getByText(/no longer waiting/)).toBeVisible();
  expect(main().queryByRole("article")).toBeNull();
  expect(main().queryByRole("button", { name: /Approve|Confirm result|Reject/ })).toBeNull();
});

test("an approval without a note stores none, and the task and History show the decision", async () => {
  const { user, sent } = await open("Approvals pending");
  for (const [action, taskId, note] of [[/Start build work/, "demo-1", ""], [/Assign/, "press-kit", "   "]] as const) {
    await pick(user, action);
    await user.click(main().getByRole("button", { name: "Approve" }));
    if (note) await user.type(dialog().getByRole("textbox"), note);
    await user.click(dialog().getByRole("button", { name: "Approve" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent.at(-1)).toMatchObject({ kind: "decide", approved: true, taskId });
    expect(sent.at(-1)).not.toHaveProperty("note");
    expect(main().getByText("Confirmed by the service.")).toBeVisible();
  }
  expect(api.view.tasks.find(item => item.id === "press-kit")!.evidence).toBeNull();
  act(() => api.go("Tasks", { task: "press-kit" }));
  expect(main().getByText("Latest evidence").parentElement).toHaveTextContent("None recorded");
  act(() => api.go("History"));
  const [entry] = within(await screen.findByRole("list", { name: "Activity, newest first" })).getAllByRole("listitem");
  expect(entry).toHaveTextContent(/^.*You.*Approved.*Collect the press kit images/);
  expect(entry).not.toHaveTextContent(/Evidence|undefined/);
});

test("a confirmed result needs what was checked, and nothing stands there before", async () => {
  const { user, sent } = await open("Approvals pending");
  await pick(user, /Confirm the deploy result/);
  await user.click(main().getByRole("button", { name: "Confirm result" }));
  const field = dialog().getByLabelText(/What you checked/), confirm = dialog().getByRole("button", { name: "Confirm result" });
  expect(field).toBeRequired();
  expect(field).toHaveValue("");
  expect(field).not.toHaveAccessibleName(/Optional/);
  await user.type(field, "  ");
  expect(confirm).toHaveAttribute("aria-disabled", "true");
  await user.click(confirm);
  expect(sent).toEqual([]);
  await user.type(field, "Opened the page.");
  await user.click(confirm);
  expect(sent[0]).toMatchObject({ kind: "decide", approved: true, note: "Opened the page." });
});

test("a rejection starts with a reason that can be sent, replaced and not left out", async () => {
  const { user, sent } = await open("Approvals pending");
  await pick(user, /Start build work/);
  const reject = () => dialog().getByRole("button", { name: "Reject" });
  const field = () => dialog().getByLabelText(/Reason for the rejection/);
  await user.click(main().getByRole("button", { name: "Reject" }));
  expect(field()).toHaveValue(rejectedForNow);
  await user.clear(field());
  for (const text of ["", "  "]) {
    if (text) await user.type(field(), text);
    expect(reject()).toHaveAttribute("aria-disabled", "true");
    await user.click(reject());
  }
  expect(sent).toEqual([]);
  await user.click(dialog().getByRole("button", { name: "Keep as is" }));
  // An approval opened after it starts empty, and a new rejection starts with the reason again.
  await user.click(main().getByRole("button", { name: "Approve" }));
  expect(dialog().getByRole("textbox")).toHaveValue("");
  await user.click(dialog().getByRole("button", { name: "Keep as is" }));
  await user.click(main().getByRole("button", { name: "Reject" }));
  await user.click(reject());
  expect(sent[0]).toMatchObject({ approved: false, note: rejectedForNow });
  expect(api.view.tasks.find(item => item.id === "demo-1")).toMatchObject({ hold: "blocked", evidence: rejectedForNow });

  await pick(user, /Start merge work/);
  await user.click(main().getByRole("button", { name: "Reject" }));
  await user.clear(field());
  await user.type(field(), "The fix is not reviewed yet.");
  await user.click(reject());
  expect(sent[1]).toMatchObject({ approved: false, note: "The fix is not reviewed yet." });
});

test("a rejection needs a reason and puts the task on hold", async () => {
  const { user, sent } = await open("Approvals pending");
  await pick(user, /Start merge work/);
  await user.click(main().getByRole("button", { name: "Reject" }));
  expect(dialog().getByText(/puts the task on hold/)).toBeVisible();
  await user.type(dialog().getByLabelText(/Reason for the rejection/), "The fix is not reviewed yet.");
  await user.click(dialog().getByRole("button", { name: "Reject" }));
  expect(sent[0]).toMatchObject({ kind: "decide", approved: false, taskId: "seam-merge", taskVersion: 3 });
  expect(main().getByText("Confirmed by the service.").parentElement)
    .toHaveTextContent("Rejected “Merge the seam fix”. It is on hold until you resolve it.");
  expect(listed(/Also waiting for you in Tasks/)).toHaveTextContent("Merge the seam fixBlocked");
});

test("a stale decision is refused, shown as refused, and decided again on the current version", async () => {
  const { user, sent, source } = await open("Approvals pending");
  await pick(user, /Start build work/);
  source.failNext("version_conflict");
  await decide(user, "Approve", "Checked.");
  expect(dialog().getByRole("alert")).toHaveTextContent(/Not done.*changed after you opened it/);
  await user.click(dialog().getByRole("button", { name: "Keep as is" }));
  expect(main().queryByText("Confirmed by the service.")).toBeNull();
  expect(main().getByText("Refused by the service. Nothing was decided.").parentElement)
    .toHaveTextContent("changed after you opened it");
  expect(queue()).toHaveLength(5);
  // The same request, now at the version that somebody else made.
  expect(main().getByText(/This request changed while it was open here/)).toBeVisible();
  expect(screen.getByRole("article", { name: "Start build work for “Package the canyon map”" })).toBeVisible();

  await decide(user, "Approve", "Checked again.");
  expect(sent.map(intent => "taskVersion" in intent && intent.taskVersion)).toEqual([3, 4]);
  expect(sent[1]).toMatchObject({ approvalId: "gate-demo-1-4", note: "Checked again." });
  expect(main().getByText("Confirmed by the service.")).toBeVisible();
  expect(queue()).toHaveLength(4);
});

test("after a refusal the dialog shows the latest state before it sends again", async () => {
  const { user, sent, source } = await open("Approvals pending");
  await pick(user, /Start research work/);
  source.failNext("version_conflict");
  await decide(user, "Approve", "Only reads files.");
  await user.click(dialog().getByRole("button", { name: /latest state/ }));
  expect(fact("Action")).toHaveTextContent("Start research work");
  await user.click(dialog().getByRole("button", { name: "Approve" }));
  expect(sent[1]).toMatchObject({ approvalId: "gate-load-stall-6", taskVersion: 6 });
  expect(sent[1]!.operationId).not.toBe(sent[0]!.operationId);
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a lost answer is never shown as a decision and is settled by retrying the same request", async () => {
  const { user, sent, source } = await open("Approvals pending");
  await pick(user, /Start build work/);
  source.failNext("lost_reply");
  await decide(user, "Approve", "Checked.");
  expect(dialog().getByRole("alert")).toHaveTextContent("No answer. It may have happened.");
  expect(dialog().queryByRole("button", { name: "Approve" })).toBeNull();
  await user.click(dialog().getByRole("button", { name: "Close" }));
  expect(main().queryByText("Confirmed by the service.")).toBeNull();
  expect(main().getByText("No answer yet.").parentElement)
    .toHaveTextContent("Your approval for “Package the canyon map” may have happened.");
  expect(main().getByText(/no longer waiting/)).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Retry same request" }));
  expect(sent[1]).toEqual(sent[0]);
  expect(main().queryByText("No answer yet.")).toBeNull();
  expect(screen.getByText("Confirmed")).toBeVisible();
});

test("Freeze all is in the bar of every section and design, and freezing is one confirmed action", async () => {
  const user = userEvent.setup();
  location.hash = "#/A/overview/normal-day";
  const { source: preview, sent } = source("Normal day");
  render(<App source={preview} />);
  const nav = within(await screen.findByRole("navigation", { name: "Sections" }));
  for (const section of sections) {
    await user.click(nav.getByRole("button", { name: new RegExp(`^${section}`) }));
    expect(bar().getByRole("button", { name: "Freeze all" })).toBeVisible();
  }
  await user.click(screen.getByRole("radio", { name: /^C/ }));
  await user.click(bar().getByRole("button", { name: "Freeze all" }));
  expect(screen.getByRole("dialog", { name: "Freeze all" })).toBeVisible();
  expect(dialog().getByText("New dispatch stops.")).toBeVisible();
  expect(dialog().getByText("Messages and wake-ups stop too.").parentElement)
    .toHaveTextContent("No message is handed to an agent and no chat is woken until you resume. New messages wait");
  expect(dialog().getByText("Reporting still works.")).toBeVisible();
  expect(dialog().getByText("Work in flight is not interrupted.").parentElement)
    .toHaveTextContent("The freeze leaves 3 tasks in flight as they are");
  expect(sent).toEqual([]);
  await user.click(dialog().getByRole("button", { name: "Freeze all" }));
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ kind: "freeze", enabled: true });
  expect(screen.queryByRole("dialog")).toBeNull();

  for (const section of sections) {
    await user.click(nav.getByRole("button", { name: new RegExp(`^${section}`) }));
    expect(bar().getByRole("button", { name: /^Frozen. 3 tasks in flight, 7 held back/ })).toBeVisible();
    expect(bar().getByRole("button", { name: "Resume work" })).toBeVisible();
    expect(bar().queryByRole("button", { name: "Freeze all" })).toBeNull();
  }
  await user.click(bar().getByRole("button", { name: /^Frozen/ }));
  expect(screen.getByRole("main", { name: "Approvals" })).toBeVisible();
  expect(screen.getByRole("region", { name: "Frozen work" })).toBeVisible();
});

test("while frozen, work in flight and held work are listed apart, results can be confirmed and new work cannot start", async () => {
  const { user, sent } = await open("Approvals pending");
  expect(screen.queryByRole("region", { name: "Frozen work" })).toBeNull();
  await user.click(bar().getByRole("button", { name: "Freeze all" }));
  await user.click(dialog().getByRole("button", { name: "Freeze all" }));
  expect(main().getByText(/Dispatch is frozen/)).toBeVisible();
  expect(listed(/In flight, not interrupted \(1\)/)).toHaveTextContent("Publish the launch pageNeeds checkingFlint");
  const held = listed(/Held back until you resume \(7\)/);
  expect(held).toHaveTextContent("Package the canyon mapAcceptedFlint");
  expect(held).toHaveTextContent("Collect the press kit imagesNot sentNo owner yet");
  expect(held).not.toHaveTextContent("Publish the launch page");

  // New dispatch: unavailable with the reason, and nothing is sent.
  await pick(user, /Start build work/);
  const approve = main().getByRole("button", { name: "Approve" });
  expect(approve).toHaveAttribute("aria-disabled", "true");
  expect(approve).toHaveAccessibleDescription("Everything is frozen. Resume before you approve new work.");
  await user.click(approve);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(main().getByRole("button", { name: "Reject" })).not.toHaveAttribute("aria-disabled");

  // Reporting: the result of work in flight can still be confirmed.
  await pick(user, /Confirm the deploy result/);
  await decide(user, "Confirm result", "Opened the page on a phone.");
  expect(sent.at(-1)).toMatchObject({ kind: "decide", approved: true, taskId: "site-publish" });
  expect(main().getByText("Confirmed by the service.").parentElement)
    .toHaveTextContent("You checked “Publish the launch page”. It is done.");
  expect(listed(/In flight, not interrupted \(0\)/)).toHaveTextContent("Nothing is in flight.");

  // Resuming is explicit and confirmed.
  await user.click(main().getByRole("button", { name: "Resume work" }));
  expect(dialog().getByText("Dispatch starts again.").parentElement)
    .toHaveTextContent("The freeze no longer holds back 7 tasks");
  expect(sent.filter(intent => intent.kind === "freeze")).toHaveLength(1);
  await user.click(dialog().getByRole("button", { name: "Resume work" }));
  expect(sent.at(-1)).toMatchObject({ kind: "freeze", enabled: false });
  expect(screen.queryByRole("region", { name: "Frozen work" })).toBeNull();
  expect(bar().getByRole("button", { name: "Freeze all" })).toBeVisible();
  expect(main().getByText(/Dispatch is running/)).toBeVisible();
});

test("frozen without a connection: the state stays visible and Resume work says why it is unavailable", async () => {
  const { user, sent, source } = await open("Approvals pending");
  await user.click(bar().getByRole("button", { name: "Freeze all" }));
  await user.click(dialog().getByRole("button", { name: "Freeze all" }));
  act(() => source.setService(false));
  expect(bar().getByRole("button", { name: /^Frozen. 1 task in flight, 7 held back/ })).toBeVisible();
  for (const resume of [bar().getByRole("button", { name: "Resume work" }), main().getByRole("button", { name: "Resume work" })]) {
    expect(resume).toHaveAttribute("aria-disabled", "true");
    expect(resume).toHaveAccessibleDescription(/Not connected to the workspace service/);
    await user.click(resume);
    expect(screen.queryByRole("dialog")).toBeNull();
  }
  expect(sent).toHaveLength(1);
  act(() => source.setService(true));
  expect(bar().getByRole("button", { name: "Resume work" })).not.toHaveAttribute("aria-disabled");
});

test("freeze and resume work by keyboard alone, and focus returns to the control", async () => {
  const { user, sent } = await open("Normal day");
  bar().getByRole("button", { name: "Freeze all" }).focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("dialog", { name: "Freeze all" })).toBeVisible();
  await user.keyboard("{Escape}");
  await settle();
  expect(sent).toEqual([]);
  expect(bar().getByRole("button", { name: "Freeze all" })).toHaveFocus();

  await user.keyboard("{Enter}");
  dialog().getByRole("button", { name: "Freeze all" }).focus();
  await user.keyboard("{Enter}");
  await settle();
  expect(sent[0]).toMatchObject({ kind: "freeze", enabled: true });
  expect(bar().getByRole("button", { name: "Resume work" })).toHaveFocus();

  await user.keyboard("{Enter}");
  dialog().getByRole("button", { name: "Resume work" }).focus();
  await user.keyboard("{Enter}");
  await settle();
  expect(sent[1]).toMatchObject({ kind: "freeze", enabled: false });
  expect(bar().getByRole("button", { name: "Freeze all" })).toHaveFocus();
});

test("turning freeze on is never refused as stale, but a stale resume is", async () => {
  const { user, sent, source } = await open("Approvals pending");
  source.failNext("version_conflict");
  await user.click(bar().getByRole("button", { name: "Freeze all" }));
  await user.click(dialog().getByRole("button", { name: "Freeze all" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(bar().getByRole("button", { name: /^Frozen/ })).toBeVisible();

  source.failNext("version_conflict");
  await user.click(bar().getByRole("button", { name: "Resume work" }));
  await user.click(dialog().getByRole("button", { name: "Resume work" }));
  expect(dialog().getByRole("alert")).toHaveTextContent(/Not done.*access rules changed/);
  expect(dialog().getByText(/This changed after you opened it/)).toBeVisible();
  await user.click(dialog().getByRole("button", { name: /latest state/ }));
  await user.click(dialog().getByRole("button", { name: "Resume work" }));
  expect(sent.map(intent => intent.kind === "freeze" && intent.enabled)).toEqual([true, false, false]);
  expect(bar().getByRole("button", { name: "Freeze all" })).toBeVisible();
});

test("conflicting instructions: an empty inbox says so and a freeze keeps the held conflicts apart", async () => {
  const { user } = await open("Conflicting instructions");
  expect(main().getAllByText("Nothing waits for your decision.").length).toBeGreaterThan(0);
  expect(main().queryByRole("button", { name: "Approve" })).toBeNull();
  const elsewhere = listed(/Also waiting for you in Tasks \(3\)/);
  expect(elsewhere).toHaveTextContent("Package the canyon mapConflicting instructions");
  expect(elsewhere).toHaveTextContent("Bake the canyon lightingPartly done");
  expect(within(screen.getByRole("row", { name: /^Rowan/ })).getByText("Paused")).toBeVisible();

  await user.click(bar().getByRole("button", { name: "Freeze all" }));
  expect(dialog().getByText("Work in flight is not interrupted.").parentElement)
    .toHaveTextContent("The freeze leaves 2 tasks in flight as they are: Bake the canyon lighting, Find the cause of the loading stall.");
  await user.click(dialog().getByRole("button", { name: "Freeze all" }));
  const flying = listed(/In flight, not interrupted \(2\)/);
  expect(flying).toHaveTextContent("Bake the canyon lightingPartly doneSable");
  expect(flying).toHaveTextContent("Find the cause of the loading stallStoppingFlint");
  expect(listed(/Held back until you resume/)).toHaveTextContent("Package the canyon mapConflicting instructionsFlint");
});

test("a raise says that waiting tasks still ask, and the request then says why", async () => {
  const { user, source: preview } = await open("Normal day");
  const still = "A task that waits for your approval now, or needed it when it was sent, still asks.";
  const waits = async () => (await preview.snapshot()).approvals.filter(item => item.kind === "work" && item.requester === "flint");
  const [asked] = await waits();
  expect(asked!.tier).toBe("B");
  await user.click(within(screen.getByRole("group", { name: "Tier of Flint" })).getByRole("button", { name: "Tier A" }));
  expect(dialog().queryByText(still)).toBeNull();
  await user.click(dialog().getByRole("button", { name: "Keep as is" }));
  for (const name of ["Iris", "Flint"]) {
    await user.click(within(screen.getByRole("group", { name: `Tier of ${name}` })).getByRole("button", { name: "Tier C" }));
    expect(dialog().getByText(still)).toBeVisible();
    expect(dialog().getByText("Approvals you gave for work that has not started end. If the work still needs one, the request comes back to you.")).toBeVisible();
    await user.click(dialog().getByRole("checkbox"));
    await user.click(dialog().getByRole("button", { name: "Set tier C" }));
  }
  await user.click(screen.getByRole("button", { name: "Remove the limit from orchestrator to builder" }));
  expect(dialog().getByText(still)).toBeVisible();
  await user.click(dialog().getByRole("button", { name: "Remove limit" }));
  const now = (await waits()).find(item => item.taskId === asked!.taskId)!;
  expect(now.tier).toBe("B");
  act(() => api.select({ approval: now.id }));
  expect((await screen.findAllByText(/A stricter tier applied to this task before \(tier B\), so it still asks you\./))[0]).toBeVisible();
});

test("removing a limit of tier C raises nothing, so its dialog names no waiting tasks", async () => {
  const { user, elsewhere } = await open("Normal day");
  await elsewhere(view => ({ kind: "route", from: "orchestrator", to: "builder", tier: "C", policyVersion: view.policyVersion }));
  await user.click(screen.getByRole("button", { name: "Remove the limit from orchestrator to builder" }));
  expect(dialog().getByRole("button", { name: "Remove limit" })).toBeVisible();
  expect(dialog().queryByText(/still asks\.$/)).toBeNull();
});

test("tiers show what they ask, B is the default, and raising to C needs a second acknowledgment", async () => {
  const { user, sent } = await open("Approvals pending");
  expect(main().getByText("Tier B · Delegated (default)")).toBeVisible();
  expect(pressed("Tier of Iris")).toHaveAccessibleName("Tier B");
  expect(pressed("Tier of Flint")).toHaveAccessibleName("Tier A");
  expect(within(screen.getByRole("row", { name: /^Flint/ })).getByText("Ask before any work")).toBeVisible();
  const tier = (name: string) => within(screen.getByRole("group", { name: "Tier of Flint" })).getByRole("button", { name });

  await user.click(tier("Tier A"));
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(tier("Tier B"));
  expect(screen.getByRole("dialog", { name: "Change Flint to tier B" })).toBeVisible();
  expect(fact("Now")).toHaveTextContent("Tier A · Ask before any work");
  expect(fact("After")).toHaveTextContent("Tier B · Ask before push, merge, upload, spend, deploy or destructive work");
  expect(dialog().getByText(/Flint asks you less often/)).toBeVisible();
  expect(dialog().getByText("Work from builder to reviewer stays limited to tier A.")).toBeVisible();
  expect(dialog().queryByRole("checkbox")).toBeNull();
  await user.click(dialog().getByRole("button", { name: "Set tier B" }));
  expect(sent[0]).toMatchObject({ kind: "tier", agentId: "flint", tier: "B", confirmed: false, policyVersion: 11 });
  expect(pressed("Tier of Flint")).toHaveAccessibleName("Tier B");

  await user.click(tier("Tier C"));
  const confirm = dialog().getByRole("button", { name: "Set tier C" });
  expect(confirm).toHaveAttribute("aria-disabled", "true");
  await user.click(confirm);
  expect(sent).toHaveLength(1);
  // The words that explain tier C everywhere else.
  expect(dialog().getByRole("checkbox", { name: /Flint may work at tier C/ })).toHaveAccessibleName(expect.stringContaining(tierText.C.slice("Ask ".length)));
  await user.click(dialog().getByRole("checkbox", { name: /Flint may work at tier C/ }));
  await user.click(confirm);
  expect(sent[1]).toMatchObject({ kind: "tier", agentId: "flint", tier: "C", confirmed: true, policyVersion: 12 });
  expect(pressed("Tier of Flint")).toHaveAccessibleName("Tier C");

  // Narrowing again asks nothing extra.
  await user.click(tier("Tier A"));
  expect(dialog().getByText(/Flint asks you more often/)).toBeVisible();
  expect(dialog().queryByRole("checkbox")).toBeNull();
  await user.click(dialog().getByRole("button", { name: "Set tier A" }));
  expect(sent[2]).toMatchObject({ tier: "A", confirmed: false });
});

test("a stale tier change is refused and nothing changes", async () => {
  const { user, source } = await open("Normal day");
  source.failNext("version_conflict");
  await user.click(within(screen.getByRole("group", { name: "Tier of Moss" })).getByRole("button", { name: "Tier B" }));
  await user.click(dialog().getByRole("button", { name: "Set tier B" }));
  expect(dialog().getByRole("alert")).toHaveTextContent(/Not done.*access rules changed/);
  await user.click(dialog().getByRole("button", { name: "Keep as is" }));
  expect(pressed("Tier of Moss")).toHaveAccessibleName("Tier A");
});

test("an agent that lost its access says why its tier cannot change", async () => {
  const { user, sent, elsewhere } = await open("Normal day");
  await elsewhere(view => ({ kind: "revoke", agentId: "moss", policyVersion: view.policyVersion }));
  const tier = within(screen.getByRole("group", { name: "Tier of Moss" })).getByRole("button", { name: "Tier B" });
  expect(tier).toHaveAttribute("aria-disabled", "true");
  expect(tier).toHaveAccessibleDescription("Moss no longer has access. Start a new working session for it first.");
  await user.click(tier);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(sent).toEqual([]);
  expect(within(screen.getByRole("group", { name: "Tier of Flint" })).getByRole("button", { name: "Tier A" }))
    .not.toHaveAttribute("aria-disabled");
});

test("limits between roles can be changed, removed and added", async () => {
  const { user, sent } = await open("Normal day");
  expect(pressed("Limit from orchestrator to builder")).toHaveAccessibleName("Tier B");
  expect(pressed("Limit from builder to reviewer")).toHaveAccessibleName("Tier A");

  await user.click(within(screen.getByRole("group", { name: "Limit from orchestrator to builder" }))
    .getByRole("button", { name: "Tier A" }));
  expect(screen.getByRole("dialog", { name: "Limit work from orchestrator to builder to tier A" })).toBeVisible();
  expect(fact("Now")).toHaveTextContent("Tier B");
  await user.click(dialog().getByRole("button", { name: "Set limit to tier A" }));
  expect(sent[0]).toMatchObject({ kind: "route", from: "orchestrator", to: "builder", tier: "A", policyVersion: 9 });
  expect(pressed("Limit from orchestrator to builder")).toHaveAccessibleName("Tier A");

  await user.click(main().getByRole("button", { name: "Remove the limit from builder to reviewer" }));
  expect(fact("After")).toHaveTextContent("No limit");
  await user.click(dialog().getByRole("button", { name: "Remove limit" }));
  expect(sent[1]).toMatchObject({ kind: "route", from: "builder", to: "reviewer", tier: null });
  expect(screen.queryByRole("group", { name: "Limit from builder to reviewer" })).toBeNull();

  // A route that has a limit is changed in the list, not added twice.
  const add = main().getByRole("button", { name: "Add limit" });
  expect(add).toHaveAccessibleDescription("That direction already has a role communication limit. Change it in the list.");
  await user.click(add);
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.selectOptions(main().getByLabelText("From role"), "reviewer");
  await user.selectOptions(main().getByLabelText("Limit"), "B");
  await user.click(add);
  await user.click(dialog().getByRole("button", { name: "Set limit to tier B" }));
  expect(sent[2]).toMatchObject({ kind: "route", from: "reviewer", to: "builder", tier: "B" });
  expect(pressed("Limit from reviewer to builder")).toHaveAccessibleName("Tier B");
});

test("a link with an agent focuses that agent's permissions, and later selections only mark the row", async () => {
  function Jump() {
    const { section, go } = useWorkspace();
    return section === "Approvals" ? <SectionView />
      : <button onClick={() => go("Approvals", { agent: "moss" })}>Permissions of Moss</button>;
  }
  const { user } = await open("Normal day", { at: "agents", children: <Jump /> });
  await user.click(screen.getByRole("button", { name: "Permissions of Moss" }));
  const moss = screen.getByRole("row", { name: /^Moss/ });
  expect(moss).toHaveAttribute("aria-current", "true");
  expect(within(moss).getByRole("rowheader", { name: "Moss" })).toHaveFocus();

  act(() => api.select({ agent: "wren" }));
  expect(screen.getByRole("row", { name: /^Wren/ })).toHaveAttribute("aria-current", "true");
  expect(moss).not.toHaveAttribute("aria-current");
  expect(within(moss).getByRole("rowheader", { name: "Moss" })).toHaveFocus();
});

test("the queue can stand outside the section and lead to the request", async () => {
  const { user } = await open("Approvals pending", { at: "overview", children: <ApprovalQueue link /> });
  expect(api.section).toBe("Overview");
  await user.click(screen.getByRole("button", { name: /Start merge work/ }));
  expect(api.section).toBe("Approvals");
  expect(api.selection.approval).toBe("gate-seam-merge-3");
});

test("without a connection every control explains itself and nothing is sent", async () => {
  const { user, sent, source } = await open("Approvals pending");
  act(() => source.setService(false));
  const controls = [
    bar().getByRole("button", { name: "Freeze all" }),
    main().getByRole("button", { name: "Approve" }),
    main().getByRole("button", { name: "Reject" }),
    within(screen.getByRole("group", { name: "Tier of Flint" })).getByRole("button", { name: "Tier C" }),
    main().getByRole("button", { name: "Remove the limit from builder to reviewer" }),
    main().getByRole("button", { name: "Add limit" })
  ];
  for (const control of controls) {
    expect(control).toHaveAttribute("aria-disabled", "true");
    expect(control).toHaveAccessibleDescription(/Not connected to the workspace service/);
    await user.click(control);
    expect(screen.queryByRole("dialog")).toBeNull();
  }
  expect(sent).toEqual([]);
});

test("a limit is explained as the permission for text between agents", async () => {
  const { user } = await open("Normal day");
  const block = () => main().getByRole("heading", { name: "Role communication limits" }).closest("section")!;
  expect(block()).toHaveTextContent("For messages between two agents, a limit is also the permission.");
  await user.selectOptions(main().getByLabelText("From role"), "reviewer");
  expect(block()).toHaveTextContent("With this limit: No agent that is a reviewer may write messages to a builder.");
  // The form starts at the tier that asks about everything, and says what that means for text.
  expect(main().getByLabelText("Limit")).toHaveValue("A");
  expect(main().getByLabelText("Limit")).toHaveAccessibleDescription("Tier A refuses messages between agents. For messages choose tier B or C.");
  await user.selectOptions(main().getByLabelText("Limit"), "B");
  expect(main().getByLabelText("Limit")).not.toHaveAccessibleDescription();
  expect(block()).toHaveTextContent("With this limit: An agent that is a reviewer may write messages to a builder, unless its own tier is A.");
  await user.click(main().getByRole("button", { name: "Add limit" }));
  expect(dialog().getByText(/The way back needs a limit of its own/)).toBeVisible();
  await user.click(dialog().getByRole("button", { name: "Keep as is" }));
  for (const pair of ["orchestrator to builder", "builder to reviewer"]) {
    await user.click(main().getByRole("button", { name: `Remove the limit from ${pair}` }));
    expect(dialog().getByText(/One that still waits there fails at once/)).toBeVisible();
    await user.click(dialog().getByRole("button", { name: "Remove limit" }));
  }
  expect(block()).toHaveTextContent("No message passes between agents.");
});

test("resuming names the texts that wait, also when no task does", async () => {
  const resume = async (change: (view: WorkspaceView) => void) => {
    const { source: preview } = source("Joined chats");
    const view = await preview.snapshot();
    view.frozen = true;
    view.tasks = [];
    change(view);
    render(<WorkspaceProvider source={preview} view={view} connection={{ state: "online" }}>
      <OverlayRoot><div className="shell-bar"><FreezeControl /></div></OverlayRoot></WorkspaceProvider>);
    await userEvent.setup().click(bar().getByRole("button", { name: "Resume work" }));
    return dialog();
  };
  const waiting = await resume(view => { for (const agent of view.agents) agent.textsWaiting = agent.id === "iris" ? 3 : 0; });
  expect(waiting.getByText("Dispatch starts again.").parentElement).toHaveTextContent("No task is held back now.");
  const texts = waiting.getByText("Messages go out again.").parentElement!;
  // The service counts three for Iris. The other three are in the messages of the view.
  expect(texts).toHaveTextContent("Waiting now: 3 for Iris, 1 for Flint, 1 for Sable, 1 for Moss.");
  expect(texts).toHaveTextContent("Chats can be woken for them again.");
  cleanup();
  const none = await resume(view => {
    view.messages = [];
    view.waking!.enabled = false;
    for (const agent of view.agents) delete agent.textsWaiting;
  });
  expect(none.getByText("Messages go out again.").parentElement)
    .toHaveTextContent("This page knows of no message that waits. Waking stays off for the whole workspace.");
});

test("the table of the tiers says the same as the words of each tier", async () => {
  const { user } = await open("Normal day");
  await user.click(main().getByText("What each tier asks about"));
  const table = within(main().getByText("What each tier asks about").closest("details")!);
  const named = { "Push and merge": /push, merge/, "Upload to an approved destination": /upload/, "Spending within an approved budget": /spend/,
    Deploy: /deploy/, "Destructive work": /destructive/ };
  for (const [work, words] of Object.entries(named)) {
    const cells = within(table.getByRole("row", { name: new RegExp(`^${work}`) })).getAllByRole("cell").map(cell => cell.textContent);
    expect([work, cells]).toEqual([work, ["Asks you", ...(["B", "C"] as const).map(tier => words.test(tierText[tier]) ? "Asks you" : "Allowed")]]);
  }
  expect(table.getByText("A task to upload or spend does not start at any tier, because no profile for it can be set up yet.")).toBeVisible();
});

// Heron lives on another computer, which gives it tier A. The preview engine answers.
async function openFromHome(lowered?: true) {
  let state = seed("Your own computers");
  const agent = (id: string) => state.view.agents.find(item => item.id === id)!;
  Object.assign(agent("heron"), { tier: "A", home: { tier: "A", paused: false, ...lowered && { lowered } } });
  location.hash = "#/A/approvals";
  const { source: made } = source("Your own computers"), sent: Intent[] = [];
  const listeners = new Set<(view: WorkspaceView) => void>();
  const show = (change?: () => void) => {
    change?.();
    state.view.version++;
    for (const listener of listeners) listener(structuredClone(state.view));
  };
  Object.assign(made, {
    snapshot: async () => structuredClone(state.view),
    subscribe: (listener: (view: WorkspaceView) => void) => { listeners.add(listener); return () => listeners.delete(listener); },
    submit: async (intent: Intent) => {
      sent.push(intent);
      const done = apply(state, intent);
      state = done.state;
      show();
      return done.outcome;
    }
  });
  render(<World source={made} />);
  await waitFor(() => bar());
  return { sent, agent, view: () => state.view, show, user: userEvent.setup() };
}
const keeps = () => main().queryAllByRole("button", { name: /^Keep at tier A here/ });
const ownChoice = "Tier A is your own choice here.";

test("a chat that has tier A from its own computer can be kept at tier A here, and only then the page calls it his choice", async () => {
  const { sent, agent, view, show, user } = await openFromHome();
  // Only for that chat. Others here have tier A of this computer or another tier.
  expect(keeps().map(button => button.getAttribute("aria-label"))).toEqual(["Keep at tier A here: Heron"]);
  expect(screen.queryByText(ownChoice)).toBeNull();
  // The tier that is shown still does nothing.
  await user.click(within(main().getByRole("group", { name: "Tier of Heron" })).getByRole("button", { name: "Tier A" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(keeps()[0]!);
  const dialog = within(screen.getByRole("dialog", { name: "Keep Heron at tier A here" }));
  expect(dialog.getByText(/^Heron stays at tier A here, also when it gets a higher tier on Build laptop\. Build laptop is not told of this\.$/)).toBeVisible();
  expect(dialog.getByText("If its working session on Build laptop ends or is revoked and you start a new one there, the chat comes here without this choice. " +
    "Extending it keeps the choice.")).toBeVisible();
  expect(dialog.getByText(/^Approvals you gave for work that has not started end\./)).toBeVisible();
  expect(dialog.getByRole("button", { name: "Cancel" })).toBeVisible();
  expect(dialog.queryByRole("button", { name: "Keep as is" })).toBeNull();
  const { policyVersion } = view();
  await user.click(dialog.getByRole("button", { name: "Keep at tier A here" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(sent).toMatchObject([{ kind: "tier", agentId: "heron", tier: "A", confirmed: false, policyVersion }]);
  expect(main().getByText(ownChoice)).toBeVisible();
  expect(keeps()).toHaveLength(0);
  // Its own computer gives it more. The choice stays until he takes another tier here.
  await act(async () => show(() => { agent("heron").home!.tier = "B"; }));
  expect(main().getByText(ownChoice)).toBeVisible();
  await user.click(within(main().getByRole("group", { name: "Tier of Heron" })).getByRole("button", { name: "Tier B" }));
  await user.click(screen.getByRole("button", { name: "Set tier B" }));
  await waitFor(() => expect(screen.queryByText(ownChoice)).toBeNull());
  expect([agent("heron").tier, agent("heron").home]).toStrictEqual(["B", { tier: "B", paused: false }]);
  expect(keeps()).toHaveLength(0);
});

test("the offer to keep tier A has the gate of the tier buttons, also while its dialog is open", async () => {
  const { sent, agent, view, show, user } = await openFromHome();
  const { session } = agent("heron");
  // The reason that both give, or null while both can be pressed.
  const closed = () => {
    const [offer, tierB] = [keeps()[0]!, within(main().getByRole("group", { name: "Tier of Heron" })).getByRole("button", { name: "Tier B" })]
      .map(button => button.getAttribute("aria-disabled") === "true" ? button.getAttribute("title") : null);
    expect(offer).toBe(tierB);
    return offer;
  };
  const press = async () => { await user.click(keeps()[0]!); return screen.queryByRole("dialog"); };
  const updating = { available: false, reason: "Updating now." } as const;
  expect(closed()).toBeNull();
  // A freeze and a pause close no change of a tier.
  await act(async () => show(() => { view().frozen = true; agent("heron").home!.paused = true; agent("heron").state = "paused"; }));
  expect(closed()).toBeNull();
  await act(async () => show(() => { agent("heron").session = null; }));
  expect(closed()).toBe("Heron no longer has access. Start a new working session for it first.");
  expect(await press()).toBeNull();
  await act(async () => show(() => { agent("heron").session = session; view().capabilities.tier = updating; }));
  expect(closed()).toBe("Updating now.");
  expect(await press()).toBeNull();
  await act(async () => show(() => { view().capabilities.tier = { available: true }; }));
  expect(await press()).toBeVisible();
  await act(async () => show(() => { view().capabilities.tier = updating; }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Keep at tier A here" }));
  expect(sent).toHaveLength(0);
});

test("tier A that is his choice already, and tier A of a chat of this computer, are offered nothing", async () => {
  const { sent, agent, show, user } = await openFromHome(true);
  expect(keeps()).toHaveLength(0);
  expect(main().getAllByText(ownChoice)).toHaveLength(1);
  await act(async () => show(() => { agent("iris").tier = "A"; }));
  expect(within(main().getByRole("group", { name: "Tier of Iris" })).getByRole("button", { name: "Tier A" })).toHaveAttribute("aria-pressed", "true");
  expect(keeps()).toHaveLength(0);
  expect(main().getAllByText(ownChoice)).toHaveLength(1);
  await user.click(within(main().getByRole("group", { name: "Tier of Iris" })).getByRole("button", { name: "Tier A" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(sent).toHaveLength(0);
});

test("what changes while the dialog to keep tier A is open is refused, and then nothing is left to change", async () => {
  const { sent, agent, view, show, user } = await openFromHome();
  await user.click(keeps()[0]!);
  // He made the choice in another window.
  await act(async () => show(() => { agent("heron").home!.lowered = true; view().policyVersion++; }));
  const dialog = within(screen.getByRole("dialog"));
  await user.click(dialog.getByRole("button", { name: "Keep at tier A here" }));
  expect(dialog.getByRole("alert")).toHaveTextContent("Not done.");
  await user.click(dialog.getByRole("button", { name: "Review the latest state" }));
  expect(dialog.getByText("Heron already works at tier A, and that is your own choice here. There is nothing to change.")).toBeVisible();
  await user.click(dialog.getByRole("button", { name: "Keep at tier A here" }));
  expect(sent).toHaveLength(1);
});
