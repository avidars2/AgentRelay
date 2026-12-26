// One link of "Add a browser", from its request to its end. The link is in the memory of this one
// object and nowhere else: it goes when a browser uses it, when its time is over and when the dialog closes.
import type { ShownEnrolment } from "../../live/contracts/remote";
import { plainLine } from "../../shared/plain-text";
import type { RemoteStore } from "../../shared/remote-access";
import { gone, saidOfAdd, saidOfClose, saidOfEnd, saidOfLink, type AddSaid } from "./add-browser-words";

type Open = Exclude<ShownEnrolment, { step: "ended" }>;
export type Adding =
  | { at: "making" }
  // seconds: what is left. heard: the service answers.
  | { at: "open"; shown: Open; link: string | null; seconds: number | null; heard: boolean; sending: boolean; said: AddSaid | null }
  | { at: "over"; said: AddSaid }
  // lost: the service says that it is added, and the answer to "Add" never came.
  | { at: "added"; name: string; permit: "destroyed" | "failed" | null; lost: boolean };

export const askAgainMs = 1_000;
// After so many questions without an answer the page says that it hears nothing.
const quiet = 5;
// No step takes longer, whatever a clock says.
const mostMs = 5 * 60_000;

let made = 0;
// later: for what the operator has to hear when the dialog is closed already.
export function createAdding(store: Pick<RemoteStore, "ask" | "aside" | "read">, replaces: string | null, later: (text: string) => void) {
  let state: Adding = { at: "making" }, id: string | null = null, isClosed = false, isUncertain = false;
  let timer: ReturnType<typeof setInterval> | undefined, asking = false, silent = 0;
  let life = { expires: NaN, until: 0 }, name = "";
  const listeners = new Set<() => void>();
  const set = (next: Adding) => { state = next; for (const call of [...listeners]) call(); };
  const stop = (next: Adding) => { clearInterval(timer); set(next); };

  // The service ends it by its clock or by the time that has passed, whichever comes first. So does this.
  function secondsOf(shown: Open): number | null {
    if (!("expires" in shown)) return null;
    if (life.expires !== shown.expires) life = { expires: shown.expires, until: performance.now() + Math.min(mostMs, shown.expires - Date.now()) };
    return Math.max(0, Math.ceil(Math.min(life.until - performance.now(), shown.expires - Date.now()) / 1_000));
  }
  function draw(shown: Open, more: Partial<Extract<Adding, { at: "open" }>> = {}) {
    if (state.at !== "open") return;
    const next = { ...state, ...more }, seconds = secondsOf(shown);
    set({ ...next, shown, seconds, link: shown.step === "link" && seconds ? next.link : null });
  }

  async function look() {
    if (asking) return;
    asking = true;
    silent = 0;
    const answer = await store.aside({ do: "enrol_show", enrolment: id! });
    asking = false;
    if (state.at !== "open") return;
    if (!answer || (answer.ok && answer.shown.id !== id)) return draw(state.shown, { heard: false });
    const shown = answer.ok ? answer.shown : null;
    if (!shown || shown.step === "ended") {
      // The answer to "Add" says more, so it comes first.
      if (state.sending) return;
      if (!shown) return stop({ at: "over", said: gone(isUncertain) });
      const { why } = shown;
      if (why === "added") return stop({ at: "added", name, permit: null, lost: true });
      const said = saidOfEnd({ ...shown, why }, replaces !== null);
      stop({ at: "over", said });
      // Whether the old browser is still there stands in the list, which can be some seconds old.
      return said.old ? void store.read() : undefined;
    }
    const old = state.shown;
    draw(shown.step !== "confirm" ? shown : { ...shown, name: plainLine(shown.name, 80),
      // This answer can be older than the one to the last try.
      left: old.step === "confirm" ? Math.min(old.left, shown.left) : shown.left }, { heard: true });
  }
  function tick() {
    if (state.at !== "open") return;
    draw(state.shown, asking && ++silent >= quiet ? { heard: false } : {});
    void look();
  }
  const cancel = async () => {
    const said = saidOfClose(await store.aside({ do: "enrol_cancel", enrolment: id! }), isUncertain);
    if (said) later(said);
  };

  void (async () => {
    const told = await store.ask({ do: "enrol", replaces }), answer = told.kind === "answer" && told.answer.ok ? told.answer : null;
    if (!answer || typeof answer.link !== "string" || typeof answer.enrolment !== "string" || typeof answer.expires !== "number") {
      if (typeof answer?.enrolment === "string") void store.aside({ do: "enrol_cancel", enrolment: answer.enrolment });
      return isClosed ? undefined : stop({ at: "over", said: saidOfLink(told, replaces !== null) });
    }
    id = answer.enrolment;
    if (isClosed) return cancel();
    const shown: Open = { id, replaces, step: "link", expires: answer.expires };
    set({ at: "open", shown, link: answer.link, seconds: secondsOf(shown), heard: true, sending: false, said: null });
    timer = setInterval(tick, askAgainMs);
  })();

  return {
    // Tells one link from the next.
    number: ++made,
    state: () => state,
    subscribe(call: () => void) { listeners.add(call); return () => { listeners.delete(call); }; },
    async add(typed: string, wanted: string) {
      if (state.at !== "open" || state.sending || state.shown.step !== "confirm") return;
      name = wanted;
      set({ ...state, sending: true, said: null });
      const told = await store.ask({ do: "enrol_confirm", enrolment: id!, typed, name }), said = saidOfAdd(told, replaces !== null, isUncertain);
      if (isClosed) return later(said?.text ?? "The browser was added before the dialog closed.");
      if (state.at !== "open") return;
      if (told.kind === "answer" && told.answer.ok) return stop({ at: "added", name, permit: told.answer.permit ?? null, lost: false });
      isUncertain ||= told.kind === "unknown";
      const { shown } = state, left = told.kind === "answer" && !told.answer.ok ? told.answer.left : undefined;
      if (left === 0) return stop({ at: "over", said: saidOfEnd({ step: "ended", id: id!, replaces, browser: null, failed: null, why: "wrong_fingerprint" }, false) });
      draw(shown.step === "confirm" && left !== undefined ? { ...shown, left } : shown, { sending: false, said });
      void look();
    },
    // The dialog is closed. The service ends the link, also while it is adding the browser.
    close() {
      if (isClosed) return;
      isClosed = true;
      const wasOpen = state.at === "open";
      stop({ at: "making" });
      if (wasOpen) void cancel();
    }
  };
}
export type AddingStore = ReturnType<typeof createAdding>;
