// Every screen of the remote page through the double of the preview: words, focus and title.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createPreview } from "../preview";
import { screens } from "../preview/remote-page";
import { App } from "./app";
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
  for (const name of page.double!.names.filter(name => screens[name])) {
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
    expect(main.textContent, name).not.toMatch(/undefined|null|\blinked\b|computer/);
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
