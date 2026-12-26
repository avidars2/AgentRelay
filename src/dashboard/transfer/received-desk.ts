// The received folder for the page of this computer: what the last test and the last look showed,
// and what the operator can do with it. received.ts does the work. The view reads no disk, and
// before the first action of the operator nothing here touches the disk at all.
import { randomUUID } from "node:crypto";
import type { DenialCode, ReceivedLook, ReceivedView } from "../../../dashboard/src/contracts.js";
import { receivedRefusal, receivedRefusals, type ReceivedRefusal, type ReceivedState } from "../../../dashboard/src/shared/received.js";
import { shownPath, type TransferRow } from "../../../dashboard/src/shared/transfer.js";
import type { TransferKey } from "../../../dashboard/src/shared/transfer-record.js";
import type { Denied } from "./desk.js";
import { downloadsBelow, standardPlace } from "./place.js";
import type { Places } from "./places.js";
import { passedOnWindows } from "./reader.js";
import type { Received } from "./received.js";

// answer: how long an action waits for the folder. An action has 10 seconds, and macOS can hold the
// folder with a question on the screen for much longer. weigh: how long all finished transfers are
// weighed, and how many of them. look: how long a look at a new folder is good for.
export const receivedDeskLimits = { answer: 8_000, weigh: 10_000, weighed: 200, look: 600_000, unnamed: 50 };
export const asksOnScreen = "macOS may be asking on this screen. Answer it, then switch it on again.";
const deny = (code: DenialCode, words: string): Denied => ({ code, words });

export type ReceivedDeskOptions = {
  received: Received; places: Pick<Places, "system" | "home">; clock: () => number; limits?: Partial<typeof receivedDeskLimits>;
  // The list of a transfer as it was accepted. Null: it is not kept any more.
  accepted(key: TransferKey): TransferRow[] | null;
  // Something that the page shows is another one now.
  changed(): void;
};
type State = Omit<ReceivedState, "path" | "reserve">;
const nothing: State = { state: "off", problem: receivedRefusal("off"), near: [], cloud: false, free: null };

export function createReceivedDesk({ received, places: { system, home }, clock, limits, accepted, changed }: ReceivedDeskOptions) {
  const most = { ...receivedDeskLimits, ...limits };
  const cannot = system === "win32" && !passedOnWindows;
  let last: { path: string; state: State } | null = null, testedAt: number | null = null, testing = 0, closed = false;
  let holds: ReceivedView["holds"] = null, strange: string[] = [], look: ReceivedLook | null = null;

  const chosen = () => received.setting().path;
  // Only a text. Windows says where Downloads is, and is asked once receiving works there.
  const proposed = (path = chosen()) => path !== null || system === "win32" ? null : standardPlace(downloadsBelow(home), system);
  const told = () => { if (!closed) changed(); };

  // Whether the work is over in time. Without an answer it is stopped, when it can be.
  const late = Symbol("late");
  async function inTime<T>(work: Promise<T>, stop?: AbortController, end = Date.now() + most.answer): Promise<T | typeof late> {
    let timer: NodeJS.Timeout | undefined;
    const over = new Promise<typeof late>(done => { timer = setTimeout(() => { stop?.abort(); done(late); }, Math.max(0, end - Date.now())); });
    // Its end is of no interest any more when it was too late.
    work.catch(() => {});
    try { return await Promise.race([work, over]); } finally { clearTimeout(timer); }
  }
  const words = ({ code, words }: ReceivedRefusal): Denied => deny(code === "running" || code === "unnamed" ? "conflict" : code === "changed" ? "stale" : code === "unknown" ? "unknown_target" : "unavailable", words);
  // stopped: only this file stops a look or a test, and only because of the time.
  const slow = ({ code }: ReceivedRefusal) => code === "slow" || code === "stopped";
  const noAnswer = (again: string) => deny("unavailable", system === "darwin" ? again : "The folder did not answer in time. Try again later.");

  // Tests the chosen folder. The answer of a place that is not the chosen one any more counts for nothing.
  async function test(signal?: AbortSignal): Promise<ReceivedState | null> {
    if (chosen() === null) return null;
    testing++;
    told();
    try {
      const { path, reserve, ...state } = await received.check(signal);
      if (closed || path === null || path !== chosen()) return null;
      const held = state.problem?.code === "stopped";
      last = { path, state: held ? { ...state, state: "waiting", problem: receivedRefusal("slow") } : state };
      testedAt = clock();
      return { path, reserve, ...last.state };
    } finally { testing--; told(); }
  }
  // What lies there: parts that no record knows go, and what stays is weighed.
  async function tidy() {
    const path = chosen(), clean = await received.clean();
    if (closed || !clean.ok || path !== chosen()) return;
    strange = clean.strange.map(name => shownPath(name).slice(0, 512));
    const weight = await received.weighAll(most.weighed, most.weigh);
    if (closed || path !== chosen()) return;
    if (weight.ok) { const { ok: _, ...all } = weight; holds = all.transfers ? all : null; }
    told();
  }
  const follow = (state: ReceivedState | null) => { if (state?.state === "ready" || state?.state === "space") void tidy().catch(() => { /* The next test looks again. */ }); };
  // A test and then a look at what lies there. For the start, and after something changed.
  const refresh = async () => { follow(await test().catch(() => null)); };

  // Makes and tests a new place. It is stored only when that worked in time.
  async function choose(path: string, filled: boolean, end = Date.now() + most.answer): Promise<Denied | null> {
    const stop = new AbortController(), said = await inTime(received.choose(path, filled, { signal: stop.signal, behind: true }), stop, end);
    if (said === late || !said.ok && slow(said)) return noAnswer(asksOnScreen);
    if (!said.ok) return words(said);
    look = null;
    holds = null;
    strange = [];
    void refresh();
    return null;
  }

  const actions = {
    refresh,
    // The folder that the page shows: the chosen one, or the one that would be made.
    shown: () => chosen() ?? proposed(),
    // Whether the shown folder can be used. Without a chosen one it is made now. Null: yes.
    async ready(path: string): Promise<Denied | null> {
      if (chosen() === null) return choose(path, false);
      const stop = new AbortController(), said = await inTime(test(stop.signal), stop);
      if (said === late) return noAnswer(asksOnScreen);
      if (!said) return deny("stale", "The received folder changed meanwhile. Look at it and decide again.");
      if (said.problem && slow(said.problem)) return noAnswer(asksOnScreen);
      follow(said);
      // Too little space stops each transfer on its own, and he can make room later.
      return said.state === "ready" || said.state === "space" ? null : words(said.problem!);
    },
    async look(path: string): Promise<Denied | (() => void)> {
      const stop = new AbortController(), found = await inTime(received.look(path, stop.signal), stop);
      if (found === late || !found.ok && slow(found)) return noAnswer("macOS may be asking on this screen. Answer it, then look again.");
      if (!found.ok) return words(found);
      const { real, there, filled, cloud, near } = found;
      if (shownPath(real) !== real || real.length > 1_024) return deny("invalid", "The real path of this folder is too long, or has characters that cannot be seen or that look like a slash. Choose another one.");
      return () => { look = { id: randomUUID(), given: shownPath(path), path: real, there, filled, cloud, near, at: clock() }; };
    },
    // The second step of a move. What arrived stays in the old folder.
    async choose(lookId: string, path: string, filled: boolean, endRunning: boolean): Promise<Denied | null> {
      if (look?.id !== lookId || clock() - look.at > most.look) return deny("stale", "This look at the folder is too old. Look at the folder again.");
      if (look.path !== path) return deny("stale", "This path leads to another place than the one that you saw. Look at it again.");
      const end = Date.now() + most.answer, open = path === chosen() ? [] : received.parts().filter(({ state }) => state === "open");
      if (open.length && !endRunning) return words(receivedRefusal("running"));
      for (const { id } of open) {
        const ended = await inTime(received.drop(id), undefined, end);
        if (ended === late) return noAnswer("macOS may be asking on this screen. Answer it, then choose the folder again.");
        if (!ended.ok && ended.code !== "unknown") return words(ended);
      }
      return choose(path, filled, end);
    },
    // What became of the test, in a sentence. Null: it still runs.
    async check(): Promise<Denied | { words: string } | null> {
      if (chosen() === null) return deny("unavailable", receivedRefusals.off);
      const work = test().then(state => { follow(state); return state; }), said = await inTime(work);
      return said === late ? null : { words: said?.problem ? `The received folder was tested. ${said.problem.words}` : "The received folder was tested. It works." };
    },
    setReserve(bytes: number): Denied | null {
      const said = received.setReserve(bytes);
      return said.ok ? null : deny("invalid", said.words);
    },
    // Tries the final name again. true: it has it. false: it still works on that, which can take minutes.
    async name(partId: string): Promise<Denied | boolean> {
      const part = received.unnamed().find(({ id }) => id === partId);
      if (!part) return deny("unknown_target", "This transfer does not wait for a name any more.");
      const rows = accepted({ machine: part.machine, id: part.transfer });
      if (!rows) return deny("unavailable", "The list of its files is not kept any more, so nothing can be compared with it. It can only be deleted.");
      const work = received.finish(partId, rows).finally(() => { void refresh(); }), said = await inTime(work);
      return said === late ? false : said.ok || words(said);
    },
    // Deletes it. true: all is gone. false: it still deletes.
    async remove(partId: string): Promise<Denied | boolean> {
      if (!received.unnamed().some(({ id }) => id === partId)) return deny("unknown_target", "This transfer does not wait for a name any more.");
      const work = received.drop(partId).finally(() => { void refresh(); }), said = await inTime(work);
      return said === late ? false : said.ok || words(said);
    }
  };
  return {
    actions,
    // At the start of the service. Without a chosen folder nothing is looked at.
    open: refresh,
    view(): ReceivedView {
      const { path, reserve, unnamed } = received.shown();
      const state: State = cannot ? { ...nothing, state: "blocked", problem: receivedRefusal("unchecked") } : path === null ? nothing
        : last?.path === path ? last.state : { ...nothing, state: "waiting", problem: null };
      return { ...state, path: path && shownPath(path), reserve, proposed: proposed(path), testedAt: last?.path === path ? testedAt : null, testing: testing > 0, holds, strange, look,
        unnamed: unnamed.slice(0, most.unnamed).map(({ id, machine, first, files, bytes, at }) => ({ id, machine, name: shownPath(first), files, bytes, at })) };
    },
    close() { closed = true; }
  };
}
export type ReceivedDesk = ReturnType<typeof createReceivedDesk>;
