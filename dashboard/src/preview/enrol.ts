// Stands in for the enrolments of the service, with an invented link and an invented phone that
// moves on by itself. Each question of the dialog, once a second, is one step for it.
import type { ManagedBrowser, RemoteAccess, RemoteAnswer, RemoteRequest, RemoteWhy, ShownEnrolment } from "../live/contracts/remote";

type Ended = Extract<ShownEnrolment, { step: "ended" }>;
export type EnrolScript = {
  // The phone stays there, or it ends there.
  stays?: "link"; ends?: { at: "link" | "browser" | "confirm"; why: Ended["why"] };
  // No link, no answer to a question while the browser waits, or no answer to the confirmation.
  refuses?: RemoteWhy; quiet?: true; loses?: true;
  // Milliseconds. What the confirmation says in place of done.
  life?: number; fails?: RemoteWhy; method?: "password"; away?: true; permit?: "destroyed" | "failed";
};
export const enrolScripts: Record<string, EnrolScript> = {
  "Adding: nobody uses the link": { stays: "link" },
  "Adding: the time runs out": { stays: "link", life: 12_000 },
  "Adding: no new link, because the connection broke": { refuses: "stopped" },
  "Adding: two browsers use the link": { ends: { at: "browser", why: "used_twice" } },
  "Adding: the browser gives up": { ends: { at: "browser", why: "left" } },
  "Adding: the browser sends something wrong": { ends: { at: "browser", why: "refused" } },
  "Adding: access is revoked meanwhile": { ends: { at: "confirm", why: "revoked" } },
  "Adding: the connection breaks meanwhile": { ends: { at: "confirm", why: "stopped" } },
  "Adding: the browser uses the password": { method: "password" },
  "Adding: the browser loses its connection": { away: true },
  "Adding: the service stops answering": { quiet: true },
  "Adding: the credential store refuses": { fails: "store_locked" },
  "Adding: the answer to the confirmation gets lost": { loses: true },
  "Adding: the removal of a replaced browser may not last": { permit: "destroyed" }
};
const groups = ["3f2a", "91c4", "07de", "b85e", "4d19"];
export const phoneShows = groups.join(" ");
const linkFor = 10, browserFor = 14, minutes = 5 * 60_000, most = 3;
// As long as a real one, and no secret.
const invented = "Only-a-preview-".repeat(9).slice(0, 130);

type Open = { id: string; replaces: string | null; expires: number; steps: number; wrong: number };

export function enrolDouble(now: () => RemoteAccess, add: (row: ManagedBrowser, replaces: string | null) => void) {
  let script: EnrolScript = {}, open: Open | null = null, last: Ended | null = null, count = 0;
  const no = (why: RemoteWhy, more: object = {}): RemoteAnswer => ({ ok: false, why, ...more });
  const end = (why: Ended["why"], failed: RemoteWhy | null = null, browser: string | null = null) => {
    last = { id: open!.id, replaces: open!.replaces, step: "ended", why, failed, browser };
    open = null;
  };
  const stepOf = ({ steps }: Open) => script.stays ?? (steps <= linkFor ? "link" : steps <= browserFor ? "browser" : "confirm");
  function shown(): ShownEnrolment | null {
    if (!open) return last;
    const step = stepOf(open), both = { id: open.id, replaces: open.replaces, expires: open.expires };
    if (script.ends?.at === step && (step === "link" || open.steps > (step === "browser" ? linkFor : browserFor) + 2)) end(script.ends.why);
    else if (Date.now() >= open.expires) end("over");
    else return step === "link" ? { ...both, step } : step === "browser" ? { ...both, step, connected: true }
      : { ...both, step, connected: !script.away || open.steps % 12 < 6, groups: groups.slice(0, 3), toType: 2, left: most - open.wrong, name: "Safari on iPhone",
        method: script.method ?? "passkey", synchronised: !script.method };
    return last;
  }
  // Null: the answer gets lost.
  function act(wanted: Extract<RemoteRequest, { do: "enrol" | "enrol_show" | "enrol_cancel" | "enrol_confirm" }>): RemoteAnswer | null {
    if (wanted.do === "enrol") {
      if (script.refuses) return no(script.refuses);
      const here = now().browsers.filter(row => row.state !== "removed" && row.id !== wanted.replaces);
      if (!now().open) return no("not_now");
      if (here.length >= now().mostBrowsers) return no("full");
      if (open) end("another");
      open = { id: String(++count).padStart(32, "e"), replaces: wanted.replaces, expires: Date.now() + (script.life ?? minutes), steps: 0, wrong: 0 };
      return { ok: true, enrolment: open.id, link: `${now().addresses!.page}/#enrol=${invented}`, expires: open.expires } as RemoteAnswer;
    }
    if (open?.id !== wanted.enrolment) {
      return wanted.do === "enrol_show" && last?.id === wanted.enrolment ? { ok: true, shown: last } as RemoteAnswer : no("not_now");
    }
    if (wanted.do === "enrol_cancel") {
      end("cancelled");
      return { ok: true } as RemoteAnswer;
    }
    if (wanted.do !== "enrol_confirm") {
      if (++open.steps === browserFor + 1) open.expires = Date.now() + minutes;
      return script.quiet && open.steps > linkFor ? null : { ok: true, shown: shown()! } as RemoteAnswer;
    }
    if (stepOf(open) !== "confirm") return no("not_now");
    if (now().browsers.some(row => row.state !== "removed" && row.id !== open!.replaces && row.name === wanted.name)) return no("name_taken");
    if (wanted.typed.toLowerCase().replace(/[\s-]/g, "") !== groups.slice(3).join("")) {
      const left = most - ++open.wrong;
      if (!left) end("wrong_fingerprint");
      return no("fingerprint", { left });
    }
    if (script.fails) {
      end("not_added", script.fails);
      return no(script.fails);
    }
    const browser = String(count).padStart(32, "a"), at = Date.now();
    add({ id: browser, name: wanted.name, method: script.method ?? "passkey", synchronised: !script.method, state: "active", altered: false, enrolledAt: at,
      connectedAt: null, usedAt: script.method ? null : at, removedAt: null, tries: 0 }, open.replaces);
    const { replaces } = open;
    end("added", null, browser);
    return script.loses ? null : { ok: true, browser, ...replaces && script.permit && { permit: script.permit } } as RemoteAnswer;
  }
  return { act, show(next: EnrolScript) { script = next; open = null; last = null; } };
}
