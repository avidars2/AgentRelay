// The screens of a remote page as a whole: the real shell, source, account and enrolment. Only the sealed
// channels, the sockets, the storage and the browser's prompts are doubles.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fixture } from "../../fixtures";
import { wasReloaded } from "../../shared/cover";
import { fromBefore } from "../../shared/actions";
import { plainSent } from "../../shared/remote-view";
import { App } from "../../shell/app";
import { linkDropped, notAddedText, signOutUnsaved, stopsAfterSignIn, stopsAgain } from "../../shell/remote-words";
import type { ByeReason } from "../contracts/ends";
import { protocolVersion } from "../contracts/wire";
import { createViewStore } from "../state";
import { accountText, openRemotePage } from "./account";
import type { EnrolOutside } from "./enrol";
import { remoteText, type Outside } from "./source";

// Made up, for these tests only.
const right = "seven quiet herons at noon";
const browser = "0123456789abcdef0123456789abcdef";
const workspace = "A".repeat(43), knock = "B".repeat(43), lasting = "C".repeat(42) + "A", origin = "https://agents.example.com";
const secret = Buffer.alloc(32, 0x5a);
const code = Buffer.concat([Buffer.from([1]), Buffer.alloc(32), Buffer.alloc(32, 9), secret]).toString("base64url");
const link = `${origin}/#enrol=${code}`;
const user = userEvent.setup();
const ends: (() => void)[] = [];
let logs: { mock: { calls: unknown[][] } }[];
beforeEach(() => {
  location.hash = "#/A/tasks";
  logs = (["log", "warn", "error", "info", "debug"] as const).map(name => vi.spyOn(console, name));
});
afterEach(() => {
  cleanup();
  for (const end of ends.splice(0)) end();
  Reflect.deleteProperty(navigator, "wakeLock");
  sessionStorage.clear();
  localStorage.clear();
  vi.restoreAllMocks();
});

type Wire = { sent: { type: string; password?: string; ref?: string; value?: string; policyVersion?: number; body?: string; id?: number }[]; options: Parameters<Outside["open"]>[0] };
type Enrolling = { sent: Record<string, unknown>[]; left: boolean; options: Parameters<EnrolOutside["open"]>[0] };
const part = (...data: number[]) => Uint8Array.from(data).buffer;
const tags = () => ({ querySelectorAll: (name: string) => [{ getAttribute: () => name.includes("agentrelay-relay") ? "wss://agents.example.com" : workspace }] }) as never;
const opening = () => {
  const socket = { protocol: "", extensions: "", send() {}, close() {} } as unknown as WebSocket;
  queueMicrotask(() => socket.onopen!({} as never));
  return socket;
};

function open({ needs = "passkey" as "passkey" | "password", added = true, hash = "", write = async () => true, passkeys = true, scenario = "Normal day" as "Normal day" | "Approvals pending",
  found: given = undefined as "unreadable" | { workspace: string } | undefined, offset = 0, wall = "goes on" as "goes on" | "stands still" | "goes back",
  minding = { reloaded: () => false } as Parameters<typeof openRemotePage>[4] } = {}) {
  const wires: Wire[] = [], runs: Enrolling[] = [], prompts: { touch(): void; refuse(): void }[] = [], made: { yes(): void; no(): void }[] = [];
  const address = { origin, hostname: "agents.example.com", hash, pathname: "/", search: "" };
  const written: object[] = [], reload = vi.fn();
  let moved = () => {};
  const record = typeof given === "string" ? given : added ? { keys: {}, servicePublic: new Uint8Array(32), workspace, knock, browser, ...given } as never : "none" as const;
  // The clock of this browser, and what the test lets go by.
  let gone = 0;
  const begun = Date.now(), walls = { "goes on": () => Date.now() + offset + gone, "stands still": () => begun, "goes back": () => begun - gone };
  const source = openRemotePage(createViewStore(), {
    framed: () => false, able: () => true, random: () => 0, page: tags, record: () => Promise.resolve(record),
    socket: () => Object.assign(opening(), { protocol: "agentrelay.channel.1" }) as never,
    open(options) {
      const wire: Wire = { sent: [], options };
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
          queueMicrotask(() => { wire.sent.push(JSON.parse(text)); options.socket.send(new Uint8Array(1)); number = numbers++; });
          return { seen: 0, get number() { return number; }, drop: () => false };
        }
      };
    }
  }, { clocks: { wall: walls[wall], steady: () => performance.now() + gone }, prompt: () => new Promise((yes, no) => { prompts.push({
    touch: () => yes({ rawId: part(9), response: { authenticatorData: part(1), signature: part(2), userHandle: null, clientDataJSON: part(3) } }),
    refuse: () => no(Object.assign(Error("no"), { name: "NotAllowedError" }))
  }); }) }, {
    framed: () => false, able: () => true, page: tags, address: () => address, reload,
    history: () => ({ replaceState(_data, _title, url) { address.hash = new URL(String(url), origin).hash; } }),
    onAddress(call) { moved = call; return () => {}; },
    record: () => Promise.resolve(record), tryStorage: async () => true,
    async write(_timers, record) { written.push(record); return write(); },
    passkeys: () => passkeys ? {
      create: () => new Promise((yes, no) => { made.push({ no: () => no(Error("no")), yes: () => yes({ rawId: part(9), response: {
        clientDataJSON: part(3), getAuthenticatorData: () => part(1), getPublicKey: () => part(4, 4), getPublicKeyAlgorithm: () => -7 } } as never) }); }),
      get: () => new Promise((yes, no) => { made.push({ no: () => no(Error("no")), yes: () => yes({ rawId: part(9), response: {
        clientDataJSON: part(3), authenticatorData: part(1), signature: part(2), userHandle: null } } as never) }); })
    } : null,
    socket: () => Object.assign(opening(), { protocol: "agentrelay.enrol.1" }) as never,
    open(options) {
      const run: Enrolling = { sent: [], left: false, options };
      runs.push(run);
      options.onOpen(new Uint8Array(32).fill(3));
      return { heard: -1, ending: null, receive() {}, look() {}, closed() {}, leave() { run.left = true; },
        say(text: string) { run.sent.push(JSON.parse(text)); return { seen: 0, number: 0, drop: () => false }; } } as never;
    }
  }, minding);
  ends.push(() => source.close());
  const view = { ...plainSent.view(fixture(scenario)), name: "River Studio", mode: "live" as const };
  let refs = 0, epoch = 0;
  const kit = {
    source, view, wires, runs, prompts, made, address, written, reload,
    get wire() { return wires.at(-1)!; },
    get run() { return runs.at(-1)!; },
    say: (frame: object) => act(async () => { kit.wire.options.onText(JSON.stringify(frame)); }),
    tell: (frame: object) => act(async () => { kit.run.options.onText(JSON.stringify(frame)); await new Promise(done => setTimeout(done, 20)); }),
    bye: (reason: ByeReason) => act(async () => { kit.wire.options.onEnd({ by: "bye", reason } as never); }),
    async connect(count: number) {
      await waitFor(() => expect(wires).toHaveLength(count), { timeout: 6_000 });
      await act(async () => { kit.wire.options.onOpen(new Uint8Array(32).fill(count)); });
    },
    account: (state: "signed_in" | "locked", why: string | null = null, window: object | null = null) => kit.say({ type: "account", now: view.now, epoch: ++epoch, state,
      expires: state === "signed_in" ? view.now + 9_000_000 : null, why: state === "locked" ? why ?? "expired" : null, needs, window }),
    snapshot: () => kit.say({ type: "snapshot", protocol: protocolVersion, now: view.now, view }),
    async signedIn(count = 1) { await kit.connect(count); await kit.account("signed_in"); await kit.snapshot(); },
    // Answers the page's request for a proof.
    async request(minutes = 0) {
      const asked = () => wires.flatMap(wire => wire.sent).filter(({ type }) => type === "prove_begin").length;
      await waitFor(() => expect(asked()).toBe(refs + 1));
      await kit.say({ type: "prove_with", ref: `r-${++refs}`, nonce: Buffer.alloc(32, refs).toString("base64url"), expires: 5_000, method: needs,
        credential: needs === "passkey" ? "CQ" : null, minutes });
    },
    get proofs() { return wires.flatMap(wire => wire.sent).filter(({ type }) => type === "prove"); },
    // As when the tab is looked at again after some time.
    pass: (ms: number) => act(async () => { gone += ms; dispatchEvent(new Event("focus")); }),
    goTo: (next: string) => act(async () => { address.hash = next; moved(); })
  };
  const { container } = render(<App source={source} />);
  return Object.assign(kit, { container });
}
type Kit = ReturnType<typeof open>;
const heading = (name: string) => screen.findByRole("heading", { level: 1, name });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const isOff = (name: string | RegExp) => button(name).getAttribute("aria-disabled") === "true";
const everywhere = (kit?: Kit) => document.documentElement.outerHTML + document.title + JSON.stringify([kit?.source.page.screen(), kit?.address.hash,
  { ...localStorage }, { ...sessionStorage }, history.state, location.href, logs.map(log => log.mock.calls.map(call => call.map(String)))])
  + [...document.querySelectorAll("input")].map(input => input.value).join();
const awake = (request: () => Promise<unknown>) => Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request } });
const ready = (more = {}) => ({ type: "enrol_ready", id: browser, user: Buffer.alloc(32, 7).toString("base64url"), password: true, nonce: Buffer.alloc(32, 8).toString("base64url"), expires: 5_000, ...more });
const paste = async (text: string) => {
  fireEvent.change(screen.getByLabelText(/^The link from the machine/), { target: { value: text } });
  await user.click(button("Use this link"));
};
async function toCompare(kit: Kit) {
  await user.click(button("Add this browser"));
  await waitFor(() => expect(kit.runs).toHaveLength(1));
  await kit.tell(ready());
  await user.click(button("Use the password instead"));
  await kit.tell({ type: "enrol_wait", knock: lasting });
  await heading("Compare this at your machine");
  return screen.getByRole("group", { name: "Five groups to compare" }).textContent!.trim().split(/\s+/);
}

// --- Nothing of the last view stays ---

const lost: [string, string, (kit: Kit) => Promise<void>][] = [
  ["locked", "Your sign-in has ended", kit => kit.account("locked")],
  ["removed", "This browser was removed", kit => kit.bye("removed")],
  ["revoked", "Remote access is revoked", kit => kit.bye("revoked")],
  ["five wrong passwords", "This browser is suspended", kit => kit.bye("locked")],
  ["off", "Remote access is switched off", kit => kit.bye("off")],
  ["idle", "This page has waited too long", kit => kit.bye("idle")],
  ["expired", "Your session has ended", kit => kit.bye("expired")],
  ["signed out", "You are signed out", kit => kit.bye("signed_out")],
  ["another view", "The view was changed", kit => kit.bye("view_changed")]
];
test.each(lost)("after %s nothing of the view is on the page or can be reached, and an open dialog goes too", async (_, title, end) => {
  const kit = open();
  await kit.signedIn();
  const task = kit.view.tasks[0]!.title;
  await user.click((await screen.findAllByRole("button", { name: task }))[0]!);
  expect(document.title).toContain(kit.view.name);
  await user.click(button("Freeze all"));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  const names = [kit.view.name, ...kit.view.tasks.map(item => item.title), ...kit.view.agents.map(item => item.name)];
  await end(kit);
  await heading(title);
  const gone = () => {
    for (const name of names) expect(everywhere(kit)).not.toContain(name);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(document.querySelector(".frame, #content")).toBeNull();
    expect(document.title).toBe(`${title} · AgentRelay`);
    expect(document.body.style.pointerEvents).not.toBe("none");
    // The keyboard and a screen reader reach the new screen.
    expect(screen.getByRole("main")).toHaveFocus();
  };
  gone();
  const late: unknown[] = [];
  await act(async () => {
    location.hash = "#/B/approvals";
    dispatchEvent(new PopStateEvent("popstate"));
    dispatchEvent(new HashChangeEvent("hashchange"));
    // A reader that asks now gets nothing of before.
    kit.source.snapshot().then(view => { late.push(view); }, () => {});
    await new Promise(done => setTimeout(done, 50));
  });
  expect(late).toEqual([]);
  gone();
  expect(document.body).toHaveTextContent("Texts that you had not sent are gone.");
}, 20_000);

// --- The sign-in ---

test("the prompt opens only in the tap itself, and after the touch the workspace starts clean", async () => {
  const kit = open();
  await kit.connect(1);
  await kit.account("locked", "no_proof");
  await heading("Sign in");
  expect(isOff("Sign in with your passkey")).toBe(true);
  fireEvent.submit(document.querySelector("form")!);
  await kit.request();
  await waitFor(() => expect(isOff("Sign in with your passkey")).toBe(false));
  await act(async () => { await new Promise(done => setTimeout(done, 200)); });
  expect(kit.prompts).toHaveLength(0);
  act(() => {
    button("Sign in with your passkey").click();
    expect(kit.prompts).toHaveLength(1);
  });
  expect(button("Waiting for your passkey")).toHaveAttribute("aria-disabled", "true");
  // Closed: it says so and needs another tap.
  await act(async () => { kit.prompts[0]!.refuse(); });
  expect(screen.getByRole("alert")).toHaveTextContent(accountText.dismissed);
  await kit.request();
  await waitFor(() => expect(isOff("Sign in with your passkey")).toBe(false));
  expect(kit.prompts).toHaveLength(1);
  await user.click(button("Sign in with your passkey"));
  await act(async () => { kit.prompts[1]!.touch(); });
  expect(kit.proofs).toHaveLength(1);
  await kit.say({ type: "proved", ref: "r-2" });
  await kit.account("signed_in");
  await kit.snapshot();
  expect(await screen.findByText(/^River Studio · live through your relay/)).toBeInTheDocument();
});

test("the password goes only when the request is there, and the field is empty after each try", async () => {
  const kit = open({ needs: "password" });
  await kit.connect(1);
  await kit.account("locked");
  await heading("Your sign-in has ended");
  const field = screen.getByLabelText<HTMLInputElement>("Your password");
  expect([field.type, field.autocomplete, field.name]).toEqual(["password", "new-password", ""]);
  await user.type(field, `${right}{Enter}`);
  expect([kit.proofs.length, field.value]).toEqual([0, right]);
  await kit.request();
  await waitFor(() => expect(isOff("Sign in")).toBe(false));
  await user.type(field, "{Enter}");
  expect(kit.proofs).toEqual([{ type: "prove", ref: "r-1", password: right }]);
  expect(everywhere(kit)).not.toContain(right);
  // The focus stays for the next try.
  expect(field).toHaveFocus();
  expect(field).toHaveAttribute("readonly");
  await kit.say({ type: "refused", status: 403, body: { status: "denied", code: "forbidden", message: "This was not proved." } });
  expect(screen.getByRole("alert")).toHaveTextContent("This was not proved.");
  await kit.request();
  await waitFor(() => expect(document.getElementById(button("Sign in").getAttribute("aria-describedby")!)).toHaveTextContent("Type your password first."));
  fireEvent.submit(field.form!);
  expect(kit.proofs).toHaveLength(1);
  expect(everywhere(kit)).not.toContain(right);
});

test("a typed password leaves the field when the request is refused", async () => {
  const kit = open({ needs: "password" });
  await kit.connect(1);
  await kit.account("locked");
  await waitFor(() => expect(kit.wire.sent).toHaveLength(1));
  await user.type(await screen.findByLabelText("Your password"), right);
  await kit.say({ type: "refused", status: 429, body: { status: "denied", code: "forbidden", message: "Too many requests." } });
  expect(button("Try again")).toBeInTheDocument();
  expect(screen.getByLabelText("Your password")).toHaveValue("");
  expect(everywhere(kit)).not.toContain(right);
});

test("a refused request is asked for again only at the operator's tap", async () => {
  const kit = open();
  await kit.connect(1);
  await kit.account("locked");
  const asked = () => kit.wire.sent.filter(({ type }) => type === "prove_begin").length;
  await waitFor(() => expect(asked()).toBe(1));
  await kit.say({ type: "refused", status: 429, body: { status: "denied", code: "forbidden", message: "Too many requests." } });
  expect(screen.getByRole("alert")).toHaveTextContent("Too many requests.");
  expect(asked()).toBe(1);
  await user.click(button("Try again"));
  await waitFor(() => expect(asked()).toBe(2));
});

// --- Ends ---

test.each<[ByeReason, string | null, string[]]>([
  ["removed", null, ["only at the machine"]],
  ["revoked", "Try again", ["The machine shows whether this is saved.", "Let back in"]],
  ["locked", "Try again", ["remote access has ended for this browser", "five wrong passwords", "Let back in"]],
  ["off", "Try again", ["Switch it on again there"]],
  ["idle", "Continue", ["Nobody signed in for ten minutes"]]
])("%s says what he can do, and the page connects again only when he asks", async (reason, again, texts) => {
  const kit = open();
  await kit.signedIn();
  await kit.bye(reason);
  for (const text of texts) expect(screen.getByRole("main")).toHaveTextContent(text);
  await act(async () => { await new Promise(done => setTimeout(done, 1_500)); });
  expect(kit.wires).toHaveLength(1);
  expect(screen.queryByLabelText(/^The link from the machine/) !== null).toBe(reason === "removed");
  if (!again) return expect(screen.queryByRole("button", { name: /Try again|Continue/ })).toBeNull();
  await user.click(button(again));
  await kit.connect(2);
  await kit.account("locked");
  await heading("Your sign-in has ended");
});

async function signOut(kit: Kit) {
  await kit.signedIn();
  await user.click(await screen.findByRole("button", { name: "This browser" }));
  expect(screen.getByRole("menu")).toHaveTextContent("To return you need your passkey or password. This does not freeze the work.");
  await user.click(screen.getByRole("menuitem", { name: /^Sign out/ }));
  await waitFor(() => expect(kit.wire.sent.at(-1)?.type).toBe("sign_out"));
}
test.each([true, false])("a sign-out that was saved: %s", async saved => {
  const kit = open();
  await signOut(kit);
  await kit.say({ type: "signed_out", saved });
  await kit.bye("signed_out");
  expect(document.body).not.toHaveTextContent(kit.view.name);
  await kit.connect(2);
  await kit.account("locked", "no_proof");
  await heading("You are signed out");
  expect(screen.queryByText(/or remove this browser at the machine/) === null).toBe(saved);
});

// The goodbye after the confirmation never comes: a relay can hold it back, or the line breaks before it.
test.each([[true, "silence"], [true, "a broken line"], [false, "silence"], [false, "a broken line"]] as const)("a sign-out clears the page by itself: saved %s, then %s", async (saved, then) => {
  const kit = minutes();
  await kit.signedIn();
  await prove(kit);
  const names = [kit.view.name, ...kit.view.tasks.map(item => item.title), ...kit.view.agents.map(item => item.name), value];
  await user.click(button("This browser"));
  await user.click(screen.getByRole("menuitem", { name: /^Sign out/ }));
  await waitFor(() => expect(kit.wire.sent.at(-1)?.type).toBe("sign_out"));
  // Asked for, and not confirmed yet.
  expect(screen.queryByRole("heading", { name: "You are signed out" })).toBeNull();
  await kit.say({ type: "signed_out", saved });
  const cleared = () => {
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("You are signed out");
    for (const name of names) expect(everywhere(kit)).not.toContain(name);
    expect([strip(), document.querySelector(".frame"), kit.source.cover.state()]).toEqual([null, null, { time: null, held: false, end: "no" }]);
    expect(screen.queryByText(signOutUnsaved) === null).toBe(saved);
  };
  cleared();
  if (then === "a broken line") {
    await act(async () => { kit.wire.options.onEnd({ by: "socket" } as never); });
    cleared();
  }
  await act(async () => { await new Promise(done => setTimeout(done, 300)); });
  cleared();
  if (then === "silence") await act(async () => { kit.wire.options.onEnd({ by: "socket" } as never); });
  await kit.connect(2);
  await kit.account("locked", "no_proof");
  await heading("You are signed out");
  cleared();
}, 15_000);

test("a sign-out without an answer is not told as done", async () => {
  const kit = open();
  await signOut(kit);
  await act(async () => { kit.wire.options.onEnd({ by: "socket" } as never); });
  await heading("The sign-out is not confirmed");
  expect(screen.queryByRole("heading", { name: "You are signed out" })).toBeNull();
});

const nothingOf = (kit: Kit) => {
  for (const name of [kit.view.name, ...kit.view.tasks.map(item => item.title), ...kit.view.agents.map(item => item.name)]) expect(everywhere(kit)).not.toContain(name);
  noStops(kit);
};
test("the view goes with the press on “Sign out”, and stays away without an answer and without a new connection", async () => {
  const kit = open();
  await kit.signedIn();
  await user.click(await screen.findByRole("button", { name: "This browser" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /^Sign out/ }));
  // In the turn of the press, before anything was sent.
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Signing out");
  nothingOf(kit);
  await waitFor(() => expect(kit.wire.sent.at(-1)?.type).toBe("sign_out"));
  await kit.snapshot();
  nothingOf(kit);
  await cut(kit);
  await heading("The sign-out is not confirmed");
  expect(screen.getByRole("main")).toHaveTextContent("this page does not know whether this browser is signed out.");
  // The relay lets nobody through.
  for (const count of [2, 3]) {
    await waitFor(() => expect(kit.wires).toHaveLength(count), { timeout: 6_000 });
    await cut(kit);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("The sign-out is not confirmed");
    expect(screen.queryByRole("button", { name: /^(Sign out|Stay signed in)$/ })).toBeNull();
    nothingOf(kit);
  }
  await user.click(button("Try now"));
  await kit.connect(4);
  await kit.account("locked", "no_proof");
  await heading("You are signed out");
  nothingOf(kit);
}, 20_000);

const signOuts = (kit: Kit) => kit.wires.map(wire => wire.sent.filter(({ type }) => type === "sign_out").length);
const keptSignOut = () => localStorage.getItem("agentrelay.sign_out");
const again = "This page sends the sign-out again on each connection until the machine has confirmed it.";

test("a sign-out that got lost is sent again on each connection until it is confirmed, and no view comes back meanwhile", async () => {
  const kit = open();
  await signOut(kit);
  expect(keptSignOut()).toBe(JSON.stringify({ workspace, browser }));
  await kit.bye("busy");
  await heading("The sign-out is not confirmed");
  expect(screen.getByRole("main")).toHaveTextContent(again);
  for (const count of [2, 3]) {
    await kit.signedIn(count);
    await waitFor(() => expect(signOuts(kit).at(-1)).toBe(1));
    // Another account on the same connection sends no second one.
    await kit.account("signed_in");
    await heading("The sign-out is not confirmed");
    expect(screen.queryAllByRole("button")).toEqual([]);
    nothingOf(kit);
    await cut(kit);
  }
  await kit.signedIn(4);
  await waitFor(() => expect(signOuts(kit)).toEqual([1, 1, 1, 1]));
  await kit.say({ type: "signed_out", saved: true });
  await heading("You are signed out");
  expect(keptSignOut()).toBeNull();
  nothingOf(kit);
}, 20_000);

test("after a reload the lost sign-out holds the view back from the start, and is sent again", async () => {
  const before = open();
  await signOut(before);
  await cut(before);
  cleanup();
  before.source.close();
  const kit = open();
  // Before any connection stands.
  await heading("The sign-out is not confirmed");
  nothingOf(kit);
  await kit.signedIn();
  await waitFor(() => expect(signOuts(kit)).toEqual([1]));
  nothingOf(kit);
  await kit.account("locked", "no_proof");
  await heading("You are signed out");
  expect(keptSignOut()).toBeNull();
}, 15_000);

test("access that is switched off and on again does not bring the workspace back after a sign-out", async () => {
  const kit = open();
  await signOut(kit);
  await kit.bye("off");
  await heading("Remote access is switched off");
  expect(keptSignOut()).not.toBeNull();
  await user.click(button("Try again"));
  await kit.signedIn(2);
  await heading("The sign-out is not confirmed");
  await waitFor(() => expect(signOuts(kit)).toEqual([1, 1]));
  nothingOf(kit);
}, 15_000);

test("five wrong passwords in another tab end a lost sign-out once this browser is let back in", async () => {
  // told: let back in it needs a proof. Not saved, and undone by a restart, the sign-in is still there.
  for (const told of ["locked", "signed_in"] as const) {
    localStorage.clear();
    const kit = open();
    await signOut(kit);
    await kit.bye("locked");
    await heading("This browser is suspended");
    expect(keptSignOut()).not.toBeNull();
    nothingOf(kit);
    await user.click(button("Try again"));
    await kit.connect(2);
    await kit.account(told, "no_proof");
    await heading(told === "locked" ? "You are signed out" : "The sign-out is not confirmed");
    if (told === "locked") expect([keptSignOut(), signOuts(kit)]).toEqual([null, [1, 0]]);
    else await waitFor(() => expect(signOuts(kit)).toEqual([1, 1]));
    nothingOf(kit);
    cleanup();
    kit.source.close();
  }
}, 20_000);

test("a sign-in after a lost sign-out stays, also after a reload and in the tab that had asked", async () => {
  const kit = open();
  await signOut(kit);
  await cut(kit);
  await kit.connect(2);
  await kit.account("locked", "no_proof");
  await heading("You are signed out");
  // He signs in on purpose.
  await kit.account("signed_in");
  await kit.snapshot();
  expect(await screen.findByText(/^River Studio/)).toBeInTheDocument();
  await cut(kit);
  await kit.signedIn(3);
  expect(isOff("Freeze all")).toBe(false);
  expect(signOuts(kit)).toEqual([1, 0, 0]);
  // This sign-in runs out later. That is no sign-out of his.
  await kit.account("locked");
  await heading("Your sign-in has ended");
  cleanup();
  kit.source.close();
  const next = open();
  await next.signedIn();
  expect(await screen.findByText(/^River Studio/)).toBeInTheDocument();
  expect(signOuts(next)).toEqual([0]);
  // Another tab hears that the next one was done, and he signs in there.
  await user.click(button("This browser"));
  await user.click(screen.getByRole("menuitem", { name: /^Sign out/ }));
  await waitFor(() => expect(signOuts(next)).toEqual([1]));
  await cut(next);
  localStorage.removeItem("agentrelay.sign_out");
  await next.signedIn(2);
  expect(await screen.findByText(/^River Studio/)).toBeInTheDocument();
  expect(signOuts(next)).toEqual([1, 0]);
}, 20_000);

test("another tab with a view takes over the lost sign-out, and a mark of another browser is about nobody", async () => {
  localStorage.setItem("agentrelay.sign_out", JSON.stringify({ workspace, browser: "f".repeat(32) }));
  const kit = open();
  await kit.signedIn();
  expect(await screen.findByText(/^River Studio/)).toBeInTheDocument();
  expect([signOuts(kit), keptSignOut()]).toEqual([[0], null]);
  localStorage.setItem("agentrelay.sign_out", JSON.stringify({ workspace, browser }));
  await cut(kit);
  await kit.signedIn(2);
  await heading("The sign-out is not confirmed");
  await waitFor(() => expect(signOuts(kit)).toEqual([0, 1]));
  nothingOf(kit);
}, 15_000);

// Two tabs of one browser. A browser tells a change of the storage only to the other tabs, and jsdom to none.
const told = (key: string | null = "agentrelay.sign_out") => act(async () => { dispatchEvent(new StorageEvent("storage", { key })); });
const stepOf = (kit: Kit) => { const now = kit.source.page.screen(); return now?.at === "sign_out" ? now.step : now?.at ?? null; };
const nothingIn = (kit: Kit) => {
  for (const name of [kit.view.name, ...kit.view.tasks.map(item => item.title)]) expect(kit.container.textContent).not.toContain(name);
  expect(within(kit.container).queryByRole("button", { name: /Freeze all|Revoke all/ })).toBeNull();
};
async function twoTabs() {
  const first = open(), second = open();
  await first.signedIn();
  await second.signedIn();
  await within(second.container).findByText(/^River Studio/);
  const press = async () => {
    await user.click(within(first.container).getByRole("button", { name: "This browser" }));
    await user.click(within(first.container).getByRole("menuitem", { name: /^Sign out/ }));
    await waitFor(() => expect(signOuts(first)).toEqual([1]));
  };
  return { first, second, press };
}

test("“Sign out” in one tab puts the view of the other one away at once, and that one asks too when no answer comes", async () => {
  const { first, second, press } = await twoTabs();
  await press();
  // The other tab hears of it by the storage. Another entry there is not about it.
  await told("agentrelay.revoke");
  expect(stepOf(second)).toBeNull();
  await told();
  expect([stepOf(second), second.source.page.stops()]).toEqual(["asked", { freeze: false, revoke: false }]);
  nothingIn(second);
  const read = vi.fn();
  void second.source.snapshot().then(read, () => {});
  expect(await second.source.submit({ kind: "freeze", enabled: true, policyVersion: 1, expectedVersion: 0, operationId: "op-3" })).toMatchObject({ status: "denied" });
  // The tab with the press goes first.
  expect([signOuts(second), read.mock.calls.length]).toEqual([[0], 0]);
  await cut(first);
  await waitFor(() => expect(signOuts(second)).toEqual([1]), { timeout: 4_000 });
  await second.account("signed_in");
  await second.snapshot();
  expect(signOuts(second)).toEqual([1]);
  nothingIn(second);
  await second.say({ type: "signed_out", saved: true });
  expect(keptSignOut()).toBeNull();
  await first.connect(2);
  await first.account("locked", "no_proof");
  for (const kit of [first, second]) nothingIn(kit);
  expect(signOuts(first)).toEqual([1, 0]);
}, 15_000);

test("when the first tab was answered, the other one sends nothing and asks a new connection how it stands", async () => {
  const { first, second, press } = await twoTabs();
  await press();
  await told();
  await first.say({ type: "signed_out", saved: true });
  await told();
  // The goodbye for the other tab is held back.
  await waitFor(() => expect(second.wires).toHaveLength(2), { timeout: 6_000 });
  nothingIn(second);
  await second.connect(2);
  await second.account("locked", "no_proof");
  expect([stepOf(second), signOuts(second)]).toEqual(["locked", [0, 0]]);
}, 15_000);

test("another tab without a connection puts its view away too, and sends the sign-out once it has one", async () => {
  const { second, press } = await twoTabs();
  await cut(second);
  expect(second.container.textContent).toContain("Old data.");
  await press();
  await told();
  expect(stepOf(second)).toBe("unconfirmed");
  nothingIn(second);
  await second.signedIn(2);
  await waitFor(() => expect(signOuts(second)).toEqual([0, 1]));
  nothingIn(second);
}, 15_000);

test("a tab that stands at the sign-in is not ended by the mark of another one after he has signed in there", async () => {
  const kit = open();
  await kit.connect(1);
  await kit.account("locked");
  localStorage.setItem("agentrelay.sign_out", JSON.stringify({ workspace, browser }));
  await told();
  await heading("Your sign-in has ended");
  await kit.request();
  await waitFor(() => expect(isOff("Sign in with your passkey")).toBe(false));
  await user.click(button("Sign in with your passkey"));
  await act(async () => { kit.prompts[0]!.touch(); });
  await kit.say({ type: "proved", ref: "r-1" });
  await kit.account("signed_in");
  await kit.snapshot();
  expect(await screen.findByText(/^River Studio/)).toBeInTheDocument();
  expect([signOuts(kit), keptSignOut()]).toEqual([[0], null]);
}, 10_000);

test("without a storage an open tab still ends a later sign-in of another one, on the safe side", async () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw Error("full"); });
  const { first, second, press } = await twoTabs();
  await press();
  await cut(first);
  expect([stepOf(first), stepOf(second)]).toEqual(["unconfirmed", null]);
  // The sign-in ends in the other tab, and he signs in there again. The first tab cannot hear of it.
  await second.account("locked");
  await second.account("signed_in");
  await second.snapshot();
  await within(second.container).findByText(/^River Studio/);
  await first.signedIn(2);
  await waitFor(() => expect(signOuts(first)).toEqual([1, 1]));
  expect(signOuts(second)).toEqual([0]);
  await second.bye("signed_out");
  for (const kit of [first, second]) nothingIn(kit);
}, 15_000);

test.each<ByeReason>(["idle", "revoked", "locked"])("after %s and “Try again” no view is shown before the account while the mark is there", async reason => {
  const kit = open();
  await signOut(kit);
  await kit.bye(reason);
  await user.click(button(reason === "idle" ? "Continue" : "Try again"));
  await kit.connect(2);
  await kit.snapshot();
  await heading("The sign-out is not confirmed");
  nothingOf(kit);
  await kit.account("signed_in");
  await waitFor(() => expect(signOuts(kit)).toEqual([1, 1]));
}, 10_000);

test("a tab of a suspended browser says so also when another one asks for the sign-out, and a sign-in after the return stays", async () => {
  const kit = open();
  await kit.signedIn();
  await screen.findByText(/^River Studio/);
  await kit.bye("locked");
  await heading("This browser is suspended");
  localStorage.setItem("agentrelay.sign_out", JSON.stringify({ workspace, browser }));
  await told();
  await heading("This browser is suspended");
  nothingOf(kit);
  // Let back in at the machine. It still has to sign in.
  await user.click(button("Try again"));
  await kit.connect(2);
  await kit.account("locked", "no_proof");
  await heading("You are signed out");
  expect(keptSignOut()).toBeNull();
  await kit.account("signed_in");
  await kit.snapshot();
  expect(await screen.findByText(/^River Studio/)).toBeInTheDocument();
  expect(signOuts(kit)).toEqual([0, 0]);
}, 10_000);

// The mark is looked at with each account too, also when the browser has told nothing of the storage.
test.each(["signed_in", "locked"] as const)("an account that says %s finds the mark of another tab without a word of the storage", async state => {
  const kit = open();
  await kit.signedIn();
  await screen.findByText(/^River Studio/);
  localStorage.setItem("agentrelay.sign_out", JSON.stringify({ workspace, browser }));
  await kit.account(state);
  await heading(state === "locked" ? "You are signed out" : "The sign-out is not confirmed");
  const read = vi.fn();
  void kit.source.snapshot().then(read, () => {});
  await act(async () => { await new Promise(next => setTimeout(next, 30)); });
  expect(read).not.toHaveBeenCalled();
  nothingOf(kit);
});

test("a sign-out that finds no place for 20 seconds goes on a new connection", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const kit = open();
    await kit.signedIn();
    await screen.findByText(/^River Studio/);
    const asked = kit.source.proof.prepare({ kind: "freeze", enabled: false, policyVersion: 1, expectedVersion: 1, operationId: "op-4" });
    await kit.request();
    const request = await asked as unknown as { touch(): Promise<unknown> };
    await act(async () => { void request.touch(); });
    await act(async () => { kit.prompts[0]!.touch(); });
    await waitFor(() => expect(kit.proofs).toHaveLength(1));
    await act(async () => { void kit.source.page.signOut(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect([kit.wires.length, signOuts(kit)]).toEqual([1, [0]]);
    await act(async () => { await vi.advanceTimersByTimeAsync(7_000); });
    await kit.signedIn(2);
    await waitFor(() => expect(signOuts(kit)).toEqual([0, 1]));
  } finally { vi.useRealTimers(); }
}, 15_000);

test("without a storage the sign-out is repeated for as long as the page is open, and the page says so", async () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw Error("full"); });
  const kit = open();
  await signOut(kit);
  await cut(kit);
  await heading("The sign-out is not confirmed");
  expect(screen.getByRole("main")).toHaveTextContent("Keep it open, because this browser cannot remember the sign-out.");
  await kit.signedIn(2);
  await waitFor(() => expect(signOuts(kit)).toEqual([1, 1]));
  nothingOf(kit);
}, 15_000);

test("a kept “Revoke all” of another tab goes before the repeated sign-out, and its answer is told", async () => {
  localStorage.setItem("agentrelay.sign_out", JSON.stringify({ workspace, browser }));
  localStorage.setItem("agentrelay.revoke", JSON.stringify({ request: "ab".repeat(16), epoch: 1, freeze: false, asked: Date.now() - 1_000, workspace }));
  const kit = open();
  await kit.connect(1);
  await kit.account("signed_in");
  await waitFor(() => expect(kit.wire.sent.map(({ type }) => type)).toEqual(["revoke_all", "sign_out"]));
  await answer(kit);
  await heading(done);
}, 10_000);

test("no answer for 20 seconds on a connection that stands makes a new one, which asks again", async () => {
  const kit = open();
  await signOut(kit);
  vi.useFakeTimers({ shouldAdvanceTime: true });
  cleanup();
  kit.source.close();
  try {
    const next = open();
    await next.signedIn();
    await waitFor(() => expect(signOuts(next)).toEqual([1]));
    await act(async () => { await vi.advanceTimersByTimeAsync(19_000); });
    expect(next.wires).toHaveLength(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    await heading("The sign-out is not confirmed");
    await next.signedIn(2);
    await waitFor(() => expect(signOuts(next)).toEqual([1, 1]));
    expect(document.body).not.toHaveTextContent("was not sent");
    nothingOf(next);
  } finally { vi.useRealTimers(); }
}, 20_000);

test("another view chosen meanwhile does not bring the workspace back, and one that was not sent goes with the next connection", async () => {
  const kit = open();
  await signOut(kit);
  await kit.bye("view_changed");
  await heading("The sign-out is not confirmed");
  await kit.signedIn(2);
  await waitFor(() => expect(signOuts(kit)).toEqual([1, 1]));
  await heading("The sign-out is not confirmed");
  nothingOf(kit);
  cleanup();
  kit.source.close();
  localStorage.clear();
  const off = open();
  await off.signedIn();
  await screen.findByText(/^River Studio/);
  await cut(off);
  await user.click(button("This browser"));
  await user.click(screen.getByRole("menuitem", { name: /^Sign out/ }));
  await heading("You are not signed out");
  expect(screen.getByRole("main")).toHaveTextContent("The sign-out was not sent yet.");
  nothingOf(off);
  await off.signedIn(2);
  await heading("Signing out");
  await waitFor(() => expect(signOuts(off)).toEqual([0, 1]));
  nothingOf(off);
}, 20_000);

test.each(["goes once its place is free", "was done by another tab"])("a sign-out behind a proof without an answer %s", async how => {
  const kit = open();
  await kit.signedIn();
  await screen.findByText(/^River Studio/);
  // As a dialog does. The answer to this proof does not come yet, and until then nothing else of the account can be sent.
  const asked = kit.source.proof.prepare({ kind: "freeze", enabled: false, policyVersion: 1, expectedVersion: 1, operationId: "op-2" });
  await kit.request();
  const request = await asked as unknown as { touch(): Promise<unknown> };
  await act(async () => { void request.touch(); });
  await act(async () => { kit.prompts[0]!.touch(); });
  await waitFor(() => expect(kit.proofs).toHaveLength(1));
  await user.click(button("This browser"));
  await user.click(screen.getByRole("menuitem", { name: /^Sign out/ }));
  await heading("You are not signed out");
  nothingOf(kit);
  if (how === "was done by another tab") {
    localStorage.removeItem("agentrelay.sign_out");
    await kit.account("signed_in");
    await kit.signedIn(2);
    expect(await screen.findByText(/^River Studio/)).toBeInTheDocument();
    return expect(signOuts(kit)).toEqual([0, 0]);
  }
  await kit.say({ type: "outcome", ref: "r-1", status: 403, body: { status: "denied", code: "forbidden", message: "Not now." } });
  await waitFor(() => expect(signOuts(kit)).toEqual([1]), { timeout: 4_000 });
  await heading("Signing out");
}, 15_000);

test("with the press on “Sign out” the source has no view any more, and no action leaves", async () => {
  const kit = open();
  await signOut(kit);
  const read = vi.fn();
  void kit.source.snapshot().then(read, () => {});
  const outcome = await kit.source.submit({ kind: "freeze", enabled: true, policyVersion: 1, expectedVersion: 0, operationId: "op-1" });
  expect(outcome).toMatchObject({ status: "denied", message: expect.stringContaining(remoteText.notSignedIn) });
  await act(async () => { await new Promise(next => setTimeout(next, 30)); });
  expect([read.mock.calls.length, intents(kit)]).toEqual([0, []]);
});

test("after another view was chosen at the machine the old one goes at once, and the new one comes by itself", async () => {
  const kit = open();
  await kit.signedIn();
  await user.click(await screen.findByRole("button", { name: "Freeze all" }));
  await kit.bye("view_changed");
  expect(screen.getByRole("main")).toHaveTextContent("Another view for remote browsers was chosen at the machine. The page gets it by itself.");
  expect(screen.queryByRole("dialog")).toBeNull();
  await kit.signedIn(2);
  expect(await screen.findByText(/^River Studio/)).toBeInTheDocument();
  expect(screen.queryByRole("dialog")).toBeNull();
});

const cut = (kit: Kit) => act(async () => { kit.wire.options.onEnd({ by: "socket" } as never); });
const held: [ByeReason, string][] = [["expired", "Your session has ended"], ["signed_out", "You are signed out"], ["view_changed", "The view was changed"]];
test.each(held)("%s stays through a broken connection, and ends with the next account", async (reason, title) => {
  const kit = open();
  await kit.signedIn();
  await kit.bye(reason);
  await kit.connect(2);
  await heading(title);
  await cut(kit);
  await heading(title);
  expect(everywhere(kit)).not.toContain("River Studio");
  await kit.signedIn(3);
  expect(await screen.findByText(/^River Studio/)).toBeInTheDocument();
  expect(isOff("Freeze all")).toBe(false);
}, 15_000);

test.each<ByeReason>(["busy", "shutdown", "slow", "tabs"])("%s does not take away what the page says about a sign-out", async reason => {
  const kit = open();
  await signOut(kit);
  await kit.say({ type: "signed_out", saved: false });
  const says = () => {
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("You are signed out");
    expect(screen.getByText(signOutUnsaved)).toBeInTheDocument();
    expect(everywhere(kit)).not.toContain("River Studio");
  };
  // On the same connection, and again on the next one.
  await kit.bye(reason);
  says();
  await kit.connect(2);
  await kit.bye(reason);
  says();
  // One that ends more than the sign-in does take its place.
  await kit.connect(3);
  await kit.bye("removed");
  await heading("This browser was removed");
}, 20_000);

test.each(held)("while %s is held, the page still says that too many tabs are open", async (reason, title) => {
  const kit = open();
  await kit.signedIn();
  await kit.bye(reason);
  await kit.connect(2);
  await kit.bye("tabs");
  await heading(title);
  expect(screen.getByRole("main")).toHaveTextContent("Too many tabs of this browser are open.");
});

// --- The time of the sign-in without a connection ---

test.each(["stands still", "goes back"] as const)("the sign-in runs out by the other clock when the one on the wall %s", async wall => {
  const kit = open({ wall });
  await kit.signedIn();
  await screen.findByText(/^River Studio/);
  await cut(kit);
  await kit.pass(8_960_000);
  expect(screen.getByText(/^River Studio/)).toBeInTheDocument();
  await kit.pass(60_000);
  await heading("Your sign-in has ended");
  expect(everywhere(kit)).not.toContain("River Studio");
});

test.each([-600_000, 0, 600_000])("without a connection the view goes when the sign-in has run out, with a clock that is off by %i", async offset => {
  const kit = open({ offset });
  await kit.signedIn();
  await screen.findByText(/^River Studio/);
  // With a connection the service says it, so the page does not go ahead of it.
  await kit.pass(100);
  await cut(kit);
  await kit.pass(8_960_000);
  // Readable, and nothing can be sent.
  expect(screen.getByText(/^River Studio/)).toBeInTheDocument();
  expect(isOff("Freeze all")).toBe(true);
  await kit.pass(60_000);
  await heading("Your sign-in has ended");
  expect(screen.getByRole("main")).toHaveTextContent("This page is not connected, and your sign-in has run out.");
  for (const name of [kit.view.name, ...kit.view.tasks.map(item => item.title), ...kit.view.agents.map(item => item.name)]) expect(everywhere(kit)).not.toContain(name);
  // Nobody who asks now gets it either.
  const late: unknown[] = [];
  await act(async () => {
    kit.source.snapshot().then(view => { late.push(view); }, () => {});
    await new Promise(done => setTimeout(done, 20));
  });
  expect(late).toEqual([]);
  await kit.connect(2);
  // The connection alone brings nothing back.
  await heading("Your sign-in has ended");
  await kit.account("signed_in");
  await kit.snapshot();
  expect(await screen.findByText(/^River Studio/)).toBeInTheDocument();
  expect(isOff("Freeze all")).toBe(false);
});

test("the time runs out by itself, and never while the page is connected", async () => {
  const kit = open();
  await kit.signedIn();
  const short = () => kit.say({ type: "account", now: kit.view.now, epoch: 9, state: "signed_in", expires: kit.view.now + 300, why: null, needs: "passkey", window: null });
  const wait = () => act(async () => { await new Promise(done => setTimeout(done, 500)); });
  await short();
  await wait();
  await kit.pass(10_000);
  expect(screen.getByText(/^River Studio/)).toBeInTheDocument();
  await short();
  await cut(kit);
  expect(screen.getByText(/^River Studio/)).toBeInTheDocument();
  await wait();
  await heading("Your sign-in has ended");
});

// --- The enrolment ---

test.each([["none", {}], ["unreadable", { found: "unreadable" }], ["elsewhere", { found: { workspace: "B".repeat(42) + "A" } }]] as const)(
  "a browser that is not added (%s) says so in the words of these screens", async (why, more) => {
    open({ added: why !== "none", ...more });
    expect(await screen.findByText(notAddedText[why])).toBeInTheDocument();
    expect(document.body.textContent + document.title).not.toMatch(/enrol|computer/i);
  });

test("a second link that is opened during an enrolment leaves the address, and the page says that it was dropped", async () => {
  const kit = open({ added: false, hash: `#enrol=${code}` });
  await heading("Add this browser");
  await user.click(button("Add this browser"));
  await waitFor(() => expect(kit.runs).toHaveLength(1));
  expect(screen.queryByText(linkDropped)).toBeNull();
  await kit.goTo(`#enrol=${code}`);
  expect(screen.getByText(linkDropped)).toHaveAttribute("role", "alert");
  expect([kit.address.hash, kit.runs.length]).toEqual(["", 1]);
  await kit.tell(ready());
  await heading("Choose how you prove that it is you");
  await user.click(button("Cancel"));
  expect(screen.queryByText(linkDropped)).toBeNull();
  await kit.goTo(`#enrol=${code}`);
  await heading("Add this browser");
  expect(screen.queryByText(linkDropped)).toBeNull();
});

test("a link in the address leads through every step, and nothing of it stays", async () => {
  const release = vi.fn(async () => {});
  awake(async () => ({ release, addEventListener() {} }));
  const kit = open({ added: false, hash: `#enrol=${code}` });
  await heading("Add this browser");
  expect(screen.getByRole("main")).toHaveTextContent("Use only a link that you made yourself just now at your machine.");
  expect([kit.address.hash, kit.runs.length]).toEqual(["", 0]);
  await user.click(button("Add this browser"));
  await waitFor(() => expect(kit.runs).toHaveLength(1));
  await heading("Connecting");
  await kit.tell(ready());
  await heading("Choose how you prove that it is you");
  expect(kit.made).toHaveLength(0);
  act(() => { button("Make a passkey for this browser").click(); expect(kit.made).toHaveLength(1); });
  await heading("Go on in the prompt");
  await act(async () => { kit.made[0]!.no(); });
  expect(await screen.findByText("No passkey was made. You can try again.")).toHaveAttribute("role", "alert");
  await user.click(button("Make a passkey for this browser"));
  await act(async () => { kit.made[1]!.yes(); });
  await heading("Checking");
  await kit.tell({ type: "enrol_check", credential: "CQ", nonce: Buffer.alloc(32, 6).toString("base64url"), expires: 5_000 });
  await heading("Check the passkey");
  expect(kit.made).toHaveLength(2);
  await user.click(button("Use it once to check"));
  await act(async () => { kit.made[2]!.yes(); });
  expect(screen.queryByRole("group")).toBeNull();
  await kit.tell({ type: "enrol_wait", knock: lasting });
  await heading("Compare this at your machine");
  expect(screen.getByRole("main")).toHaveFocus();
  expect(screen.getByRole("main")).toHaveTextContent("Compare all five groups, not only the two that you type.");
  const groups = screen.getByRole("group", { name: "Five groups to compare" }).textContent!.trim().split(/\s+/);
  expect(groups).toHaveLength(5);
  await kit.tell({ type: "enrol_done", name: "Studio Mac" });
  await heading("This browser has been added");
  expect([kit.written.length, kit.reload.mock.calls.length, release.mock.calls.length]).toEqual([1, 1, 1]);
  for (const hidden of [code, lasting, knock, secret.toString("hex"), groups.join(" "), groups[4]!]) expect(everywhere(kit)).not.toContain(hidden);
});

test("a pasted link leaves the field at once, and a wrong one says why and offers the field again", async () => {
  const kit = open({ added: false });
  await heading("This browser has not been added yet");
  expect(screen.getByText(notAddedText.none)).toBeInTheDocument();
  expect(isOff("Use this link")).toBe(true);
  await paste(link.slice(0, -4));
  await heading("This browser was not added");
  expect(screen.getByText(/^This is not a whole link/).closest("[role=alert]")).not.toBeNull();
  expect(everywhere(kit)).not.toContain(code.slice(0, 40));
  // The same screen again, so the same field.
  await paste(link.slice(0, -8));
  expect(screen.getByLabelText(/^The link from the machine/)).toHaveValue("");
  expect(isOff("Use this link")).toBe(true);
  await paste(link);
  await heading("Add this browser");
  expect(everywhere(kit)).not.toContain(code.slice(0, 40));
  await user.click(button("Cancel"));
  await heading("This browser has not been added yet");
  expect(kit.runs).toHaveLength(0);
});

test("the fingerprint goes with the connection, and the page says that a new link is needed", async () => {
  const kit = open({ added: false, hash: `#enrol=${code}` });
  await heading("Add this browser");
  const groups = await toCompare(kit);
  expect(screen.getByRole("main")).toHaveTextContent("Do not lock this device");
  await act(async () => { kit.run.options.onEnd({ by: "socket" } as never); });
  await heading("This browser may have been added");
  for (const text of ["The connection broke. This link cannot be used again. Make a new link at the machine.", "If this browser is there, remove it."]) expect(screen.getByRole("main")).toHaveTextContent(text);
  expect(everywhere(kit)).not.toContain(groups[0]);
  expect(kit.written).toHaveLength(0);
});

test("a link that is opened over a live view hides it, asks before it replaces the entry, and gives the view back", async () => {
  const kit = open();
  await kit.signedIn();
  await screen.findByText(/^River Studio/);
  await kit.goTo(`#enrol=${code}`);
  await heading("Add this browser");
  expect(screen.queryByText(/River Studio/)).toBeNull();
  await user.click(button("Add this browser"));
  await heading("Add this browser again?");
  expect(kit.runs).toHaveLength(0);
  await user.click(button("Replace it"));
  await waitFor(() => expect(kit.runs).toHaveLength(1));
  await kit.tell({ type: "enrol_refused", reason: "used_twice" });
  await heading("This browser was not added");
  await user.click(button("Go back"));
  expect(await screen.findByText(/^River Studio/)).toBeInTheDocument();
  // A lock that comes under the screen of the link still takes the view.
  await kit.goTo(`#enrol=${code}`);
  await kit.account("locked");
  await user.click(button("Cancel"));
  await heading("Your sign-in has ended");
  expect(everywhere(kit)).not.toContain("River Studio");
});

// --- The screen stays on ---

test("the screen is kept on at the fingerprint, again after the page was hidden, and let go on each way out", async () => {
  const locks: { release: ReturnType<typeof vi.fn>; lose(): void }[] = [];
  let hold: (() => void) | null = null, wait = false;
  awake(() => new Promise(yes => {
    const give = () => {
      let lose = () => {};
      const lock = { release: vi.fn(async () => {}), addEventListener: (_: string, call: () => void) => { lose = call; }, lose: () => lose() };
      locks.push(lock);
      yes(lock);
    };
    if (wait) hold = give; else give();
  }));
  const ways: ((kit: Kit) => Promise<unknown>)[] = [
    () => user.click(button("Cancel")),
    kit => act(async () => { kit.run.options.onEnd({ by: "socket" } as never); }),
    kit => kit.tell({ type: "enrol_refused", reason: "cancelled" }),
    async () => cleanup()
  ];
  for (const leave of ways) {
    locks.length = 0;
    const kit = open({ added: false, hash: `#enrol=${code}` });
    await heading("Add this browser");
    expect(locks).toHaveLength(0);
    await toCompare(kit);
    await screen.findByText(/^This page keeps the screen on/);
    act(() => locks[0]!.lose());
    expect(screen.getByText(/^Do not lock this device/)).toBeInTheDocument();
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(locks).toHaveLength(2);
    await leave(kit);
    expect(locks[1]!.release).toHaveBeenCalledTimes(1);
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(locks).toHaveLength(2);
    cleanup();
  }
  // It came only after he had left.
  wait = true;
  locks.length = 0;
  const kit = open({ added: false, hash: `#enrol=${code}` });
  await heading("Add this browser");
  await toCompare(kit);
  await user.click(button("Cancel"));
  await act(async () => { hold!(); });
  expect(locks[0]!.release).toHaveBeenCalledTimes(1);
}, 30_000);

// --- The minutes after a proof ---

const value = "D".repeat(42) + "A", mark = { "agentrelay.window.here": "1" };
const ended = (kit: Kit) => kit.wires.flatMap(wire => wire.sent).filter(({ type }) => type === "end_window").length;
const strip = () => screen.queryByRole("group", { name: "Time of your last proof" });
const timeOf = (kit: Kit, count = 0) => ({ until: kit.view.now + 300_000, count });
const yes = /^(Approve|Confirm result)$/;
async function ask(which: RegExp) {
  await user.click(await screen.findByRole("button", { name: which }));
  await user.click(button(yes));
  fireEvent.change(within(await screen.findByRole("dialog")).getByRole("textbox"), { target: { value: "Seen" } });
}
const confirm = () => within(screen.getByRole("dialog")).getByRole("button", { name: yes });
// A proof with its minutes, in the order of the service.
async function prove(kit: Kit) {
  await ask(/Start merge work/);
  await kit.request(5);
  await waitFor(() => expect(confirm()).not.toHaveAttribute("aria-disabled", "true"));
  expect(screen.getByRole("dialog")).toHaveTextContent("After it, most actions need no touch here for up to 5 minutes.");
  await user.click(confirm());
  await act(async () => { kit.prompts.at(-1)!.touch(); });
  await kit.say({ type: "window", value, until: kit.view.now + 300_000 });
  await kit.account("signed_in", null, timeOf(kit));
  await kit.say({ type: "outcome", ref: "r-1", status: 200, body: { status: "confirmed", duplicate: false, version: 2, summary: "Approved." } });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}
const minutes = (minding: Parameters<typeof openRemotePage>[4] = {}) => {
  location.hash = "#/A/approvals";
  return open({ scenario: "Approvals pending", minding: { reloaded: () => false, ...minding } });
};

test("a proof covers the next action, which goes without a touch, and the time is the one of the service", async () => {
  const told: unknown[] = [], scopes: string[] = [];
  const kit = minutes({ tabs(scope) { scopes.push(scope); return { tell: what => { told.push(what); }, hear() {}, close() {} }; } });
  await kit.signedIn();
  expect(strip()).toBeNull();
  await prove(kit);
  // The clock of this browser is years away from the one in the frames.
  expect(Math.abs(Date.now() - kit.view.now)).toBeGreaterThan(3_600_000);
  expect(strip()).toHaveTextContent(/^No touch for most actions until \d\d:\d\d\. [45] min left\./);
  expect([scopes, told]).toEqual([[workspace], [{ value }]]);
  await ask(/Start build work/);
  expect(screen.getByRole("dialog")).toHaveTextContent("No touch is needed.");
  await user.click(confirm());
  const sent = kit.wire.sent.at(-1)!;
  expect(sent).toMatchObject({ type: "covered", value, policyVersion: kit.view.policyVersion });
  expect(kit.prompts).toHaveLength(1);
  await kit.account("signed_in", null, timeOf(kit, 1));
  await kit.say({ type: "outcome", ref: sent.ref, status: 200, body: { status: "confirmed", duplicate: false, version: 3, summary: "Approved." } });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(strip()).toHaveTextContent("1 action so far.");
  expect(everywhere(kit)).not.toContain(value);
});

test("an end counts only at an account without a time, and is asked for again after a lost connection", async () => {
  const kit = minutes();
  await kit.signedIn();
  await prove(kit);
  await user.click(button("End now"));
  await waitFor(() => expect(ended(kit)).toBe(1));
  // One that was on its way already.
  await kit.account("signed_in", null, timeOf(kit, 1));
  expect(strip()).toHaveTextContent("Ending the time of your last proof.");
  await act(async () => { kit.wire.options.onEnd({ by: "socket" } as never); });
  expect(strip()).toHaveTextContent("The end is not confirmed.");
  await kit.connect(2);
  await kit.account("signed_in", null, timeOf(kit, 1));
  expect(ended(kit)).toBe(1);
  await kit.snapshot();
  await waitFor(() => expect(ended(kit)).toBe(2));
  await kit.account("signed_in");
  expect(strip()).toBeNull();
});

test("an end without any answer is told as not confirmed after its time", async () => {
  const waits: (() => void)[] = [];
  const kit = minutes({ timers: { set(run, ms) { expect(ms).toBe(20_000); waits.push(run); return waits.length; }, clear() {} } });
  await kit.signedIn();
  await prove(kit);
  await user.click(button("End now"));
  expect(strip()).toHaveTextContent("Ending the time of your last proof.");
  await act(async () => { waits[0]!(); });
  expect(strip()).toHaveTextContent("The end is not confirmed.");
});

test("a page that was loaded again ends the time as soon as its first view is there", async () => {
  const kit = minutes({ reloaded: () => true });
  await kit.connect(1);
  await kit.account("signed_in", null, timeOf(kit));
  expect(ended(kit)).toBe(0);
  await kit.snapshot();
  await waitFor(() => expect(ended(kit)).toBe(1));
  await kit.account("signed_in");
  expect(strip()).toBeNull();
});

test.each<ByeReason>(["expired", "signed_out"])("after %s the page has no value any more, also when the time still runs", async reason => {
  const kit = minutes();
  await kit.signedIn();
  await prove(kit);
  await kit.bye(reason);
  await kit.connect(2);
  await kit.account("signed_in", null, timeOf(kit));
  await kit.snapshot();
  await waitFor(() => expect(strip()).toHaveTextContent("This page asks for a touch."));
});

test("the storage of the tab holds one fixed mark and nothing else, whatever happens", async () => {
  vi.spyOn(performance, "getEntriesByType").mockReturnValue([{ type: "navigate" }] as never);
  const stored = () => expect([{ ...sessionStorage }, { ...localStorage }]).toEqual([mark, {}]);
  const reasons: ByeReason[] = ["expired", "shutdown", "slow", "tabs", "busy", "locked", "revoked", "removed", "signed_out", "off", "idle", "view_changed"];
  for (const reason of reasons) {
    sessionStorage.clear();
    const kit = minutes({ reloaded: () => wasReloaded() });
    await kit.signedIn();
    stored();
    await prove(kit);
    stored();
    await user.click(button("End now"));
    await kit.account("signed_in");
    stored();
    await user.click(button("This browser"));
    await user.click(screen.getByRole("menuitem", { name: /^Sign out/ }));
    await kit.say({ type: "signed_out", saved: true });
    stored();
    await kit.bye(reason);
    stored();
    cleanup();
    kit.source.close();
  }
  sessionStorage.clear();
  open({ added: false, minding: {} });
  await heading("This browser has not been added yet");
  expect({ ...sessionStorage }).toEqual({});
}, 40_000);

// --- "Revoke all" ---

type Asked = { type: string; request: string; epoch: number; freeze: boolean };
const revokes = (kit: Kit) => kit.wires.flatMap(wire => wire.sent).filter(({ type }) => type === "revoke_all") as unknown as Asked[];
const answer = (kit: Kit, saved = true, frozen: boolean | null = null) => kit.say({ type: "revoke_result", request: revokes(kit).at(-1)!.request, saved, frozen });
const keptRevoke = () => localStorage.getItem("agentrelay.revoke");
async function askRevoke(from: "the workspace" | "a page without a view", freeze = false) {
  if (from === "the workspace") {
    await user.click(button("This browser"));
    await user.click(screen.getByRole("menuitem", { name: /^Revoke all/ }));
  } else await user.click(button("Revoke all"));
  const dialog = within(await screen.findByRole("dialog", { name: "Revoke all remote access" }));
  if (freeze) await user.click(dialog.getByRole("radio", { name: /^End remote access and freeze all work/ }));
  await user.click(dialog.getByRole("button", { name: "Revoke all" }));
}
const noStops = (kit: Kit) => {
  expect(screen.queryByRole("button", { name: /Freeze all|Revoke all/ })).toBeNull();
  expect(kit.source.page.stops()).toEqual({ freeze: false, revoke: false });
};
const done = "Done. Remote access has ended", revokedTitle = "Remote access is revoked";

test("from a signed-in page: nothing leaves before the confirmation, and only the sealed answer says that it is done", async () => {
  const kit = open();
  await kit.signedIn();
  await user.click(button("This browser"));
  await user.click(screen.getByRole("menuitem", { name: /^Revoke all/ }));
  const dialog = await screen.findByRole("dialog", { name: "Revoke all remote access" }), inside = within(dialog);
  expect(inside.getByRole("button", { name: "Keep as is" })).toHaveFocus();
  expect(inside.getByRole("radio", { name: /^End remote access only/ })).toBeChecked();
  // Enter in a choice is no confirmation, and leaving is none either.
  await user.click(inside.getByRole("radio", { name: /freeze all work/ }));
  await user.keyboard("{Enter}");
  expect(dialog).toBeInTheDocument();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(button("This browser")).toHaveFocus());
  expect([revokes(kit), keptRevoke()]).toEqual([[], null]);
  await askRevoke("the workspace");
  await heading("Sent, not confirmed yet");
  expect(screen.getByRole("main")).toHaveFocus();
  const [asked] = revokes(kit);
  expect(asked).toEqual({ type: "revoke_all", request: expect.stringMatching(/^[a-f0-9]{32}$/), epoch: 1, freeze: false });
  expect(screen.queryByRole("navigation")).toBeNull();
  await answer(kit);
  await heading(done);
  expect(screen.getByRole("main")).toHaveTextContent("This did not freeze the work.");
  // The rest of the page has heard it with the answer and not only at the goodbye.
  expect(screen.getByRole("main")).toHaveTextContent("Texts that you had not sent are gone.");
  let heard: unknown;
  kit.source.watchConnection(now => { heard = now; })();
  expect(heard).toMatchObject({ state: "signed_out", cause: "revoked" });
  for (const name of [kit.view.name, kit.view.tasks[0]!.title]) expect(everywhere(kit)).not.toContain(name);
  expect(keptRevoke()).toBeNull();
  await kit.bye("revoked");
  await heading(done);
  // Let back in: nothing is sent again.
  await user.click(button("Try again"));
  await kit.signedIn(2);
  expect(await screen.findByRole("button", { name: "This browser" })).toBeInTheDocument();
  expect(revokes(kit)).toHaveLength(1);
}, 20_000);

test("the answer clears the page also when the goodbye after it never comes", async () => {
  const kit = open();
  await kit.signedIn();
  await askRevoke("the workspace");
  await answer(kit);
  await heading(done);
  // Nobody who asks now gets the view of before.
  const late: unknown[] = [];
  await act(async () => {
    kit.source.snapshot().then(view => { late.push(view); }, () => {});
    await new Promise(next => setTimeout(next, 50));
  });
  expect(late).toEqual([]);
  await act(async () => { kit.wire.options.onEnd({ by: "closed" } as never); });
  await heading(done);
  await kit.connect(2);
  await kit.account("locked", "no_proof");
  await heading("Sign in");
  expect(revokes(kit)).toHaveLength(1);
}, 20_000);

test.each([["the sign-in", "expired"], ["the signed-out page", "signed_out"]])("%s has neither stop, and says that both come after the sign-in", async (_, how) => {
  const kit = open();
  if (how === "signed_out") {
    await kit.signedIn();
    await user.click(button("This browser"));
    await user.click(screen.getByRole("menuitem", { name: /^Sign out/ }));
    await kit.say({ type: "signed_out", saved: true });
    noStops(kit);
    await kit.bye("signed_out");
    noStops(kit);
    await kit.connect(2);
    noStops(kit);
    await kit.account("locked", "no_proof");
    await heading("You are signed out");
  } else {
    await kit.connect(1);
    await kit.account("locked");
    await heading("Your sign-in has ended");
  }
  noStops(kit);
  expect(screen.getByRole("main")).toHaveTextContent(stopsAfterSignIn);
  expect(screen.getByRole("main")).toHaveTextContent("This did not freeze the work.");
  // Also not for a caller that asks past the buttons.
  expect([kit.source.page.revoke.ask(true), revokes(kit), keptRevoke()]).toEqual([false, [], null]);
}, 20_000);

test("a page that comes back locked keeps the request, sends it only after the sign-in, and says so", async () => {
  const kit = open();
  await kit.signedIn();
  await askRevoke("the workspace", true);
  await waitFor(() => expect(revokes(kit)).toHaveLength(1));
  await cut(kit);
  await heading("Not confirmed");
  await kit.connect(2);
  await kit.account("locked");
  // The sign-in is in front, or he could never get there.
  await heading("Your sign-in has ended");
  expect(screen.getByRole("main")).toHaveTextContent(/Your “Revoke all” is not confirmed\. Remote access may still be open, and work may not be frozen\. This page sends it right after you have signed in, until \d\d:\d\d\. Access then ends for every browser\./);
  expect(screen.getByRole("main")).toHaveTextContent("If you stop sending it, the machine may still end remote access and freeze all work.");
  noStops(kit);
  await kit.pass(60_000);
  await kit.account("locked");
  expect([revokes(kit).length, keptRevoke() !== null]).toEqual([1, true]);
  await kit.request();
  await waitFor(() => expect(isOff("Sign in with your passkey")).toBe(false));
  await user.click(button("Sign in with your passkey"));
  await act(async () => { kit.prompts[0]!.touch(); });
  await kit.say({ type: "proved", ref: "r-1" });
  expect(revokes(kit)).toHaveLength(1);
  await kit.account("signed_in");
  // The tries of the sign-in count among the texts before the first view, so it waits for that one.
  await kit.pass(5_000);
  expect(revokes(kit)).toHaveLength(1);
  await kit.snapshot();
  await waitFor(() => expect(revokes(kit)).toHaveLength(2));
  expect(revokes(kit)[1]).toEqual(revokes(kit)[0]);
  await answer(kit, true, true);
  await heading(done);
}, 20_000);

// The loop of the page before this step: it sent the request on the locked connection, took the refusal for a fault,
// connected anew and sent it again, and the sign-in could not be reached.
test("a kept request does not make a locked page connect again and again, and the sign-in can be reached", async () => {
  localStorage.setItem("agentrelay.revoke", JSON.stringify({ request: "ab".repeat(16), epoch: 1, freeze: false, asked: Date.now() - 1_000, workspace }));
  const kit = open();
  // As the service: a refusal for each one, and the channel ends the connection when the page throws.
  const refuse = async () => {
    for (const wire of kit.wires) for (const _ of wire.sent.filter(({ type }) => type === "revoke_all").splice(0)) try {
      wire.options.onText(JSON.stringify({ type: "refused", status: 403, body: { status: "denied", code: "forbidden", message: "Not from here." } }));
    } catch { await act(async () => { wire.options.onEnd({ by: "page" } as never); }); }
  };
  await kit.connect(1);
  await kit.account("locked");
  await refuse();
  await act(async () => { await new Promise(next => setTimeout(next, 2_500)); });
  expect([kit.wires.length, revokes(kit)]).toEqual([1, []]);
  await heading("Your sign-in has ended");
  await kit.request();
  await waitFor(() => expect(isOff("Sign in with your passkey")).toBe(false));
}, 10_000);

test("on the page of the sign-in the request can be taken away, and ends after its ten minutes", async () => {
  for (const how of ["taken away", "too old"]) {
    const kit = open();
    await kit.signedIn();
    await askRevoke("the workspace");
    await waitFor(() => expect(revokes(kit)).toHaveLength(1));
    await kit.bye("expired");
    await kit.connect(2);
    await kit.account("locked");
    await heading("Your sign-in has ended");
    if (how === "taken away") {
      await user.click(button("Stop sending it"));
      expect(document.body).not.toHaveTextContent("Your “Revoke all”");
    } else {
      await kit.pass(600_000);
      await heading("Your sign-in has ended");
      expect(screen.getByRole("main")).toHaveTextContent("Your “Revoke all” is not confirmed. Remote access may still be open. This page does not send it any more.");
    }
    expect([screen.queryByRole("button", { name: "Stop sending it" }), keptRevoke()]).toEqual([null, null]);
    await kit.account("signed_in");
    await kit.snapshot();
    if (how === "too old") {
      await heading("Not confirmed");
      await user.click(button("Go on"));
    }
    expect(await screen.findByRole("button", { name: "This browser" })).toBeInTheDocument();
    expect(revokes(kit)).toHaveLength(1);
    cleanup();
    kit.source.close();
  }
}, 20_000);

test("a refusal of the request is no answer: it ends the connection, and nothing says that it is done", async () => {
  const kit = open();
  await kit.connect(1);
  await kit.account("signed_in");
  await askRevoke("a page without a view");
  await waitFor(() => expect(revokes(kit)).toHaveLength(1));
  expect(() => kit.wire.options.onText(JSON.stringify({ type: "refused", status: 403, body: { status: "denied", code: "forbidden", message: "Sign in first." } }))).toThrow("does not understand");
  await cut(kit);
  await heading("Not confirmed");
  expect(document.body).not.toHaveTextContent(/\bDone\b/);
  expect(keptRevoke()).not.toBeNull();
});

test.each([
  [true, false, "Remote access has ended, but work is not frozen", "The machine could not confirm the freeze"],
  [false, true, "Ended for now, but not saved", "All work is frozen"],
  [false, false, "Ended for now, but not saved", "The machine could not confirm the freeze"]
] as const)("the page says exactly what the answer says: saved %s, frozen %s", async (saved, frozen, title, text) => {
  const kit = open();
  await kit.connect(1);
  await kit.account("signed_in");
  await askRevoke("a page without a view", true);
  await answer(kit, saved, frozen);
  await heading(title);
  expect(screen.getByRole("main")).toHaveTextContent(text);
});

test("after a cut it is not confirmed, the same request goes again on the next connection, and that answer counts", async () => {
  const kit = open();
  await kit.signedIn();
  await askRevoke("the workspace", true);
  await waitFor(() => expect(revokes(kit)).toHaveLength(1));
  await act(async () => { kit.wire.options.onEnd({ by: "closed" } as never); });
  await heading("Not confirmed");
  expect(button("Try now")).toBeInTheDocument();
  expect(screen.getByRole("main")).toHaveTextContent(/Remote access may still be open, and work may not be frozen\..*This page is still trying\..*until \d\d:\d\d\./);
  await kit.connect(2);
  expect(revokes(kit)).toHaveLength(1);
  await kit.account("signed_in");
  await waitFor(() => expect(revokes(kit)).toHaveLength(2));
  expect(revokes(kit)[1]).toEqual(revokes(kit)[0]);
  await answer(kit, true, true);
  await heading(done);
}, 20_000);

test("a reload in between keeps the request, and nothing secret lies in the storage", async () => {
  const first = open();
  await first.signedIn();
  await askRevoke("the workspace");
  await waitFor(() => expect(revokes(first)).toHaveLength(1));
  expect(Object.keys(localStorage)).toEqual(["agentrelay.revoke"]);
  expect(JSON.parse(keptRevoke()!)).toEqual({ request: revokes(first)[0]!.request, epoch: 1, freeze: false, asked: expect.any(Number), workspace });
  expect(keptRevoke()).not.toContain(knock);
  cleanup();
  first.source.close();
  const kit = open();
  await heading("Not confirmed");
  await kit.connect(1);
  await kit.account("signed_in");
  await waitFor(() => expect(revokes(kit)).toEqual(revokes(first)));
  await heading("Not confirmed");
  await answer(kit);
  await heading(done);
  expect(keptRevoke()).toBeNull();
}, 20_000);

test("after ten minutes the page stops and says that it was never confirmed", async () => {
  const kit = open();
  await kit.signedIn();
  await askRevoke("the workspace");
  await waitFor(() => expect(revokes(kit)).toHaveLength(1));
  await kit.pass(10_000);
  await heading("Not confirmed");
  // The connection stands, so there is nothing to try.
  expect(screen.queryByRole("button", { name: "Try now" })).toBeNull();
  expect(screen.getByRole("main")).toHaveTextContent("If you stop sending it, the machine may still end remote access.");
  await kit.pass(589_000);
  expect(screen.getByRole("main")).toHaveTextContent("This page is still trying.");
  await kit.pass(1_000);
  expect(screen.getByRole("main")).toHaveTextContent("was never confirmed. Remote access may still be open.");
  expect(screen.getByRole("main")).toHaveTextContent("The machine shows whether access has ended and whether this is saved.");
  expect(keptRevoke()).toBeNull();
  await user.click(button("Go on"));
  expect(await screen.findByRole("button", { name: "This browser" })).toBeInTheDocument();
  await act(async () => { kit.wire.options.onEnd({ by: "closed" } as never); });
  await kit.connect(2);
  await kit.account("signed_in");
  expect(revokes(kit)).toHaveLength(1);
}, 20_000);

test.each([
  ["revoked", revokedTitle, "The machine shows whether this is saved.", true], ["locked", "This browser is suspended", "Your “Revoke all” is not confirmed. Other browsers may still get in.", true],
  ["off", "Remote access is switched off", "Your “Revoke all” is not confirmed.", false], ["removed", "This browser was removed", "Your “Revoke all” is not confirmed.", false],
  ["idle", "This page has waited too long", "Your “Revoke all” is not confirmed.", false]
] as const)("a goodbye “%s” without the answer is never told as done", async (reason, title, text, stops) => {
  const kit = open();
  await kit.connect(1);
  await kit.account("signed_in");
  await askRevoke("a page without a view", true);
  await waitFor(() => expect(revokes(kit)).toHaveLength(1));
  await kit.bye(reason);
  await heading(title);
  expect(screen.getByRole("main")).toHaveTextContent(text);
  expect(screen.getByRole("main")).toHaveTextContent("Nobody here knows whether all work is frozen. The machine shows it.");
  expect(document.body).not.toHaveTextContent(/\bDone\b/);
  expect(keptRevoke() === null).toBe(stops);
  // In again, however that came.
  kit.source.page.reconnect();
  await kit.connect(2);
  await kit.account("locked");
  await heading("Your sign-in has ended");
  expect(screen.queryByRole("button", { name: "Stop sending it" }) === null).toBe(stops);
  expect(revokes(kit)).toHaveLength(1);
  await kit.account("signed_in");
  await kit.snapshot();
  await waitFor(() => expect(revokes(kit)).toHaveLength(stops ? 1 : 2));
}, 20_000);

test("once access was let back in, the old request ends nothing and the page makes no new one of it", async () => {
  const kit = open();
  await kit.signedIn();
  await askRevoke("the workspace", true);
  await waitFor(() => expect(revokes(kit)).toHaveLength(1));
  await act(async () => { kit.wire.options.onEnd({ by: "closed" } as never); });
  await kit.connect(2);
  // The epoch of this account is a later one.
  await kit.account("signed_in");
  await kit.snapshot();
  await waitFor(() => expect(revokes(kit)).toHaveLength(2));
  expect(revokes(kit).map(({ epoch }) => epoch)).toEqual([1, 1]);
  await kit.say({ type: "revoke_old", request: revokes(kit)[0]!.request });
  await heading("Remote access was opened again");
  expect(screen.getByRole("main")).toHaveTextContent(/so the machine does not carry out this request now\. An earlier try may have ended it\..*Nobody here knows whether all work is frozen\./);
  await user.click(button("Go on"));
  expect(await screen.findByRole("button", { name: "This browser" })).toBeInTheDocument();
  await kit.account("signed_in");
  expect([revokes(kit).length, keptRevoke()]).toEqual([2, null]);
  // A new one needs the dialog again, and names the epoch of now.
  await askRevoke("the workspace");
  await waitFor(() => expect(revokes(kit)).toHaveLength(3));
  expect(revokes(kit)[2]!.epoch).toBe(3);
  expect(revokes(kit)[2]!.request).not.toBe(revokes(kit)[0]!.request);
}, 20_000);

test.each<[string, (request: string) => object]>([
  ["a wrong id", () => ({ type: "revoke_result", request: "f".repeat(32), saved: true, frozen: null })],
  ["one field more", request => ({ type: "revoke_result", request, saved: true, frozen: null, more: 1 })],
  ["a freeze that nobody asked for", request => ({ type: "revoke_result", request, saved: true, frozen: true })],
  ["no word about saving", request => ({ type: "revoke_result", request, frozen: null })],
  ["an old one with more", request => ({ type: "revoke_old", request, saved: true })]
])("an answer with %s ends the connection and says nothing", async (_, frame) => {
  const kit = open();
  await kit.connect(1);
  await kit.account("signed_in");
  await askRevoke("a page without a view");
  await waitFor(() => expect(revokes(kit)).toHaveLength(1));
  // source.ts looks after what a listener throws: the channel ends the connection. This double hands it on.
  expect(() => kit.wire.options.onText(JSON.stringify(frame(revokes(kit)[0]!.request)))).toThrow("does not understand");
  await heading("Sent, not confirmed yet");
  expect(keptRevoke()).not.toBeNull();
});

// --- Without a view ---

const intents = (kit: Kit) => kit.wires.flatMap(wire => wire.sent).filter(({ type }) => type === "intent").map(({ id, body }) => ({ id: id!, ...JSON.parse(body!) as { kind: string; operationId: string } }));
const reply = (kit: Kit, body: object, status = 200) => kit.say({ type: "reply", id: intents(kit).at(-1)!.id, status, body });

test("before the first view a signed-in page has both stops, and before the account neither, with the reason in words", async () => {
  const kit = open();
  const main = () => screen.getByRole("main");
  await waitFor(() => expect(main()).toHaveTextContent("Connecting to the computer through the relay."));
  const none = () => {
    noStops(kit);
    expect(main()).toHaveTextContent("“Freeze all” and “Revoke all” are here once the machine has told this page that you are signed in.");
  };
  none();
  await kit.connect(1);
  none();
  await kit.account("signed_in");
  await heading("No current view");
  expect([isOff("Freeze all"), isOff("Revoke all")]).toEqual([false, false]);
  await user.click(button("Freeze all"));
  let dialog = within(await screen.findByRole("dialog", { name: "Freeze all" }));
  expect(dialog.getByRole("button", { name: "Keep as is" })).toHaveFocus();
  await user.click(dialog.getByRole("button", { name: "Keep as is" }));
  expect(button("Freeze all")).toHaveFocus();
  expect(intents(kit)).toEqual([]);
  await user.click(button("Freeze all"));
  dialog = within(await screen.findByRole("dialog", { name: "Freeze all" }));
  await user.click(dialog.getByRole("button", { name: "Freeze all" }));
  await waitFor(() => expect(intents(kit)).toMatchObject([{ kind: "freeze", enabled: true, policyVersion: 1, expectedVersion: 0 }]));
  // A second press while it waits is nothing.
  await user.click(dialog.getByRole("button", { name: "Waiting for confirmation" }));
  expect(intents(kit)).toHaveLength(1);
  expect(screen.getByRole("dialog")).not.toHaveTextContent("The machine has confirmed it.");
  await reply(kit, { status: "confirmed", summary: "All work is frozen.", version: 3, duplicate: false });
  await waitFor(() => expect(screen.getByRole("dialog")).toHaveTextContent("The machine has confirmed it. All work is frozen until you resume."));
  expect(dialog.queryByRole("button", { name: "Freeze all" })).toBeNull();
});

test("a freeze before the view that is refused is not done, and one without an answer keeps its identity for the retry", async () => {
  const kit = open();
  await kit.connect(1);
  await kit.account("signed_in");
  await user.click(await screen.findByRole("button", { name: "Freeze all" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Freeze all" }));
  await user.click(dialog.getByRole("button", { name: "Freeze all" }));
  await waitFor(() => expect(intents(kit)).toHaveLength(1));
  await reply(kit, { status: "denied", code: "failed", message: "Not now." }, 403);
  expect(dialog.getByRole("alert")).toHaveTextContent("Not done. Not now.");
  await user.click(dialog.getByRole("button", { name: "Freeze all" }));
  await waitFor(() => expect(intents(kit)).toHaveLength(2));
  expect(intents(kit)[1]!.operationId).not.toBe(intents(kit)[0]!.operationId);
  await cut(kit);
  expect(dialog.getByRole("alert")).toHaveTextContent("No answer. It may have happened.");
  expect(dialog.getByRole("button", { name: "Retry same request" })).toHaveAttribute("aria-disabled", "true");
  await kit.connect(2);
  await kit.account("signed_in");
  await waitFor(() => expect(dialog.getByRole("button", { name: "Retry same request" })).not.toHaveAttribute("aria-disabled"));
  await user.click(dialog.getByRole("button", { name: "Retry same request" }));
  await waitFor(() => expect(intents(kit)).toHaveLength(3));
  expect(intents(kit)[2]!.operationId).toBe(intents(kit)[1]!.operationId);
  // The view comes first. The notice tells what became of it.
  await kit.snapshot();
  await reply(kit, { status: "confirmed", summary: "All work is frozen.", version: 3, duplicate: true });
  expect(await screen.findByText("All work is frozen.")).toBeInTheDocument();
}, 15_000);

test("with an old view after a reconnect only freeze, pause, reject and revoking an agent work, and its time is said", async () => {
  location.hash = "#/A/approvals";
  const kit = open({ scenario: "Approvals pending" });
  await kit.signedIn();
  await screen.findByText(/^River Studio/);
  const names = [/^(Approve|Confirm result)$/, "Reject", "Freeze all"], isOff = (name: string | RegExp) => screen.getAllByRole("button", { name })[0]!.getAttribute("aria-disabled") === "true";
  expect(names.map(isOff)).toEqual([false, false, false]);
  await cut(kit);
  expect(names.map(isOff)).toEqual([true, true, true]);
  expect(document.body).toHaveTextContent(/Old data\./);
  await kit.connect(2);
  await kit.account("signed_in");
  expect(document.body).toHaveTextContent(/Updating\. What you see is from \d\d:\d\d\. You can already freeze all work/);
  expect(names.map(isOff)).toEqual([true, false, false]);
  expect(document.getElementById(button(names[0]!).getAttribute("aria-describedby")!)).toHaveTextContent("Wait until the view is up to date.");
  await user.click(button("Reject"));
  const dialog = within(screen.getByRole("dialog"));
  await user.type(dialog.getByRole("textbox"), "Not now");
  await user.click(dialog.getByRole("button", { name: "Reject" }));
  await waitFor(() => expect(intents(kit)).toMatchObject([{ kind: "decide", approved: false }]));
  await reply(kit, { status: "denied", code: "stale", message: "This changed meanwhile." }, 409);
  expect(dialog.getByRole("alert")).toHaveTextContent("Not done. This changed meanwhile.");
  await user.keyboard("{Escape}");
  const go = (section: string) => act(async () => { location.hash = `#/A/${section}`; dispatchEvent(new HashChangeEvent("hashchange")); });
  await go("agents");
  await user.click(button("Actions for Moss"));
  const item = (name: string | RegExp) => screen.getByRole("menuitem", { name }).getAttribute("aria-disabled") === "true";
  expect([item(/^Pause Moss/), item(/^Change role or position/), item(/^Replace Moss/), item(/^Hand a task to Moss/)]).toEqual([false, true, true, true]);
  await user.click(screen.getByRole("menuitem", { name: /^Pause Moss/ }));
  await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Pause Moss" }));
  await waitFor(() => expect(intents(kit).at(-1)).toMatchObject({ kind: "pause", paused: true }));
  await reply(kit, { status: "confirmed", summary: "Moss is paused.", version: 9, duplicate: false });
  await go("machines");
  expect([isOff(/^Revoke the working session of/), isOff(/^Extend the working session of/)]).toEqual([false, true]);
  await go("approvals");
  await kit.snapshot();
  expect(names.map(isOff)).toEqual([false, false, false]);
}, 15_000);

test("with an old view nothing works before this connection has said that he is signed in", async () => {
  location.hash = "#/A/approvals";
  const kit = open({ scenario: "Approvals pending" });
  const go = (section: string) => act(async () => { location.hash = `#/A/${section}`; dispatchEvent(new HashChangeEvent("hashchange")); });
  const off = (name: string | RegExp) => screen.getAllByRole("button", { name })[0]!.getAttribute("aria-disabled") === "true";
  await kit.signedIn();
  await screen.findByText(/^River Studio/);
  await cut(kit);
  await kit.connect(2);
  expect(document.body).toHaveTextContent(/Updating\. What you see is from \d\d:\d\d\. Actions wait until the machine has confirmed that you are signed in\./);
  expect(document.body).not.toHaveTextContent("You can already freeze");
  const all = async (is: boolean) => {
    await go("approvals");
    expect([off("Freeze all"), off("Reject")]).toEqual([is, is]);
    await go("machines");
    expect(off(/^Revoke the working session of/)).toBe(is);
    await go("agents");
    await user.click(button("Actions for Moss"));
    expect(screen.getByRole("menuitem", { name: /^Pause Moss/ }).getAttribute("aria-disabled") === "true").toBe(is);
    await user.keyboard("{Escape}");
  };
  await all(true);
  // Also not past the buttons, for every one of the four.
  const pass = { policyVersion: kit.view.policyVersion, expectedVersion: kit.view.version };
  for (const body of [{ kind: "freeze", enabled: true }, { kind: "pause", agentId: "moss", paused: true }, { kind: "decide", approvalId: "a-1", approved: false }, { kind: "revoke", agentId: "moss" }]) {
    expect(await kit.source.submit({ ...pass, ...body, operationId: `op-${body.kind}` } as never)).toMatchObject({ status: "denied", message: expect.stringContaining(remoteText.notSignedIn) });
  }
  expect(kit.wire.sent).toEqual([]);
  await kit.account("signed_in");
  await all(false);
  // The same page, but it turns out locked.
  await cut(kit);
  await kit.connect(3);
  await all(true);
  await kit.account("locked");
  await heading("Your sign-in has ended");
  expect([kit.wire.sent.filter(({ type }) => type === "intent"), kit.wires.length]).toEqual([[], 3]);
}, 20_000);

// The service always tells the account first. A double that forgets it has to be corrected, and not the guard.
test("a view without an account before it does not let an action out: “Freeze all” is refused", async () => {
  const kit = open();
  await kit.connect(1);
  await kit.snapshot();
  await user.click(await screen.findByRole("button", { name: "Freeze all" }));
  const dialog = within(screen.getByRole("dialog"));
  await user.click(dialog.getByRole("button", { name: "Freeze all" }));
  expect(await dialog.findByRole("alert")).toHaveTextContent(remoteText.notSignedIn);
  expect(kit.wire.sent).toEqual([]);
  await kit.account("signed_in");
  await user.click(dialog.getByRole("button", { name: "Freeze all" }));
  await waitFor(() => expect(intents(kit)).toMatchObject([{ kind: "freeze", enabled: true }]));
});

test("“Resume work” does not work with an old view", async () => {
  const kit = open();
  Object.assign(kit.view, { frozen: true });
  await kit.signedIn();
  expect(await screen.findByRole("button", { name: "Resume work" })).not.toHaveAttribute("aria-disabled");
  await cut(kit);
  await kit.connect(2);
  await kit.account("signed_in");
  expect(isOff("Resume work")).toBe(true);
}, 10_000);

test("a kept request that waits for a view that does not come goes on a new connection", async () => {
  const kit = open();
  await kit.signedIn();
  await askRevoke("the workspace");
  await waitFor(() => expect(revokes(kit)).toHaveLength(1));
  await kit.bye("expired");
  await kit.connect(2);
  await kit.account("locked");
  await kit.account("signed_in");
  await kit.pass(8_000);
  await kit.connect(3);
  expect(revokes(kit)).toHaveLength(1);
  await kit.account("signed_in");
  await waitFor(() => expect(revokes(kit)).toHaveLength(2));
  expect(revokes(kit)[1]).toEqual(revokes(kit)[0]);
}, 15_000);

test("a view that comes after a goodbye, or on a locked page, is shown by nobody and kept by nobody", async () => {
  const kit = open();
  await kit.signedIn();
  await screen.findByText(/^River Studio/);
  await kit.account("locked");
  await heading("Your sign-in has ended");
  await kit.snapshot();
  await heading("Your sign-in has ended");
  expect(everywhere(kit)).not.toContain("River Studio");
  const read = vi.fn();
  void kit.source.snapshot().then(read, () => {});
  await act(async () => { await new Promise(next => setTimeout(next, 30)); });
  expect(read).not.toHaveBeenCalled();
  // A page that is drawn anew reads what the source has.
  cleanup();
  render(<App source={kit.source} />);
  await heading("Your sign-in has ended");
  await act(async () => { await new Promise(next => setTimeout(next, 30)); });
  expect(everywhere(kit)).not.toContain("River Studio");
  await kit.account("signed_in");
  await kit.snapshot();
  expect(await screen.findByText(/^River Studio/)).toBeInTheDocument();
});

test("at another view the history list goes too, and an action from before names nothing after the next sign-in", async () => {
  location.hash = "#/A/history";
  const kit = open();
  await kit.signedIn();
  await waitFor(() => expect(kit.wire.sent.some(({ type }) => type === "history")).toBe(true));
  const asked = kit.wire.sent.filter(({ type }) => type === "history");
  const entry = { id: "e-1", at: kit.view.now, actor: "operator", category: "task", action: "note", summary: "Heron was here", taskId: null, revision: null, taskVersion: null, evidence: null, important: false };
  for (const { id } of asked) await kit.say({ type: "reply", id, status: 200, body: { entries: [entry], next: null } });
  await waitFor(() => expect(document.body).toHaveTextContent("Heron was here"));
  await user.click(button("Freeze all"));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Freeze all" }));
  await waitFor(() => expect(intents(kit)).toHaveLength(1));
  await reply(kit, { status: "unknown", message: "Heron did not answer." });
  await kit.bye("view_changed");
  await heading("The view was changed");
  // He is still signed in.
  expect(screen.getByRole("main")).toHaveTextContent(stopsAgain);
  expect(screen.getByRole("main")).not.toHaveTextContent("once you have signed in");
  expect(everywhere(kit)).not.toContain("Heron");
  noStops(kit);
  await kit.signedIn(2);
  await screen.findByText(/^River Studio/);
  expect(everywhere(kit)).not.toContain("Heron");
  expect(screen.getByRole("region", { name: "Results of your actions" })).toHaveTextContent(fromBefore);
}, 15_000);

test("a refusal that comes during a sign-in is the answer to the sign-in, and says nothing about a kept request", async () => {
  const kit = open({ needs: "password" });
  await kit.signedIn();
  await askRevoke("the workspace");
  await waitFor(() => expect(revokes(kit)).toHaveLength(1));
  await kit.bye("expired");
  await kit.connect(2);
  await kit.account("locked");
  await kit.request();
  await user.type(await screen.findByLabelText("Your password"), right);
  await waitFor(() => expect(isOff("Sign in")).toBe(false));
  await user.click(button("Sign in"));
  await kit.say({ type: "refused", status: 403, body: { status: "denied", code: "forbidden", message: "This was not proved." } });
  expect(screen.getByRole("main")).toHaveTextContent("This was not proved.");
  expect(screen.getByRole("main")).toHaveTextContent("Your “Revoke all” is not confirmed.");
  expect(document.body).not.toHaveTextContent(/\bDone\b/);
  expect([revokes(kit).length, keptRevoke() !== null, kit.wires.length]).toEqual([1, true, 2]);
}, 10_000);
