// Which source a page gets, by the tag that a relay writes into it, and what the operator then reads.
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { LiveSource } from "../../shared/live";
import { App } from "../../shell/app";
import { connectWorkspace } from "../transport";
import { remoteText } from "./source";

let made: string[];
let sources: LiveSource[];
const spied = (name: string) => class {
  constructor(...given: unknown[]) { made.push(`${name} ${JSON.stringify(given)}`); }
  close() {}
  postMessage() {}
};
beforeEach(() => {
  made = [];
  sources = [];
  for (const name of ["WebSocket", "BroadcastChannel"]) vi.stubGlobal(name, spied(name));
  vi.stubGlobal("fetch", (path: string) => { made.push(`fetch ${path}`); return Promise.reject(Error("no")); });
  // A browser that was never here.
  vi.stubGlobal("indexedDB", { open(name: string) {
    made.push(`indexedDB ${name}`);
    const opening = { transaction: { abort() {} } } as unknown as IDBOpenDBRequest;
    queueMicrotask(() => { opening.onupgradeneeded!({} as never); opening.onerror!({} as never); });
    return opening;
  } });
});
afterEach(() => {
  cleanup();
  for (const source of sources) source.close();
  document.head.replaceChildren();
  history.replaceState(null, "", "/");
  sessionStorage.clear();
  vi.unstubAllGlobals();
});
const tag = (name: string, content: string) => {
  const meta = document.createElement("meta");
  meta.name = name;
  meta.content = content;
  document.head.append(meta);
};
async function opened() {
  const source = await connectWorkspace();
  sources.push(source);
  return source;
}

test("without the tag the page has the local source at once, and no code of the remote one runs", () => {
  tag("agentrelay-workspace", "A".repeat(43));
  const source = connectWorkspace();
  expect(source).not.toBeInstanceOf(Promise);
  sources.push(source as LiveSource);
  expect(made).toContain('BroadcastChannel ["agentrelay-session"]');
  expect(made.some(item => item.startsWith("indexedDB"))).toBe(false);
});

test("with the tag it has the remote source, which asks no other tab, no page address and no storage of the local one", async () => {
  tag("agentrelay-relay", "wss://agents.example.com");
  tag("agentrelay-workspace", "A".repeat(43));
  history.replaceState(null, "", "/?relay=wss://other.example.com#launch=abc");
  sessionStorage.setItem("agentrelay-proof", "proof");
  const source = await opened();
  render(<App source={source} />);
  expect(await screen.findByText(remoteText.notEnrolled)).toBeInTheDocument();
  expect(screen.getByRole("heading")).toHaveTextContent("Connection problem");
  expect(screen.queryByText(/terminal/)).not.toBeInTheDocument();
  expect([made, sessionStorage.length]).toEqual([["indexedDB agentrelay-remote"], 1]);
});

test("a tag that says something wrong still never leads to the local source", async () => {
  tag("agentrelay-relay", "");
  const source = await opened();
  render(<App source={source} />);
  expect(await screen.findByText(remoteText.tags)).toBeInTheDocument();
  expect(made).toEqual([]);
});
