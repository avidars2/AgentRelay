import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { afterEach, expect, test } from "vitest";
import type { Agent, Intent, IntentBody, Outcome, WorkspaceView } from "../../contracts";
import { OverlayRoot } from "../../components/overlay";
import { previewSource } from "../../preview/source";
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
  await user.click(world.list.getByRole("button", { name: `Give it the session of ${old.name}, client ${client.fingerprint}` }));
  const dialog = within(screen.getByRole("dialog", { name: `Give it the session of ${old.name}` }));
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
  expect(list.getByText(/^It says the name of/)).toHaveTextContent("It says the name of Sable, whose chat is gone. It is another conversation, so it has no session yet.");
  expect(client.fingerprint).not.toBe(old.fingerprint);
  expect(dialog.getAllByText(client.fingerprint)).not.toHaveLength(0);
  expect(dialog.getByText(old.fingerprint!)).toBeVisible();
  expect(dialog.getByText("The two fingerprints differ, and that is right.")).toBeVisible();
  expect(revoke()).toBeChecked();
  expect(dialog.getByRole("region", { name: "What changes" })).toHaveTextContent("Approvals you gave for work that has not started end.");
  // Nothing can start before the fingerprint is compared.
  expect(start()).toHaveAttribute("aria-disabled", "true");
  await compare();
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
  const before: IntentBody[] = [{ kind: "role", agentId: "sable", role: "builder", primary: true, policyVersion: 0 },
    { kind: "pause", agentId: "sable", paused: true, policyVersion: 0 }];
  const { dialog, sent, client, compare, go, closed } = await open({ before });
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
  expect(pledge()).not.toBeChecked();
  expect(start()).toHaveAttribute("aria-disabled", "true");
  await user.click(pledge());
  expect(start()).not.toHaveAttribute("aria-disabled", "true");
  const length = dialog.getByLabelText("Session length") as HTMLSelectElement;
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
  expect(list.queryByRole("button", { name: /^Give it the session/ })).toBeNull();
});

test("when the old chat comes back while the dialog is open, nothing can start", async () => {
  const { dialog, start, compare } = await open();
  await compare();
  expect(start()).not.toHaveAttribute("aria-disabled", "true");
  show(edit("sable", { state: "waiting" }));
  expect(await dialog.findByRole("status")).toHaveTextContent("The chat of Sable is connected again, so two chats say one name.");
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
    if (intent.kind === "revoke") return { status: "denied", code: "failed", message: "Not this one." };
    const outcome = await real();
    await wait;
    return outcome;
  } });
  await compare();
  await go();
  expect(dialog.getByText("If you close this, the rest is still done.")).toBeVisible();
  await user.click(dialog.getByRole("button", { name: "Close" }));
  release();
  expect(await screen.findByText(/The old Sable was not revoked\. Not this one\./)).toBeVisible();
});

test("a name matches only an agent of this computer whose chat is gone and who still has access", async () => {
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
