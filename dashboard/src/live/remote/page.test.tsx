// The page of a remote browser as a whole: the real shell with its dialog and useProof, the real source and
// the real account. Only the sealed channel, the socket and the browser's prompt are doubles.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { serviceChallenge } from "../../../e2e/support/remote-proofs";
import { fixture } from "../../fixtures";
import { previewSource } from "../../preview/source";
import { proverOf } from "../../shared/proof";
import { plainSent } from "../../shared/remote-view";
import { App } from "../../shell/app";
import { protocolVersion } from "../contracts/wire";
import { createViewStore } from "../state";
import { connectWorkspace } from "../transport";
import { accountText, openRemotePage } from "./account";
import { remoteText, type Outside } from "./source";

// Made up, for these tests only.
const right = "seven quiet herons at noon";
const browser = "0123456789abcdef0123456789abcdef";
const user = userEvent.setup();
const ends: (() => void)[] = [];
beforeEach(() => { location.hash = "#/A/approvals"; });
afterEach(() => {
  cleanup();
  for (const end of ends.splice(0)) end();
  document.head.replaceChildren();
  sessionStorage.clear();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type Sent = { type: string; body?: string; password?: string; ref?: string; passkey?: { clientData: string } };
type Wire = { hash: Uint8Array<ArrayBuffer>; sent: Sent[]; options: Parameters<Outside["open"]>[0] };
const part = (...data: number[]) => Uint8Array.from(data).buffer;
const refusal = "This action is not allowed from here. This attempt did nothing.";
const refused = { type: "refused", status: 403, body: { status: "denied", code: "forbidden", message: refusal } };

async function remote(method: "passkey" | "password" = "passkey", id = browser) {
  const wires: Wire[] = [], prompts: { challenge: string; signal: AbortSignal; touch(): void }[] = [];
  let refs = 0;
  const store = createViewStore();
  const source = openRemotePage(store, {
    framed: () => false, able: () => true, random: () => 0,
    page: () => ({ querySelectorAll: (name: string) => [{ getAttribute: () => name.includes("agentrelay-relay") ? "wss://agents.example.com" : "A".repeat(43) }] }) as never,
    record: () => Promise.resolve({ keys: {} as never, servicePublic: new Uint8Array(32), workspace: "A".repeat(43), knock: "B".repeat(43), browser: id }),
    socket() {
      const socket = { protocol: "agentrelay.channel.1", extensions: "", send() {}, close() {} } as unknown as WebSocket;
      queueMicrotask(() => socket.onopen!({} as never));
      return socket as never;
    },
    open(options) {
      const wire: Wire = { hash: new Uint8Array(32).fill(wires.length + 1), sent: [], options };
      wires.push(wire);
      let ended = false, numbers = 0;
      options.socket.send(new Uint8Array(1));
      return {
        get page() { return ended ? null : "live" as const; }, heard: -1, ending: null, receive() {}, look() {}, closed() {},
        leave() {
          if (ended) return;
          ended = true;
          options.onEnd({ by: "page" } as never);
        },
        say(text) {
          let number: number | null = null;
          queueMicrotask(() => {
            wire.sent.push(JSON.parse(text));
            options.socket.send(new Uint8Array(1));
            number = numbers++;
          });
          return { seen: 0, get number() { return number; }, drop: () => false };
        }
      };
    }
  }, {
    prompt: ({ publicKey, signal }) => new Promise(yes => { prompts.push({
      challenge: Buffer.from(publicKey!.challenge as Uint8Array).toString("hex"), signal: signal!,
      touch: () => yes({ rawId: part(9), response: { authenticatorData: part(1), signature: part(2), userHandle: null, clientDataJSON: part(3) } })
    }); })
  });
  ends.push(() => source.close());
  const view = { ...plainSent.view(fixture("Approvals pending")), mode: "live" as const };
  const kit = {
    source, store, prompts, wires, view,
    get wire() { return wires.at(-1)!; },
    // Everything that this page sent, over all its connections.
    get sent() { return wires.flatMap(wire => wire.sent); },
    get last() { return kit.wire.sent.at(-1); },
    say: (frame: object) => act(async () => { kit.wire.options.onText(JSON.stringify(frame)); }),
    async hello(count: number) {
      await waitFor(() => expect(wires).toHaveLength(count));
      await act(async () => { kit.wire.options.onOpen(kit.wire.hash); });
      await kit.say({ type: "account", now: 1_000, epoch: 1, state: "signed_in", expires: 9_000_000, why: null, needs: method, window: null });
      await kit.say({ type: "snapshot", protocol: protocolVersion, now: view.now, view });
    },
    cut: () => act(async () => { kit.wire.options.onEnd({ by: "socket" } as never); }),
    async back() {
      const next = wires.length + 1;
      act(() => source.reconnect());
      await kit.hello(next);
    },
    // Waits for the question of the page and answers it. Gives the challenge of the service.
    async give(count: number) {
      await waitFor(() => expect(kit.asked).toHaveLength(count));
      const nonce = Buffer.alloc(32, ++refs), expires = 5_000 + refs, text = kit.asked.at(-1)!;
      await kit.say({ type: "prove_with", ref: `r-${refs}`, nonce: nonce.toString("base64url"), expires, method, credential: method === "passkey" ? "CQ" : null, minutes: 0 });
      return serviceChallenge({ hash: kit.wire.hash, browser, nonce, expires, text });
    },
    get asked() { return kit.sent.flatMap(({ type, body }) => type === "prove_begin" ? [body!] : []); },
    get proofs() { return kit.sent.filter(({ type }) => type === "prove"); },
    outcome: (status: number, body: unknown) => kit.say({ type: "outcome", ref: `r-${refs}`, status, body })
  };
  await kit.hello(1);
  render(<App source={source} />);
  // A result, because its confirmation needs a note. The first question is about that note then.
  await user.click(await screen.findByRole("button", { name: /Confirm the deploy result/ }));
  await user.click(screen.getByRole("button", { name: yes }));
  write("Seen");
  return kit;
}
const yes = /^(Approve|Confirm result)$/;
const dialog = () => screen.getByRole("dialog");
const confirm = () => within(dialog()).getByRole("button", { name: yes });
const isOff = (button: HTMLElement) => button.getAttribute("aria-disabled") === "true";
const isReady = (button = confirm) => waitFor(() => expect(isOff(button())).toBe(false));
const write = (value: string) => fireEvent.change(within(dialog()).getByRole("textbox"), { target: { value } });
const shown = () => within(dialog()).getByRole<HTMLTextAreaElement>("textbox").value;
const field = () => within(dialog()).getByLabelText<HTMLInputElement>("Your password");
const parsed = (text: string | undefined) => JSON.parse(text!);
const settle = () => act(async () => { await new Promise(done => setTimeout(done, 400)); });

test("the passkey signs what stands in the dialog at the tap, and that cannot change while the prompt is open", async () => {
  const k = await remote();
  await k.give(1);
  await isReady();
  write("Seen it all");
  expect(isOff(confirm())).toBe(true);
  fireEvent.submit(confirm().closest("form")!);
  expect(k.prompts).toHaveLength(0);
  const challenge = await k.give(2);
  await isReady();
  // In the tap itself, or the browser opens no prompt.
  act(() => {
    confirm().click();
    expect(k.prompts).toHaveLength(1);
  });
  expect(k.prompts[0]!.challenge).toBe(challenge);
  expect(parsed(k.asked.at(-1))).toMatchObject({ kind: "decide", approved: true, note: shown(), expectedVersion: k.view.version });
  expect(within(dialog()).getByRole("textbox")).toBeDisabled();
  await settle();
  // Nothing else is asked for under the open prompt, which would end it.
  expect([k.asked.length, k.prompts[0]!.signal.aborted, k.proofs.length]).toEqual([2, false, 0]);
  await act(async () => { k.prompts[0]!.touch(); });
  expect(k.proofs).toMatchObject([{ ref: "r-2" }]);
  await k.outcome(200, { status: "confirmed", duplicate: false, version: 2, summary: "Approved." });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

test("a dialog that closes ends its prompt, and a touch that comes all the same is not sent", async () => {
  const k = await remote();
  await k.give(1);
  await isReady();
  await user.click(confirm());
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(k.prompts[0]!.signal.aborted).toBe(true);
  await act(async () => { k.prompts[0]!.touch(); });
  expect(k.proofs).toEqual([]);
  expect(document.body).not.toHaveTextContent("It may have happened");
});

test("a lost connection ends the prompt, and the next one needs a new request and a new tap", async () => {
  const k = await remote(), old = await k.give(1);
  await isReady();
  await user.click(confirm());
  await k.cut();
  expect(k.prompts[0]!.signal.aborted).toBe(true);
  await act(async () => { k.prompts[0]!.touch(); });
  expect(dialog()).toHaveTextContent(accountText.lost);
  expect(isOff(confirm())).toBe(true);
  await k.back();
  const next = await k.give(2);
  await isReady();
  expect([k.prompts.length, k.proofs.length, next === old, shown()]).toEqual([1, 0, false, "Seen"]);
  await user.click(confirm());
  expect(k.prompts[1]!.challenge).toBe(next);
});

test("an action without an answer stays unknown: its retry has the same name, and a refusal is not told as not done", async () => {
  const k = await remote();
  await k.give(1);
  await isReady();
  await user.click(confirm());
  await act(async () => { k.prompts[0]!.touch(); });
  await k.cut();
  expect(dialog()).toHaveTextContent("No answer. It may have happened.");
  expect(within(dialog()).getByRole("textbox")).toBeDisabled();
  await user.click(within(dialog()).getByRole("button", { name: "Close" }));
  await k.back();
  await settle();
  // Nothing goes by itself.
  expect([k.asked.length, k.proofs.length]).toEqual([1, 1]);
  const retry = () => within(dialog()).getByRole("button", { name: "Retry same request" });
  await user.click(screen.getByRole("button", { name: "Retry same request" }));
  const challenge = await k.give(2);
  await isReady(retry);
  expect(k.asked[1]).toBe(k.asked[0]);
  await user.click(retry());
  expect(k.prompts[1]!.challenge).toBe(challenge);
  await act(async () => { k.prompts[1]!.touch(); });
  await k.say(refused);
  expect(dialog()).toHaveTextContent(remoteText.uncertain);
  expect(document.body).not.toHaveTextContent("Not done");
  // The way without a proof knows of it too.
  const plain = k.source.submit(parsed(k.asked[0]));
  await waitFor(() => expect(k.last?.type).toBe("intent"));
  await k.say({ type: "reply", id: (k.last as unknown as { id: number }).id, status: 403, body: refused.body });
  expect(await plain).toEqual({ status: "unknown", message: remoteText.uncertain });
});

test("a password is typed in the dialog, goes only with the proof, and nothing of it stays", async () => {
  const logs = (["log", "warn", "error", "info", "debug"] as const).map(name => vi.spyOn(console, name));
  const k = await remote("password");
  expect(dialog()).toHaveTextContent("This needs your password.");
  await k.give(1);
  await waitFor(() => expect(document.getElementById(confirm().getAttribute("aria-describedby")!)).toHaveTextContent("Type your password first."));
  fireEvent.submit(confirm().closest("form")!);
  expect(k.proofs).toEqual([]);
  expect(field()).toHaveAttribute("type", "password");
  // Browsers ignore "off" at a password.
  expect(field()).toHaveAttribute("autocomplete", "new-password");
  // Another text in the meantime leaves what he has typed.
  await user.type(field(), right);
  write("Seen it all");
  await k.give(2);
  await isReady();
  expect(field()).toHaveValue(right);
  await user.type(field(), "{Enter}");
  expect(k.proofs).toEqual([{ type: "prove", ref: "r-2", password: right }]);
  expect(parsed(k.asked[1]).note).toBe(shown());
  // Before any answer.
  expect(field()).toHaveValue("");
  expect(field()).toBeDisabled();
  expect(within(dialog()).getByRole("button", { name: /^Waiting/ }).textContent).toBe("Waiting for confirmation");
  expect(within(dialog()).getByRole("button", { name: /^Waiting/ })).toHaveFocus();
  await k.outcome(200, { status: "confirmed", duplicate: false, version: 2, summary: "Approved." });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.documentElement.outerHTML + JSON.stringify(logs.map(log => log.mock.calls.map(call => call.map(String))))).not.toContain(right);
});

test("after a wrong password the field is there again and empty, and it is gone with a lost connection and with the dialog", async () => {
  const k = await remote("password");
  await k.give(1);
  await user.type(field(), right);
  await isReady();
  await user.click(confirm());
  await k.say({ ...refused, body: { ...refused.body, message: "This was not proved." } });
  expect(dialog()).toHaveTextContent("Not done. This was not proved.");
  expect(field()).toHaveValue("");
  await k.give(2);
  expect(isOff(confirm())).toBe(true);
  await user.type(field(), right);
  await isReady();
  await k.cut();
  expect(within(dialog()).queryByLabelText("Your password")).toBeNull();
  await k.back();
  await k.give(3);
  // A new field, so the button waits again.
  expect(field()).toHaveValue("");
  expect(isOff(confirm())).toBe(true);
  await user.type(field(), right);
  await isReady();
  await user.keyboard("{Escape}");
  expect(k.proofs).toHaveLength(1);
  expect(document.documentElement.outerHTML + JSON.stringify([{ ...localStorage }, { ...sessionStorage }, history.state, location.href])).not.toContain(right);
});

test("without the id of this browser a passkey is refused in words, and no prompt opens", async () => {
  const k = await remote("passkey", "");
  await k.give(1);
  await waitFor(() => expect(dialog()).toHaveTextContent(`This cannot be proved now. ${accountText.failed}`));
  expect(isOff(confirm())).toBe(true);
  fireEvent.submit(confirm().closest("form")!);
  expect([k.prompts.length, k.proofs.length]).toEqual([0, 0]);
});

test("when the account says that the page is locked, nothing of the view is kept", async () => {
  const k = await remote();
  expect(k.store.current()).not.toBeNull();
  await k.say({ type: "account", now: 1_000, epoch: 1, state: "locked", expires: null, why: "expired", needs: "passkey", window: null });
  expect(k.store.current()).toBeNull();
});

test("only a page of a relay has the account: not the local one, and in the preview it is the double", async () => {
  for (const name of ["WebSocket", "BroadcastChannel"]) vi.stubGlobal(name, class { close() {} postMessage() {} });
  vi.stubGlobal("fetch", () => Promise.reject(Error("no")));
  const local = connectWorkspace();
  expect(local).not.toBeInstanceOf(Promise);
  if (local instanceof Promise) return;
  ends.push(() => local.close());
  expect(proverOf(local)).toBeNull();
  // It says no address, so no connection is made. No service has told this page its method yet.
  document.head.append(Object.assign(document.createElement("meta"), { name: "agentrelay-relay", content: "" }));
  const page = await connectWorkspace();
  ends.push(() => page.close());
  expect(proverOf(page)?.method()).toBeNull();
  // The way to the account is in one file, and the preview does not import that one.
  const files = import.meta.glob<string>(["../../**/*.{ts,tsx}", "!../../**/*.test.*", "!../../**/*.test-support.*"], { query: "?raw", import: "default", eager: true });
  const named = (what: RegExp) => Object.entries(files).filter(([, text]) => what.test(text)).map(([file]) => file);
  expect(Object.keys(files).length).toBeGreaterThan(80);
  expect(named(/["'][^"']*\/account(\.js)?["']/)).toEqual(["../transport.ts"]);
  expect(named(/["'][^"']*live\/transport(\.ts|\.js)?["']/)).toEqual(["../../main.tsx"]);
  const preview = previewSource("Approvals pending", "full");
  ends.push(() => preview.close());
  expect(proverOf(preview)!.method()).toBe("passkey");
});
