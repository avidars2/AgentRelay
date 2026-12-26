import "@testing-library/jest-dom/vitest";
import { act, cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { WorkspaceView } from "../../contracts";
import { fixture } from "../../fixtures";
import { closeSources, open } from "../machines/harness.test-support";
import { Settings } from "./index";

beforeEach(() => { location.hash = ""; });
afterEach(() => { cleanup(); closeSources(); });

const seeded = (more: Partial<WorkspaceView> = {}): WorkspaceView => ({ ...fixture("Normal day"), ...more });
const panel = () => screen.getByRole("region", { name: "Remote access" });
const row = (name: string) => within(panel()).getByText(name, { selector: "dt" }).parentElement!;
const minutesButton = "Change how long a proof counts", placesButton = "Change how many messages may wait", viewButton = "Change what they see";
const save = () => within(screen.getByRole("dialog")).getByRole("button", { name: "Save" });
const off = (button: HTMLElement) => button.getAttribute("aria-disabled") === "true";
async function dialog(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(within(panel()).getByRole("button", { name }));
  return screen.getByRole("dialog");
}
async function type(user: ReturnType<typeof userEvent.setup>, text: string) {
  const field = within(screen.getByRole("dialog")).getByRole("textbox");
  await user.clear(field);
  if (text) await user.type(field, text);
}

test("without remote access the group says only that, although the places are always reported", async () => {
  const { remoteView: _, remoteMinutes: __, ...view } = seeded();
  expect(view.remotePlaces).toBeDefined();
  await open(view, <Settings />);
  expect(panel()).toHaveTextContent(/^Remote accessNot part of this version yet\.$/);
  expect(within(panel()).queryAllByRole("button")).toEqual([]);
});

test("the price of the minutes stands beside the number, for each number", async () => {
  for (const [minutes, says, price] of [
    [5, "for up to 5 minutes. A reload", "After one touch, somebody with your unlocked phone has up to 5 minutes for every covered action."],
    [1, "for up to 1 minute. A reload", "has up to 1 minute for every covered action."],
    [0, "One proof counts for one action.", "needs a new touch for every action that costs a proof."]
  ] as const) {
    await open(seeded({ remoteMinutes: { minutes, most: 120 } }), <Settings />);
    expect(row("Time of one proof")).toHaveTextContent(says);
    expect(row("Time of one proof")).toHaveTextContent(price);
    cleanup();
  }
});

test("a longer time tells its price before it is saved, and what it never covers", async () => {
  const user = userEvent.setup();
  const { sent, workspace } = await open("Normal day", <Settings />);
  const box = await dialog(user, minutesButton);
  // Nothing changes yet, so there is nothing to save.
  expect(off(save())).toBe(true);
  await type(user, "120");
  expect(box).toHaveTextContent("somebody with your unlocked phone has up to 120 minutes for every covered action");
  expect(box).toHaveTextContent(/of their own every time: approving a deploy, destructive work, spending or an upload/);
  expect(box).toHaveTextContent("letting agents go on that a limit has stopped");
  expect(box).toHaveTextContent("Ending a freeze and resuming a paused agent are covered.");
  await user.click(save());
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ kind: "remote_minutes", minutes: 120, policyVersion: workspace().view.policyVersion });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(row("Time of one proof")).toHaveTextContent("for up to 120 minutes");
});

test("only whole numbers within the bounds can be saved, and 0 only for the minutes", async () => {
  const user = userEvent.setup();
  const { sent } = await open("Normal day", <Settings />);
  for (const [button, good, bad] of [
    [minutesButton, ["0", "120", "4"], ["121", "", "-1", "1.5", "1e1", "abc"]],
    [placesButton, ["1", "50", "9"], ["0", "51", "", "2.5"]]
  ] as const) {
    await dialog(user, button);
    for (const text of bad) { await type(user, text); expect(off(save()), `${button} ${text}`).toBe(true); }
    for (const text of good) { await type(user, text); expect(off(save()), `${button} ${text}`).toBe(false); }
    await user.keyboard("{Escape}");
  }
  expect(sent).toEqual([]);
});

test("the places say how many messages one touch lets go, before and after a change", async () => {
  const user = userEvent.setup();
  const { sent } = await open("Normal day", <Settings />);
  expect(row("Waiting messages")).toHaveTextContent("Up to 10 messages from all remote browsers together may wait for one chat.");
  expect(row("Waiting messages")).toHaveTextContent("can let through up to 10 messages for each chat.");
  const box = await dialog(user, placesButton);
  await type(user, "1");
  expect(box).toHaveTextContent("can let through up to 1 message for each chat.");
  expect(box).toHaveTextContent("What waits already stays, also with a lower number. One “Let them go on” lets all of it through.");
  await user.click(save());
  expect(sent[0]).toMatchObject({ kind: "remote_places", limit: 1 });
  expect(row("Waiting messages")).toHaveTextContent("Up to 1 message from all remote browsers");
});

test("the view can be made stricter and back, and says what cannot be taken back", async () => {
  const user = userEvent.setup();
  const { sent } = await open("Normal day", <Settings />);
  expect(row("What remote browsers see")).toHaveTextContent("They get what the page at the machine shows");
  const box = await dialog(user, viewButton);
  expect(within(box).getByRole("radio", { name: /^Same as at the machine/ })).toBeChecked();
  expect(off(save())).toBe(true);
  expect(box).toHaveTextContent("A page that is not connected may still show what it got before.");
  await user.click(within(box).getByRole("radio", { name: /^Stricter view/ }));
  await user.click(save());
  expect(sent[0]).toMatchObject({ kind: "remote_view", stricter: true });
  expect(row("What remote browsers see")).toHaveTextContent("likely secrets are hidden in every text");
  const again = await dialog(user, viewButton);
  expect(within(again).getByRole("radio", { name: /^Stricter view/ })).toBeChecked();
  await user.click(within(again).getByRole("radio", { name: /^Same as at the machine/ }));
  await user.click(save());
  expect(sent[1]).toMatchObject({ kind: "remote_view", stricter: false });
});

test("a view that another page changes while the dialog is open has to be chosen again", async () => {
  const user = userEvent.setup();
  const { source, sent } = await open("Normal day", <Settings />);
  const box = await dialog(user, viewButton);
  const turn = (stricter: boolean, operationId: string) => act(async () => {
    await source.submit({ kind: "remote_view", stricter, policyVersion: 1, operationId, expectedVersion: 1 }); });
  expect(box).toHaveTextContent("Now they have the same view as at the machine.");
  await turn(true, "elsewhere");
  sent.length = 0;
  expect(box).toHaveTextContent("Now they have the stricter view.");
  expect(within(box).getByRole("status")).toHaveTextContent("This changed while it was open here. Choose again.");
  for (const choice of within(box).getAllByRole("radio")) expect(choice).not.toBeChecked();
  expect(off(save())).toBe(true);
  await user.click(save());
  expect(sent).toEqual([]);
  await user.click(within(box).getByRole("radio", { name: /^Same as at the machine/ }));
  expect(within(box).queryByRole("status")).toBeNull();
  await user.click(save());
  expect(sent).toEqual([expect.objectContaining({ kind: "remote_view", stricter: false })]);
});

test("a stored value that cannot be read warns, and the strictest one can be stored again", async () => {
  const user = userEvent.setup();
  const { sent, answers } = await open(seeded({
    remoteView: { stricter: true, damaged: true }, remotePlaces: { places: 1, most: 50, damaged: true }, remoteMinutes: { minutes: 0, most: 120, damaged: true }
  }), <Settings />);
  const warning = "The stored choice could not be read, so the strictest one counts:";
  expect(row("What remote browsers see")).toHaveTextContent(`${warning} the stricter view is on.`);
  expect(row("Time of one proof")).toHaveTextContent(`${warning} one proof counts for one action.`);
  expect(row("Waiting messages")).toHaveTextContent(`${warning} 1 message may wait for one chat.`);
  for (const [button, action] of [[viewButton, { kind: "remote_view", stricter: true }],
    [minutesButton, { kind: "remote_minutes", minutes: 0 }], [placesButton, { kind: "remote_places", limit: 1 }]] as const) {
    answers.push({ status: "confirmed", duplicate: false, version: 2, summary: "Stored." });
    await dialog(user, button);
    await user.click(save());
    expect(sent.at(-1)).toMatchObject(action);
  }
});

test("nothing warns while the stored values can be read", async () => {
  await open("Normal day", <Settings />);
  expect(panel()).not.toHaveTextContent("could not be read");
});

test("a service that does not offer it says why in words, and no button opens", async () => {
  const user = userEvent.setup();
  const view = seeded(), able = { available: false as const, reason: "Remote access is not connected to this workspace service." };
  await open({ ...view, capabilities: { ...view.capabilities, remote_view: able, remote_minutes: able, remote_places: able } }, <Settings />);
  expect(within(panel()).getByText("Unavailable now. Remote access is not connected to this workspace service.")).toBeVisible();
  for (const name of [viewButton, minutesButton, placesButton]) {
    const button = within(panel()).getByRole("button", { name });
    expect(off(button), name).toBe(true);
    await user.click(button);
    expect(screen.queryByRole("dialog")).toBeNull();
  }
});

test("a number that another page changes while the dialog is open is the one that is compared", async () => {
  const user = userEvent.setup();
  const { source } = await open("Normal day", <Settings />);
  const box = await dialog(user, minutesButton);
  await act(async () => { await source.submit({ kind: "remote_minutes", minutes: 0, policyVersion: 1, operationId: "elsewhere", expectedVersion: 1 }); });
  expect(box).toHaveTextContent("Now it is 0.");
  await type(user, "0");
  expect(off(save())).toBe(true);
  await type(user, "5");
  expect(off(save())).toBe(false);
});

test("changed rules are told for more, and not for less, which the service takes anyway", async () => {
  const user = userEvent.setup();
  const { source, workspace } = await open("Normal day", <Settings />);
  const box = await dialog(user, minutesButton);
  const rules = workspace().view.policyVersion;
  await act(async () => { await source.submit({ kind: "freeze", enabled: true, policyVersion: rules, operationId: "elsewhere", expectedVersion: 1 }); });
  expect(workspace().view.policyVersion).not.toBe(rules);
  await type(user, "4");
  expect(within(box).queryByRole("status")).toBeNull();
  await type(user, "6");
  expect(within(box).getByRole("status")).toBeVisible();
});
