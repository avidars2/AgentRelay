import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { Capability, WorkspaceView } from "../../contracts";
import { OverlayRoot } from "../../components/overlay";
import { fixture } from "../../fixtures";
import { previewSource } from "../../preview/source";
import { WorkspaceProvider } from "../../shared/workspace";
import { setups } from "./add-agent";
import { sections } from "./index";
import { wakeLines, wholeNumber } from "./reach";

const Agents = sections!.Agents!;
afterEach(cleanup);

function show(change: (view: WorkspaceView) => void = () => {}) {
  location.hash = "#/A/agents";
  const source = previewSource("Joined chats");
  const view = fixture("Joined chats");
  change(view);
  const submit = vi.spyOn(source, "submit").mockResolvedValue({ status: "confirmed", duplicate: false, version: 2, summary: "Done." });
  render(<WorkspaceProvider source={source} view={view} connection={{ state: "online" }}>
    <OverlayRoot><main id="content" tabIndex={-1}><Agents /></main></OverlayRoot></WorkspaceProvider>);
  return { user: userEvent.setup(), submit, view };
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
  await able.user.click(able.dialog.getByRole("checkbox"));
  await able.go();
  expect(able.submit.mock.calls[0]![0]).toMatchObject({ kind: "grant", wake: { enabled: false, perHour: 7 } });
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
});

test("the steps say what AgentRelay does not do, for every client", async () => {
  const { user } = show();
  await user.click(screen.getByRole("button", { name: "Add an agent" }));
  const dialog = within(screen.getByRole("dialog", { name: "Add an agent" }));
  expect(dialog.getByText("AgentRelay starts no chat by itself.")).toBeVisible();
  for (const [name, limit] of [["Claude Code", /plugin/], ["Codex", /as if you had typed it/],
    ["Antigravity", /never starts a shared Antigravity server/]] as const) {
    await user.click(dialog.getByRole("radio", { name }));
    expect(dialog.getByRole("list", { name: `Good to know about ${name}` })).toHaveTextContent(limit);
    expect(dialog.getByRole("list", { name: `Steps for ${name}` })).toHaveTextContent(/add a route for each direction under Approvals/);
  }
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
    { day: "2026-12-24", route: "codex", outcome: "asked", count: 1 }]))
    .toMatchObject([{ total: "3 wakes", detail: "2 read, 1 not answered yet" }, { total: "1 wake" }]);
  expect(["5", " 5 ", "0", "-1", "1.5", "", "x"].map(wholeNumber)).toEqual([5, 5, null, null, null, null, null]);
});
