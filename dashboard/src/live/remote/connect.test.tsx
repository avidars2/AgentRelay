// Which source a page gets, by the tag that a relay writes into it, and what the operator then reads.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Connection } from "../../contracts";
import type { LiveSource } from "../../shared/live";
import { fixture } from "../../fixtures";
import { App } from "../../shell/app";
import { notAddedText } from "../../shell/remote-words";
import { connectWorkspace } from "../transport";
import { createViewStore } from "../state";
import { openRemote, remoteText } from "./source";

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
  expect(await screen.findByText(notAddedText.none)).toBeInTheDocument();
  expect(screen.getByRole("heading")).toHaveTextContent("This browser has not been added yet");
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

test("each event after which the tab may have slept makes the page look at its clocks", async () => {
  tag("agentrelay-relay", "wss://agents.example.com");
  tag("agentrelay-workspace", "A".repeat(43));
  const look = vi.fn();
  const socket = { protocol: "agentrelay.channel.1", extensions: "", send() {}, close() {} } as unknown as WebSocket;
  const source = openRemote(createViewStore(), undefined, {
    able: () => true, socket: () => socket as never,
    record: () => Promise.resolve({ keys: {} as never, servicePublic: new Uint8Array(32), workspace: "A".repeat(43), knock: "B".repeat(43), browser: "0".repeat(32) }),
    open: () => ({ page: "live", heard: 0, ending: null, receive() {}, say: () => null, look, closed() {}, leave() {} })
  });
  sources.push(source as LiveSource);
  await vi.waitFor(() => expect(socket.onopen).toBeTruthy());
  socket.onopen!({} as never);
  for (const [target, name] of [[document, "visibilitychange"], [document, "resume"], [window, "pageshow"], [window, "focus"], [window, "online"]] as const) {
    look.mockClear();
    target.dispatchEvent(new Event(name));
    expect(look, name).toHaveBeenCalledTimes(1);
  }
  source.close();
  look.mockClear();
  window.dispatchEvent(new Event("focus"));
  expect(look).not.toHaveBeenCalled();
});

test("Try now is offered only where it does something", async () => {
  for (const withView of [false, true]) {
    let tell = (_: Connection) => {};
    const view = { ...fixture("Normal day"), name: "River Studio", mode: "live" as const };
    const source = {
      snapshot: () => withView ? Promise.resolve(view) : new Promise(() => {}), subscribe: () => () => {},
      watchConnection(call: (connection: Connection) => void) { tell = call; call({ state: "online" }); return () => {}; },
      submit: () => new Promise(() => {}), history: () => new Promise(() => {}), signOut: () => Promise.resolve(false), reconnect() {}, close() {}
    } as unknown as LiveSource;
    render(<App source={source} />);
    if (withView) await screen.findByText(/^River Studio/);
    act(() => tell({ state: "reconnecting", cause: "view", connected: true, reason: remoteText.updating }));
    await vi.waitFor(() => expect(document.body).toHaveTextContent(withView ? "No current view" : remoteText.updating));
    expect(screen.queryByRole("button", { name: "Try now" })).toBeNull();
    // The local page says the same cause without a connection, and there it helps.
    act(() => tell({ state: "reconnecting", cause: "view", reason: "No view." }));
    expect(screen.getByRole("button", { name: "Try now" })).toBeInTheDocument();
    cleanup();
  }
});
