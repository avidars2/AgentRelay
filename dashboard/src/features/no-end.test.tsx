// A working session without an end on the pages: where it is offered, what is asked
// twice, what is sent, and what stands in place of a time.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { defaultSession, sessionPresets, variations, type WorkspaceView } from "../contracts";
import { fixture } from "../fixtures";
import { previewSource } from "../preview/source";
import { lengthOf, lengthValue, noEndText, onlyOwn } from "../shared/no-end";
import { sectionComponent } from "../shared/registry";
import { App } from "../shell/app";
import { Machines } from "./machines";
import { closeSources, open } from "./machines/harness.test-support";

beforeEach(() => { location.hash = "#/A/agents"; sessionStorage.clear(); });
afterEach(() => { cleanup(); closeSources(); vi.restoreAllMocks(); });

const Agents = sectionComponent("Agents")!, Approvals = sectionComponent("Approvals")!;
const main = (page: React.ReactNode) => <main id="content" tabIndex={-1}>{page}</main>;
const dialog = () => within(screen.getByRole("dialog"));
const length = () => dialog().getByRole("combobox", { name: "Working session length" });
const offers = () => within(length()).queryByRole("option", { name: "No end" }) !== null;
const tierC = () => dialog().getByRole("checkbox", { name: /tier C for|may work at tier C (and|again)/ });
const endless = () => dialog().queryByRole("checkbox", { name: /may work at tier C without an end/ });
const barred = (name: string) => expect(dialog().getByRole("button", { name })).toHaveAttribute("aria-disabled", "true");
// A view that is changed on its way to the page, like an answer of another service.
const changed = (name: Parameters<typeof fixture>[0], change: (view: WorkspaceView) => void) => {
  const view = fixture(name);
  change(view);
  return view;
};
const startFor = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getAllByRole("button", { name: /^Start a working session for client/ })[0]!);

test("only the choice itself means no end, and every other text is the default length", () => {
  for (const length of [...sessionPresets, null]) expect(lengthOf(lengthValue(length))).toBe(length);
  for (const text of ["", "null", "NaN", "Infinity", "1e999", "0", "-1", "No end", "28800000.5"]) expect(lengthOf(text)).toBe(defaultSession);
});

test("a start without an end is chosen, never the default, and says what it means", async () => {
  const user = userEvent.setup();
  const { sent } = await open("Joined chats", main(<Agents />));
  await startFor(user);
  await user.type(dialog().getByRole("textbox", { name: /^Name/ }), "Juniper");
  expect(length()).toHaveDisplayValue("8 h");
  await user.selectOptions(length(), "No end");
  expect(dialog().getByText(/The working session has no end\. It goes on until you revoke it/)).toHaveTextContent("“Freeze all” stops it from sending and does not end it.");
  expect(dialog().queryByText(/ends by itself after/)).toBeNull();
  expect(endless()).toBeNull();
  await user.click(dialog().getByRole("button", { name: "Start working session" }));
  expect(sent[0]).toMatchObject({ kind: "grant", tier: "B", durationMs: null, confirmed: false });
  expect(sent[0]).not.toHaveProperty("noEndConfirmed");
});

test("tier C without an end needs both ticks, and a change of tier, length or name takes them back", async () => {
  const user = userEvent.setup();
  const { sent } = await open("Joined chats", main(<Agents />));
  await startFor(user);
  const name = dialog().getByRole("textbox", { name: /^Name/ }), tier = dialog().getByRole("combobox", { name: /tier/i });
  await user.type(name, "Juniper");
  await user.selectOptions(tier, "C");
  await user.selectOptions(length(), "No end");
  const both = async () => { if (!(tierC() as HTMLInputElement).checked) await user.click(tierC()); await user.click(endless()!); };
  await user.click(tierC());
  barred("Start working session");
  await both();
  await user.selectOptions(length(), "8 h");
  expect(endless()).toBeNull();
  await user.selectOptions(length(), "No end");
  expect(endless()).not.toBeChecked();
  await both();
  await user.selectOptions(tier, "B");
  await user.selectOptions(tier, "C");
  expect(tierC()).not.toBeChecked();
  expect(endless()).not.toBeChecked();
  await both();
  await user.type(name, "s");
  expect(endless()).not.toBeChecked();
  await user.click(endless()!);
  barred("Start working session");
  await user.click(dialog().getByRole("button", { name: "Start working session" }));
  expect(sent).toEqual([]);
  await user.click(tierC());
  await user.click(dialog().getByRole("button", { name: "Start working session" }));
  expect(sent[0]).toMatchObject({ kind: "grant", name: "Junipers", tier: "C", durationMs: null, confirmed: true, noEndConfirmed: true });
});

test("a chat of another person's computer is not offered it, and an older service offers it to nobody", async () => {
  const user = userEvent.setup();
  await open("Paired computers", main(<Agents />));
  await startFor(user);
  expect(offers()).toBe(false);
  expect(dialog().getByText(onlyOwn)).toBeVisible();
  cleanup();
  await open(changed("Joined chats", view => { delete view.noEnd; }), main(<Agents />));
  await startFor(user);
  expect(offers()).toBe(false);
  expect(dialog().queryByText(/no end/i)).toBeNull();
  cleanup();
  await open(changed("Joined chats", view => { view.noEnd = { available: false, reason: "The store could not be brought up to date." }; }), main(<Agents />));
  await startFor(user);
  expect(offers()).toBe(false);
  expect(dialog().getByText("The store could not be brought up to date.")).toBeVisible();
});

test("a chat that comes back starts at 8 hours when the old one had no end", async () => {
  const user = userEvent.setup();
  const { source, sent } = await open("Joined chats", main(<Agents />));
  const view = await source.snapshot();
  await source.submit({ kind: "session", agentId: "sable", durationMs: null, confirmed: false, operationId: "before",
    expectedVersion: view.version, policyVersion: view.policyVersion });
  await act(async () => source.comeBack!("sable"));
  expect((await source.snapshot()).agents.find(agent => agent.id === "sable")!.session!.expires).toBeNull();
  await user.click(screen.getByRole("button", { name: /^Give it the working session of Sable/ }));
  expect(length()).toHaveDisplayValue("8 h");
  expect(dialog().getByText(/The old Sable had no end/)).toHaveTextContent("This one has one unless you choose No end.");
  await user.click(dialog().getByRole("checkbox", { name: /^Revoke the old/ }));
  expect(dialog().getByText(/The old Sable has no end, so it stays until you revoke it/)).toBeVisible();
  await user.click(dialog().getByRole("checkbox", { name: /shows the fingerprint/ }));
  await user.click(dialog().getByRole("button", { name: "Start working session" }));
  expect(sent.at(-1)).toMatchObject({ kind: "grant", name: "Sable", durationMs: defaultSession });
});

test("an extension sets no end and takes it back, with one tick more for tier C", async () => {
  const user = userEvent.setup();
  const { source, sent } = await open("Joined chats", main(<><Machines /><Approvals /></>));
  const extend = async () => user.click(screen.getAllByRole("button", { name: "Extend the working session of Flint" })[0]!);
  await extend();
  expect(dialog().getByRole("radio", { name: "8 hours (default)" })).toBeChecked();
  await user.click(dialog().getByRole("radio", { name: "No end" }));
  expect(dialog().getByText("After").nextElementSibling).toHaveTextContent("No end");
  await user.click(dialog().getByRole("button", { name: "Set to no end" }));
  expect(sent[0]).toMatchObject({ kind: "session", agentId: "flint", durationMs: null });
  expect(sent[0]).not.toHaveProperty("noEndConfirmed");
  const flint = async () => (await source.snapshot()).agents.find(agent => agent.id === "flint")!;
  expect((await flint()).session!.expires).toBeNull();

  // The raise to tier C brings the same pair about.
  await user.click(within(screen.getByRole("group", { name: "Tier of Flint" })).getByRole("button", { name: "Tier C" }));
  await user.click(tierC());
  barred("Set tier C");
  await user.click(endless()!);
  await user.click(dialog().getByRole("button", { name: "Set tier C" }));
  expect(sent[1]).toMatchObject({ kind: "tier", tier: "C", confirmed: true, noEndConfirmed: true });
  expect((await flint()).tier).toBe("C");

  await extend();
  await user.click(dialog().getByRole("radio", { name: "No end" }));
  barred("Set to no end");
  await user.click(endless()!);
  await user.click(dialog().getByRole("radio", { name: "2 hours" }));
  await user.click(dialog().getByRole("radio", { name: "No end" }));
  expect(endless()).not.toBeChecked();
  await user.click(dialog().getByRole("radio", { name: "2 hours" }));
  expect(dialog().getByText("It has no end now. After this it ends in 2 hours.")).toBeVisible();
  await user.click(dialog().getByRole("button", { name: "Set to 2 hours" }));
  expect(sent[2]).toMatchObject({ kind: "session", durationMs: 7_200_000 });
  expect(sent[2]).not.toHaveProperty("noEndConfirmed");
  expect((await flint()).session!.expires).toBeGreaterThan(0);
});

test("Extend begins at 8 hours each time it opens, also after No end was chosen and left", async () => {
  const user = userEvent.setup();
  const { sent } = await open("Joined chats", main(<Machines />));
  const extend = async () => user.click(screen.getAllByRole("button", { name: "Extend the working session of Flint" })[0]!);
  await extend();
  await user.click(dialog().getByRole("radio", { name: "No end" }));
  await user.click(dialog().getByRole("button", { name: "Keep as is" }));
  await extend();
  expect(dialog().getByRole("radio", { name: "8 hours (default)" })).toBeChecked();
  await user.click(dialog().getByRole("button", { name: "Set to 8 hours" }));
  expect(sent[0]).toMatchObject({ kind: "session", durationMs: defaultSession });
});

test("Extend shows and asks by the state that it was opened with, until he looks at the new one", async () => {
  const user = userEvent.setup();
  const flint = (view: WorkspaceView) => view.agents.find(agent => agent.id === "flint")!;
  const view = changed("Joined chats", () => {});
  const { source, answers } = await open(view, main(<Machines />));
  await user.click(screen.getAllByRole("button", { name: "Extend the working session of Flint" })[0]!);
  await user.click(dialog().getByRole("radio", { name: "No end" }));
  expect(endless()).toBeNull();
  // Another window raises it, and the service loses the choice.
  const next = structuredClone(view);
  next.version++;
  flint(next).tier = "C";
  next.noEnd = { available: false, reason: "The store could not be brought up to date." };
  await act(async () => source.show(next));
  expect(endless()).toBeNull();
  expect(dialog().queryByText("The store could not be brought up to date.")).toBeNull();
  // The service refuses the old state, and then he looks at the new one.
  answers.push({ status: "denied", code: "stale", message: "This changed." });
  await user.click(dialog().getByRole("button", { name: "Set to no end" }));
  await user.click(dialog().getByRole("button", { name: "Review the latest state" }));
  expect(endless()).toBeVisible();
  expect(dialog().getByText("The store could not be brought up to date.")).toBeVisible();
  barred("Set to no end");
});

test("the return says why No end is not offered, as the start does", async () => {
  const user = userEvent.setup();
  const source = previewSource("Joined chats");
  source.comeBack!("sable");
  const view = await source.snapshot();
  source.close();
  view.noEnd = { available: false, reason: "The store could not be brought up to date." };
  await open(view, main(<Agents />));
  await user.click(screen.getByRole("button", { name: /^Give it the working session of Sable/ }));
  expect(offers()).toBe(false);
  expect(dialog().getByText("The store could not be brought up to date.")).toBeVisible();
});

test("what ends it is said for the computer where it counts", async () => {
  expect(noEndText(null)).not.toMatch(/mark|trust/);
  expect(noEndText("Build laptop")).toMatch(/when you remove the mark or the trust of Build laptop here, or when Build laptop takes back its mark/);
  const away = (home: boolean) => changed("Your own computers", view => {
    const heron = view.agents.find(agent => agent.id === "heron")!;
    heron.session!.expires = null;
    if (!home) delete heron.home;
    view.machines.find(machine => machine.id === heron.machine)!.connected = false;
  });
  const row = () => screen.getAllByText("Heron", { selector: ".session-who strong" })[0]!.closest("li");
  const pick = () => userEvent.setup().click(screen.getByRole("button", { name: "Build laptop" }));
  await open(away(true), main(<Machines />));
  await pick();
  expect(row()).toHaveTextContent("It ends here when Build laptop was not heard for 7 days, and comes back when it is heard again and still keeps it.");
  cleanup();
  // One that he started here himself is not a copy, and goes on.
  await open(away(false), main(<Machines />));
  await pick();
  expect(row()).toHaveTextContent("The working session has no end and goes on.");
});

test("removing the mark says how many working sessions end, and how many of them have no end", async () => {
  const user = userEvent.setup();
  const look = async (change: (view: WorkspaceView) => void) => {
    cleanup();
    await open(changed("Your own computers", change), main(<Machines />));
    await user.click(screen.getByRole("button", { name: "Build laptop" }));
    await user.click(screen.getByRole("button", { name: "Remove the mark of Build laptop as my own computer" }));
    return screen.getByRole("dialog");
  };
  const heron = (view: WorkspaceView) => view.agents.find(agent => agent.id === "heron")!;
  expect(await look(() => {})).toHaveTextContent("The working session of 1 chat from there ends now: Heron. Messages");
  expect(await look(view => { heron(view).session!.expires = null; }))
    .toHaveTextContent("The working session of 1 chat from there ends now: Heron. It has no end. Messages");
  const second = (view: WorkspaceView) => { view.agents.push({ ...structuredClone(heron(view)), id: "tern", name: "Tern" }); };
  expect(await look(view => { second(view); heron(view).session!.expires = null; }))
    .toHaveTextContent("The working sessions of 2 chats from there end now: Heron, Tern. 1 of them has no end. Messages");
  expect(await look(view => { heron(view).session!.expires = null; second(view); }))
    .toHaveTextContent("from there end now: Heron, Tern. They have no end. Messages");
});

test.each(variations)("design %s shows No end where a time would stand, and no odd date anywhere", async design => {
  class Observer { observe() {} unobserve() {} disconnect() {} }
  vi.stubGlobal("ResizeObserver", Observer);
  vi.stubGlobal("DOMMatrixReadOnly", class { m22 = 1; });
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  location.hash = `#/${design}/overview/your-own-computers`;
  const source = previewSource("Your own computers");
  expect((await source.snapshot()).agents.find(agent => agent.id === "wren")!.session!.expires).toBeNull();
  render(<App source={source} />);
  const nav = within(await screen.findByRole("navigation", { name: "Sections" }));
  for (const section of ["Overview", "Agents", "Machines", "Approvals", "History"]) {
    await user.click(nav.getByRole("button", { name: new RegExp(`^${section}`) }));
    const shown = screen.getByRole("main", { name: section });
    expect(shown.textContent).not.toMatch(/Invalid Date|NaN|1970|Infinity|\bnull\b/);
    if (section === "Machines") {
      expect(screen.getAllByText("Wren", { selector: ".session-who strong" })[0]!.closest("li")).toHaveTextContent("No end");
    }
    if (section === "Agents") {
      await user.click(screen.getAllByRole("button", { name: /^Wren/ })[0]!);
      expect(screen.getByRole("region", { name: "Details of Wren" })).toHaveTextContent(/No end/);
    }
  }
  source.close();
  vi.unstubAllGlobals();
});

const rowOf = (name: string) => within(screen.getAllByText(name).map(item => item.closest("li")).find(Boolean)!);
test("the page of a remote browser shows no end, and takes a length or a revoke for it without a proof", async () => {
  for (const remote of ["full", "stricter"] as const) {
    const user = userEvent.setup();
    const { sent, asked, workspace } = await open("Your own computers", main(<Machines />), remote);
    expect(rowOf("Wren").getByText("No end")).toBeInTheDocument();
    await user.click(rowOf("Wren").getByRole("button", { name: "Extend the working session of Wren" }));
    expect(dialog().getByRole("radio", { name: "No end" })).toBeEnabled();
    // A length takes something away, so it asks for no proof.
    expect(dialog().getByText("It has no end now. After this it ends in 8 hours.")).toBeInTheDocument();
    expect(dialog().queryByText(/This needs your/)).toBeNull();
    await user.click(dialog().getByRole("button", { name: "Set to 8 hours" }));
    expect(sent).toMatchObject([{ kind: "session", agentId: "wren", durationMs: defaultSession }]);
    expect(asked).toEqual([]);
    expect(sent[0]).not.toHaveProperty("noEndConfirmed");
    const end = () => workspace().view.agents.find(agent => agent.id === "wren")?.session;
    expect(end()!.expires).toBe(workspace().view.now + defaultSession);
    await user.click(rowOf("Wren").getByRole("button", { name: "Revoke the working session of Wren" }));
    await user.click(dialog().getByRole("button", { name: "Revoke working session" }));
    expect(end() ?? null).toBeNull();
    cleanup();
  }
});

test("from a remote browser the end is taken away with a proof of its own, also right after another one", async () => {
  const user = userEvent.setup();
  const { sent, covered, workspace } = await open("Your own computers", main(<Machines />), "full");
  const end = () => workspace().view.agents.find(agent => agent.id === "wren")!.session!.expires;
  const set = async (choice: string, button: string) => {
    await user.click(rowOf("Wren").getByRole("button", { name: "Extend the working session of Wren" }));
    await user.click(dialog().getByRole("radio", { name: choice }));
    if (choice === "No end") {
      expect(dialog().getByText(/This needs your passkey/)).toHaveTextContent("This needs your passkey. The working session would go on until you end it.");
      await vi.waitFor(() => expect(dialog().getByRole("button", { name: button })).not.toHaveAttribute("aria-disabled"));
    }
    await user.click(dialog().getByRole("button", { name: button }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  };
  for (let i = 0; i < 2; i++) {
    await set("8 hours (default)", "Set to 8 hours");
    expect(end()).not.toBeNull();
    await set("No end", "Set to no end");
    expect(end()).toBeNull();
    expect(sent.at(-1)).toMatchObject({ kind: "session", agentId: "wren", durationMs: null, confirmed: false });
  }
  expect(covered).toEqual([]);
});

test("at tier C a remote browser asks for the second tick as well, before the proof", async () => {
  const user = userEvent.setup();
  const { source, sent, workspace } = await open("Your own computers", main(<Machines />));
  const set = async (body: object) => { await act(async () => { await workspace().submit({ policyVersion: workspace().view.policyVersion, agentId: "wren", ...body } as never); }); };
  await set({ kind: "tier", tier: "C", confirmed: true, noEndConfirmed: true });
  await set({ kind: "session", durationMs: defaultSession, confirmed: false });
  await act(async () => { source.setRemote!("full"); });
  await user.click(rowOf("Wren").getByRole("button", { name: "Extend the working session of Wren" }));
  await user.click(dialog().getByRole("radio", { name: "No end" }));
  barred("Set to no end");
  await user.click(endless()!);
  await vi.waitFor(() => expect(dialog().getByRole("button", { name: "Set to no end" })).not.toHaveAttribute("aria-disabled"));
  await user.click(dialog().getByRole("button", { name: "Set to no end" }));
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(sent.at(-1)).toMatchObject({ kind: "session", agentId: "wren", durationMs: null, noEndConfirmed: true });
  expect(workspace().view.agents.find(agent => agent.id === "wren")).toMatchObject({ tier: "C", session: { expires: null } });
});

test("where the machine offers no end, a remote browser does, and a new client is let in only at the machine", async () => {
  const user = userEvent.setup();
  await open("Joined chats", main(<><Machines /><Agents /></>), "full");
  for (const start of screen.getAllByRole("button", { name: /^Start a working session for client/ })) expect(start).toHaveAttribute("aria-disabled", "true");
  cleanup();
  const offered = async (remote: "full" | null) => {
    await open("Your own computers", main(<Machines />), remote);
    const names = screen.getAllByRole("button", { name: /^Extend the working session of/ }).filter(button => button.getAttribute("aria-disabled") !== "true").map(button => button.getAttribute("aria-label")!);
    const seen: [string, boolean][] = [];
    for (const name of names) {
      await user.click(screen.getByRole("button", { name }));
      seen.push([name, dialog().queryByRole("radio", { name: "No end" }) !== null]);
      await user.keyboard("{Escape}");
    }
    cleanup();
    return seen;
  };
  const here = await offered(null);
  expect(here.some(([, offers]) => offers)).toBe(true);
  expect(await offered("full")).toEqual(here);
});

test("the preview refuses from a remote browser what the service refuses, whatever the page sends", async () => {
  const { source, workspace } = await open("Your own computers", main(<Machines />), "full");
  const { version: expectedVersion, policyVersion } = workspace().view, all = { expectedVersion, policyVersion };
  for (const [body, words] of [[{ kind: "session", agentId: "flint", durationMs: null, confirmed: false }, /^This needs your passkey/], [{ kind: "session", agentId: "flint", durationMs: 1_800_000, confirmed: false, noEndConfirmed: true }, /^Only at the machine\./],
    [{ kind: "tier", agentId: "wren", tier: "A", confirmed: false, noEndConfirmed: true }, /^Only at the machine\./], [{ kind: "tier", agentId: "wren", tier: "C", confirmed: true, noEndConfirmed: true }, /^Only at the machine\./]] as const) {
    expect(await source.submit({ ...all, operationId: `op-${JSON.stringify(body)}`, ...body })).toMatchObject({ status: "denied", message: expect.stringMatching(words) });
  }
  expect(workspace().view.agents.find(agent => agent.id === "wren")!.session!.expires).toBeNull();
});

test("the retry of an unanswered change says in words that there is no end, and costs a proof from afar", async () => {
  const user = userEvent.setup();
  const { source, answers, sent, workspace } = await open("Your own computers", main(<Machines />));
  answers.push({ status: "unknown", message: "The answer was lost." });
  const { policyVersion } = workspace().view;
  await act(async () => { await workspace().submit({ kind: "session", agentId: "wren", durationMs: null, confirmed: false, policyVersion }); });
  await act(async () => { source.setRemote!("full"); });
  await user.click(screen.getByRole("button", { name: "Retry same request" }));
  expect(screen.getByRole("dialog")).toHaveTextContent(/Ends now\s*No end/);
  expect(screen.getByRole("dialog")).toHaveTextContent(/From now on\s*No end/);
  expect(screen.getByRole("dialog")).toHaveTextContent("This needs your passkey.");
  expect(sent).toHaveLength(1);
});
