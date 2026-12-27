// Settings, "Remote access", and the line above every page, in the real shell. The double of the
// preview answers. Where it cannot, a test answers in its place.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { RemoteAccess, RemoteRequest } from "../../live/contracts/remote";
import { previewSource } from "../../preview/source";
import type { PreviewSource } from "../../shared/preview";
import type { SendRemote } from "../../shared/remote-access";
import { App } from "../../shell/app";

let source: PreviewSource;
beforeEach(() => { location.hash = "#/A/settings"; });
afterEach(() => { cleanup(); source.close(); location.hash = ""; });

const panel = () => screen.getByRole("region", { name: "Remote access" });
const row = (name: string) => within(panel()).getByText(name, { selector: "dt" }).parentElement!;
const button = (name: string, box: HTMLElement = panel()) => within(box).getByRole("button", { name });
const buttons = () => within(panel()).queryAllByRole("button").map(item => item.textContent);
const dialog = () => screen.getByRole("dialog");
const line = () => screen.queryByText("Remote access.")?.closest<HTMLElement>("[role=status]") ?? null;
const isOff = (item: HTMLElement) => item.getAttribute("aria-disabled") === "true";

// between: answers in place of the double, or null to let it answer.
async function show(situation?: string, between: (wanted: RemoteRequest | undefined, double: SendRemote) => ReturnType<SendRemote> | null = () => null) {
  const user = userEvent.setup(), sent: RemoteRequest[] = [];
  source = previewSource("Normal day");
  const double = source.remoteAccess!;
  Object.assign(source, { remoteAccess: (wanted?: RemoteRequest) => {
    if (wanted) sent.push(structuredClone(wanted));
    return between(wanted, double) ?? double(wanted);
  } });
  if (situation) source.remoteSituations!.show(situation);
  render(<App source={source} />);
  await act(async () => {});
  return { user, sent };
}
const state = async (more: Partial<RemoteAccess>) => ({ ...(await previewSource("Normal day").remoteAccess!())!.body as RemoteAccess, ...more });
async function addresses(user: ReturnType<typeof userEvent.setup>, page: string, relay: string, way?: "Alone" | "Apart") {
  for (const [label, text] of [["Address of the page", page], ["Address of the relay", relay]] as const) {
    const field = within(dialog()).getByRole("textbox", { name: new RegExp(`^${label}`) });
    await user.clear(field);
    if (text) await user.type(field, text);
  }
  if (way) await user.click(within(dialog()).getByRole("radio", { name: new RegExp(`^${way}`) }));
}

test("every situation has its sentence, and only what fits it can be pressed", async () => {
  await show();
  const never = ["Turn on", "Try again"];
  for (const [situation, says, offers, not] of [
    ["On and connected", ["The remote browsers that you added can get in.", "Connected."], ["Turn off", "Change addresses", "Change the password"], never],
    ["Not set up", ["Not set up.", "No addresses are stored.", "The relay does not know this computer yet.", "None is added."], ["Set up"], [...never, "Turn off", "Start over", "Change addresses"]],
    ["Set up and off", ["Off. No remote browser gets in.", "Shown while access is on."], ["Turn on", "Change addresses", "Start over"], ["Turn off", "Try again", "Set up"]],
    ["The relay does not know this computer", ["The relay does not know this computer yet. Put the workspace id"], ["Turn off"], never],
    ["The relay cannot be reached", ["The service tries again by itself."], ["Turn off"], never],
    ["Another copy has the place at the relay", ["Another copy of this service has the place"], ["Turn off"], never],
    ["The connection is over", ["It comes back only when you start AgentRelay again."], ["Turn off"], never],
    ["The stored addresses cannot be used", ["The stored addresses cannot be used, so there is no connection."], ["Turn off", "Change addresses", "Start over"], never],
    ["The credential store did not answer at the start", ["On, but closed. It could not be opened when the service started."], ["Try again", "Turn off"], ["Turn on"]],
    ["No credential store", ["This computer has no credential store that can be used."], ["Set up"], ["Turn on"]],
    ["Revoked", ["Only “Let back in” opens it again"], ["Change addresses", "Start over"], [...never, "Turn off"]],
    ["One browser is suspended after five wrong passwords", ["The remote browsers that you added can get in.", "Suspended after five wrong passwords. Only “Let back in” brings it back. If that was not you, somebody else has tried.", "Suspended after five wrong passwords: Kitchen tablet"], ["Turn off", "Let back in"], never],
    ["Revoked, the old key is still there", ["still has the old key of a revoke", "still has the key of a removed browser"], ["Try to delete them again"], never],
    ["Revoked, the old key is being deleted", ["is deleting old keys"], [], [...never, "Try to delete them again"]],
    ["Not saved", ["Something is not saved yet. A restart could undo it."], [], never],
    ["Not saved, the folder does not confirm", ["because the folder of the service does not confirm it"], [], never],
    ["Damaged entry of a browser", ["The stored entry of a browser is damaged"], ["Clear the damaged entry", "Start over"], never],
    ["Damaged numbers", ["Its stored numbers are damaged", "Only “Start over” helps."], ["Start over"], never],
    ["Damaged numbers and no addresses", ["No addresses are stored. “Start over” asks for new ones."], ["Start over"], [...never, "Set up"]],
    ["The password does not work", ["its key in the credential store is missing or damaged"], ["Change the password"], never]
  ] as const) {
    await act(async () => source.remoteSituations!.show(situation));
    for (const text of says) expect(panel(), situation).toHaveTextContent(text);
    for (const name of offers) expect(buttons(), situation).toContain(name);
    for (const name of not) expect(buttons(), situation).not.toContain(name);
  }
  // The names of step 5b. Later steps add their own.
  const names = source.remoteSituations!.names;
  expect(new Set(names).size).toBe(names.length);
  expect(names).toEqual(expect.arrayContaining(["On and connected", "Not set up", "Set up and off", "On, connecting to the relay",
    "The relay does not know this computer", "The relay cannot be reached", "Another copy has the place at the relay", "The connection is over",
    "The credential store did not answer at the start", "No credential store", "Revoked", "One browser is suspended after five wrong passwords",
    "Revoked, the old key is still there", "Revoked, the old key is being deleted", "Not saved", "Not saved, the folder does not confirm",
    "Damaged entry of a browser", "Damaged numbers", "Damaged numbers and no addresses", "Stored addresses that are refused",
    "The password does not work", "The next answer gets lost"]));
  expect(names).toHaveLength(47);
});

const badText = "The stored addresses cannot be used, so there is no connection. Enter other ones with “Change addresses”.";
const brokenText = "The connection has stopped because of a fault. It comes back only when you start AgentRelay again.";

test("without a link that can come back the page says why, and nowhere that a browser gets in", async () => {
  for (const [link, situation, says] of [["bad_address", "The stored addresses cannot be used", badText], ["broken", "The connection is over", brokenText]] as const) {
    for (const open of [true, false]) {
      const what = `${link} ${open}`;
      await show(situation, (wanted, double) => wanted ? null : double().then(answer => ({ status: 200, body: { ...answer!.body as RemoteAccess, open } })));
      expect(row("Relay"), what).toHaveTextContent(says);
      // Once in Settings, however the line above says it.
      expect(panel().textContent!.match(/stored addresses cannot be used, so|has stopped because/g), what).toHaveLength(1);
      expect(row("Access"), what).toHaveTextContent("No connection On, but without a connection. No remote browser gets in.");
      expect(panel(), what).not.toHaveTextContent(/can get in|Connected\.|Connecting\./);
      expect(panel(), what).toHaveTextContent("No browser can be added while there is no connection.");
      expect(buttons(), what).not.toContain("Try again");
      for (const name of ["Turn off", "Start over", "Change addresses"]) expect(isOff(button(name)), `${what} ${name}`).toBe(false);
      cleanup();
      source.close();
    }
  }
  await show("On, connecting to the relay");
  expect(panel()).not.toHaveTextContent("can get in");
  expect(panel()).toHaveTextContent("No browser can be added while there is no connection.");
  await act(async () => source.remoteSituations!.show("On and connected"));
  expect(panel()).toHaveTextContent("can get in");
  expect(panel()).not.toHaveTextContent("No browser can be added");
});

test("without a connection that comes back by itself the page does not say that a browser gets in", async () => {
  await show();
  for (const [situation, says, relay] of [
    ["The relay cannot be reached", "On, but the relay cannot be reached at the moment. No remote browser gets in until it can.", "The service tries again by itself."],
    ["Another copy has the place at the relay", "On, but another copy of this service has the place at the relay. No remote browser gets in here while it does.",
      "This one tries again by itself within an hour. To take the place back at once, turn access off and on again here."],
    ["The relay does not know this computer", "On, but the relay does not know this computer yet. No remote browser gets in until it does.", "Put the workspace id into the configuration of the relay."],
    ["On, connecting to the relay", "On. The service is connecting to the relay. No remote browser gets in until it is connected.", "Connecting."]
  ] as const) {
    await act(async () => source.remoteSituations!.show(situation));
    expect(row("Access"), situation).toHaveTextContent(`No connection ${says}`);
    expect(row("Relay"), situation).toHaveTextContent(relay);
    expect(panel(), situation).not.toHaveTextContent("can get in");
    expect(panel(), situation).toHaveTextContent("No browser can be added while there is no connection.");
    expect(buttons(), situation).not.toContain("Try again");
    expect(isOff(button("Turn off")), situation).toBe(false);
    expect(line() !== null, situation).toBe(situation === "The relay does not know this computer");
    await act(async () => source.remoteSituations!.show("On and connected"));
    expect(row("Access"), situation).toHaveTextContent("On. The remote browsers that you added can get in.");
    expect(panel(), situation).not.toHaveTextContent("No browser can be added");
  }
});

test("over damage nothing sends to other addresses, because they cannot be changed then", async () => {
  let more: Partial<RemoteAccess> = {};
  await show(undefined, wanted => wanted ? null : state(more).then(body => ({ status: 200, body })));
  const stored = (await state({})).addresses;
  for (const damaged of ["numbers", "rows"] as const) for (const addresses of [stored, null]) {
    const what = `${damaged} ${addresses !== null}`;
    more = { link: "bad_address", damaged, addresses, open: false, workspace: null };
    await act(async () => source.remoteSituations!.show("On and connected"));
    expect(row("Relay"), what).toHaveTextContent(/^RelayThe stored addresses cannot be used, so there is no connection\.$/);
    expect(line(), what).toHaveTextContent("so remote access stays closed.Show in Settings");
    expect(document.body, what).not.toHaveTextContent("Enter other ones");
    expect(isOff(button("Start over")), what).toBe(false);
  }
});

test("only a connection says that browsers get in, and an unknown value of the link says nothing about it", async () => {
  let more: Partial<RemoteAccess> = { link: "none" };
  await show(undefined, wanted => wanted ? null : state(more).then(body => ({ status: 200, body })));
  expect(row("Access")).toHaveTextContent("No connection On, but without a connection. No remote browser gets in.");
  more = { link: "newer" as RemoteAccess["link"] };
  await act(async () => source.remoteSituations!.show("On and connected"));
  expect(row("Access")).toHaveTextContent("Connection unknown On. This page cannot tell whether there is a connection.");
  expect(row("Relay")).toHaveTextContent("This page cannot tell whether there is a connection.");
  expect(panel()).not.toHaveTextContent(/can get in|gets in|No connection|No browser can be added/);
});

test("without an open access the workspace id is not shown, and the page says so", async () => {
  await show();
  for (const situation of ["The stored addresses cannot be used", "The credential store did not answer at the start"]) {
    await act(async () => source.remoteSituations!.show(situation));
    expect(row("Workspace id"), situation).toHaveTextContent("Not shown, because access is not open.");
  }
});

test("a fault after a closed line about a relay that refuses shows the line again", async () => {
  const { user } = await show("The relay does not know this computer");
  await user.click(button("Close this line about remote access", line()!));
  expect(line()).toBeNull();
  await act(async () => source.remoteSituations!.show("The connection is over"));
  expect(line()).toHaveTextContent("The connection has stopped because of a fault.");
});

test("while the relay stays away the page says the same during every new try", async () => {
  let more: Partial<RemoteAccess> = { link: "connecting" };
  await show(undefined, wanted => wanted ? null : state(more).then(body => ({ status: 200, body })));
  const next = (then: Partial<RemoteAccess>) => { more = then; return act(async () => source.remoteSituations!.show("On and connected")); };
  // The first try after turning on.
  expect(row("Access")).toHaveTextContent("The service is connecting to the relay.");
  await next({ link: "waiting" });
  const said = panel().textContent;
  expect(said).toContain("the relay cannot be reached at the moment");
  for (const link of ["connecting", "connecting", "waiting", "connecting"] as const) {
    await next({ link });
    expect(panel().textContent, link).toBe(said);
  }
  await next({ link: "connected" });
  expect(row("Access")).toHaveTextContent("can get in");
  await next({ link: "connecting" });
  expect(row("Access")).toHaveTextContent("The service is connecting to the relay.");
  // Other access than the one that was away.
  await next({ link: "waiting" });
  await next({ link: "connecting", epoch: 99 });
  expect(row("Access")).toHaveTextContent("The service is connecting to the relay.");
  expect(row("Relay")).toHaveTextContent("Connecting.");
});

test("other addresses lead out of bad ones, and nothing but a restart out of a fault", async () => {
  const { user } = await show("The stored addresses cannot be used");
  await user.click(button("Change addresses"));
  await addresses(user, "https://new.example.com", "wss://new.example.com");
  await user.click(button("Change and remove", dialog()));
  expect(line()).toBeNull();
  expect(row("Relay")).toHaveTextContent("No connection, because access is closed.");
  await act(async () => source.remoteSituations!.show("The connection is over"));
  await user.click(button("Turn off"));
  expect(row("Access")).toHaveTextContent("Off. No remote browser gets in.");
  expect(row("Relay")).toHaveTextContent(brokenText);
  await user.click(button("Turn on"));
  expect(dialog()).toHaveTextContent(brokenText);
  expect(dialog()).not.toHaveTextContent(/can get in|connects to the relay/);
  await user.click(button("Turn on", dialog()));
  expect(row("Access")).toHaveTextContent("On, but without a connection.");
  expect(panel()).not.toHaveTextContent("can get in");
});

test("the line above every page tells of both and leads to Settings, also from another page", async () => {
  for (const [situation, says] of [["The stored addresses cannot be used", badText], ["The connection is over", "The connection has stopped because of a fault. Start AgentRelay again."]] as const) {
    location.hash = "#/A/overview";
    const { user } = await show(situation);
    expect(line(), situation).toHaveTextContent(`Remote access. ${says}`);
    await user.click(button("Show in Settings", line()!));
    expect(panel()).toBeInTheDocument();
    await user.click(button("Close this line about remote access", line()!));
    expect(line()).toBeNull();
    // Closed until it was over.
    await act(async () => source.remoteSituations!.show("On and connected"));
    await act(async () => source.remoteSituations!.show(situation));
    expect(line(), situation).toHaveTextContent(says);
    cleanup();
    source.close();
  }
  await show();
  expect(line()).toBeNull();
});

test("the workspace id, what this way trusts and the two warnings about proofs are there", async () => {
  await show();
  expect(row("Workspace id")).toHaveTextContent(/^Workspace id\w{40,}For the configuration of the relay/);
  expect(row("Addresses")).toHaveTextContent("Whoever runs that server could change the page.");
  expect(row("Password")).toHaveTextContent("Weaker than a passkey.");
  expect(row("Remote browsers")).toHaveTextContent("A passkey: May be on your other devices too.");
  for (const later of ["Let back in"]) expect(buttons()).not.toContain(later);
});

test("setting up sends one form, without the / of a copied address, and warns about two servers", async () => {
  const { user, sent } = await show("Not set up");
  await user.click(button("Set up"));
  const save = button("Set up", dialog());
  expect(isOff(save)).toBe(true);
  await addresses(user, "https://agents.example.com/", "wss://relay.example.com", "Alone");
  expect(dialog()).toHaveTextContent("These are two servers.");
  expect(within(dialog()).queryByText(/Attached/i)).toBeNull();
  await addresses(user, "https://agents.example.com/", "wss://relay.example.com", "Apart");
  expect(dialog()).not.toHaveTextContent("These are two servers.");
  await user.click(save);
  expect(sent).toEqual([{ do: "set_up", addresses: { page: "https://agents.example.com", relayAddress: "wss://relay.example.com", way: "apart" } }]);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(row("Access")).toHaveTextContent("Off.");
  await user.click(button("Turn on"));
  expect(dialog()).toHaveTextContent("The service connects to the relay at wss://relay.example.com");
  await user.click(button("Turn on", dialog()));
  expect(row("Access")).toHaveTextContent("On.");
});

test("addresses that cannot be right are not sent, and a refused one keeps the fields", async () => {
  const { user, sent } = await show("Not set up");
  await user.click(button("Set up"));
  const save = button("Set up", dialog());
  for (const [page, relay] of [["http://agents.example.com", "wss://agents.example.com"], ["agents.example.com", "wss://agents.example.com"], ["https://agents.example.com", "ws://agents.example.com"], ["https://agents.example.com", ""], ["", "wss://agents.example.com"]] as const) {
    await addresses(user, page, relay, "Alone");
    expect(isOff(save), `${page} ${relay}`).toBe(true);
    await user.click(save);
  }
  expect(sent).toEqual([]);
  await addresses(user, "https://agents.example.com", "wss://localhost");
  await user.click(save);
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("The address of the relay cannot be used. It needs wss:// and a name, and nothing after the name. A name of this computer, such as localhost, cannot be used. Nothing was changed.");
  expect(within(dialog()).getByRole("textbox", { name: /^Address of the relay/ })).toHaveValue("wss://localhost");
});

test("a changed address names every browser that goes, and afterwards nothing turns access on", async () => {
  const { user, sent } = await show();
  await user.click(button("Change addresses"));
  expect(within(dialog()).getAllByRole("listitem").map(item => item.textContent)).toEqual(["Pocket phone", "Kitchen tablet"]);
  expect(isOff(button("Change and remove", dialog()))).toBe(true);
  await addresses(user, "https://new.example.com", "wss://new.example.com");
  await user.click(button("Change and remove", dialog()));
  expect(sent.map(item => item.do)).toEqual(["change_addresses"]);
  expect(row("Access")).toHaveTextContent("Ended, by a revoke or by other addresses.");
  expect(row("Access")).toHaveTextContent("Only “Let back in” opens it again");
  expect(buttons()).not.toContain("Turn on");
});

test("the name of a browser is only text", async () => {
  const name = "<img src=x onerror=alert(1)>\u202egnp\nnext";
  const { user } = await show(undefined, wanted => wanted ? null : (async () => {
    const now = await state({});
    return { status: 200, body: { ...now, browsers: [{ ...now.browsers[0]!, name }] } };
  })());
  await user.click(button("Change addresses"));
  const item = within(dialog()).getByRole("listitem");
  expect(item.textContent).toBe("<img src=x onerror=alert(1)>\\u202egnp next");
  expect(item.querySelector("img")).toBeNull();
  expect(item.firstElementChild!.tagName).toBe("BDI");
});

test("an answer that is no answer may have happened, and the page looks again", async () => {
  const { user, sent } = await show("The next answer gets lost");
  await user.click(button("Turn on"));
  await user.click(button("Turn on", dialog()));
  // It did happen, and the page says so. Its dialog went with that, so a notice has the rest.
  expect(row("Access")).toHaveTextContent("On. The service is connecting to the relay.");
  expect(screen.getByRole("region", { name: "Results of your actions" })).toHaveTextContent("No answer. It may have happened.");
  expect(document.body).not.toHaveTextContent(/nothing was done|not done/i);
  expect(sent).toHaveLength(1);
  cleanup();
  // The same where nothing has changed: the dialog is still there.
  const again = await show(undefined, wanted => wanted ? Promise.resolve({ status: 500, body: { error: "internal" } }) : null);
  await again.user.click(button("Remove the password"));
  await again.user.click(button("Remove it", dialog()));
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("No answer. It may have happened.");
  expect(dialog()).not.toHaveTextContent(/nothing was done|not done/i);
  await again.user.click(button("Close", dialog()));
});

test("what goes wrong after its dialog was closed is still told", async () => {
  let release!: () => void;
  const { user } = await show("Set up and off", wanted => wanted ? new Promise(done => { release = () => done({ status: 500, body: null }); }) : null);
  await user.click(button("Turn on"));
  await user.click(button("Turn on", dialog()));
  await user.click(button("Keep as is", dialog()));
  expect(isOff(button("Change addresses"))).toBe(true);
  await act(async () => release());
  expect(screen.getByRole("region", { name: "Results of your actions" })).toHaveTextContent("Turn on remote access");
  expect(screen.getByRole("region", { name: "Results of your actions" })).toHaveTextContent("It may have happened.");
});

test("a password is sent once, and its fields are empty after each try", async () => {
  const words = "nine slow otters";
  let empty: boolean[] = [];
  const { user, sent } = await show(undefined, wanted => {
    if (wanted?.do === "set_password") empty = fields().map(field => field.value === "");
    return null;
  });
  const fields = () => within(dialog()).getAllByLabelText(/^(Password|The same again)$/) as HTMLInputElement[];
  const save = () => button("Save", dialog());
  const type = async (...texts: string[]) => { for (const [index, text] of texts.entries()) if (text) await user.type(fields()[index]!, text); await user.click(save()); };
  await user.click(button("Change the password"));
  expect(fields().map(field => [field.type, field.autocomplete])).toEqual([["password", "new-password"], ["password", "new-password"]]);
  await type(words, "another one");
  expect(dialog()).toHaveTextContent("The two are not the same.");
  expect([sent.length, ...fields().map(field => field.value)]).toEqual([0, "", ""]);
  await type("short", "short");
  expect(dialog()).toHaveTextContent("Use at least 12 characters.");
  expect([sent.length, ...fields().map(field => field.value)]).toEqual([1, "", ""]);
  // Already while it waits for the answer.
  expect(empty).toEqual([true, true]);
  await type(words, words);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(sent.at(-1)).toEqual({ do: "set_password", password: words });
  expect(document.documentElement.outerHTML).not.toContain(words);
});

test("start is only for a store that did not answer, and says when it still does not", async () => {
  let locked = true;
  const { user, sent } = await show("The credential store did not answer at the start", (wanted, double) => wanted?.do === "start" && locked
    ? (async () => ({ status: 200, body: { answer: { ok: false, why: "store_locked" }, now: (await double())!.body } }))() : null);
  await user.click(button("Try again"));
  expect(within(panel()).getByRole("alert")).toHaveTextContent("The credential store did not do it.");
  locked = false;
  await user.click(button("Try again"));
  expect(within(panel()).queryByRole("alert")).toBeNull();
  expect(row("Access")).toHaveTextContent("On. The remote browsers");
  expect(sent).toEqual([{ do: "start" }, { do: "start" }]);
});

test("an end that is not saved says so", async () => {
  const { user } = await show(undefined, wanted => wanted ? (async () => ({ status: 200, body: { answer: { ok: true, saved: false }, now: await state({ mode: "off", open: false, unsaved: true }) } }))() : null);
  await user.click(button("Turn off"));
  expect(within(panel()).getByRole("alert")).toHaveTextContent("Access has ended, but that is not saved.");
});

test("start over asks for addresses only where none are stored or they are refused", async () => {
  const { user, sent } = await show("Damaged numbers");
  await user.click(button("Start over"));
  expect(within(dialog()).queryByRole("textbox")).toBeNull();
  expect(dialog()).toHaveTextContent("These 2 remote browsers are removed and have to be added again:Pocket phoneKitchen tablet");
  expect(dialog()).toHaveTextContent("The password is removed too.");
  await user.click(button("Remove all and start over", dialog()));
  expect(sent).toEqual([{ do: "start_over" }]);

  await act(async () => source.remoteSituations!.show("Damaged numbers and no addresses"));
  await user.click(button("Start over"));
  expect(isOff(button("Remove all and start over", dialog()))).toBe(true);
  await addresses(user, "https://new.example.com", "wss://localhost", "Alone");
  await user.click(button("Remove all and start over", dialog()));
  // Refused before anything was done, and the fields are still there.
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("Nothing was changed.");
  await addresses(user, "https://new.example.com", "wss://new.example.com");
  await user.click(button("Remove all and start over", dialog()));
  expect(sent.at(-1)).toEqual({ do: "start_over", addresses: { page: "https://new.example.com", relayAddress: "wss://new.example.com", way: "alone" } });
  expect(row("Access")).toHaveTextContent("Off.");
});

test("after refused stored addresses it leads to the way that fits", async () => {
  const { user, sent } = await show("Stored addresses that are refused");
  await user.click(button("Start over"));
  await user.click(button("Remove all and start over", dialog()));
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("Use “Change addresses” first.");
  expect(within(dialog()).queryByRole("textbox")).toBeNull();
  await user.click(button("Keep as is", dialog()));
  // With access closed the fields are offered here.
  await user.click(button("Turn off"));
  await user.click(button("Start over"));
  await user.click(button("Remove all and start over", dialog()));
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("Enter new ones here.");
  await addresses(user, "https://agents.example.com", "wss://agents.example.com");
  await user.click(button("Remove all and start over", dialog()));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(sent.map(item => [item.do, "addresses" in item])).toEqual([["start_over", false], ["off", false], ["start_over", false], ["start_over", true]]);
});

test("a start over that was not finished says that every browser is removed and offers it again", async () => {
  let now: RemoteAccess | null = null;
  const { user } = await show("Revoked", wanted => {
    if (!wanted) return now && Promise.resolve({ status: 200, body: now });
    return wanted.do !== "start_over" ? null : (async () => {
      const old = await state({ mode: "revoked", open: false, link: "none", workspace: null });
      now = { ...old, browsers: old.browsers.map(item => ({ ...item, state: "removed" as const })) };
      return { status: 200, body: { answer: { ok: false, why: "store_locked" }, now } };
    })();
  });
  await user.click(button("Start over"));
  await user.click(button("Remove all and start over", dialog()));
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("Every remote browser is removed, and access stays closed. Start over again.");
  await user.click(button("Keep as is", dialog()));
  expect(row("Access")).toHaveTextContent("Every remote browser is removed");
  expect(isOff(button("Start over"))).toBe(false);
});

test("without keys other addresses are set up anew", async () => {
  const { user, sent } = await show("Revoked", (wanted, double) => wanted?.do !== "change_addresses" ? null
    : (async () => ({ status: 200, body: { answer: { ok: false, why: "not_set_up" }, now: (await double())!.body } }))());
  await user.click(button("Change addresses"));
  await addresses(user, "https://new.example.com", "wss://new.example.com");
  await user.click(button("Change and remove", dialog()));
  expect(sent.map(item => item.do)).toEqual(["change_addresses", "set_up"]);
});

test("a state that cannot be read is said, and a service without the route has none of this", async () => {
  let status = 500;
  const { user } = await show(undefined, () => status === 200 ? null : Promise.resolve({ status, body: { error: "internal" } }));
  expect(within(panel()).getByRole("alert")).toHaveTextContent("The state of remote access could not be read.");
  expect(line()).toBeNull();
  status = 200;
  await user.click(button("Look again"));
  expect(row("Access")).toHaveTextContent("On.");
  status = 500;
  await act(async () => source.remoteSituations!.show("Revoked"));
  expect(panel()).toHaveTextContent("This is from before.");
  expect(row("Access")).toHaveTextContent("On.");
  status = 404;
  await user.click(button("Look again"));
  expect(panel()).toHaveTextContent("Not part of this version yet.");
  expect(buttons()).not.toContain("Turn on");
});

test("the page of a remote browser has none of it", async () => {
  const { sent } = await show("Damaged numbers");
  expect(line()).not.toBeNull();
  await act(async () => source.setRemote!("full"));
  expect(line()).toBeNull();
  expect(panel()).toHaveTextContent("are managed at the machine");
  expect(buttons()).not.toContain("Start over");
  expect(sent).toEqual([]);
});

test("the line stands above every page until it is closed, and comes again for something new", async () => {
  const { user } = await show();
  expect(line()).toBeNull();
  await act(async () => source.remoteSituations!.show("Revoked, the old key is still there"));
  expect(line()).toHaveTextContent("Remote access. The credential store still has the old key of a revoke. The credential store still has the key of a removed browser.");
  for (const page of ["Tasks", "Agents", "History", "Overview"]) {
    await user.click(screen.getAllByRole("button", { name: new RegExp(`^${page}`) })[0]!);
    expect(line(), page).not.toBeNull();
  }
  await user.click(button("Show in Settings", line()!));
  expect(panel()).toBeVisible();
  await user.click(button("Close this line about remote access", line()!));
  expect(line()).toBeNull();
  await act(async () => source.remoteSituations!.show("Not saved"));
  expect(line()).toHaveTextContent("Something is not saved yet.");
  // Over in between, so the first one counts anew.
  await act(async () => source.remoteSituations!.show("Revoked, the old key is still there"));
  expect(line()).not.toBeNull();
});

test("the line is for damage, for what is not saved or not deleted and for an unknown computer and for a link that cannot come back, and for nothing else", async () => {
  await show();
  const loud = ["The relay does not know this computer", "Revoked, the old key is still there", "Not saved", "Not saved, the folder does not confirm", "Damaged entry of a browser", "Damaged numbers", "Damaged numbers and no addresses",
    "The stored addresses cannot be used", "The connection is over"];
  for (const name of source.remoteSituations!.names) {
    await act(async () => source.remoteSituations!.show(name));
    expect(line() !== null, name).toBe(loud.includes(name));
  }
});

test("a reset of the preview shows the usual situation again", async () => {
  await show("Damaged numbers");
  await act(async () => source.reset());
  expect(line()).toBeNull();
  expect(source.remoteSituations!.name).toBe("On and connected");
  vi.restoreAllMocks();
});

const answers = async (answer: object, more: Partial<RemoteAccess>) => ({ status: 200, body: { answer, now: await state(more) } });
const shut: Partial<RemoteAccess> = { mode: "off", open: false, link: "none", workspace: null };

test("what was said about one request ends with the next one, also from a dialog", async () => {
  const { user } = await show(undefined, wanted => wanted?.do === "off" ? answers({ ok: true, saved: false }, shut) : wanted?.do === "on" ? answers({ ok: true }, {}) : null);
  await user.click(button("Turn off"));
  expect(panel()).toHaveTextContent("Access has ended, but that is not saved.");
  await user.click(button("Turn on"));
  await user.click(button("Turn on", dialog()));
  expect(row("Access")).toHaveTextContent("On. The remote browsers");
  expect(panel()).not.toHaveTextContent("Access has ended");
});

test("an unfinished start over is said only while every browser is removed, and a new set-up ends it", async () => {
  let now: Partial<RemoteAccess> = { ...shut, mode: "revoked" };
  const usual = (await state({})).browsers, removed = usual.map(item => ({ ...item, state: "removed" as const }));
  const { user } = await show("Revoked", wanted => {
    if (!wanted) return state(now).then(body => ({ status: 200, body }));
    if (wanted.do === "change_addresses") return answers({ ok: false, why: "not_set_up" }, now);
    if (wanted.do === "set_up") return answers({ ok: true }, now = { ...now, mode: "off" });
    if (wanted.do !== "start_over") return null;
    now = { ...now, browsers: removed };
    return answers({ ok: false, why: "store_locked" }, now);
  });
  const again = () => act(async () => { source.remoteSituations!.show("Revoked"); });
  const fails = async () => { await user.click(button("Start over")); await user.click(button("Remove all and start over", dialog())); await user.click(button("Keep as is", dialog())); };
  await fails();
  expect(row("Access")).toHaveTextContent("Every remote browser is removed");
  // Browsers are there again.
  now = { ...now, browsers: usual };
  await again();
  expect(row("Access")).not.toHaveTextContent("Every remote browser is removed");
  await fails();
  await user.click(button("Change addresses"));
  await addresses(user, "https://new.example.com", "wss://new.example.com");
  await user.click(button("Change and remove", dialog()));
  now = { ...now, mode: "revoked" };
  await again();
  expect(row("Access")).toHaveTextContent("Ended, by a revoke");
  expect(row("Access")).not.toHaveTextContent("Every remote browser is removed");
});

test("the page says that it has looked again only when that worked", async () => {
  let isDead = false;
  const { user } = await show(undefined, () => isDead ? Promise.resolve(null) : null);
  await user.click(button("Remove the password"));
  isDead = true;
  await user.click(button("Remove it", dialog()));
  const said = within(dialog()).getByRole("alert");
  expect(said).toHaveTextContent("No answer. It may have happened. The page could not look again either");
  expect(said).not.toHaveTextContent("has looked again");
});

test("closing another problem while the link tries again does not bring the relay back", async () => {
  let more: Partial<RemoteAccess> = { link: "refused" };
  const { user } = await show(undefined, wanted => wanted ? null : state(more).then(body => ({ status: 200, body })));
  const next = (then: Partial<RemoteAccess>) => { more = then; return act(async () => source.remoteSituations!.show("On and connected")); };
  await user.click(button("Close this line about remote access", line()!));
  await next({ link: "connecting", unsaved: true });
  await user.click(button("Close this line about remote access", line()!));
  await next({ link: "refused", unsaved: true });
  expect(line()).toBeNull();
});

test("a closed line about a relay that refuses stays closed while the link tries again", async () => {
  const { user } = await show("The relay does not know this computer");
  const next = (name: string) => act(async () => source.remoteSituations!.show(name));
  await user.click(button("Close this line about remote access", line()!));
  for (const between of ["On, connecting to the relay", "The relay cannot be reached"]) {
    await next(between);
    await next("The relay does not know this computer");
    expect(line(), between).toBeNull();
  }
  // It was over in between.
  for (const between of ["On and connected", "Set up and off"]) {
    await next(between);
    await next("The relay does not know this computer");
    expect(line(), between).not.toBeNull();
    await user.click(button("Close this line about remote access", line()!));
  }
});

test("over damaged numbers there is no way to turn off, and the preview does not repair them that way", async () => {
  await show("Damaged numbers");
  expect(buttons()).not.toContain("Turn off");
  const { body } = (await source.remoteAccess!({ do: "off" }))!;
  expect(body).toMatchObject({ answer: { ok: true, saved: false }, now: { damaged: "numbers", open: false } });
  await act(async () => source.remoteSituations!.show("Damaged entry of a browser"));
  expect(buttons()).not.toContain("Turn off");
  // Should access ever be open all the same, its end is there.
  cleanup();
  await show(undefined, wanted => wanted ? null : state({ damaged: "numbers" }).then(body => ({ status: 200, body })));
  expect(buttons()).toContain("Turn off");
});

test("with one problem closed another one still shows, without the first", async () => {
  let more: Partial<RemoteAccess> = { unsaved: true };
  const { user } = await show(undefined, wanted => wanted ? null : state(more).then(body => ({ status: 200, body })));
  await user.click(button("Close this line about remote access", line()!));
  expect(line()).toBeNull();
  const look = () => act(async () => source.remoteSituations!.show("On and connected"));
  more = { unsaved: true, undeleted: ["access"] };
  await look();
  expect(line()).toHaveTextContent("Remote access. The credential store still has the old key of a revoke.Show in Settings");
  await user.click(button("Close this line about remote access", line()!));
  await look();
  expect(line()).toBeNull();
});

test("a damaged entry that is cleared and not saved says so", async () => {
  const { user, sent } = await show("Damaged entry of a browser", wanted => wanted ? answers({ ok: true, saved: false }, { ...shut, damaged: "rows", unsaved: true }) : null);
  await user.click(button("Clear the damaged entry"));
  await user.click(button("Turn off and clear", dialog()));
  expect(sent).toEqual([{ do: "off" }]);
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("Access has ended, but that is not saved.");
});

test("a password is sent as it was typed, with a space at its end", async () => {
  const madeUp = " nine slow otters ";
  const { user, sent } = await show();
  await user.click(button("Change the password"));
  for (const field of within(dialog()).getAllByLabelText(/^(Password|The same again)$/)) await user.type(field, madeUp);
  await user.click(button("Save", dialog()));
  expect(sent).toEqual([{ do: "set_password", password: madeUp }]);
});

test("the dialog for other addresses says that access ends", async () => {
  const { user } = await show();
  await user.click(button("Change addresses"));
  expect(dialog()).toHaveTextContent("Access ends. Afterwards only “Let back in” opens it again.");
});

test("a stored address shows what turns the direction around", async () => {
  await show(undefined, wanted => wanted ? null : state({ addresses: { page: "https://a.example.com\u202emoc", relayAddress: "wss://a.example.com", way: "alone" } }).then(body => ({ status: 200, body })));
  expect(row("Addresses")).toHaveTextContent("https://a.example.com\\u202emoc");
});

test("the form takes addresses at localhost only where the service says so, and only those two", async () => {
  const far = "The address of the page starts with https:// and a name.", relay = "The address of the relay starts with wss:// and a name.";
  const send = () => within(dialog()).getByRole("button", { name: "Set up" });
  for (const local of [undefined, false, "true", 1, true]) {
    const now = { ...await state({ mode: "off", open: false, addresses: null, link: "none", browsers: [] }), ...local !== undefined && { localAddresses: local } };
    const { user, sent } = await show(undefined, wanted => Promise.resolve({ status: 200, body: wanted ? { answer: { ok: false, why: "address" }, now } : now }));
    await user.click(button("Set up"));
    const takes = local === true;
    for (const [page, at, why] of [
      ["http://localhost:50123", "ws://localhost:50123", takes ? null : far], ["https://agents.example.com", "ws://localhost:50123", takes ? null : relay],
      ["http://agents.example.com", "wss://agents.example.com", far], ["http://localhost.example.com", "wss://agents.example.com", far], ["http://127.0.0.1:50123", "ws://localhost:50123", far],
      ["https://agents.example.com", "ws://agents.example.com", relay], ["https://agents.example.com", "ws://localhost@agents.example.com", relay]
    ] as const) {
      await addresses(user, page, at, "Alone");
      expect(isOff(send()), `${local} ${page} ${at}`).toBe(why !== null);
      if (why) expect(send()).toHaveAccessibleDescription(why);
    }
    if (takes) {
      // The service has the last word all the same.
      await addresses(user, "http://localhost:50123/", "ws://localhost:50123");
      await user.click(send());
      expect(sent).toEqual([{ do: "set_up", addresses: { page: "http://localhost:50123", relayAddress: "ws://localhost:50123", way: "alone" } }]);
      expect(dialog()).toHaveTextContent("The address of the page cannot be used. It needs https:// and a name, and nothing after the name. A name of this computer, such as localhost, cannot be used. Nothing was changed.");
    } else expect(sent).toEqual([]);
    cleanup();
    source.close();
  }
}, 60_000);
