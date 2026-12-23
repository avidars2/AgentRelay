import "@testing-library/jest-dom/vitest";
import { act, cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { capability, scenarios, type IntentKind, type WorkspaceView } from "../../contracts";
import { fixture } from "../../fixtures";
import { sectionComponent } from "../../shared/registry";
import { useWorkspace } from "../../shared/workspace";
import { closeSources, open } from "../machines/testing";
import { Settings } from "./index";
import { guideText, onboarding } from "./onboarding";
import { preferencesIn } from "./slot";

beforeEach(() => { location.hash = ""; });
afterEach(() => { cleanup(); closeSources(); vi.restoreAllMocks(); });

const panel = (name: string) => within(screen.getByRole("region", { name }));
const texts = (view: WorkspaceView) =>
  onboarding(view, (kind: IntentKind) => capability(view, kind)).map(guide => guideText(guide, view.mode === "preview"));

test("the shell finds the section", () => {
  expect(sectionComponent("Settings")).toBe(Settings);
});

test("workspace facts name the mode, the host, both versions and the freeze", async () => {
  const { workspace } = await open("Normal day", <Settings />);
  const { view } = workspace();
  const facts = screen.getByRole("region", { name: "Workspace" });
  expect(facts).toHaveTextContent("Example Game Studio");
  expect(facts).toHaveTextContent("Preview Synthetic data only.");
  expect(facts).toHaveTextContent("Studio Mac, macOS");
  expect(facts).toHaveTextContent("Not frozen");
  expect(facts).toHaveTextContent(`Version ${view.policyVersion}. It rises when sessions, tiers, routes or the freeze change.`);
  expect(facts).toHaveTextContent(`Version ${view.version}. It rises with every visible change`);
});

test("a frozen live workspace without a reported host says exactly that", async () => {
  const view: WorkspaceView = { ...fixture("Normal day"), mode: "live", frozen: true };
  for (const machine of view.machines) machine.host = false;
  await open(view, <Settings />);
  const facts = screen.getByRole("region", { name: "Workspace" });
  expect(facts).toHaveTextContent("Live Actions reach the agents of this workspace.");
  expect(facts).toHaveTextContent("Host not reported");
  expect(facts).toHaveTextContent("Frozen No new work starts. Running work can still report.");
  expect(facts).not.toHaveTextContent("Synthetic");
});

function Place() {
  const { section, selection } = useWorkspace();
  return <output>{section} {selection.machine}</output>;
}

test("the host links to its machine", async () => {
  await open("Normal day", <><Place /><Settings /></>);
  await userEvent.setup().click(screen.getByRole("button", { name: "Show Studio Mac in Machines" }));
  expect(screen.getByText("Machines studio")).toBeVisible();
});

test("session lengths are the four presets with two hours as the default", async () => {
  await open("Normal day", <Settings />);
  const lengths = panel("Working session length");
  expect(lengths.getAllByRole("listitem").map(item => item.textContent))
    .toEqual(["30 minutes", "2 hours (default)", "8 hours", "24 hours"]);
  expect(lengths.getByText(/Being connected or trusted never renews it/)).toBeVisible();
});

test.each(scenarios)("%s: onboarding text carries no fingerprint, identifier, address or secret", scenario => {
  const view = fixture(scenario);
  const text = texts(view).join("\n");
  const privateValues = [
    ...view.machines.flatMap(machine => [machine.id, machine.fingerprint, machine.presentedFingerprint]),
    ...view.clients.flatMap(client => [client.id, client.fingerprint]), view.id
  ].filter((value): value is string => !!value);
  for (const value of privateValues) expect(text).not.toContain(value);
  expect(text).not.toMatch(/https?:|\b\d{1,3}(\.\d{1,3}){3}\b|:\d{2,5}\b|secret|token|password|\bkeys?\b/i);
  expect(text).toContain("Add a machine to Example Game Studio");
  expect(text).toContain("30 minutes, 2 hours (default), 8 hours or 24 hours");
  expect(text).toContain("It never starts or renews a working session.");
  expect(text).toContain("These steps reach no real machine or agent.");
});

test("a step that cannot be done now says why, in the page and in the copied text", async () => {
  const [machineSteps, agentSteps] = texts(fixture("Overnight"));
  expect(machineSteps).toContain(
    "Trust it only when both match. Unavailable now: The credential store of the Studio Mac is locked.");
  expect(agentSteps).not.toContain("Unavailable now");
  // Design PC did not report its connection, so it is not offered as ready.
  expect(agentSteps).toContain("Paired and connected now: Studio Mac, Build laptop.");
  expect(texts(fixture("Normal day")).join("\n")).not.toContain("Unavailable now");

  const { source } = await open("Overnight", <Settings />);
  const steps = panel("Add a machine or an agent");
  expect(steps.getAllByText(/^Unavailable now:/)).toHaveLength(1);
  act(() => source.setService(false));
  expect(steps.getAllByText(/^Unavailable now: Not connected to the workspace service/)).toHaveLength(3);
});

test("onboarding names no machine as ready when none is, and drops the preview line when live", () => {
  const view: WorkspaceView = { ...fixture("Normal day"), mode: "live" };
  for (const machine of view.machines) Object.assign(machine, { connected: false, host: false });
  const [machineSteps, agentSteps] = texts(view);
  expect(agentSteps).toContain("No paired machine is connected now. Add or reconnect one first.");
  expect(machineSteps).toContain("on the same local network as the machine that hosts this workspace.");
  expect(machineSteps).not.toContain("preview");
});

test("copying reports success only after the browser confirms it", async () => {
  const user = userEvent.setup();
  const { workspace } = await open("Overnight", <Settings />);
  const copy = screen.getByRole("button", { name: "Copy the steps: Add a machine to Example Game Studio" });
  copy.focus();
  await user.keyboard("{Enter}");
  const [machineSteps] = texts(workspace().view);
  expect(await navigator.clipboard.readText()).toBe(machineSteps);
  expect(await screen.findByText("Copied.")).toBeVisible();
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(Error("denied"));
  await user.click(screen.getByRole("button", { name: "Copy the steps: Add an agent to Example Game Studio" }));
  expect(await screen.findByText(/The browser did not allow copying. Select the steps/)).toBeVisible();
  expect(screen.getAllByText("Copied.")).toHaveLength(1);
});

test("notification preferences fill their slot only when that feature is built", async () => {
  const Preferences = () => null;
  expect(preferencesIn({})).toBeUndefined();
  expect(preferencesIn({ "../notifications/preferences.tsx": { NotificationPreferences: Preferences } })).toBe(Preferences);
  expect(preferencesIn({ "../notifications/preferences.tsx": {} })).toBeUndefined();
  await open("Normal day", <Settings />);
  expect(screen.getByRole("region", { name: "Notifications" })).toBeVisible();
});
