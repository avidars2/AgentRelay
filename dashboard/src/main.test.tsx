import "@testing-library/jest-dom/vitest";
import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// Each page may load only its own source. Loading the other one fails here.
beforeEach(() => {
  vi.resetModules();
  document.head.innerHTML = "";
  document.body.innerHTML = '<div id="root"></div>';
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))));
  vi.stubGlobal("WebSocket", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.doUnmock("./live/transport");
  vi.doUnmock("./preview/index");
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});
// The page and everything that it loads by itself. The first test compiles all of it, which
// on a busy machine takes longer than a search on the page waits. So this waits for the loading.
const opens = async () => {
  await import("./main");
  await vi.dynamicImportSettled();
};
// After it, a search only waits for React. The first render of the whole workspace took a second
// on a very busy machine, which is all that a search waits by default.
const drawn = { timeout: 10_000 };
const mode = (content: string) => { document.head.innerHTML = `<meta name="agentrelay-mode" content="${content}">`; };

test("a preview never loads the live client and asks nothing of a network", async () => {
  mode("preview");
  vi.doMock("./live/transport", () => { throw Error("the live client was loaded"); });
  await opens();
  expect(await screen.findByText(/Preview with synthetic data/, {}, drawn)).toBeVisible();
  expect(fetch).not.toHaveBeenCalled();
  expect(WebSocket).not.toHaveBeenCalled();
});

test("a live page never loads the preview, also when it cannot sign in", async () => {
  mode("live");
  vi.doMock("./preview/index", () => { throw Error("the preview was loaded"); });
  await opens();
  expect(await within(document.body).findByRole("heading", { name: "Sign in from the terminal" }, drawn)).toBeVisible();
  expect(screen.queryByText(/synthetic/i)).toBeNull();
});

test("the guard of these tests works: a source that must not load would show", async () => {
  mode("preview");
  vi.doMock("./preview/index", () => { throw Error("loaded"); });
  await opens();
  expect(await screen.findByText(/The workspace could not be opened/, {}, drawn)).toBeVisible();
});

test("a page that names no mode is a preview, never a live one", async () => {
  vi.doMock("./live/transport", () => { throw Error("the live client was loaded"); });
  await opens();
  expect(await screen.findByText(/Preview with synthetic data/, {}, drawn)).toBeVisible();
});
