import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode
} from "react";
import {
  capability, readsAsOperator, scenarios, sections, variations,
  type Capability, type Connection, type Intent, type IntentBody, type IntentKind, type Outcome,
  type Scenario, type Section, type Variation, type WorkspaceSource, type WorkspaceView, type PastName
} from "../contracts";
import { elsewhere } from "./elsewhere";
import { clock } from "./format";
import { operatorAt } from "./own";
import { plainText, readable, readableOutcome } from "./plain-text";
import { settleDrafts } from "./role-prompt-drafts";
import { isPreview, type PreviewSource } from "./preview";

export type Selection = {
  agent: string | null; task: string | null; approval: string | null;
  machine: string | null; message: string | null;
  // A transfer that asks. It stands in the same inbox as an approval, so only one of the two is chosen.
  question: string | null;
  // A transfer on the page Files, as keyOf() names it.
  transfer: string | null;
  // The part of the page Files that somebody goes to. The page takes it once and clears it.
  filesPart: "received" | null;
};
export type TaskFilters = {
  search: string; agent: string; repository: string; machine: string;
  milestone: string; priority: string; layout: "board" | "table";
};
export type Notice = {
  id: string; tone: "ok" | "danger" | "unknown"; title: string; text: string;
  // Present when no answer arrived. Retry reuses the same operation.
  intent?: Intent;
  // How often it was tried again without a settled answer, and the same in words.
  tries?: number;
  again?: string;
};

export type Settled = Exclude<Outcome, { status: "unknown" }>;
const settledKept = 50;

export type Workspace = {
  view: WorkspaceView;
  connection: Connection;
  // When the last view arrived, by its own clock. view.now goes on between
  // views, also while disconnected or after a sleep, so it never says how old
  // the data is. Null before the first moment online.
  currentAt: number | null;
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
  // Changes section and optionally selects something there.
  go(section: Section, selection?: Partial<Selection>): void;
  selection: Selection;
  select(selection: Partial<Selection>): void;
  filters: TaskFilters;
  setFilters(next: Partial<TaskFilters>): void;
  clearFilters(): void;
  drafts: Record<string, unknown>;
  setDraft(key: string, value: unknown): void;
  // always: the service takes this one also while its kind is unavailable. Only
  // a missing connection stops it then.
  can(kind: IntentKind, always?: boolean): Capability;
  // Adds the operation identity. Never throws. Problems also become notices.
  submit(body: IntentBody): Promise<Outcome>;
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

const Context = createContext<Workspace | null>(null);
const nothing: Selection = { agent: null, task: null, approval: null, machine: null, message: null, question: null, transfer: null, filesPart: null };
const choose = (old: Selection, next: Partial<Selection>): Selection => ({ ...old,
  ...typeof next.approval === "string" && { question: null }, ...typeof next.question === "string" && { approval: null }, ...typeof next.transfer === "string" && { filesPart: null }, ...next });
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

const slug = (text: string) => text.toLowerCase().replaceAll(" ", "-");
export function readHash(hash: string) {
  const [variation, section, scenario] = hash.replace(/^#\/?/, "").split("/");
  return {
    variation: variations.find(item => item === variation?.toUpperCase()) ?? "A",
    section: sections.find(item => slug(item) === section) ?? "Overview",
    scenario: scenarios.find(item => slug(item) === scenario) ?? null
  };
}
export function writeHash(variation: Variation, section: Section, scenario: Scenario | null) {
  return "#/" + [variation, slug(section), ...scenario ? [slug(scenario)] : []].join("/");
}

// A session from before the rule for names can still have one that reads like him.
// And a name can hold the words that mark one that left.
const agentName = (name: string | undefined) => name !== undefined && (readsAsOperator(name) || /no longer listed/i.test(name)) ? `Agent “${name}”` : name;

// One that left the list. It says so, because another chat can have the same name now.
function pastName(view: WorkspaceView, learned: PastName[], id: string | null, withPlace = false) {
  const of = (item: PastName) => item.id === id, past = view.past?.find(of) ?? learned.find(of);
  const place = withPlace && past?.machine && view.machines.find(item => item.id === past.machine)?.name;
  return past && `${agentName(past.name)}${place ? ` on ${place}` : ""} (no longer listed)`;
}

export function WorkspaceProvider({ source, view, connection, children }: {
  source: WorkspaceSource; view: WorkspaceView; connection: Connection; children: ReactNode;
}) {
  const preview = isPreview(source) ? source : null;
  const [place, setPlace] = useState(() => readHash(location.hash));
  const [selection, setSelection] = useState(nothing);
  const [filters, updateFilters] = useState(noFilters);
  const [drafts, updateDrafts] = useState<Record<string, unknown>>({});
  const [notices, setNotices] = useState<Notice[]>([]);
  const [settled, setSettled] = useState<[string, Settled][]>([]);
  const [busy, setBusy] = useState(0);
  const [learned, setLearned] = useState<PastName[]>([]);
  const scenario = preview?.scenario ?? null;
  // Late answers from before a reset belong to a workspace that is gone.
  const generation = useRef(0);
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
    const next = writeHash(place.variation, place.section, scenario);
    if (location.hash !== next) history.replaceState(null, "", next);
  }, [place, scenario]);
  // A link that disappears with its section must not drop the keyboard user.
  const entered = useRef(place.section);
  useEffect(() => {
    if (entered.current === place.section) return;
    entered.current = place.section;
    if (document.activeElement === document.body) document.getElementById("content")?.focus();
  }, [place.section]);
  // A new seed is a different workspace. Keep only where the operator is.
  const restart = useCallback((run: (source: PreviewSource) => void) => {
    if (!preview) return;
    generation.current++;
    setSelection(nothing);
    updateDrafts({});
    updateFilters(noFilters);
    setNotices([]);
    setSettled([]);
    setLearned([]);
    run(preview);
  }, [preview]);

  useEffect(() => {
    const follow = () => {
      const next = readHash(location.hash);
      setPlace(next);
      if (next.scenario && next.scenario !== preview?.scenario) {
        const wanted = next.scenario;
        restart(source => source.load(wanted));
      }
    };
    addEventListener("hashchange", follow);
    return () => removeEventListener("hashchange", follow);
  }, [preview, restart]);

  const send = useCallback(async (intent: Intent): Promise<Outcome> => {
    const started = generation.current;
    setBusy(count => count + 1);
    let outcome: Outcome;
    try {
      outcome = readableOutcome(await source.submit(intent));
    } catch {
      outcome = { status: "unknown", message: "The service did not answer." };
    }
    setBusy(count => count - 1);
    if (started !== generation.current) return outcome;
    if (outcome.status === "confirmed") updateDrafts(all => settleDrafts(all, intent));
    if (outcome.status !== "unknown") {
      const answer = outcome;
      setSettled(all => [[intent.operationId, answer] as [string, Settled],
        ...all.filter(([id]) => id !== intent.operationId)].slice(0, settledKept));
    }
    const notice: Notice = outcome.status === "confirmed"
      ? { id: intent.operationId, tone: "ok", title: "Confirmed", text: outcome.summary }
      : outcome.status === "denied"
        ? { id: intent.operationId, tone: "danger", title: "Not done", text: outcome.message }
        : { id: intent.operationId, tone: "unknown", title: "No answer. It may have happened.",
            text: outcome.message, intent };
    // Never drop an unresolved one. It holds the only safe way to retry.
    // The answer to a retry has the same operation and takes the place of its notice.
    setNotices(all => {
      const before = all.find(item => item.id === notice.id);
      const tries = (before?.tries ?? 0) + 1;
      // The same words again would tell nobody that anything happened. What the
      // service says stays: it can know that the action was done, or what to check.
      const again = `Tried again${tries > 1 ? ` ${tries} times, last` : ""} at ${clock(latest.current.now)}.`;
      const now = before?.intent && notice.intent
        ? { ...notice, tries, again, text: `${again} ${notice.text.trim() || "Still no answer."}` } : notice;
      return [...before ? [] : [now], ...all.flatMap(item =>
        item === before ? [now] : item.tone === "ok" ? [] : [item])
      ].filter((item, index) => index < 5 || item.intent || item === now);
    });
    return outcome;
  }, [source]);

  const tell = useCallback((title: string, text: string) =>
    setNotices(all => [{ id: crypto.randomUUID(), tone: "danger", title, text }, ...all]), []);
  const learnNames = useCallback((names: PastName[]) => setLearned(old => {
    const news = names.filter(({ id, name }) => !old.some(item => item.id === id && item.name === name));
    return news.length ? [...news, ...old.filter(item => !news.some(({ id }) => id === item.id))] : old;
  }), []);
  const dismiss = useCallback((id: string) => setNotices(all => all.filter(item => item.id !== id)), []);
  const value = useMemo<Workspace>(() => ({
    view: shown, connection, currentAt, asOf, source, preview, scenario, selection, filters, drafts, notices, busy, dismiss, tell, learnNames,
    outcomeOf: id => settled.find(([known]) => known === id)?.[1],
    variation: place.variation, section: place.section,
    loadScenario: next => restart(target => target.load(next)),
    reset: () => restart(target => target.reset()),
    setVariation: variation => setPlace(old => ({ ...old, variation })),
    go: (section, next) => {
      setPlace(old => ({ ...old, section }));
      if (next) setSelection(old => choose(old, next));
    },
    select: next => setSelection(old => choose(old, next)),
    setFilters: next => updateFilters(old => ({ ...old, ...next })),
    clearFilters: () => updateFilters(old => ({ ...noFilters, layout: old.layout })),
    setDraft: (key, item) => updateDrafts(old => {
      const { [key]: _, ...rest } = old;
      return item === undefined ? rest : { ...rest, [key]: item };
    }),
    can: (kind, always) => connection.state === "online" ? always ? { available: true } : capability(shown, kind)
      : { available: false, reason: "Not connected to the workspace service. Nothing can be confirmed." },
    submit: body => send({
      ...body, operationId: crypto.randomUUID(), expectedVersion: latest.current.version
    }),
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
  }), [view, shown, connection, currentAt, asOf, source, preview, scenario, selection, filters, drafts, notices, settled, busy, learned, place, send, restart, dismiss, tell, learnNames]);
  return <Context value={value}>{children}</Context>;
}
