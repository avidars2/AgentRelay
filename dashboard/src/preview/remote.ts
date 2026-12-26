// Stands in for the route of remote access, with invented browsers and addresses. Nothing is
// connected. It answers in the shapes of the service, so that every sentence of the page can be seen.
import type { ManagedBrowser, RemoteAccess, RemoteAccessEvent, RemoteAddresses, RemoteAnswer, RemoteRequest } from "../live/contracts/remote";
import type { RemoteSituations } from "../shared/preview";
import type { SendRemote } from "../shared/remote-access";
import { enrolDouble, enrolScripts, phoneShows, type EnrolScript } from "./enrol";

const day = 86_400_000, start = Date.UTC(2026, 0, 12, 9);
const browser = (id: number, name: string, more: Partial<ManagedBrowser> = {}): ManagedBrowser => ({
  id: String(id).padStart(32, "0"), name, method: "passkey", synchronised: true, state: "active", altered: false,
  enrolledAt: start - id * day, connectedAt: start, usedAt: start, removedAt: null, tries: 0, ...more
});
const event = (hours: number, what: RemoteAccessEvent["event"], browser: number | null = null): RemoteAccessEvent =>
  ({ at: start - hours * 3_600_000, event: what, browser: browser === null ? null : String(browser).padStart(32, "0") });
const past = () => [event(48, "enrolled", 2), event(24, "enrolled", 1)];
const addresses: RemoteAddresses = { page: "https://agents.example.com", relayAddress: "wss://agents.example.com", way: "alone" };
const id = "cHJldmlldy13b3Jrc3BhY2UtaWQtd2l0aG91dC11c2U";
const usual = (): RemoteAccess => ({
  mode: "on", open: true, epoch: 3, damaged: null, unsaved: false, folderSyncs: true, undeleted: [], deleting: [], store: true,
  addresses, link: "connected", workspace: id, password: { set: true, works: true },
  browsers: [browser(1, "Pocket phone"), browser(2, "Kitchen tablet", { method: "password", synchronised: false })], mostBrowsers: 8, events: past()
});
const closed: Partial<RemoteAccess> = { open: false, link: "none", workspace: null, password: { set: true, works: false } };
const suspended = () => usual().browsers.map(row => ({ ...row, state: "suspended" as const }));
const ended = (more: Situation = {}): Situation => ({ ...closed, mode: "revoked", browsers: suspended(), ...more });
// lost: the next request is carried out and its answer gets lost. bad: what the service finds only when
// it tries that entry. removal: how the next ones go when the database fails. ended: access is ended once more before the next return.
type Hidden = { lost?: true; bad?: Record<string, "altered" | "no_pin">; removal?: { store: boolean; permit: "destroyed" | "failed" }; ended?: true };
type Situation = Partial<RemoteAccess> & Hidden & { enrol?: EnrolScript };
const situations: Record<string, () => Situation> = {
  "On and connected": () => ({}),
  "Not set up": () => ({ ...closed, mode: "off", epoch: 0, addresses: null, password: { set: false, works: false }, browsers: [] }),
  "Set up and off": () => ({ ...closed, mode: "off" }),
  "On, connecting to the relay": () => ({ link: "connecting" }),
  "The relay does not know this computer": () => ({ link: "refused", browsers: [], password: { set: false, works: false } }),
  "The relay cannot be reached": () => ({ link: "waiting" }),
  "Another copy has the place at the relay": () => ({ link: "replaced" }),
  "The stored addresses cannot be used": () => ({ ...closed, addresses: { ...addresses, relayAddress: "ws://agents.example.com" }, link: "bad_address" }),
  "The connection is over": () => ({ link: "broken" }),
  "The credential store did not answer at the start": () => ({ ...closed }),
  "No credential store": () => ({ ...closed, mode: "off", store: false, addresses: null, epoch: 0, password: { set: false, works: false }, browsers: [] }),
  "Revoked": () => ended(),
  "One browser is suspended after five wrong passwords": () => ({ browsers: [browser(1, "Pocket phone"), browser(2, "Kitchen tablet", { state: "suspended", method: "password", synchronised: false, tries: 5 })],
    events: [...past(), event(1, "wrong_password", 2), event(1, "locked", 2)] }),
  "Revoked, the old key is still there": () => ended({ undeleted: ["access", "browser"] }),
  "Revoked, the old key is being deleted": () => ended({ deleting: ["access"] }),
  "Not saved": () => ended({ unsaved: true }),
  "Not saved, the folder does not confirm": () => ended({ unsaved: true, folderSyncs: false }),
  "Damaged entry of a browser": () => ({ ...closed, damaged: "rows" }),
  "Damaged numbers": () => ({ ...closed, damaged: "numbers" }),
  "Damaged numbers and no addresses": () => ({ ...closed, damaged: "numbers", addresses: null }),
  "Stored addresses that are refused": () => ({ addresses: { ...addresses, relayAddress: "ws://agents.example.com" } }),
  "The password does not work": () => ({ password: { set: true, works: false } }),
  "Many browsers and events": () => ({ browsers: [...usual().browsers, browser(3, "Tablet of the workshop with a long name", { connectedAt: null, usedAt: null }),
    browser(4, "\u05d8\u05dc\u05e4\u05d5\u05df 4", { synchronised: false }), browser(5, "Old desk", { state: "suspended", method: "password", synchronised: false, tries: 3 }),
    browser(6, "Hall screen", { state: "suspended", method: "password", synchronised: false, tries: 1 }), browser(7, "Lost phone", { state: "removed", removedAt: start - day }), browser(8, "Borrowed laptop", { state: "removed", removedAt: start - 2 * day })],
  events: [...past(), event(23, "removed", 7), event(20, "wrong_password", 5), event(19, "unchecked_password", 5), event(18, "counter_went_back", 1), event(17, "link_used_twice"),
    event(16, "session_not_ended", 6), event(15, "watcher_failed"), event(14, "altered", 6), event(9, "locked", 5), event(8, "returned"), event(8, "returned", 1), event(7, "revoked"), event(6, "returned"), event(5, "removed", 99)] }),
  "On, and one browser is suspended": () => ({ browsers: [browser(1, "Pocket phone"), browser(6, "Hall screen", { state: "suspended" })] }),
  "Revoked, and one entry was changed": () => ended({ bad: { [String(2).padStart(32, "0")]: "altered" } }),
  "Revoked, and the key of one browser is missing": () => ended({ bad: { [String(1).padStart(32, "0")]: "no_pin" } }),
  "Revoked, and ended again meanwhile": () => ended({ ended: true }),
  "Revoked, and no browser is left": () => ended({ browsers: [] }),
  "A removal is not saved": () => ({ removal: { store: false, permit: "destroyed" } }),
  "A removal is saved only in the credential store": () => ({ removal: { store: true, permit: "destroyed" } }),
  "The events cannot be read": () => ({ events: null }),
  "The next answer gets lost": () => ({ ...closed, mode: "off", lost: true }),
  "As many browsers as can be added": () => ({ browsers: Array.from({ length: 8 }, (_, at) => browser(at + 1, `Browser ${at + 1}`)) }),
  ...Object.fromEntries(Object.entries(enrolScripts).map(([name, enrol]) => [name, () => ({ enrol })]))
};

const good = ({ page, relayAddress }: RemoteAddresses): "address" | "relay" | null => {
  const origin = (text: string, scheme: string) => {
    try { return new URL(text).protocol === scheme && /^[a-z0-9.-]+\.[a-z]+(:\d+)?\/?$/.test(text.slice(scheme.length + 2)); } catch { return false; }
  };
  return !origin(page, "https:") || page.endsWith("/") ? "address" : origin(relayAddress, "wss:") ? null : "relay";
};

export function remoteDouble(isOnline: () => boolean) {
  let name = Object.keys(situations)[0]!, hidden: Hidden = {}, now = usual();
  const watchers = new Set<() => void>();
  const enrolments = enrolDouble(() => now, (added, replaces) => {
    now = { ...now, browsers: [...now.browsers.map(row => row.id === replaces ? { ...row, state: "removed" as const, removedAt: added.enrolledAt } : row), added] };
  });
  function show(next: string) {
    if (!Object.hasOwn(situations, next)) return;
    const { lost, bad, removal, ended, enrol = {}, ...more } = situations[next]!();
    name = next;
    hidden = { ...lost && { lost }, ...bad && { bad }, ...removal && { removal }, ...ended && { ended } };
    now = { ...usual(), ...more };
    enrolments.show(enrol);
    for (const call of [...watchers]) call();
  }
  const end = (mode: RemoteAccess["mode"], removed: boolean) => {
    now = { ...now, ...closed, mode, epoch: now.epoch + 1, damaged: null, password: { ...now.password, works: false },
      browsers: now.browsers.map(row => removed ? { ...row, state: "removed", removedAt: row.removedAt ?? start } : row.state === "active" ? { ...row, state: "suspended" } : row) };
  };
  const log = (what: RemoteAccessEvent["event"], browser: string | null = null) => {
    if (now.events) now = { ...now, events: [...now.events, { at: start, event: what, browser }] };
  };
  const change = (browser: string, more: Partial<ManagedBrowser>) => { now = { ...now, browsers: now.browsers.map(row => row.id === browser ? { ...row, ...more } : row) }; };
  // The service remembers it, and its log says it once.
  const alter = (browser: string) => {
    if (now.browsers.some(row => row.id === browser && !row.altered)) log("altered", browser);
    change(browser, { altered: true });
  };
  const no = (why: Extract<RemoteAnswer, { ok: false }>["why"], more: object = {}): RemoteAnswer => ({ ok: false, why, ...more });
  function act(wanted: RemoteRequest): RemoteAnswer | null {
    const ok = { ok: true } as RemoteAnswer, given = "addresses" in wanted ? wanted.addresses : undefined;
    if (now.damaged && !["off", "revoke", "start_over"].includes(wanted.do) && !(wanted.do === "remove" && now.damaged === "numbers")) return no("damaged");
    const row = "browser" in wanted ? now.browsers.find(item => item.id === wanted.browser && item.state !== "removed") : undefined;
    switch (wanted.do) {
      case "set_up": case "change_addresses": {
        if (wanted.do === "set_up" ? now.addresses : !now.addresses) return no(wanted.do === "set_up" ? "not_now" : "not_set_up");
        const why = good(given!);
        if (why) return no(why);
        if (!now.store) return no("no_store");
        const first = !now.addresses;
        if (!first) end("revoked", true);
        now = { ...now, addresses: { ...given!, relayAddress: new URL(given!.relayAddress).origin }, ...first && { epoch: now.epoch + 1 } };
        return ok;
      }
      case "start_over": {
        const stored = now.addresses && !good(now.addresses);
        if (given && stored) return no("not_now");
        const next = given ?? now.addresses, why = next ? good(next) : now.damaged ? "damaged" : "not_set_up";
        if (why) return no(why);
        const isDamaged = now.damaged === "numbers";
        end("off", true);
        now = { ...now, addresses: next, ...isDamaged && { password: { set: false, works: false } } };
        return ok;
      }
      case "on":
        if (now.mode !== "off") return no("not_now");
        now = { ...now, mode: "on", open: true, link: "connecting", workspace: id, password: { ...now.password, works: now.password.set } };
        return ok;
      case "start":
        if (now.mode !== "on") return no("not_now");
        now = { ...now, open: true, link: "connected", workspace: id, password: { ...now.password, works: now.password.set } };
        return ok;
      case "off":
        // Closed already, and damaged numbers stay damaged. Only "Start over" helps.
        if (now.damaged === "numbers") {
          now = { ...now, ...closed, unsaved: true };
          return { ok: true, saved: false } as RemoteAnswer;
        }
        now = { ...now, ...closed, password: { ...now.password, works: false }, damaged: null, mode: now.mode === "on" ? "off" : now.mode };
        return { ok: true, saved: true } as RemoteAnswer;
      case "check": {
        const here = now.browsers.filter(item => item.state === "suspended").map(({ id }) => id), bad = (id: string) => hidden.bad?.[id];
        for (const id of here) if (bad(id) === "altered") alter(id);
        return { ok: true, right: here.filter(id => !bad(id)), missing: here.filter(id => bad(id) === "no_pin") } as RemoteAnswer;
      }
      case "delete_old": now = { ...now, undeleted: [], deleting: [] }; return ok;
      case "set_password":
        if ([...wanted.password].length < 12) return no("weak", { weak: "short" });
        now = { ...now, password: { set: true, works: now.open } };
        return ok;
      case "remove_password":
        if (!now.password.set) return no("no_password");
        now = { ...now, password: { set: false, works: false }, browsers: now.browsers.map(row => row.method === "password" && row.state === "active" ? { ...row, state: "suspended" } : row) };
        return ok;
      case "revoke": {
        const { damaged } = now;
        end("revoked", false);
        // Only "Start over" makes damaged numbers whole.
        if (damaged === "numbers") now = { ...now, damaged };
        log("revoked");
        return { ok: true, saved: damaged !== "numbers" } as RemoteAnswer;
      }
      case "rename": {
        if (!row) return no("not_now", { browser: wanted.browser });
        const flaw = hidden.bad?.[row.id], { name } = wanted;
        if (!name || [...name].length > 40 || !/[\p{L}\p{N}]/u.test(name)) return no("name");
        if (now.browsers.some(item => item !== row && item.state !== "removed" && item.name.toLowerCase() === name.toLowerCase())) return no("name_taken");
        if (flaw === "altered") alter(row.id);
        if (flaw) return no(flaw, { browser: row.id });
        change(row.id, { name });
        return ok;
      }
      case "remove": {
        if (!row) return no("not_now", { browser: wanted.browser });
        change(row.id, { state: "removed", altered: false, removedAt: start, tries: 0 });
        log("removed", row.id);
        const { store = true, permit = "kept" } = hidden.removal ?? {};
        if (!store) now = { ...now, unsaved: true };
        return { ok: true, saved: store, database: !hidden.removal, store, permit } as RemoteAnswer;
      }
      case "let_back_in": case "let_back_one": {
        const chosen = wanted.do === "let_back_one" ? [wanted.browser] : wanted.browsers;
        if (hidden.ended) {
          hidden = {};
          now = { ...now, epoch: now.epoch + 2 };
          log("returned");
          log("revoked");
        }
        if (wanted.epoch !== now.epoch) return no("changed");
        if (wanted.do === "let_back_one" ? !now.open : now.mode !== "revoked") return no("not_now");
        for (const id of chosen) {
          const item = now.browsers.find(item => item.id === id), flaw = hidden.bad?.[id];
          if (item?.state !== "suspended") return no("not_now", { browser: id });
          if (flaw === "altered") alter(id);
          if (flaw) return no(flaw, { browser: id });
          if (item.method === "password" && !now.password.set) return no("no_password", { browser: id });
        }
        if (wanted.do === "let_back_in") {
          now = { ...now, mode: "on", open: true, epoch: now.epoch + 1, link: "connecting", workspace: id, password: { ...now.password, works: now.password.set } };
          log("returned");
        }
        for (const id of chosen) { change(id, { state: "active", tries: 0 }); log("returned", id); }
        return ok;
      }
      case "enrol": case "enrol_show": case "enrol_cancel": case "enrol_confirm": return enrolments.act(wanted);
      default: return no("not_now");
    }
  }
  const send: SendRemote = async wanted => {
    if (!isOnline()) return null;
    // As the real one answers it: nothing of it is shared with the page.
    if (!wanted) return { status: 200, body: structuredClone(now) };
    const wasBroken = now.link === "broken", answer = act(wanted), isLost = hidden.lost || !answer;
    // Whatever is switched, only a restart ends a fault, and bad addresses get no link.
    if (wasBroken) now = { ...now, link: "broken" };
    else if (now.mode === "on" && answer?.ok && ["on", "start", "let_back_in"].includes(wanted.do) && good(now.addresses!)) now = { ...now, link: "bad_address" };
    delete hidden.lost;
    return isLost ? { status: 500, body: { error: "internal" } } : { status: 200, body: structuredClone({ answer, now }) };
  };
  return {
    send, reset: () => show(Object.keys(situations)[0]!),
    situations: { names: Object.keys(situations), get name() { return name; }, show, phone: phoneShows,
      watch(changed) { watchers.add(changed); return () => { watchers.delete(changed); }; } } satisfies RemoteSituations
  };
}
