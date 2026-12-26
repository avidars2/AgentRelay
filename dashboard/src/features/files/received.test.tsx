import "@testing-library/jest-dom/vitest";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import type { Intent, IntentBody, ReceivedLook, ReceivedView, WorkspaceView } from "../../contracts";
import { fixture } from "../../fixtures";
import { receivedRefusals } from "../../shared/received";
import { cloudText } from "../../shared/receiving";
import { closeSources, open as start } from "../machines/harness.test-support";
import { lookHolds } from "./model";
import { ReceivedFolder } from "./received";

afterEach(() => { cleanup(); closeSources(); });

const own = (change: Partial<ReceivedView> = {}) => { const view = fixture("Your own computers"); Object.assign(view.received!, change); return view; };
const body = ({ operationId: _, expectedVersion: __, ...rest }: Intent): IntentBody => rest as IntentBody;
const { policyVersion } = own();
const open = async (view = own()) => {
  let now = view;
  const { source, sent, answers } = await start(view, <main id="content"><ReceivedFolder /></main>);
  // The answer never comes, so a second press meets the first one.
  const hang = () => { source.submit = intent => { sent.push(intent); return new Promise(() => {}); }; };
  return { sent, answers, hang, user: userEvent.setup(), confirm: () => answers.push({ status: "confirmed", duplicate: false, version: 1, summary: "Done." }),
    push: (change: (received: ReceivedView, view: WorkspaceView) => void) => act(async () => { now = structuredClone(now); now.version++; change(now.received!, now); source.show(now); }) };
};
const page = () => screen.getByRole("group", { name: "The received folder" });
const dialog = () => screen.getByRole("dialog");
const button = (name: string, root = page()) => within(root).getByRole("button", { name });
const field = () => within(page()).getByRole("textbox", { name: /Full path of the received folder/ });
const look = (more: Partial<ReceivedLook> = {}): ReceivedLook => ({ id: "look-1", given: "/work/arrivals", path: "/work/arrivals", there: false, filled: false, cloud: false, near: [], at: own().now, ...more });
const parts = () => own().received!.unnamed;

test("the folder shows its path, its state, what is in it, the space and who may send", async () => {
  const { push } = await open();
  for (const text of ["/work/received", "Ready. The last test worked at", "3 transfers, 1.2 GB, the oldest from", "212 GB", "20 GB have to stay free", "Build laptop"]) expect(page()).toHaveTextContent(text);
  await push((received, view) => { received.holds = null; received.free = null; received.testedAt = null; view.receives![0]!.on = false; });
  expect(within(page()).getAllByText("Not reported")).toHaveLength(3);
  expect(page()).toHaveTextContent("No computer. You switch it on here, under Machines, in the entry of the other computer.");
  await push(received => { received.holds = { transfers: 200, bytes: 9_000_000_000, oldest: 0, whole: false }; });
  expect(page()).toHaveTextContent("At least 200 transfers, 9 GB");
  await push(received => { received.holds = { transfers: 0, bytes: 0, oldest: 0, whole: true }; });
  expect(page()).toHaveTextContent("Nothing that AgentRelay put there");
});

test("before a folder is in use it is only proposed, and there is nothing to test", async () => {
  await open(own({ state: "off", path: null, proposed: "/work/downloads/AgentRelay", holds: null, free: null, unnamed: [] }));
  expect(within(page()).getByRole("heading", { name: "/work/downloads/AgentRelay" })).toBeVisible();
  expect(page()).toHaveTextContent("AgentRelay makes this one when you switch receiving on.");
  expect(within(page()).queryByRole("button", { name: "Check again" })).toBeNull();
  expect(page()).not.toHaveTextContent("Free on its drive");
  expect(screen.getByRole("region", { name: "Choose the folder yourself" })).toBeVisible();
});

test("warnings about the place stand beside a state that is fine", async () => {
  await open(own({ near: ["approved", "project"], cloud: true }));
  for (const text of ["Ready.", receivedRefusals.approved, receivedRefusals.project, cloudText]) expect(page()).toHaveTextContent(text);
  expect(page()).not.toHaveTextContent(receivedRefusals.chats);
});

test("two presses are one test, and none starts while one runs", async () => {
  const { sent, user, hang, push } = await open();
  hang();
  await user.dblClick(button("Check again"));
  expect(sent.map(body)).toEqual([{ kind: "received_check" }]);
  await push(received => { received.testing = true; });
  expect(page()).toHaveTextContent("The test of the folder is running.");
  expect(page()).not.toHaveTextContent("Ready.");
  await user.click(button("Checking"));
  expect(sent).toHaveLength(1);
});

test("without this part of the service the page gives the reason and no form", async () => {
  await start("Normal day", <ReceivedFolder />);
  expect(screen.getByText("Receiving files is not connected to this workspace service.")).toBeVisible();
  expect(screen.queryByRole("textbox")).toBeNull();
});

test("the reserve takes whole GB from 5 on", async () => {
  const { sent, user, confirm } = await open();
  await user.click(button("Change the reserve"));
  const input = within(dialog()).getByRole("textbox");
  expect(input).toHaveValue("20");
  const save = button("Save the reserve", dialog());
  for (const text of ["20", "4", "", "5.5", "-6", "1e3", "abc"]) {
    await user.clear(input);
    if (text) await user.type(input, text);
    expect(save, text).toHaveAttribute("aria-disabled", "true");
  }
  await user.clear(input);
  await user.type(input, "5");
  confirm();
  await user.click(save);
  expect(sent.map(body)).toEqual([{ kind: "received_reserve", bytes: 5_000_000_000, policyVersion }]);
});

test("a transfer without its final name is named apart, tried again and deleted only after a dialog", async () => {
  const { sent, user, confirm, push } = await open();
  expect(page()).toHaveTextContent(receivedRefusals.unnamed);
  const item = within(page()).getByRole("list", { name: "Transfers without a final name" });
  expect(within(item).getByText("canyon-tools").closest(".given")).not.toBeNull();
  expect(item).toHaveTextContent("1,260 files, 86 MB, from Build laptop, 45 min ago");
  confirm();
  await user.click(button("Try again: canyon-tools"));
  expect(sent.map(body)).toEqual([{ kind: "received_name", partId: "part-tools", policyVersion }]);
  await user.click(button("Delete these files: canyon-tools"));
  for (const text of ["canyon-tools", "1,260 files, 86 MB", "Build laptop", "The originals on the other computer stay."]) expect(dialog()).toHaveTextContent(text);
  confirm();
  await user.click(button("Delete these files", dialog()));
  expect(body(sent[1]!)).toEqual({ kind: "received_delete", partId: "part-tools", policyVersion });
  await push(received => { received.unnamed = []; });
  expect(page()).not.toHaveTextContent(receivedRefusals.unnamed);
  // The button is gone, and the keyboard goes on in this part of the page.
  await waitFor(() => expect(document.activeElement?.closest("#content")).not.toBeNull());
});

test("two presses try a name once", async () => {
  const { sent, user, hang } = await open();
  hang();
  await user.dblClick(button("Try again: canyon-tools"));
  expect(sent).toHaveLength(1);
});

test("a transfer that got its name before the dialog opened again leaves nothing to delete", async () => {
  const { sent, user, push } = await open();
  await user.click(button("Delete these files: canyon-tools"));
  await push(received => { received.unnamed = []; });
  // The dialog still shows what he read. The service decides.
  expect(dialog()).toHaveTextContent("canyon-tools");
  expect(sent).toEqual([]);
});

test("unknown names are shown as they are, and say when there can be more", async () => {
  const { push } = await open(own({ strange: [".incoming-a\\u202eb"] }));
  expect(within(page()).getByRole("list", { name: "Unknown names in the received folder" })).toHaveTextContent(".incoming-a\\u202eb");
  expect(page()).not.toHaveTextContent("There can be more.");
  await push(received => { received.strange = Array.from({ length: 20 }, (_, at) => `.incoming-${at}`); });
  expect(page()).toHaveTextContent("There can be more. Only the first 20 are shown.");
});

test("another folder takes a look and then a yes, and sends the real path that was shown", async () => {
  const { sent, user, confirm, push } = await open(own({ unnamed: [] }));
  await user.type(field(), "/work/arrivals");
  confirm();
  await user.click(button("Look at this folder"));
  expect(sent.map(body)).toEqual([{ kind: "received_look", path: "/work/arrivals" }]);
  await push(received => { received.look = look({ path: "/work/real" }); });
  for (const text of ["/work/real", "The path that you typed leads here.", "Not there yet. AgentRelay makes this folder, and none above it."]) expect(page()).toHaveTextContent(text);
  await user.click(button("Use this folder"));
  for (const text of ["/work/real", "Until now", "/work/received", "Files in the old folder stay there.", "A project without Git and without a chat that AgentRelay knows is not noticed."]) expect(dialog()).toHaveTextContent(text);
  expect(within(dialog()).queryByRole("checkbox", { name: /Something is in this folder/ })).toBeNull();
  await user.click(within(dialog()).getByRole("checkbox", { name: /If transfers are arriving, end them\. Their unfinished parts are deleted/ }));
  confirm();
  await user.click(button("Use this folder", dialog()));
  expect(body(sent[1]!)).toEqual({ kind: "received_choose", lookId: "look-1", path: "/work/real", filled: false, endRunning: true, policyVersion });
  await waitFor(() => expect(field()).toHaveValue(""));
});

test("a filled folder needs a tick, and a running transfer is not ended without one", async () => {
  const { sent, user, confirm } = await open(own({ unnamed: [], look: look({ there: true, filled: true, cloud: true }) }));
  await user.type(field(), "/work/arrivals");
  await user.click(button("Use this folder"));
  expect(dialog()).toHaveTextContent(cloudText);
  expect(button("Use this folder", dialog())).toHaveAttribute("aria-disabled", "true");
  await user.click(within(dialog()).getByRole("checkbox", { name: /Something is in this folder/ }));
  // A yes counts for one opening.
  await user.keyboard("{Escape}");
  await user.click(button("Use this folder"));
  expect(within(dialog()).getByRole("checkbox", { name: /Something is in this folder/ })).not.toBeChecked();
  await user.click(within(dialog()).getByRole("checkbox", { name: /Something is in this folder/ }));
  confirm();
  await user.click(button("Use this folder", dialog()));
  expect(body(sent[0]!)).toEqual({ kind: "received_choose", lookId: "look-1", path: "/work/arrivals", filled: true, endRunning: false, policyVersion });
});

test("a look counts only for the path in the field and only for ten minutes", async () => {
  const { user, push } = await open(own({ unnamed: [], look: look() }));
  expect(within(page()).queryByRole("button", { name: "Use this folder" })).toBeNull();
  await user.type(field(), "/work/arrivals");
  expect(button("Use this folder")).toBeVisible();
  await user.type(field(), "2");
  expect(within(page()).queryByRole("button", { name: "Use this folder" })).toBeNull();
  await user.type(field(), "{Backspace}");
  await push((_, view) => { view.now += lookHolds + 1; });
  expect(within(page()).queryByRole("button", { name: "Use this folder" })).toBeNull();
});

test.each([[{ near: ["chats"] }, receivedRefusals.chats], [{ path: "/work/received", there: true, filled: true }, "This is the received folder already."]] as const)("a place that cannot be chosen has no button (%j)", async (more, text) => {
  const { user } = await open(own({ unnamed: [], look: look(more as Partial<ReceivedLook>) }));
  await user.type(field(), "/work/arrivals");
  expect(page()).toHaveTextContent(text);
  expect(within(page()).queryByRole("button", { name: "Use this folder" })).toBeNull();
});

test("a transfer without a name holds the move back", async () => {
  const { user } = await open(own({ unnamed: parts(), look: look() }));
  await user.type(field(), "/work/arrivals");
  expect(button("Use this folder")).toHaveAttribute("aria-disabled", "true");
  expect(button("Use this folder")).toHaveAccessibleDescription("A transfer has no final name yet. Try it again or delete its files first.");
});

test("a refused look stands at its path and takes the older result away", async () => {
  const { user, answers } = await open(own({ unnamed: [], look: look() }));
  await user.type(field(), "/work/arrivals");
  answers.push({ status: "denied", code: "unavailable", message: receivedRefusals.missing });
  await user.click(button("Look at this folder"));
  expect(within(page()).getByText(receivedRefusals.missing)).toBeVisible();
  expect(within(page()).queryByRole("button", { name: "Use this folder" })).toBeNull();
  await user.type(field(), "2");
  expect(within(page()).queryByText(receivedRefusals.missing)).toBeNull();
});

test("a lost answer is not shown as done", async () => {
  const { user } = await open(own({ unnamed: [], look: look() }));
  await user.type(field(), "/work/arrivals");
  await user.click(button("Use this folder"));
  await user.click(button("Use this folder", dialog()));
  expect(dialog()).toHaveTextContent("No answer. It may have happened.");
  expect(within(dialog()).queryByRole("button", { name: "Use this folder" })).toBeNull();
});

test("what was seen in a folder that cannot be used now is told as from the last look", async () => {
  const { push } = await open(), last = "From the last look at it. When that was is not reported.";
  expect(page()).not.toHaveTextContent(last);
  await push(received => { Object.assign(received, { state: "missing", free: null }); });
  expect(within(page()).getByText(last).closest("dd")).toHaveTextContent("3 transfers, 1.2 GB");
  await push(received => { Object.assign(received, { state: "blocked", free: 9_000_000_000 }); });
  expect(within(page()).getAllByText(last)).toHaveLength(2);
  // Nothing was seen, so nothing is old.
  await push(received => { Object.assign(received, { holds: null, free: null }); });
  expect(page()).not.toHaveTextContent(last);
});

test("the dialog says that files arrive only when a computer may send, and tells of an old folder only when there was one", async () => {
  const { user, push } = await open(own({ unnamed: [], look: look() })), arrive = "Files from your other computers arrive here from now on.", old = "Files in the old folder stay there.";
  const none = "No computer may send files here yet. Once you switch that on under Machines, they arrive in this folder.";
  await user.type(field(), "/work/arrivals");
  await user.click(button("Use this folder"));
  for (const text of [arrive, old, "Until now"]) expect(dialog()).toHaveTextContent(text);
  expect(dialog()).not.toHaveTextContent(none);
  await user.keyboard("{Escape}");
  await push((received, view) => { Object.assign(received, { state: "off", path: null, proposed: null }); view.receives![0]!.on = false; });
  await user.click(button("Use this folder"));
  expect(dialog()).toHaveTextContent(none);
  for (const text of [arrive, old, "Until now", "If transfers are arriving"]) expect(dialog()).not.toHaveTextContent(text);
});
