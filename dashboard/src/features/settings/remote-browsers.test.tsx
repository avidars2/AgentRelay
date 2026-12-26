// The list of remote browsers at the machine, "Revoke all", "Let back in" and the last events, in the
// real shell. The double of the preview answers. Where it cannot, a test answers in its place.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { RemoteAccess, RemoteAnswer, RemoteRequest } from "../../live/contracts/remote";
import { previewSource } from "../../preview/source";
import type { PreviewSource } from "../../shared/preview";
import type { SendRemote } from "../../shared/remote-access";
import { App } from "../../shell/app";
import { eventText, removedText, saidOf } from "./remote-words";

let source: PreviewSource;
beforeEach(() => { location.hash = "#/A/settings"; });
afterEach(() => { cleanup(); source.close(); location.hash = ""; });

const id = (number: number) => String(number).padStart(32, "0"), both = [id(1), id(2)];
// Also behind an open dialog, which hides the rest of the page.
const panel = () => screen.getByRole("region", { name: "Remote access", hidden: true });
const button = (name: string | RegExp, box: HTMLElement = panel()) => within(box).getByRole("button", { name });
const names = () => within(panel()).queryAllByRole("button").map(item => item.getAttribute("aria-label") ?? item.textContent);
const dialog = () => screen.getByRole("dialog");
const isOff = (item: HTMLElement) => item.getAttribute("aria-disabled") === "true";
const list = () => within(panel()).getByRole("list", { name: "Remote browsers" });
const entry = (name: string) => within(list()).getByText(name).closest("li")!;
const fact = (name: string) => within(panel()).getByText(name, { selector: "dt" }).parentElement!;
const notices = () => screen.getByRole("region", { name: "Results of your actions" });
// The browsers that can be chosen. "Nobody yet" is a line of its own.
const nobody = () => within(dialog()).getByRole<HTMLInputElement>("checkbox", { name: /^Nobody yet/ });
const ticks = () => (within(dialog()).queryAllByRole("checkbox") as HTMLInputElement[]).filter(item => !/^Nobody yet/.test(item.closest("label")!.textContent!));
type User = ReturnType<typeof userEvent.setup>;

// between: answers in place of the double, or null to let it answer. The check before "Let back in" has
// a list of its own, and between gets it only with answersCheck.
async function show(situation?: string, between: (wanted: RemoteRequest | undefined, double: SendRemote) => ReturnType<SendRemote> | null = () => null, answersCheck = false) {
  const user = userEvent.setup(), sent: RemoteRequest[] = [], checks: RemoteRequest[] = [];
  source = previewSource("Normal day");
  const double = source.remoteAccess!;
  Object.assign(source, { remoteAccess: (wanted?: RemoteRequest) => {
    if (wanted) (wanted.do === "check" ? checks : sent).push(structuredClone(wanted));
    // What a check says of how things stand is what a read says.
    if (wanted?.do === "check" && !answersCheck) return double(wanted).then(async answer => ({ status: 200,
      body: { ...answer!.body as object, now: (await (between(undefined, double) ?? double()))!.body } }));
    return between(wanted, double) ?? double(wanted);
  } });
  if (situation) source.remoteSituations!.show(situation);
  render(<App source={source} />);
  await act(async () => {});
  return { user, sent, checks };
}
const situation = (name: string) => act(async () => source.remoteSituations!.show(name));
// An answer of the service with the state of the double after it.
const says = (answer: RemoteAnswer, more: Partial<RemoteAccess> = {}) => async (_: unknown, double: SendRemote) =>
  ({ status: 200, body: { answer, now: { ...(await double())!.body as RemoteAccess, ...more } } });
async function rename(user: User, from: string, to: string) {
  await user.click(button(`Rename ${from}`));
  const field = within(dialog()).getByRole("textbox", { name: /^Name/ });
  await user.clear(field);
  if (to) await user.type(field, to);
  await user.click(button("Save the name", dialog()));
}

test("each browser has its name, its method, its dates and its marks", async () => {
  await show("Many browsers and events");
  expect(within(list()).getAllByRole("listitem")).toHaveLength(6);
  expect(entry("Pocket phone")).toHaveTextContent(/A passkey: May be on your other devices too\.Added 11 Jan 2026, .*Last connected 12 Jan 2026, .*Last used 12 Jan 2026, /);
  expect(entry("Tablet of the workshop with a long name")).toHaveTextContent("Never connected. Never used.");
  expect(entry("Old desk")).toHaveTextContent(/^Old deskSuspendedThe password\./);
  expect(entry("Old desk")).toHaveTextContent("3 wrong passwords since it last proved itself.");
  expect(entry("Hall screen")).toHaveTextContent("One wrong password since it last proved itself.");
  expect(entry("Pocket phone")).not.toHaveTextContent(/wrong password|Suspended/);
  expect(panel()).toHaveTextContent("6 of up to 8 added, 3 with a passkey and 3 with the password.");
  expect(panel()).toHaveTextContent("shows only when you rename the browser or let it back in");
  const gone = within(panel()).getByText("Removed browsers (2)").closest("details")!;
  expect([...gone.querySelectorAll("li")].map(item => item.textContent!.split(",")[0])).toEqual(["Lost phone", "Borrowed laptop"]);
  expect(within(list()).queryByText("Lost phone")).toBeNull();
  for (const name of list().querySelectorAll("strong")) expect(name.firstElementChild!.tagName).toBe("BDI");
});

const links = ["none", "connecting", "connected", "waiting", "refused", "replaced", "bad_address", "broken"] as const;
const noAdding = "No browser can be added while there is no connection.";
const place = () => within(panel()).queryByRole("button", { name: "Add a browser" });
// The state of the double, with more over it.
const over = (more: () => Partial<RemoteAccess>) => (wanted: RemoteRequest | undefined, double: SendRemote) =>
  wanted ? null : double().then(answer => ({ status: 200, body: { ...answer!.body as RemoteAccess, ...more() } }));

test("the place for adding a browser is there only while access is open and connected", async () => {
  let more: Partial<RemoteAccess> = {};
  await show(undefined, over(() => more));
  for (const link of [...links, "newer" as "none"]) for (const open of [true, false]) {
    more = { link, open };
    await situation("On and connected");
    expect(place() !== null, `${link} ${open}`).toBe(link === "connected" && open);
  }
});

test("why no browser can be added is said for every link that is known not to stand", async () => {
  let more: Partial<RemoteAccess> = {};
  await show(undefined, over(() => more));
  for (const [link, whileOpen, whileClosed] of [["none", false, false], ["connecting", true, true], ["connected", false, true], ["waiting", true, true],
    ["refused", true, true], ["replaced", true, true], ["bad_address", true, true], ["broken", true, true], ["newer" as "none", false, false]] as const) {
    for (const [open, is] of [[true, whileOpen], [false, whileClosed]] as const) {
      more = { link, open };
      await situation("On and connected");
      expect(fact("Remote browsers").textContent!.split(noAdding).length - 1, `${link} ${open}`).toBe(is ? 1 : 0);
    }
  }
});

test("the return says that a browser can be added only once there is a connection", async () => {
  let more: Partial<RemoteAccess> = {};
  const { user } = await show("Revoked", over(() => more));
  for (const name of ["Revoked", "Revoked, and no browser is left"]) for (const link of links) for (const open of [true, false]) {
    const what = `${name} ${link} ${open}`;
    more = { link, open };
    await situation(name);
    await user.click(button("Let back in"));
    const said = nobody().closest("label")!;
    expect(said, what).toHaveTextContent("Access opens, and nobody gets in.");
    if (link === "bad_address" || link === "broken") {
      expect(said, what).toHaveTextContent(noAdding);
      expect(said, what).not.toHaveTextContent("You can add a browser");
    } else {
      expect(said, what).toHaveTextContent(name === "Revoked" ? /You can add a browser once there is a connection, or let one back in later\.$/ : /You can add a browser once there is a connection\.$/);
      expect(said, what).not.toHaveTextContent(noAdding);
    }
    await user.click(button("Keep as is", dialog()));
  }
});

test("the return says over a fault that nobody gets in before a restart, and what turning on does otherwise", async () => {
  const fault = "The connection has stopped because of a fault. It comes back only when you start AgentRelay again. You can turn access on now, but no remote browser gets in before that.";
  const again = "You can turn access on now and add them again once there is a connection.";
  let more: Partial<RemoteAccess> = {};
  const { user } = await show("Revoked", over(() => more));
  for (const name of ["Revoked", "Revoked, and no browser is left"]) for (const link of links) {
    more = { link };
    await situation(name);
    await user.click(button("Let back in"));
    const count = (text: string) => dialog().textContent!.split(text).length - 1;
    expect([count(fault), count(again), count("turn access on now")], `${name} ${link}`)
      .toEqual(link === "broken" ? [1, 0, 1] : name === "Revoked" ? [0, 0, 0] : [0, 1, 1]);
    await user.click(button("Keep as is", dialog()));
  }
});

test("a new name is sent as it was typed without the spaces around it, and a refused one says why", async () => {
  const { user, sent } = await show();
  await user.click(button("Rename Pocket phone"));
  expect(isOff(button("Save the name", dialog()))).toBe(true);
  await user.clear(within(dialog()).getByRole("textbox"));
  expect(isOff(button("Save the name", dialog()))).toBe(true);
  await user.keyboard("{Escape}");
  await rename(user, "Pocket phone", "kitchen TABLET");
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("Another browser has this name, or one that reads the same.");
  await user.keyboard("{Escape}");
  await rename(user, "Pocket phone", "???");
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("This cannot be a name.");
  await user.keyboard("{Escape}");
  await rename(user, "Pocket phone", "  Hall phone ");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(sent.at(-1)).toEqual({ do: "rename", browser: id(1), name: "Hall phone" });
  expect(entry("Hall phone")).toBeVisible();
});

test("spaces inside a name are joined, the dialog names the browser, and an unknown event has words", async () => {
  const { user, sent } = await show(undefined, (wanted, double) => wanted ? null : double().then(answer => ({ status: 200,
    body: { ...answer!.body as RemoteAccess, events: [{ at: 1, event: "constructor", browser: null }] } })));
  expect(fact("Last events")).toHaveTextContent("Something that this page does not know.");
  await user.click(button("Rename Pocket phone"));
  expect(dialog()).toHaveAccessibleName("Rename \u2068Pocket phone\u2069");
  await user.keyboard("{Escape}");
  await rename(user, "Pocket phone", " Hall   phone ");
  expect(sent.at(-1)).toEqual({ do: "rename", browser: id(1), name: "Hall phone" });
});

test("an entry that was changed is known only after a try, and then it can only be removed", async () => {
  const { user } = await show("Revoked, and one entry was changed");
  expect(entry("Kitchen tablet")).not.toHaveTextContent("Its entry was changed.");
  await rename(user, "Kitchen tablet", "Mine");
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("The entry of this browser was changed. Remove it and add it again.");
  await user.keyboard("{Escape}");
  expect(entry("Kitchen tablet")).toHaveTextContent("Its entry was changed. Remove it and add it again.");
  expect([isOff(button("Rename Kitchen tablet")), isOff(button("Remove Kitchen tablet")), isOff(button("Rename Pocket phone"))]).toEqual([true, false, false]);
  await user.click(button("Let back in"));
  const [phone, tablet] = ticks();
  expect([phone!.disabled, tablet!.disabled]).toEqual([false, true]);
  await user.click(tablet!);
  expect(tablet!.checked).toBe(false);
});

test("a removal sends the id, and each of the answers has its sentence", async () => {
  const { user, sent } = await show();
  await user.click(button("Remove Kitchen tablet"));
  expect(dialog()).toHaveTextContent("Remove \u2068Kitchen tablet\u2069");
  await user.click(button("Remove this browser", dialog()));
  expect(sent).toEqual([{ do: "remove", browser: id(2) }]);
  expect(notices()).toHaveTextContent("Removed.");
  expect(within(list()).queryByText("Kitchen tablet")).toBeNull();
  expect(within(panel()).getByText("Removed browsers (1)")).toBeInTheDocument();
  // database, store, permit, whether access was on.
  const back = " You also have to let the other browsers back in then.", lost = "This removal was not saved. Remove it again after a restart.";
  for (const [database, store, permit, isOn, text, tone] of [
    [true, true, "kept", true, "Removed.", "ok"], [true, false, "kept", true, "Removed.", "ok"],
    [false, true, "destroyed", true, "Removed. After a restart you have to let the other browsers back in.", "warn"],
    // The permit is gone, whatever the database says.
    [true, true, "destroyed", true, "Removed. After a restart you have to let the other browsers back in.", "warn"],
    [true, false, "destroyed", true, "Removed. After a restart you have to let the other browsers back in.", "warn"],
    [true, true, "failed", true, "Removed.", "ok"],
    [false, false, "destroyed", true, lost + back, "danger"], [false, false, "failed", true, lost + back, "danger"],
    [false, true, "failed", false, "Removed.", "ok"], [false, false, "failed", false, lost, "danger"]
  ] as const) expect(removedText({ ok: true, saved: database || store, database, store, permit }, isOn), `${database} ${store} ${permit} ${isOn}`).toEqual({ tone, text });
});

test("a removal is told also while its entry still stands there", async () => {
  const { user } = await show(undefined, (wanted, double) => wanted
    ? says({ ok: true, saved: true, database: true, store: true, permit: "kept" } as RemoteAnswer)(wanted, double) : null);
  await user.click(button("Remove Kitchen tablet"));
  await user.click(button("Remove this browser", dialog()));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(notices()).toHaveTextContent("Removed.");
});

test("a removal that is not saved is told although its entry has left the list", async () => {
  const { user } = await show("A removal is not saved");
  await user.click(button("Remove Kitchen tablet"));
  await user.click(button("Remove this browser", dialog()));
  expect(notices()).toHaveTextContent("This removal was not saved. Remove it again after a restart. You also have to let the other browsers back in then.");
  expect(notices()).not.toHaveTextContent(/\bRemoved\./);
  await situation("A removal is saved only in the credential store");
  await user.click(button("Remove Kitchen tablet"));
  await user.click(button("Remove this browser", dialog()));
  expect(notices()).toHaveTextContent("Removed. After a restart you have to let the other browsers back in.");
});

test("a damaged entry stops a removal and a new name, and damaged numbers only the new name", async () => {
  await show("Damaged entry of a browser");
  expect([isOff(button("Remove Pocket phone")), isOff(button("Rename Pocket phone")), isOff(button("Revoke all"))]).toEqual([true, true, false]);
  await situation("Damaged numbers");
  expect([isOff(button("Remove Pocket phone")), isOff(button("Rename Pocket phone")), isOff(button("Revoke all"))]).toEqual([false, true, false]);
});

test("an answer damaged to a removal or a new name does nothing and says so", async () => {
  const { user } = await show(undefined, (wanted, double) => wanted ? says({ ok: false, why: "damaged" })(wanted, double) : null);
  await user.click(button("Remove Kitchen tablet"));
  await user.click(button("Remove this browser", dialog()));
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("Something stored is damaged, so nothing was done.");
  await user.keyboard("{Escape}");
  expect(entry("Kitchen tablet")).toBeVisible();
  await rename(user, "Pocket phone", "Other");
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("Something stored is damaged, so nothing was done.");
});

test("Revoke all names who is suspended, says where the freeze is and asks nothing about it", async () => {
  const { user, sent } = await show("Many browsers and events");
  await user.click(button("Revoke all"));
  // Those that are suspended already are not named.
  expect(within(dialog()).getAllByRole("listitem")).toHaveLength(4);
  expect(dialog()).toHaveTextContent("The chats go on working. “Freeze all” at the top of the page stops them.");
  expect(within(dialog()).queryByRole("checkbox")).toBeNull();
  await user.click(button("Revoke all", dialog()));
  expect(sent).toEqual([{ do: "revoke" }]);
  expect(fact("Access")).toHaveTextContent("Ended, by a revoke or by other addresses.");
  expect(names()).not.toContain("Revoke all");
});

test("Revoke all goes out while something else waits, and an unsaved one can be repeated", async () => {
  const held: (() => void)[] = [];
  const { user, sent } = await show(undefined, (wanted, double) => wanted?.do === "rename" ? new Promise(done => { held.push(() => { void double().then(done); }); }) : null);
  await rename(user, "Pocket phone", "Other");
  await user.keyboard("{Escape}");
  expect([isOff(button("Rename Pocket phone")), isOff(button("Remove Pocket phone")), isOff(button("Revoke all"))]).toEqual([true, true, false]);
  await user.click(button("Revoke all"));
  await user.click(button("Revoke all", dialog()));
  expect(sent.map(item => item.do)).toEqual(["rename", "revoke"]);
  await act(async () => held[0]!());
  await situation("Not saved");
  expect(isOff(button("Revoke all"))).toBe(false);
  for (const [name, isThere] of [["Set up and off", true], ["Not set up", false], ["Revoked", false], ["One browser is suspended after five wrong passwords", true]] as const) {
    await situation(name);
    expect(names().includes("Revoke all"), name).toBe(isThere);
  }
});

test("Revoke all ends what is still opening access", async () => {
  for (const [situation, wanted, open, press] of [["Set up and off", "on", "Turn on", "Turn on"], ["Revoked", "let_back_in", "Let back in", "Turn on without a browser"]] as const) {
    let release = () => {};
    const { user, sent } = await show(situation, (request, double) => request?.do === wanted
      ? new Promise(done => { release = () => { void says({ ok: false, why: "changed" })(request, double).then(done); }; }) : null);
    await user.click(button(open));
    if (wanted === "let_back_in") await user.click(nobody());
    await user.click(button(press, dialog()));
    await user.keyboard("{Escape}");
    expect(isOff(button("Revoke all")), situation).toBe(false);
    await user.click(button("Revoke all"));
    await user.click(button("Revoke all", dialog()));
    expect(sent.map(item => item.do)).toEqual([wanted, "revoke"]);
    await act(async () => release());
    expect(fact("Access")).toHaveTextContent("Ended, by a revoke");
    cleanup();
    source.close();
  }
  await show();
});

test("a return that waits for a removal says why access stays closed and what to do", async () => {
  for (const [situation, open, press] of [["Set up and off", "Turn on", "Turn on"], ["Revoked", "Let back in", "Turn on without a browser"]] as const) {
    const { user } = await show(situation, (wanted, double) => wanted ? says({ ok: false, why: "removal" })(wanted, double) : null);
    await user.click(button(open));
    if (situation === "Revoked") await user.click(nobody());
    await user.click(button(press, dialog()));
    expect(within(dialog()).getByRole("alert")).toHaveTextContent("The credential store still has the key of a browser that was removed or never fully added. The machine cannot be sure that this browser stays out after a restart or a power cut, so access stays closed. The store may be locked, or a question of the system is still open. See to that, then try again.");
    cleanup();
    source.close();
  }
  await show();
});

test("a revoke that is not saved says so, and one without an answer is unknown", async () => {
  let answer: ReturnType<typeof says> = says({ ok: true, saved: false } as RemoteAnswer);
  const { user } = await show(undefined, (wanted, double) => wanted ? answer(wanted, double) : null);
  await user.click(button("Revoke all"));
  await user.click(button("Revoke all", dialog()));
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("Access has ended, but that is not saved. A restart could undo it.");
  for (const status of [500, 401]) {
    answer = async () => ({ status, body: null as never });
    await user.click(button("Revoke all", dialog()));
    expect(within(dialog()).getByRole("alert"), String(status)).toHaveTextContent("No answer. It may have happened.");
  }
});

test("Let back in has nothing ticked, shows only what is sealed, and names the end that was shown", async () => {
  const { user, sent } = await show("Revoked");
  await user.click(button("Let back in"));
  expect(ticks().map(item => item.checked)).toEqual([false, false]);
  expect(dialog()).toHaveTextContent("First remove what you do not know.");
  expect(dialog()).toHaveTextContent("somebody controlled the server of the page");
  expect(dialog()).toHaveTextContent(/Pocket phoneA passkey: May be on your other devices too\. Added 11 Jan 2026, /);
  expect(dialog()).toHaveTextContent(/Kitchen tabletThe password\. Added 10 Jan 2026, /);
  // An edited database can say anything about these.
  expect(dialog()).not.toHaveTextContent(/last|used|connected|wrong/i);
  await user.click(ticks()[0]!);
  await user.click(button("Let back in", dialog()));
  expect(sent).toEqual([{ do: "let_back_in", epoch: 3, browsers: [id(1)] }]);
  expect(fact("Access")).toHaveTextContent("On. The service is connecting to the relay.");
  expect(entry("Pocket phone")).not.toHaveTextContent("Suspended");
  expect(entry("Kitchen tablet")).toHaveTextContent("Suspended");
  // Once it is connected, the next answer says so.
  await source.remoteAccess!({ do: "start" });
  await rename(user, "Kitchen tablet", "Hall tablet");
  expect(fact("Access")).toHaveTextContent("On. The remote browsers that you added can get in.");
});

test("after a revoke the list still says who was out for wrong passwords", async () => {
  const { user, sent } = await show("One browser is suspended after five wrong passwords");
  await user.click(button("Revoke all"));
  await user.click(button("Revoke all", dialog()));
  await user.click(button("Let back in"));
  const [phone, tablet] = ticks().map(item => item.closest("label")!);
  expect(phone).toHaveTextContent(/^Pocket phone/);
  expect(phone).not.toHaveTextContent("wrong");
  expect(tablet).toHaveTextContent(/^Kitchen tablet.*It was suspended after five wrong passwords, before access ended\.$/);
  // It warns and decides nothing.
  expect(ticks().map(item => [item.checked, item.disabled])).toEqual([[false, false], [false, false]]);
  await user.click(ticks()[0]!);
  await user.click(button("Let back in", dialog()));
  expect(sent.at(-1)).toMatchObject({ do: "let_back_in", browsers: [id(1)] });
  expect(entry("Kitchen tablet")).toHaveTextContent("Suspended after five wrong passwords. Only “Let back in” brings it back.");
});

test("opening it again starts without a tick, and it says when it lets nobody in", async () => {
  const { user, sent } = await show("Revoked");
  await user.click(button("Let back in"));
  await user.click(ticks()[1]!);
  await user.click(ticks()[1]!);
  expect(isOff(button("Let back in", dialog()))).toBe(true);
  expect(button("Let back in", dialog())).toHaveAccessibleDescription("Choose who gets back in, or nobody.");
  await user.click(ticks()[1]!);
  await user.click(button("Keep as is", dialog()));
  await user.click(button("Let back in"));
  expect(ticks().some(item => item.checked)).toBe(false);
  await user.click(nobody());
  await user.click(button("Turn on without a browser", dialog()));
  expect(sent).toEqual([{ do: "let_back_in", epoch: 3, browsers: [] }]);
  await situation("Revoked, and no browser is left");
  await user.click(button("Let back in"));
  expect(dialog()).toHaveTextContent("No browser is suspended, so there is nobody to let back in. That is so after other addresses");
  expect(dialog()).toHaveTextContent("also so after a “Start over” that was not finished");
});

test("no key opens access before somebody or nobody is chosen", async () => {
  for (const name of ["Revoked", "Revoked, and no browser is left"]) {
    const { user, sent } = await show(name);
    button("Let back in").focus();
    await user.keyboard("{Enter}");
    expect(dialog()).toBeVisible();
    await user.keyboard("{Enter}{Enter}");
    expect(sent, name).toEqual([]);
    expect(isOff(button("Let back in", dialog()))).toBe(true);
    expect(dialog()).toHaveTextContent("Access opens, and nobody gets in.");
    expect(/All of these stay suspended/.test(dialog().textContent!)).toBe(name === "Revoked");
    nobody().focus();
    await user.keyboard(" {Enter}");
    expect(sent, name).toMatchObject([{ do: "let_back_in", browsers: [] }]);
    cleanup();
    source.close();
  }
  await show();
});

test("nobody is shown before the entries were checked, and an edited one is marked and cannot be chosen", async () => {
  let release = () => {};
  const { user, sent, checks } = await show("Revoked, and one entry was changed", (wanted, double) => wanted?.do === "check"
    ? new Promise(done => { release = () => { void double(wanted).then(done); }; }) : null, true);
  expect(checks).toEqual([]);
  await user.click(button("Let back in"));
  expect(checks).toEqual([{ do: "check" }]);
  expect(dialog()).toHaveTextContent("Checking the stored entries.");
  expect([ticks().length, isOff(button("Let back in", dialog()))]).toEqual([0, true]);
  expect(dialog()).not.toHaveTextContent(/Pocket phone|Kitchen tablet/);
  await act(async () => release());
  expect(ticks().map(item => item.disabled)).toEqual([false, true]);
  expect(dialog()).toHaveTextContent(/Kitchen tablet.*Its entry was changed\. Remove it and add it again\./);
  await user.keyboard("{Escape}");
  // In the list too, without a refused try.
  expect(entry("Kitchen tablet")).toHaveTextContent("Its entry was changed. Remove it and add it again.");
  expect([isOff(button("Rename Kitchen tablet")), isOff(button("Remove Kitchen tablet"))]).toEqual([true, false]);
  await user.click(button("Let back in"));
  expect([checks.length, ticks().length]).toEqual([2, 0]);
  await act(async () => release());
  expect(ticks()).toHaveLength(2);
  expect(sent).toEqual([]);
});

test("a missing key is marked by the check, and one that the check did not name cannot be chosen", async () => {
  const { user } = await show("Revoked, and the key of one browser is missing");
  await user.click(button("Let back in"));
  expect(ticks().map(item => item.disabled)).toEqual([true, false]);
  expect(dialog()).toHaveTextContent(/Pocket phone.*Its key is missing from the credential store/);
  cleanup();
  source.close();
  const next = await show("Revoked", (wanted, double) => wanted?.do === "check" ? says({ ok: true, right: [id(2)], missing: [] } as RemoteAnswer)(wanted, double) : null, true);
  await next.user.click(button("Let back in"));
  expect(ticks().map(item => item.disabled)).toEqual([true, false]);
  expect(dialog()).toHaveTextContent(/Pocket phone.*It was not checked yet\. Close this and open it again\./);
});

test("when the entries cannot be checked no browser is shown or can be ticked, until a check has answered", async () => {
  for (const [answer, text] of [[says({ ok: false, why: "store_locked" }), "The credential store did not do it."], [says({ ok: false, why: "no_store" }), "no credential store that can be used"],
    [async () => ({ status: 500, body: null }), "The service gave no answer."]] as const) {
    let fails = true;
    const { user, sent } = await show("Revoked", (wanted, double) => wanted?.do === "check" && fails ? answer(wanted, double) : null, true);
    await user.click(button("Let back in"));
    expect(within(dialog()).getByRole("alert")).toHaveTextContent("The entries could not be checked, so none is shown.");
    expect(within(dialog()).getByRole("alert")).toHaveTextContent(text);
    expect([ticks().length, isOff(button("Let back in", dialog()))]).toEqual([0, true]);
    expect(dialog()).not.toHaveTextContent(/Pocket phone|Kitchen tablet/);
    await user.keyboard("{Escape}");
    fails = false;
    await user.click(button("Let back in"));
    expect(ticks().map(item => item.disabled)).toEqual([false, false]);
    expect(sent).toEqual([]);
    cleanup();
    source.close();
  }
  await show();
});

test("one browser is checked before it is shown too, and an edited one stays out", async () => {
  let release = () => {}, isAltered = false;
  const edited = (now: RemoteAccess) => ({ ...now, browsers: now.browsers.map(row => ({ ...row, altered: isAltered && row.id === id(6) })) });
  const { user, sent, checks } = await show("On, and one browser is suspended", (wanted, double) => wanted?.do === "check"
    ? new Promise(done => { release = () => { isAltered = true; void double().then(answer => done({ status: 200,
      body: { answer: { ok: true, right: [], missing: [] }, now: edited(answer!.body as RemoteAccess) } })); }; })
    : wanted ? null : double().then(answer => ({ status: 200, body: edited(answer!.body as RemoteAccess) })), true);
  await user.click(button("Let Hall screen back in"));
  expect(checks).toEqual([{ do: "check" }]);
  expect(dialog()).not.toHaveTextContent("Hall screen");
  expect(isOff(button("Let back in", dialog()))).toBe(true);
  await act(async () => release());
  expect(dialog()).toHaveTextContent("Hall screen");
  expect(dialog()).toHaveTextContent("Its entry was changed. Remove it and add it again.");
  await user.click(button("Let back in", dialog()));
  expect(sent).toEqual([]);
  await user.keyboard("{Escape}");
  expect(isOff(button("Let Hall screen back in"))).toBe(true);
});

test("one browser that could not be checked is not let back in", async () => {
  for (const [answer, text, isShown] of [[{ ok: false, why: "store_locked" }, "The entries could not be checked, so none is shown.", false],
    [{ ok: true, right: [], missing: [] }, "It was not checked yet. Close this and open it again.", true]] as const) {
    const { user, sent } = await show("On, and one browser is suspended", (wanted, double) => wanted?.do === "check" ? says(answer as unknown as RemoteAnswer)(wanted, double) : null, true);
    await user.click(button("Let Hall screen back in"));
    expect(dialog()).toHaveTextContent(text);
    expect(/Hall screen/.test(dialog().textContent!)).toBe(isShown);
    expect(isOff(button("Let back in", dialog()))).toBe(true);
    await user.click(button("Let back in", dialog()));
    expect(sent).toEqual([]);
    cleanup();
    source.close();
  }
  await show();
});

test("nobody and a browser are never chosen together", async () => {
  const { user, sent } = await show("Revoked");
  await user.click(button("Let back in"));
  await user.click(ticks()[0]!);
  await user.click(ticks()[1]!);
  await user.click(nobody());
  expect([nobody().checked, ...ticks().map(item => item.checked)]).toEqual([true, false, false]);
  expect(button("Turn on without a browser", dialog())).toBeVisible();
  await user.click(ticks()[1]!);
  expect([nobody().checked, ...ticks().map(item => item.checked)]).toEqual([false, false, true]);
  await user.click(nobody());
  await user.click(nobody());
  expect([nobody().checked, ...ticks().map(item => item.checked)]).toEqual([false, false, false]);
  expect(isOff(button("Let back in", dialog()))).toBe(true);
  await user.click(ticks()[1]!);
  await user.click(button("Let back in", dialog()));
  expect(sent).toEqual([{ do: "let_back_in", epoch: 3, browsers: [id(2)] }]);
});

test("another end takes nobody away too, and one browser is let back in only against the end that was shown", async () => {
  let epoch = 3;
  const answers = (wanted: RemoteRequest | undefined, double: SendRemote) => wanted
    ? says({ ok: false, why: "changed" }, { epoch })(wanted, double)
    : double().then(answer => ({ status: 200, body: { ...answer!.body as RemoteAccess, epoch } }));
  const first = await show("Revoked", answers);
  await first.user.click(button("Let back in"));
  await first.user.click(nobody());
  epoch = 5;
  await situation("Revoked");
  expect(nobody().checked).toBe(false);
  expect(dialog()).toHaveTextContent("Access was ended once more since you opened this. Nothing is chosen any more.");
  await first.user.click(button("Let back in", dialog()));
  await first.user.keyboard("{Enter}");
  expect(first.sent).toEqual([]);
  cleanup();
  source.close();
  epoch = 3;
  const { user, sent } = await show("On, and one browser is suspended", answers);
  await user.click(button("Let Hall screen back in"));
  epoch = 5;
  await situation("On, and one browser is suspended");
  await user.click(button("Let back in", dialog()));
  expect(sent).toEqual([{ do: "let_back_one", epoch: 3, browser: id(6) }]);
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("Close this and open it again.");
});

test("Revoke all stays while a request that opens access has no answer, until an end is answered", async () => {
  let isLost = true;
  const { user, sent } = await show("Revoked", (wanted, double) => wanted?.do === "let_back_in" && isLost ? Promise.resolve({ status: 500, body: null })
    : wanted?.do === "revoke" ? says({ ok: true, saved: true } as RemoteAnswer)(wanted, double) : null);
  expect(names()).not.toContain("Revoke all");
  await user.click(button("Let back in"));
  await user.click(ticks()[0]!);
  await user.click(button("Let back in", dialog()));
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("No answer. It may have happened.");
  await user.keyboard("{Escape}");
  expect(isOff(button("Revoke all"))).toBe(false);
  await situation("Revoked");
  expect(names()).toContain("Revoke all");
  isLost = false;
  await user.click(button("Revoke all"));
  await user.click(button("Revoke all", dialog()));
  expect(sent.map(item => item.do)).toEqual(["let_back_in", "revoke"]);
  expect(names()).not.toContain("Revoke all");
});

test("a second press while the first waits sends nothing", async () => {
  const { user, sent } = await show(undefined, wanted => wanted ? new Promise(() => {}) : null);
  await user.click(button("Revoke all"));
  await user.click(button("Revoke all", dialog()));
  await user.click(button("Waiting for the answer", dialog()));
  expect(sent).toEqual([{ do: "revoke" }]);
});

test("after a Start over that was not finished the return says that it was not", async () => {
  const { user } = await show("Revoked, and no browser is left", (wanted, double) => wanted ? says({ ok: false, why: "not_set_up" })(wanted, double) : null);
  await user.click(button("Let back in"));
  await user.click(nobody());
  await user.click(button("Turn on without a browser", dialog()));
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("“Start over” was not finished, so there are no keys yet. Nobody was let in. Start over again.");
});

test("an end without a number is never named to the service", async () => {
  // As JSON has a number that is none.
  for (const damaged of ["numbers", null] as const) {
    const { user, sent } = await show("Revoked", (wanted, double) => wanted ? null
      : double().then(answer => ({ status: 200, body: { ...answer!.body as RemoteAccess, damaged, epoch: null } })));
    expect(names().includes("Let back in"), String(damaged)).toBe(damaged === null);
    if (damaged === null) {
      await user.click(button("Let back in"));
      await user.click(ticks()[0]!);
      await user.click(button("Let back in", dialog()));
      expect(within(dialog()).getByRole("alert")).toHaveTextContent("Something stored is damaged, so nothing was sent.");
    }
    expect(sent).toEqual([]);
    cleanup();
    source.close();
  }
  await show();
});

test("another end while the dialog is open takes the ticks away", async () => {
  let epoch = 3;
  const { user, sent } = await show("Revoked", (wanted, double) => wanted ? null
    : double().then(answer => ({ status: 200, body: { ...answer!.body as RemoteAccess, epoch } })));
  await user.click(button("Let back in"));
  await user.click(ticks()[0]!);
  epoch = 5;
  await situation("Revoked");
  expect(ticks().map(item => item.checked)).toEqual([false, false]);
  expect(dialog()).toHaveTextContent("Access was ended once more since you opened this.");
  await user.click(ticks()[1]!);
  await user.click(button("Let back in", dialog()));
  expect(sent).toEqual([{ do: "let_back_in", epoch: 5, browsers: [id(2)] }]);
});

test("an end that this page had not seen refuses the return", async () => {
  const { user, sent } = await show("Revoked, and ended again meanwhile");
  await user.click(button("Let back in"));
  await user.click(ticks()[0]!);
  await user.click(button("Let back in", dialog()));
  expect(sent).toMatchObject([{ epoch: 3 }]);
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("Something else happened at the same time.");
  expect(ticks().some(item => item.checked)).toBe(false);
  expect(fact("Access")).toHaveTextContent("Ended");
});

test("a tick does not stay for a browser that has another name now", async () => {
  let name = "Pocket phone";
  const { user } = await show("Revoked", (wanted, double) => wanted ? null : double().then(answer => {
    const now = structuredClone(answer!.body as RemoteAccess);
    now.browsers[0]!.name = name;
    return { status: 200, body: now };
  }));
  await user.click(button("Let back in"));
  await user.click(ticks()[0]!);
  name = "Somebody else";
  await situation("Revoked");
  expect(dialog()).toHaveTextContent("Somebody else");
  expect(ticks()[0]!.checked).toBe(false);
});

test("a refused return names the browser, takes its tick and lets nobody in", async () => {
  for (const [name, who, text] of [["Revoked, and one entry was changed", 1, "\u2068Kitchen tablet\u2069: The entry of this browser was changed. Remove it and add it again. Nobody was let in."],
    ["Revoked, and the key of one browser is missing", 0, "\u2068Pocket phone\u2069: The key of this browser is missing from the credential store. Remove it and add it again. Nobody was let in."]] as const) {
    // The entry goes bad after the check. Otherwise it could not be ticked at all.
    const { user } = await show(name, (wanted, double) => wanted?.do === "check" ? says({ ok: true, right: both, missing: [] } as RemoteAnswer)(wanted, double) : null, true);
    await user.click(button("Let back in"));
    for (const item of ticks()) await user.click(item);
    await user.click(button("Let back in", dialog()));
    expect(within(dialog()).getByRole("alert")).toHaveTextContent(text);
    expect(ticks().map(item => [item.checked, item.disabled])).toEqual([0, 1].map(index => [index !== who, index === who]));
    expect(fact("Access")).toHaveTextContent("Ended");
    await user.click(button("Let back in", dialog()));
    expect(fact("Access")).toHaveTextContent("On. The service is connecting to the relay.");
    cleanup();
    source.close();
  }
  await show();
});

test("a browser with a password cannot be ticked while none is set", async () => {
  const { user } = await show("Revoked", (wanted, double) => wanted ? null
    : double().then(answer => ({ status: 200, body: { ...answer!.body as RemoteAccess, password: { set: false, works: false } } })));
  await user.click(button("Let back in"));
  expect(ticks().map(item => item.disabled)).toEqual([false, true]);
  expect(dialog()).toHaveTextContent("It uses the password, and none is set.");
});

test("one browser that stayed suspended comes back alone while access is on", async () => {
  const { user, sent } = await show("On, and one browser is suspended");
  expect(names().filter(name => /back in/.test(name!))).toEqual(["Let Hall screen back in"]);
  await user.click(button("Let Hall screen back in"));
  expect(dialog()).toHaveTextContent(/Hall screenA passkey: May be on your other devices too\. Added /);
  expect(dialog()).not.toHaveTextContent(/last|used|connected/i);
  await user.click(button("Let back in", dialog()));
  expect(sent).toEqual([{ do: "let_back_one", epoch: 3, browser: id(6) }]);
  expect(entry("Hall screen")).not.toHaveTextContent("Suspended");
  await situation("Revoked");
  expect(names().filter(name => /back in/.test(name!))).toEqual(["Let back in"]);
});

test("every reason of the service has a sentence of its own", () => {
  const reasons = ["full", "known", "busy", "fingerprint", "not_connected", "refused", "name", "name_taken", "no_pin", "altered", "stopped", "not_now", "changed"] as const;
  const texts = reasons.map(why => saidOf("enrol_confirm", { kind: "answer", answer: { ok: false, why } })!.text);
  expect(new Set(texts).size).toBe(reasons.length);
  expect(texts).not.toContain("This was refused.");
});

test("the last events stand newest first, with the name of the browser", async () => {
  const { user } = await show("Many browsers and events");
  const lines = () => within(within(panel()).getByRole("list", { name: "Last events of remote access" })).getAllByRole("listitem").map(item => item.textContent);
  expect(lines()).toHaveLength(5);
  expect(lines()[0]).toMatch(/2026.*Removed: A browser that is no longer in the list$/);
  await user.click(button(/^Show all \d+ events$/));
  expect(lines()).toHaveLength(16);
  expect(lines().at(-1)).toMatch(/Added: Kitchen tablet$/);
  for (const text of Object.values(eventText)) expect(lines().some(line => line!.includes(text)), text).toBe(true);
  expect(lines().filter(line => line!.includes("opened again"))).toHaveLength(2);
  await user.click(button("Show fewer events"));
  expect(lines()).toHaveLength(5);
  await situation("The events cannot be read");
  expect(fact("Last events")).toHaveTextContent("The last events cannot be read.");
});

test("the page of a remote browser has no list, no return and no events", async () => {
  const { sent } = await show("Many browsers and events");
  await act(async () => source.setRemote!("full"));
  expect(panel()).toHaveTextContent("the list of remote browsers are managed at the machine");
  expect(names().filter(name => /Rename|Remove|Revoke|back in/.test(name!))).toEqual([]);
  expect(panel()).not.toHaveTextContent("Pocket phone");
  expect(sent).toEqual([]);
});
