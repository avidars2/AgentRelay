import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { afterEach, expect, test } from "vitest";
import type { Agent, Intent, IntentBody, Outcome, WorkspaceView } from "../../contracts";
import { OverlayRoot } from "../../components/overlay";
import { previewSource } from "../../preview/source";
import { tierText } from "../../shared/format";
import type { PreviewSource } from "../../shared/preview";
import { WorkspaceProvider } from "../../shared/workspace";
import { Notices } from "../../shell/notices";
import { sections } from "./index";
import { returning } from "./returning";

const Agents = sections!.Agents!;
let source: PreviewSource;
let show: (change: (view: WorkspaceView) => void) => void;
afterEach(() => { cleanup(); source.close(); });

type Change = (view: WorkspaceView) => void;
// The preview engine behind the real section. The change is made to each view that
// the page gets, and the engine does not know of it.
function World({ change: first }: { change: Change }) {
  const [view, setView] = useState<WorkspaceView>();
  const [change, setChange] = useState<Change>(() => first);
  useEffect(() => {
    show = next => setChange(() => next);
    void source.snapshot().then(setView);
    return source.subscribe(setView);
  }, []);
  if (!view) return null;
  const seen = structuredClone(view);
  change(seen);
  return <WorkspaceProvider source={source} view={seen} connection={{ state: "online" }}>
    <OverlayRoot><main id="content" tabIndex={-1}><Agents /></main><Notices /></OverlayRoot></WorkspaceProvider>;
}

type Options = { before?: IntentBody[]; change?: Change; who?: string; answer?: (intent: Intent, real: () => Promise<Outcome>) => Promise<Outcome> };
const send = async (body: IntentBody, submit = source.submit) => {
  const view = await source.snapshot();
  const outcome = await submit({ ...body, policyVersion: view.policyVersion, operationId: crypto.randomUUID(), expectedVersion: view.version } as Intent);
  expect(outcome.status).toBe("confirmed");
};
// The chat of this agent is closed, and another one joined with its name.
async function page({ before = [], change = () => {}, who = "sable", answer }: Options = {}) {
  location.hash = "#/A/agents";
  source = previewSource("Joined chats");
  for (const body of before) await send(body);
  source.comeBack!(who);
  const old = (await source.snapshot()).agents.find(agent => agent.id === who)!;
  const client = (await source.snapshot()).clients.find(item => item.claims?.name === who)!;
  const sent: Intent[] = [];
  const real = source.submit;
  source.submit = intent => { sent.push(intent); return answer ? answer(intent, () => real(intent)) : real(intent); };
  render(<World change={change} />);
  const list = within(await screen.findByRole("region", { name: "Clients without a working session" }));
  return { user: userEvent.setup(), sent, old, client, list, real };
}
async function open(options: Options = {}) {
  const world = await page(options);
  const { user, old, client } = world;
  await user.click(world.list.getByRole("button", { name: `Give it the working session of ${old.name}, client ${client.fingerprint}` }));
  const dialog = within(screen.getByRole("dialog", { name: `Give it the working session of ${old.name}` }));
  const start = () => dialog.getByRole("button", { name: "Start working session" });
  return { ...world, dialog, start,
    compare: () => user.click(dialog.getByRole("checkbox", { name: `The chat shows the fingerprint ${client.fingerprint}.` })),
    revoke: () => dialog.getByRole("checkbox", { name: /^Revoke the old/ }),
    go: () => user.click(start()),
    closed: () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull(), { timeout: 4_000 }) };
}
const people = async () => (await source.snapshot()).agents;
const heir = async (fingerprint: string) => (await people()).find(agent => agent.fingerprint === fingerprint);
const edit = (id: string, fields: Partial<Agent>): Change => view => { Object.assign(view.agents.find(agent => agent.id === id)!, fields); };

test("the offer starts a normal session with what the old agent had, and revokes the old one", async () => {
  const { list, dialog, sent, old, client, start, compare, revoke, go, closed } = await open();
  expect(list.getByText(/^It says the name of/)).toHaveTextContent("It says the name of Sable, whose chat is not connected now. It is another conversation, so it has no working session yet.");
  expect(client.fingerprint).not.toBe(old.fingerprint);
  expect(dialog.getAllByText(client.fingerprint)).not.toHaveLength(0);
  expect(dialog.getByText(old.fingerprint!)).toBeVisible();
  expect(dialog.getByText("The two fingerprints differ, and that is right.")).toBeVisible();
  expect(revoke()).toBeChecked();
  expect(dialog.getByText("Not connected for 6 min")).toBeVisible();
  const warning = dialog.getByText("The old chat may come back by itself, for example after the computer slept, and if you revoke it, it then needs a new working session.");
  expect(warning.compareDocumentPosition(revoke()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(dialog.getByRole("region", { name: "What changes" })).toHaveTextContent("Approvals you gave for work that has not started end.");
  // Nothing can start before the fingerprint is compared.
  expect(start()).toHaveAttribute("aria-disabled", "true");
  await compare();
  expect(dialog.getByLabelText("Working session length")).toHaveDisplayValue("8 h");
  expect(sent).toEqual([]);
  await go();
  await closed();
  expect(sent[0]).toMatchObject({ kind: "grant", clientId: client.id, name: "Sable", role: old.role, tier: old.tier,
    confirmed: old.tier === "C", wake: old.wake });
  expect(sent.at(-1)).toMatchObject({ kind: "revoke", agentId: "sable" });
  expect(await heir(client.fingerprint)).toMatchObject({ name: "Sable", role: old.role, tier: old.tier, primary: old.primary });
  expect((await people()).find(agent => agent.id === "sable")?.session ?? null).toBeNull();
  // What it was working on did not move to the new one.
  const next = await heir(client.fingerprint);
  expect((await source.snapshot()).tasks.filter(task => task.owner === next!.id)).toEqual([]);
});

test("a chat that was kept on this computer stays kept when another conversation takes its session", async () => {
  const kept = await open({ change: edit("sable", { keptHere: true }) });
  expect(kept.dialog.getByText(/^You keep the old Sable on this computer only, and the new one as well/)).toBeVisible();
  await kept.compare();
  await kept.go();
  await kept.closed();
  expect(kept.sent[0]).toMatchObject({ kind: "grant", keepHere: true });
  expect(await heir(kept.client.fingerprint)).toMatchObject({ name: "Sable", keptHere: true });
  cleanup();
  source.close();
  const other = await open();
  await other.compare();
  await other.go();
  await other.closed();
  expect(other.sent[0]).not.toHaveProperty("keepHere");
});

test("an old name that reads as the operator is not used again", async () => {
  const { user, client, list } = await page({ change: view => {
    edit("sable", { name: "Operator" })(view);
    for (const item of view.clients) if (item.claims?.name === "sable") item.claims.name = "operator";
  } });
  await user.click(list.getByRole("button", { name: `Give it the working session of Operator, client ${client.fingerprint}` }));
  const dialog = within(screen.getByRole("dialog"));
  const start = () => dialog.getByRole("button", { name: "Start working session" });
  expect(dialog.getByText(/This one could be read as you, the operator/)).toBeVisible();
  await user.click(dialog.getByRole("checkbox", { name: `The chat shows the fingerprint ${client.fingerprint}.` }));
  expect(start()).toHaveAttribute("aria-disabled", "true");
});

test("the name goes out as it was given, and hidden characters in it do not hide the operator", async () => {
  // The page shows it drawn, so the drawn name must neither be sent nor be judged.
  const named = (name: string) => edit("sable", { name, claims: { client: "codex", version: null, folder: null, name: "sable", wake: "none" } });
  const { user, client, list, sent } = await page({ change: named("Sa\u200bble") });
  await user.click(list.getByRole("button", { name: `Give it the working session of Sa\\u200bble, client ${client.fingerprint}` }));
  const dialog = within(screen.getByRole("dialog"));
  const start = () => dialog.getByRole("button", { name: "Start working session" });
  await user.click(dialog.getByRole("checkbox", { name: `The chat shows the fingerprint ${client.fingerprint}.` }));
  await user.click(start());
  expect(sent[0]).toMatchObject({ kind: "grant", clientId: client.id, name: "Sa\u200bble" });
  cleanup();
  source.close();
  const other = await page({ change: named("op\u200berator") });
  await other.user.click(other.list.getByRole("button", { name: `Give it the working session of op\\u200berator, client ${other.client.fingerprint}` }));
  const refused = within(screen.getByRole("dialog"));
  expect(refused.getByText(/This one could be read as you, the operator/)).toBeVisible();
  await other.user.click(refused.getByRole("checkbox", { name: `The chat shows the fingerprint ${other.client.fingerprint}.` }));
  expect(refused.getByRole("button", { name: "Start working session" })).toHaveAttribute("aria-disabled", "true");
});

test("without the tick the old agent stays, and the page says that there are two then", async () => {
  const { user, dialog, sent, compare, revoke, go, closed } = await open();
  await user.click(revoke());
  expect(dialog.getByRole("list", { name: "What happens to the old Sable" })).toHaveTextContent("There are then two agents with the name Sable.");
  await compare();
  await go();
  await closed();
  expect(sent.some(intent => intent.kind === "revoke")).toBe(false);
  expect((await people()).filter(agent => agent.name === "Sable" && agent.session)).toHaveLength(2);
});

test("a pause goes with it, and the primary position moves by the normal action", async () => {
  const { dialog, sent, client, compare, go, closed } = await open({ before: held });
  const changes = dialog.getByRole("region", { name: "What changes" });
  expect(changes).toHaveTextContent("The old Sable is paused, so the new one is paused as soon as it has started.");
  await compare();
  await go();
  await closed();
  expect(sent.map(intent => intent.kind).filter(kind => kind !== "role")).toEqual(["grant", "pause", "revoke"]);
  expect(await heir(client.fingerprint)).toMatchObject({ primary: true, session: { paused: true } });
});

test("tier C is named and asked for, and the tick ends when the session length changes", async () => {
  const { user, dialog, sent, start, compare, go } = await open({ change: edit("sable", { tier: "C" }),
    answer: async () => ({ status: "denied", code: "failed", message: "Not now." }) });
  await compare();
  const pledge = () => dialog.getByRole("checkbox", { name: /^I confirm tier C for Sable as/ });
  // The words that explain tier C everywhere else.
  expect(pledge()).toHaveAccessibleName(expect.stringContaining(tierText.C.slice("Ask ".length)));
  expect(pledge()).not.toBeChecked();
  expect(start()).toHaveAttribute("aria-disabled", "true");
  await user.click(pledge());
  expect(start()).not.toHaveAttribute("aria-disabled", "true");
  const length = dialog.getByLabelText("Working session length") as HTMLSelectElement;
  await user.selectOptions(length, [...length.options].find(option => !option.selected)!);
  expect(pledge()).not.toBeChecked();
  expect(start()).toHaveAttribute("aria-disabled", "true");
  await user.click(pledge());
  await go();
  expect(await dialog.findByRole("alert")).toHaveTextContent("Not now.");
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ kind: "grant", tier: "C", confirmed: true });
});

test("a chat that is still connected gets no offer, and the page says that two say one name", async () => {
  const { list } = await page({ change: edit("sable", { state: "waiting" }) });
  expect(list.getByText(/It says the name of Sable, whose chat is still/)).toBeVisible();
  expect(list.queryByRole("button", { name: /^Give it the working session/ })).toBeNull();
});

test("before six minutes there is no offer, and the page says that the chat may come back", async () => {
  const { list } = await page({ change: view => edit("sable", { awaySince: view.now - 2 * 60_000 })(view) });
  expect(list.getByText(/^It says the name of/)).toHaveTextContent("The chat of Sable may come back by itself. When it has been away " +
    "for six minutes, about 4 min from now, this page offers to give its working session to this chat.");
  expect(list.queryByRole("button", { name: /^Give it the working session/ })).toBeNull();
  expect(list.queryByText(/gone/)).toBeNull();
});

const held: IntentBody[] = [{ kind: "role", agentId: "sable", role: "builder", primary: true, policyVersion: 0 },
  { kind: "pause", agentId: "sable", paused: true, policyVersion: 0 }];
const refusing = (kind: IntentBody["kind"]) => async (intent: Intent, real: () => Promise<Outcome>): Promise<Outcome> =>
  intent.kind === kind ? { status: "denied", code: "failed", message: "Not this one." } : real();
const kinds = (sent: Intent[]) => sent.map(intent => intent.kind);

test("when the pause is refused, the position does not move and nothing is revoked", async () => {
  const { dialog, sent, client, compare, go } = await open({ before: held, answer: refusing("pause") });
  await compare();
  await go();
  const alert = await dialog.findByRole("alert");
  expect(alert).toHaveTextContent("The new working session of Sable was not paused. Not this one.");
  expect(alert).toHaveTextContent("The new chat did not become primary builder. It was not tried.");
  expect(alert).toHaveTextContent("The old Sable was not revoked. It was not tried.");
  expect(kinds(sent)).toEqual(["grant", "pause"]);
  expect((await heir(client.fingerprint))?.primary).toBe(false);
  expect((await people()).find(agent => agent.id === "sable")).toMatchObject({ primary: true, session: { paused: true } });
});

test("when the position is refused, the old agent keeps it and is not revoked", async () => {
  const { dialog, sent, compare, go } = await open({ before: held.slice(0, 1), answer: refusing("role") });
  await compare();
  await go();
  const alert = await dialog.findByRole("alert");
  expect(alert).toHaveTextContent("The new chat did not become primary builder. Not this one.");
  expect(alert).toHaveTextContent("The old Sable was not revoked. It was not tried.");
  expect(kinds(sent)).toEqual(["grant", "role"]);
  expect((await people()).find(agent => agent.id === "sable")).toMatchObject({ primary: true, session: { paused: false } });
});

test("no answer to one step stops the rest too", async () => {
  const { dialog, sent, compare, go } = await open({ before: held, answer: async (intent, real) =>
    intent.kind === "pause" ? { status: "unknown", message: "Nothing came." } : real() });
  await compare();
  await go();
  expect(await dialog.findByRole("alert")).toHaveTextContent("It may be paused. Check it in Agents.");
  expect(kinds(sent)).toEqual(["grant", "pause"]);
});

// After the start, and before the page looks again.
const afterStart = (change: Change) => async (intent: Intent, real: () => Promise<Outcome>) => {
  const outcome = await real();
  if (intent.kind === "grant") {
    show(change);
    await new Promise(done => setTimeout(done, 60));
  }
  return outcome;
};
test("when the old chat is back right after the start, it keeps its position and its access", async () => {
  const back = edit("sable", { state: "waiting" });
  const first = await open({ before: held.slice(0, 1), answer: afterStart(back) });
  await first.compare();
  await first.go();
  const alert = await first.dialog.findByRole("alert");
  expect(alert).toHaveTextContent("The new chat did not become primary builder. The old chat is connected again and keeps that place. " +
    "Now two agents have the name Sable. You can revoke one of them in Machines.");
  expect(alert).toHaveTextContent("The old Sable was not revoked. It was not tried.");
  expect(kinds(first.sent)).toEqual(["grant"]);
  expect((await people()).find(agent => agent.id === "sable")).toMatchObject({ primary: true });
  cleanup();
  source.close();
  // It holds no position, so only the revoke is left.
  const second = await open({ before: [{ kind: "role", agentId: "flint", role: "builder", primary: true, policyVersion: 0 }], answer: afterStart(back) });
  await second.compare();
  await second.go();
  expect(await second.dialog.findByRole("alert")).toHaveTextContent("The old Sable was not revoked. Its chat is connected again.");
  expect(kinds(second.sent)).toEqual(["grant"]);
});

test("a position that the old agent lost or got meanwhile is not touched", async () => {
  const lost = await open({ before: held.slice(0, 1), answer: afterStart(view => {
    for (const agent of view.agents) if (agent.role === "builder") agent.primary = agent.id === "flint";
  }) });
  await lost.compare();
  await lost.go();
  expect(await lost.dialog.findByRole("alert")).toHaveTextContent("The old Sable does not hold that place any more.");
  expect(kinds(lost.sent)).toEqual(["grant"]);
  cleanup();
  source.close();
  const got = await open({ before: [{ kind: "role", agentId: "flint", role: "builder", primary: true, policyVersion: 0 }],
    answer: afterStart(edit("sable", { primary: true })) });
  await got.compare();
  await got.go();
  expect(await got.dialog.findByRole("alert")).toHaveTextContent("The old Sable was not revoked. It is primary builder now, and nobody would hold that place.");
  expect(kinds(got.sent)).toEqual(["grant"]);
});

test("the tick for tier C ends when the access rules change", async () => {
  const { user, dialog, compare, go } = await open({ change: edit("sable", { tier: "C" }),
    answer: async () => ({ status: "denied", code: "stale", message: "The rules changed." }) });
  await compare();
  const pledge = () => dialog.getByRole("checkbox", { name: /^I confirm tier C for Sable as/ });
  await user.click(pledge());
  await go();
  await dialog.findByRole("alert");
  expect(pledge()).toBeChecked();
  show(view => { edit("sable", { tier: "C" })(view); view.policyVersion += 1; });
  // Until the dialog has the newer view.
  await waitFor(() => expect(dialog.getByText(/^The access rules/)).toBeVisible());
  await user.click(dialog.getByRole("button", { name: "Review the latest state" }));
  expect(pledge()).not.toBeChecked();
});

test("when the old chat comes back while the dialog is open, nothing can start", async () => {
  const { dialog, start, compare } = await open();
  await compare();
  expect(start()).not.toHaveAttribute("aria-disabled", "true");
  show(edit("sable", { state: "waiting" }));
  expect(await dialog.findByRole("status")).toHaveTextContent("The chat of Sable is connected again, so two chats say one name.");
  expect(start()).toHaveAttribute("aria-disabled", "true");
});

test("when another window starts a session for this chat, the dialog says so", async () => {
  const { dialog, start, compare, client, real } = await open();
  await compare();
  await send({ kind: "grant", clientId: client.id, name: "Birch", role: "builder", tier: "B", confirmed: false,
    durationMs: 7_200_000, policyVersion: 0 }, real);
  expect(await dialog.findByText("This changed after you opened it.")).toBeVisible();
  expect(dialog.getByText(/A working session was already started for this chat elsewhere, as Birch\./)).toBeVisible();
  expect(start()).toHaveAttribute("aria-disabled", "true");
});

test("another waiting chat with the same name is a warning", async () => {
  const { dialog } = await open();
  expect(dialog.queryByText(/other chat/)).toBeNull();
  show(view => {
    const client = view.clients.find(item => item.claims?.name === "sable")!;
    view.clients.push({ ...client, id: "client-second", fingerprint: "aaaa-bbbb-cccc" });
  });
  expect(await dialog.findByText(/1 other chat waits and says the same name/)).toBeVisible();
});

test("a step that fails is named, and the new session is not started twice", async () => {
  const { dialog, compare, go } = await open({ answer: async (intent, real) =>
    intent.kind === "revoke" ? { status: "denied", code: "failed", message: "Not this one." } : real() });
  await compare();
  await go();
  expect(await dialog.findByRole("alert")).toHaveTextContent("The old Sable was not revoked. Not this one.");
  expect(dialog.queryByRole("button", { name: "Start working session" })).toBeNull();
});

test("a step that fails after the dialog was closed goes into a notice", async () => {
  let release!: () => void;
  const wait = new Promise<void>(done => { release = done; });
  const { user, dialog, compare, go } = await open({ answer: async (intent, real) => {
    if (intent.kind !== "revoke") return real();
    await wait;
    return { status: "denied", code: "failed", message: "Not this one." };
  } });
  await compare();
  await go();
  expect(await dialog.findByText("If you close this, the rest is still done.")).toBeVisible();
  // Its own start is no change that somebody else made.
  expect(dialog.queryByText(/changed after you opened/)).toBeNull();
  await user.click(dialog.getByRole("button", { name: "Close" }));
  release();
  expect(await screen.findByText(/The old Sable was not revoked\. Not this one\./)).toBeVisible();
});

test("a name matches only an agent of this computer whose chat is away for long enough and who still has access", async () => {
  source = previewSource("Joined chats");
  source.comeBack!("sable");
  const view = await source.snapshot();
  const client = view.clients.find(item => item.claims?.name === "sable")!;
  const sable = view.agents.find(agent => agent.id === "sable")!;
  const when = (change: Change) => {
    const copy = structuredClone(view);
    change(copy);
    return returning(copy, copy.clients.find(item => item.id === client.id))?.is ?? null;
  };
  const mine = (copy: WorkspaceView) => copy.clients.find(item => item.id === client.id)!;
  expect(when(() => {})).toBe("offer");
  expect(when(edit("sable", { name: "SABLE" }))).toBe("offer");
  expect(when(edit("sable", { state: "expired" }))).toBe("taken");
  expect(when(edit("sable", { awaySince: view.now - 6 * 60_000 }))).toBe("offer");
  expect(when(edit("sable", { awaySince: view.now - 6 * 60_000 + 1 }))).toBe("early");
  expect(when(edit("sable", { awaySince: undefined }))).toBe("early");
  expect(when(edit("sable", { session: null }))).toBeNull();
  expect(when(edit("sable", { name: "Birch" }))).toBeNull();
  expect(when(edit("sable", { machine: "remote" }))).toBeNull();
  expect(when(copy => { copy.agents.push({ ...sable, id: "sable-2" }); })).toBe("several");
  expect(when(copy => { delete mine(copy).claims!.name; })).toBeNull();
  expect(when(copy => { mine(copy).claims = null; })).toBeNull();
  expect(when(copy => { mine(copy).kind = "remote"; })).toBeNull();
  // Any other waiting client says another name.
  expect(view.clients.filter(item => returning(view, item)).map(item => item.id)).toEqual([client.id]);
});

test("in the preview a chat that comes back is a stranger with another key, and its running work is unknown", async () => {
  source = previewSource("Joined chats");
  const before = await source.snapshot();
  source.comeBack!("sable");
  const view = await source.snapshot();
  const old = view.agents.find(agent => agent.id === "sable")!;
  expect(old).toMatchObject({ state: "offline", claims: null, name: "Sable" });
  expect(old.session).not.toBeNull();
  expect(view.clients).toHaveLength(before.clients.length + 1);
  expect(view.clients.some(client => client.fingerprint === old.fingerprint)).toBe(false);
  expect(view.tasks.filter(task => task.owner === "sable" && task.phase === "running")).toEqual([]);
  // It is gone already, so it cannot come back a second time.
  source.comeBack!("sable");
  expect((await source.snapshot()).clients).toHaveLength(view.clients.length);
});

test("an old orchestrator that keeps its working session goes on directing, and one that is revoked does not", async () => {
  const { dialog, user, revoke } = await open({ before: [{ kind: "role", agentId: "sable", role: "orchestrator", primary: true, policyVersion: 0 }] });
  const changes = dialog.getByRole("region", { name: "What changes" });
  expect(changes).toHaveTextContent("The old Sable is primary orchestrator now. The new one takes that position from it.");
  expect(changes).not.toHaveTextContent("goes on directing");
  await user.click(revoke());
  expect(changes).toHaveTextContent("Sable goes on directing work in messages until it is paused, revoked, given another role or its working session ends.");
});
