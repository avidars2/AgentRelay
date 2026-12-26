import "@testing-library/jest-dom/vitest";
import { act, cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import type { Intent, IntentBody, ReceivedView, ReceivesFrom, WorkspaceView } from "../../contracts";
import { fixture } from "../../fixtures";
import { receivedRefusal, receivedRefusals } from "../../shared/received";
import { barText, cloudText } from "../../shared/receiving";
import { closeSources, open as start } from "./harness.test-support";
import { MachineDetail } from "./index";

afterEach(() => { cleanup(); closeSources(); });
const body = ({ operationId: _, expectedVersion: __, ...rest }: Intent): IntentBody => rest as IntentBody;
const own = (row: Partial<ReceivesFrom> = {}, received: Partial<ReceivedView> = {}, platform: WorkspaceView["machines"][number]["platform"] = "macOS") => {
  const view = fixture("Your own computers");
  Object.assign(view.receives!.find(item => item.machine === "mobile")!, row);
  Object.assign(view.received!, received);
  view.machines.find(machine => machine.host)!.platform = platform;
  return view;
};
const off = { on: false, changedAt: null };
const part = () => screen.getByRole("region", { name: "Files from Build laptop" });
const dialog = () => screen.getByRole("dialog");
const open = async (view: WorkspaceView) => {
  const tools = await start(view, <MachineDetail machineId="mobile" />);
  return { ...tools, user: userEvent.setup(), policyVersion: view.policyVersion, show: (next: WorkspaceView) => act(async () => tools.source.show(next)) };
};
const receive = () => within(part()).getByRole("button", { name: "Receive files from this computer: Build laptop" });

test("switching on names the full path, that nobody is asked, and that a failed test leaves it off", async () => {
  const { user, sent, answers, policyVersion } = await open(own(off));
  expect(part()).toHaveTextContent("OffThis computer takes no files from Build laptop.".replace("Off", "Off "));
  await user.click(receive());
  for (const text of ["/work/received", "This computer does not ask you about each transfer.", "If the test fails, receiving stays off.",
    "macOS may ask whether AgentRelay may use this folder. Answer it on this screen."]) expect(dialog()).toHaveTextContent(text);
  expect(dialog()).not.toHaveTextContent("AgentRelay makes this folder");
  answers.push({ status: "denied", code: "unavailable", message: receivedRefusals.denied });
  await user.click(within(dialog()).getByRole("button", { name: "Switch receiving on" }));
  expect(sent.map(body)).toEqual([{ kind: "receive_from", machineId: "mobile", enabled: true, path: "/work/received", policyVersion }]);
  expect(dialog()).toHaveTextContent(receivedRefusals.denied);
});

test("the dialog keeps the path that was read, also when the folder changes meanwhile", async () => {
  const { user, sent, show } = await open(own(off));
  await user.click(receive());
  await show(own(off, { path: "/work/other" }));
  expect(dialog()).toHaveTextContent("/work/received");
  await user.click(within(dialog()).getByRole("button", { name: "Switch receiving on" }));
  expect(body(sent[0]!)).toMatchObject({ path: "/work/received" });
});

test("the first time the proposed folder is named as one that is made, and no sentence of a Mac stands on Windows", async () => {
  const { user } = await open(own(off, { state: "off", path: null, proposed: "/work/downloads/AgentRelay", near: ["project"], cloud: true }, "Windows"));
  await user.click(receive());
  for (const text of ["/work/downloads/AgentRelay", "AgentRelay makes this folder, and none above it.", receivedRefusals.project, cloudText]) expect(dialog()).toHaveTextContent(text);
  expect(dialog()).not.toHaveTextContent("macOS");
});

test.each(["pairing", "not_own", "not_connected"] as const)("while it cannot be switched on the page says why (%s)", async bar => {
  const { user } = await open(own({ ...off, bar }));
  expect(part()).toHaveTextContent(barText[bar]("Build laptop"));
  expect(receive()).toHaveAttribute("aria-disabled", "true");
  await user.click(receive());
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("without any folder to name, one has to be chosen first", async () => {
  await open(own(off, { state: "off", path: null, proposed: null }));
  expect(receive()).toHaveAccessibleDescription("No folder is chosen yet. Choose the received folder under Files first.");
});

test("switching off says what ends, and works beside any trouble", async () => {
  const { user, sent, policyVersion } = await open(own({}, { state: "blocked", problem: receivedRefusal("denied") }));
  expect(part()).toHaveTextContent(`Nothing can arrive now. ${receivedRefusals.denied}`);
  expect(within(part()).getByRole("button", { name: "See the received folder" })).toBeVisible();
  await user.click(within(part()).getByRole("button", { name: "Stop receiving files from Build laptop" }));
  expect(dialog()).toHaveTextContent("Running transfers from Build laptop end, and their unfinished parts are deleted. Finished files stay.");
  await user.click(within(dialog()).getByRole("button", { name: "Switch receiving off" }));
  expect(sent.map(body)).toEqual([{ kind: "receive_from", machineId: "mobile", enabled: false, path: null, policyVersion }]);
});

test("a switch that changed under an open dialog leaves nothing to send, and an older service shows nothing", async () => {
  const { user, show } = await open(own());
  await user.click(within(part()).getByRole("button", { name: "Stop receiving files from Build laptop" }));
  await show(own(off));
  expect(dialog()).toHaveTextContent("Running transfers from Build laptop end");
  cleanup();
  const view = own();
  delete view.receives;
  await open(view);
  expect(screen.queryByRole("region", { name: "Files from Build laptop" })).toBeNull();
});

test.each([["Remove trust in Build laptop"], ["Remove the mark of Build laptop as my own computer"]])("what ends receiving says so (%s)", async name => {
  const text = "This computer takes no files from Build laptop any more. Running transfers from it end, and finished files stay. It does not start again by itself.";
  const { user } = await open(own());
  await user.click(screen.getByRole("button", { name }));
  expect(dialog()).toHaveTextContent(text);
  cleanup();
  const again = await open(own(off));
  await again.user.click(screen.getByRole("button", { name }));
  expect(dialog()).not.toHaveTextContent("takes no files");
});

test("the button about the received folder leads to it and to no transfer that was chosen before", async () => {
  const { user, workspace } = await open(own({}, { state: "blocked", problem: receivedRefusal("denied") }));
  act(() => workspace().select({ transfer: "mobile way-failed" }));
  await user.click(within(part()).getByRole("button", { name: "See the received folder" }));
  expect(workspace()).toMatchObject({ section: "Files", selection: { transfer: null, filesPart: "received" } });
  // A link that names a transfer goes to that one alone.
  act(() => workspace().go("Files", { transfer: "mobile way-failed" }));
  expect(workspace().selection).toMatchObject({ transfer: "mobile way-failed", filesPart: null });
});
