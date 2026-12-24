import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { Agent, Capability, WorkspaceView } from "../../contracts";
import { OverlayRoot } from "../../components/overlay";
import { fixture } from "../../fixtures";
import { previewSource } from "../../preview/source";
import { WorkspaceProvider } from "../../shared/workspace";
import { setups } from "./add-agent";
import { sections as messageSections } from "../messages";
import { barrier } from "../messages/model";
import { AgentChats, sections } from "./index";
import { wakeLines, wholeNumber } from "./reach";

const Agents = sections!.Agents!;
afterEach(cleanup);

function show(change: (view: WorkspaceView) => void = () => {}, Section = Agents) {
  location.hash = Section === Agents ? "#/A/agents" : "#/A/messages";
  const source = previewSource("Joined chats");
  const view = fixture("Joined chats");
  change(view);
  const submit = vi.spyOn(source, "submit").mockResolvedValue({ status: "confirmed", duplicate: false, version: 2, summary: "Done." });
  const page = (now: WorkspaceView) => <WorkspaceProvider source={source} view={now} connection={{ state: "online" }}>
    <OverlayRoot><main id="content" tabIndex={-1}><Section /></main></OverlayRoot></WorkspaceProvider>;
  const { rerender } = render(page(view));
  return { user: userEvent.setup(), submit, view,
    // The service sends a newer view, for example after an action in another tab.
    later(next: (view: WorkspaceView) => void) {
      const newer = structuredClone(view);
      newer.version++;
      next(newer);
      rerender(page(newer));
    } };
}
const details = (name: string) => within(screen.getByRole("region", { name: `Details of ${name}` }));
const off: Capability = { available: false, reason: "Not here." };

test("what a client says about itself is always worded as its claim", () => {
  show();
  const clients = screen.getByRole("region", { name: "Clients without a working session" });
  expect(clients).toHaveTextContent("Says it is Antigravity 1.6.4");
  expect(clients).toHaveTextContent("Says it works in /work/map-tools");
  expect(details("Iris").getByText("Says it is Claude Code 2.1.357")).toBeVisible();
});

test("a client that said nothing, and a folder that was not said, are unknown", () => {
  show(view => {
    view.clients[0]!.claims = null;
    Object.assign(view.agents[0]!.claims!, { version: null, folder: null, client: "other" });
  });
  expect(screen.getByText("It said nothing about itself")).toBeVisible();
  expect(details("Iris").getByText("Says it is another client")).toBeVisible();
  expect(details("Iris").getByText("Folder not said")).toBeVisible();
});

test("each way that text can take is named, with its limits", () => {
  for (const [way, wake, note] of [["wakes", "codex", /as if you had typed it/],
    ["wakes while it listens", "listen", /only while the chat keeps listening\. A restart of the chat ends that/],
    ["at the next turn", "none", /next turn starts/], ["listens", "none", /keeps a turn open/]] as const) {
    show(view => {
      view.agents[0]!.reach = { way, reason: null };
      view.agents[0]!.claims!.wake = wake;
    });
    const row = details("Iris").getByText("How text reaches it").parentElement!;
    expect(row).toHaveTextContent(new RegExp(way, "i"));
    expect(row).toHaveTextContent(note);
    cleanup();
  }
});

test("a service that reports none of this leaves the page as it was", () => {
  show(view => {
    delete view.waking;
    delete view.chains;
    for (const item of [...view.agents, ...view.clients]) for (const key of ["claims", "reach", "wake", "wakes", "textsWaiting"]) {
      delete (item as Record<string, unknown>)[key];
    }
  });
  expect(screen.queryByRole("region", { name: "Waking and chains" })).toBeNull();
  expect(details("Iris").getByText("Way not reported")).toBeVisible();
  expect(details("Iris").queryByText("Waking")).toBeNull();
  expect(screen.queryByText(/Says it/)).toBeNull();
});

test("a new session sends the choice about waking only to a service that can wake", async () => {
  const start = async (change?: (view: WorkspaceView) => void) => {
    const { user, submit } = show(change);
    await user.click(screen.getByRole("button", { name: /^Start a working session for client/ }));
    const dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByLabelText("Name"), "Juniper");
    return { user, submit, dialog, go: () => user.click(dialog.getByRole("button", { name: "Start working session" })) };
  };
  const able = await start();
  const limit = able.dialog.getByLabelText(/Most wakes in one hour/);
  await able.user.clear(limit);
  await able.user.type(limit, "none");
  await able.go();
  expect(able.submit).not.toHaveBeenCalled();
  await able.user.clear(limit);
  await able.user.type(limit, "7");
  await able.go();
  expect(able.submit.mock.calls[0]![0]).toMatchObject({ kind: "grant", wake: { enabled: true, perHour: 7 } });
  cleanup();

  const unable = await start(view => { view.capabilities.wake = off; });
  expect(unable.dialog.queryByLabelText(/Most wakes/)).toBeNull();
  await unable.go();
  expect(unable.submit.mock.calls[0]![0]).not.toHaveProperty("wake");
});

test("texts that wait are listed with sender and age, and those that the view leaves out are counted", async () => {
  const { user } = show(view => { view.agents.find(agent => agent.id === "sable")!.textsWaiting = 3; });
  await user.click(screen.getAllByRole("button", { name: /^Sable/ })[0]!);
  const list = within(details("Sable").getByRole("list", { name: "Texts that wait for Sable" }));
  expect(list.getByText("From Iris, 12 min ago")).toBeVisible();
  expect(list.getByText("2 more texts wait")).toBeVisible();
  expect(details("Sable").getByText("2 texts of other agents failed, because it did not read them within two hours")).toBeVisible();
});

test("the steps say what AgentRelay does not do, for every client", async () => {
  const { user } = show();
  await user.click(screen.getByRole("button", { name: "Add an agent" }));
  const dialog = within(screen.getByRole("dialog", { name: "Add an agent" }));
  expect(dialog.getByText("AgentRelay starts no chat by itself.")).toBeVisible();
  expect(dialog.getByText(/Nobody has tried these steps in the VS Code panel/).parentElement)
    .toHaveTextContent(/Waking was tried with simulated clients only\..*with a test kit, not with this plugin and this service\./);
  expect(dialog.getByRole("list", { name: "Once on this computer, Claude Code" })).toHaveTextContent(/Use this or the plugin, not both/);
  await user.click(dialog.getByRole("button", { name: "Copy: Plugin for one folder" }));
  expect(await navigator.clipboard.readText()).toBe('node "<checkout>/plugins/install.mjs" --out "<folder>/.claude/skills/agentrelay"');
  for (const [name, limit] of [["Claude Code", /plugin wakes a Claude Code chat/],
    ["Codex", /codex queue.*You set up nothing.*as if you had typed it.*should not call listen/],
    ["Antigravity", /only while it keeps listening.*never starts a shared Antigravity server/]] as const) {
    await user.click(dialog.getByRole("radio", { name }));
    expect(dialog.getByRole("list", { name: `Limits of ${name}` })).toHaveTextContent(limit);
    expect(dialog.getByRole("list", { name: `Good to know, ${name}` })).toHaveTextContent(/“Add limit” once for each direction/);
    expect(dialog.getByRole("list", { name: `Good to know, ${name}` })).toHaveTextContent(/Never allow join, send, reply, task_create or task_update for good/);
  }
  expect(dialog.getAllByRole("heading", { level: 3 }).map(item => item.textContent))
    .toEqual(["Once on this computer", "For each chat", "Good to know"]);
  expect(within(dialog.getByRole("list", { name: "For each chat, Antigravity" })).getByRole("button", { name: "Copy: Join line" })).toBeVisible();
  await user.click(dialog.getByRole("button", { name: "Copy: For one folder" }));
  const copied = JSON.parse(await navigator.clipboard.readText());
  expect(copied.mcpServers.agentrelay).toMatchObject({ timeoutSeconds: -1, tools: { listen: { background: "always" } } });
});

test("no text to copy holds a path of a home folder or a key", () => {
  const all = JSON.stringify(setups);
  expect(all).not.toMatch(/\/Users\/|\/home\/|token|secret|password/i);
});

test("wakes are one line for each day and route, newest first", () => {
  expect(wakeLines([{ day: "2026-12-23", route: "codex", outcome: "read", count: 1 },
    { day: "2026-12-24", route: "codex", outcome: "read", count: 2 },
    { day: "2026-12-24", route: "codex", outcome: "asked", count: 1 },
    { day: "2026-12-24", route: "codex", outcome: "refused", count: 4 }, { day: "2026-12-22", route: "codex", outcome: "refused", count: 1 }]))
    // A refused one never left, so it is no wake.
    .toMatchObject([{ total: "3 wakes", detail: "2 read, 1 not read yet, 4 refused" }, { total: "1 wake" }, { total: "No wake", detail: "1 refused" }]);
  expect(["5", " 5 ", "0", "-1", "1.5", "", "x"].map(wholeNumber)).toEqual([5, 5, null, null, null, null, null]);
});

const row = (limit: "chain" | "perAgent", id = "iris", at = 0) =>
  ({ at, sender: "sable", to: { kind: "agent" as const, id }, replyTo: null, limit });
const openText = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(screen.getByRole("button", { name }));
  return within(screen.getByRole("dialog"));
};

test("markup in a waiting text and in a folder stays text, and turned characters show as escapes", async () => {
  const markup = '<img src=x onerror="alert(1)"><b>bold</b>';
  const { user } = show(view => {
    view.messages.find(item => item.text.startsWith("Good. Which"))!.text = markup;
    Object.assign(view.clients[0]!.claims!, { folder: `/work/${markup}\u202egnp.exe`, version: "1\u200b2" });
  });
  await user.click(screen.getAllByRole("button", { name: /^Sable/ })[0]!);
  expect(details("Sable").getByText(markup)).toBeVisible();
  const clients = screen.getByRole("region", { name: "Clients without a working session" });
  expect(clients).toHaveTextContent(`/work/${markup}\\u202egnp.exe`);
  expect(clients).toHaveTextContent("Antigravity 1\\u200b2");
  expect(document.querySelector("img, b")).toBeNull();
});

test("the grant dialog names the claims of the client, and says when nothing can wake it", async () => {
  const { user } = show(view => { view.clients[0]!.claims!.wake = "none"; });
  const dialog = await openText(user, screen.getByRole("button", { name: /^Start a working session for client/ }).getAttribute("aria-label")!);
  expect(dialog.getByText("Says it is Antigravity 1.6.4")).toBeVisible();
  expect(dialog.getByText(/^Its connector says that nothing can wake it now/)).toBeVisible();
});

test("a choice about waking is never dropped without a word", async () => {
  const { user, submit, later } = show();
  const dialog = await openText(user, screen.getByRole("button", { name: /^Start a working session for client/ }).getAttribute("aria-label")!);
  await user.type(dialog.getByLabelText("Name"), "Juniper");
  await user.click(dialog.getByRole("checkbox"));
  later(view => { view.capabilities.wake = off; });
  await user.click(dialog.getByRole("button", { name: "Start working session" }));
  expect(submit.mock.calls[0]![0]).toMatchObject({ kind: "grant", wake: { enabled: false, perHour: 30 } });
  cleanup();

  const other = show(view => { view.capabilities.wake = off; });
  const second = await openText(other.user, screen.getByRole("button", { name: /^Start a working session for client/ }).getAttribute("aria-label")!);
  await other.user.type(second.getByLabelText("Name"), "Juniper");
  other.later(view => { view.capabilities.wake = { available: true }; });
  expect(second.getByText(/you have not\s+chosen whether it may be/)).toBeVisible();
  await other.user.click(second.getByRole("button", { name: "Start working session" }));
  expect(other.submit).not.toHaveBeenCalled();
});

test("turning waking off for one agent needs no number and is never called stale", async () => {
  const { user, submit, later } = show();
  const dialog = await openText(user, "Change waking");
  await user.clear(dialog.getByLabelText(/Most wakes in one hour/));
  later(view => { view.policyVersion++; });
  expect(dialog.getByText(/refuses an action on the older state/)).toBeVisible();
  await user.click(dialog.getByRole("checkbox"));
  expect(dialog.queryByText(/refuses an action on the older state/)).toBeNull();
  expect(dialog.queryByLabelText(/Most wakes/)).toBeNull();
  await user.click(dialog.getByRole("button", { name: "Save waking" }));
  expect(submit.mock.calls[0]![0]).toMatchObject({ kind: "wake", agentId: "iris", enabled: false, perHour: 30 });
});

test("turning waking off for all stays off when somebody else was faster", async () => {
  const { user, submit, later } = show();
  const dialog = await openText(user, "Turn waking off for all");
  later(view => { view.waking!.enabled = false; view.policyVersion++; });
  expect(dialog.getByRole("heading", { name: "Turn waking off for all" })).toBeVisible();
  expect(dialog.queryByText(/older state/)).toBeNull();
  await user.click(dialog.getByRole("button", { name: "Turn waking off" }));
  expect(submit.mock.calls[0]![0]).toMatchObject({ kind: "wake_all", enabled: false });
});

test("the controls for waking say why they are unavailable", async () => {
  const { user } = show(view => { view.capabilities.wake = view.capabilities.wake_all = off; });
  for (const name of ["Change waking", "Turn waking off for all"]) {
    const button = screen.getByRole("button", { name });
    expect(button).toHaveAccessibleDescription("Not here.");
    await user.click(button);
    expect(screen.queryByRole("dialog")).toBeNull();
  }
  const dialog = await openText(user, "Add an agent");
  expect(dialog.getByText("Waking is not available here now. Not here.")).toBeVisible();
  await user.click(dialog.getByRole("radio", { name: "Antigravity" }));
  expect(dialog.getByText("Waking is not available here now. Not here.")).toBeVisible();
});

test("a copy that the browser refused is not called copied", async () => {
  const { user } = show();
  const dialog = await openText(user, "Add an agent");
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(Error("no"));
  await user.click(dialog.getByRole("button", { name: "Copy: Build" }));
  expect(dialog.getByText(/did not allow copying/)).toBeVisible();
  expect(dialog.queryByText("Copied.")).toBeNull();
});

test("stopped texts say which limit it was, and one button lets them go on", async () => {
  const { user, submit, later } = show(view => { view.chains!.ended = [row("chain"), row("perAgent"), row("perAgent", "operator")]; });
  const panel = within(screen.getByRole("region", { name: "Waking and chains" }));
  expect(panel.getAllByRole("listitem").map(item => item.textContent)).toEqual([
    expect.stringMatching(/^A text from Sable to Iris .* limit of 10 texts in a row\./),
    expect.stringMatching(/^A text from Sable to Iris .* wrote 30 texts to agents since/),
    expect.stringMatching(/^A text from Sable to you .* wrote 30 texts to you since/)]);
  expect(panel.getByText("30 texts to agents, and as many to you, until you take part again")).toBeVisible();
  const dialog = await openText(user, "Let them go on");
  expect(dialog.queryByText(/older state/)).toBeNull();
  await user.click(dialog.getByRole("button", { name: "Let them go on" }));
  expect(submit.mock.calls[0]![0]).toMatchObject({ kind: "chain_resume", policyVersion: 9 });
  const again = await openText(user, "Let them go on");
  later(view => { view.policyVersion++; });
  expect(again.getByText(/older state/)).toBeVisible();
});

test("full copies are no ended chain, and have no button", () => {
  show(view => { view.chains!.copiesFull = [row("chain", "rowan")]; });
  expect(screen.getByText("Too many unread copies wait for Iris.").parentElement)
    .toHaveTextContent("These agents can write only to Iris until Iris reads some, or until the copies are two hours old.");
  expect(screen.getByText("Too many unread copies wait for Iris.").parentElement).toHaveTextContent("“Let them go on” does not change this.");
  expect(screen.queryByRole("button", { name: "Let them go on" })).toBeNull();
});

test("many stopped texts take little room", () => {
  show(view => { view.chains!.ended = Array.from({ length: 12 }, () => row("chain")); });
  expect(screen.getByText("8 more").closest("details")).not.toHaveAttribute("open");
});

test("Messages names stopped texts too", () => {
  show(view => { view.chains!.ended = [row("chain")]; }, messageSections!.Messages!);
  expect(screen.getByText(/^A text from Sable to Iris was refused/)).toBeVisible();
});

test("the overview lists each chat with what waits, what failed and why nothing wakes it", () => {
  show(() => {}, AgentChats);
  const chat = (name: string) => screen.getAllByRole("listitem").find(item => item.textContent!.startsWith(name));
  expect(chat("Iris")).toHaveTextContent("Wakes");
  expect(chat("Sable")).toHaveTextContent("1 text waits, the oldest from 12 min ago");
  expect(chat("Sable")).toHaveTextContent("2 texts of other agents failed");
  expect(chat("Sable")).toHaveTextContent("This chat did not read its last two wakes.");
  expect(chat("Flint")).toHaveTextContent("It had 2 wakes in the last hour, which is its limit.");
  expect(chat("Moss")).toHaveTextContent("Another agent names the same Codex chat, so neither is woken");
});

test("the detail says why a chat cannot be woken, also without a reported way", async () => {
  const { user } = show(view => { for (const agent of view.agents) if (agent.id !== "sable") delete agent.reach; });
  await user.click(screen.getAllByRole("button", { name: /^Sable/ })[0]!);
  expect(details("Sable").getByText(/^Cannot be woken: This chat did not read its last two wakes\./)).toBeVisible();
  await user.click(screen.getAllByRole("button", { name: /^Rowan/ })[0]!);
  expect(details("Rowan").getByText(/Another agent names the same Codex chat, so neither.*Revoke the access of the one that is false or old/)).toBeVisible();
});

test("the way decides what Messages says about a text that waits", () => {
  const stop = (reach: Agent["reach"]) => {
    const view = fixture("Joined chats");
    view.messages = [];
    const agent = view.agents.find(item => item.id === "iris")!;
    agent.reach = reach;
    return barrier(view, agent)?.text;
  };
  expect(stop({ way: "listens", reason: "It has no wake." })).toBeUndefined();
  expect(stop({ way: "wakes while it listens", reason: null })).toBeUndefined();
  expect(stop({ way: "at the next turn", reason: "It has no wake." })).toMatch(/until its next turn starts\. You do not have to ask it/);
  expect(stop({ way: "on request", reason: "It reached its limit." })).toMatch(/^It reached its limit\. A message waits until the chat looks/);
});
