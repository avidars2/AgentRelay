// The dialog for a decision, on the page and used by itself: what it is about stays what the operator
// read when he opened it, whatever happens to the list meanwhile.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { Approval, WorkspaceView } from "../../contracts";
import { fixture } from "../../fixtures";
import { Button } from "../../components/ui";
import { plainSent, stricterSent } from "../../shared/remote-view";
import { useWorkspace } from "../../shared/workspace";
import { SectionView } from "../../shell/section";
import { closeSources, open } from "../machines/harness.test-support";
import { useDecision, yesText, type DecisionResult } from "./decision";

afterEach(() => { cleanup(); closeSources(); });
beforeEach(() => { location.hash = "#/A/approvals"; });
const user = userEvent.setup();
const button = (name: string | RegExp, inside: HTMLElement = document.body) => within(inside).getByRole("button", { name });
const dialog = () => screen.getByRole("dialog");
const isOff = (item: HTMLElement) => item.getAttribute("aria-disabled") === "true";
const isReady = (name: string) => waitFor(() => expect(isOff(button(name, dialog()))).toBe(false));
const fact = (name: string) => within(dialog()).getByText(name, { selector: "dt" }).nextElementSibling;
const request = (view: WorkspaceView, taskId: string) => view.approvals.find(item => item.taskId === taskId)!;
const madeUp = `ghp_${"a1".repeat(12)}`;

// The same request after somebody changed its task and a rule: another id, version, revision and target.
function changed(view: WorkspaceView, taskId: string) {
  const next = structuredClone(view), task = next.tasks.find(item => item.id === taskId)!, asked = request(next, taskId);
  next.version++;
  next.policyVersion++;
  task.version++;
  task.revision++;
  Object.assign(asked, { id: `gate-${taskId}-${task.version}`, taskVersion: task.version, revision: task.revision, target: "another-place" });
  return next;
}

// What a page with several requests does: one dialog above all of them.
const results: (DecisionResult | undefined)[] = [];
function List() {
  const { view } = useWorkspace(), { gates, open, dialog } = useDecision(result => { results.push(result); });
  const row = (item: Approval) => {
    const { approve, reject } = gates(item);
    return <li key={item.id}>
      <Button gate={approve} aria-label={`Yes: ${item.taskId}`} onClick={() => open(item, true)}>{yesText(item.kind)}</Button>
      <Button gate={reject} aria-label={`No: ${item.taskId}`} onClick={() => open(item, false)}>Reject</Button>
      {/* As if a page forgot the gate. */}
      <button type="button" aria-label={`Ungated: ${item.taskId}`} onClick={() => open(item, true)}>Open</button>
    </li>;
  };
  return <><ul>{view.approvals.map(row)}</ul>{dialog}</>;
}
beforeEach(() => { results.length = 0; });

test.each([["Approve", true], ["Reject", false]] as const)(
  "a request that changes while “%s” is open: the dialog shows and sends the one that he read", async (name, approved) => {
    const view = fixture("Approvals pending"), read = request(view, "demo-1");
    const { source, sent, workspace } = await open(view, <SectionView />);
    await user.click(button(/Start build work/));
    await user.click(button(name));
    const next = changed(view, "demo-1"), now = request(next, "demo-1");
    act(() => source.show(next));
    expect(request(workspace().view, "demo-1").id).toBe(now.id);
    expect(now.id).not.toBe(read.id);
    expect(fact("Target")).toHaveTextContent(read.target);
    expect(fact("Revision")).toHaveTextContent(String(read.revision));
    expect(dialog()).not.toHaveTextContent("another-place");
    expect(dialog()).toHaveTextContent("This changed after you opened it.");
    await user.click(button(name, dialog()));
    expect(sent).toEqual([expect.objectContaining({ kind: "decide", approved, approvalId: read.id, taskId: "demo-1",
      taskVersion: read.taskVersion, policyVersion: view.policyVersion })]);
  });

test("from a remote browser a changed request goes nowhere before he has looked at it again", async () => {
  const { source, sent, asked, workspace } = await open("Approvals pending", <SectionView />, "full");
  await user.click(button(/Start build work/));
  const read = request(workspace().view, "demo-1");
  await user.click(button("Approve"));
  await isReady("Approve");
  // Somebody at the machine gives the task another instruction.
  await act(async () => {
    source.setRemote!(null);
    await source.submit({ kind: "correct", instruction: "Package only the north half.", taskId: "demo-1", taskVersion: read.taskVersion,
      operationId: "op-other", expectedVersion: 1 });
    source.setRemote!("full");
  });
  sent.length = 0;
  expect(workspace().view.tasks.find(task => task.id === "demo-1")!.version).toBeGreaterThan(read.taskVersion);
  expect(dialog()).not.toHaveTextContent("Package only the north half.");
  expect(dialog()).toHaveTextContent("Something changed while this was open.");
  expect(isOff(button("Approve", dialog()))).toBe(true);
  await user.click(button("Approve", dialog()));
  expect(sent).toEqual([]);
  for (const intent of asked) expect(intent).toMatchObject({ approvalId: read.id, taskVersion: read.taskVersion });
});

test("the proof is asked for exactly the note that goes out, also when it is written after the first request", async () => {
  const { sent, asked } = await open("Approvals pending", <SectionView />, "full");
  await user.click(button(/Start build work/));
  await user.click(button("Approve"));
  await isReady("Approve");
  expect(asked).toHaveLength(1);
  expect(asked[0]).not.toHaveProperty("note");
  await user.type(within(dialog()).getByRole("textbox"), "The tag is right.");
  expect(isOff(button("Approve", dialog()))).toBe(true);
  await isReady("Approve");
  expect(asked.at(-1)).toMatchObject({ note: "The tag is right." });
  await user.click(button("Approve", dialog()));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(sent).toEqual([asked.at(-1)]);
});

test("in a list the dialog outlives the row that opened it and never moves on to another request", async () => {
  const view = fixture("Approvals pending"), read = request(view, "seam-merge");
  const { source, sent } = await open(view, <List />);
  await user.click(button("Yes: seam-merge"));
  await user.type(within(dialog()).getByRole("textbox"), "Read it");
  const next = structuredClone(view);
  next.version++;
  next.approvals = next.approvals.filter(item => item.taskId !== "seam-merge");
  act(() => source.show(next));
  expect(screen.queryByRole("button", { name: "Yes: seam-merge", hidden: true })).toBeNull();
  expect(fact("Action")).toHaveTextContent(read.action);
  expect(within(dialog()).getByRole("textbox")).toHaveValue("Read it");
  await user.click(button("Approve", dialog()));
  expect(sent).toEqual([expect.objectContaining({ approvalId: read.id, taskVersion: read.taskVersion, note: "Read it" })]);
  // The answer was lost, so there is no result to show.
  expect(results).toEqual([undefined]);
});

test("whoever uses the dialog hears what was decided and what the service said", async () => {
  await open("Approvals pending", <List />);
  await user.click(button("No: demo-1"));
  await user.click(button("Reject", dialog()));
  expect(results).toEqual([expect.objectContaining({ taskId: "demo-1", approved: false, label: "Reject: Start build work for “Package the canyon map”",
    outcome: expect.objectContaining({ status: "confirmed" }) })]);
});

test("while frozen no new work can be approved, and a result can be confirmed and anything rejected", async () => {
  const view = fixture("Approvals pending");
  view.frozen = true;
  await open(view, <List />);
  for (const item of view.approvals) {
    const yes = button(`Yes: ${item.taskId}`);
    expect([item.kind, isOff(yes)]).toEqual([item.kind, item.kind !== "human_check"]);
    if (isOff(yes)) expect(yes).toHaveAccessibleDescription("Everything is frozen. Resume before you approve new work.");
    expect(isOff(button(`No: ${item.taskId}`))).toBe(false);
  }
});

test("a request with a hidden part is off in every list, and a dialog that was opened all the same sends nothing", async () => {
  const view = fixture("Approvals pending");
  view.tasks.find(task => task.id === "seam-merge")!.instruction = `Use ${madeUp}`;
  const { sent } = await open(stricterSent.view(view), <List />);
  expect(button("Yes: seam-merge")).toHaveAccessibleDescription(/^Only at the machine\. Part of this request is hidden/);
  expect(isOff(button("No: seam-merge"))).toBe(false);
  expect(isOff(button("Yes: demo-1"))).toBe(false);
  await user.click(button("Ungated: seam-merge"));
  expect(within(dialog()).getByRole("status")).toHaveTextContent(/^Only at the machine\. Part of this request is hidden/);
  expect(isOff(button("Approve", dialog()))).toBe(true);
  await user.click(button("Approve", dialog()));
  expect(sent).toEqual([]);
});

test("in the full view of a remote browser the same request can be approved, with a proof", async () => {
  const view = fixture("Approvals pending");
  view.tasks.find(task => task.id === "seam-merge")!.instruction = `Use ${madeUp}`;
  await open(plainSent.view(view), <List />);
  expect(isOff(button("Yes: seam-merge"))).toBe(false);
  await user.click(button("Yes: seam-merge"));
  expect(dialog()).toHaveTextContent("This needs your passkey or password.");
});
