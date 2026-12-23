import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  scenarios, sections, type Connection, type Intent, type Outcome, type Scenario, type WorkspaceView
} from "../contracts";
import { ActionDialog } from "../components/action-dialog";
import type { PreviewSource } from "../shared/preview";
import { readHash, useDraft, useWorkspace, WorkspaceProvider, writeHash } from "../shared/workspace";
import { App } from "./app";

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
    <div id="overlays" />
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
  const { Notices } = await import("./notices");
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
