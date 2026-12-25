import "@testing-library/jest-dom/vitest";
import { act, cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { capability, scenarios, type IntentKind, type WorkspaceView } from "../../contracts";
import { fixture } from "../../fixtures";
import { sectionComponent } from "../../shared/registry";
import { useWorkspace } from "../../shared/workspace";
import { closeSources, open } from "../machines/harness.test-support";
import { Machines } from "../machines/index";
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
  expect(facts).toHaveTextContent(`Version ${view.policyVersion}. It rises when working sessions, tiers, role communication limits or the freeze change.`);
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

test("the host links to its machine, also after an agent elsewhere was selected", async () => {
  const user = userEvent.setup();
  function Sections() {
    const { section } = useWorkspace();
    return section === "Machines" ? <Machines /> : <Settings />;
  }
  const { workspace } = await open("Normal day", <><Place /><Sections /></>);
  const host = () => screen.getByRole("region", { name: "Studio Mac" });
  await user.click(screen.getByRole("button", { name: "Show Studio Mac in Machines" }));
  expect(screen.getByText("Machines studio")).toBeVisible();
  expect(host()).toHaveFocus();
  act(() => { workspace().go("Settings"); workspace().select({ agent: "flint" }); });
  await user.click(screen.getByRole("button", { name: "Show Studio Mac in Machines" }));
  expect(host()).toBeVisible();
  expect(screen.queryByRole("region", { name: "Build laptop" })).toBeNull();
});

test("session lengths are the five presets with eight hours as the default", async () => {
  await open("Normal day", <Settings />);
  const lengths = panel("Working session length");
  expect(lengths.getAllByRole("listitem").map(item => item.textContent))
    .toEqual(["30 minutes", "2 hours", "8 hours (default)", "24 hours", "7 days"]);
  expect(lengths.getByText(/Being connected or trusted never renews it/)).toBeVisible();
});

const addressLike = /https?:|\b\d{1,3}(\.\d{1,3}){3}\b|:\d{2,5}\b|\.local\b|secret|token|password|\bkeys?\b/i;

test.each(scenarios)("%s: onboarding text carries no name, fingerprint, identifier, address or secret", scenario => {
  const view = fixture(scenario);
  const text = texts(view).join("\n");
  const privateValues = [
    ...view.machines.flatMap(machine => [machine.id, machine.name, machine.fingerprint, machine.presentedFingerprint]),
    ...view.clients.flatMap(client => [client.id, client.fingerprint]), view.id, view.name,
    ...Object.values(view.capabilities).flatMap(able => able.available ? [] : [able.reason])
  ].filter((value): value is string => !!value);
  for (const value of privateValues) expect(text).not.toContain(value);
  expect(text).not.toMatch(addressLike);
  expect(text).toContain("Add a machine to this workspace");
  expect(text).toContain("30 minutes, 2 hours, 8 hours (default), 24 hours or 7 days");
  expect(text).toContain("It never starts or renews a working session.");
  expect(text).toContain("These steps reach no real machine or agent.");
});

test("names that are addresses, and reasons that name machines, never reach the copied text", () => {
  const view: WorkspaceView = { ...fixture("Normal day"), name: "https://studio.example" };
  view.machines[0]!.name = "studio.local:8443";
  view.machines[1]!.name = "192.168.1.20";
  view.capabilities = { ...view.capabilities,
    device: { available: false, reason: "The credential store of 10.0.0.5 is locked." } };
  const text = texts(view).join("\n");
  expect(text).not.toMatch(addressLike);
  expect(text).not.toContain("credential store");
  expect(text).toContain("Trust it only when both match. This step is unavailable now. The dashboard shows why.");
});

test("a step that cannot be done now is marked in the copied text and explained in the page", async () => {
  const [machineSteps, agentSteps] = texts(fixture("Overnight"));
  expect(machineSteps).toContain("Trust it only when both match. This step is unavailable now. The dashboard shows why.");
  expect(agentSteps).not.toContain("unavailable now");
  expect(agentSteps).not.toContain("No paired machine is connected now");
  expect(texts(fixture("Normal day")).join("\n")).not.toContain("unavailable now");

  const { source } = await open("Overnight", <Settings />);
  const steps = panel("Add a machine or an agent");
  expect(steps.getByText("Unavailable now: The credential store of this computer did not answer. Unlock this computer, then restart AgentRelay to change trust."))
    .toBeVisible();
  act(() => source.setService(false));
  expect(steps.getAllByText(/^Unavailable now: Not connected to the workspace service/)).toHaveLength(3);
});

test("onboarding says when no paired machine is connected, and drops the preview line when live", () => {
  const view: WorkspaceView = { ...fixture("Normal day"), mode: "live" };
  // Not reported is not connected.
  for (const machine of view.machines) machine.connected = machine.host ? false : null;
  const [machineSteps, agentSteps] = texts(view);
  expect(agentSteps).toContain("No paired machine is connected now. Add or reconnect one first.");
  expect(machineSteps).not.toContain("preview");
});

test("copying reports success only after the browser confirms it", async () => {
  const user = userEvent.setup();
  const { workspace } = await open("Overnight", <Settings />);
  const copy = screen.getByRole("button", { name: "Copy the steps: Add a machine to this workspace" });
  copy.focus();
  await user.keyboard("{Enter}");
  const [machineSteps] = texts(workspace().view);
  expect(await navigator.clipboard.readText()).toBe(machineSteps);
  expect(await screen.findByText("Copied.")).toBeVisible();
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(Error("denied"));
  await user.click(screen.getByRole("button", { name: "Copy the steps: Add an agent to this workspace" }));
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
