import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import type { Intent } from "../contracts";
import { previewSource } from "../preview/source";
import { left } from "../shared/format";
import { App } from "./app";

const week = 604_800_000, hour = 3_600_000;
let close = () => {};
afterEach(() => { cleanup(); close(); });

// The real preview with a session of 7 days for Flint, one hour later.
async function open(design: string, section: string) {
  const source = previewSource("Normal day");
  close = () => source.close();
  let counter = 0;
  const submit = async (body: object) => {
    const view = await source.snapshot();
    return source.submit({ operationId: `setup-${++counter}`, expectedVersion: view.version, policyVersion: view.policyVersion, ...body } as Intent);
  };
  await submit({ kind: "session", agentId: "flint", confirmed: false, durationMs: week });
  const { snapshot, subscribe } = source;
  const later = <T extends { now: number }>(view: T) => ({ ...view, now: view.now + hour });
  source.snapshot = async () => later(await snapshot());
  source.subscribe = call => subscribe(view => call(later(view)));
  location.hash = `#/${design}/${section}`;
  render(<App source={source} />);
  await screen.findByRole("navigation", { name: "Sections" });
  return { user: userEvent.setup(), submit };
}
const row = () => document.querySelector<HTMLElement>("li.session-row[data-agent=flint]")!;
const dated = /\d\d:\d\d on 21 Sept?/;

test.each(["A", "B", "C", "D"])("design %s tells the days, hours and date of a session that lasts a week", async design => {
  const { user } = await open(design, "machines");
  await user.click(await screen.findByRole("button", { name: "Build laptop" }));
  expect(row()).toHaveTextContent("6 d 23 h left");
  expect(row()).toHaveTextContent(new RegExp(`ends ${dated.source}`));
  await user.click(within(row()).getByRole("button", { name: "Extend the working session of Flint" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(screen.getByRole("dialog")).toHaveTextContent("6 d 23 h left");
  expect(screen.getByRole("dialog")).toHaveTextContent("This is shorter than the time left now.");
  await user.click(dialog.getByRole("radio", { name: "7 days" }));
  expect(screen.getByRole("dialog")).toHaveTextContent("7 days left, counted from now");
  await user.click(dialog.getByRole("button", { name: "Set to 7 days" }));
  cleanup();

  const agents = await open(design, "agents");
  await agents.user.click((await screen.findAllByRole("button", { name: /^Flint/ }))[0]!);
  const details = await screen.findByRole("region", { name: "Details of Flint" });
  expect(details).toHaveTextContent(new RegExp(`6 d 23 h left, ends at ${dated.source}`));
  cleanup();

  // What tier C is granted for is said before it is confirmed.
  const approvals = await open(design, "approvals");
  await approvals.user.click(within(await screen.findByRole("group", { name: "Tier of Flint" })).getByRole("button", { name: "Tier C" }));
  expect(screen.getByRole("dialog")).toHaveTextContent(
    new RegExp(`The working session has 6 d 23 h left and ends ${dated.source}\\. Tier C ends with it, unless you extend it\\.`));
  expect(screen.getByRole("button", { name: "Set tier C" })).toHaveAttribute("aria-disabled", "true");
});

test("the overview of A gives the days and hours, and B gives them for a paused agent", async () => {
  await open("A", "overview");
  expect(await screen.findByRole("treeitem", { name: /^Flint,.*6 d 23 h left/ })).toBeVisible();
  cleanup();
  const { submit } = await open("B", "overview");
  await act(async () => { await submit({ kind: "pause", agentId: "flint", paused: true }); });
  expect(await screen.findByText(/Paused\. Working session has 6 d 23 h left/)).toBeVisible();
  expect(left({ now: 0 } as never, week - hour)).toBe("6 d 23 h left");
});
