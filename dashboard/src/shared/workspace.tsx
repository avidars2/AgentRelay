import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode
} from "react";
import {
  capability, readsAsOperator, scenarios, sections, variations,
  type Capability, type Connection, type Intent, type IntentBody, type IntentKind, type Outcome,
  type Scenario, type Section, type Variation, type WorkspaceSource, type WorkspaceView, type PastName
} from "../contracts";
import { createActions, type Actions, type Notice, type Settled } from "./actions";
import { coverOf } from "./cover";
import { elsewhere } from "./elsewhere";
import { inOwnWords, isUpdating, mayFromAfar, onlyTakes, waitForAccount, waitForView, type May } from "./from-afar";
import { operatorAt } from "./own";
import { plainText, readable } from "./plain-text";
import { settleDrafts } from "./role-prompt-drafts";
import { isPreview, type PreviewSource } from "./preview";
import { pageOf } from "./remote-page";
import { proverOf, type Method, type Prepared, type Touched, type Unready } from "./proof";

export type Selection = {
  agent: string | null; task: string | null; approval: string | null;
  machine: string | null; message: string | null;
};
export type TaskFilters = {
  search: string; agent: string; repository: string; machine: string;
  milestone: string; priority: string; layout: "board" | "table";
};
export type { Notice, Settled };
// A request for a proof, and the action with its identity that it is for.
export type Ready = Omit<Prepared, "touch"> & { intent: Intent; touch(password?: string): Promise<Touched> };

export type Workspace = {
  view: WorkspaceView;
  connection: Connection;
  // When the last view arrived, by its own clock. view.now goes on between
  // views, also while disconnected or after a sleep, so it never says how old
  // the data is. Null before the first moment online.
  currentAt: number | null;
  // The machine has said on this connection that he is signed in. Without a remote page always so.
  signedIn: boolean;
  // Up to when this view tells what happened: now while online, else currentAt.
  asOf: number;
  source: WorkspaceSource;
  // Null in live mode.
  preview: PreviewSource | null;
  loadScenario(scenario: Scenario): void;
  reset(): void;
  scenario: Scenario | null;
  variation: Variation;
  setVariation(next: Variation): void;
  section: Section;
  // The view "Needs you" instead of a section. Only ever true for a remote browser.
  compact: boolean;
  openCompact(): void;
  // Changes section and optionally selects something there. It leaves the view "Needs you".
  go(section: Section, selection?: Partial<Selection>): void;
  selection: Selection;
  select(selection: Partial<Selection>): void;
  filters: TaskFilters;
  setFilters(next: Partial<TaskFilters>): void;
  clearFilters(): void;
  drafts: Record<string, unknown>;
  setDraft(key: string, value: unknown): void;
  // always: the service takes this one also while its kind is unavailable. Only
  // a missing connection stops it then. body: the action itself, for one that a remote page also takes
  // while its view is old. Without it the kind waits for the view of now.
  can(kind: IntentKind, always?: boolean, body?: IntentBody | null): Capability;
  // The same for one action, with what a remote browser needs for it. seen: the view that
  // the operator decides by, when that is not the newest one.
  may(body: IntentBody, options?: { always?: boolean | undefined; seen?: WorkspaceView }): May;
  // Adds the operation identity. Never throws. Problems also become notices.
  submit(body: IntentBody): Promise<Outcome>;
  // From a remote browser, for an action that needs a proof. It gets its identity here, before anything
  // is pressed. One that has it already keeps it: only the retry of a lost answer. version: of the
  // view that the operator reads. Never throws.
  prepare(action: IntentBody | Intent, version: number): Promise<Ready | Unready>;
  // The same action without a touch, while the last proof counts for it, see shared/cover.ts. policyVersion:
  // of the view that the operator reads. Never throws.
  sendCovered(action: IntentBody | Intent, seen: Pick<WorkspaceView, "version" | "policyVersion">): Promise<Touched>;
  // How this browser proves who is there, or null when that is not known now.
  proofMethod(): Method | null;
  // The newest view, also inside something that waited. For actions that follow each other.
  latest(): WorkspaceView;
  retry(notice: Notice): Promise<Outcome>;
  // A notice about something that is no answer to one action.
  tell(title: string, text: string): void;
  busy: number;
  notices: Notice[];
  dismiss(id: string): void;
  // The settled answer to an operation, also after its notice is gone. Undefined
  // while it is waiting or unknown. The newest ones are kept.
  outcomeOf(operationId: string): Settled | undefined;
  nameOf(id: string | null): string;
  // The names that came with a page of history, for chats that the view does not name.
  learnNames(names: PastName[]): void;
  // The same for the owner of a task, with its computer when that is another one.
  ownerOf(id: string | null): string;
};

const unwatched = () => () => {};
const Context = createContext<Workspace | null>(null);
const nothing: Selection = { agent: null, task: null, approval: null, machine: null, message: null };
const noFilters: TaskFilters = {
  search: "", agent: "", repository: "", machine: "", milestone: "", priority: "", layout: "board"
};

export function useWorkspace() {
  const value = useContext(Context);
  if (!value) throw Error("Workspace required");
  return value;
}

// Text survives switching design, section or selection. Reset clears it.
export function useDraft<T>(key: string, initial: T) {
  const { drafts, setDraft } = useWorkspace();
  const value = (key in drafts ? drafts[key] : initial) as T;
  return [value, (next: T | undefined) => setDraft(key, next)] as const;
}

// One that has its identity keeps it.
const identified = (action: IntentBody | Intent, version: number): Intent => "operationId" in action ? action
  : { ...action, operationId: crypto.randomUUID(), expectedVersion: version };
const slug = (text: string) => text.toLowerCase().replaceAll(" ", "-");
export function readHash(hash: string) {
  const [variation, section, scenario] = hash.replace(/^#\/?/, "").split("/");
  return {
    variation: variations.find(item => item === variation?.toUpperCase()) ?? "A",
    section: sections.find(item => slug(item) === section) ?? "Overview",
    scenario: scenarios.find(item => slug(item) === scenario) ?? null
  };
}
export function writeHash(variation: Variation, section: Section, scenario: Scenario | null, compact = false) {
  return "#/" + [variation, compact ? compactName : slug(section), ...scenario ? [slug(scenario)] : []].join("/");
}
const compactName = "needs-you";
// remote: the view "Needs you" is only for a remote browser. At the machine its address opens the Overview.
const placeOf = (hash: string, remote: boolean) => {
  const { variation, section } = readHash(hash);
  return { variation, section, compact: remote && pageIn(hash) === compactName };
};
const pageIn = (hash: string) => hash.replace(/^#\/?/, "").split("/")[1];
// A remote browser with a narrow window starts in the view "Needs you", unless its address names a page. Only
// here: a window that gets wider or narrower later, and an address that is typed in then, change nothing by it.
const startOf = (hash: string, remote: boolean) => {
  const place = placeOf(hash, remote), named = pageIn(hash);
  return remote && isNarrow() && !sections.some(item => slug(item) === named) ? { ...place, compact: true } : place;
};
// The same width as in styles/narrow.css.
const isNarrow = () => innerWidth <= 768;
const watchWidth = (call: () => void) => {
  addEventListener("resize", call);
  return () => removeEventListener("resize", call);
};
export const useNarrow = () => useSyncExternalStore(watchWidth, isNarrow);

// A session from before the rule for names can still have one that reads like him.
// And a name can hold the words that mark one that left.
const agentName = (name: string | undefined) => name !== undefined && (readsAsOperator(name) || /no longer listed/i.test(name)) ? `Agent “${name}”` : name;

// One that left the list. It says so, because another chat can have the same name now.
function pastName(view: WorkspaceView, learned: PastName[], id: string | null, withPlace = false) {
  const of = (item: PastName) => item.id === id, past = view.past?.find(of) ?? learned.find(of);
  const place = withPlace && past?.machine && view.machines.find(item => item.id === past.machine)?.name;
  return past && `${agentName(past.name)}${place ? ` on ${place}` : ""} (no longer listed)`;
}

export function WorkspaceProvider({ source, view, connection, actions: given, children }: {
  source: WorkspaceSource; view: WorkspaceView; connection: Connection; children: ReactNode;
  // From whoever keeps them longer than this view. Without it they end with it.
  actions?: Actions;
}) {
  const preview = isPreview(source) ? source : null;
  const [place, setPlace] = useState(() => startOf(location.hash, !!view.remote));
  // Only the preview changes from one to the other while the page is open.
  if (place.compact && !view.remote) setPlace({ ...place, compact: false });
  const [selection, setSelection] = useState(nothing);
  const [filters, updateFilters] = useState(noFilters);
  const [drafts, updateDrafts] = useState<Record<string, unknown>>({});
  const [own] = useState(createActions);
  const actions = given ?? own;
  const { notices, settled, busy } = useSyncExternalStore(actions.subscribe, actions.state);
  const page = pageOf(source), signedIn = useSyncExternalStore(page?.watch ?? unwatched, () => page?.stops().freeze ?? true);
  const [learned, setLearned] = useState<PastName[]>([]);
  const scenario = preview?.scenario ?? null;
  // What every section, dialog and notice shows. nameOf reads the names as they were given.
  const shown = useMemo(() => readable(view), [view]);
  const latest = useRef(shown);
  latest.current = shown;
  // A tick of the clock changes only `now`. A view that arrived has another
  // version, or at least other rows. See live/clock.ts.
  const arrival = useRef({ view, at: view.now });
  if (arrival.current.view.version !== view.version || arrival.current.view.tasks !== view.tasks) arrival.current = { view, at: view.now };
  const online = connection.state === "online";
  const seen = useRef<number>(null);
  if (online) seen.current = arrival.current.at;
  const currentAt = seen.current;
  const asOf = online ? view.now : currentAt ?? view.now;

  useEffect(() => {
    const next = writeHash(place.variation, place.section, scenario, place.compact);
    if (location.hash !== next) history.replaceState(null, "", next);
  }, [place, scenario]);
  // A link that disappears with its section must not drop the keyboard user.
  const at = place.compact ? compactName : place.section, entered = useRef(at);
  useEffect(() => {
    if (entered.current === at) return;
    entered.current = at;
    if (document.activeElement === document.body) document.getElementById("content")?.focus();
  }, [at]);
  // A new seed is a different workspace. Keep only where the operator is.
  const restart = useCallback((run: (source: PreviewSource) => void) => {
    if (!preview) return;
    setSelection(nothing);
    updateDrafts({});
    updateFilters(noFilters);
    actions.clear();
    setLearned([]);
    run(preview);
  }, [preview, actions]);

  useEffect(() => {
    const follow = () => {
      const wanted = readHash(location.hash).scenario;
      setPlace(placeOf(location.hash, !!latest.current.remote));
      if (wanted && wanted !== preview?.scenario) {
        restart(source => source.load(wanted));
      }
    };
    addEventListener("hashchange", follow);
    return () => removeEventListener("hashchange", follow);
  }, [preview, restart]);

  const send = useCallback((intent: Intent): Promise<Outcome> => actions.send(
    { submit: async asked => inOwnWords(await source.submit(asked), proverOf(source)?.method() ?? null) }, intent, () => latest.current.now,
    () => updateDrafts(all => settleDrafts(all, intent))), [source, actions]);
  const prepare = useCallback(async (action: IntentBody | Intent, version: number): Promise<Ready | Unready> => {
    const prover = proverOf(source);
    if (!prover) return { refused: "This page cannot ask for a proof. Do this at the machine." };
    const intent = identified(action, version);
    try {
      const answer = await prover.prepare(intent);
      if ("refused" in answer) return { refused: plainText(answer.refused) };
      return {
        intent, method: answer.method, ...answer.minutes !== undefined && { minutes: answer.minutes }, forMs: answer.forMs, stands: () => answer.stands(), drop: () => answer.drop(),
        touch: password => actions.prove(() => answer.touch(password), intent, () => latest.current.now,
          () => updateDrafts(all => settleDrafts(all, intent)))
      };
    } catch {
      return { refused: "The service did not answer. Nothing was sent." };
    }
  }, [source, actions]);
  const sendCovered = useCallback((action: IntentBody | Intent, seen: Pick<WorkspaceView, "version" | "policyVersion">): Promise<Touched> => {
    const cover = coverOf(source), intent = identified(action, seen.version);
    return actions.prove(async () => cover ? cover.send(intent, seen.policyVersion) : { status: "untouched", message: "This action needs a touch of its own now." },
      intent, () => latest.current.now, () => updateDrafts(all => settleDrafts(all, intent)));
  }, [source, actions]);
  const can = useCallback((kind: IntentKind, always?: boolean, body?: IntentBody | null): Capability => connection.state === "online" || (isUpdating(shown, connection) && signedIn && body && onlyTakes(body))
    ? always ? { available: true } : capability(shown, kind)
    : { available: false, reason: isUpdating(shown, connection) ? signedIn ? waitForView : waitForAccount : "Not connected to the workspace service. Nothing can be confirmed." }, [connection, shown, signedIn]);
  const learnNames = useCallback((names: PastName[]) => setLearned(old => {
    const news = names.filter(({ id, name }) => !old.some(item => item.id === id && item.name === name));
    return news.length ? [...news, ...old.filter(item => !news.some(({ id }) => id === item.id))] : old;
  }), []);
  const value = useMemo<Workspace>(() => ({
    view: shown, connection, signedIn, currentAt, asOf, source, preview, scenario, selection, filters, drafts, notices, busy, dismiss: actions.dismiss, tell: actions.tell, learnNames,
    outcomeOf: id => settled.find(([known]) => known === id)?.[1],
    variation: place.variation, section: place.section, compact: place.compact,
    openCompact: () => setPlace(old => ({ ...old, section: "Overview", compact: true })),
    loadScenario: next => restart(target => target.load(next)),
    reset: () => restart(target => target.reset()),
    setVariation: variation => setPlace(old => ({ ...old, variation })),
    go: (section, next) => {
      setPlace(old => ({ ...old, section, compact: false }));
      if (next) setSelection(old => ({ ...old, ...next }));
    },
    select: next => setSelection(old => ({ ...old, ...next })),
    setFilters: next => updateFilters(old => ({ ...old, ...next })),
    clearFilters: () => updateFilters(old => ({ ...noFilters, layout: old.layout })),
    setDraft: (key, item) => updateDrafts(old => {
      const { [key]: _, ...rest } = old;
      return item === undefined ? rest : { ...rest, [key]: item };
    }),
    can,
    may: (body, { always, seen = shown } = {}) => mayFromAfar(can(body.kind, always, body), body, seen, shown.now),
    submit: body => send({
      ...body, operationId: crypto.randomUUID(), expectedVersion: latest.current.version
    }),
    prepare, sendCovered, proofMethod: () => proverOf(source)?.method() ?? null,
    latest: () => latest.current,
    retry: notice => notice.intent ? send(notice.intent)
      : Promise.resolve({ status: "unknown", message: "Nothing to retry." }),
    ownerOf: id => {
      const agent = view.agents.find(item => item.id === id);
      const place = agent ? elsewhere(view, agent) : null;
      return plainText((agentName(agent?.name) ?? pastName(view, learned, id, true) ?? id ?? "Nobody") + (place === null ? "" : ` on ${place}`));
    },
    nameOf: id => id === null ? "Nobody" : id === "operator" ? "You"
      : id === "service" ? "Service"
      // Himself, at another computer of his.
      : plainText(operatorAt(id) !== null ? `You, on ${view.machines.find(item => item.id === operatorAt(id))?.name ?? "another computer"}`
      : agentName(view.agents.find(item => item.id === id)?.name)
        ?? view.machines.find(item => item.id === id)?.name ?? pastName(view, learned, id) ?? id)
  }), [view, shown, connection, signedIn, currentAt, asOf, source, preview, scenario, selection, filters, drafts, notices, settled, busy, learned, learnNames, place, send, prepare, sendCovered, restart, actions, can]);
  return <Context value={value}>{children}</Context>;
}
