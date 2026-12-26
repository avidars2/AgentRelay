// "Add a browser" in the real shell, with the double of the preview or a test in its place.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { RemoteAccess, RemoteRequest } from "../../live/contracts/remote";
import { previewSource } from "../../preview/source";
import { qrOf } from "../../shared/qr";
import type { PreviewSource } from "../../shared/preview";
import { lookAgainMs, type SendRemote } from "../../shared/remote-access";
import { App } from "../../shell/app";

let source: PreviewSource;
beforeEach(() => { location.hash = "#/A/settings"; vi.useFakeTimers(); });
afterEach(() => { cleanup(); source.close(); location.hash = ""; vi.useRealTimers(); vi.restoreAllMocks(); });

const panel = () => screen.getByRole("region", { name: "Remote access" });
const dialog = () => screen.getByRole("dialog");
const button = (name: string, box = dialog()) => within(box).getByRole("button", { name });
const isOff = (item: HTMLElement) => item.getAttribute("aria-disabled") === "true";
const press = (item: HTMLElement) => act(async () => { fireEvent.click(item); });
const pass = (seconds: number) => act(() => vi.advanceTimersByTimeAsync(seconds * 1_000));
const type = (item: HTMLElement, value: string) => act(async () => { fireEvent.change(item, { target: { value } }); });
const typed = () => within(dialog()).getByRole<HTMLInputElement>("textbox", { name: /^The last 2 groups/ });
const linkNow = () => screen.queryByText(/#enrol=/)?.textContent ?? null;
const code = () => within(dialog()).queryByRole("img", { name: "QR code with the link" });

// looks: the page looks again by itself, as it does at a real service. The preview tells of each change.
async function show(situation?: string, between: (wanted: RemoteRequest | undefined, double: SendRemote) => ReturnType<SendRemote> | null = () => null, looks = false) {
  const sent: RemoteRequest[] = [], came: string[] = [];
  source = previewSource("Normal day");
  const double = source.remoteAccess!;
  Object.assign(source, { remoteAccess: async (wanted?: RemoteRequest) => {
    if (wanted) sent.push(structuredClone(wanted));
    const answer = await (between(wanted, double) ?? double(wanted));
    if (wanted?.do !== "enrol") came.push(JSON.stringify(answer));
    return answer;
  } });
  if (situation) source.remoteSituations!.show(situation);
  if (looks) Object.assign(source, { remoteSituations: { ...source.remoteSituations!, watch: undefined } });
  render(<App source={source} />);
  await act(async () => {});
  return { sent, came };
}
const open = () => press(button("Add a browser", panel()));

test("the button is there only while access is open and connected, and never in a remote browser", async () => {
  await show();
  const offered = () => within(panel()).queryByRole("button", { name: "Add a browser" }) !== null;
  for (const name of source.remoteSituations!.names) {
    await act(async () => source.remoteSituations!.show(name));
    const now = (await source.remoteAccess!())!.body as RemoteAccess;
    expect(offered(), name).toBe(now.open && now.link === "connected");
  }
  await act(async () => source.remoteSituations!.show("As many browsers as can be added"));
  expect(isOff(button("Add a browser", panel()))).toBe(true);
  await act(async () => source.remoteSituations!.show("On and connected"));
  expect(offered()).toBe(true);
  await act(async () => source.setRemote!("full"));
  expect(offered()).toBe(false);
});

test("a browser is added: link, browser, fingerprint, and then its name in the count", async () => {
  const { sent, came } = await show();
  await open();
  const link = linkNow()!;
  expect(link).toMatch(/^https:\/\/agents\.example\.com\/#enrol=[\w-]{130}$/);
  expect(code()).not.toBeNull();
  expect(within(dialog()).getByRole("timer")).toHaveTextContent("5:00");
  await pass(3);
  expect(within(dialog()).getByRole("timer")).toHaveTextContent("4:57");
  expect(document.body).not.toHaveTextContent("3f2a");
  await pass(8);
  expect(dialog()).toHaveTextContent("A browser is using the link.");
  // Used, so nobody can take it from here any more.
  expect([linkNow(), code()]).toEqual([null, null]);
  expect(document.body).not.toHaveTextContent("3f2a");
  await pass(4);
  expect(dialog()).toHaveTextContent("3f2a 91c4 07de");
  expect(typed()).toHaveFocus();
  expect(dialog()).toHaveTextContent("May be on your other devices too.");
  const add = button("Add");
  for (const wrong of ["", "b85e", "b85e 4d1", "b85e 4d1g", "b85e 4d19 0"]) {
    await type(typed(), wrong);
    expect(isOff(add), wrong).toBe(true);
    await press(add);
  }
  expect(sent.some(item => item.do === "enrol_confirm")).toBe(false);
  await type(typed(), "0000 0000");
  await press(add);
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("These are not the last two groups. 2 tries are left.");
  expect(typed().value).toBe("");
  await type(typed(), "B85E-4d19");
  await type(within(dialog()).getByRole("textbox", { name: /^Name/ }), "Pocket phone");
  await press(add);
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("Another browser has this name, or one that reads the same.");
  await type(typed(), "b85e4d19");
  await type(within(dialog()).getByRole("textbox", { name: /^Name/ }), "Blue phone");
  await press(add);
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("Blue phone is added.");
  expect(document.body).not.toHaveTextContent("3f2a");
  await press(button("Close"));
  expect(panel()).toHaveTextContent("3 of up to 8 added");
  expect(sent.filter(item => item.do !== "enrol_show").map(item => item.do)).toEqual(["enrol", "enrol_confirm", "enrol_confirm", "enrol_confirm"]);
  // No answer but the first one ever had the link.
  expect(came.join()).not.toContain("Only-a-preview");
});

test("the link is in one text and in the drawing of its code, and gone when the dialog closes", async () => {
  const places = ["log", "info", "warn", "error", "debug"] as const, logs = places.map(place => vi.spyOn(console, place).mockImplementation(() => {}));
  const { sent } = await show();
  await open();
  const link = linkNow()!, secret = link.split("#")[1]!;
  // In no attribute, and in one text only.
  for (const item of document.querySelectorAll("*")) for (const { name, value } of item.attributes) expect(value, name).not.toContain(secret);
  expect(document.documentElement.outerHTML.split(secret)).toHaveLength(2);
  for (const place of [location.href, document.title, JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage }), JSON.stringify(await source.snapshot()), JSON.stringify(source.remoteSituations)]) expect(place).not.toContain(secret);
  expect(code()!.outerHTML).not.toContain("enrol");
  await press(button("Cancel"));
  expect(document.documentElement.outerHTML).not.toContain(secret);
  expect(sent.at(-1)).toMatchObject({ do: "enrol_cancel" });
  await pass(5);
  expect(sent.at(-1)).toMatchObject({ do: "enrol_cancel" });
  // Opened again it asks for a new one, and Escape and another page end it as well.
  await open();
  expect(sent.at(-1)).toMatchObject({ do: "enrol", replaces: null });
  await act(async () => { fireEvent.keyDown(dialog(), { key: "Escape" }); });
  expect(sent.at(-1)).toMatchObject({ do: "enrol_cancel" });
  await open();
  await act(async () => { location.hash = "#/A/tasks"; window.dispatchEvent(new HashChangeEvent("hashchange")); });
  expect(sent.at(-1)).toMatchObject({ do: "enrol_cancel" });
  for (const log of logs) expect(JSON.stringify(log.mock.calls)).not.toContain(secret);
});

test("the code is dark on light with four light modules around it", async () => {
  await show();
  await open();
  const svg = code()!, modules = qrOf(linkNow()!)!, size = modules.length + 8;
  expect(svg.getAttribute("viewBox")).toBe(`0 0 ${size} ${size}`);
  const [ground, dark] = [svg.querySelector("rect")!, svg.querySelector("path")!];
  expect([ground.getAttribute("width"), ground.getAttribute("height"), ground.getAttribute("fill"), dark.getAttribute("fill")]).toEqual([String(size), String(size), "#ffffff", "#000000"]);
  const drawn = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  for (const [, x, y, wide] of dark.getAttribute("d")!.matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g)) for (let at = 0; at < Number(wide); at++) drawn[Number(y)]![Number(x) + at] = true;
  const around = Array<boolean>(size).fill(false), side = Array<boolean>(4).fill(false);
  expect(drawn).toEqual([around, around, around, around, ...modules.map(row => [...side, ...row, ...side]), around, around, around, around]);
});

test("a link that is too long for a code is shown as text", async () => {
  const long = `https://${"a".repeat(68)}/#enrol=${"x".repeat(130)}`;
  await show(undefined, wanted => wanted?.do === "enrol" ? (async () => ({ status: 200, body: {
    answer: { ok: true, enrolment: "e".repeat(32), link: long, expires: Date.now() + 60_000 }, now: (await previewSource("Normal day").remoteAccess!())!.body } }))() : null);
  await open();
  expect(code()).toBeNull();
  expect(dialog()).toHaveTextContent("too long for a QR code");
  expect(linkNow()).toBe(long);
});

test("a copy is said only after the browser allowed it", async () => {
  await show();
  await open();
  const write = vi.fn<(text: string) => Promise<void>>().mockRejectedValueOnce(Error("denied")).mockResolvedValue();
  vi.stubGlobal("navigator", Object.create(navigator, { clipboard: { value: { writeText: write } } }));
  await press(button("Copy the link"));
  expect(dialog()).toHaveTextContent("The browser did not allow copying.");
  await press(button("Copy the link"));
  expect(dialog()).toHaveTextContent("Copied.");
  expect(write).toHaveBeenLastCalledWith(linkNow());
  // A browser that gives the page no clipboard at all.
  vi.stubGlobal("navigator", Object.create(navigator, { clipboard: { value: undefined } }));
  await press(button("Copy the link"));
  expect(dialog()).toHaveTextContent("The browser did not allow copying.");
  vi.unstubAllGlobals();
});

test("every situation of the preview has its words", async () => {
  await show();
  for (const [situation, seconds, words] of [
    ["Adding: nobody uses the link", 60, "Waiting for a browser to use the link."],
    ["Adding: the time runs out", 14, "The time is over. No browser was added."],
    ["Adding: no new link, because the connection broke", 0, "It comes back only when you start AgentRelay again."],
    ["Adding: two browsers use the link", 14, "Two browsers used this link. Somebody else may have seen it."],
    ["Adding: the browser gives up", 14, "The browser gave up."],
    ["Adding: the browser sends something wrong", 14, "The browser sent something that is not right"],
    ["Adding: access is revoked meanwhile", 18, "Remote access was revoked."],
    ["Adding: the connection breaks meanwhile", 18, "The connection has stopped because of a fault."],
    ["Adding: the browser uses the password", 16, "It uses the password."],
    ["Adding: the browser loses its connection", 18, "The browser is not connected at the moment."],
    ["Adding: the service stops answering", 13, "The service does not answer. What you see here is from before."]
  ] as const) {
    await act(async () => source.remoteSituations!.show(situation));
    await open();
    await pass(seconds);
    expect(dialog(), situation).toHaveTextContent(words);
    const ends = within(dialog()).queryByRole("button", { name: "Make a new link" }) !== null;
    expect(ends, situation).toBe(/No browser was added|It comes back only/.test(dialog().textContent!));
    await press(button(ends ? "Close" : "Cancel"));
  }
  for (const [situation, words] of [["Adding: the credential store refuses", "The credential store did not keep the key"], ["Adding: the answer to the confirmation gets lost", "Safari on iPhone is added."]] as const) {
    await act(async () => source.remoteSituations!.show(situation));
    await open();
    await pass(16);
    await type(typed(), "b85e4d19");
    await press(button("Add"));
    await pass(2);
    expect(dialog(), situation).toHaveTextContent(words);
    await press(button("Close"));
  }
});

test("a new link starts anew, without what was typed for the last one", async () => {
  await show("Adding: access is revoked meanwhile");
  await open();
  await pass(16);
  await type(typed(), "b85e");
  await type(within(dialog()).getByRole("textbox", { name: /^Name/ }), "Other");
  await pass(3);
  await press(button("Make a new link"));
  expect(linkNow()).not.toBeNull();
  await pass(16);
  expect(typed().value).toBe("");
  expect(within(dialog()).getByRole("textbox", { name: /^Name/ })).toHaveValue("Safari on iPhone");
});

test("the name of a browser is only text, and a browser that is away cannot be added", async () => {
  const name = "<img src=x onerror=alert(1)>\u202egnp";
  let connected = true;
  await show(undefined, (wanted, double) => wanted?.do !== "enrol_show" ? null : (async () => ({ status: 200, body: { now: (await double())!.body, answer: { ok: true, shown: {
    id: wanted.enrolment, replaces: null, step: "confirm", expires: Date.now() + 60_000, connected, groups: ["3f2a", "91c4", "07de"], toType: 2, left: 1, name, method: "passkey", synchronised: false } } } }))());
  await open();
  await pass(1);
  const shown = within(dialog()).getByText(/^<img/);
  expect([shown.tagName, shown.textContent]).toEqual(["BDI", "<img src=x onerror=alert(1)>\\u202egnp"]);
  expect(dialog().querySelector("img")).toBeNull();
  expect(dialog()).toHaveTextContent("One try is left.");
  await type(typed(), "b85e4d19");
  expect(isOff(button("Add"))).toBe(false);
  connected = false;
  await pass(1);
  expect(isOff(button("Add"))).toBe(true);
});

// The state of the double, with more over it. What is changed later is seen at the next look.
const over = (more: () => Partial<RemoteAccess>) => (wanted: RemoteRequest | undefined, double: SendRemote) =>
  wanted ? null : double(wanted).then(answer => ({ status: 200, body: { ...answer!.body as RemoteAccess, ...more() } }));
// Until the page has looked again.
const look = () => pass(lookAgainMs / 1_000);
// The keyboard goes on after the turn in which a dialog closes.
const shut = async (name: string) => { await press(button(name)); await pass(0); };
const entry = (name: string) => within(within(panel()).getByRole("list", { name: "Remote browsers" })).getByText(name).closest("li")!;
const links = ["none", "connecting", "connected", "waiting", "refused", "replaced", "bad_address", "broken"] as const;
const noAdding = "No browser can be added while there is no connection.";

test("a replacement names the old browser, and says with the words of a removal when it may not last", async () => {
  let permit: "destroyed" | "failed" = "destroyed";
  const { sent } = await show(undefined, (wanted, double) => wanted?.do !== "enrol_confirm" ? null
    : double(wanted).then(answer => ({ status: 200, body: { ...answer!.body as object, answer: { ok: true, browser: "a".repeat(32), permit } } })));
  for (const [next, old, text, tone] of [["destroyed", "Pocket phone", "Removed. After a restart you have to let the other browsers back in.", "warn"],
    ["failed", "Kitchen tablet", "This removal was not saved. Remove it again after a restart. You also have to let the other browsers back in then.", "danger"]] as const) {
    permit = next;
    await press(button(`Replace ${old}`, entry(old)));
    expect(sent.at(-1)).toMatchObject({ do: "enrol", replaces: (old === "Pocket phone" ? "1" : "2").padStart(32, "0") });
    expect(dialog()).toHaveTextContent(`It takes the place of ${old}, which stays until the new one is added.`);
    await pass(16);
    await type(typed(), "b85e4d19");
    await type(within(dialog()).getByRole("textbox", { name: /^Name/ }), `New ${next}`);
    await press(button("Add"));
    // Its row has gone, and the dialog with its last word has not.
    expect(screen.queryByRole("button", { name: `Replace ${old}`, hidden: true })).toBeNull();
    expect(dialog()).toHaveTextContent(`New ${next} is added. ${old} is removed.`);
    expect(within(dialog()).getByText(text)).toHaveAttribute("data-tone", tone);
    await shut("Close");
    // The button that opened it went with the row.
    expect(button("Add a browser", panel())).toHaveFocus();
  }
});

test("both ways to the dialog are there only while access is open and connected", async () => {
  let more: Partial<RemoteAccess> = {};
  await show(undefined, over(() => more));
  for (const link of [...links, "newer" as "none"]) for (const open of [true, false]) {
    more = { link, open };
    await act(async () => source.remoteSituations!.show("On and connected"));
    const names = within(panel()).getAllByRole("button").map(item => item.getAttribute("aria-label") ?? item.textContent!), is = link === "connected" && open;
    expect(names.filter(name => /^(Add a browser|Replace )/.test(name)), `${link} ${open}`).toEqual(is ? ["Add a browser", "Replace Pocket phone", "Replace Kitchen tablet"] : []);
  }
});

test("when the connection goes while the dialog is open it says so, offers only to close and ends nothing", async () => {
  let more: Partial<RemoteAccess> = {};
  const { sent } = await show(undefined, over(() => more), true);
  const back = "If the connection comes back in time, you can go on here.", isClosed = "No connection, because access is closed.";
  for (const [link, open, says, comes] of [
    ["none", true, isClosed, true], ["none", false, isClosed, false], ["connected", false, isClosed, false], ["connecting", true, "Connecting.", true],
    ["waiting", true, "The relay cannot be reached.", true], ["refused", true, "The relay does not know this computer yet.", true],
    ["replaced", true, "Another copy of this service has the place at the relay.", true],
    ["bad_address", true, "The stored addresses cannot be used, so there is no connection.", false],
    ["broken", true, "It comes back only when you start AgentRelay again.", false],
    ["newer" as "none", true, "This page cannot tell whether there is a connection.", true]
  ] as const) for (const seconds of [0, 16]) {
    const what = `${link} ${open} ${seconds}`;
    more = {};
    await look();
    await press(button("Add a browser", panel()));
    await pass(seconds);
    // The link at first, and the groups after that.
    expect(linkNow() !== null, what).toBe(!seconds);
    more = { link, open };
    await look();
    expect(within(dialog()).getByRole("alert"), what).toHaveTextContent(says);
    expect(dialog().textContent!.includes(noAdding), what).toBe(says !== "This page cannot tell whether there is a connection.");
    expect(dialog().textContent!.includes(back), what).toBe(comes);
    expect(dialog(), what).toHaveTextContent("Closing this ends the link.");
    expect([linkNow(), code(), within(dialog()).queryByRole("textbox"), within(dialog()).queryByRole("timer")], what).toEqual([null, null, null, null]);
    expect(within(dialog()).getAllByRole("button").map(item => item.textContent), what).toEqual(["Close"]);
    expect(dialog().contains(document.activeElement), what).toBe(true);
    // Back in time it goes on with the same one.
    more = {};
    await look();
    expect(dialog(), what).not.toHaveTextContent("Closing this ends the link.");
    expect(within(dialog()).queryByRole("timer"), what).not.toBeNull();
    more = { link, open };
    await look();
    expect(sent.filter(item => item.do !== "enrol_show").map(item => item.do), what).toEqual(["enrol"]);
    await shut("Close");
    expect(sent.at(-1), what).toMatchObject({ do: "enrol_cancel" });
    sent.length = 0;
    // Its button has gone, and the keyboard goes on in the section.
    expect(document.activeElement, what).toBe(document.getElementById("content") ?? document.querySelector("main"));
  }
});

test("an end that comes without a connection has its reason, and no new link is offered", async () => {
  let more: Partial<RemoteAccess> = {};
  await show("Adding: access is revoked meanwhile", over(() => more), true);
  await open();
  await pass(10);
  more = { link: "none", open: false, mode: "revoked" };
  await pass(10);
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("Remote access was revoked. No browser was added.");
  expect(within(dialog()).getAllByRole("button").map(item => item.textContent)).toEqual(["Close"]);
});

test("with as many browsers as there can be each one can be replaced, in one dialog", async () => {
  const { sent } = await show("As many browsers as can be added"), add = button("Add a browser", panel());
  expect(isOff(add)).toBe(true);
  expect(add).toHaveAccessibleDescription("There are as many remote browsers as there can be. Remove one first.");
  for (const number of [1, 8]) {
    const opener = button(`Replace Browser ${number}`, panel());
    await press(opener);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(sent.at(-1)).toEqual({ do: "enrol", replaces: String(number).padStart(32, "0") });
    expect(dialog()).toHaveTextContent(`It takes the place of Browser ${number},`);
    await shut("Cancel");
    expect(opener).toHaveFocus();
    expect(screen.queryByRole("dialog")).toBeNull();
  }
});

test("the dialog keeps the name that its row had, also when the row gets another one or goes", async () => {
  let more: Partial<RemoteAccess> = {};
  const { sent } = await show(undefined, over(() => more), true), rows = ((await source.remoteAccess!())!.body as RemoteAccess).browsers;
  const opener = button("Replace Pocket phone", panel());
  await press(opener);
  for (const browsers of [rows.map(row => ({ ...row, name: "Other" })), rows.slice(1), []]) {
    more = { browsers };
    await look();
    expect(dialog()).toHaveTextContent("It takes the place of Pocket phone,");
  }
  expect(sent.filter(item => item.do !== "enrol_show")).toHaveLength(1);
  await shut("Cancel");
  expect(button("Add a browser", panel())).toHaveFocus();
});

test("nothing is added while the service is silent", async () => {
  let isSilent = false;
  const { sent } = await show(undefined, wanted => isSilent && wanted?.do === "enrol_show" ? Promise.resolve(null) : null);
  await open();
  await pass(16);
  await type(typed(), "b85e4d19");
  expect(isOff(button("Add"))).toBe(false);
  isSilent = true;
  await pass(1);
  expect(isOff(button("Add"))).toBe(true);
  await press(button("Add"));
  expect(sent.some(item => item.do === "enrol_confirm")).toBe(false);
  isSilent = false;
  await pass(1);
  expect(isOff(button("Add"))).toBe(false);
});
