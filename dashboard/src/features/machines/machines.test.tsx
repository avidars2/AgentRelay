import "@testing-library/jest-dom/vitest";
import { act, cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { defaultSession, sessionPresets, type DifferingSetting, type WorkspaceView } from "../../contracts";
import { fixture } from "../../fixtures";
import { sectionComponent } from "../../shared/registry";
import { useWorkspace } from "../../shared/workspace";
import { MachineDetail, Machines } from "./index";
import { connection, presetLabel, sessionClock } from "./status";
import { closeSources, open } from "./harness.test-support";

beforeEach(() => { location.hash = ""; });
afterEach(() => { cleanup(); closeSources(); vi.restoreAllMocks(); });

const row = (name: string) => screen.getByRole("row", { name: new RegExp(`^${name}`) });
const pick = (name: string) => screen.getByRole("button", { name });
const detail = (name: string) => screen.getByRole("region", { name });
const session = (name: string) =>
  screen.getByText(name, { selector: ".session-who strong" }).closest("li")!;
const dialog = () => within(screen.getByRole("dialog"));
const settle = () => act(() => new Promise(done => setTimeout(done, 20)));

test("the shell finds the section", () => {
  expect(sectionComponent("Machines")).toBe(Machines);
});

test("discovered, paired, connected and authorized are separate columns", async () => {
  await open("Normal day", <Machines />);
  for (const name of ["Machine", "Discovery", "Trust", "Connection", "Working sessions", "Route", "Last contact"]) {
    expect(screen.getByRole("columnheader", { name })).toBeVisible();
  }
  const bench = within(row("Test bench"));
  for (const text of ["Linux", "Discovered", "Not paired", "Not connected", "No working session"]) {
    expect(bench.getByText(text)).toBeVisible();
  }
  const laptop = within(row("Build laptop"));
  for (const text of ["Windows", "Paired", "Connected", "2 active", "Local network", "just now"]) {
    expect(laptop.getByText(text)).toBeVisible();
  }
  const host = within(row("Studio Mac"));
  expect(host.getByText("Hosts this workspace")).toBeVisible();
  expect(host.getByText("This machine")).toBeVisible();
  // The service lists its own computer as paired, but nobody approved it.
  expect(host.getByText("No approval needed")).toBeVisible();
  expect(host.queryByText("Paired")).toBeNull();
  expect(detail("Studio Mac")).toHaveTextContent("It runs this workspace, so nobody had to approve it.");
  expect(host.getByText("This computer")).toBeVisible();
  expect(detail("Studio Mac")).toHaveTextContent("It does not look for itself. Other computers can find it only while pairing is on.");
  expect(detail("Studio Mac")).not.toHaveTextContent(/dvertise|iscovered/);
  expect(detail("Studio Mac")).toHaveTextContent("7c1e-40ab-95d2 is its own.");
  expect(detail("Studio Mac")).not.toHaveTextContent(/You approved this machine|you trusted it/);
  expect(within(detail("Studio Mac")).getByText(/runs this workspace, so its trust cannot change/)).toBeVisible();
  expect(screen.queryByRole("button", { name: /trust in Studio Mac|Forget Studio Mac/ })).toBeNull();
});

test("what the service did not report is shown as unknown, never as fine", async () => {
  const view = fixture("Normal day");
  Object.assign(view.machines.find(machine => machine.id === "remote")!,
    { connected: null, lastContact: null, route: null, platform: null });
  view.clients = [{ id: "client-x", machine: null, fingerprint: "aaaa-bbbb", connectedAt: null }];
  await open(view, <Machines />);
  const design = within(row("Design PC"));
  expect(design.getByText("Connection unknown")).toBeVisible();
  expect(design.getByText("Platform not reported")).toBeVisible();
  expect(design.getAllByText("Not reported")).toHaveLength(2);
  expect(design.queryByText(/never seen|just now|Connected|Not connected/)).toBeNull();
  // Paired and holding sessions, whatever the connection.
  expect(design.getByText("Paired")).toBeVisible();
  expect(design.getByText("2 active")).toBeVisible();
  await userEvent.setup().click(pick("Design PC"));
  expect(session("Moss")).toHaveTextContent("It is not known whether Design PC is connected. The working session clock keeps running.");
  const client = screen.getByText("client-x").closest("li")!;
  expect(client).toHaveTextContent("on a machine that was not reported");
  expect(client).toHaveTextContent("Connected since a time that was not reported.");
});

test("Laptop offline: a paired machine can be away while its session clocks keep running", async () => {
  const { source } = await open("Laptop offline", <Machines />);
  const laptop = () => within(row("Build laptop"));
  expect(laptop().getByText("Paired")).toBeVisible();
  expect(laptop().getByText("Not connected")).toHaveAttribute("data-tone", "danger");
  expect(laptop().getByText("2 active")).toBeVisible();
  expect(laptop().getByText("38 min ago")).toBeVisible();
  await userEvent.setup().click(pick("Build laptop"));
  expect(session("Flint")).toHaveTextContent("4 h 25 min left");
  expect(session("Flint")).toHaveTextContent("Build laptop is not connected. The working session clock keeps running. It keeps 3 open tasks.");
  // Simulated return: the connection changes, the session does not.
  act(() => source.setMachineConnected("mobile", true));
  expect(laptop().getByText("Connected")).toBeVisible();
  expect(session("Flint")).toHaveTextContent("4 h 25 min left");
  expect(session("Flint")).not.toHaveTextContent("not connected");
  act(() => source.setMachineConnected("remote", false));
  expect(within(row("Design PC")).getByText("Not connected")).toBeVisible();
  expect(within(row("Design PC")).getByText("2 active")).toBeVisible();
});

test("first trust needs the compared fingerprint and grants no working session", async () => {
  const user = userEvent.setup();
  const { sent } = await open("Normal day", <Machines />);
  await user.click(pick("Test bench"));
  await user.click(pick("Trust Test bench"));
  expect(dialog().getByText("e410-6a7b-03fd")).toBeVisible();
  expect(dialog().getByText(/Trust never grants or renews a working session/)).toBeVisible();
  const confirm = dialog().getByRole("button", { name: "Trust this machine" });
  expect(confirm).toHaveAttribute("aria-disabled", "true");
  await user.click(confirm);
  expect(sent).toEqual([]);
  await user.click(dialog().getByRole("checkbox", { name: /compared this fingerprint with the screen of Test bench/ }));
  await user.click(confirm);
  expect(sent[0]).toMatchObject({ kind: "device", machineId: "bench", action: "trust", fingerprint: "e410-6a7b-03fd" });
  expect(await screen.findByText("Trusted Test bench. Its agents still need a working session.")).toBeVisible();
  const bench = within(row("Test bench"));
  expect(bench.getByText("Paired")).toBeVisible();
  expect(bench.getByText("Connected")).toBeVisible();
  expect(bench.getByText("No working session")).toBeVisible();
});

test("a changed identity warns with both fingerprints and needs fresh approval", async () => {
  const user = userEvent.setup();
  const { sent, answers } = await open("Conflicting instructions", <Machines />);
  // It waits for the operator, so it is shown without being chosen.
  const box = within(detail("Render box"));
  expect(within(row("Render box")).getByText("Identity changed")).toHaveAttribute("data-tone", "warn");
  expect(box.getByText(/The identity of Render box changed/)).toBeVisible();
  expect(box.getAllByText("91d4-c3e8-7f20")[0]).toBeVisible();
  expect(box.getAllByText("5b07-fe19-d6a2")[0]).toBeVisible();
  await user.click(pick("Review the new identity of Render box"));
  expect(dialog().getByText("Stored when you trusted it").parentElement).toHaveTextContent("91d4-c3e8-7f20");
  expect(dialog().getByText("Other key that was shown").parentElement).toHaveTextContent("5b07-fe19-d6a2");
  const confirm = dialog().getByRole("button", { name: "Accept new identity" });
  await user.click(confirm);
  expect(sent).toEqual([]);
  // A refusal is shown as one and changes nothing.
  answers.push({ status: "denied", code: "conflict", message: "The fingerprint does not match what Render box shows. Do not trust it." });
  await user.click(dialog().getByRole("checkbox", { name: /I know why it changed/ }));
  await user.click(confirm);
  expect(dialog().getByRole("alert")).toHaveTextContent("Not done. The fingerprint does not match");
  await user.click(confirm);
  expect(sent[1]).toMatchObject({ kind: "device", machineId: "render", action: "accept_change", fingerprint: "5b07-fe19-d6a2",
    warning: { fingerprint: "5b07-fe19-d6a2", firstAt: fixture("Conflicting instructions").machines.find(item => item.id === "render")!.identityWarning!.firstAt } });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(within(row("Render box")).getByText("Paired")).toBeVisible();
  expect(within(row("Render box")).getByText("No working session")).toBeVisible();
});

const other = (view: WorkspaceView, id: string) => view.machines.find(item => item.id === id)!;

test("another key for a connected machine warns, blocks no session, and the current identity can be kept", async () => {
  const user = userEvent.setup();
  const { source, sent, workspace } = await open("Normal day", <Machines />);
  expect(screen.queryByRole("button", { name: "Keep current identity" })).toBeNull();
  act(() => { source.presentOtherKey!("mobile"); source.presentOtherKey!("mobile"); });
  const { presentedFingerprint, identityWarning } = other(workspace().view, "mobile");
  const laptop = within(row("Build laptop"));
  for (const text of ["Paired", "Connected", "2 active", "Another key was shown"]) expect(laptop.getByText(text)).toBeVisible();
  // It waits for the operator, so it is shown without being chosen.
  const box = within(detail("Build laptop"));
  expect(box.getByText("Another key was shown for Build laptop.").closest(".callout")).toHaveTextContent(/The approved connection and its working sessions go on/);
  expect(box.getByText(/^Other key shown 2 times\. First just now \(\d\d:\d\d\), last just now/)).toBeVisible();
  expect(box.getByText("Stored when you trusted it").parentElement).toHaveTextContent("b83f-1d06-ce47");
  expect(box.getByText("Other key that was shown").parentElement).toHaveTextContent(presentedFingerprint!);
  expect(pick("Extend the working session of Flint")).not.toHaveAttribute("aria-disabled", "true");
  await user.click(pick("Keep current identity"));
  expect(screen.getByRole("dialog")).toHaveTextContent("The other key stays refused.");
  // Leaving must not read like the decision to keep.
  expect(dialog().getAllByRole("button").map(button => button.textContent)).toEqual(["Decide later", "Keep current identity"]);
  await user.click(dialog().getByRole("button", { name: "Keep current identity" }));
  expect(sent[0]).toMatchObject({ kind: "device", machineId: "mobile", action: "accept_change", fingerprint: "b83f-1d06-ce47",
    warning: { fingerprint: presentedFingerprint, firstAt: identityWarning!.firstAt } });
  expect(await screen.findByText(/Kept the approved identity of Build laptop/)).toBeVisible();
  expect(screen.queryByText("Another key was shown")).toBeNull();
  expect(pick("Remove trust in Build laptop")).toBeVisible();
});

test("a warning that changed under the open dialog is said there, and the old decision is refused", async () => {
  const user = userEvent.setup();
  const { source, sent, workspace } = await open("Normal day", <Machines />);
  act(() => source.presentOtherKey!("mobile"));
  const old = other(workspace().view, "mobile").presentedFingerprint;
  await user.click(pick("Keep current identity"));
  expect(dialog().queryByText(/changed while this was open/)).toBeNull();
  act(() => source.presentOtherKey!("mobile"));
  expect(dialog().getByText(/changed while this was open/).closest(".callout")).toHaveTextContent("Another key or a newer warning is there now.");
  // The dialog still shows, and sends, what the operator looked at.
  expect(dialog().getByText("Other key that was shown").parentElement).toHaveTextContent(old!);
  await user.click(dialog().getByRole("button", { name: "Keep current identity" }));
  expect(sent[0]).toMatchObject({ warning: { fingerprint: old } });
  expect(dialog().getByRole("alert")).toHaveTextContent("The identity of Build laptop was decided on or changed in the meantime. Nothing changed.");
  await user.click(dialog().getByRole("button", { name: "Review the latest state" }));
  const next = other(workspace().view, "mobile").presentedFingerprint;
  expect(dialog().queryByText(/changed while this was open/)).toBeNull();
  expect(dialog().getByText("Other key that was shown").parentElement).toHaveTextContent(next!);
  await user.click(dialog().getByRole("button", { name: "Keep current identity" }));
  expect(sent[1]).toMatchObject({ warning: { fingerprint: next } });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a warning settled elsewhere leaves the open dialog to say so", async () => {
  const user = userEvent.setup();
  const { source, workspace } = await open("Normal day", <Machines />);
  act(() => source.presentOtherKey!("mobile"));
  await user.click(pick("Review the new identity of Build laptop"));
  expect(screen.getByRole("dialog")).toHaveTextContent("The open connection was made with the old key, so it ends now.");
  expect(screen.getByRole("dialog")).toHaveTextContent(/Every working session on it ends now: Flint, Heron\. They can no longer report\..*1 running task loses contact\. The outcome is unknown until you check it: “Package the canyon map”/);
  const { presentedFingerprint, identityWarning, fingerprint } = other(workspace().view, "mobile");
  await act(async () => { await source.submit({ operationId: "elsewhere", expectedVersion: 1, kind: "device", machineId: "mobile",
    action: "accept_change", fingerprint, warning: { fingerprint: presentedFingerprint!, firstAt: identityWarning!.firstAt } }); });
  expect(dialog().getByText(/changed while this was open/).closest(".callout")).toHaveTextContent("It was already settled.");
  await user.click(dialog().getByRole("checkbox"));
  await user.click(dialog().getByRole("button", { name: "Accept new identity" }));
  await user.click(await dialog().findByRole("button", { name: "Review the latest state" }));
  expect(screen.getByRole("dialog")).toHaveTextContent("There is no open warning about Build laptop any more.");
  expect(dialog().getByRole("button", { name: "Accept new identity" })).toHaveAttribute("aria-disabled", "true");
});

test("removing trust and forgetting say what happens to the keys", async () => {
  const user = userEvent.setup();
  const { source } = await open("Normal day", <Machines />);
  act(() => source.presentOtherKey!("mobile"));
  await user.click(pick("Remove trust in Build laptop"));
  expect(screen.getByRole("dialog")).toHaveTextContent("Both keys are refused from then on");
  await user.click(dialog().getByRole("button", { name: "Remove trust" }));
  await user.click(pick("Build laptop"));
  expect(screen.queryByText("Another key was shown")).toBeNull();
  await user.click(pick("Forget Build laptop"));
  expect(screen.getByRole("dialog")).toHaveTextContent(
    "The block on its key ends. The same key can ask again under any name and could then be approved again.");
  // The store can fail with pairing on as well.
  expect(screen.getByRole("dialog")).toHaveTextContent("If its stored secret cannot be deleted, Build laptop stays listed without trust");
});

test("removing trust says how many waiting clients it drops", async () => {
  const user = userEvent.setup();
  const view = fixture("Normal day");
  const client = (id: string, machine: string | null) => ({ id, machine, fingerprint: "aaaa-bbbb", connectedAt: null });
  const said = async (clients: WorkspaceView["clients"]) => {
    await open({ ...view, clients }, <Machines />);
    await user.click(pick("Build laptop"));
    await user.click(pick("Remove trust in Build laptop"));
    const text = screen.getByRole("dialog").textContent;
    cleanup();
    return text;
  };
  expect(await said([client("a", "mobile"), client("b", "remote")])).toContain("1 waiting client on it is dropped.");
  expect(await said([client("a", "mobile"), client("b", "mobile")])).toContain("2 waiting clients on it are dropped.");
  expect(await said([client("a", "remote"), client("b", null)])).not.toContain("waiting client");
});

test("an unavailable device action stays reachable and says why", async () => {
  const user = userEvent.setup();
  const { sent } = await open("Overnight", <Machines />);
  expect(within(detail("Render box")).getByText(/Unavailable now. The credential store of this computer did not answer/)).toBeVisible();
  // Keeping the identity approves nothing and needs no credential store. Trust can always be removed.
  for (const name of ["Keep current identity", "Remove trust in Render box"]) expect(pick(name)).not.toHaveAttribute("aria-disabled", "true");
  for (const [name, why] of [["Review the new identity of Render box", /credential store/], ["Forget Render box", /Remove trust in Render box before/]] as const) {
    expect(pick(name)).toHaveAttribute("aria-disabled", "true");
    expect(pick(name)).toHaveAccessibleDescription(why);
    pick(name).focus();
    expect(pick(name)).toHaveFocus();
    await user.keyboard("{Enter}");
  }
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(sent).toEqual([]);
});

test("the details of this computer say why trust cannot change, also when no other machine is listed", async () => {
  const view = fixture("Normal day");
  view.machines = view.machines.filter(machine => machine.host);
  view.machines[0]!.fingerprint = null;
  const why = {
    locked: "The credential store of this computer did not answer. Unlock this computer, then restart AgentRelay to change trust.",
    off: "Machine pairing is off. Start AgentRelay with --lan and the address of this computer to turn it on."
  };
  for (const reason of Object.values(why)) {
    view.capabilities.device = { available: false, reason };
    await open(view, <MachineDetail machineId="studio" />);
    expect(detail("Studio Mac")).toHaveTextContent(
      `You cannot trust other machines now. ${reason} You can still remove trust in a machine and forget it.`);
    expect(detail("Studio Mac")).toHaveTextContent(/The reason is below\./);
    cleanup();
  }
  // Nothing is wrong, so there is nothing to explain.
  view.capabilities.device = { available: true };
  await open(view, <MachineDetail machineId="studio" />);
  expect(detail("Studio Mac")).not.toHaveTextContent(/cannot trust other machines|The reason is below/);
});

test("removing trust previews the sessions it ends, and only then can the machine be forgotten", async () => {
  const user = userEvent.setup();
  const { sent } = await open("Normal day", <Machines />);
  await user.click(pick("Build laptop"));
  expect(pick("Forget Build laptop")).toHaveAccessibleDescription("Remove trust in Build laptop before you forget it.");
  await user.click(pick("Forget Build laptop"));
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(pick("Remove trust in Build laptop"));
  const impact = screen.getByRole("dialog");
  expect(impact).toHaveTextContent("Every working session on it ends now: Flint, Heron.");
  expect(impact).toHaveTextContent("Flint stops being the primary builder.");
  expect(impact).toHaveTextContent("1 running task loses contact. The outcome is unknown until you check it: “Package the canyon map”.");
  expect(impact).toHaveTextContent("2 open tasks stay assigned until you move them.");
  await user.click(dialog().getByRole("button", { name: "Remove trust" }));
  expect(sent[0]).toMatchObject({ kind: "device", machineId: "mobile", action: "revoke", fingerprint: null });
  const laptop = within(row("Build laptop"));
  for (const text of ["Trust removed", "Not connected", "No working session"]) expect(laptop.getByText(text)).toBeVisible();
  expect(session("Flint")).toHaveTextContent("No working session");
  expect(session("Flint")).toHaveTextContent("It has no access.");
  expect(pick("Extend the working session of Flint")).toHaveAccessibleDescription(/has no working session. Start a new one for it in Agents/);
  await user.click(pick("Forget Build laptop"));
  expect(screen.getByRole("dialog")).toHaveTextContent("Flint stays listed without a machine.");
  await user.click(dialog().getByRole("button", { name: "Forget machine" }));
  expect(sent[1]).toMatchObject({ kind: "device", machineId: "mobile", action: "forget" });
  expect(screen.queryByRole("row", { name: /^Build laptop/ })).toBeNull();
  expect(within(screen.getByRole("region", { name: "Working sessions without a listed machine" }))
    .getByText("Flint")).toBeVisible();
});

test("a session is extended only by choosing one of five lengths, eight hours by default", async () => {
  const user = userEvent.setup();
  const { sent, workspace } = await open("Laptop offline", <Machines />);
  await user.click(pick("Build laptop"));
  await user.click(pick("Extend the working session of Flint"));
  const lengths = dialog().getAllByRole("radio");
  expect(lengths.map(item => item.closest("label")!.textContent))
    .toEqual(["30 minutes", "2 hours", "8 hours (default)", "24 hours", "7 days"]);
  expect(dialog().getByRole("radio", { name: "8 hours (default)" })).toBeChecked();
  expect(screen.getByRole("dialog")).not.toHaveTextContent("shorter than the time left");
  expect(screen.getByRole("dialog")).toHaveTextContent("Reconnecting or trusting a machine never does.");
  dialog().getByRole("radio", { name: "8 hours (default)" }).focus();
  await user.keyboard("{ArrowUp}");
  expect(dialog().getByRole("radio", { name: "2 hours" })).toBeChecked();
  expect(screen.getByRole("dialog")).toHaveTextContent("This is shorter than the time left now.");
  await user.keyboard("{ArrowDown}");
  expect(dialog().getByRole("radio", { name: "8 hours (default)" })).toBeChecked();
  expect(screen.getByRole("dialog")).not.toHaveTextContent("shorter than the time left");
  const { policyVersion } = workspace().view;
  await user.click(dialog().getByRole("button", { name: "Set to 8 hours" }));
  expect(sent[0]).toMatchObject(
    { kind: "session", agentId: "flint", durationMs: 28_800_000, confirmed: false, policyVersion });
  expect(session("Flint")).toHaveTextContent("8 h left");
  // The machine is still away. Extending a session connects nothing.
  expect(within(row("Build laptop")).getByText("Not connected")).toBeVisible();
  await user.click(pick("Extend the working session of Flint"));
  expect(dialog().getByRole("radio", { name: "8 hours (default)" })).toBeChecked();
});

test("an expired session on a connected machine stops new work and keeps the old", async () => {
  const user = userEvent.setup();
  const { sent } = await open("Overnight", <Machines />);
  await user.click(pick("Studio Mac"));
  expect(within(row("Studio Mac")).getByText("Connected")).toBeVisible();
  expect(within(row("Studio Mac")).getByText("1 active, 2 expired")).toHaveAttribute("data-tone", "warn");
  expect(session("Sable")).toHaveTextContent("Working session expired 1 h 35 min ago");
  expect(session("Sable")).toHaveTextContent(
    "Studio Mac is still connected, but no new work starts. Unfinished work is kept. Extend the working session to continue. It keeps 1 open task.");
  // Under the shortest length, so it asks for a look before it ends.
  expect(within(session("Iris")).getByText("22 min left")).toHaveAttribute("data-tone", "warn");
  await user.click(pick("Extend the working session of Sable"));
  expect(screen.getByRole("dialog")).toHaveTextContent("Sable can take new work again. Its unfinished work was kept.");
  await user.click(dialog().getByRole("radio", { name: "30 minutes" }));
  await user.click(dialog().getByRole("button", { name: "Set to 30 minutes" }));
  expect(sent[0]).toMatchObject({ kind: "session", agentId: "sable", durationMs: 1_800_000 });
  expect(session("Sable")).toHaveTextContent("30 min left");
  expect(session("Sable")).toHaveTextContent("It keeps 1 open task.");
});

test("only an expired tier C session asks for a second confirmation before it returns", async () => {
  const user = userEvent.setup();
  const { sent, workspace } = await open("Overnight", <Machines />);
  await user.click(pick("Studio Mac"));
  // Wren is expired at tier B: the ordinary case has no second question.
  await user.click(pick("Extend the working session of Wren"));
  expect(dialog().queryByRole("checkbox")).toBeNull();
  await user.click(dialog().getByRole("button", { name: "Set to 8 hours" }));
  expect(sent.at(-1)).toMatchObject({ kind: "session", agentId: "wren", confirmed: false });
  expect(session("Wren")).toHaveTextContent("8 h left");

  await act(async () => { await workspace().submit({ kind: "tier", agentId: "sable", tier: "C", confirmed: true,
    policyVersion: workspace().view.policyVersion }); });
  expect(within(session("Sable")).getByText("Tier C")).toBeVisible();
  await user.click(pick("Extend the working session of Sable"));
  expect(screen.getByRole("dialog")).toHaveTextContent(
    "Sable works at tier C again: ask only before upload, spend, deploy or destructive work. That needs your explicit confirmation");
  const confirm = dialog().getByRole("button", { name: "Set to 8 hours" });
  expect(confirm).toHaveAttribute("aria-disabled", "true");
  await user.click(confirm);
  expect(sent.filter(intent => intent.kind === "session")).toHaveLength(1);
  expect(session("Sable")).toHaveTextContent("Working session expired");
  await user.click(dialog().getByRole("checkbox", { name: "I confirm that Sable may work at tier C again." }));
  await user.click(confirm);
  expect(sent.at(-1)).toMatchObject({ kind: "session", agentId: "sable", durationMs: 28_800_000, confirmed: true });
  expect(session("Sable")).toHaveTextContent("8 h left");

  // Tier C with a session that still runs is the ordinary case again.
  await user.click(pick("Extend the working session of Sable"));
  expect(dialog().queryByRole("checkbox")).toBeNull();
  await user.click(dialog().getByRole("button", { name: "Set to 8 hours" }));
  expect(sent.at(-1)).toMatchObject({ kind: "session", agentId: "sable", confirmed: false });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a paused session is neither expired nor active", async () => {
  await open("Conflicting instructions", <Machines />);
  await userEvent.setup().click(pick("Design PC"));
  expect(within(row("Design PC")).getByText("1 active, 1 paused")).toBeVisible();
  expect(session("Rowan")).toHaveTextContent("Paused, 3 h 30 min left");
  expect(session("Rowan")).toHaveTextContent("It takes no new work. It can still report.");
});

function Place() {
  const { section } = useWorkspace();
  return <output>{section}</output>;
}

test("revoking a session leaves trust and connection alone, and the client waits for a new grant", async () => {
  const user = userEvent.setup();
  const { sent } = await open("Normal day", <><Place /><Machines /></>);
  await user.click(pick("Design PC"));
  await user.click(pick("Revoke the working session of Moss"));
  const impact = screen.getByRole("dialog");
  expect(impact).toHaveTextContent("Moss loses access now.");
  expect(impact).toHaveTextContent("1 running task loses contact.");
  expect(impact).toHaveTextContent("Trust in Design PC does not change. It stays connected, and its client is listed again without a working session.");
  await user.click(dialog().getByRole("button", { name: "Revoke working session" }));
  expect(sent[0]).toMatchObject({ kind: "revoke", agentId: "moss" });
  const design = within(row("Design PC"));
  for (const text of ["Paired", "Connected", "1 active"]) expect(design.getByText(text)).toBeVisible();
  expect(session("Moss")).toHaveTextContent("No working session");
  expect(within(detail("Design PC")).getByText("2 clients here are connected without a working session.")).toBeVisible();
  const grants = screen.getAllByRole("button", { name: /^Grant a working session in Agents to client-/ });
  expect(grants).toHaveLength(2);
  await user.click(grants[0]!);
  expect(screen.getByRole("status")).toHaveTextContent("Agents");
});

test("a lost answer is not shown as success and is retried as the same request", async () => {
  const user = userEvent.setup();
  const { source, sent } = await open("Normal day", <Machines />);
  await user.click(pick("Build laptop"));
  source.failNext("lost_reply");
  await user.click(pick("Extend the working session of Heron"));
  await user.click(dialog().getByRole("button", { name: "Set to 8 hours" }));
  expect(dialog().getByRole("alert")).toHaveTextContent("No answer. It may have happened.");
  expect(dialog().queryByRole("button", { name: /Set to/ })).toBeNull();
  await user.click(dialog().getByRole("button", { name: "Close" }));
  expect(screen.queryByText("Confirmed")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Retry same request" }));
  expect(await screen.findByText("Confirmed")).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
});

test("access rules that changed meanwhile refuse the extension until the operator looks again", async () => {
  const user = userEvent.setup();
  const { source, sent } = await open("Normal day", <Machines />);
  await user.click(pick("Build laptop"));
  await user.click(pick("Extend the working session of Heron"));
  source.failNext("version_conflict");
  await user.click(dialog().getByRole("button", { name: "Set to 8 hours" }));
  expect(dialog().getByRole("alert")).toHaveTextContent("Not done. The access rules changed");
  expect(session("Heron")).toHaveTextContent("1 h 58 min left");
  await user.click(dialog().getByRole("button", { name: "Review the latest state" }));
  await user.click(dialog().getByRole("button", { name: "Set to 8 hours" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(session("Heron")).toHaveTextContent("8 h left");
  expect((sent[1] as { policyVersion: number }).policyVersion).toBe((sent[0] as { policyVersion: number }).policyVersion + 1);
});

test("without the workspace service every action explains itself and sends nothing", async () => {
  const user = userEvent.setup();
  const { source, sent } = await open("Normal day", <Machines />);
  await user.click(pick("Build laptop"));
  act(() => source.setService(false));
  for (const name of ["Extend the working session of Flint", "Revoke the working session of Flint", "Remove trust in Build laptop"]) {
    expect(pick(name)).toHaveAccessibleDescription(/Not connected to the workspace service/);
    await user.click(pick(name));
  }
  expect(within(detail("Build laptop")).getAllByText(/Unavailable now. Not connected to the workspace service/)).toHaveLength(2);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(sent).toEqual([]);
});

test("the selected agent or machine is shown, whichever was chosen last", async () => {
  const user = userEvent.setup();
  const { workspace } = await open("Normal day", <Machines />);
  expect(detail("Studio Mac")).toBeVisible();
  act(() => workspace().select({ agent: "moss" }));
  expect(detail("Design PC")).toBeVisible();
  expect(session("Moss")).toHaveAttribute("aria-current", "true");
  expect(session("Rowan")).not.toHaveAttribute("aria-current");
  expect(pick("Design PC")).toHaveAttribute("aria-current", "true");
  await user.click(pick("Build laptop"));
  expect(detail("Build laptop")).toBeVisible();
  expect(pick("Build laptop")).toHaveFocus();
  act(() => workspace().select({ agent: "sable" }));
  expect(detail("Studio Mac")).toBeVisible();
  act(() => workspace().select({ machine: "bench" }));
  expect(detail("Test bench")).toBeVisible();
});

test("a row shows its machine also when the selection already names it", async () => {
  const user = userEvent.setup();
  const { workspace } = await open("Normal day", <Machines />);
  await user.click(pick("Build laptop"));
  act(() => workspace().select({ agent: "iris" }));
  expect(detail("Studio Mac")).toBeVisible();
  expect(workspace().selection.machine).toBe("mobile");
  await user.click(pick("Build laptop"));
  expect(detail("Build laptop")).toBeVisible();
  expect(pick("Build laptop")).toHaveAttribute("aria-current", "true");
});

function Sections() {
  const { section, go } = useWorkspace();
  return section === "Machines" ? <Machines />
    : <button onClick={() => go("Machines", { agent: "flint" })}>Show the working session of Flint</button>;
}

test("arriving from another section lands on the selected session, every time", async () => {
  const user = userEvent.setup();
  const { workspace } = await open("Laptop offline", <Sections />);
  await user.click(screen.getByRole("button", { name: "Show the working session of Flint" }));
  expect(detail("Build laptop")).toBeVisible();
  expect(session("Flint")).toHaveFocus();
  // Looking at another machine and leaving must not hide Flint next time.
  await user.click(pick("Studio Mac"));
  expect(detail("Studio Mac")).toBeVisible();
  act(() => workspace().go("Overview"));
  await user.click(screen.getByRole("button", { name: "Show the working session of Flint" }));
  expect(detail("Build laptop")).toBeVisible();
  expect(session("Flint")).toHaveFocus();
});

test("a machine asked for from another section wins over an agent selected since", async () => {
  const user = userEvent.setup();
  const { workspace } = await open("Normal day", <Sections />);
  act(() => workspace().go("Machines", { machine: "bench" }));
  expect(detail("Test bench")).toBeVisible();
  act(() => { workspace().go("Overview"); workspace().select({ agent: "flint" }); });
  act(() => workspace().go("Machines", { machine: "remote" }));
  expect(detail("Design PC")).toBeVisible();
  await user.click(pick("Build laptop"));
  expect(detail("Build laptop")).toBeVisible();
});

test("a redraw in place, as for another design, keeps the machine that was shown", async () => {
  location.hash = "#/A/machines/normal-day";
  function Redrawn() {
    const { variation } = useWorkspace();
    return <Machines key={variation} />;
  }
  const { workspace } = await open("Normal day", <Redrawn />);
  act(() => workspace().select({ agent: "moss" }));
  await userEvent.setup().click(pick("Build laptop"));
  act(() => workspace().setVariation("B"));
  expect(detail("Build laptop")).toBeVisible();
  expect(workspace().selection.agent).toBe("moss");
});

test("a machine that was never paired can be forgotten", async () => {
  const user = userEvent.setup();
  const { sent } = await open("Normal day", <Machines />);
  await user.click(pick("Test bench"));
  await user.click(pick("Forget Test bench"));
  expect(screen.getByRole("dialog")).toHaveTextContent("Test bench is removed from this workspace. It must be paired again to return.");
  await user.click(dialog().getByRole("button", { name: "Forget machine" }));
  expect(sent[0]).toMatchObject({ kind: "device", machineId: "bench", action: "forget", fingerprint: null });
  expect(screen.queryByRole("row", { name: /^Test bench/ })).toBeNull();
});

test("an end on another day carries its date", async () => {
  const user = userEvent.setup();
  await open("Normal day", <Machines />);
  await user.click(pick("Build laptop"));
  await user.click(pick("Extend the working session of Heron"));
  await user.click(dialog().getByRole("radio", { name: "24 hours" }));
  await user.click(dialog().getByRole("button", { name: "Set to 24 hours" }));
  expect(session("Heron")).toHaveTextContent(/24 h left\s*ends \d\d:\d\d on \d{1,2} \w+/);
});

test("dialogs open and close by keyboard and return focus to their control", async () => {
  const user = userEvent.setup();
  await open("Normal day", <Machines />);
  await user.click(pick("Test bench"));
  for (const name of ["Trust Test bench", "Forget Test bench"]) {
    pick(name).focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("dialog", { name })).toBeVisible();
    await user.keyboard("{Escape}");
    await settle();
    expect(pick(name)).toHaveFocus();
  }
});

test("session time follows the view clock and the contract lengths", () => {
  vi.spyOn(Date, "now").mockImplementation(() => { throw Error("Use the view clock"); });
  const view = { now: 1_000_000 } as WorkspaceView;
  expect(sessionClock(view, null)).toEqual({ label: "No working session", tone: "neutral" });
  expect(sessionClock(view, { expires: 1_000_000, paused: false })).toMatchObject({ label: "Working session expired just now", tone: "warn" });
  expect(sessionClock(view, { expires: 1_000_000 + 7_200_000, paused: false })).toEqual({ label: "2 h left", tone: "ok" });
  expect(sessionClock(view, { expires: 1_000_000 - 60_000, paused: true }).label).toBe("Working session expired 1 min ago");
  expect(sessionPresets.map(presetLabel)).toEqual(["30 minutes", "2 hours", "8 hours", "24 hours", "7 days"]);
  expect(presetLabel(defaultSession)).toBe("8 hours");
});

const unverified = (presentedFingerprint: string | null, more = {}) => {
  const view = fixture("Normal day");
  Object.assign(other(view, "mobile"), { trust: "changed", connected: false, presentedFingerprint, ...more });
  return view;
};

test("an approval that could not be confirmed is no claim about another key, and offers only a new approval", async () => {
  const user = userEvent.setup();
  const { sent } = await open(unverified(null), <Machines />);
  const box = within(detail("Build laptop"));
  expect(box.getByText("The approval of Build laptop needs to be given again.").closest(".callout"))
    .toHaveTextContent(/no other key was reported.*It has not shown a key yet/);
  expect(within(row("Build laptop")).getByText("Needs approval again")).toBeVisible();
  expect(detail("Build laptop")).not.toHaveTextContent(/different|Identity changed|Other key/);
  for (const name of ["Keep current identity", "Review the new identity of Build laptop"]) {
    expect(screen.queryByRole("button", { name })).toBeNull();
  }
  expect(pick("Approve Build laptop again")).toHaveAccessibleDescription(/has not shown a key yet/);
  await user.click(pick("Approve Build laptop again"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(sent).toEqual([]);
});

test("the same key is approved again without a word about a new or a refused one", async () => {
  const user = userEvent.setup();
  const { sent } = await open(unverified("b83f-1d06-ce47"), <Machines />);
  expect(detail("Build laptop")).toHaveTextContent("It shows the same fingerprint that you trusted.");
  expect(screen.queryByRole("button", { name: "Keep current identity" })).toBeNull();
  await user.click(pick("Approve Build laptop again"));
  expect(screen.getByRole("dialog")).not.toHaveTextContent(/changed|refused|new identity|different/i);
  await user.click(dialog().getByRole("checkbox", { name: /compared this fingerprint/ }));
  await user.click(dialog().getByRole("button", { name: "Approve again" }));
  expect(sent).toMatchObject([{ kind: "device", machineId: "mobile", action: "accept_change", fingerprint: "b83f-1d06-ce47" }]);
  // No warning is open, so the service refuses an intent that names one.
  expect(sent[0]).not.toHaveProperty("warning");
});

const first = "1".repeat(64), second = "2".repeat(64);
const ownWith = (chats?: DifferingSetting[], version = first) => ({ own: { here: false, there: null, counts: false, agreed: false, ...chats && { differing: { version, chats } } } });
const differing: DifferingSetting[] = [
  { name: "Sable", before: { tierA: true, paused: true }, now: { tier: "B", paused: false } },
  { name: null, before: { tierA: false, paused: true }, now: { tier: "C", paused: false } },
  { name: "Iris", before: { tierA: true, paused: false }, now: { tier: "B", paused: true } },
  { name: "Fable", before: { tierA: false, paused: true }, now: { tier: "A", paused: false } }
];

test("an approval for the same key offers the current settings, off each time, and says what differs for each chat", async () => {
  const user = userEvent.setup();
  const { sent, answers } = await open(unverified("b83f-1d06-ce47", ownWith(differing)), <Machines />);
  const toggle = () => dialog().getByRole("checkbox", { name: "Use the current settings" });
  const approve = async () => {
    await user.click(dialog().getByRole("checkbox", { name: /compared this fingerprint/ }));
    await user.click(dialog().getByRole("button", { name: "Approve again" }));
  };
  await user.click(pick("Approve Build laptop again"));
  expect(toggle()).not.toBeChecked();
  expect(toggle()).toHaveAccessibleDescription(/^The stricter of the two holds for each chat\. This counts once Build laptop is marked as your own computer on both sides again/);
  expect(dialog().getByRole("region", { name: "Settings that differ" })).toHaveTextContent("For these chats of Build laptop a stricter setting is kept from before than the one that held when the approval was lost:");
  const lines = within(dialog().getByRole("region", { name: "Settings that differ" })).getAllByRole("listitem").map(item => item.textContent);
  expect(lines).toEqual([
    "Sable. Kept from before: tier A, paused. Current: tier B, not paused. With the box clear it comes back with tier A, paused. With the box ticked: tier B at most, not paused.",
    "A chat without a name. Kept from before: paused. Current: tier C, not paused. With the box clear it comes back with tier B at most, paused. With the box ticked: tier B at most, not paused.",
    "Iris. Kept from before: tier A. Current: tier B, paused. With the box clear it comes back with tier A, paused. With the box ticked: tier B at most, paused.",
    "Fable. Kept from before: paused. Current: tier A, not paused. With the box clear it comes back with tier A, paused. With the box ticked: tier A, not paused."
  ]);
  expect(toggle()).toHaveAccessibleDescription(/For a chat that is not listed the stricter setting holds as well\. If its working session had ended by then, that may not be the last one you set\.$/);
  // The choice alone approves nothing.
  await user.click(toggle());
  expect(toggle()).toHaveAccessibleDescription(/^The stricter settings from before are dropped with this approval\./);
  expect(dialog().getByRole("button", { name: "Approve again" })).toHaveAttribute("aria-disabled", "true");
  await user.click(dialog().getByRole("button", { name: "Decide later" }));
  await user.click(pick("Approve Build laptop again"));
  expect(toggle()).not.toBeChecked();
  answers.push({ status: "denied", code: "conflict", message: "Not now." });
  await approve();
  expect(sent[0]).not.toHaveProperty("currentSettings");
  await user.click(toggle());
  await user.click(dialog().getByRole("button", { name: "Approve again" }));
  // Only the choice goes along, not what the page shows.
  const { operationId: _, expectedVersion: __, ...body } = sent[1]!;
  expect(body).toEqual({ kind: "device", machineId: "mobile", action: "accept_change", fingerprint: "b83f-1d06-ce47", currentSettings: first });
});

test("the choice is off again whenever the list changes while the dialog is open", async () => {
  const user = userEvent.setup();
  const view = (...own: Parameters<typeof ownWith>) => unverified("b83f-1d06-ce47", ownWith(...own));
  const { source, sent, answers } = await open(view([differing[0]!]), <Machines />);
  const toggle = () => dialog().getByRole("checkbox", { name: "Use the current settings" });
  const show = (next: WorkspaceView) => act(async () => { source.show(next); });
  await user.click(pick("Approve Build laptop again"));
  await user.click(toggle());
  // An update that leaves the list alone leaves the choice alone.
  await show(view([differing[0]!]));
  expect(toggle()).toBeChecked();
  expect(dialog().queryByRole("status")).toBeNull();
  await show(view([differing[2]!], second));
  expect(toggle()).not.toBeChecked();
  expect(dialog().getByRole("status")).toHaveTextContent("This list changed while the dialog was open, so the box is clear again.");
  expect(dialog().getByRole("region", { name: "Settings that differ" })).toHaveTextContent(/Iris\. Kept/);
  expect(screen.getByRole("dialog")).not.toHaveTextContent("Sable. Kept");
  await user.click(dialog().getByRole("checkbox", { name: /compared this fingerprint/ }));
  const message = "The list of chats of Build laptop whose settings differ is no longer the one that you were shown. Nothing changed. Look at the machine and decide again.";
  answers.push({ status: "denied", code: "conflict", message: "Not now." }, { status: "denied", code: "stale", message });
  await user.click(dialog().getByRole("button", { name: "Approve again" }));
  expect(sent[0]).not.toHaveProperty("currentSettings");
  // He looks at the new list and decides again.
  await user.click(toggle());
  expect(dialog().queryByRole("status")).toBeNull();
  await user.click(dialog().getByRole("button", { name: "Approve again" }));
  expect(sent[1]).toMatchObject({ currentSettings: second });
  expect(dialog().getByRole("alert")).toHaveTextContent(message);
  await show(view());
  expect(dialog().queryByRole("checkbox", { name: "Use the current settings" })).toBeNull();
  expect(screen.getByRole("dialog")).toHaveTextContent("No chat of Build laptop has settings that differ any more, so there is nothing to choose.");
});

test("no choice about settings is shown when nothing differs, for another key or for a new machine", async () => {
  const user = userEvent.setup();
  for (const [view, button] of [
    [unverified("b83f-1d06-ce47", ownWith()), "Approve Build laptop again"],
    [unverified("b83f-1d06-ce47"), "Approve Build laptop again"],
    [unverified("aaaa-bbbb-cccc", ownWith(differing)), "Review the new identity of Build laptop"],
    [unverified("b83f-1d06-ce47", { ...ownWith(differing), trust: "unpaired", fingerprint: null }), "Trust Build laptop"]
  ] as const) {
    const { sent } = await open(view, <Machines />);
    if (!screen.queryByRole("button", { name: button })) await user.click(pick("Build laptop"));
    await user.click(pick(button));
    expect(dialog().queryByRole("checkbox", { name: "Use the current settings" })).toBeNull();
    expect(screen.getByRole("dialog")).not.toHaveTextContent(/kept from before|settings/i);
    await user.click(dialog().getByRole("checkbox", { name: /compared/ }));
    await user.click(dialog().getAllByRole("button").at(-1)!);
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toHaveProperty("currentSettings");
    cleanup();
  }
});

test("another key without an approval to keep can be accepted or not, never kept", async () => {
  await open(unverified("aaaa-bbbb-cccc"), <Machines />);
  expect(detail("Build laptop")).toHaveTextContent("It presents a different fingerprint than the one you trusted.");
  expect(screen.queryByRole("button", { name: "Keep current identity" })).toBeNull();
  expect(pick("Review the new identity of Build laptop")).not.toHaveAttribute("aria-disabled", "true");
});

test("with the trusted key back, the warning still names the other one and the identity can be kept", async () => {
  const user = userEvent.setup();
  const view = unverified("b83f-1d06-ce47", { identityWarning: { fingerprint: "aaaa-bbbb-cccc", attempts: 1, firstAt: 1, lastAt: 1 } });
  const { sent, answers } = await open(view, <Machines />);
  const box = within(detail("Build laptop"));
  expect(box.getByText("Another key was shown for Build laptop.").closest(".callout"))
    .toHaveTextContent(/could not confirm the approval.*Keep the current identity to end this warning, then compare the fingerprint and approve it again/);
  expect(box.getByText("Other key that was shown").parentElement).toHaveTextContent("aaaa-bbbb-cccc");
  expect(box.getByText("Presented now").parentElement).toHaveTextContent("b83f-1d06-ce47");
  for (const text of ["Needs approval again", "Another key was shown"]) expect(within(row("Build laptop")).getByText(text)).toBeVisible();
  // The service approves only a key that the machine shows.
  expect(pick("Review the new identity of Build laptop")).toHaveAccessibleDescription(/does not show the other key now/);
  await user.click(pick("Keep current identity"));
  expect(screen.getByRole("dialog")).toHaveTextContent("Nothing is approved by this.");
  answers.push({ status: "denied", code: "stale", message: "Not now." });
  await user.click(dialog().getByRole("button", { name: "Keep current identity" }));
  expect(sent[0]).toMatchObject({ action: "accept_change", fingerprint: "b83f-1d06-ce47",
    warning: { fingerprint: "aaaa-bbbb-cccc", firstAt: 1 } });
});

test("while pairing is off the identity can still be kept, and no other one accepted", async () => {
  const user = userEvent.setup();
  const view = fixture("Normal day");
  view.capabilities.device = { available: false, reason: "Machine pairing is off." };
  Object.assign(other(view, "mobile"), { presentedFingerprint: "aaaa-bbbb-cccc",
    identityWarning: { fingerprint: "aaaa-bbbb-cccc", attempts: 1, firstAt: 1, lastAt: 1 } });
  const { sent } = await open(view, <Machines />);
  expect(detail("Build laptop")).toHaveTextContent("Unavailable now. Machine pairing is off. You can still keep the current identity, or remove trust and then forget this machine.");
  expect(pick("Review the new identity of Build laptop")).toHaveAccessibleDescription("Machine pairing is off.");
  await user.click(pick("Keep current identity"));
  await user.click(dialog().getByRole("button", { name: "Keep current identity" }));
  expect(sent).toMatchObject([{ action: "accept_change", fingerprint: "b83f-1d06-ce47", warning: { fingerprint: "aaaa-bbbb-cccc", firstAt: 1 } }]);
});

test("while pairing is off trust can be removed and the machine forgotten, and the dialogs say what that means", async () => {
  const user = userEvent.setup();
  const view = fixture("Normal day");
  view.capabilities.device = { available: false, reason: "Machine pairing is off." };
  const laptop = other(view, "mobile");
  laptop.connected = null;
  const { sent } = await open(view, <Machines />);
  await user.click(pick("Build laptop"));
  expect(detail("Build laptop")).toHaveTextContent("Unavailable now. Machine pairing is off. You can still remove trust and then forget this machine.");
  expect(pick("Forget Build laptop")).toHaveAccessibleDescription("Remove trust in Build laptop before you forget it.");
  await user.click(pick("Remove trust in Build laptop"));
  expect(screen.getByRole("dialog")).toHaveTextContent("Build laptop is not told and still lists this one as paired. It is refused when it next tries to connect.");
  expect(screen.getByRole("dialog")).toHaveTextContent("deletes the stored secret of Build laptop from the credential store of this computer. The system may ask you to unlock it.");
  expect(screen.getByRole("dialog")).not.toHaveTextContent("is disconnected");
  await user.click(dialog().getByRole("button", { name: "Remove trust" }));
  expect(sent).toMatchObject([{ action: "revoke", machineId: "mobile", fingerprint: null }]);
  cleanup();

  Object.assign(laptop, { trust: "revoked" });
  const again = await open(view, <Machines />);
  await user.click(pick("Build laptop"));
  expect(detail("Build laptop")).toHaveTextContent("Machine pairing is off. You can still forget this machine.");
  await user.click(pick("Forget Build laptop"));
  expect(screen.getByRole("dialog")).toHaveTextContent("If its stored secret cannot be deleted, Build laptop stays listed without trust, and you can try again.");
  await user.click(dialog().getByRole("button", { name: "Forget machine" }));
  expect(again.sent).toMatchObject([{ action: "forget", machineId: "mobile", fingerprint: null }]);
});

test("accepting the other key ends the sessions here, and without a session it claims none", async () => {
  const user = userEvent.setup();
  const { source, workspace } = await open("Normal day", <Machines />);
  act(() => source.presentOtherKey!("mobile"));
  await user.click(pick("Review the new identity of Build laptop"));
  await user.click(dialog().getByRole("checkbox"));
  await user.click(dialog().getByRole("button", { name: "Accept new identity" }));
  expect(await screen.findByText(/2 working sessions ended\./)).toBeVisible();
  // Heron had no work, so it is not on the list any more.
  expect(workspace().view.agents.filter(item => item.machine === "mobile").map(item => [item.id, item.session])).toEqual([["flint", null]]);
  cleanup();
  await open("Conflicting instructions", <Machines />);
  await user.click(pick("Review the new identity of Render box"));
  expect(screen.getByRole("dialog")).not.toHaveTextContent("Every working session");
});

test("a machine with an open warning that cannot be reached reads as a problem", () => {
  const view = unverified("aaaa-bbbb-cccc", { identityWarning: { fingerprint: "aaaa-bbbb-cccc", attempts: 1, firstAt: 1, lastAt: 1 } });
  expect(connection(other(view, "mobile"))).toMatchObject({ label: "Not connected", tone: "danger",
    detail: "Not reachable now. Working session clocks keep running while it is away." });
  expect(connection(other(unverified(null), "mobile")).tone).toBe("neutral");
});
