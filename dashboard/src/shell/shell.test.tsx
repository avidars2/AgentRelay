import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  scenarios, sections, type Connection, type Intent, type Outcome, type Scenario, type WorkspaceView
} from "../contracts";
import { ActionDialog } from "../components/action-dialog";
import { returnFocus } from "../components/focus";
import { Menu } from "../components/menu";
import type { PreviewSource } from "../shared/preview";
import { clock } from "../shared/format";
import { readHash, useDraft, useWorkspace, WorkspaceProvider, writeHash } from "../shared/workspace";
import { App } from "./app";
import { Notices } from "./notices";

const base: WorkspaceView = {
  id: "w", name: "Example Studio", version: 1, policyVersion: 1, mode: "preview", now: 0,
  frozen: false, machines: [], clients: [], agents: [], tasks: [], approvals: [], messages: [],
  omitted: { tasks: 0, messages: 0 }, routes: [], capabilities: { freeze: { available: true } }
};

function double() {
  let view = base;
  let scenario: Scenario = "Normal day";
  const views = new Set<(view: WorkspaceView) => void>();
  const connections = new Set<(connection: Connection) => void>();
  const sent: Intent[] = [];
  const answers: Outcome[] = [];
  const show = (next: Partial<WorkspaceView>) => {
    view = { ...view, ...next };
    views.forEach(call => call(view));
  };
  const source: PreviewSource = {
    get scenario() { return scenario; },
    load(next) { scenario = next; show({ ...base }); },
    reset: vi.fn(() => show({ ...base })),
    setMachineConnected: vi.fn(), failNext: vi.fn(), setService: vi.fn(),
    snapshot: async () => view,
    subscribe(call) { views.add(call); return () => views.delete(call); },
    watchConnection(call) {
      connections.add(call);
      call({ state: "online" });
      return () => connections.delete(call);
    },
    async submit(intent) {
      sent.push(intent);
      return answers.shift() ?? { status: "confirmed", duplicate: false, version: 2, summary: "Frozen." };
    },
    history: async () => ({ entries: [], next: null }),
    close() {}
  };
  return { source, sent, answers, show,
    connect: (next: Connection) => connections.forEach(call => call(next)) };
}

beforeEach(() => { location.hash = ""; });
afterEach(cleanup);

test("address keeps design, section and scenario and ignores nonsense", () => {
  for (const scenario of scenarios) {
    for (const section of sections) {
      const hash = writeHash("C", section, scenario);
      expect(readHash(hash)).toEqual({ variation: "C", section, scenario });
    }
  }
  expect(readHash("#/x/<b>/zz")).toEqual({ variation: "A", section: "Overview", scenario: null });
});

test("marked preview reaches every section by keyboard and keeps its place across designs", async () => {
  const user = userEvent.setup();
  render(<App source={double().source} />);
  expect(await screen.findByText(/synthetic data/i)).toBeVisible();
  const nav = screen.getByRole("navigation", { name: "Sections" });
  for (const section of sections) {
    within(nav).getByRole("button", { name: section }).focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("main", { name: section })).toBeInTheDocument();
  }
  await user.click(screen.getByRole("radio", { name: /^B/ }));
  expect(screen.getByRole("main", { name: "Settings" })).toBeInTheDocument();
  expect(location.hash).toBe("#/B/settings/normal-day");
  await user.selectOptions(screen.getByLabelText("Scenario"), "Overnight");
  expect(location.hash).toBe("#/B/settings/overnight");
});

function Probe() {
  const { selection, select, reset } = useWorkspace();
  const [draft, setDraft] = useDraft("message", "");
  return <>
    <input aria-label="Draft" value={draft} onChange={event => setDraft(event.target.value)} />
    <output>{selection.task ?? "none"}</output>
    <button onClick={() => select({ task: "t1" })}>pick</button>
    <button onClick={reset}>reset</button>
    <ActionDialog kind="freeze" title="Freeze all" confirm="Freeze" trigger="Open"
      impact={seen => <p>Policy {seen.policyVersion}</p>}
      body={seen => ({ kind: "freeze", enabled: true, policyVersion: seen.policyVersion })} />
  </>;
}
function probe(world = double(), connection: Connection = { state: "online" }) {
  const show = (view: WorkspaceView) =>
    <WorkspaceProvider source={world.source} view={view} connection={connection}><Probe /></WorkspaceProvider>;
  const screen = render(show(base));
  return { ...world, update: (view: WorkspaceView) => screen.rerender(show(view)) };
}

test("selection and drafts survive updates, and reset clears them", async () => {
  const user = userEvent.setup();
  const world = probe();
  await user.type(screen.getByLabelText("Draft"), "hold on");
  await user.click(screen.getByText("pick"));
  world.update({ ...base, version: 9 });
  expect(screen.getByLabelText("Draft")).toHaveValue("hold on");
  expect(screen.getByRole("status")).toHaveTextContent("t1");
  await user.click(screen.getByText("reset"));
  expect(world.source.reset).toHaveBeenCalledOnce();
  expect(screen.getByLabelText("Draft")).toHaveValue("");
  expect(screen.getByRole("status")).toHaveTextContent("none");
});

test("an action uses what the operator saw and needs a fresh look after a refusal", async () => {
  const user = userEvent.setup();
  const world = probe();
  world.answers.push({ status: "denied", code: "stale", message: "Policy changed." });
  await user.click(screen.getByRole("button", { name: "Open" }));
  world.update({ ...base, version: 2, policyVersion: 2 });
  await user.click(screen.getByRole("button", { name: "Freeze" }));
  expect(world.sent[0]).toMatchObject({ policyVersion: 1, enabled: true });
  expect(screen.getByRole("alert")).toHaveTextContent("Policy changed.");
  await user.click(screen.getByRole("button", { name: /latest state/ }));
  expect(screen.getByText("Policy 2")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Freeze" }));
  expect(world.sent[1]).toMatchObject({ policyVersion: 2 });
  expect(world.sent[1]!.operationId).not.toBe(world.sent[0]!.operationId);
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a disconnected workspace explains the control instead of sending", async () => {
  const user = userEvent.setup();
  const world = probe(double(), { state: "offline", reason: "Service stopped." });
  const open = screen.getByRole("button", { name: "Open" });
  expect(open).toHaveAttribute("aria-disabled", "true");
  expect(open).toHaveAccessibleDescription(/not connected/i);
  await user.click(open);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(world.sent).toEqual([]);
});

test("a lost answer is never shown as success and retries the same operation", async () => {
  const user = userEvent.setup();
  const world = double();
  function Send() {
    const { submit } = useWorkspace();
    return <button onClick={() => void submit({ kind: "freeze", enabled: true, policyVersion: 1 })}>send</button>;
  }
  render(<WorkspaceProvider source={world.source} view={base} connection={{ state: "online" }}>
    <Send /><Notices /></WorkspaceProvider>);
  world.answers.push({ status: "unknown", message: "Connection closed." });
  await user.click(screen.getByText("send"));
  expect(screen.getByText(/may have happened/)).toBeVisible();
  expect(screen.queryByText("Confirmed")).toBeNull();
  await user.click(screen.getByRole("button", { name: /retry same/i }));
  expect(world.sent[1]).toEqual(world.sent[0]);
  expect(screen.getByText("Confirmed")).toBeVisible();
  expect(screen.queryByText(/may have happened/)).toBeNull();
});

test("loading, failure and offline states are explicit", async () => {
  const user = userEvent.setup();
  const world = double();
  const read = vi.spyOn(world.source, "snapshot").mockRejectedValueOnce(Error("x"));
  render(<App source={world.source} />);
  expect(screen.getByRole("status")).toHaveTextContent("Opening");
  expect(await screen.findByRole("alert")).toHaveTextContent("could not be read");
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText(/synthetic data/i)).toBeVisible();
  expect(read).toHaveBeenCalledTimes(2);
  act(() => world.connect({ state: "offline", reason: "Service stopped." }));
  expect(screen.getByText("Service offline")).toBeVisible();
});

function live(world = double(), extra: ReactNode = null) {
  let api!: ReturnType<typeof useWorkspace>;
  function Grab() { api = useWorkspace(); return null; }
  const show = (view: WorkspaceView) =>
    <WorkspaceProvider source={world.source} view={view} connection={{ state: "online" }}>
      <Grab />
      <ActionDialog kind="freeze" title="Freeze all" confirm="Freeze" trigger="Open"
        note={{ label: "Why", required: false }} impact={() => null}
        body={seen => ({ kind: "freeze", enabled: true, policyVersion: seen.policyVersion })}>
        <input aria-label="One line" /></ActionDialog>
      <Notices />{extra}
    </WorkspaceProvider>;
  const page = render(show(base));
  return { ...world, api: () => api, freeze: () =>
      api.submit({ kind: "freeze", enabled: true, policyVersion: 1 }),
    update: (view: WorkspaceView) => page.rerender(show(view)) };
}
const settle = () => act(() => new Promise(done => setTimeout(done, 20)));

test("focus returns to the control that opened a dialog, also through a menu", async () => {
  const user = userEvent.setup();
  function Both() {
    const [open, setOpen] = useState(false);
    return <><Menu label="More" trigger="More" items={[{ label: "Freeze", onSelect: () => setOpen(true) }]} />
      <ActionDialog kind="freeze" title="From menu" confirm="Go" open={open} onOpenChange={setOpen}
        impact={() => null} body={() => null} /></>;
  }
  live(double(), <Both />);
  const open = screen.getByRole("button", { name: "Open" });
  open.focus();
  await user.keyboard("{Enter}{Escape}");
  await settle();
  expect(open).toHaveFocus();
  const more = screen.getByRole("button", { name: "More" });
  more.focus();
  await user.keyboard("{Enter}{Enter}");
  await settle();
  expect(screen.getByRole("dialog", { name: "From menu" })).toBeVisible();
  await user.keyboard("{Escape}");
  await settle();
  expect(more).toHaveFocus();
});

test("focus moves to the section when the control that opened a dialog goes away", async () => {
  const user = userEvent.setup();
  // The row leaves with the confirmation, a moment after it, or stays but is hidden.
  function Row({ leaves }: { leaves: "at once" | "later" | "hidden" | "to a sibling" }) {
    const [here, setHere] = useState(true);
    const next = useRef<HTMLButtonElement>(null);
    useEffect(() => { if (!here && leaves === "to a sibling") next.current?.focus(); }, [here, leaves]);
    return <main id="content" tabIndex={-1}><button ref={next}>Next row</button>
      {(here || leaves === "hidden") && <div style={here ? undefined : { display: "none" }}>
        <ActionDialog kind="freeze" title="Row action" confirm="Do it" trigger="Act" impact={() => null}
          body={seen => ({ kind: "freeze", enabled: true, policyVersion: seen.policyVersion })}
          onDone={() => { if (leaves === "at once" || leaves === "hidden") setHere(false); else setTimeout(() => setHere(false), 40); }} />
      </div>}</main>;
  }
  for (const leaves of ["at once", "later", "hidden", "to a sibling"] as const) {
    live(double(), <Row leaves={leaves} />);
    screen.getByRole("button", { name: "Act" }).focus();
    await user.keyboard("{Enter}");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Do it" }));
    await settle();
    await settle();
    await settle();
    expect(screen.queryByRole("button", { name: "Act" })).toBeNull();
    expect(leaves === "to a sibling" ? screen.getByRole("button", { name: "Next row" }) : screen.getByRole("main")).toHaveFocus();
    cleanup();
  }
});

test("focus that the operator moved stays when the opener goes away later", async () => {
  const user = userEvent.setup();
  let remove!: () => void;
  function Row() {
    const [here, setHere] = useState(true);
    remove = () => setHere(false);
    return <main id="content" tabIndex={-1}><button>Other</button>
      {here && <ActionDialog kind="freeze" title="Row action" confirm="Do it" trigger="Act" impact={() => null}
        body={() => null} />}</main>;
  }
  live(double(), <Row />);
  const opener = screen.getByRole("button", { name: "Act" });
  opener.focus();
  await user.keyboard("{Enter}{Escape}");
  await settle();
  expect(opener).toHaveFocus();
  screen.getByRole("button", { name: "Other" }).focus();
  act(() => remove());
  await settle();
  expect(screen.getByRole("button", { name: "Other" })).toHaveFocus();
});

test("menus open inside the theme on a fresh page", async () => {
  const user = userEvent.setup();
  render(<App source={double().source} />);
  await user.click(await screen.findByRole("button", { name: "Simulate" }));
  expect(screen.getByRole("menu").closest(".frame")).not.toBeNull();
});

test("Enter after a lost answer cannot send a second action", async () => {
  const user = userEvent.setup();
  const world = live();
  world.answers.push({ status: "unknown", message: "Lost." });
  await user.click(screen.getByRole("button", { name: "Open" }));
  await user.click(screen.getByRole("button", { name: "Freeze" }));
  await user.type(screen.getByLabelText("One line"), "{Enter}");
  expect(world.sent).toHaveLength(1);
});

test("later refusals never push out an unresolved action", async () => {
  const world = live();
  world.answers.push({ status: "unknown", message: "Lost." });
  for (let i = 0; i < 6; i++) world.answers.push({ status: "denied", code: "stale", message: "No." });
  for (let i = 0; i < 7; i++) await act(async () => { await world.freeze(); });
  expect(world.api().notices.filter(notice => notice.intent)).toHaveLength(1);
  expect(world.api().notices).toHaveLength(6);
});

test("a late answer enters neither a reset workspace nor a reopened dialog", async () => {
  const user = userEvent.setup();
  const world = double();
  const waiting: ((outcome: Outcome) => void)[] = [];
  world.source.submit = () => new Promise(done => waiting.push(done));
  const { api, freeze } = live(world);
  act(() => { void freeze(); });
  act(() => api().reset());
  await act(async () => waiting.shift()!({ status: "unknown", message: "Lost." }));
  expect(api().notices).toEqual([]);
  await user.click(screen.getByRole("button", { name: "Open" }));
  await user.click(screen.getByRole("button", { name: "Freeze" }));
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Open" }));
  await user.type(screen.getByLabelText("Why"), "typed later");
  await act(async () => waiting.shift()!(
    { status: "confirmed", duplicate: false, version: 2, summary: "Frozen." }));
  expect(screen.getByLabelText("Why")).toHaveValue("typed later");
});

test("a confirmation leaves on time while the workspace keeps changing", async () => {
  const world = live();
  await act(async () => { await world.freeze(); });
  expect(screen.getByText("Confirmed")).toBeVisible();
  vi.useFakeTimers();
  world.update({ ...base, version: 2 });
  await act(async () => { await world.freeze(); });
  for (let version = 3; version < 7; version++) {
    act(() => vi.advanceTimersByTime(2000));
    world.update({ ...base, version });
  }
  vi.useRealTimers();
  expect(screen.queryByText("Confirmed")).toBeNull();
});

test("following a link that vanishes with its section moves focus to the new one", async () => {
  const user = userEvent.setup();
  function Jump() {
    const { section, go } = useWorkspace();
    return section === "Overview" ? <button onClick={() => go("Tasks")}>jump</button>
      : <main id="content" tabIndex={-1}>there</main>;
  }
  live(double(), <Jump />);
  await user.click(screen.getByText("jump"));
  expect(screen.getByText("there")).toHaveFocus();
});

test("focus returns without a scroll only to a control in sight, not to one under the bar", () => {
  render(<main id="content"><button>opener</button></main>);
  const opener = screen.getByText("opener");
  document.getElementById("content")!.getBoundingClientRect = () => new DOMRect(0, 80, 1000, 700);
  const focus = vi.spyOn(opener, "focus");
  for (const [top, still] of [[90, true], [40, false], [790, false]] as const) {
    opener.getBoundingClientRect = () => new DOMRect(0, top, 80, 30);
    returnFocus(opener);
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: still });
  }
});

describe("room for notices", () => {
  const user = userEvent.setup();
  function Send({ name = "send" }) {
    const { submit } = useWorkspace();
    return <button onClick={() => void submit({ kind: "freeze", enabled: true, policyVersion: 1 })}>{name}</button>;
  }
  // No layout here. A lost answer is 180 px high, any other notice 100 px, unless its slot
  // has a height. The stack adds 16 px above and below and shows 400 px, and the page is a box with its room at the end.
  let content = 1000;
  const frame = () => screen.getByTestId("frame");
  const room = () => parseInt(frame().style.getPropertyValue("--notice-room"));
  const page = () => document.getElementById("content")!;
  const stack = () => document.querySelector<HTMLElement>(".notices-stack")!;
  const slot = (item: Element) => item.closest<HTMLElement>("[data-slot]")!;
  const tall = (item: Element) => parseFloat(slot(item).style.height)
    || (slot(item).querySelector("[data-tone=unknown]") ? 180 : 100);
  const sum = (items: Element[]) => items.reduce((all, item) => all + tall(item), 0);
  const isStack = (item: Element) => item.classList.contains("notices-stack");
  // From the lower edge of the window up to the end of each notice, by its text.
  const places = () => Object.fromEntries(within(stack()).getAllByRole("article").map(item => {
    const all = [...stack().children];
    return [item.querySelector("p")!.textContent, sum(all.slice(all.indexOf(slot(item)) + 1)) - (stack().scrollHeight - stack().clientHeight - stack().scrollTop)];
  }));
  function start() {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return isStack(this) ? this.clientHeight : slot(this) ? tall(this) : 0;
    });
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
      const all = [...stack().children];
      return slot(this) ? sum(all.slice(0, all.indexOf(slot(this)))) + 16 : 0;
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return new DOMRect(0, 0, 0, slot(this) ? tall(this) : 0);
    });
    vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) {
      return isStack(this) ? Math.min(400, sum([...this.children]) + 32) : 600;
    });
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(function (this: Element) {
      return isStack(this) ? sum([...this.children]) + 32 : Math.max(600, content + ("noticeRoom" in frame().dataset ? room() : 0));
    });
    const world = double();
    render(<div className="frame" data-testid="frame"><WorkspaceProvider source={world.source} view={base} connection={{ state: "online" }}>
      <main id="content"><Send /><Send name="other" /></main><Notices /></WorkspaceProvider></div>);
    const refuse = async () => {
      world.answers.push({ status: "denied", code: "stale", message: "It changed." });
      await user.click(screen.getByText("send"));
    };
    const dismiss = () => user.click(screen.getAllByRole("button", { name: "Dismiss: Not done" })[0]!);
    const lose = async (message: string) => {
      world.answers.push({ status: "unknown", message });
      await user.click(screen.getByText("send"));
    };
    return { world, refuse, dismiss, lose, confirm: () => user.click(screen.getByText("send")) };
  }
  afterEach(() => { content = 1000; vi.useRealTimers(); vi.restoreAllMocks(); });

  test("a confirmation takes none, scrolls nothing and stands above those that stay", async () => {
    const { refuse, confirm } = start();
    page().scrollTop = 400;
    await confirm();
    expect(screen.getByText("Confirmed")).toBeVisible();
    expect(room()).toBe(0);
    expect(frame()).not.toHaveAttribute("data-notice-room");
    await refuse();
    await confirm();
    expect(room()).toBe(132);
    expect(screen.getAllByRole("article").map(item => item.dataset.tone)).toEqual(["ok", "danger"]);
    expect(page().scrollTop).toBe(400);
  });

  test("one that stays adds its height at the end and leaves the scroll position alone", async () => {
    const { refuse, dismiss } = start();
    page().scrollTop = 250;
    await refuse();
    await refuse();
    expect(room()).toBe(232);
    expect(page().scrollTop).toBe(250);
    expect(frame()).toHaveAttribute("data-notice-room", "");
    // Nobody scrolled into the room, so it can go at once.
    await dismiss();
    await dismiss();
    expect(room()).toBe(0);
    expect(frame()).not.toHaveAttribute("data-notice-room");
  });

  test("room that is on the screen goes only as far as it is scrolled away", async () => {
    const { refuse, dismiss } = start();
    await refuse();
    page().scrollTop = 500;
    await dismiss();
    expect(room()).toBe(100);
    page().scrollTop = 440;
    fireEvent.scroll(page());
    expect(room()).toBe(40);
    page().scrollTop = 300;
    fireEvent.scroll(page());
    expect(room()).toBe(0);
  });

  const retry = (text: string) => act(async () => {
    fireEvent.click(within(screen.getByText(text).closest("article")!).getByRole("button", { name: "Retry same request" }));
  });
  const lost = ["first", "second", "third"];
  const answers: Outcome[] = [
    { status: "confirmed", duplicate: false, version: 2, summary: "answered" },
    { status: "denied", code: "stale", message: "answered" },
    { status: "unknown", message: "answered" }
  ];
  for (const answer of answers) for (const many of [2, 3]) for (let at = 0; at < many; at++) {
    test(`the answer to retry ${at + 1} of ${many} stays in its place: ${answer.status}`, async () => {
      const { world, lose } = start();
      for (const text of lost.slice(0, many)) await lose(text);
      const before = places();
      world.answers.push(answer);
      vi.useFakeTimers();
      await retry(lost[at]!);
      const { [lost[at]!]: own, ...others } = before;
      const text = answer.status === "unknown" ? `Tried again at ${clock(0)}. answered` : "answered";
      expect(places()).toEqual({ ...others, [text]: own });
      if (answer.status !== "confirmed") return;
      // Its time is over, without the operator.
      act(() => { vi.advanceTimersByTime(6100); });
      expect(screen.queryByText("answered")).toBeNull();
      expect(places()).toEqual(others);
    });
  }

  test("an empty slot closes when the operator acts elsewhere, and not over the notices", async () => {
    const { lose, world } = start();
    await lose("first");
    await lose("second");
    await user.click(within(screen.getByText("first").closest("article")!).getByRole("button", { name: /^Dismiss/ }));
    expect(places()).toEqual({ second: 180 });
    await user.click(screen.getByText("second"));
    expect(places()).toEqual({ second: 180 });
    world.answers.push({ status: "unknown", message: "third" });
    await user.click(screen.getByText("send"));
    expect(places()).toEqual({ second: 0, third: 180 });
  });

  test("a notice that comes while a confirmation shows does not take its place", async () => {
    const { confirm, world } = start();
    let answer!: (outcome: Outcome) => void;
    world.source.submit = () => new Promise(done => { answer = done; });
    await confirm();
    const late = answer;
    await confirm();
    await act(async () => answer({ status: "confirmed", duplicate: false, version: 2, summary: "quick" }));
    await act(async () => late({ status: "unknown", message: "late" }));
    expect(places()).toEqual({ late: 100 });
  });

  test("a new notice in a full stack moves none, and a line at a fixed place leads to it", async () => {
    const { lose } = start();
    for (const text of lost) await lose(text);
    const before = places();
    expect(before).toEqual({ first: 0, second: 180, third: 360 });
    const line = () => screen.getAllByRole("button", { name: /more (above|below)$/ }).map(item => item.textContent);
    expect(line()).toEqual(["1 more above", "No more below"]);
    await lose("fourth");
    await lose("fifth");
    expect(places()).toEqual({ ...before, fourth: 540, fifth: 720 });
    expect(line()).toEqual(["3 more above", "No more below"]);
    // A browser keeps the position between the ends.
    let top = stack().scrollTop;
    Object.defineProperty(stack(), "scrollTop", { get: () => top,
      set: (to: number) => { top = Math.max(0, Math.min(to, stack().scrollHeight - 400)); } });
    // Two fit. Each step brings the nearest hidden one in, so none is passed over.
    const steps = [];
    for (const way of [/above$/, /above$/, /below$/, /below$/]) {
      await user.click(screen.getByRole("button", { name: way }));
      steps.push(line().join());
    }
    expect(steps).toEqual(["1 more above,2 more below", "No more above,3 more below",
      "2 more above,1 more below", "3 more above,No more below"]);
  });

  test("a retry without a settled answer says each time that it was tried, and keeps the words of the service", async () => {
    const { world, lose } = start();
    await lose("first");
    const texts = [
      "It was done, but the workspace service could not record it.",
      "The device service could not finish. Look at the machine before trying again.",
      "This retry was not carried out, because the page is not signed in or not connected.", ""
    ];
    for (const [index, message] of texts.entries()) {
      world.answers.push({ status: "unknown", message });
      await user.click(screen.getByRole("button", { name: "Retry same request" }));
      const again = `Tried again${index ? ` ${index + 1} times, last` : ""} at ${clock(0)}.`;
      expect(screen.getByText(`${again} ${message || "Still no answer."}`).closest("[aria-live=polite]")).not.toBeNull();
    }
    world.answers.push({ status: "denied", code: "stale", message: "The rules changed." });
    await user.click(screen.getByRole("button", { name: "Retry same request" }));
    expect(screen.getByText("The rules changed.")).toBeVisible();
    expect(screen.queryByText(/Tried again|Still no answer/)).toBeNull();
  });

  test("a lost answer is named by its action", async () => {
    const { lose } = start();
    await lose("first");
    expect(screen.getByRole("article", { name: "No answer. It may have happened. Freeze all" })).toBeVisible();
  });

  const button = (text: string, name: RegExp) => within(screen.getByText(text).closest("article")!).getByRole("button", { name });
  const card = (text: string) => screen.getByText(text).closest("article")!;
  test("the keyboard goes on at a notice that stays, never on its button, and at last where it came from", async () => {
    const { world, lose } = start();
    for (const text of lost) await lose(text);
    button("second", /^Dismiss/).focus();
    await user.keyboard("{Enter}");
    expect(card("first")).toHaveFocus();
    // Another Enter does nothing to that notice.
    await user.keyboard("{Enter}");
    expect(world.sent).toHaveLength(3);
    expect(card("first")).toBeVisible();
    button("first", /^Retry/).focus();
    await user.keyboard("{Enter}");
    expect(screen.getByText("Confirmed")).toBeVisible();
    expect(card("third")).toHaveFocus();
    button("third", /^Retry/).focus();
    world.answers.push({ status: "denied", code: "stale", message: "refused" });
    await user.keyboard("{Enter}");
    expect(card("refused")).toHaveFocus();
    button("refused", /^Dismiss/).focus();
    await user.keyboard("{Enter}");
    expect(screen.getByText("send")).toHaveFocus();
    // A later one goes back to its own control.
    world.answers.push({ status: "unknown", message: "later" });
    await user.click(screen.getByText("other"));
    button("later", /^Dismiss/).focus();
    await user.keyboard("{Enter}");
    expect(screen.getByText("other")).toHaveFocus();
  });

  test("without the control it came from the focus goes to the main region", async () => {
    const { lose } = start();
    await lose("first");
    button("first", /^Dismiss/).focus();
    screen.getByText("send").remove();
    await user.keyboard("{Enter}");
    expect(page()).toHaveFocus();
  });

  test("the stack never scrolls to where the focus goes", async () => {
    const { lose } = start();
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    for (const text of [...lost, "fourth"]) await lose(text);
    // No other one is wholly in sight.
    button("third", /^Dismiss/).focus();
    stack().scrollTop = 100;
    fireEvent.scroll(stack());
    await user.keyboard("{Enter}");
    expect(document.activeElement).toHaveClass("notice");
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
  });

  test("a confirmation that leaves does not take the focus from elsewhere", async () => {
    const { lose } = start();
    await lose("first");
    vi.useFakeTimers();
    await act(async () => { fireEvent.click(screen.getByText("send")); });
    act(() => button("Frozen.", /^Dismiss/).focus());
    act(() => (document.activeElement as HTMLElement).blur());
    act(() => { vi.advanceTimersByTime(6100); });
    expect(screen.queryByText("Frozen.")).toBeNull();
    expect(document.body).toHaveFocus();
  });

  test("a page that fits its window gets no scroll bar for it", async () => {
    content = 600;
    const { refuse } = start();
    await refuse();
    await refuse();
    expect(frame()).toHaveAttribute("data-notice-room", "bare");
    expect(room()).toBe(232);
  });
});
