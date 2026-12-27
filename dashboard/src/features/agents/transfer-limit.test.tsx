import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { StoppedTransfer, WorkspaceView } from "../../contracts";
import { OverlayRoot } from "../../components/overlay";
import { fixture } from "../../fixtures";
import { previewSource } from "../../preview/source";
import { WorkspaceProvider } from "../../shared/workspace";
import { App } from "../../shell/app";
import { deriveAlerts } from "../notifications/alerts";
import { sections as messageSections } from "../messages";
import { describeNeed } from "../../variants/b/model";
import { sections } from "./index";

const Agents = sections!.Agents!;
const sources: { close: () => void }[] = [];
afterEach(() => { cleanup(); for (const source of sources.splice(0)) source.close(); });

const own = () => fixture("Your own computers");
const stop = (view: WorkspaceView, more: Partial<StoppedTransfer> = {}): StoppedTransfer =>
  ({ at: view.now - 60_000, where: "here", machine: "mobile", from: "sable", to: "heron", kind: "folder", ...more });
function show(change: (view: WorkspaceView) => void = () => {}, Section = Agents) {
  location.hash = Section === Agents ? "#/A/agents" : "#/A/messages";
  const source = previewSource("Your own computers"), view = own();
  sources.push(source);
  change(view);
  const submit = vi.spyOn(source, "submit").mockResolvedValue({ status: "confirmed", duplicate: false, version: 2, summary: "Done." });
  const page = (now: WorkspaceView) => <WorkspaceProvider source={source} view={now} connection={{ state: "online" }}>
    <OverlayRoot><main id="content" tabIndex={-1}><Section /></main></OverlayRoot></WorkspaceProvider>;
  const { rerender } = render(page(view));
  return { user: userEvent.setup(), submit, later(next: (view: WorkspaceView) => void) {
    const newer = structuredClone(view);
    newer.version++;
    next(newer);
    rerender(page(newer));
  } };
}
const panel = () => within(screen.getByRole("region", { name: "Waking and chains" }));
const set = (view: WorkspaceView, more: Partial<NonNullable<WorkspaceView["transferLimit"]>>) => { Object.assign(view.transferLimit!, more); };
async function change(user: ReturnType<typeof userEvent.setup>, typed: string) {
  await user.click(panel().getByRole("button", { name: "Change the limit of transfers" }));
  const dialog = screen.getByRole("dialog");
  await user.type(within(dialog).getByLabelText(/^Most transfers in a row/), typed);
  return dialog;
}
const save = (user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) => user.click(within(dialog).getByRole("button", { name: "Save the limit" }));

test("the count stands beside the limit, and a full one says what helps", () => {
  const { later } = show();
  expect(panel().getByText("37 of 100 transfers in a row")).toBeVisible();
  expect(panel().queryByText("Reached")).toBeNull();
  expect(screen.queryByText(/A limit stopped transfers/)).toBeNull();
  later(view => set(view, { count: 100 }));
  expect(panel().getByText("Reached")).toBeVisible();
  expect(panel().getByText("No other transfer starts until you write to an agent, resume one, or let them go on.")).toBeVisible();
  later(view => set(view, { limit: 1, count: 0 }));
  expect(panel().getByText("0 of 1 transfer in a row")).toBeVisible();
});

test("a service without this part shows nothing of it", () => {
  show(view => { delete view.transferLimit; });
  expect(screen.queryByRole("button", { name: "Change the limit of transfers" })).toBeNull();
  expect(panel().queryByText("Transfers")).toBeNull();
});

test("the list says who was stopped, for whom, with what kind and by which computer", () => {
  show(view => set(view, { count: 100, stopped: [stop(view), stop(view, { from: "iris", to: "flint", kind: "file" }),
    stop(view, { from: "nobody", to: null, kind: "files" }), stop(view, { where: "there", from: "heron", to: "iris", kind: null })] }));
  const list = panel().getByRole("list", { name: "Transfers that a limit stopped" });
  expect(within(list).getAllByRole("listitem").map(item => item.textContent)).toEqual([
    expect.stringMatching(/^A folder from Sable to Heron, stopped by the limit of this computer .+\.$/),
    expect.stringMatching(/^A file from Iris to Flint, stopped by the limit of this computer .+\.$/),
    expect.stringMatching(/^Several files from a chat that is not listed any more to a chat, stopped by the limit of this computer .+\.$/),
    expect.stringMatching(/^A transfer from Heron to Iris, stopped by the limit on Build laptop .+\. Write to an agent there, or go there\.$/)]);
  expect(panel().queryByText(/There can be more of them/)).toBeNull();
});

test("when the other computer only asked for room, the list says which one it was and invents no chat", () => {
  show(view => set(view, { count: 100, stopped: [stop(view, { from: null, to: null, kind: null })] }));
  expect(within(panel().getByRole("list", { name: "Transfers that a limit stopped" })).getByRole("listitem")).toHaveTextContent(/^Build laptop wanted to send files here, stopped by the limit of this computer .+\.$/);
});

test("a long list is folded, and a full one says that there can be more", () => {
  show(view => set(view, { count: 100, stopped: Array.from({ length: 50 }, (_, index) => stop(view, { from: `chat-${index}` })) }));
  expect(panel().getByText("45 more").closest("details")).not.toHaveAttribute("open");
  expect(panel().getByText(/There can be more of them/)).toBeVisible();
});

test("one button lets messages and transfers go on, and says that the chat has to ask again", async () => {
  const { user, submit } = show(view => set(view, { count: 100, stopped: [stop(view)] }));
  await user.click(panel().getByRole("button", { name: "Let them go on" }));
  const dialog = screen.getByRole("dialog", { name: "Let agents go on" });
  expect(dialog).toHaveTextContent("The count of transfers starts at 0 too. A transfer that was stopped was not kept, so the chat has to ask for it again.");
  await user.click(within(dialog).getByRole("button", { name: "Let them go on" }));
  expect(submit.mock.calls[0]![0]).toMatchObject({ kind: "chain_resume" });
});

test("what another computer stopped has no button here, because it would not help", () => {
  show(view => { view.chains!.ended = []; set(view, { stopped: [stop(view, { where: "there" })] }); });
  expect(panel().getByText("A limit stopped transfers between your computers.")).toBeVisible();
  expect(panel().queryByRole("button", { name: "Let them go on" })).toBeNull();
  expect(panel().queryByText(/can ask again/)).toBeNull();
});

test("a full count that stopped nobody yet has the button too, because it refuses a yes", async () => {
  const { user } = show(view => { view.chains!.ended = []; set(view, { count: 100 }); });
  await user.click(screen.getByRole("button", { name: "Show it" }));
  expect(panel().getByText("The limit of transfers in a row is reached.")).toBeVisible();
  expect(panel().queryByRole("list", { name: "Transfers that a limit stopped" })).toBeNull();
  await user.click(panel().getByRole("button", { name: "Let them go on" }));
  expect(screen.getByRole("dialog", { name: "Let agents go on" })).toBeVisible();
});

test.each(["here", "there", "both"] as const)("stopped %s: what helps is said only of this computer, and the dialog leaves the other limit alone", async which => {
  const { user } = show(view => set(view, { count: which === "there" ? 37 : 100, stopped: [...which !== "there" ? [stop(view)] : [], ...which !== "here" ? [stop(view, { where: "there" })] : []] }));
  const own = "Those that the limit of this computer stopped can ask again when you write to an agent here, when you resume an agent or the workspace, or with this button.";
  const box = panel().getByText("A limit stopped transfers between your computers.").parentElement!;
  if (which === "there") expect(box).toHaveTextContent(/^A limit stopped transfers between your computers\.$/); else expect(box).toHaveTextContent(own);
  // Stopped messages keep the button there in each case.
  await user.click(panel().getByRole("button", { name: "Let them go on" }));
  const other = "The limit on another computer is not changed by this. Write to an agent there, or go there.";
  if (which === "here") expect(screen.getByRole("dialog")).not.toHaveTextContent("another computer"); else expect(screen.getByRole("dialog")).toHaveTextContent(other);
});

test("a service that reports no chains still shows the limit and whom it stopped", () => {
  show(view => { delete view.chains; set(view, { count: 100, stopped: [stop(view)] }); });
  expect(panel().getByText("100 of 100 transfers in a row")).toBeVisible();
  expect(panel().getByText(/^A folder from Sable to Heron/)).toBeVisible();
  expect(panel().getByRole("button", { name: "Let them go on" })).toBeVisible();
});

test("the top of the page leads to the list", async () => {
  const { user } = show(view => set(view, { stopped: [stop(view)] }));
  await user.click(screen.getByRole("button", { name: "Show it" }));
  expect(screen.getByRole("region", { name: "Waking and chains" })).toHaveFocus();
});

test("Messages names stopped transfers too", () => {
  show(view => set(view, { count: 100, stopped: [stop(view)] }), messageSections!.Messages!);
  expect(screen.getByText(/^A folder from Sable to Heron, stopped by the limit of this computer/)).toBeVisible();
});

test("a new number says what it does to those that wait, and sends the rules that were seen", async () => {
  const { user, submit } = show(view => set(view, { count: 100, stopped: [stop(view)] }));
  const dialog = await change(user, "250");
  expect(dialog).toHaveTextContent("A new number does not start the count again. Those that the limit of this computer stopped can ask again.");
  expect(within(dialog).queryByRole("status")).toBeNull();
  await save(user, dialog);
  expect(submit.mock.calls[0]![0]).toMatchObject({ kind: "transfer_limit", limit: 250, policyVersion: own().policyVersion });
});

test.each([["20", "37 transfers are counted already"], ["37", "37 transfers are counted already"]])("with %s, not above the count, the dialog warns", async (typed, words) => {
  const { user } = show(view => set(view, { stopped: [stop(view)] }));
  const dialog = await change(user, typed);
  expect(within(dialog).getByRole("status")).toHaveTextContent(words);
  expect(dialog).not.toHaveTextContent("can ask again");
});

test("a higher number that is still not above the count promises nothing", async () => {
  const { user } = show(view => set(view, { limit: 50, count: 100, stopped: [stop(view)] }));
  const dialog = await change(user, "80");
  expect(within(dialog).getByRole("status")).toHaveTextContent("100 transfers are counted already.");
  expect(dialog).not.toHaveTextContent("can ask again");
});

test("the comma of the hint can be typed", async () => {
  const { user, submit } = show();
  const dialog = await change(user, "1,000");
  expect(within(dialog).queryByRole("status")).toBeNull();
  await save(user, dialog);
  expect(submit.mock.calls[0]![0]).toMatchObject({ kind: "transfer_limit", limit: 1_000 });
});

const range = "Choose a whole number from 1 to 1,000.";
test.each([["", null], ["0", range], ["1001", range], ["12,345", range], ["1,00", range], ["2.5", range], ["100", "That is the number now."]])("%j is not sent, and a word says why", async (typed, word) => {
  const { user, submit } = show();
  await user.click(panel().getByRole("button", { name: "Change the limit of transfers" }));
  const dialog = screen.getByRole("dialog");
  if (typed) await user.type(within(dialog).getByLabelText(/^Most transfers in a row/), typed);
  if (word) expect(within(dialog).getByRole("status")).toHaveTextContent(word); else expect(within(dialog).queryByRole("status")).toBeNull();
  await save(user, dialog);
  expect(submit).not.toHaveBeenCalled();
});

test("a view that changed under the open dialog is said, and the numbers that were read stay", async () => {
  const { user, later } = show();
  const dialog = await change(user, "50");
  later(view => { view.policyVersion++; set(view, { count: 60 }); });
  expect(dialog).toHaveTextContent(/older state/);
  expect(within(dialog).queryByText(/60 transfers/)).toBeNull();
});

test("the time without him does not lift this limit, and the dialog says so", async () => {
  const { user } = show(view => set(view, { limit: 80 }));
  await user.click(panel().getByRole("button", { name: "Let them work until …" }));
  expect(screen.getByRole("dialog")).toHaveTextContent("The limit of 80 transfers in a row holds all the same.");
});

test("the number for messages of his other computers says what they do to this count", async () => {
  const { user } = show();
  await user.click(screen.getByRole("button", { name: "Change how often" }));
  expect(screen.getByRole("dialog")).toHaveTextContent("One from another computer of yours does so only when the limit here had stopped a transfer, and that counts in this number too.");
});

test("one alert for each computer whose limit stopped something, with the first time", () => {
  const view = own();
  expect(deriveAlerts(view).filter(item => item.key.startsWith("transfers:"))).toEqual([]);
  // A full count that stopped nobody needs nothing from him.
  set(view, { count: 100 });
  expect(deriveAlerts(view).filter(item => item.key.startsWith("transfers:"))).toEqual([]);
  set(view, { stopped: [stop(view, { at: view.now - 90_000 }), stop(view, { from: "iris" }), stop(view, { where: "there" }), stop(view, { where: "there", machine: "gone" })] });
  const alerts = deriveAlerts(view).filter(item => item.key.startsWith("transfers:"));
  expect(alerts).toHaveLength(3);
  expect(alerts.find(item => item.key === "transfers:here")).toMatchObject({ kind: "interrupted", urgent: true, label: "Limit of transfers",
    title: "Transfers stopped by the limit of this computer", at: view.now - 90_000, target: { section: "Agents", selection: {} } });
  expect(alerts.find(item => item.key === "transfers:mobile")).toMatchObject({ title: "Transfers stopped by the limit on Build laptop", detail: "Write to an agent there, or go there." });
  expect(alerts.find(item => item.key === "transfers:gone")).toMatchObject({ title: "Transfers stopped by the limit on another computer" });
});

test("design B calls the button after the page, and after the agent only when the alert names one", () => {
  const view = own();
  set(view, { stopped: [stop(view)] });
  const alert = deriveAlerts(view).find(item => item.key === "transfers:here")!;
  expect(describeNeed(view, alert).open).toBe("Open Agents");
  expect(describeNeed(view, { ...alert, target: { section: "Agents", selection: { agent: "iris" } } }).open).not.toBe("Open Agents");
});

test.each(["A", "B", "C", "D"])("design %s leads from its overview to Agents, and names no single agent on the way", async design => {
  location.hash = `#/${design}/overview`;
  const source = previewSource("Your own computers");
  sources.push(source);
  source.reachLimit?.("here");
  render(<App source={source} />);
  const title = (await screen.findAllByText("Transfers stopped by the limit of this computer"))[0]!;
  const item = title.closest("button") ?? within(title.closest<HTMLElement>("li, article")!).getAllByRole("button")[0]!;
  expect(`${item.getAttribute("aria-label")} ${item.textContent}`).not.toMatch(/See agent|Open agent/);
  await userEvent.setup().click(item);
  expect(await screen.findByRole("button", { name: "Show it" })).toBeVisible();
});
