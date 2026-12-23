import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { Message, Scenario, WorkspaceSource, WorkspaceView } from "../../contracts";
import { fixture } from "../../fixtures";
import { createPreview, type PreviewSource } from "../../preview";
import { WorkspaceProvider, writeHash } from "../../shared/workspace";
import { App } from "../../shell/app";
import { sections } from "./index";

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
// One fixed view, for states that no scenario seeds.
function show(change: Partial<WorkspaceView>) {
  const view = { ...fixture("Normal day"), ...change };
  const fixed: WorkspaceSource = {
    snapshot: async () => view, subscribe: () => () => {}, watchConnection: () => () => {},
    submit: async () => ({ status: "unknown", message: "No service." }),
    history: async () => ({ entries: [], next: null }), close() {}
  };
  location.hash = "#/A/messages";
  const { Messages } = sections;
  return render(<WorkspaceProvider source={fixed} view={view} connection={{ state: "online" }}>
    <Messages /></WorkspaceProvider>);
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
    ["Flint", "Waiting to be sent", "Flint is offline. It is sent when the machine is back."],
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
    ["Flint", "Delivered", "Received. No acknowledgment yet."],
    ["Sable", "Delivered", "Received. No acknowledgment yet."],
    ["Moss", "Accepted", "Took it on."]
  ]);
  const reached = within(composer()).getByRole("list", { name: "Who gets it" });
  expect(within(reached).getAllByRole("listitem").map(row => row.textContent))
    .toEqual(["FlintOut of quota", "SableOut of quota", "MossWorking"]);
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
  expect(results(mine)).toEqual([["Flint", "Waiting to be sent", "Flint is offline. It is sent when the machine is back."]]);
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
  await waitFor(() => expect(results(mine)).toEqual([["Sable", "Delivered", "Received. No acknowledgment yet."]]),
    { timeout: 3000 });
  await waitFor(() => expect(results(mine)).toEqual([["Sable", "Acknowledged", "Confirmed receipt. This is not acceptance."]]),
    { timeout: 3000 });
  expect(within(mine).queryByText("Accepted")).toBeNull();
});

test("role and group addressing send the chosen address and show each recipient", async () => {
  const { user, sent } = await open("Normal day");
  await user.click(within(composer()).getByRole("radio", { name: "A role" }));
  expect(sendButton()).toHaveAccessibleDescription("Choose a role first.");
  await user.selectOptions(within(composer()).getByLabelText(/^Role/), "builder");
  expect(thread()).toHaveTextContent("Reaches only its primary session, now Flint.");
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
  expect(await within(composer()).findByRole("status")).toHaveTextContent("nothing was sent twice");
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
  expect(screen.getByRole("dialog")).toHaveTextContent("You already sent this exact text to Rowan, Moss");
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
  await user.click(screen.getByRole("radio", { name: /^B/ }));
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

test("omitted older messages are counted with a link to History", async () => {
  const user = userEvent.setup();
  const page = show({ omitted: { tasks: 0, messages: 12 } });
  expect(thread()).toHaveTextContent("12 older messages are not shown here.");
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

test("a role without a primary session and an unsupported service both explain the disabled control", async () => {
  const user = userEvent.setup();
  const base = fixture("Normal day");
  const page = show({ agents: base.agents.map(agent => ({ ...agent, primary: agent.role !== "reviewer" && agent.primary })) });
  await user.click(within(composer()).getByRole("radio", { name: "A role" }));
  await user.selectOptions(within(composer()).getByLabelText(/^Role/), "reviewer");
  await user.type(field(), "Review the notes.");
  expect(sendButton()).toHaveAccessibleDescription("No session is primary for this role now. Choose one in Agents first.");
  page.unmount();

  const { message: _, ...rest } = base.capabilities;
  show({ capabilities: rest });
  expect(sendButton()).toHaveAttribute("aria-disabled", "true");
  expect(sendButton()).toHaveAccessibleDescription("This workspace service does not support that action.");
  expect(within(composer()).getByText("This workspace service does not support that action.", { selector: ".callout" })).toBeVisible();
});
