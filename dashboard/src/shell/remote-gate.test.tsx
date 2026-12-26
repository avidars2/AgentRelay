// Every screen of the remote page through the double of the preview: words, focus and title.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createPreview } from "../preview";
import { screens } from "../preview/remote-page";
import { App } from "./app";
import { OverlayRoot } from "../components/overlay";
import { RemoteGate } from "./remote-gate";
import { RevokeAll } from "./remote-revoke";
import { failures } from "./remote-words";

beforeEach(() => { location.hash = "#/B/overview"; });
afterEach(cleanup);
const start = (query: string) => {
  const source = createPreview(location.hash, query);
  render(<App source={source} />);
  return source.page;
};

test("every screen has a title of its own and a sentence, gets the focus and names itself in the tab", async () => {
  const page = start("?remote&screen=not-added")!;
  await screen.findByRole("heading", { level: 1 });
  const titles = new Set<string>();
  for (const name of page.double!.names.filter(name => name !== "The workspace")) {
    // Another control has the focus, as after a tap.
    act(() => { screen.getByLabelText(/^Only in the preview/).focus(); });
    act(() => page.double!.show("The workspace"));
    act(() => page.double!.show(name));
    const main = screen.getByRole("main"), title = screen.getByRole("heading", { level: 1 }).textContent!;
    titles.add(title);
    expect(main, name).toHaveFocus();
    expect(main).toHaveAccessibleName(title);
    expect(document.title).toBe(`${title} · AgentRelay`);
    expect(main.querySelector("p")!.textContent!.length, name).toBeGreaterThan(20);
    expect(main.textContent, name).not.toMatch(screens[name] ? /undefined|null|\blinked\b|computer|enrol/i : /undefined|null|\blinked\b|enrol/i);
    // Nothing of the workspace stands beside it.
    expect(document.body, name).not.toHaveTextContent("River Studio");
  }
  expect(titles.size).toBeGreaterThan(20);
});

test("a change from one screen to the next moves the focus, and one within a screen does not", async () => {
  const page = start("?remote&screen=password")!;
  const field = await screen.findByLabelText("Your password");
  act(() => field.focus());
  act(() => page.double!.show("Password, wrong"));
  expect(field).toHaveFocus();
  expect(screen.getByRole("alert")).toHaveTextContent("This was not proved.");
  act(() => page.double!.show("Revoked"));
  expect(screen.getByRole("main")).toHaveFocus();
});

test("the design of the address stays, and without a screen in the address the preview is as before", async () => {
  start("?remote&screen=revoked");
  await screen.findByRole("heading", { name: "Remote access is revoked" });
  expect(document.querySelector(".gate")).toHaveClass("theme-b");
  cleanup();
  expect(start("?remote")).toBeUndefined();
  expect(await screen.findByRole("button", { name: "Freeze all" })).toBeInTheDocument();
  expect(createPreview(location.hash, "?screen=revoked").page).toBeUndefined();
});

test("only a failure that a new link can help offers the field", async () => {
  const page = start("?remote&screen=not-added")!;
  await screen.findByRole("heading", { level: 1 });
  for (const [why, { link }] of Object.entries(failures)) {
    act(() => page.double!.show(`Failed, ${why}`));
    expect(screen.queryByLabelText(/^The link from the machine/) !== null, why).toBe(link);
  }
  expect(Object.entries(failures).filter(([, { link }]) => !link).map(([why]) => why)).toEqual(["framed", "too_old", "tags"]);
});

test("each of these says what happened and what is left to do", async () => {
  const page = start("?remote&screen=not-added")!;
  await screen.findByRole("heading", { level: 1 });
  const says: [string, ...string[]][] = [
    ["Revoked", "It has ended for all your remote browsers.", "The machine shows whether this is saved.", "It comes back only at the machine."],
    ["Failed, not_saved", "this browser could not keep its key. So it does not get in.", "If this browser is there, remove it."],
    ["Failed, no_passkey", "Then make a new link at the machine."],
    ["Failed, added before", "If this browser had been added before, that may not work any more."]
  ];
  for (const [name, ...texts] of says) {
    act(() => page.double!.show(name));
    for (const text of texts) expect(screen.getByRole("main"), name).toHaveTextContent(text);
  }
  // Without anything behind it there was no entry from before.
  act(() => page.double!.show("Failed, not_saved"));
  expect(screen.getByRole("main")).not.toHaveTextContent("had been added before");
});

test("a pasted link that is not taken leaves the field and is told as dropped", () => {
  const { page } = createPreview(location.hash, "?remote&screen=not-added");
  render(<RemoteGate page={{ ...page!, enrol: { ...page!.enrol, take: () => false } }} screen={{ at: "not_added", why: "none" }} gone={undefined} theme="theme-plain" />);
  const field = screen.getByLabelText(/^The link from the machine/);
  fireEvent.change(field, { target: { value: "https://agents.example.com/#enrol=x" } });
  fireEvent.click(screen.getByRole("button", { name: "Use this link" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Another link is in use, so this one was dropped.");
  expect(field).toHaveValue("");
});

test("when the page cannot ask, the question stays open and says that nothing was sent", () => {
  const { page } = createPreview(location.hash, "?remote&screen=no-view-connected");
  render(<OverlayRoot><RevokeAll page={{ ...page!, revoke: { ...page!.revoke, ask: () => false } }} /></OverlayRoot>);
  fireEvent.click(screen.getByRole("button", { name: "Revoke all" }));
  const dialog = screen.getByRole("dialog", { name: "Revoke all remote access" });
  fireEvent.click([...dialog.querySelectorAll("button")].at(-1)!);
  expect(dialog).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("This page cannot ask for that now. Nothing was sent.");
});

test("the screens of a revoke say only what the page knows", async () => {
  const page = start("?remote&screen=not-added")!;
  await screen.findByRole("heading", { level: 1 });
  const says: [string, string[], string[]][] = [
    ["Revoke all, done", ["This did not freeze the work."], ["Agents keep working"]],
    ["Switched off, revoke not confirmed", ["That does not freeze the work."], ["Agents keep working"]],
    ["Revoke all, let back in since", ["does not carry out this request now. An earlier try may have ended it."], ["since you asked", "did nothing"]],
    ["Revoke all, not connected", ["This page is not connected, so nothing has left it yet.", "Try now"], ["If you stop sending it"]],
    ["Revoke all, connected, not sent", ["Nothing has left this page yet."], ["not connected", "Try now", "If you stop sending it"]],
    ["Revoke all, not confirmed, connected", ["If you stop sending it, the machine may still end remote access."], ["Try now", "freeze all work"]],
    ["Revoke all with a freeze, not confirmed", ["the machine may still end remote access and freeze all work.", "Try now"], []]
  ];
  for (const [name, texts, never] of says) {
    act(() => page.double!.show(name));
    for (const text of texts) expect(screen.getByRole("main"), name).toHaveTextContent(text);
    for (const text of never) expect(screen.getByRole("main"), name).not.toHaveTextContent(text);
  }
});

test("no screen without a sign-in has a stop, and those that ask for one say when both are there", async () => {
  const page = start("?remote&screen=not-added")!;
  await screen.findByRole("heading", { level: 1 });
  let offered = 0;
  for (const name of page.double!.names.filter(name => name !== "The workspace")) {
    act(() => page.double!.show(name));
    const stops = screen.queryAllByRole("button", { name: /^(Freeze|Revoke) all$/ }), waits = page.double!.waits, now = screens[name];
    if (waits && waits.state !== "signed_out") offered += stops.length;
    else expect(stops, name).toEqual([]);
    if (now?.at === "locked" || waits?.state === "signed_out") expect(screen.getByRole("main"), name).toHaveTextContent(
      `“Freeze all” and “Revoke all” are here again once ${waits?.state === "signed_out" && waits.cause === "changed" ? "this page is connected again" : "you have signed in"}.`);
  }
  expect(offered).toBe(2);
});
