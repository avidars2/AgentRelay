import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentType } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Connection, Machine, Scenario, Variation, WorkspaceView } from "../contracts";
import type { PreviewSource } from "../shared/preview";
import { previewSource } from "../preview/source";
import { App } from "./app";
import { reloadPage } from "./reload";

const slots = vi.hoisted(() => ({ controls: [] as ComponentType[], brokenFrame: false }));
vi.mock("./reload", () => ({ reloadPage: vi.fn() }));
vi.mock("../shared/registry", async original => {
  const real = await original<typeof import("../shared/registry")>();
  return { ...real, globalControls: slots.controls, findDesign: (variation: Variation) => {
    if (slots.brokenFrame) throw Error("The frame is broken");
    return real.findDesign(variation);
  } };
});

const machine = (id: string, name: string, more: Partial<Machine> = {}): Machine => ({
  id, name, platform: "macOS", host: false, discovered: true, trust: "paired", connected: true, route: null,
  lastContact: 0, fingerprint: null, presentedFingerprint: null, identityWarning: null, ...more });
const base: WorkspaceView = {
  id: "w", name: "Example Studio", version: 1, policyVersion: 1, mode: "preview", now: 0, frozen: false,
  machines: [machine("studio", "Studio Mac", { host: true }), machine("mobile", "Build laptop"),
    machine("bench", "Test bench", { trust: "unpaired", connected: false })],
  clients: [], agents: [], tasks: [], approvals: [], messages: [],
  omitted: { tasks: 0, messages: 0 }, routes: [], capabilities: {}
};

function double() {
  const scenario: Scenario = "Normal day";
  const views = new Set<(view: WorkspaceView) => void>();
  const connections = new Set<(connection: Connection) => void>();
  let failure: PreviewSource["failure"] = null;
  const source: PreviewSource = {
    scenario,
    get failure() { return failure; },
    failNext: vi.fn(next => { failure = next; }),
    load() {},
    reset() { failure = null; views.forEach(call => call({ ...base })); },
    setMachineConnected: vi.fn(), setService: vi.fn(),
    snapshot: async () => base,
    subscribe(call) { views.add(call); return () => views.delete(call); },
    watchConnection(call) {
      connections.add(call);
      call({ state: "online" });
      return () => connections.delete(call);
    },
    submit: async () => ({ status: "unknown", message: "Not used." }),
    history: async () => ({ entries: [], next: null }),
    close() {}
  };
  return { source, connect: (next: Connection) => act(() => connections.forEach(call => call(next))) };
}

beforeEach(() => {
  location.hash = "";
  slots.controls.length = 0;
  slots.brokenFrame = false;
  vi.mocked(reloadPage).mockClear();
  // React reports every caught error. That is expected here.
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("a failing global control leaves the page and the other global controls", async () => {
  const user = userEvent.setup();
  let broken = true;
  slots.controls.push(
    () => { if (broken) throw Error("This control is broken"); return <button>Notifications</button>; },
    () => <button>Freeze all</button>);
  render(<App source={double().source} />);
  expect(await screen.findByRole("button", { name: "Freeze all" })).toBeVisible();
  expect(screen.getByRole("navigation", { name: "Sections" })).toBeVisible();
  expect(screen.getByRole("main", { name: "Overview" })).toBeVisible();
  const alert = screen.getByRole("alert");
  expect(alert).toHaveTextContent("A control here failed to draw.");
  expect(screen.queryByRole("button", { name: "Notifications" })).toBeNull();
  broken = false;
  await user.click(within(alert).getByRole("button", { name: "Draw it again" }));
  expect(screen.getByRole("button", { name: "Notifications" })).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("an error outside every view offers a reload instead of a blank page", async () => {
  const user = userEvent.setup();
  slots.brokenFrame = true;
  render(<App source={double().source} />);
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("The dashboard failed to draw. Your workspace is unaffected.");
  await user.click(within(alert).getByRole("button", { name: "Reload the page" }));
  expect(reloadPage).toHaveBeenCalledOnce();
});

test("the reason for a lost connection is text, with a way out when waiting will not help", async () => {
  const user = userEvent.setup();
  const world = double();
  render(<App source={world.source} />);
  const status = await screen.findByText("Connected");
  expect(status).toHaveRole("status");
  expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
  world.connect({ state: "reconnecting", reason: "The connection dropped. Trying again." });
  expect(status).toHaveTextContent("Reconnecting: The connection dropped. Trying again.");
  expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
  const reasons: Extract<Connection, { reason: string }>[] = [
    { state: "offline", reason: "The workspace service is stopped." },
    { state: "signed_out", reason: "Your session on this computer ended." },
    { state: "error", reason: "The service sent something unreadable." }
  ];
  for (const connection of reasons) {
    world.connect(connection);
    expect(status).toHaveTextContent(connection.reason);
    screen.getByRole("button", { name: "Reload" }).focus();
    await user.keyboard("{Enter}");
  }
  expect(reloadPage).toHaveBeenCalledTimes(3);
  world.connect({ state: "online" });
  expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
});

test("Simulate leaves out the host and shows which failure is armed", async () => {
  const user = userEvent.setup();
  const world = double();
  render(<App source={world.source} />);
  const simulate = await screen.findByRole("button", { name: "Simulate" });
  await user.click(simulate);
  const machines = screen.getAllByRole("menuitem").map(item => item.textContent).filter(text => /connect/i.test(text));
  expect(machines).toEqual(["Disconnect Build laptop"]);
  await user.click(screen.getByRole("menuitem", { name: "Lose the reply to my next action" }));
  expect(world.source.failNext).toHaveBeenLastCalledWith("lost_reply");
  expect(screen.getByText("Armed: the reply to your next action will be lost.")).toBeVisible();
  expect(simulate).toHaveAccessibleDescription(/reply to your next action will be lost/);
  await user.click(simulate);
  expect(screen.getByRole("menuitem", { name: /Lose the reply/ })).toHaveTextContent("Armed. Choose it again to cancel.");
  await user.click(screen.getByRole("menuitem", { name: /Change the target/ }));
  expect(screen.getByText("Armed: the target will change before your next action.")).toBeVisible();
  await user.click(simulate);
  await user.click(screen.getByRole("menuitem", { name: /Change the target/ }));
  expect(world.source.failNext).toHaveBeenLastCalledWith(null);
  expect(screen.queryByText(/^Armed/)).toBeNull();
  await user.click(simulate);
  await user.click(screen.getByRole("menuitem", { name: /Lose the reply/ }));
  expect(screen.getByText(/^Armed/)).toBeVisible();
  // The source drops it with a reset, and the bar follows the source.
  await user.click(screen.getByRole("button", { name: "Reset" }));
  expect(screen.queryByText(/^Armed/)).toBeNull();
});

test("the words a full bar clips stay in the page and in the names of its controls", async () => {
  render(<App source={double().source} />);
  expect(await screen.findByRole("combobox", { name: "Scenario" })).toBeEnabled();
  expect(screen.getByText(/^Preview with synthetic data/)).toHaveTextContent("Nothing here reaches a real agent.");
  const designs = within(screen.getByRole("group", { name: "Design" })).getAllByRole("radio");
  expect(designs.map(item => item.closest("label")!.textContent)).toEqual(["A", "B", "C", "D"].map(id =>
    expect.stringMatching(new RegExp(`^${id}.+`))));
});

test("Simulate can show another key, also for a machine that only the warning keeps apart", async () => {
  const user = userEvent.setup();
  const source = previewSource("Conflicting instructions");
  render(<App source={source} />);
  await user.click(await screen.findByRole("button", { name: "Simulate" }));
  expect(screen.getByRole("menuitem", { name: "Reconnect Render box" })).toBeVisible();
  await user.click(screen.getByRole("menuitem", { name: "Show another key for Build laptop" }));
  const view = await source.snapshot();
  expect(view.machines.find(item => item.id === "mobile")).toMatchObject({ trust: "paired", connected: true, identityWarning: { attempts: 1 } });
  source.close();
});

test("only the page of a remote browser is marked as one, which is what its rules for a short window hang on", async () => {
  const source = previewSource("Normal day");
  render(<App source={source} />);
  await screen.findByRole("main");
  const frame = document.querySelector(".frame")!;
  expect(frame).not.toHaveAttribute("data-remote");
  act(() => source.setRemote!("full"));
  expect(frame).toHaveAttribute("data-remote");
  act(() => source.setRemote!(null));
  expect(frame).not.toHaveAttribute("data-remote");
});
