// Remote access as the page at the machine knows it: one state for Settings and for the line above
// every page, and one way to ask for a change. Nothing of it is in the view of the workspace.
import { useSyncExternalStore } from "react";
import type { WorkspaceSource, WorkspaceView } from "../contracts";
import type {
  ManagedBrowser, OldRemoteEntry, RemoteAccess, RemoteAccessEvent, RemoteAddresses, RemoteAnswer, RemoteAsk, RemoteDo, RemoteLink, RemoteRequest
} from "../live/contracts/remote";
import { isLive } from "./live";
import { plainLine } from "./plain-text";
import { isPreview } from "./preview";
import { useWorkspace } from "./workspace";

// What came back, or null when no answer came. Without a request it only reads.
export type SendRemote = (wanted?: RemoteRequest) => Promise<{ status: number; body: unknown } | null>;

// What this page keeps of an answer, field by field, so nothing else of it goes any further.
export type Known = Readonly<{
  mode: RemoteAccess["mode"]; open: boolean; damaged: RemoteAccess["damaged"];
  // Null: damaged numbers are none.
  epoch: number | null;
  unsaved: boolean; folderSyncs: boolean; undeleted: readonly OldRemoteEntry[]; deleting: readonly OldRemoteEntry[];
  store: boolean; addresses: Readonly<RemoteAddresses> | null; link: RemoteLink; workspace: string | null;
  // The form may take addresses at localhost. Absent in every program but the practice try.
  localAddresses?: true;
  // A new try after one that did not reach the relay. Only shownLink reads it.
  stillAway: boolean;
  password: Readonly<{ set: boolean; works: boolean }>;
  // The name is plain text in one line.
  browsers: readonly Readonly<ManagedBrowser>[]; mostBrowsers: number;
  // Oldest first. Null: they cannot be read.
  events: readonly Readonly<RemoteAccessEvent>[] | null;
}>;
// "absent": this service has no such route. "unread": the last try failed, and now is from before.
export type RemoteState = { now: Known | null; status: "reading" | "read" | "unread" | "absent"; busy: RemoteDo | null;
  // A request that opens access got no answer, so the service may still do it.
  mayOpen: boolean };
// "unknown": it may have been carried out. "nothing": it was not. unread: the look after it failed too.
export type Told<K extends RemoteDo = RemoteDo> = { kind: "answer"; answer: RemoteAnswer<K> } | { kind: "unknown"; unread?: true } | { kind: "nothing" };

// How often a page that is in sight looks again. A remote browser can have ended access meanwhile.
export const lookAgainMs = 10_000;

const fields = (value: unknown) => typeof value === "object" && value !== null ? value as Record<string, unknown> : null;
const isAccess = (value: unknown): value is RemoteAccess => {
  const row = fields(value);
  return row !== null && ["off", "on", "revoked", "locked"].includes(String(row.mode)) && typeof row.open === "boolean" &&
    [row.browsers, row.undeleted, row.deleting].every(Array.isArray) && (row.browsers as unknown[]).every(fields) && fields(row.password) !== null &&
    (row.addresses === null || fields(row.addresses) !== null);
};
const isEvent = (value: unknown) => {
  const row = fields(value);
  return Number.isFinite(row?.at) && typeof row!.event === "string" && (row!.browser === null || typeof row!.browser === "string");
};
function knownOf(value: unknown): Known | null {
  if (!isAccess(value)) return null;
  const { mode, open, epoch, damaged, unsaved, folderSyncs, store, link, workspace, mostBrowsers, addresses, password } = value;
  return {
    mode, open, epoch: Number.isSafeInteger(epoch) ? epoch : null, damaged, unsaved, folderSyncs, store, link, workspace, mostBrowsers, stillAway: false,
    ...value.localAddresses === true && { localAddresses: true as const },
    undeleted: [...value.undeleted], deleting: [...value.deleting],
    addresses: addresses && { page: plainLine(addresses.page, 500), relayAddress: plainLine(addresses.relayAddress, 500), way: addresses.way },
    password: { set: password.set, works: password.works },
    browsers: value.browsers.map(({ id, name, method, synchronised, state, altered, enrolledAt, connectedAt, usedAt, removedAt, tries }) =>
      // Only a clear no is one.
      ({ id, name: plainLine(name, 80), method, synchronised, state, altered: altered !== false, enrolledAt, connectedAt, usedAt, removedAt, tries })),
    events: Array.isArray(value.events) ? value.events.filter(isEvent).map(({ at, event, browser }) => ({ at, event, browser })) : null
  };
}
// Each new try of the service is "connecting" for some seconds. While the relay stays away that is
// still the same outage, so the page does not change its words with every try.
const after = (before: Known | null, now: Known): Known => ({ ...now, stillAway: now.link === "connecting" && before !== null &&
  shownLink(before) === "waiting" && now.mode === before.mode && now.epoch === before.epoch });
// For the words about the connection only. Whatever decides something reads the link itself.
export const shownLink = ({ link, stillAway }: Pick<Known, "link" | "stillAway">): RemoteLink => stillAway ? "waiting" : link;
// The service took none of these for a request, so it did nothing.
const notTaken = [400, 404, 405, 413, 415];
// They end access, so they never wait for another answer.
const ends: readonly RemoteDo[] = ["off", "revoke"];
// These open access after a wait. Only another end is sure to stop one whose answer never came.
const opens: readonly RemoteDo[] = ["on", "start", "let_back_in"];

export function createRemoteAccess(send: SendRemote, watch?: (changed: () => void) => () => void) {
  let state: RemoteState = { now: null, status: "reading", busy: null, mayOpen: false };
  const listeners = new Set<() => void>();
  const waiting: RemoteDo[] = [];
  let reading: Promise<void> | null = null, stop = () => {};
  // Rises with each request and each answer to one. What was read across that is older, so it does not count.
  let turn = 0;

  function set(next: Partial<RemoteState>) {
    state = { ...state, ...next, ...next.now && { now: after(state.now, next.now) } };
    // Then it has happened, and the page offers every end.
    if (state.now?.open) state.mayOpen = false;
    for (const call of [...listeners]) call();
  }
  async function look() {
    for (;;) {
      const mine = turn, answer = await send();
      if (mine !== turn) continue;
      const now = answer?.status === 200 ? knownOf(answer.body) : null;
      return set(now ? { now, status: "read" } : answer?.status === 404 ? { now: null, status: "absent" } : { status: "unread" });
    }
  }
  const read = () => reading ??= look().finally(() => { reading = null; });

  async function ask<K extends RemoteDo>(wanted: RemoteAsk<K>): Promise<Told<K>> {
    // One at a time, or an answer would be about a state that another one has changed.
    if (waiting.length && !ends.includes(wanted.do)) return { kind: "nothing" };
    waiting.push(wanted.do);
    const mine = ++turn;
    set({ busy: wanted.do });
    const answer = await send(wanted);
    waiting.splice(waiting.indexOf(wanted.do), 1);
    const alone = mine === turn++;
    const reply = answer?.status === 200 ? fields(answer.body) : null, now = reply && knownOf(reply.now);
    set({ busy: waiting[0] ?? null, ...now && alone ? { now, status: "read" as const } : {} });
    if (now && typeof fields(reply!.answer)?.ok === "boolean") {
      if (ends.includes(wanted.do) && (reply!.answer as RemoteAnswer).ok) set({ mayOpen: false });
      if (!alone) await read();
      return { kind: "answer", answer: reply!.answer as RemoteAnswer<K> };
    }
    const isUnknown = !(answer && notTaken.includes(answer.status));
    if (isUnknown && opens.includes(wanted.do)) set({ mayOpen: true });
    await read();
    return isUnknown ? { kind: "unknown", ...state.status !== "read" && { unread: true } } : { kind: "nothing" };
  }

  // The two requests of an open "Add a browser" that change nothing of what is kept here. They stand
  // beside all others: they wait for none, hold none back and count as no change, and what comes with
  // the answer about remote access is left out. Null when no answer came.
  async function aside<K extends "enrol_show" | "enrol_cancel">(wanted: RemoteAsk<K>): Promise<RemoteAnswer<K> | null> {
    const answer = await send(wanted), told = answer?.status === 200 ? fields(fields(answer.body)?.answer) : null;
    return typeof told?.ok === "boolean" ? told as RemoteAnswer<K> : null;
  }

  function begin() {
    void read();
    if (watch) return watch(() => { turn++; void read(); });
    const again = () => { if (document.visibilityState === "visible" && state.status !== "absent") void read(); };
    const timer = setInterval(again, lookAgainMs);
    document.addEventListener("visibilitychange", again);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", again); };
  }
  return {
    state: () => state,
    subscribe(call: () => void) {
      listeners.add(call);
      if (listeners.size === 1) stop = begin();
      return () => { listeners.delete(call); if (!listeners.size) stop(); };
    },
    read, ask, aside
  };
}
export type RemoteStore = ReturnType<typeof createRemoteAccess>;

const stores = new WeakMap<WorkspaceSource, RemoteStore>();
// Null in a remote browser, and where the service reports no remote access.
export function remoteStoreOf(source: WorkspaceSource, view: WorkspaceView): RemoteStore | null {
  if (view.remote || !(view.remoteView || view.remoteMinutes)) return null;
  const preview = isPreview(source) ? source : null;
  const send = preview?.remoteAccess ?? (isLive(source) && !source.remote ? source.remoteAccess : undefined);
  if (!send) return null;
  let store = stores.get(source);
  if (!store) stores.set(source, store = createRemoteAccess(send, preview?.remoteSituations?.watch));
  return store;
}

const none: RemoteState = { now: null, status: "absent", busy: null, mayOpen: false };
const nobody = () => () => {};
export function useRemoteAccess() {
  const { source, view } = useWorkspace(), store = remoteStoreOf(source, view);
  const state = useSyncExternalStore(store?.subscribe ?? nobody, store?.state ?? (() => none));
  return store && { ...state, ask: store.ask, aside: store.aside, read: store.read, latest: () => store.state().now };
}

// With either of these there is no link, whatever the mode says, and none comes by itself. So no
// browser gets in, and none can be added.
export const hasNoLink = ({ link }: Pick<Known, "link">) => link === "bad_address" || link === "broken";
// Whether "Add a browser" can do anything now. A link made without a connection would lead nowhere
// until there is one, and its time would run out. How many there can be is not looked at here.
export const canAddBrowser = (now: Pick<Known, "open" | "link">) => now.open && now.link === "connected";
export const badAddress = "The stored addresses cannot be used, so there is no connection.";
export const otherAddress = `${badAddress} Enter other ones with “Change addresses”.`;

export type RemoteProblem = { key: string; text: string };
const still = (what: string) => `The credential store still has ${what}.`;
const oldKeys: Record<OldRemoteEntry, string> = {
  access: still("the old key of a revoke"), browser: still("the key of a removed browser"),
  password: still("the key of an old password"), service: still("old keys of this service")
};
// What the operator has to hear of on every page. What is only being deleted is no problem. They
// stand in one row, and only damage always comes first, so no other may begin with "It" or "Its".
export const remoteProblems = (now: Known): RemoteProblem[] => [
  ...now.damaged === "numbers" ? [{ key: "damaged:numbers", text: "Its stored numbers are damaged, so remote access stays closed." }] : [],
  ...now.damaged === "rows" ? [{ key: "damaged:rows", text: "The stored entry of a browser is damaged, so remote access stays closed." }] : [],
  ...now.unsaved ? [{ key: "unsaved", text: now.folderSyncs ? "Something is not saved yet. A restart could undo it."
    : "Something is not saved for sure, because the folder of the service does not confirm it. A power cut could undo it." }] : [],
  ...now.undeleted.map(kind => ({ key: `undeleted:${kind}`, text: oldKeys[kind] })),
  ...now.link === "refused" ? [{ key: "link", text: "The relay does not know this computer yet." }] : [],
  // Over damage nobody can change the addresses, and what is said about the damage leads on.
  ...now.link === "bad_address" && !now.damaged ? [{ key: "link:address", text: otherAddress }] : [],
  ...now.link === "broken" ? [{ key: "link:broken", text: "The connection has stopped because of a fault. Start AgentRelay again." }] : []
];
