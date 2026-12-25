import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { Message, Scenario, WorkspaceSource, WorkspaceView } from "../../contracts";
import { fixture } from "../../fixtures";
import { createPreview, type PreviewSource } from "../../preview";
import { useWorkspace, WorkspaceProvider, writeHash, type Workspace } from "../../shared/workspace";
import { held } from "../../shared/held";
import { App } from "../../shell/app";
import { sections } from "./index";
import { secretChoice } from "./secret-warning";

let source: PreviewSource | undefined;
afterEach(() => {
  cleanup();
  source?.close();
  source = undefined;
});

// The real shell and the synthetic engine, opened on the Messages section.
async function open(scenario: Scenario) {
  location.hash = writeHash("A", "Messages", scenario);
  const preview = source = createPreview(location.hash);
  const sent = vi.spyOn(preview, "submit");
  render(<App source={preview} />);
  await screen.findByRole("navigation", { name: "Conversations" });
  return { preview, sent, user: userEvent.setup() };
}
// One view that only the test changes, for states that no scenario seeds.
function show(change: Partial<WorkspaceView>) {
  const submit = vi.fn<WorkspaceSource["submit"]>(async () => ({ status: "unknown", message: "No service." }));
  const fixed: WorkspaceSource = {
    snapshot: async () => fixture("Normal day"), subscribe: () => () => {}, watchConnection: () => () => {},
    submit, history: async () => ({ entries: [], next: null }), close() {}
  };
  location.hash = "#/A/messages";
  const { Messages } = sections;
  let workspace!: Workspace;
  function Grab() { workspace = useWorkspace(); return null; }
  const draw = (next: Partial<WorkspaceView>) =>
    <WorkspaceProvider source={fixed} view={{ ...fixture("Normal day"), ...next }} connection={{ state: "online" }}>
      <Grab /><Messages /></WorkspaceProvider>;
  const page = render(draw(change));
  return { ...page, submit, workspace: () => workspace, update: (next: Partial<WorkspaceView>) => page.rerender(draw(next)) };
}
const note = (id: string, change: Partial<Message>): Message => ({
  id, sender: "iris", kind: "message", to: { kind: "agent", id: "flint" }, text: id, at: fixture("Normal day").now - 60_000,
  taskId: null, replyTo: null, ackRequested: false, deliveries: [{ agent: "flint", state: "delivered", reason: null }],
  ...change
});

const list = () => screen.getByRole("navigation", { name: "Conversations" });
const thread = () => screen.getByRole("region", { name: "Thread" });
const composer = () => screen.getByRole("region", { name: "Write a message" });
const field = () => within(composer()).getByLabelText("Message");
const sendButton = () => within(composer()).getByRole("button", { name: "Review and send" });
const choose = (user: UserEvent, name: RegExp) => user.click(within(list()).getByRole("button", { name }));
const results = (article: HTMLElement) =>
  within(within(article).getByRole("list", { name: "Result for each recipient" })).getAllByRole("listitem")
    .map(row => [...row.children].map(part => part.textContent));
async function send(user: UserEvent, text: string, confirm: RegExp) {
  await user.type(field(), text);
  await user.click(sendButton());
  const dialog = screen.getByRole("dialog", { name: "Send this instruction" });
  await user.click(within(dialog).getByRole("button", { name: confirm }));
  return dialog;
}

test("conversations are grouped by direct, role and group address", async () => {
  await open("Laptop offline");
  const names = (group: string) => within(within(list()).getByRole("region", { name: group }))
    .getAllByRole("button").map(row => row.querySelector("strong")!.textContent);
  expect(names("Direct to one agent")).toEqual(["Flint", "Heron"]);
  expect(names("To a role")).toEqual(["Builder role"]);
  expect(names("To a group")).toEqual(["Rowan, Moss", "Flint, Sable", "Sable, Wren", "Rowan, Wren"]);
  const flint = within(list()).getByRole("button", { name: /^Flint(?!,)/ });
  expect(flint).toHaveTextContent("3 messages");
  expect(flint).toHaveTextContent("2 waiting");
  expect(within(list()).getByRole("button", { name: /^Sable, Wren/ })).toHaveTextContent("1 failed");
  expect(within(list()).getByRole("button", { name: /^Heron/ })).toHaveTextContent("1 cannot receive");
  expect(thread()).toHaveTextContent("Choose a conversation");
  expect(thread()).toHaveTextContent("private chat of an agent is never shown");
});

test("a thread names every sender and sets the human instruction apart", async () => {
  const { user } = await open("Laptop offline");
  await choose(user, /^Flint, Sable/);
  expect(within(list()).getByRole("button", { name: /^Flint, Sable/ })).toHaveAttribute("aria-current", "true");
  const human = within(thread()).getByRole("article", { name: "Human instruction from You (operator)" });
  expect(human).toHaveAttribute("data-human");
  expect(human).toHaveTextContent("Do not start a second canyon package.");
  expect(human).toHaveTextContent("Acknowledgment requested");
  // One group message, one result for each recipient. Neither reads as accepted.
  expect(results(human)).toEqual([
    ["Flint", "Waiting to be sent", held.offline],
    ["Sable", "Acknowledged", "Confirmed receipt. This is not acceptance."]
  ]);

  await choose(user, /^Flint(?!,)/);
  const kinds = within(thread()).getAllByRole("article").map(item => item.getAttribute("aria-label"));
  expect(kinds).toEqual(["Agent instruction from Iris", "Message from Iris", "Correction from Iris"]);
  for (const item of within(thread()).getAllByRole("article")) expect(item).not.toHaveAttribute("data-human");
  const correction = within(thread()).getByRole("article", { name: "Correction from Iris" });
  expect(correction).toHaveAttribute("data-kind", "correction");
  expect(within(correction).getByRole("link", { name: "Package the canyon map" })).toBeVisible();
});

test("failed, unknown and unsupported deliveries keep their reason", async () => {
  const { user } = await open("Normal day");
  await choose(user, /^Sable, Wren/);
  expect(results(within(thread()).getByRole("article"))).toEqual([
    ["Sable", "Delivered", "Received. This is not acceptance."],
    ["Wren", "Failed", "Wren refused the connection."]
  ]);
  await choose(user, /^Rowan(?!,)/);
  expect(results(within(thread()).getByRole("article")))
    .toEqual([["Rowan", "Outcome unknown", "The connection ended before Rowan answered."]]);
  await choose(user, /^Heron/);
  expect(results(within(thread()).getByRole("article")))
    .toEqual([["Heron", "Cannot receive", "This client can report work but cannot receive messages."]]);
});

test("a quota scenario shows one result per recipient and who is out of quota", async () => {
  const { user } = await open("Quota exhausted");
  within(list()).getByRole("button", { name: /^Flint, Sable, Moss/ }).focus();
  await user.keyboard("{Enter}");
  expect(results(within(thread()).getByRole("article", { name: "Coordination from Iris" }))).toEqual([
    ["Flint", "Waiting to be sent", held.usage],
    ["Sable", "Waiting to be sent", held.usage],
    ["Moss", "Accepted", "Took it on."]
  ]);
  const reached = within(composer()).getByRole("list", { name: "Who gets it" });
  expect(within(reached).getAllByRole("listitem").map(row => row.textContent))
    .toEqual([...["Flint", "Sable"].map(name => name +
      "Out of quotaIts usage is used up, so a message waits until its client reports that there is some again. If it still waits after two hours, it fails and is not sent."), "MossWorking"]);
});

test("text for a paused agent can be sent, waits, and goes out once the agent is resumed", async () => {
  const { preview, user } = await open("Normal day");
  const pause = async (paused: boolean) => {
    const { version, policyVersion } = await preview.snapshot();
    await act(() => preview.submit({ kind: "pause", operationId: `pause-${paused}`, expectedVersion: version,
      agentId: "flint", paused, policyVersion }));
  };
  await pause(true);
  await choose(user, /^Flint(?!,)/);
  expect(within(thread()).getByText("Paused, so a message waits until you resume it. If it still waits after two hours, it fails and is not sent.")).toBeVisible();
  await send(user, "Check the harbour next.", /^Send to Flint/);
  const mine = () => within(thread()).getByRole("article", { name: "Human instruction from You (operator)" });
  await waitFor(() => expect(results(mine())).toEqual([["Flint", "Waiting to be sent",
    held.paused]]));
  await pause(false);
  await waitFor(() => expect(results(mine())[0]![1]).toBe("Delivered"), { timeout: 4_000 });
});

test("a long reason why an agent cannot receive messages is shown in full", async () => {
  const reason = `This client was started without an inbox. ${"Start it again with messages turned on. ".repeat(5)}`.trim();
  const agents = fixture("Normal day").agents.map(agent => agent.id === "flint" ? { ...agent, messaging: { available: false as const, reason } } : agent);
  show({ agents, messages: [note("hello", {})] });
  await choose(userEvent.setup(), /^Flint(?!,)/);
  expect(within(thread()).getByText(`Cannot receive messages. ${reason}`)).toBeVisible();
  expect(within(composer()).getByRole("list", { name: "Who gets it" })).toHaveTextContent(`Cannot receive messages. ${reason}`);
});

test("a direct message to an offline agent is recorded as waiting, never as delivered", async () => {
  const { user, sent } = await open("Laptop offline");
  await choose(user, /^Flint(?!,)/);
  await user.click(within(composer()).getByLabelText("Ask for acknowledgment"));
  await user.selectOptions(within(composer()).getByLabelText("About a task (optional)"), "Package the canyon map");
  await user.type(field(), "Stop packaging until I confirm.");
  await user.click(sendButton());
  const dialog = screen.getByRole("dialog", { name: "Send this instruction" });
  expect(dialog).toHaveTextContent("You (operator), as a human instruction");
  expect(within(dialog).getByRole("list", { name: "Who gets it" })).toHaveTextContent("FlintOffline");
  expect(dialog).toHaveTextContent("Delivery is not acceptance");
  await user.click(within(dialog).getByRole("button", { name: "Send to Flint" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  expect(sent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    kind: "message", to: { kind: "agent", id: "flint" }, text: "Stop packaging until I confirm.",
    taskId: "demo-1", replyTo: null, ackRequested: true
  }));
  const mine = within(thread()).getByRole("article", { name: "Human instruction from You (operator)" });
  expect(mine).toHaveTextContent("Stop packaging until I confirm.");
  expect(results(mine)).toEqual([["Flint", "Waiting to be sent", held.offline]]);
  expect(screen.getByText("Confirmed").parentElement).toHaveTextContent("1 waiting to be sent");
  expect(field()).toHaveValue("");
  expect(sendButton()).toHaveFocus();
});

test("a sent message stays pending until the recipient answers, and is never shown as accepted", async () => {
  const { user } = await open("Normal day");
  await choose(user, /^Sable(?!,)/);
  await user.click(within(composer()).getByLabelText("Ask for acknowledgment"));
  await send(user, "Report when the bake is checked.", /^Send to Sable/);
  const mine = await within(thread()).findByRole("article", { name: "Human instruction from You (operator)" });
  expect(results(mine)).toEqual([["Sable", "Waiting to be sent", "Not sent yet."]]);
  const changes = within(thread()).getByRole("status");
  expect(changes).toBeEmptyDOMElement();
  await waitFor(() => expect(results(mine)).toEqual([["Sable", "Delivered", "Received. No acknowledgment yet."]]),
    { timeout: 3000 });
  await waitFor(() => expect(changes).toHaveTextContent("Sable: Delivered"));
  await waitFor(() => expect(results(mine)).toEqual([["Sable", "Acknowledged", "Confirmed receipt. This is not acceptance."]]),
    { timeout: 3000 });
  await waitFor(() => expect(changes).toHaveTextContent("Sable: Acknowledged"));
  expect(within(mine).queryByText("Accepted")).toBeNull();
});

test("role and group addressing send the chosen address and show each recipient", async () => {
  const { user, sent } = await open("Normal day");
  await user.click(within(composer()).getByRole("radio", { name: "A role" }));
  expect(sendButton()).toHaveAccessibleDescription("Choose a role first.");
  await user.selectOptions(within(composer()).getByLabelText(/^Role/), "builder");
  expect(thread()).toHaveTextContent("Reaches only its primary chat, now Flint.");
  expect(thread()).toHaveTextContent("The canyon playtest comes first.");
  await send(user, "Pause new builds.", /^Send to Builder role/);
  await waitFor(() => expect(sent).toHaveBeenCalledOnce());
  expect(sent.mock.calls[0]![0]).toMatchObject({ kind: "message", to: { kind: "role", role: "builder" }, text: "Pause new builds." });

  await user.click(within(composer()).getByRole("radio", { name: "A group" }));
  await user.click(within(composer()).getByRole("checkbox", { name: /^Wren/ }));
  expect(sendButton()).toHaveAccessibleDescription(/at least two agents/);
  await user.click(within(composer()).getByRole("checkbox", { name: /^Heron/ }));
  expect(within(composer()).getByRole("list", { name: "Who gets it" }))
    .toHaveTextContent("Cannot receive messages. This client can report work but cannot receive messages.");
  await send(user, "Review the save notes today.", /^Send to Wren, Heron/);
  await waitFor(() => expect(sent).toHaveBeenCalledTimes(2));
  expect(sent.mock.calls[1]![0]).toMatchObject({ to: { kind: "group", ids: ["wren", "heron"] } });
  const mine = await within(thread()).findByRole("article", { name: "Human instruction from You (operator)" });
  const rows = results(mine);
  expect(rows).toHaveLength(2);
  expect(rows[1]).toEqual(["Heron", "Cannot receive", "This client can report work but cannot receive messages."]);
  expect(within(list()).getByRole("button", { name: /^Wren, Heron/ })).toHaveAttribute("aria-current", "true");
});

test("an agent that cannot receive messages keeps the control focusable and explains why", async () => {
  const { user, sent } = await open("Normal day");
  await user.selectOptions(within(composer()).getByLabelText("Agent"), "heron");
  await user.type(field(), "Please read the launch page.");
  const button = sendButton();
  expect(button).toHaveAttribute("aria-disabled", "true");
  expect(button).not.toBeDisabled();
  expect(button).toHaveAccessibleDescription(
    "Heron cannot receive messages. This client can report work but cannot receive messages.");
  await user.tab();
  await user.tab();
  await user.tab();
  expect(button).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(sent).not.toHaveBeenCalled();
});

test("a stopped service disables sending with its reason and comes back", async () => {
  const { user, preview, sent } = await open("Laptop offline");
  await choose(user, /^Rowan, Moss/);
  await user.type(field(), "Wait for my decision.");
  act(() => preview.setService(false));
  expect(sendButton()).toHaveAttribute("aria-disabled", "true");
  expect(sendButton()).toHaveAccessibleDescription(/Not connected to the workspace service/);
  await user.click(sendButton());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(sent).not.toHaveBeenCalled();
  act(() => preview.setService(true));
  expect(sendButton()).not.toHaveAttribute("aria-disabled");
  expect(field()).toHaveValue("Wait for my decision.");
});

test("a lost answer is not success, blocks a second send and retries as the same request", async () => {
  const { user, preview, sent } = await open("Normal day");
  await choose(user, /^Sable(?!,)/);
  preview.failNext("lost_reply");
  const dialog = await send(user, "Check the output folder.", /^Send to Sable/);
  expect(await within(dialog).findByRole("alert")).toHaveTextContent("No answer. It may have happened.");
  expect(screen.queryByText("Confirmed")).toBeNull();
  await user.click(within(dialog).getByRole("button", { name: "Close" }));

  expect(within(composer()).getByText("No answer. It may have been sent.")).toBeVisible();
  expect(field()).toHaveValue("Check the output folder.");
  expect(sendButton()).toHaveAttribute("aria-disabled", "true");
  expect(sendButton()).toHaveAccessibleDescription(/cannot be sent twice/);
  await user.click(sendButton());
  expect(screen.queryByRole("dialog")).toBeNull();

  await user.click(within(composer()).getByRole("button", { name: "Retry same request" }));
  const recorded = await within(composer()).findByRole("status");
  expect(recorded).toHaveTextContent("nothing was sent twice");
  // Recorded is not delivered, so it does not look like a success.
  expect(recorded).not.toHaveAttribute("data-tone");
  expect(sent).toHaveBeenCalledTimes(2);
  expect(sent.mock.calls[1]![0]).toEqual(sent.mock.calls[0]![0]);
  expect(within(thread()).getAllByText("Check the output folder.")).toHaveLength(1);
  expect(within(composer()).queryByText("No answer. It may have been sent.")).toBeNull();
  expect(field()).toHaveValue("");
});

test("a refusal is shown, keeps the draft and adds nothing to the thread", async () => {
  const { user, sent } = await open("Normal day");
  await choose(user, /^Sable(?!,)/);
  sent.mockResolvedValueOnce({ status: "denied", code: "forbidden", message: "Sable takes no messages from this session." });
  const dialog = await send(user, "Start the bake again.", /^Send to Sable/);
  expect(await within(dialog).findByRole("alert")).toHaveTextContent("Not done. Sable takes no messages from this session.");
  await user.click(within(dialog).getByRole("button", { name: "Keep as is" }));
  expect(field()).toHaveValue("Start the bake again.");
  expect(within(thread()).queryByText("Start the bake again.")).toBeNull();
  expect(screen.queryByText("Confirmed")).toBeNull();
});

test("sending the same text to the same address again warns before it is recorded twice", async () => {
  const { user } = await open("Laptop offline");
  await choose(user, /^Rowan, Moss/);
  await send(user, "Wait for my decision.", /^Send to Rowan, Moss/);
  await waitFor(() => expect(field()).toHaveValue(""));
  await user.type(field(), "Wait for my decision.");
  await user.click(sendButton());
  expect(screen.getByRole("dialog")).toHaveTextContent("You already sent this exact message to Rowan, Moss");
});

test("a reply goes to the sender, links the message and its task, and can be followed back", async () => {
  const { user, sent } = await open("Normal day");
  await choose(user, /^Iris/);
  const answer = within(thread()).getByRole("article", { name: "Message from Flint" });
  expect(answer).toHaveTextContent("Answers Iris: “Package the merged revision, not your local copy.”");
  await user.click(within(answer).getByRole("button", { name: "Show it" }));
  const original = within(thread()).getByRole("article", { name: "Agent instruction from Iris" });
  expect(original).toHaveFocus();
  expect(within(original).getByRole("button", { name: "Answered by Flint" })).toBeVisible();

  await user.click(within(original).getByRole("button", { name: "Reply to Iris" }));
  expect(field()).toHaveFocus();
  expect(within(composer()).getByLabelText("Agent")).toHaveValue("iris");
  expect(within(composer()).getByLabelText("About a task (optional)")).toHaveValue("demo-1");
  expect(composer()).toHaveTextContent("Answers Iris: “Package the merged revision, not your local copy.”");
  await user.keyboard("Confirm which revision is merged.");
  await user.click(sendButton());
  await user.click(screen.getByRole("button", { name: "Send to Iris" }));
  await waitFor(() => expect(sent).toHaveBeenCalledOnce());
  expect(sent.mock.calls[0]![0]).toMatchObject({
    to: { kind: "agent", id: "iris" }, replyTo: original.id.replace("message-", ""), taskId: "demo-1"
  });
});

test("the draft and the chosen conversation survive another section and another design", async () => {
  const { user } = await open("Normal day");
  await choose(user, /^Sable, Wren/);
  await user.type(field(), "Half written");
  await user.click(within(composer()).getByLabelText("Ask for acknowledgment"));
  // A new design draws its own navigation.
  const section = (name: RegExp) =>
    within(screen.getByRole("navigation", { name: "Sections" })).getByRole("button", { name });
  await user.click(section(/^Tasks/));
  // The tasks section has its own radios; the design switch is the "Design" group.
  await user.click(within(screen.getByRole("group", { name: "Design" })).getByRole("radio", { name: /^B/ }));
  await user.click(section(/^Messages/));
  expect(field()).toHaveValue("Half written");
  expect(within(composer()).getByLabelText("Ask for acknowledgment")).toBeChecked();
  expect(within(list()).getByRole("button", { name: /^Sable, Wren/ })).toHaveAttribute("aria-current", "true");
  expect(within(composer()).getByRole("radio", { name: "A group" })).toBeChecked();
});

test("message text is shown as plain text and never becomes markup or a link", async () => {
  const user = userEvent.setup();
  const text = '<img src=x onerror="alert(1)"> <a href="https://example.test">go</a> [here](https://example.test) **now**';
  const page = show({ messages: [note("m-1", { text }), note("m-2", { text: "Seen.", replyTo: "m-1", at: fixture("Normal day").now })] });
  await choose(user, /^Flint/);
  expect(within(thread()).getAllByRole("article")[0]!.querySelector(".msg-text")).toHaveTextContent(text, { normalizeWhitespace: false });
  expect(page.container.querySelector("img, script, a")).toBeNull();
  expect(within(thread()).getAllByRole("article")[1]).toHaveTextContent('Answers Iris: “<img src=x onerror="alert(1)">');
});

test("omitted messages are counted with a link to History", async () => {
  const user = userEvent.setup();
  const page = show({ omitted: { tasks: 0, messages: 12 } });
  expect(thread()).toHaveTextContent("12 messages are not shown here.");
  await user.click(within(thread()).getByRole("link", { name: "Read them in History" }));
  expect(location.hash).toBe("#/A/history");
  page.unmount();
  show({ omitted: { tasks: 0, messages: 0 } });
  expect(thread()).not.toHaveTextContent("not shown here");
});

test("unknown results, tasks and quotes are named as not reported", async () => {
  const user = userEvent.setup();
  show({ messages: [
    note("m-1", { deliveries: [{ agent: "flint", state: "failed", reason: null }], taskId: "gone", replyTo: "older" }),
    note("m-2", { to: { kind: "agent", id: "sable" }, deliveries: [] })
  ] });
  await choose(user, /^Flint/);
  const item = within(thread()).getByRole("article");
  expect(results(item)).toEqual([["Flint", "Failed", "No reason reported"]]);
  expect(item).toHaveTextContent("a task that is not in this view");
  expect(item).toHaveTextContent("Answers a message that is not in this view");
  await choose(user, /^Sable/);
  expect(within(thread()).getByRole("article")).toHaveTextContent("No result reported for any recipient");
});

test("a role without a primary session takes a message that waits, and an unsupported service explains the disabled control", async () => {
  const user = userEvent.setup();
  const base = fixture("Normal day");
  const page = show({ agents: base.agents.map(agent => ({ ...agent, primary: agent.role !== "reviewer" && agent.primary })) });
  await user.click(within(composer()).getByRole("radio", { name: "A role" }));
  await user.selectOptions(within(composer()).getByLabelText(/^Role/), "reviewer");
  await user.type(field(), "Review the notes.");
  expect(sendButton()).not.toHaveAttribute("aria-disabled");
  expect(within(composer()).getByRole("list", { name: "Who gets it" })).toHaveTextContent(
    "No chat is the primary reviewer now. A message waits for the next one. If it still waits after two hours, it fails and is not sent.");
  await user.click(sendButton());
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^Send to Reviewer role/ }));
  expect(page.submit.mock.calls[0]![0]).toMatchObject({ kind: "message", to: { kind: "role", role: "reviewer" } });
  page.unmount();

  const { message: _, ...rest } = base.capabilities;
  show({ capabilities: rest });
  expect(sendButton()).toHaveAttribute("aria-disabled", "true");
  expect(sendButton()).toHaveAccessibleDescription("This workspace service does not support that action.");
  expect(within(composer()).getByText("This workspace service does not support that action.", { selector: ".callout" })).toBeVisible();
});

test("a revoked primary is offered neither as a role nor as an agent that can be reached", async () => {
  const user = userEvent.setup();
  const base = fixture("Normal day");
  // Also when a service still reports the position of a revoked agent.
  show({ agents: base.agents.map(agent => agent.id === "flint" ? { ...agent, session: null }
    : agent.id === "sable" ? { ...agent, session: { expires: base.now - 1, paused: false } } : agent) });
  await user.type(field(), "Stop the package.");
  const names = () => within(composer()).getByLabelText("Agent");
  expect(within(names()).getByRole("option", { name: "Flint, builder (no working session)" })).toBeInTheDocument();
  await user.selectOptions(names(), "flint");
  expect(sendButton()).toHaveAttribute("aria-disabled", "true");
  expect(sendButton()).toHaveAccessibleDescription("Flint cannot receive messages. It no longer has a working session.");
  // The service refuses a new text to an ended session, so none can be sent.
  expect(within(names()).getByRole("option", { name: "Sable, builder (working session ended)" })).toBeInTheDocument();
  await user.selectOptions(names(), "sable");
  expect(within(composer()).getByRole("list", { name: "Who gets it" })).toHaveTextContent(held.ended);
  expect(sendButton()).toHaveAttribute("aria-disabled", "true");
  expect(sendButton()).toHaveAccessibleDescription(`Sable cannot receive messages. ${held.ended}`);
  await user.click(within(composer()).getByRole("radio", { name: "A role" }));
  const role = within(composer()).getByLabelText(/^Role/);
  expect(within(role).getByRole("option", { name: "builder, no primary chat" })).toBeInTheDocument();
  await user.selectOptions(role, "builder");
  // The role is not the agent. Its text waits for the next primary, and Flint is not named.
  expect(sendButton()).not.toHaveAttribute("aria-disabled");
  const reached = within(composer()).getByRole("list", { name: "Who gets it" });
  expect(reached).toHaveTextContent(/No chat is the primary builder now\. A message waits for the next one/);
  expect(reached).not.toHaveTextContent("Flint");
});

test("a message to a vacated role is shown as waiting for the next primary until that one gets it", async () => {
  const { user, preview } = await open("Normal day");
  const role = (agentId: string, primary: boolean, operationId: string) => act(async () => {
    const { policyVersion } = await preview.snapshot();
    expect(await preview.submit({ kind: "role", agentId, role: "builder", primary, policyVersion, operationId, expectedVersion: 1 }))
      .toMatchObject({ status: "confirmed" });
  });
  await role("flint", false, "vacate");
  await user.click(within(composer()).getByRole("radio", { name: "A role" }));
  await user.selectOptions(within(composer()).getByLabelText(/^Role/), "builder");
  await send(user, "Pause new builds.", /^Send to Builder role/);
  const mine = (await within(thread()).findByText("Pause new builds.")).closest("article")!;
  expect(results(mine)).toEqual([["Next primary builder", "Waiting to be sent",
    "No agent is the primary builder now. It is sent after you choose one."]]);
  await role("sable", true, "fill");
  await waitFor(() => expect(results(mine)[0]!.slice(0, 2)).toEqual(["Sable", "Delivered"]), { timeout: 3000 });
});

const agentField = () => within(composer()).getByLabelText("Agent");
const notices = () => screen.getByRole("region", { name: "Results of your actions" });

test("reading another conversation never re-addresses a message that is being written", async () => {
  const { user, sent } = await open("Normal day");
  await user.selectOptions(agentField(), "sable");
  await user.type(field(), "Stop the bake now.");
  await choose(user, /^Iris/);
  expect(thread()).toHaveTextContent("To Iris");
  expect(agentField()).toHaveValue("sable");
  expect(composer()).toHaveTextContent("This draft goes to Sable, not to the conversation shown.");
  await user.click(within(thread()).getByRole("button", { name: "Show it" }));
  expect(thread()).toHaveTextContent("To Flint");
  expect(agentField()).toHaveValue("sable");
  // Emptying the text and writing again keeps the recipient too.
  await user.clear(field());
  expect(agentField()).toHaveValue("sable");
  await user.type(field(), "Stop the bake now.");
  await user.click(sendButton());
  await user.click(screen.getByRole("button", { name: "Send to Sable" }));
  await waitFor(() => expect(sent).toHaveBeenCalledOnce());
  expect(sent.mock.calls[0]![0]).toMatchObject({ to: { kind: "agent", id: "sable" }, text: "Stop the bake now." });
  // The thread then shows where it went.
  expect(await within(thread()).findByRole("article", { name: "Human instruction from You (operator)" }))
    .toHaveTextContent("Stop the bake now.");
  expect(thread()).toHaveTextContent("To Sable");
});

test("a started message moves to the conversation shown only when the operator says so", async () => {
  const { user } = await open("Normal day");
  await user.selectOptions(agentField(), "sable");
  await user.type(field(), "Wait.");
  await choose(user, /^Rowan, Wren/);
  expect(agentField()).toHaveValue("sable");
  await user.click(within(thread()).getByRole("button", { name: "Write to this conversation" }));
  expect(within(composer()).getByRole("radio", { name: "A group" })).toBeChecked();
  expect(within(composer()).getByRole("checkbox", { name: /^Rowan/ })).toBeChecked();
  expect(field()).toHaveValue("Wait.");
  expect(within(thread()).queryByRole("button", { name: "Write to this conversation" })).toBeNull();
  expect(composer()).not.toHaveTextContent("not to the conversation shown");
});

test("a message opened from another section addresses an empty draft only", async () => {
  const user = userEvent.setup();
  const page = show({ messages: [note("m-1", {}), note("m-2", { to: { kind: "agent", id: "sable" } })] });
  act(() => page.workspace().go("Messages", { message: "m-2" }));
  expect(thread()).toHaveTextContent("To Sable");
  expect(agentField()).toHaveValue("sable");
  await user.type(field(), "Half written");
  act(() => page.workspace().go("Messages", { message: "m-1" }));
  expect(thread()).toHaveTextContent("To Flint");
  expect(agentField()).toHaveValue("sable");
  expect(field()).toHaveValue("Half written");
});

test("a conversation chosen by its row keeps its address when its messages leave the view", async () => {
  const user = userEvent.setup();
  const page = show({});
  await choose(user, /^Heron/);
  page.update({ messages: [] });
  expect(thread()).toHaveTextContent("To Heron");
  expect(agentField()).toHaveValue("heron");
});

test("a linked task that leaves the view blocks sending until the link is removed", async () => {
  const user = userEvent.setup();
  const page = show({});
  const tasks = fixture("Normal day").tasks;
  await choose(user, /^Flint/);
  const link = within(composer()).getByLabelText("About a task (optional)");
  await user.selectOptions(link, "Package the canyon map");
  await user.type(field(), "Use the merged revision.");
  page.update({ tasks: tasks.filter(task => task.id !== "demo-1") });
  expect(link).toHaveValue("demo-1");
  expect(link).toHaveDisplayValue("A task that is not in this view");
  expect(sendButton()).toHaveAccessibleDescription(
    "The task that you linked is not in this view any more. Remove that link first.");
  await user.click(sendButton());
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.selectOptions(link, "No task");
  await user.click(sendButton());
  expect(screen.getByRole("dialog")).toHaveTextContent("AboutNo task");
  await user.click(screen.getByRole("button", { name: "Send to Flint" }));
  await waitFor(() => expect(page.submit).toHaveBeenCalledOnce());
  expect(page.submit.mock.calls[0]![0]).toMatchObject({ taskId: null });
});

test("a task that leaves the view while the preview is open cannot be sent unseen", async () => {
  const user = userEvent.setup();
  const page = show({});
  await choose(user, /^Flint/);
  await user.selectOptions(within(composer()).getByLabelText("About a task (optional)"), "Package the canyon map");
  await user.type(field(), "Use the merged revision.");
  await user.click(sendButton());
  page.update({ tasks: fixture("Normal day").tasks.filter(task => task.id !== "demo-1") });
  const dialog = screen.getByRole("dialog");
  expect(dialog).toHaveTextContent("The task that you linked is not in this view any more.");
  const confirm = within(dialog).getByRole("button", { name: "Send to Flint" });
  expect(confirm).toHaveAttribute("aria-disabled", "true");
  await user.click(confirm);
  expect(page.submit).not.toHaveBeenCalled();
});

async function loseAnswer(user: UserEvent, preview: PreviewSource) {
  await choose(user, /^Sable(?!,)/);
  preview.failNext("lost_reply");
  const dialog = await send(user, "Check the output folder.", /^Send to Sable/);
  await user.click(await within(dialog).findByRole("button", { name: "Close" }));
}

test("a retry from the notice clears the draft, so it cannot go out as a second message", async () => {
  const { user, preview, sent } = await open("Normal day");
  await loseAnswer(user, preview);
  expect(field()).toHaveValue("Check the output folder.");
  await user.click(within(notices()).getByRole("button", { name: "Retry same request" }));
  await waitFor(() => expect(field()).toHaveValue(""));
  expect(within(composer()).getByRole("status")).toHaveTextContent("Nothing was sent twice.");
  expect(sendButton()).toHaveAccessibleDescription("Write the message first.");
  expect(sent).toHaveBeenCalledTimes(2);
  expect(within(thread()).getAllByText("Check the output folder.")).toHaveLength(1);
});

test("dismissing the notice of a lost answer clears the draft once the message is in the thread", async () => {
  const { user, preview, sent } = await open("Normal day");
  await loseAnswer(user, preview);
  await user.click(within(notices()).getByRole("button", { name: /^Dismiss/ }));
  await waitFor(() => expect(field()).toHaveValue(""));
  expect(sendButton()).toHaveAttribute("aria-disabled", "true");
  expect(sent).toHaveBeenCalledOnce();
  expect(within(thread()).getAllByText("Check the output folder.")).toHaveLength(1);
});

test("a lost message that never arrived keeps its draft and can be sent again after the notice is dismissed", async () => {
  const { user, sent } = await open("Normal day");
  await choose(user, /^Sable(?!,)/);
  sent.mockResolvedValueOnce({ status: "unknown", message: "The request never left." });
  const dialog = await send(user, "Check the output folder.", /^Send to Sable/);
  await user.click(await within(dialog).findByRole("button", { name: "Close" }));
  expect(sendButton()).toHaveAccessibleDescription(/cannot be sent twice/);
  await user.click(within(notices()).getByRole("button", { name: /^Dismiss/ }));
  expect(field()).toHaveValue("Check the output folder.");
  expect(sendButton()).not.toHaveAttribute("aria-disabled");
  expect(within(thread()).queryByText("Check the output folder.")).toBeNull();
});

test("a refused retry is announced as an alert", async () => {
  const { user, sent } = await open("Normal day");
  await choose(user, /^Sable(?!,)/);
  sent.mockResolvedValueOnce({ status: "unknown", message: "The request never left." });
  const dialog = await send(user, "Check the output folder.", /^Send to Sable/);
  await user.click(await within(dialog).findByRole("button", { name: "Close" }));
  sent.mockResolvedValueOnce({ status: "denied", code: "frozen", message: "Everything is frozen." });
  await user.click(within(composer()).getByRole("button", { name: "Retry same request" }));
  expect(await within(composer()).findByRole("alert")).toHaveTextContent("Not sent. Everything is frozen.");
  expect(field()).toHaveValue("Check the output folder.");
});

const rows = () => within(within(composer()).getByText(/^No answer\. It may|^Nothing here waits/).closest<HTMLElement>(".callout")!)
  .getAllByRole("listitem");
async function loseTwo() {
  const page = await open("Normal day");
  await choose(page.user, /^Sable(?!,)/);
  for (const text of ["First text.", "Second text."]) {
    page.sent.mockResolvedValueOnce({ status: "unknown", message: "The request never left." });
    await page.user.clear(field());
    const dialog = await send(page.user, text, /^Send to Sable/);
    await page.user.click(await within(dialog).findByRole("button", { name: "Close" }));
  }
  return page;
}
const retryIn = (row: HTMLElement) => within(row).getByRole("button", { name: "Retry same request" });

test.each([
  [{ status: "confirmed", duplicate: false, version: 9, summary: "Sent." } as const, "Recorded now. Sent.", "status"],
  [{ status: "denied", code: "frozen", message: "Everything is frozen." } as const, "Not sent. Everything is frozen.", "alert"]
])("an answered retry stays in its row until the operator acts outside the list: $status", async (answer, text, role) => {
  const { user, sent } = await loseTwo();
  expect(rows().map(row => row.querySelector("span")!.textContent)).toEqual(["“First text.” to Sable", "“Second text.” to Sable"]);
  const [first, second] = rows();
  sent.mockResolvedValueOnce(answer);
  await user.click(retryIn(first!));
  expect(await within(first!).findByRole(role)).toHaveTextContent(text);
  expect(rows()).toEqual([first, second]);
  // The same point again is the row, which does nothing.
  await user.click(first!);
  expect(sent).toHaveBeenCalledTimes(3);
  expect(rows()).toEqual([first, second]);
  await user.click(screen.getByRole("heading", { name: "Messages" }));
  expect(rows()).toEqual([second]);
});

test("the keyboard stays on the row of its retry, so a second Enter sends nothing", async () => {
  const { user, sent } = await loseTwo();
  const [first, second] = rows();
  sent.mockResolvedValueOnce({ status: "confirmed", duplicate: false, version: 9, summary: "Sent." });
  retryIn(first!).focus();
  await user.keyboard("{Enter}");
  await waitFor(() => expect(first).toHaveFocus());
  await user.keyboard("{Enter}");
  expect(sent).toHaveBeenCalledTimes(3);
  await user.tab();
  expect(retryIn(second!)).toHaveFocus();
  expect(rows()).toEqual([first, second]);
});

test("a retry without an answer says so in its row, and the list keeps its place when the page above it changes", async () => {
  const { user, sent } = await loseTwo();
  const page = document.getElementById("content")!, box = rows()[0]!.closest<HTMLElement>(".callout")!;
  let above = 300;
  box.getBoundingClientRect = () => new DOMRect(0, above - page.scrollTop, 600, 200);
  sent.mockImplementationOnce(async () => { above = 420; return { status: "unknown", message: "Lost." }; });
  await user.click(retryIn(rows()[1]!));
  expect(await within(rows()[1]!).findByText(/^Tried again at \d\d:\d\d\.$/)).toBeVisible();
  expect(page.scrollTop).toBe(120);
  expect(page.style.getPropertyValue("overflow-anchor")).toBe("none");
});

test("arrow keys through the address kinds keep the chosen agent", async () => {
  const { user } = await open("Normal day");
  await user.selectOptions(agentField(), "sable");
  within(composer()).getByRole("radio", { name: "One agent" }).focus();
  await user.keyboard("{ArrowRight}");
  expect(within(composer()).getByRole("radio", { name: "A role" })).toBeChecked();
  await user.keyboard("{ArrowRight}");
  expect(within(composer()).getByRole("radio", { name: "A group" })).toBeChecked();
  expect(within(composer()).getByRole("checkbox", { name: /^Sable/ })).toBeChecked();
  await user.keyboard("{ArrowLeft}{ArrowLeft}");
  expect(agentField()).toHaveValue("sable");
});

test("a message of an agent cannot be shown turned around, and one that the operator wrote here stays as written", async () => {
  show({ messages: [note("m-1", { text: "open \u202etxt.exe" }), note("m-2", { sender: "operator", text: "mine \u202etxt" })] });
  await choose(userEvent.setup(), /Flint/i);
  const found = [...document.querySelectorAll(".msg-text")].map(item => item.textContent);
  expect(found).toContain("open \\u202etxt.exe");
  expect(found).toContain("mine \u202etxt");
});

test("the simple reasons for a disabled send are visible next to it", async () => {
  const { user } = await open("Normal day");
  const hint = () => sendButton().parentElement!.querySelector("[aria-hidden=true]");
  expect(hint()).toHaveTextContent("Choose an agent first.");
  await user.selectOptions(agentField(), "sable");
  expect(hint()).toHaveTextContent("Write the message first.");
  await user.type(field(), "Ready");
  expect(hint()).toBeNull();
});

test("a sender or a time that was not reported does not break the thread", async () => {
  const user = userEvent.setup();
  show({ messages: [note("m-1", { sender: "ghost", at: Number.NaN })] });
  await choose(user, /^Flint/);
  const item = within(thread()).getByRole("article");
  expect(item).toHaveTextContent("ghost");
  expect(item).toHaveTextContent("not in this workspace now");
  expect(item).toHaveTextContent("Time not reported");
});

test("a group with an agent that left the workspace can be repaired in place", async () => {
  const user = userEvent.setup();
  show({ messages: [note("m-1", { to: { kind: "group", ids: ["flint", "sable", "ghost"] } })] });
  await choose(user, /^Flint, Sable, ghost/);
  await user.type(field(), "Hold on.");
  expect(sendButton()).toHaveAccessibleDescription("ghost is not in this workspace now.");
  await user.click(within(composer()).getByRole("checkbox", { name: "ghost (not in this workspace)" }));
  expect(within(composer()).queryByRole("checkbox", { name: /ghost/ })).toBeNull();
  expect(sendButton()).not.toHaveAttribute("aria-disabled");
  expect(field()).toHaveValue("Hold on.");
});

test("the composer says why a message would wait, in the words of the service", async () => {
  const base = fixture("Normal day");
  const flint = base.agents.find(agent => agent.id === "flint")!;
  const machines = (change: object) => base.machines.map(machine => machine.id === flint.machine ? { ...machine, ...change } : machine);
  const earlier = { messages: [{ ...note("first", {}), to: { kind: "agent" as const, id: "flint" },
    deliveries: [{ agent: "flint", state: "queued" as const, reason: held.frozenThere }] }] };
  const cases: [Partial<WorkspaceView>, string][] = [[{ frozen: true }, held.frozen], [{ machines: machines({ trust: "changed" }) }, held.untrusted],
    [{ machines: machines({ connected: false }) }, held.offline], [earlier, held.frozenThere]];
  for (const [change, reason] of cases) {
    const { unmount } = show({ messages: [note("hello", {})], ...change });
    await userEvent.setup().selectOptions(within(composer()).getByLabelText("Agent"), "flint");
    expect(within(composer()).getByRole("list", { name: "Who gets it" }))
      .toHaveTextContent(`A message waits. ${reason} If it still waits after two hours, it fails and is not sent.`);
    unmount();
  }
});

test("a role whose session ended is offered, and its text waits", async () => {
  const base = fixture("Normal day");
  show({ agents: base.agents.map(agent => agent.id === "flint" ? { ...agent, session: { expires: base.now - 1, paused: false } } : agent) });
  const user = userEvent.setup();
  await user.click(within(composer()).getByRole("radio", { name: "A role" }));
  const role = within(composer()).getByLabelText(/^Role/);
  expect(within(role).getByRole("option", { name: "builder, primary chat Flint (working session ended, a message waits)" })).toBeInTheDocument();
  await user.selectOptions(role, "builder");
  await user.type(field(), "For whoever builds.");
  expect(sendButton()).not.toHaveAttribute("aria-disabled");
});

test("a text between agents says so, and an answer to the operator does not", async () => {
  const user = userEvent.setup();
  show({ messages: [note("m-1", {}), note("m-2", { to: { kind: "agent", id: "operator" } })] });
  await choose(user, /^Flint/);
  expect(within(thread()).getByText("Between agents")).toBeVisible();
  await choose(user, /^You/);
  expect(within(thread()).getByText("m-2")).toBeVisible();
  expect(within(thread()).queryByText("Between agents")).toBeNull();
});

// Built here so no file holds anything that looks like a real credential.
const token = "gh" + "p_" + "aBcDeFgHiJkLmNoPqRsTuVwXyZ0123";
const joined = "Joined chats";
const outcomes = (sent: { mock: { results: { value: unknown }[] } }) => Promise.all(sent.mock.results.map(item => item.value));

test("a text that looks like a secret is sent only after its own tick, and the thread and the history say so", async () => {
  const { user, sent } = await open(joined);
  await user.click(within(composer()).getByRole("radio", { name: "One agent" }));
  await user.selectOptions(within(composer()).getByRole("combobox", { name: "Agent" }), "iris");
  await user.type(field(), `Use ${token} once.`);
  await user.click(sendButton());
  let dialog = within(screen.getByRole("dialog", { name: "Send this instruction" }));
  const warning = dialog.getByRole("group", { name: "This message looks like it holds a secret" });
  expect(warning).toHaveTextContent("This message looks like it holds a GitHub token.");
  for (const part of [/A message of an agent that looks like this is refused/, /stored on this computer as you wrote it.*on this page and in the history.*you cannot delete it/,
    /handed to Iris, and to no other chat\. A chat gives what it reads to the provider of its model/,
    /The chat keeps it in its own conversation, and can pass it on\. If it is a real key, replace it afterwards\./, /The history says that you confirmed it/]) expect(warning).toHaveTextContent(part);
  expect(warning).not.toHaveTextContent(token);
  const confirm = () => dialog.getByRole("button", { name: "Send to Iris" });
  const tick = () => dialog.getByRole("checkbox", { name: "Send exactly this message to Iris, with the part that looks like a secret." });
  expect(tick()).not.toBeChecked();
  expect(confirm()).toHaveAttribute("aria-disabled", "true");
  await user.click(confirm());
  expect(sent).not.toHaveBeenCalled();
  await user.click(tick());
  expect(confirm()).not.toHaveAttribute("aria-disabled", "true");
  // The tick is for this one text. It is gone when the dialog opens again.
  await user.click(dialog.getByRole("button", { name: "Keep as is" }));
  await user.click(sendButton());
  dialog = within(screen.getByRole("dialog", { name: "Send this instruction" }));
  expect(tick()).not.toBeChecked();
  await user.click(tick());
  await user.click(confirm());
  expect(sent.mock.calls[0]![0]).toMatchObject({ kind: "message", text: `Use ${token} once.`, secretConfirmedFor: ["iris"] });
  expect(await outcomes(sent)).toMatchObject([{ status: "confirmed" }]);
  const article = within(thread()).getByText(`Use ${token} once.`).closest("article")!;
  expect(article).toHaveTextContent("It looks like it holds a secret. You confirmed that it should be sent.");
  const { entries } = await source!.history({ limit: 1 });
  expect(entries[0]).toMatchObject({ summary: `Use ${token} once.`, evidence: "It looks like it holds a secret. The operator was warned and confirmed that it should be sent." });

  // An ordinary text asks nothing and carries nothing.
  await send(user, "Thank you.", /^Send to Iris/);
  expect(sent.mock.calls[1]![0]).not.toHaveProperty("secretConfirmedFor");
  expect(within(thread()).getByText("Thank you.").closest("article")).not.toHaveTextContent("looks like it holds a secret");
});

test("a text that looks like a secret cannot be sent to another computer", async () => {
  const { user, sent, preview } = await open("Normal day");
  await user.click(within(composer()).getByRole("radio", { name: "A group" }));
  for (const name of [/^Flint/, /^Iris/]) await user.click(within(composer()).getByRole("checkbox", { name }));
  await user.type(field(), `Use ${token} once.`);
  const why = /This message looks like it holds a GitHub token\. Such a message is never sent to another computer, and Flint is not on this one, or that is not known/;
  expect(composer()).toHaveTextContent(why);
  expect(sendButton()).toHaveAttribute("aria-disabled", "true");
  expect(sent).not.toHaveBeenCalled();
  // The service refuses it too, whatever a page sends.
  const { version } = await preview.snapshot();
  const intent = { kind: "message", to: { kind: "agent", id: "flint" }, text: `Use ${token} once.`, taskId: null, replyTo: null,
    ackRequested: false, expectedVersion: version } as const;
  expect(await preview.submit({ ...intent, operationId: "one" })).toMatchObject({ status: "denied", code: "invalid" });
  expect(await preview.submit({ ...intent, operationId: "two", secretConfirmedFor: ["flint"] })).toMatchObject({ status: "denied", code: "forbidden" });
  await user.clear(field());
  await user.type(field(), "Use the usual one.");
  expect(sendButton()).not.toHaveAttribute("aria-disabled", "true");
});

test("for a role the warning says who gets it and that it stays here", async () => {
  const { user } = await open(joined);
  await user.click(within(composer()).getByRole("radio", { name: "A role" }));
  await user.selectOptions(within(composer()).getByRole("combobox", { name: /^Role/ }), "orchestrator");
  await user.type(field(), `Use ${token} once.`);
  await user.click(sendButton());
  const dialog = within(screen.getByRole("dialog", { name: "Send this instruction" }));
  const warning = dialog.getByRole("group", { name: "This message looks like it holds a secret" });
  expect(warning).toHaveTextContent("It is handed to Iris, the primary orchestrator, and to no other chat.");
  expect(warning).toHaveTextContent("If the role goes to another agent before Iris reads it, the message fails and nobody gets it.");
  expect(dialog.getByRole("checkbox", { name: "Send exactly this message to Iris, the primary orchestrator, with the part that looks like a secret." })).not.toBeChecked();
});

test("such a text cannot go to a role that nobody holds, before the dialog and in it", async () => {
  const { user, sent, preview } = await open(joined);
  await user.click(within(composer()).getByRole("radio", { name: "A role" }));
  await user.selectOptions(within(composer()).getByRole("combobox", { name: /^Role/ }), "orchestrator");
  await user.type(field(), `Use ${token} once.`);
  await user.click(sendButton());
  const dialog = within(screen.getByRole("dialog"));
  await user.click(dialog.getByRole("checkbox", { name: /^Send exactly this message/ }));
  const { version, policyVersion } = await preview.snapshot();
  await act(async () => { await preview.submit({ kind: "revoke", agentId: "iris", policyVersion, operationId: "gone", expectedVersion: version }); });
  const why = "No agent with a working session is the primary orchestrator now, so nobody can be named who would read this message.";
  expect(screen.getByRole("dialog")).toHaveTextContent(why);
  expect(dialog.queryByRole("checkbox")).toBeNull();
  await user.click(dialog.getByRole("button", { name: /^Send to/ }));
  await user.click(dialog.getByRole("button", { name: "Keep as is" }));
  expect(sent.mock.calls.filter(([intent]) => intent.kind === "message")).toEqual([]);
  expect(composer()).toHaveTextContent(why);
  expect(sendButton()).toHaveAttribute("aria-disabled", "true");
  // Any other message still waits for the next one.
  await user.clear(field());
  await user.type(field(), "Hello.");
  expect(sendButton()).not.toHaveAttribute("aria-disabled", "true");
});

test("a retry of a confirmed text is refused when another agent would read it now, and needs a new tick", async () => {
  const { user, preview, sent } = await open(joined);
  // Lost on the way, so the service never had it.
  sent.mockResolvedValueOnce({ status: "unknown", message: "No answer." });
  await user.click(within(composer()).getByRole("radio", { name: "A role" }));
  await user.selectOptions(within(composer()).getByRole("combobox", { name: /^Role/ }), "orchestrator");
  await user.type(field(), `Use ${token} once.`);
  await user.click(sendButton());
  const dialog = () => within(screen.getByRole("dialog"));
  const tick = () => dialog().getByRole("checkbox", { name: /^Send exactly this message/ });
  await user.click(tick());
  await user.click(dialog().getByRole("button", { name: /^Send to/ }));
  await user.click(await dialog().findByRole("button", { name: "Close" }));
  // Neither the list nor the notice repeats a part of it.
  const named = "A message that looks like it holds a secret, to Orchestrator role";
  const row = () => rows()[0]!;
  const quoted = () => [row(), notices()].some(area => area.outerHTML.includes(token.slice(0, 12)));
  expect(row()).toHaveTextContent(named);
  expect(within(notices()).getByRole("article", { name: /A message that looks like it holds a secret, to/ })).toBeVisible();
  expect(quoted()).toBe(false);
  const { version, policyVersion } = await preview.snapshot();
  await act(async () => { await preview.submit({ kind: "role", agentId: "sable", role: "orchestrator", primary: true,
    policyVersion, operationId: "moved", expectedVersion: version }); });
  sent.mockClear();
  await user.click(within(composer()).getByRole("button", { name: "Retry same request" }));
  expect(sent.mock.calls[0]![0]).toMatchObject({ secretConfirmedFor: ["iris"] });
  expect(await outcomes(sent)).toMatchObject([{ status: "denied", code: "stale" }]);
  expect(await within(composer()).findByRole("alert")).toHaveTextContent("Who would read this message changed since you confirmed it. Look again at who gets it, then confirm it again.");
  expect((await preview.snapshot()).messages.some(message => message.text.includes(token))).toBe(false);
  expect(row()).toHaveTextContent(/^A message that looks like it holds a secret, to .*Not sent\./);
  expect(quoted()).toBe(false);
  // The draft is still there, and the dialog names the new one without a tick.
  expect(field()).toHaveValue(`Use ${token} once.`);
  await user.click(sendButton());
  expect(tick()).not.toBeChecked();
  expect(tick()).toHaveAccessibleName(/to Sable, the primary orchestrator/);
  await user.click(tick());
  await user.click(dialog().getByRole("button", { name: /^Send to/ }));
  expect(sent.mock.calls.at(-1)![0]).toMatchObject({ secretConfirmedFor: ["sable"] });
  expect((await outcomes(sent)).at(-1)).toMatchObject({ status: "confirmed" });
});

test("a retry of a confirmed text repeats the same request, with its confirmation", async () => {
  const { user, preview, sent } = await open(joined);
  await choose(user, /^Iris(?!,)/);
  preview.failNext("lost_reply");
  await user.type(field(), `Use ${token} once.`);
  await user.click(sendButton());
  const dialog = within(screen.getByRole("dialog", { name: "Send this instruction" }));
  await user.click(dialog.getByRole("checkbox", { name: /^Send exactly this message/ }));
  await user.click(dialog.getByRole("button", { name: "Send to Iris" }));
  await user.click(await dialog.findByRole("button", { name: "Close" }));
  await user.click(within(notices()).getByRole("button", { name: "Retry same request" }));
  await waitFor(() => expect(field()).toHaveValue(""));
  expect(sent.mock.calls[1]![0]).toEqual(sent.mock.calls[0]![0]);
  expect(within(thread()).getAllByText(`Use ${token} once.`)).toHaveLength(1);
});

test("the tick ends when the text, the address or the agent that it reaches changes while the dialog is open", async () => {
  const { user, sent, preview } = await open(joined);
  const write = (value: string) => fireEvent.change(document.getElementById("message-text")!, { target: { value } });
  const tick = () => within(screen.getByRole("dialog")).getByRole("checkbox", { name: /^Send exactly this message/ });
  const confirm = () => within(screen.getByRole("dialog")).getByRole("button", { name: /^Send to/ });
  const untickedNow = () => {
    expect(tick()).not.toBeChecked();
    expect(confirm()).toHaveAttribute("aria-disabled", "true");
  };
  await user.click(within(composer()).getByRole("radio", { name: "One agent" }));
  const agent = within(composer()).getByRole("combobox", { name: "Agent" });
  await user.selectOptions(agent, "iris");
  await user.type(field(), `Use ${token} once.`);
  await user.click(sendButton());
  await user.click(tick());
  expect(tick()).toBeChecked();
  write(`Use ${token} twice.`);
  untickedNow();
  await user.click(tick());
  fireEvent.change(agent, { target: { value: "sable" } });
  untickedNow();
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Keep as is" }));

  // The address stays the same, and another agent becomes the primary of the role.
  await user.click(within(composer()).getByRole("radio", { name: "A role" }));
  await user.selectOptions(within(composer()).getByRole("combobox", { name: /^Role/ }), "orchestrator");
  await user.click(sendButton());
  await user.click(tick());
  expect(tick()).toBeChecked();
  const { version, policyVersion } = await preview.snapshot();
  await act(async () => { expect(await preview.submit({ kind: "role", agentId: "sable", role: "orchestrator", primary: true,
    policyVersion, operationId: "elsewhere", expectedVersion: version })).toMatchObject({ status: "confirmed" }); });
  untickedNow();
  expect(sent.mock.calls.filter(([intent]) => intent.kind === "message")).toEqual([]);
});

test("the dialog of such a text names whom it reaches now, and says that this changed and needs a new tick", async () => {
  const { user, sent, preview } = await open(joined);
  const dialog = () => within(screen.getByRole("dialog"));
  const names = () => dialog().getByRole("list", { name: "Who gets it" }).textContent;
  const tick = () => dialog().getByRole("checkbox", { name: /^Send exactly this message/ });
  const lead = async (agentId: string) => {
    const { version, policyVersion } = await preview.snapshot();
    await act(async () => { expect(await preview.submit({ kind: "role", agentId, role: "orchestrator", primary: true,
      policyVersion, operationId: `lead-${agentId}-${version}`, expectedVersion: version })).toMatchObject({ status: "confirmed" }); });
  };
  const { agents } = (await preview.snapshot());
  const first = agents.find(agent => agent.role === "orchestrator" && agent.primary)!;
  await user.click(within(composer()).getByRole("radio", { name: "A role" }));
  await user.selectOptions(within(composer()).getByRole("combobox", { name: /^Role/ }), "orchestrator");
  await user.type(field(), `Use ${token} once.`);
  await user.click(sendButton());
  expect(names()).toContain(first.name);
  expect(dialog().queryByText(/changed while this was open/)).toBeNull();
  await user.click(tick());
  await lead("sable");
  expect(names()).toContain("Sable");
  expect(names()).not.toContain(first.name);
  expect(dialog().getByRole("status")).toHaveTextContent("Who gets this changed while this was open. Now it is Sable. A tick from before does not count.");
  expect(tick()).not.toBeChecked();
  // The first agent is back. Its old tick is not.
  await lead(first.id);
  expect(names()).toContain(first.name);
  expect(dialog().getByRole("status")).toHaveTextContent(`Now it is ${first.name}.`);
  expect(tick()).not.toBeChecked();
  await user.click(tick());
  await user.click(dialog().getByRole("button", { name: /^Send to/ }));
  expect(sent.mock.calls.at(-1)![0]).toMatchObject({ kind: "message", secretConfirmedFor: [first.id] });
  // Opened again, nothing has changed yet.
  await user.type(field(), `Use ${token} again.`);
  await user.click(sendButton());
  expect(dialog().queryByText(/changed while this was open/)).toBeNull();
});

test("a confirmation names the text, the address and the agents that it reaches, each on its own", () => {
  const view = fixture("Normal day");
  const role = { kind: "role", role: "builder" } as const;
  const choice = secretChoice(view, role, "One.");
  expect(secretChoice(view, role, "One.")).toBe(choice);
  expect(secretChoice(view, role, "Two.")).not.toBe(choice);
  // The same text to the same agent, once by the role and once by its name.
  const [holder] = view.agents.filter(agent => agent.role === "builder" && agent.primary);
  expect(secretChoice(view, { kind: "agent", id: holder!.id }, "One.")).not.toBe(choice);
  const moved = { ...view, agents: view.agents.map(agent => agent.role === "builder" ? { ...agent, primary: agent.id === "sable" } : agent) };
  expect(holder!.id).not.toBe("sable");
  expect(secretChoice(moved, role, "One.")).not.toBe(choice);
});

test("a confirmed text that waits is shown as the service reports it, whatever its age", async () => {
  const { now } = fixture("Normal day");
  const text = `Use ${token} once.`;
  const waiting = (hours: number, state: "queued" | "failed", reason: string): Partial<WorkspaceView> => ({
    textWait: { hours, mostHours: 48, waitingSince: state === "queued" ? [now - 3 * 3_600_000] : [] },
    messages: [note("m-1", { sender: "operator", kind: "instruction", to: { kind: "agent", id: "iris" }, text, at: now - 3 * 3_600_000,
      secretConfirmed: true, deliveries: [{ agent: "iris", state, reason }] })]
  });
  const { update } = show(waiting(6, "queued", "It is busy."));
  await choose(userEvent.setup(), /^Iris/);
  const article = () => within(thread()).getByText(text).closest("article")!;
  expect(results(article())).toEqual([["Iris", "Waiting to be sent", "It is busy."]]);
  expect(article()).toHaveTextContent("Has waited for 3 h");
  expect(article()).toHaveTextContent("You confirmed that it should be sent.");
  update(waiting(2, "failed", "Not sent. It waited longer than a message may wait. Send it again if it still applies."));
  expect(results(article())[0]![2]).toMatch(/waited longer than a message may wait/);
  expect(article()).not.toHaveTextContent("Has waited for");
});
