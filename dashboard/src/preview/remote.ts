// Stands in for the route of remote access, with invented browsers and addresses. Nothing is
// connected. It answers in the shapes of the service, so that every sentence of the page can be seen.
import type { ManagedBrowser, RemoteAccess, RemoteAddresses, RemoteAnswer, RemoteRequest } from "../live/contracts/remote";
import type { RemoteSituations } from "../shared/preview";
import type { SendRemote } from "../shared/remote-access";
import { enrolDouble, enrolScripts, phoneShows, type EnrolScript } from "./enrol";

const day = 86_400_000, start = Date.UTC(2026, 0, 12, 9);
const browser = (id: number, name: string, more: Partial<ManagedBrowser> = {}): ManagedBrowser => ({
  id: String(id).padStart(32, "0"), name, method: "passkey", synchronised: true, state: "active",
  enrolledAt: start - id * day, connectedAt: start, usedAt: start, removedAt: null, tries: 0, ...more
});
const addresses: RemoteAddresses = { page: "https://agents.example.com", relayAddress: "wss://agents.example.com", way: "alone" };
const id = "cHJldmlldy13b3Jrc3BhY2UtaWQtd2l0aG91dC11c2U";
const usual = (): RemoteAccess => ({
  mode: "on", open: true, epoch: 3, damaged: null, unsaved: false, folderSyncs: true, undeleted: [], deleting: [], store: true,
  addresses, link: "connected", workspace: id, password: { set: true, works: true },
  browsers: [browser(1, "Pocket phone"), browser(2, "Kitchen tablet", { method: "password", synchronised: false })], mostBrowsers: 8, events: []
});
const closed: Partial<RemoteAccess> = { open: false, link: "none", workspace: null, password: { set: true, works: false } };
const suspended = () => usual().browsers.map(row => ({ ...row, state: "suspended" as const }));
const ended = (more: Partial<RemoteAccess> = {}): Partial<RemoteAccess> => ({ ...closed, mode: "revoked", browsers: suspended(), ...more });
// lost: the next request is carried out and its answer gets lost.
type Situation = Partial<RemoteAccess> & { lost?: true; enrol?: EnrolScript };
const situations: Record<string, () => Situation> = {
  "On and connected": () => ({}),
  "Not set up": () => ({ ...closed, mode: "off", epoch: 0, addresses: null, password: { set: false, works: false }, browsers: [] }),
  "Set up and off": () => ({ ...closed, mode: "off" }),
  "On, connecting to the relay": () => ({ link: "connecting" }),
  "The relay does not know this computer": () => ({ link: "refused", browsers: [], password: { set: false, works: false } }),
  "The relay cannot be reached": () => ({ link: "waiting" }),
  "Another copy has the place at the relay": () => ({ link: "replaced" }),
  "The connection is over": () => ({ link: "broken" }),
  "The credential store did not answer at the start": () => ({ ...closed }),
  "No credential store": () => ({ ...closed, mode: "off", store: false, addresses: null, epoch: 0, password: { set: false, works: false }, browsers: [] }),
  "Revoked": () => ended(),
  "Locked after five wrong passwords": () => ended({ mode: "locked" }),
  "Revoked, the old key is still there": () => ended({ undeleted: ["access", "browser"] }),
  "Revoked, the old key is being deleted": () => ended({ deleting: ["access"] }),
  "Not saved": () => ended({ unsaved: true }),
  "Not saved, the folder does not confirm": () => ended({ unsaved: true, folderSyncs: false }),
  "Damaged entry of a browser": () => ({ ...closed, damaged: "rows" }),
  "Damaged numbers": () => ({ ...closed, damaged: "numbers" }),
  "Damaged numbers and no addresses": () => ({ ...closed, damaged: "numbers", addresses: null }),
  "Stored addresses that are refused": () => ({ addresses: { ...addresses, relayAddress: "ws://agents.example.com" } }),
  "The password does not work": () => ({ password: { set: true, works: false } }),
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
  let name = Object.keys(situations)[0]!, lost = false, now = usual();
  const watchers = new Set<() => void>();
  const enrolments = enrolDouble(() => now, (added, replaces) => {
    now = { ...now, browsers: [...now.browsers.map(row => row.id === replaces ? { ...row, state: "removed" as const, removedAt: added.enrolledAt } : row), added] };
  });
  function show(next: string) {
    if (!Object.hasOwn(situations, next)) return;
    const { lost: loses = false, enrol = {}, ...more } = situations[next]!();
    name = next;
    lost = loses;
    now = { ...usual(), ...more };
    enrolments.show(enrol);
    for (const call of [...watchers]) call();
  }
  const end = (mode: RemoteAccess["mode"], removed: boolean) => {
    now = { ...now, ...closed, mode, epoch: now.epoch + 1, damaged: null, password: { ...now.password, works: false },
      browsers: now.browsers.map(row => removed ? { ...row, state: "removed", removedAt: row.removedAt ?? start } : row.state === "active" ? { ...row, state: "suspended" } : row) };
  };
  const no = (why: Extract<RemoteAnswer, { ok: false }>["why"], more: object = {}): RemoteAnswer => ({ ok: false, why, ...more });
  function act(wanted: RemoteRequest): RemoteAnswer | null {
    const ok = { ok: true } as RemoteAnswer, given = "addresses" in wanted ? wanted.addresses : undefined;
    if (now.damaged && wanted.do !== "off" && wanted.do !== "start_over") return no("damaged");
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
        now = { ...now, ...closed, password: { ...now.password, works: false }, damaged: null, mode: now.mode === "on" ? "off" : now.mode };
        return { ok: true, saved: true } as RemoteAnswer;
      case "delete_old": now = { ...now, undeleted: [], deleting: [] }; return ok;
      case "set_password":
        if ([...wanted.password].length < 12) return no("weak", { weak: "short" });
        now = { ...now, password: { set: true, works: now.open } };
        return ok;
      case "remove_password":
        if (!now.password.set) return no("no_password");
        now = { ...now, password: { set: false, works: false }, browsers: now.browsers.map(row => row.method === "password" && row.state === "active" ? { ...row, state: "suspended" } : row) };
        return ok;
      case "enrol": case "enrol_show": case "enrol_cancel": case "enrol_confirm": return enrolments.act(wanted);
      // The parts of the page that ask for the others are not built.
      default: return no("not_now");
    }
  }
  const send: SendRemote = async wanted => {
    if (!isOnline()) return null;
    // As the real one answers it: nothing of it is shared with the page.
    if (!wanted) return { status: 200, body: structuredClone(now) };
    const answer = act(wanted), isLost = lost || !answer;
    lost = false;
    return isLost ? { status: 500, body: { error: "internal" } } : { status: 200, body: structuredClone({ answer, now }) };
  };
  return {
    send, reset: () => show(Object.keys(situations)[0]!),
    situations: { names: Object.keys(situations), get name() { return name; }, show, phone: phoneShows,
      watch(changed) { watchers.add(changed); return () => { watchers.delete(changed); }; } } satisfies RemoteSituations
  };
}
