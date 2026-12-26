import { z } from "zod";
import type {
  LocalRemote, RemoteAccess, RemoteAnswer, RemoteAsk, RemoteDo, RemoteLink, RemoteRequest
} from "../../../dashboard/src/live/contracts/remote.js";
import { publicOf } from "./enrol-link.js";
import type { Enrolments } from "./enrol.js";
import { mostBrowsers, type Ended, type RemoteState } from "./state.js";

// The way from the page at the machine to the stored state and to the enrolments. Most of
// what is called here checks no proof and no origin. The route of the host has done that, and it
// is the only one that gets this. No door, no frame and no action leads here. [A7]

export type LocalRemoteOptions = {
  state: RemoteState;
  enrolments: Enrolments;
  // How the connection to the relay stands at this moment. Asked at each reading.
  link(): RemoteLink;
  // What the state was made with. Only the starter of a practice try gives true.
  localAddresses?: boolean;
};

const id = z.string().regex(/^[a-f0-9]{32}$/);
const epoch = z.int().min(0);
// The state looks at them, in one place. "attached" is not built, so nobody can choose it.
const addresses = z.strictObject({ page: z.string(), relayAddress: z.string(), way: z.enum(["alone", "apart"]) });
const request = z.discriminatedUnion("do", [
  z.strictObject({ do: z.enum(["set_up", "change_addresses"]), addresses }),
  z.strictObject({ do: z.enum(["on", "off", "revoke", "remove_password", "start", "delete_old", "check"]) }),
  z.strictObject({ do: z.literal("start_over"), addresses: addresses.optional() }),
  z.strictObject({ do: z.literal("set_password"), password: z.string() }),
  z.strictObject({ do: z.literal("let_back_in"), epoch, browsers: z.array(id).max(mostBrowsers) }),
  z.strictObject({ do: z.literal("let_back_one"), epoch, browser: id }),
  z.strictObject({ do: z.literal("remove"), browser: id }),
  z.strictObject({ do: z.literal("rename"), browser: id, name: z.string() }),
  z.strictObject({ do: z.literal("enrol"), replaces: id.nullable() }),
  z.strictObject({ do: z.enum(["enrol_show", "enrol_cancel"]), enrolment: id }),
  z.strictObject({ do: z.literal("enrol_confirm"), enrolment: id, typed: z.string(), name: z.string() })
]) satisfies z.ZodType<RemoteRequest>;

type Acts = { [K in RemoteDo]: (wanted: RemoteAsk<K>) => RemoteAnswer<K> | Promise<RemoteAnswer<K>> };
const notNow = { ok: false, why: "not_now" } as const;

export function createLocalRemote({ state, enrolments, link, localAddresses }: LocalRemoteOptions): LocalRemote {
  // One place that holds is enough. The store is waited for, because it can be the only one.
  const ended = async ({ permit, database, store }: Ended) => {
    const gone = await store;
    return { ok: true as const, saved: permit || database || gone };
  };
  // Asked each time, because it can change while something is waited for.
  const mode = () => state.mode;
  // "Let back in" is meant for the end that the operator saw. After it there can have been a
  // return and another revoke, from a phone for example, that this page has not shown yet.
  const seen = (wanted: number) => wanted === state.epoch;

  const acts: Acts = {
    set_up: wanted => state.setUp(wanted.addresses),
    change_addresses: wanted => state.changeAddresses(wanted.addresses),
    on: () => state.turnOn(),
    off: () => ended(state.turnOff()),
    // Only for a store that did not answer while access is on. Otherwise there is nothing to try
    // again, and an old key has its own request.
    async start() {
      if (mode() !== "on") return notNow;
      const started = await state.start();
      // The start can find that access has to end, and others can have ended it since.
      return !started.ok || state.open ? started : { ok: false, why: mode() === "locked" ? "locked" : "changed" };
    },
    revoke: () => ended(state.revoke()),
    start_over: wanted => state.startOver(wanted.addresses),
    delete_old: () => state.deleteOld(),
    check: () => state.check(),
    set_password: ({ password }) => state.setPassword(password),
    remove_password: () => state.removePassword(),
    let_back_in: ({ epoch, browsers }) => seen(epoch) ? state.letBackIn(browsers) : { ok: false, why: "changed" },
    let_back_one: ({ epoch, browser }) => seen(epoch) ? state.letBackOne(browser) : { ok: false, why: "changed" },
    async remove({ browser }) {
      const removed = await state.remove(browser);
      if (!removed) return { ...notNow, browser };
      return "ok" in removed ? removed : { ok: true, ...removed };
    },
    rename: ({ browser, name }) => state.rename(browser, name),
    enrol({ replaces }) {
      const made = enrolments.start(replaces);
      return made.ok ? { ok: true, enrolment: made.id, link: made.link, expires: made.expires } : made;
    },
    enrol_show({ enrolment }) {
      const shown = enrolments.show(enrolment);
      return shown ? { ok: true, shown } : notNow;
    },
    enrol_cancel: ({ enrolment }) => enrolments.cancel(enrolment) ? { ok: true } : notNow,
    enrol_confirm: ({ enrolment, typed, name }) => enrolments.confirm(enrolment, typed, name)
  };

  function events(): RemoteAccess["events"] {
    try { return state.log(); } catch { return null; }
  }
  // The request may have been carried out before this fails, and then the page has to hear that.
  function linkNow(): RemoteLink {
    try { return link(); } catch { return "broken"; }
  }
  // Field by field, so that a new field of a row does not leave by itself. A key and what
  // belongs to a passkey stay here.
  function read(): RemoteAccess {
    const keys = state.serviceKeys();
    return {
      mode: state.mode, open: state.open, epoch: state.epoch, damaged: state.damaged,
      unsaved: state.unsaved, folderSyncs: state.folderSyncs, undeleted: state.undeleted, deleting: state.deleting, store: state.hasStore,
      addresses: state.addresses, link: linkNow(), workspace: keys && publicOf(keys).workspace.toString("base64url"),
      password: { set: state.hasPassword, works: state.passwordWorks },
      browsers: state.browsers().map(({ id, name, method, passkey, state: standing, enrolledAt, connectedAt, usedAt, removedAt, tries }) =>
        ({ id, name, method, synchronised: passkey?.eligible === true, state: standing, altered: state.altered(id), enrolledAt, connectedAt, usedAt, removedAt, tries })),
      mostBrowsers, events: events(), ...localAddresses && { localAddresses }
    };
  }

  return {
    read,
    async ask(input) {
      const wanted = request.safeParse(input);
      if (!wanted.success) return null;
      const act = acts[wanted.data.do] as (wanted: RemoteRequest) => RemoteAnswer | Promise<RemoteAnswer>;
      // The answer first. What is read then is how it stands after it.
      const answer = await act(wanted.data);
      return { answer, now: read() };
    }
  };
}
