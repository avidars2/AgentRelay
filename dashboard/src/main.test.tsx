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
const mode = (content: string) => { document.head.innerHTML = `<meta name="agentrelay-mode" content="${content}">`; };

test("a preview never loads the live client and asks nothing of a network", async () => {
  mode("preview");
  vi.doMock("./live/transport", () => { throw Error("the live client was loaded"); });
  await import("./main");
  expect(await screen.findByText(/Preview with synthetic data/)).toBeVisible();
  expect(fetch).not.toHaveBeenCalled();
  expect(WebSocket).not.toHaveBeenCalled();
});

test("a live page never loads the preview, also when it cannot sign in", async () => {
  mode("live");
  vi.doMock("./preview/index", () => { throw Error("the preview was loaded"); });
  await import("./main");
  expect(await within(document.body).findByRole("heading", { name: "Sign in from the terminal" }, { timeout: 3_000 })).toBeVisible();
  expect(screen.queryByText(/synthetic/i)).toBeNull();
});

test("the guard of these tests works: a source that must not load would show", async () => {
  mode("preview");
  vi.doMock("./preview/index", () => { throw Error("loaded"); });
  await import("./main");
  expect(await screen.findByText(/The workspace could not be opened/)).toBeVisible();
});

test("a page that names no mode is a preview, never a live one", async () => {
  vi.doMock("./live/transport", () => { throw Error("the live client was loaded"); });
  await import("./main");
  expect(await screen.findByText(/Preview with synthetic data/)).toBeVisible();
});
