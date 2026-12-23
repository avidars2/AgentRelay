import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { scenarios, sections, type Agent, type Scenario, type WorkspaceView } from "../../contracts";
import { previewSource } from "../../preview/source";
import type { PreviewSource } from "../../shared/preview";
import { App } from "../../shell/app";

// jsdom has no layout. The map gets one fixed size, reported the way a
// browser does, so React Flow starts and fits the picture. Where things stand
// is computed without measuring and is checked in layout.test.ts.
const size = { width: 900, height: 600 };
class Observer {
  constructor(private call: ResizeObserverCallback) {}
  observe(target: Element) {
    this.call([{ target, contentRect: size } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
  }
  unobserve() {}
  disconnect() {}
}
const sources: PreviewSource[] = [];
beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal("ResizeObserver", Observer);
  vi.stubGlobal("DOMMatrixReadOnly", class { m22 = 1; });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(size.width);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(size.height);
});
afterEach(() => {
  cleanup();
  sources.splice(0).forEach(source => source.close());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open(scenario: Scenario = "Normal day", change?: (view: WorkspaceView) => void) {
  location.hash = `#/C/overview/${scenario.toLowerCase().replaceAll(" ", "-")}`;
  const source = previewSource(scenario);
  sources.push(source);
  if (change) {
    const { snapshot, subscribe } = source;
    const edit = (view: WorkspaceView) => { change(view); return view; };
    source.snapshot = async () => edit(await snapshot());
    source.subscribe = call => subscribe(view => call(edit(view)));
  }
  const submit = vi.spyOn(source, "submit");
  render(<App source={source} />);
  await screen.findByRole("heading", { name: "Delegation" });
  await settle();
  // Stylesheets are empty here, and c.css is what lets the pointer reach a
  // mark inside React Flow. The browser check covers that.
  return { source, submit, user: userEvent.setup({ pointerEventsCheck: 0 }) };
}
const settle = () => act(() => new Promise(done => setTimeout(done, 25)));
const chart = () => screen.getByRole("region", { name: "Delegation" });
const panel = () => document.getElementById("c-panel")!;
const at = (key: string, root: HTMLElement = chart()) =>
  [...root.querySelectorAll<HTMLElement>("[data-place]")].find(item => item.dataset.place === key)!;
const places = () => [...chart().querySelectorAll<HTMLElement>("[data-place]")].map(item => item.dataset.place!);
const nav = () => within(screen.getByRole("navigation", { name: "Sections" }));

test.each(scenarios)("%s: every place on the map is in the list with the same details", async scenario => {
  const { user, source } = await open(scenario);
  const view = await source.snapshot();
  const map = places();
  expect(map.filter(key => key.startsWith("agent:"))).toHaveLength(view.agents.length);
  expect(map.filter(key => key.startsWith("machine:"))).toHaveLength(view.machines.length);
  expect(map.filter(key => key.startsWith("link:")).length).toBeGreaterThanOrEqual(6);
  expect(screen.queryByText(/failed to draw/i)).toBeNull();
  await user.click(screen.getByRole("radio", { name: "List" }));
  expect(places().filter(key => !key.startsWith("task:")).sort()).toEqual(map.sort());
  await user.click(at("agent:flint"));
  expect(within(panel()).getByRole("region", { name: "Details of Flint" })).toBeVisible();
});

test("the sections navigation reaches every section and marks the current one", async () => {
  const { user } = await open();
  for (const section of sections) {
    await user.click(nav().getByRole("button", { name: new RegExp(`^${section}`) }));
    expect(screen.getByRole("main", { name: section })).toBeInTheDocument();
    expect(nav().getByRole("button", { name: new RegExp(`^${section}`) })).toHaveAttribute("aria-current", "page");
  }
});

test("decisions come first, and an unknown outcome is not among running work", async () => {
  await open("Laptop offline");
  const groups = within(panel()).getAllByRole("region").map(item => item.getAttribute("aria-label"));
  expect(groups).toEqual(["Outcome unknown", "Stopped or out of reach", "Your approval", "Running now"]);
  const group = (name: string) => within(panel()).getByRole("region", { name });
  expect(group("Outcome unknown")).toHaveTextContent("Package the canyon map");
  expect(group("Running now")).not.toHaveTextContent("Package the canyon map");
  expect(group("Running now")).toHaveTextContent("Bake the canyon lighting");
  // Before the map in the reading order as well.
  expect(panel().compareDocumentPosition(chart()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("the map says what is offline, revoked or silent", async () => {
  const silent = (view: WorkspaceView) => {
    Object.assign(view.agents.find(item => item.id === "sable")!, { state: "unresponsive" } satisfies Partial<Agent>);
    Object.assign(view.agents.find(item => item.id === "moss")!, { state: "expired", session: null } satisfies Partial<Agent>);
  };
  await open("Laptop offline", silent);
  expect(at("machine:mobile")).toHaveTextContent("Not connected");
  expect(at("agent:flint")).toHaveTextContent("Offline");
  expect(at("agent:sable")).toHaveTextContent("Not responding");
  expect(at("agent:moss")).toHaveTextContent("Session expired");
  expect(at("link:iris>flint")).toHaveAccessibleName(/^Iris directs Flint\. Outcome unknown · 4 tasks \(1 outcome unknown, 1 needs approval/);
});

test("the map is one tab stop, the arrow keys walk it and Enter opens details", async () => {
  const { user } = await open();
  expect(chart().querySelectorAll("[data-place][tabindex='0']")).toHaveLength(1);
  const start = at("agent:iris");
  act(() => start.focus());
  await user.keyboard("{ArrowDown}");
  expect(at("link:iris>wren")).toHaveFocus();
  await user.keyboard("{ArrowDown}");
  expect(at("agent:wren")).toHaveFocus();
  await user.keyboard("{Enter}");
  await settle();
  expect(panel()).toHaveFocus();
  expect(within(panel()).getByRole("region", { name: "Details of Wren" })).toBeVisible();
  await user.click(within(panel()).getByRole("button", { name: /^Back/ }));
  await settle();
  expect(at("agent:wren")).toHaveFocus();
  // Tab leaves the map, so it is no trap.
  await user.tab();
  expect(at("agent:wren").closest(".c-frame")!.querySelector("[data-place]:focus")).toBeNull();
  await user.tab({ shift: true });
  await user.keyboard("{Home}");
  expect(at("agent:iris")).toHaveFocus();
});

test("a line shows its work apart by state, with the shared task actions", async () => {
  const { user, submit } = await open("Laptop offline");
  await user.click(at("link:iris>flint"));
  await settle();
  const detail = within(panel());
  expect(detail.getByRole("heading", { name: "Iris to Flint" })).toBeVisible();
  expect(detail.getByText("Flint cannot be reached now.")).toBeVisible();
  expect(detail.getByRole("region", { name: "Outcome unknown" })).toHaveTextContent("Package the canyon map");
  await user.click(detail.getByRole("button", { name: "Actions for Package the canyon map" }));
  await user.click(screen.getByRole("menuitem", { name: "Reconcile outcome" }));
  expect(await screen.findByRole("dialog", { name: /Reconcile outcome/ })).toBeVisible();
  expect(submit).not.toHaveBeenCalled();
  await user.keyboard("{Escape}");
  await settle();
  await user.click(detail.getByRole("button", { name: "Package the canyon map" }));
  expect(within(panel()).getByRole("region", { name: "Task: Package the canyon map" })).toBeVisible();
});

test("zoom, move and fit have buttons, and the wheel is left to the page", async () => {
  const { user } = await open();
  const tools = within(screen.getByRole("group", { name: "Move and zoom the map" }));
  const viewport = () => chart().querySelector<HTMLElement>(".react-flow__viewport")!.style.transform;
  const fitted = viewport();
  expect(fitted).not.toContain("scale(1)");
  await user.click(tools.getByRole("button", { name: "Zoom in" }));
  const zoomed = viewport();
  expect(zoomed).not.toBe(fitted);
  await user.click(tools.getByRole("button", { name: "Move left" }));
  expect(viewport()).not.toBe(zoomed);
  await user.click(tools.getByRole("button", { name: "Fit" }));
  expect(viewport()).toBe(fitted);
  const wheel = new WheelEvent("wheel", { deltaY: 100, bubbles: true, cancelable: true });
  act(() => { chart().querySelector(".react-flow__pane")!.dispatchEvent(wheel); });
  expect(wheel.defaultPrevented).toBe(false);
  expect(viewport()).toBe(fitted);
});

test("the list is remembered through sections, scenarios and other designs", async () => {
  const { user } = await open();
  await user.click(screen.getByRole("radio", { name: "List" }));
  await user.click(nav().getByRole("button", { name: /^Tasks/ }));
  await user.click(nav().getByRole("button", { name: "Overview" }));
  expect(screen.getByRole("radio", { name: "List" })).toBeChecked();
  await user.selectOptions(screen.getByLabelText("Scenario"), "Overnight");
  expect(screen.getByRole("radio", { name: "List" })).toBeChecked();
  await user.click(screen.getByRole("radio", { name: /^D/ }));
  await user.click(screen.getByRole("radio", { name: /^C/ }));
  expect(screen.getByRole("radio", { name: "List" })).toBeChecked();
});

test("the open details survive another design and another section", async () => {
  const { user } = await open();
  await user.click(at("link:rowan>sable"));
  await user.click(screen.getByRole("radio", { name: /^D/ }));
  await user.click(screen.getByRole("radio", { name: /^C/ }));
  expect(within(panel()).getByRole("heading", { name: "Rowan to Sable" })).toBeVisible();
  await user.click(at("agent:moss"));
  await user.click(within(panel()).getByRole("button", { name: "Open in Agents" }));
  expect(within(screen.getByRole("main", { name: "Agents" })).getByRole("region", { name: "Details of Moss" })).toBeVisible();
  await user.click(nav().getByRole("button", { name: "Overview" }));
  expect(within(panel()).getByRole("region", { name: "Details of Moss" })).toBeVisible();
});

test("a decision is one step away, and a refusal and a lost answer stay visible", async () => {
  const { user, source, submit } = await open("Approvals pending");
  await user.click(within(panel()).getByRole("button", { name: /Merge the seam fix/ }));
  const approve = async () => {
    await user.click(within(panel()).getByRole("button", { name: "Approve" }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.type(dialog.getByRole("textbox"), "Read the change.");
    await user.click(dialog.getByRole("button", { name: "Approve" }));
    await settle();
  };
  act(() => source.failNext("version_conflict"));
  await approve();
  expect(submit).toHaveBeenCalledOnce();
  expect(within(screen.getByRole("dialog")).getByRole("alert")).toHaveTextContent("Not done.");
  expect(screen.getByText("Not done")).toBeInTheDocument();
  await user.keyboard("{Escape}");
  await settle();
  act(() => source.failNext("lost_reply"));
  await approve();
  expect(screen.getByRole("dialog")).toHaveTextContent("No answer. It may have happened.");
  expect(screen.queryByText("Confirmed")).toBeNull();
});

test("a stopped service is said on the map, and actions explain themselves", async () => {
  const { user, source } = await open();
  await user.click(at("agent:flint"));
  act(() => source.setService(false));
  expect(chart()).toHaveTextContent("Not live now");
  const pause = within(panel()).getByRole("button", { name: "Pause Flint" });
  expect(pause).toHaveAttribute("aria-disabled", "true");
  expect(pause).toHaveAccessibleDescription(/not connected/i);
});

test("a browser that cannot measure gets the list and the reason", async () => {
  vi.stubGlobal("ResizeObserver", undefined);
  await open();
  expect(screen.getByText(/cannot draw the map/)).toBeVisible();
  expect(at("agent:flint")).toBeVisible();
});

test("every text color of the theme meets AA on every ground it stands on", () => {
  // A variable, so the bundler does not turn it into an asset address.
  const sheet = "./c.css";
  const css = readFileSync(new URL(sheet, import.meta.url), "utf8");
  const token = (name: string) => css.match(new RegExp(`--${name}: (#[0-9a-f]{6})`))![1]!;
  const light = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255)
      .map(part => part <= .04045 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4) as [number, number, number];
    return .2126 * r + .7152 * g + .0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [high, low] = [light(a), light(b)].sort((x, y) => y - x) as [number, number];
    return (high + .05) / (low + .05);
  };
  const grounds = [...["bg", "surface", "raised", "land"].map(token),
    // The grounds of a machine that is offline or unknown, and of a board column.
    "#e4e2d8", "#e9e2dc", "#c8d7d9"];
  for (const name of ["text", "muted", "accent", "active", "ok", "warn", "danger", "unknown"]) {
    for (const ground of grounds) expect(contrast(token(name), ground), `${name} on ${ground}`).toBeGreaterThanOrEqual(4.5);
  }
  expect(contrast(token("on-accent"), token("accent"))).toBeGreaterThanOrEqual(4.5);
});
