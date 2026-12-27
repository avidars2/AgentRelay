// What the page says and sends about other computers of the operator (#64).
import "@testing-library/jest-dom/vitest";
import { act, cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import type { WorkspaceView } from "../../contracts";
import { fixture, seed } from "../../fixtures";
import { textBetween } from "../../preview/chats";
import { apply } from "../../preview/engine";
import { reportOwn, textTier } from "../../preview/own";
import { setConnected } from "../../preview/people";
import { seedTime } from "../../preview/seeds";
import { clockFrom } from "../../shared/format";
import { onOwn, operatorName, ownStatus } from "../../shared/own";
import { WaitingTexts } from "./chats";
import { sections as agents } from "./index";
import { PermissionsPanel } from "../approvals";
import { HistoryView } from "../history";
import { closeSources, open } from "../machines/harness.test-support";
import { MachineDetail, MachineList, SessionList } from "../machines";
import { sections as messages } from "../messages";

afterEach(() => { cleanup(); closeSources(); location.hash = ""; });
const Agents = agents!.Agents!, { Messages } = messages;
const own = "Your own computers", paired = "Paired computers";
const viewWith = (change: (view: WorkspaceView) => void, scenario: typeof own | typeof paired = own) => {
  const view = fixture(scenario);
  change(view);
  return view;
};
const machineOf = (view: WorkspaceView, id: string) => view.machines.find(item => item.id === id)!;
const agentOf = (view: WorkspaceView, id: string) => view.agents.find(item => item.id === id)!;
const dialog = () => within(screen.getByRole("dialog"));

test("each state of the two marks has its own words", () => {
  const at = (here: boolean, there: boolean | null, counts = false, connected = true) =>
    ownStatus({ ...machineOf(fixture(own), "mobile"), connected, own: { here, there, counts, agreed: counts } });
  expect(at(false, false)).toBeNull();
  expect(at(false, null)).toBeNull();
  expect(at(false, true)).toMatchObject({ label: "Marked there only", detail: expect.stringContaining("allows nothing here") });
  expect(at(true, false)).toMatchObject({ label: "Marked here only", detail: expect.stringContaining("nothing has changed") });
  expect(at(true, true)).toMatchObject({ label: "Marked on both", tone: "neutral" });
  expect(at(true, true, true)).toMatchObject({ label: "Your own computer", tone: "ok" });
  expect(at(true, null)!.detail).toContain("older AgentRelay");
  // Not said yet is not older.
  expect(at(true, true, true)!.detail).not.toContain("older AgentRelay");
  expect(ownStatus({ ...machineOf(fixture(own), "mobile"), own: { here: true, there: true, counts: true, agreed: true, tasks: false } })!.detail).toContain("older AgentRelay");
  expect(at(true, null, false, false)!.detail).toContain("not connected");
  // Another key was shown while it is away. The mark stays, and says nothing of a sync or a link.
  for (const there of [null, true]) expect(ownStatus({ ...machineOf(fixture(own), "mobile"), trust: "changed", connected: false,
    own: { here: true, there, counts: false, agreed: true } })).toMatchObject({ label: "Marked here", tone: "warn",
    detail: expect.stringContaining("is not trusted now, so your mark allows nothing") });
  expect(ownStatus({ ...machineOf(fixture(own), "mobile"), trust: "revoked", own: { here: false, there: true, counts: false, agreed: false } })).toBeNull();
});

test("a mark says what a computer that was taken over can do, and sends the approved fingerprint after a tick", async () => {
  const user = userEvent.setup();
  const { sent, workspace } = await open(own, <><MachineList /><MachineDetail machineId="remote" /></>);
  expect(screen.getAllByText("Marked there only").length).toBeGreaterThan(0);
  expect(screen.getAllByText("Your own computer").length).toBeGreaterThan(0);
  await user.click(screen.getByRole("button", { name: "Mark Design PC as my own computer" }));
  const text = screen.getByRole("dialog").textContent!;
  for (const part of ["Whoever takes over Design PC", "as if they were you", "use up turns of your subscription", "They cannot change settings or approve work here",
    "Mark only a computer that you alone control", "2fa9-88c0-5b13", "end approvals that you gave here, up to 100 times a minute", "with tier B at most",
    "An orchestrator on one computer directs the chats on the other in messages, up to the tiers and the role communication limit there. Without such a limit there, a chat is told to ask you before any work.", "Wren stays on this computer", "15 times an hour at most"]) expect(text).toContain(part);
  const confirm = dialog().getByRole("button", { name: "Mark as my own" });
  await user.click(confirm);
  expect(sent).toHaveLength(0);
  await user.click(dialog().getByRole("checkbox"));
  await user.click(confirm);
  expect(sent[0]).toMatchObject({ kind: "device", action: "own", machineId: "remote", fingerprint: "2fa9-88c0-5b13" });
  // Its chat has a session there, so it is an agent here now.
  expect(agentOf(workspace().view, "linden")).toMatchObject({ kind: "remote", primary: false, tier: "B", home: { tier: "B" }, messaging: { available: true } });
  await user.click(screen.getByRole("button", { name: "Remove the mark of Design PC as my own computer" }));
  expect(screen.getByRole("dialog")).toHaveTextContent("Linden");
  await user.click(dialog().getByRole("button", { name: "Remove the mark" }));
  expect(sent[1]).toMatchObject({ kind: "device", action: "disown", machineId: "remote", fingerprint: null });
  // It has no work here, so it is not on the list any more.
  expect(workspace().view.agents.map(item => item.id)).not.toContain("linden");
  expect(machineOf(workspace().view, "remote").own).toEqual({ here: false, there: false, counts: false, agreed: false });
});

test("the mark can be removed while pairing is off, and none can be set", async () => {
  const user = userEvent.setup();
  const locked = { available: false, reason: "The credential store is locked." } as const;
  const { sent } = await open(viewWith(view => { view.capabilities.device = locked; }), <><MachineDetail machineId="mobile" /><MachineDetail machineId="remote" /></>);
  expect(screen.getByRole("button", { name: "Mark Design PC as my own computer" })).toHaveAccessibleDescription(locked.reason);
  await user.click(screen.getByRole("button", { name: "Remove the mark of Build laptop as my own computer" }));
  await user.click(dialog().getByRole("button", { name: "Remove the mark" }));
  expect(sent).toHaveLength(1);
});

test("while this computer has no connection to others the mark is still shown, says what it does now, and can be removed", async () => {
  const user = userEvent.setup();
  const off = { available: false, reason: "Machine pairing is off." } as const;
  const { sent } = await open(viewWith(view => {
    view.capabilities.device = off;
    Object.assign(machineOf(view, "mobile"), { connected: null, own: { here: true, agreed: false, there: null, counts: false } });
  }), <MachineDetail machineId="mobile" />);
  expect(screen.getByText("Marked here")).toBeVisible();
  expect(screen.getByText("This computer has no connection to other machines now, so the wider rights of Build laptop do not work. " +
    "They can come back when AgentRelay starts with --lan, unless you remove the mark or the trust.")).toBeVisible();
  expect(screen.queryByText(/Not marked|somebody else/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Mark Build laptop as my own computer" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Remove trust in Build laptop" }));
  expect(screen.getByRole("dialog")).toHaveTextContent("Your mark for Build laptop as your own computer ends too.");
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Remove the mark of Build laptop as my own computer" }));
  await user.click(dialog().getByRole("button", { name: "Remove the mark" }));
  expect(sent).toMatchObject([{ kind: "device", action: "disown", machineId: "mobile", fingerprint: null }]);
});

test("a chat of an own computer is shown as such, and its home decides about role, end and tier", async () => {
  const user = userEvent.setup();
  location.hash = "";
  await open(own, <Agents />);
  await user.click(screen.getAllByRole("button", { name: /^Heron/ })[0]!);
  const heron = within(screen.getByRole("region", { name: "Details of Heron" }));
  expect(heron.getByText("On your other computer")).toBeVisible();
  expect(heron.getByText(/^It comes from Build laptop\. Its role and its end are decided there/)).toBeVisible();
  expect(heron.getByText(/^It has tier C there\. For tier C here you confirm it here too/)).toBeVisible();
  expect(heron.getByText(/You can write to it from this page/)).toBeVisible();
  await user.click(heron.getByRole("button", { name: "Change role or position" }));
  expect([...dialog().getByLabelText<HTMLSelectElement>(/^Role/).options].map(item => item.text)).toEqual(["Reviewer"]);
  expect(dialog().getByText("The role of this chat comes from Build laptop. Change it there.")).toBeVisible();
  cleanup();
  const view = fixture(own);
  await open(view, <SessionList agents={[agentOf(view, "heron")]} />);
  expect(screen.getByRole("button", { name: "Extend the working session of Heron" })).toHaveAccessibleDescription("This working session comes from Build laptop. Extend it there.");
  expect(screen.getByText(/joined on your other computer/)).toBeVisible();
  cleanup();
  const low = await open(viewWith(next => { agentOf(next, "heron").home!.tier = "B"; }), <PermissionsPanel />);
  await user.click(within(screen.getByRole("group", { name: "Tier of Heron" })).getByRole("button", { name: "Tier C" }));
  expect(dialog().getByText("It has tier B on Build laptop, so it cannot have more here. Raise it there first.")).toBeVisible();
  await user.click(dialog().getByRole("checkbox"));
  await user.click(dialog().getByRole("button", { name: "Set tier C" }));
  expect(low.sent).toHaveLength(0);
});

test("the session form keeps a chat of this computer here only when that is ticked", async () => {
  const user = userEvent.setup();
  const local = (view: WorkspaceView) => { Object.assign(view.clients[0]!, { kind: "client", machine: "studio" }); };
  for (const keep of [false, true]) {
    const { sent } = await open(viewWith(local), <Agents />);
    await user.click(screen.getByRole("button", { name: /^Start a working session for client/ }));
    await user.type(dialog().getByLabelText("Name"), "Maple");
    const box = dialog().getByRole("checkbox", { name: "Keep this chat on this computer only" });
    expect(box).not.toBeChecked();
    expect(dialog().getByText(/^It becomes an agent on Build laptop too/)).toBeVisible();
    if (keep) {
      await user.click(box);
      expect(dialog().getByText(/^No other computer is told of this chat/)).toBeVisible();
    }
    await user.click(dialog().getByRole("button", { name: "Start working session" }));
    expect(sent[0]).toMatchObject({ kind: "grant", name: "Maple" });
    expect((sent[0] as { keepHere?: boolean }).keepHere).toBe(keep || undefined);
    cleanup();
  }
  // No choice for a chat of another computer, nor without one that is paired.
  await open(own, <Agents />);
  await user.click(screen.getByRole("button", { name: /^Start a working session for client/ }));
  expect(dialog().queryByRole("checkbox", { name: /Keep this chat/ })).toBeNull();
  cleanup();
  await open(viewWith(view => { local(view); for (const item of view.machines) if (!item.host) item.trust = "unpaired"; }), <Agents />);
  await user.click(screen.getByRole("button", { name: /^Start a working session for client/ }));
  expect(dialog().queryByRole("checkbox", { name: /Keep this chat/ })).toBeNull();
});

test("a waiting chat of an own computer is not said to need a yes of another operator", async () => {
  const user = userEvent.setup();
  await open(viewWith(view => { view.clients[0]!.machine = "mobile"; }), <Agents />);
  await user.click(screen.getByRole("button", { name: /^Start a working session for client/ }));
  expect(dialog().getByText("Build laptop is your own computer.")).toBeVisible();
  expect(dialog().queryByText("Messages need a yes on both computers.")).toBeNull();
  expect(dialog().queryByText(/You cannot write to it yourself/)).toBeNull();
});

test("how often his texts from there start chains again is a number up to the highest, or no limit with a warning", async () => {
  const user = userEvent.setup();
  const { sent, workspace } = await open(own, <Agents />);
  expect(screen.getByText("Your messages from there let stopped chains go on and wake chats past the limits on wake-ups up to 15 times an hour together")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Change how often" }));
  const field = () => dialog().getByRole("textbox"), save = () => dialog().getByRole("button", { name: "Save" });
  for (const wrong of ["0", "121", "1.5", "x"]) {
    await user.clear(field());
    await user.type(field(), wrong);
    await user.click(save());
  }
  expect(sent).toHaveLength(0);
  await user.click(dialog().getByRole("checkbox", { name: "No limit" }));
  expect(dialog().getByText(/^Without a limit, whoever takes over your other computer can keep the agents.*wake your chats without end/)).toBeVisible();
  await user.click(save());
  expect(sent[0]).toMatchObject({ kind: "own_restarts", perHour: null });
  expect(workspace().view.own!.restarts).toBeNull();
  expect(screen.getByText("Your messages from there let stopped chains go on and wake chats past the limits on wake-ups every time, without a limit")).toBeVisible();
});

test("a text from the other computer and the answer that goes there name it", async () => {
  const change = (view: WorkspaceView) => {
    const text = view.messages.find(item => item.writtenOn)!;
    view.messages = [text, { ...text, id: "m-answer", sender: "iris", writtenOn: undefined, kind: "message", text: "I asked it.", replyTo: text.id,
      to: { kind: "agent", id: "operator" }, deliveries: [{ agent: "operator", state: "delivered", reason: null },
        { agent: "operator@mobile", state: "queued", reason: null }] }] as WorkspaceView["messages"];
  };
  const { workspace } = await open(viewWith(change), <Messages />);
  act(() => workspace().select({ message: workspace().view.messages[0]!.id }));
  const text = screen.getByRole("article", { name: "Human instruction from You, on Build laptop" });
  expect(text).toHaveTextContent("Written on your other computer");
  expect(text).not.toHaveTextContent("You (operator)");
  act(() => workspace().select({ message: "m-answer" }));
  expect(within(screen.getByRole("article", { name: "Message from Iris" })).getByRole("list", { name: "Result for each recipient" }))
    .toHaveTextContent("You, on Build laptop");
  cleanup();
  await open(own, <HistoryView />);
  expect((await screen.findByText("Heron has the list of the zoom levels. Ask it for that.")).closest("li")).toHaveTextContent("You on Build laptop");
});

test("limits of the other computer are listed, and removing one here says that text still passes", async () => {
  const user = userEvent.setup();
  await open(viewWith(view => { view.own!.routes.push({ machine: "mobile", from: "builder", to: "orchestrator", tier: "B" }); }), <PermissionsPanel />);
  expect(screen.getByText("Build laptop: reviewer to builder, tier B")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Remove the limit from builder to orchestrator" }));
  expect(dialog().getByText(/^Build laptop has a limit of its own for this direction, tier B\. It still lets messages pass/)).toBeVisible();
});

test("a stricter limit of the other computer is named when one here is raised or added", async () => {
  const user = userEvent.setup();
  const there = (from: "builder" | "reviewer", to: "orchestrator" | "builder", tier: "A" | "B" | "C") =>
    viewWith(view => { view.own!.routes = [{ machine: "mobile", from, to, tier }]; });
  // Raised here from B to C.
  const raise = async (tier: "A" | "B" | "C") => {
    await open(there("builder", "orchestrator", tier), <PermissionsPanel />);
    await user.click(within(screen.getByRole("group", { name: "Limit from builder to orchestrator" })).getByRole("button", { name: "Tier C" }));
    return screen.getByRole("dialog").textContent!;
  };
  expect(await raise("A")).toMatch(/Build laptop has a stricter limit for this direction, tier A\. .*the stricter one counts, so none pass until you change it there/);
  cleanup();
  expect(await raise("B")).toMatch(/Build laptop has a stricter limit for this direction, tier B\. .*so they pass with tier B until/);
  cleanup();
  expect(await raise("C")).not.toContain("stricter limit");
  cleanup();
  // Added here with B.
  await open(there("reviewer", "builder", "A"), <PermissionsPanel />);
  await user.selectOptions(screen.getByLabelText("From role"), "reviewer");
  await user.selectOptions(screen.getByLabelText("To role"), "builder");
  await user.selectOptions(screen.getByLabelText("Limit"), "B");
  await user.click(screen.getByRole("button", { name: "Add limit" }));
  expect(screen.getByRole("dialog")).toHaveTextContent("Build laptop has a stricter limit for this direction, tier A.");
});

test("no name of an agent looks like the operator, also not one from before that rule", async () => {
  const names = ["you", "you, on Build laptop"];
  const state = seed(own);
  for (const name of names) {
    const { outcome } = apply(state, { kind: "grant", operationId: "x", expectedVersion: 1, policyVersion: state.view.policyVersion, clientId: state.view.clients[0]!.id,
      name, role: "builder", tier: "B", confirmed: false, durationMs: 7_200_000 } as never);
    expect(outcome).toMatchObject({ status: "denied", message: operatorName });
    const old = (view: WorkspaceView) => {
      agentOf(view, "heron").name = name;
      const text = view.messages.find(item => item.writtenOn)!;
      view.messages = [{ ...text, id: "m-his", text: "Of him" }, { ...text, id: "m-old", sender: "heron", writtenOn: undefined, kind: "message", text: "Of an agent" }]
        .map(item => ({ ...item, deliveries: [{ agent: "iris", state: "queued", reason: null }] })) as WorkspaceView["messages"];
    };
    const { workspace } = await open(viewWith(old), <Agents />);
    act(() => workspace().select({ agent: "iris" }));
    const waiting = within(screen.getByRole("list", { name: "Messages that wait for Iris" }));
    expect(waiting.getByText("Of him").closest("li")).toHaveTextContent(/^From you, on Build laptop,/);
    expect(waiting.getByText("Of an agent").closest("li")).toHaveTextContent(`From Agent “${name}”,`);
    cleanup();
    const page = await open(viewWith(old), <Messages />);
    act(() => page.workspace().select({ message: "m-old" }));
    expect(screen.getByRole("article", { name: `Message from Agent “${name}”` })).toBeVisible();
    expect(page.workspace().nameOf("heron")).toBe(`Agent “${name}”`);
    cleanup();
  }
});

test("whose computer a chat is on follows the mark, for agents and waiting chats alike", () => {
  const view = viewWith(next => { next.clients[0]!.machine = "mobile"; Object.assign(next.clients[0]!, { kind: "remote" }); });
  const heron = agentOf(view, "heron"), client = view.clients[0]!, machine = machineOf(view, "mobile");
  const both = () => [onOwn(view, heron), onOwn(view, client)];
  expect(both()).toEqual([true, true]);
  // Started by hand, and it has ended, so he cannot write to it now.
  delete heron.home;
  heron.messaging = { available: false, reason: "Its working session has ended." };
  expect(both()).toEqual([true, true]);
  // Not connected, and both marks were seen before that.
  Object.assign(machine, { connected: false, own: { here: true, there: null, counts: false, agreed: true } });
  expect(both()).toEqual([true, true]);
  // Marked here only, connected or not, or there only.
  for (const connected of [true, false]) {
    Object.assign(machine, { connected, own: { here: true, there: connected ? false : null, counts: false, agreed: false } });
    expect(both()).toEqual([false, false]);
  }
  machine.own = { here: false, there: true, counts: false, agreed: false };
  expect(both()).toEqual([false, false]);
});

test("the preview gives and takes with the marks what the service does", () => {
  let state = seed(own);
  const act = (body: object) => {
    const done = apply(state, { operationId: crypto.randomUUID(), expectedVersion: state.view.version, policyVersion: state.view.policyVersion, ...body } as never);
    state = done.state;
    return done.outcome.status;
  };
  // A text between chats of two other computers follows no limit of one of them.
  const [heron, flint] = ["heron", "flint"].map(id => agentOf(state.view, id));
  expect(textTier(state.view, heron!, { ...flint!, kind: "remote", machine: "remote" })).toBeNull();
  // Nor does one from there reach a chat that is kept here, whatever the limits.
  state.view.routes.push({ from: "reviewer", to: "reviewer", tier: "B" });
  const before = state.view.messages.length;
  textBetween(state, "heron", "wren");
  expect(state.view.messages).toHaveLength(before);
  agentOf(state.view, "wren").keptHere = undefined;
  textBetween(state, "heron", "wren");
  expect(state.view.messages).toHaveLength(before + 1);
  // Nothing comes from a computer that is not connected, until it is.
  setConnected(state, "remote", false);
  expect(act({ kind: "device", machineId: "remote", action: "own", fingerprint: machineOf(state.view, "remote").fingerprint })).toBe("confirmed");
  expect(agentOf(state.view, "linden")).toBeUndefined();
  expect(machineOf(state.view, "remote").own).toEqual({ here: true, there: null, counts: false, agreed: false });
  setConnected(state, "remote", true);
  reportOwn(state);
  expect(agentOf(state.view, "linden")).toMatchObject({ home: { tier: "B" } });
  setConnected(state, "remote", false);
  reportOwn(state);
  expect(machineOf(state.view, "remote").own).toEqual({ here: true, there: null, counts: false, agreed: true });
  // Its limits go with the mark.
  expect(state.view.own!.routes).toHaveLength(1);
  expect(act({ kind: "device", machineId: "mobile", action: "disown", fingerprint: null })).toBe("confirmed");
  expect(state.view.own!.routes).toEqual([]);
});

test("the preview refuses what the service refuses", () => {
  const state = seed(own);
  const code = (body: object) => {
    const { outcome } = apply(state, { operationId: "x", expectedVersion: 1, policyVersion: state.view.policyVersion, ...body } as never);
    return outcome.status === "denied" ? outcome.code : outcome.status;
  };
  expect(code({ kind: "device", machineId: "remote", action: "own", fingerprint: null })).toBe("confirmation_required");
  expect(code({ kind: "device", machineId: "remote", action: "own", fingerprint: "0" })).toBe("conflict");
  expect(code({ kind: "device", machineId: "mobile", action: "own", fingerprint: machineOf(state.view, "mobile").fingerprint })).toBe("unavailable");
  expect(code({ kind: "session", agentId: "heron", durationMs: 7_200_000, confirmed: false })).toBe("forbidden");
  expect(code({ kind: "role", agentId: "heron", role: "builder", primary: false })).toBe("forbidden");
  // The limit of the laptop counts only for text that crosses to it or from it.
  const [heron, flint, wren] = ["heron", "flint", "wren"].map(id => agentOf(state.view, id));
  expect([textTier(state.view, heron!, flint!), textTier(state.view, wren!, flint!)]).toEqual(["B", null]);
});

test("the revoke of a chat of a computer that is marked here only promises no return", async () => {
  const user = userEvent.setup();
  const view = viewWith(next => {
    delete agentOf(next, "heron").home;
    Object.assign(machineOf(next, "mobile"), { connected: false, own: { here: true, there: null, counts: false, agreed: false } });
  });
  await open(view, <SessionList agents={[agentOf(view, "heron")]} />);
  await user.click(screen.getByRole("button", { name: "Revoke the working session of Heron" }));
  expect(screen.getByRole("dialog")).toHaveTextContent("Heron loses access now");
  expect(screen.getByRole("dialog")).not.toHaveTextContent("it is an agent here again");
});

test("limits offered with a session for a chat of an own computer do not ask for a second one there", async () => {
  const user = userEvent.setup();
  await open(viewWith(view => { Object.assign(view.clients[0]!, { kind: "remote", machine: "mobile" }); }), <Agents />);
  await user.click(screen.getByRole("button", { name: /^Start a working session for client/ }));
  await user.click(dialog().getByRole("checkbox", { name: "Reviewers" }));
  expect(dialog().getByText("These limits are enough for messages between Build laptop and this computer.")).toBeVisible();
  expect(dialog().queryByText(/has to add them/)).toBeNull();
});

test("of two computers with one name, only the own one needs no second limit", async () => {
  const user = userEvent.setup();
  await open(viewWith(view => {
    Object.assign(view.clients[0]!, { kind: "remote", machine: "remote" });
    machineOf(view, "remote").name = machineOf(view, "mobile").name;
  }), <Agents />);
  await user.click(screen.getByRole("button", { name: /^Start a working session for client/ }));
  await user.click(dialog().getByRole("checkbox", { name: "Reviewers" }));
  expect(dialog().getByText("These limits count on this computer only.")).toBeVisible();
  expect(dialog().queryByText(/^These limits are enough/)).toBeNull();
});

test("a chat that was kept before starts with the tick, and the page says so in both cases", async () => {
  const user = userEvent.setup();
  const before = (view: WorkspaceView) => { Object.assign(view.clients[0]!, { kind: "client", machine: "studio", keptBefore: true }); };
  for (const untick of [false, true]) {
    // Also when no other computer is paired now.
    const { sent } = await open(viewWith(view => { before(view); if (untick) for (const item of view.machines) if (!item.host) item.trust = "unpaired"; }), <Agents />);
    await user.click(screen.getByRole("button", { name: /^Start a working session for client/ }));
    await user.type(dialog().getByLabelText("Name"), "Maple");
    const box = dialog().getByRole("checkbox", { name: "Keep this chat on this computer only" });
    expect(box).toBeChecked();
    expect(dialog().getByText(/^It is ticked because you kept this chat/)).toBeVisible();
    if (untick) {
      await user.click(box);
      expect(dialog().getByText(/Without the tick the new working session is not kept/)).toBeVisible();
    }
    await user.click(dialog().getByRole("button", { name: "Start working session" }));
    expect(sent[0]).toMatchObject({ kind: "grant", keepHere: !untick });
    cleanup();
  }
});

test("the start of a chat that was paused before says that the pause ends", async () => {
  const user = userEvent.setup();
  for (const paused of [true, false]) {
    await open(viewWith(view => { if (paused) view.clients[0]!.pausedBefore = true; }), <Agents />);
    await user.click(screen.getByRole("button", { name: /^Start a working session for client/ }));
    expect(dialog().queryAllByText("You had paused this chat before. The pause ends with this start.")).toHaveLength(paused ? 1 : 0);
    cleanup();
  }
});

test("a kept chat that is revoked is asked about with the tick again", async () => {
  const user = userEvent.setup();
  let state = seed(own);
  const view = () => state.view;
  const act = (body: object) => {
    const done = apply(state, { ...body, operationId: crypto.randomUUID(), expectedVersion: view().version, policyVersion: view().policyVersion } as never);
    state = done.state;
    return done.outcome;
  };
  act({ kind: "revoke", agentId: "wren" });
  const client = view().clients.find(item => item.id.startsWith("client-wren"))!;
  expect(client.keptBefore).toBe(true);
  // Without a word about it the last choice goes on.
  act({ kind: "grant", clientId: client.id, name: "Wren", role: "reviewer", tier: "B", confirmed: false, durationMs: 7_200_000 });
  expect(view().agents.find(item => item.session && item.name === "Wren")).toMatchObject({ keptHere: true });
  expect(act({ kind: "grant", clientId: view().clients[0]!.id, name: "The Operator", role: "builder", tier: "B", confirmed: false, durationMs: 7_200_000 }))
    .toMatchObject({ status: "denied", message: operatorName });
  await open(fixture(own), <Agents />);
  await user.click(screen.getAllByRole("button", { name: /^Start a working session for client/ })[0]!);
  await user.type(dialog().getByLabelText("Name"), "Operator");
  expect(dialog().getByText(operatorName)).toBeVisible();
  expect(dialog().getByRole("button", { name: "Start working session" })).toHaveAttribute("aria-disabled", "true");
});

test("the revoke of a chat of an own computer says that a new session there brings it back", async () => {
  const user = userEvent.setup();
  // Also for a session that he started here himself.
  for (const byHand of [false, true]) {
    const view = viewWith(next => {
      const heron = agentOf(next, "heron");
      if (!byHand) return;
      delete heron.home;
      heron.session!.expires = next.now - 1;
      heron.messaging = { available: false, reason: "Its working session has ended." };
    });
    await open(view, <SessionList agents={[agentOf(view, "heron")]} />);
    await user.click(screen.getByRole("button", { name: "Revoke the working session of Heron" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("When you start a new working session for it on Build laptop, it is an agent here again.");
    cleanup();
  }
});

test("one that he wrote on his other computer says why it wakes nobody at a limit, and his own from this page does not", async () => {
  const why = "It had 30 wake-ups in the last hour, which is its wake limit.";
  const at = seedTime + 60_000 * 20;
  const spent = `Your messages from your other computers have lifted limits here as often as you allow in one hour, and that is 15. The next one can at ${clockFrom(at)}.`;
  for (const full of [true, false]) {
    const change = (view: WorkspaceView) => {
      view.own!.roomAt = full ? at : null;
      view.agents.find(item => item.id === "iris")!.reach = { way: "on request", reason: why, yours: { way: "wakes", reason: null } };
      const text = view.messages.find(item => item.writtenOn)!;
      view.messages = [{ ...text, deliveries: [{ agent: "iris", state: "queued", reason: null }] },
        { ...text, id: "m-here", writtenOn: undefined, text: "From here", deliveries: [{ agent: "iris", state: "queued", reason: null }] }];
    };
    const { workspace } = await open(viewWith(change), <Messages />);
    act(() => workspace().select({ message: workspace().view.messages[0]!.id }));
    const [there, here] = [screen.getByRole("article", { name: "Human instruction from You, on Build laptop" }), screen.getByRole("article", { name: /^Human instruction from You(?!, on)/ })];
    if (full) expect(there).toHaveTextContent(`Your message wakes nobody now: ${why} ${spent}`);
    else expect(there).not.toHaveTextContent("wakes nobody");
    expect(here).not.toHaveTextContent("wakes nobody");
    cleanup();
    await open(viewWith(change), <Agents />);
    expect(screen.queryAllByText(/^That is used up now\. The next one can at/)).toHaveLength(full ? 1 : 0);
    const user = userEvent.setup();
    await user.click(screen.getAllByRole("button", { name: /^Iris/ })[0]!);
    const details = within(screen.getByRole("region", { name: "Details of Iris" }));
    expect(details.getByText(`Not woken for messages of agents: ${why} ${full ? `Your own message from this page still wakes it. ${spent}` : "Your own message still wakes it."}`)).toBeVisible();
    expect(details.queryAllByText(`Your message wakes nobody now: ${why} ${spent}`)).toHaveLength(full ? 1 : 0);
    cleanup();
  }
});

test("what holds his message back whatever the limits are comes before the used-up number, on both pages", async () => {
  const limit = "It had 30 wake-ups in the last hour, which is its wake limit.";
  const paused = "Waking is turned off for this agent.";
  const at = seedTime + 60_000 * 20;
  for (const [blocked, full] of [[true, false], [false, true], [true, true]]) {
    const change = (view: WorkspaceView) => {
      view.own!.roomAt = full ? at : null;
      agentOf(view, "iris").reach = { way: "on request", reason: limit, yours: blocked ? { way: "on request", reason: paused } : { way: "wakes", reason: null } };
      view.messages = [{ ...view.messages.find(item => item.writtenOn)!, deliveries: [{ agent: "iris", state: "queued", reason: null }] }];
    };
    const { workspace } = await open(viewWith(change), <Messages />);
    act(() => workspace().select({ message: workspace().view.messages[0]!.id }));
    const message = screen.getByRole("article", { name: "Human instruction from You, on Build laptop" });
    const check = (element: HTMLElement) => {
      if (blocked) {
        expect(element).toHaveTextContent(`Your message wakes nobody now: ${paused}`);
        expect(element).not.toHaveTextContent("The next one can at");
      } else expect(element).toHaveTextContent(`The next one can at ${clockFrom(at)}.`);
    };
    check(message);
    cleanup();
    const view = viewWith(change);
    await open(view, <WaitingTexts agent={agentOf(view, "iris")} />);
    check(document.body);
    cleanup();
  }
});

test("a message that had its wake names no time for the next one, on both pages", async () => {
  const limit = "It had 30 wake-ups in the last hour, which is its wake limit.";
  const used = `Your message wakes nobody now: ${limit} It has woken this chat already, and a message passes a limit only once.`;
  for (const at of [null, seedTime + 60_000 * 20]) {
    const change = (view: WorkspaceView) => {
      view.own!.roomAt = at;
      agentOf(view, "iris").reach = { way: "on request", reason: limit, yours: { way: "wakes", reason: null } };
      view.messages = [{ ...view.messages.find(item => item.writtenOn)!, hadWake: true, deliveries: [{ agent: "iris", state: "queued", reason: null }] }];
    };
    const { workspace } = await open(viewWith(change), <Messages />);
    act(() => workspace().select({ message: workspace().view.messages[0]!.id }));
    const message = screen.getByRole("article", { name: "Human instruction from You, on Build laptop" });
    expect(message).toHaveTextContent(used);
    expect(message).not.toHaveTextContent("The next one can at");
    cleanup();
    const view = viewWith(change);
    await open(view, <WaitingTexts agent={agentOf(view, "iris")} />);
    expect(document.body).toHaveTextContent(used);
    expect(document.body).not.toHaveTextContent("The next one can at");
    cleanup();
  }
});

test("the reason is there also when his message is not among those that the page holds", async () => {
  const limit = "It had 30 wake-ups in the last hour, which is its wake limit.";
  const at = seedTime + 60_000 * 20;
  for (const fromOwn of [undefined, 1]) {
    const view = viewWith(next => {
      next.own!.roomAt = at;
      Object.assign(agentOf(next, "iris"), { reach: { way: "on request", reason: limit, yours: { way: "wakes", reason: null } }, textsWaiting: 3, textsFromOwn: fromOwn });
      next.messages = [];
    });
    await open(view, <WaitingTexts agent={agentOf(view, "iris")} />);
    expect(screen.queryAllByText(/^Your message wakes nobody now: .* The next one can at/)).toHaveLength(fromOwn ?? 0);
    cleanup();
  }
});
