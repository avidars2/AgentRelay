import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { scenarios, sections, type Scenario } from "../../contracts";
import { seedTime } from "../../preview/seeds";
import { previewSource } from "../../preview/source";
import type { PreviewSource } from "../../shared/preview";
import { App } from "../../shell/app";

const sources: PreviewSource[] = [];
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  for (const source of sources.splice(0)) source.close();
});
const slug = (text: string) => text.toLowerCase().replaceAll(" ", "-");

async function open(scenario: Scenario, prepare: (source: PreviewSource) => void = () => {}) {
  location.hash = `#/D/overview/${slug(scenario)}`;
  const source = previewSource(scenario);
  sources.push(source);
  prepare(source);
  render(<App source={source} />);
  await screen.findByRole("heading", { level: 1 });
  return { source, user: userEvent.setup() };
}
// The clock of the page, that many minutes before the seeded time, in any time zone.
const clock = (ago: number) => new Date(seedTime - ago * 60_000).toTimeString().slice(0, 5);
const slider = () => screen.findByRole<HTMLInputElement>("slider", { name: "Where you left off" });
const bay = (name: string) => screen.getByRole("region", { name: new RegExp(`^${name}`) });
const nav = () => within(screen.getByRole("navigation", { name: "Sections" }));
const section = (name: string) => nav().getByRole("button", { name: new RegExp(`^${name}`) });
const design = (letter: string) => within(screen.getByRole("group", { name: "Design" }))
  .getByRole("radio", { name: new RegExp(`^${letter}`) });

test.each(scenarios)("%s: the briefing and every section draw without an error", async scenario => {
  const errors = vi.spyOn(console, "error");
  const { user } = await open(scenario);
  await slider();
  for (const name of ["Waits for you", "Not known", "Changed since your mark", "Nothing new"]) expect(bay(name)).toBeVisible();
  for (const name of sections) {
    await user.click(section(name));
    expect(screen.getByRole("main", { name })).toBeVisible();
    expect(section(name)).toHaveAttribute("aria-current", "page");
  }
  expect(nav().getAllByRole("button")).toHaveLength(sections.length);
  expect(screen.queryByText(/failed to draw/)).toBeNull();
  expect(errors).not.toHaveBeenCalled();
});

test("what waits comes first, then what is not known, then the rest", async () => {
  await open("Conflicting instructions");
  await slider();
  const names = within(screen.getByRole("main")).getAllByRole("heading", { level: 2 }).map(item => item.textContent);
  expect(names.map(name => name!.replace(/ \d+$/, "")))
    .toEqual(["Where you left off", "Waits for you", "Not known", "Changed since your mark", "Nothing new", "The workspace now"]);
  const first = within(bay("Waits for you")).getAllByRole("listitem")[0]!;
  expect(first).toHaveTextContent("Conflicting instructions");
  for (const label of ["Partly done", "Stop not confirmed"]) expect(within(bay("Not known")).getByText(label)).toBeVisible();
  expect(within(bay("Waits for you")).queryByText("Partly done")).toBeNull();
});

test("one step leads from an item to its place, with the item selected", async () => {
  const { user } = await open("Overnight");
  within(bay("Not known")).getByRole("button", { name: "Open task: Find the cause of the loading stall" }).focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("region", { name: "Task: Find the cause of the loading stall" })).toBeVisible();
  // The mark goes along and answers for this one task.
  const line = within(screen.getByRole("complementary", { name: "Since your mark" }));
  await user.click(await line.findByText(/^5 on/));
  expect(line.getByText("The measuring tool stopped answering.")).toBeVisible();
  await user.click(line.getByRole("button", { name: "Briefing" }));
  expect(screen.getByRole("main", { name: "Overview" })).toHaveFocus();
});

test("the mark starts at the last recorded action and moves by keyboard", async () => {
  const { user } = await open("Overnight");
  const mark = await slider();
  expect(mark).toHaveAttribute("aria-valuetext", expect.stringContaining("5 h 18 min ago, 16 changes recorded since"));
  expect(screen.getByText(/^Resumed work\./)).toBeVisible();
  expect(bay("Changed since your mark")).toHaveTextContent("Review who can read save files");
  // jsdom has no arrow keys on a range. The browser check covers those.
  fireEvent.change(mark, { target: { value: String(Number(mark.value) + 285 * 60_000) } });
  expect(mark).toHaveAttribute("aria-valuetext", expect.stringContaining("33 min ago, 0 changes recorded since"));
  expect(bay("Changed since your mark")).toHaveTextContent("Nothing is recorded after your mark.");
  expect(within(bay("Nothing new")).getByRole("button", { name: "Review who can read save files" })).toBeVisible();
  expect(bay("Not known")).toHaveTextContent("Find the cause of the loading stall");

  screen.getByRole("button", { name: "Move the mark to one of your actions" }).focus();
  await user.keyboard("{Enter}");
  await user.click(screen.getByRole("menuitem", { name: /Froze all new work/ }));
  // A menu acts one tick after it closed.
  await waitFor(() => expect(mark).toHaveAttribute("aria-valuetext", expect.stringContaining("5 h 30 min ago, 17 changes")));
});

test("Caught up puts the mark at now, can be taken back and stays reachable", async () => {
  const { user } = await open("Normal day");
  const mark = await slider();
  const before = mark.getAttribute("aria-valuetext");
  const done = screen.getByRole("button", { name: "Caught up" });
  done.focus();
  await user.keyboard("{Enter}");
  expect(mark).toHaveAttribute("aria-valuetext", expect.stringContaining("just now, 0 changes"));
  expect(done).toHaveFocus();
  expect(done).toHaveAccessibleDescription("Nothing is recorded after your mark.");
  // An open request still waits, whatever the mark says.
  expect(bay("Waits for you")).toHaveTextContent("Merge the seam fix");
  await user.click(screen.getByRole("button", { name: /^Back to/ }));
  expect(mark).toHaveAttribute("aria-valuetext", before);
});

test("the mark, the section and the selection survive another design, and a reset clears the mark", async () => {
  const { user } = await open("Overnight");
  const first = (await slider()).getAttribute("aria-valuetext");
  await user.click(screen.getByRole("button", { name: "Caught up" }));
  await user.click(within(bay("Not known")).getByRole("button", { name: /^Open task/ }));
  await user.click(design("A"));
  await user.click(design("D"));
  expect(screen.getByRole("region", { name: "Task: Find the cause of the loading stall" })).toBeVisible();
  await user.click(section("Overview"));
  expect(await slider()).toHaveAttribute("aria-valuetext", expect.stringContaining("just now"));
  await user.click(screen.getByRole("button", { name: "Reset" }));
  await waitFor(async () => expect(await slider()).toHaveAttribute("aria-valuetext", first));
});

test("acting does not move the mark, and the action shows up after it", async () => {
  const { user } = await open("Overnight");
  const mark = await slider();
  const at = mark.value;
  await user.click(screen.getByRole("button", { name: "Freeze all" }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Freeze all" }));
  await waitFor(() => expect(bay("Changed since your mark")).toHaveTextContent("Frozen"));
  expect(mark.value).toBe(at);
  expect(screen.getByRole("region", { name: "Frozen work" })).toBeVisible();
  expect(bay("Nothing new")).toHaveTextContent("New work waits until you resume");
});

test("a refused and a lost action stay visible and are not shown as done", async () => {
  const { user, source } = await open("Normal day");
  await user.click(screen.getByRole("button", { name: /^Review: / }));
  const decide = async () => {
    await user.click(screen.getByRole("button", { name: "Approve" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByRole("textbox"), "Checked the diff");
    await user.click(dialog.getAllByRole("button").at(-1)!);
  };
  const results = () => screen.getByRole("region", { name: "Results of your actions" });
  source.failNext("version_conflict");
  await decide();
  await waitFor(() => expect(results()).toHaveTextContent("Not done"));
  await user.keyboard("{Escape}");
  source.failNext("lost_reply");
  await decide();
  await waitFor(() => expect(results()).toHaveTextContent("No answer. It may have happened."));
  expect(results()).not.toHaveTextContent("Confirmed");
});

test("without recorded activity the briefing says so and still shows what waits", async () => {
  const { user, source } = await open("Overnight", source => {
    vi.spyOn(source, "history").mockRejectedValueOnce(Error("The record could not be read."));
  });
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("It is not known what changed. The record could not be read.");
  expect(screen.queryByRole("slider")).toBeNull();
  expect(bay("Changed since your mark")).toHaveTextContent("Not known.");
  expect(bay("Waits for you")).toHaveTextContent("Working session ended");
  await user.click(within(alert).getByRole("button", { name: "Try again" }));
  expect(await slider()).toBeVisible();
  act(() => source.setService(false));
  expect(screen.getByText(/This is the last view that arrived/)).toBeVisible();
  expect(bay("Changed since your mark")).toHaveTextContent("from an earlier load");
  expect(bay("Other open work")).toHaveTextContent("it can have changed");
  expect(screen.queryByRole("region", { name: /^Nothing new/ })).toBeNull();
});

test("time that is not loaded is said to be missing, never shown as quiet", async () => {
  await open("Overnight", source => {
    const all = source.history.bind(source);
    // A long record: every page is short and none is the last.
    vi.spyOn(source, "history").mockImplementation(async query => {
      const page = await all({ ...query, limit: 2 });
      return { ...page, next: page.next ?? page.entries.at(-1)!.id };
    });
  });
  const mark = await slider();
  expect(screen.getByText(/No action of yours is in the loaded activity\./)).toBeVisible();
  await waitFor(() => expect(mark).toHaveAttribute("aria-valuetext", expect.stringContaining("at least 8 changes")));
  expect(screen.getByText(/Only the newest 8 entries are loaded/)).toBeVisible();
});

const text = (name: string) => bay(name).textContent!;
const total = (name: string) => within(bay(name)).getByRole("heading", { level: 2 }).textContent!.match(/\d+$/)![0];

test.each(scenarios)("%s: the headline counts what the lists show", async scenario => {
  await open(scenario);
  const mark = await slider();
  const headline = screen.getByRole("heading", { level: 1 }).textContent!;
  for (const [name, words] of [["Waits for you", /(\d+) things? waits? for you/], ["Not known", /(\d+) things? (?:is|are) not known/]] as const) {
    const rows = within(bay(name)).queryAllByRole("listitem").length;
    expect(total(name)).toBe(String(rows));
    expect(headline.match(words)?.[1] ?? "0").toBe(String(rows));
  }
  const recorded = mark.getAttribute("aria-valuetext")!.match(/(\d+) changes? recorded/)![1];
  if (recorded !== "0") expect(screen.getByRole("main")).toHaveTextContent(new RegExp(`Since .*, ${recorded} changes? w`));
});

test("a count in the headline leads to its list", async () => {
  const { user } = await open("Overnight");
  await slider();
  for (const [count, name] of [[/not known/, "Not known"], [/for you/, "Waits for you"]] as const) {
    await user.click(within(screen.getByRole("heading", { level: 1 })).getByRole("button", { name: count }));
    expect(within(bay(name)).getByRole("heading", { level: 2 })).toHaveFocus();
  }
});

test("each item says on which side of the mark it is", async () => {
  await open("Approvals pending");
  await slider();
  const sides = within(bay("Waits for you")).getAllByRole("listitem").map(item => item.textContent!);
  expect(sides.filter(side => side.includes("Since your mark"))).toHaveLength(1);
  // The service does not say that a request is as old as its need.
  expect(sides.filter(side => side.includes("Before your mark"))).toHaveLength(0);
});

test.each(["Caught up", "End"])("after %s, a disconnect at the same clock time is news", async way => {
  const { user, source } = await open("Normal day");
  const mark = await slider();
  if (way === "End") fireEvent.change(mark, { target: { value: mark.max } });
  else await user.click(screen.getByRole("button", { name: way }));
  expect(screen.getByRole("main")).toHaveTextContent("nothing was recorded");
  expect(screen.queryByText("Since your mark")).toBeNull();
  const laptop = (await source.snapshot()).machines.find(machine => machine.name === "Build laptop")!;
  act(() => source.setMachineConnected(laptop.id, false));
  await waitFor(() => expect(mark).toHaveAttribute("aria-valuetext", expect.stringMatching(/just now, [1-9]\d* changes? recorded/)));
  expect(screen.getByRole("main")).not.toHaveTextContent("nothing was recorded");
  const row = (name: string, title: string) => within(bay(name)).getAllByRole("listitem").find(item => item.textContent!.includes(title))!;
  // The last contact is not after the mark, so only the item is new.
  expect(row("Waits for you", "Build laptop")).toHaveTextContent("New here since you set the mark");
  expect(row("Waits for you", "Build laptop")).not.toHaveTextContent("Since your mark");
  expect(within(bay("Not known")).getAllByText("Since your mark").length).toBeGreaterThan(0);
  // Taken in, it is old again.
  await user.click(screen.getByRole("button", { name: "Caught up" }));
  // The view does not say when the connection was lost, so no side is claimed.
  expect(row("Waits for you", "Build laptop")).not.toHaveTextContent(/(Since|Before) your mark/);
  expect(row("Not known", "Package the canyon map")).toHaveTextContent("Before your mark");
  expect(screen.getByRole("main")).toHaveTextContent("nothing was recorded");
});

test("a machine item opens that machine", async () => {
  const { user } = await open("Laptop offline");
  await slider();
  await user.click(screen.getByRole("button", { name: "See machine: Build laptop" }));
  expect(screen.getByRole("main", { name: "Machines" })).toHaveTextContent("Build laptop");
});

test("the first mark finds the last action on a later page", async () => {
  await open("Overnight", source => {
    const all = source.history.bind(source);
    vi.spyOn(source, "history").mockImplementation(query => all({ ...query, limit: 10 }));
  });
  expect(await slider()).toHaveAttribute("aria-valuetext", expect.stringContaining("5 h 18 min ago, 16 changes"));
  expect(screen.queryByText(/No action of yours/)).toBeNull();
});

test("a failed later page keeps the open question, and a retry finds the action", async () => {
  const { user } = await open("Overnight", source => {
    const all = source.history.bind(source);
    let failed = false;
    vi.spyOn(source, "history").mockImplementation(async query => {
      if (query.cursor && !failed) { failed = true; throw Error("The page was lost."); }
      return all({ ...query, limit: 10 });
    });
  });
  const mark = await slider();
  expect(screen.getByText(/No action of yours is in the loaded activity\./)).toBeVisible();
  const alert = screen.getByRole("alert");
  expect(alert).toHaveTextContent("The page was lost.");
  expect(text("Other open work")).toContain("it can have changed");
  await user.click(within(alert).getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(mark).toHaveAttribute("aria-valuetext", expect.stringContaining("5 h 18 min ago, 16 changes")));
  expect(bay("Nothing new")).toBeVisible();
});

test("a whole record without an action of the operator says so", async () => {
  await open("Overnight", source => {
    const all = source.history.bind(source);
    vi.spyOn(source, "history").mockImplementation(async query => {
      const page = await all(query);
      return { ...page, entries: page.entries.filter(entry => entry.actor !== "operator") };
    });
  });
  await slider();
  expect(screen.getByText(/No action of yours is recorded\./)).toBeVisible();
});

test("a refresh that fails is said everywhere it matters and can be tried again", async () => {
  const { user, source } = await open("Normal day");
  await slider();
  const history = vi.spyOn(source, "history").mockRejectedValue(Error("The record could not be read."));
  act(() => source.setMachineConnected("mobile", false));
  const alert = await screen.findByRole("alert");
  expect(screen.getByRole("main")).toHaveTextContent(/at least \d+ changes/);
  expect(bay("Changed since your mark")).toHaveTextContent("from an earlier load");
  expect(bay("Other open work")).toBeVisible();
  history.mockRestore();
  await user.click(within(alert).getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(bay("Nothing new")).toBeVisible());
});

test("a view that leaves out rows says so beside the counts and calls nothing new or unchanged", async () => {
  await open("Normal day", source => {
    const all = source.snapshot.bind(source);
    vi.spyOn(source, "snapshot").mockImplementation(async () => ({ ...await all(), omitted: { tasks: 3, messages: 1 } }));
  });
  await slider();
  expect(screen.getByText(/leaves out 3 older tasks and 1 older message/)).toBeVisible();
  expect(bay("Other open work")).toHaveTextContent("this view leaves out older work and messages");
});

test("one unreadable time does not take the page down", async () => {
  await open("Normal day", source => {
    const all = source.history.bind(source);
    vi.spyOn(source, "history").mockImplementation(async query => {
      const page = await all(query);
      return { ...page, entries: page.entries.map((entry, index) => index > 5 || entry.actor === "operator" ? entry : { ...entry, at: 1e20 }) };
    });
  });
  await slider();
  expect(screen.getAllByText("Time not known").length).toBeGreaterThan(0);
  expect(screen.queryByText(/failed to draw/)).toBeNull();
  expect(bay("Other open work")).toHaveTextContent("it can have changed");
});

test("the slider moves by whole steps from where the mark is", async () => {
  await open("Overnight");
  const mark = await slider();
  const [value, step] = [Number(mark.value), Number(mark.step)];
  expect((value - Number(mark.min)) % step).toBe(0);
  expect((Number(mark.max) - value) % step).toBe(0);
  fireEvent.change(mark, { target: { value: String(value + step) } });
  expect(Number(mark.value)).toBe(value + step);
});

test("a message about a task counts as a change of that task", async () => {
  await open("Overnight");
  const mark = await slider();
  // From 23:12 to 03:12, before the correction of 03:42.
  fireEvent.change(mark, { target: { value: String(Number(mark.value) + 240 * 60_000) } });
  expect(mark).toHaveAttribute("aria-valuetext", expect.stringContaining(`${clock(78)}, 1 h 18 min ago`));
  expect(within(bay("Changed since your mark")).getByRole("button", { name: "Review who can read save files" })).toBeVisible();
  expect(bay("Nothing new")).not.toHaveTextContent("Review who can read save files");
});

test("an empty record does not hide what the view shows as newer", async () => {
  await open("Normal day", source => {
    vi.spyOn(source, "history").mockResolvedValue({ entries: [], next: null });
  });
  await slider();
  expect(screen.getByRole("main")).toHaveTextContent("nothing was recorded in Example Game Studio. The lists below show something newer");
  expect(bay("Changed since your mark")).toHaveTextContent("No entry after your mark is loaded for it.");
});

test("after an action in another design, the mark says only that it is an action of the operator", async () => {
  location.hash = "#/A/overview/overnight";
  const source = previewSource("Overnight");
  sources.push(source);
  render(<App source={source} />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Freeze all" }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Freeze all" }));
  await user.click(design("D"));
  await slider();
  const tape = screen.getByRole("region", { name: "Where you left off" });
  expect(tape).toHaveTextContent(/Set to this recorded action of yours: Froze all new work/);
  expect(tape).not.toHaveTextContent(/before you opened/);
});

test("a message can be in the changes and with its delivery item, and the hint says so", async () => {
  await open("Overnight");
  const mark = await slider();
  fireEvent.change(mark, { target: { value: String(Number(mark.value) + 240 * 60_000) } });
  const item = within(bay("Not known")).getAllByRole("listitem").find(row => row.textContent!.includes("Delivery not known"))!;
  expect(item).toHaveTextContent("After your mark: Correction");
  expect(bay("Changed since your mark")).toHaveTextContent("Review who can read save files");
  expect(bay("Changed since your mark")).toHaveTextContent("A message can be listed here and also with its delivery item.");
  expect(bay("Changed since your mark")).not.toHaveTextContent("not listed");
});

test("a task with a failed message is not said to be without a failure", async () => {
  const { user } = await open("Overnight", source => {
    const all = source.snapshot.bind(source);
    vi.spyOn(source, "snapshot").mockImplementation(async () => {
      const view = await all();
      const task = view.tasks.find(item => item.title === "Publish the launch page")!;
      const [agent] = view.agents;
      view.messages.push({ id: "lost", sender: "operator", kind: "message", to: { kind: "agent", id: agent!.id }, text: "Wait.",
        at: view.now - 60 * 60_000, taskId: task.id, replyTo: null, ackRequested: false,
        deliveries: [{ agent: agent!.id, state: "failed", reason: null }] });
      return view;
    });
  });
  await slider();
  await user.click(screen.getByRole("button", { name: "Caught up" }));
  expect(bay("Waits for you")).toHaveTextContent("Delivery failed");
  expect(bay("Nothing new")).toHaveTextContent("Publish the launch page");
  expect(bay("Nothing new")).not.toHaveTextContent(/decision|failure/);
});

const line = () => screen.getByRole("complementary", { name: "Since your mark" });

test("pausing an agent is not said to be missing for that agent, only not done by it", async () => {
  const { user } = await open("Normal day");
  await slider();
  await user.click(section("Agents"));
  await user.click(screen.getAllByRole("button", { name: /Wren/ })[0]!);
  expect(line()).toHaveTextContent("None recorded by “Wren”");
  await user.click(screen.getByRole("button", { name: /^Pause/ }));
  const dialog = screen.queryByRole("dialog");
  if (dialog) await user.click(within(dialog).getAllByRole("button").at(-1)!);
  await waitFor(() => expect(line()).toHaveTextContent("7 changes recorded"));
  expect(line()).toHaveTextContent("None recorded by “Wren”");
  expect(line()).not.toHaveTextContent("for “Wren”");
});

test("a task that the view shows as changed is not said to have no change", async () => {
  const { user } = await open("Normal day", source => { vi.spyOn(source, "history").mockResolvedValue({ entries: [], next: null }); });
  await slider();
  await user.click(within(bay("Changed since your mark")).getAllByRole("button")[0]!);
  expect(line()).toHaveTextContent("The view shows a later change of this task or a later message about it.");
  expect(line()).not.toHaveTextContent("None recorded");
});

test("a view that is not current claims nothing about this moment", async () => {
  const { user, source } = await open("Overnight");
  const mark = await slider();
  const page = () => screen.getByRole("main");
  expect(page()).toHaveTextContent(`${clock(0)}, time of this view`);
  await user.click(screen.getByRole("button", { name: "Freeze all" }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Freeze all" }));
  await waitFor(() => expect(bay("Nothing new")).toHaveTextContent("New work waits until you resume"));
  act(() => source.setService(false));
  expect(page()).toHaveTextContent(`This is the last view that arrived, from 14 Sept, ${clock(0)}.`);
  // The shared Frozen panel has its own words.
  for (const part of [...document.querySelectorAll(".d-lede, .d-tape, .d-bay")]) {
    expect(part).not.toHaveTextContent(/\bnow\b(?! and| on it)|\bago\b|until you resume/);
  }
  const position = mark.getAttribute("aria-valuetext")!;
  expect(position.replace(/^\d+ \w+, /, "")).toBe(`${clock(318)}, at least 17 changes recorded since`);
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/things waited for you\. \d+ things were not known\./);
  expect(screen.getByRole("heading", { name: "The workspace in the last view" })).toBeVisible();
});

test("the design chosen during an outage gives the time of the shared bar", async () => {
  location.hash = "#/A/overview/overnight";
  const source = previewSource("Overnight");
  sources.push(source);
  render(<App source={source} />);
  const user = userEvent.setup();
  await screen.findByRole("button", { name: "Freeze all" });
  act(() => source.setService(false));
  await user.click(design("D"));
  expect(await screen.findByText(`This is the last view that arrived, from 14 Sept, ${clock(0)}.`)).toBeVisible();
  expect(document.querySelector(".stale")).toHaveTextContent(`as it was at ${clock(0)}.`);
});

test("an empty list speaks of the last view while the connection is gone", async () => {
  const { source } = await open("Completed");
  const headline = await screen.findByRole("heading", { level: 1 });
  expect(headline).toHaveTextContent("Nothing is listed as waiting for you.");
  act(() => source.setService(false));
  expect(headline).toHaveTextContent("Nothing was listed as waiting for you.");
});

test("one identity warning is one item, and its decision names the other key", async () => {
  const { user, source } = await open("Normal day");
  await slider();
  const before = Number(total("Waits for you"));
  act(() => source.presentOtherKey!("mobile"));
  await waitFor(() => expect(total("Waits for you")).toBe(String(before + 1)));
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(new RegExp(`^${before + 1} things wait for you`));
  const { fingerprint } = (await source.snapshot()).machines.find(machine => machine.id === "mobile")!.identityWarning!;
  const submit = vi.spyOn(source, "submit");
  await user.click(screen.getByRole("button", { name: "See machine: Build laptop" }));
  await user.click(screen.getByRole("button", { name: /^Keep/ }));
  const dialog = within(screen.getByRole("dialog"));
  expect(screen.getByRole("dialog")).toHaveTextContent(fingerprint);
  const box = dialog.queryByRole("checkbox");
  if (box) await user.click(box);
  await user.click(dialog.getAllByRole("button").at(-1)!);
  await waitFor(() => expect(submit).toHaveBeenCalled());
  expect(submit.mock.calls[0]![0]).toMatchObject({ kind: "device", machineId: "mobile", warning: { fingerprint } });
});
