// What the view "Needs you" lists, derived from one workspace view. No React here, and nothing that
// acts: every button on the view opens a dialog that the full pages have too.
import type { Agent, Message, WorkspaceView } from "../contracts";
import { splitWork } from "../features/approvals/model";
import { deriveAlerts, type Alert } from "../features/notifications/alerts";
import { clock } from "../shared/format";
import { waitsFromAfar } from "../shared/from-afar";
import { recipientOf } from "../shared/recipient";
import { runs } from "../shared/session-end";
import { capital, count as inWords } from "../variants/b/model";

export const compactTitle = "Needs you";

// Each kind has its own buttons. "other" is a cause that is new to the list below.
export type ItemKind = "approval" | "result check" | "hold" | "outcome" | "failed" | "session over" | "no session"
  | "not responding" | "machine away" | "quota" | "identity" | "not delivered" | "no profile" | "other";
// By the cause that the key of an alert names.
const kinds = new Map<string, ItemKind>([
  ["approval", "approval"], ["conflict", "hold"], ["blocked", "hold"], ["uncertain", "outcome"], ["stopping", "outcome"],
  ["failure", "failed"], ["session", "session over"], ["unresponsive", "not responding"], ["offline", "machine away"],
  ["quota", "quota"], ["identity", "identity"], ["delivery", "not delivered"], ["profile", "no profile"]
]);
// alert has the words, the time and what the item is about.
export type Item = { kind: ItemKind; alert: Alert };

function kindOf(view: WorkspaceView, { key, target: { selection } }: Alert): ItemKind {
  const cause = key.slice(0, key.indexOf(":"));
  if (cause === "approval" && view.approvals.find(item => item.id === selection.approval)?.kind === "human_check") return "result check";
  // Without one there is nothing to extend.
  if (cause === "session" && !view.agents.find(item => item.id === selection.agent)?.session) return "no session";
  // Whatever it is, it stands on the view with the way to its page.
  return kinds.get(cause) ?? "other";
}

const day = 86_400_000;
const shownMessages = 3;

// The newest message of each agent that he has not written to since, newest first. The view leaves out
// the oldest messages first, so an answer of his that came later is always there as well.
function writtenToYou(view: WorkspaceView): Message[] {
  const reaches = (message: Message, agent: string) => message.to.kind === "agent" ? message.to.id === agent
    : message.to.kind === "group" ? message.to.ids.includes(agent)
    : message.deliveries.some(item => item.agent === agent && recipientOf(view, message.to, item) === "agent");
  const found: Message[] = [], done = new Set<string>();
  const newestFirst = view.messages.toSorted((a, b) => a.at - b.at).reverse();
  for (const [index, message] of newestFirst.entries()) {
    const { sender } = message;
    if (sender === "operator" || sender === "service" || done.has(sender) || !reaches(message, "operator")) continue;
    done.add(sender);
    if (!newestFirst.slice(0, index).some(later => later.sender === "operator" && reaches(later, sender))) found.push(message);
  }
  return found;
}

// From top to bottom. Null, and an empty list, mean that the part is not there.
export type Compact = {
  frozen: { inFlight: number; held: number } | null;
  // Null while nothing needs him but the parts below say that something is stopped.
  heading: { text: string; asOf: string | null } | null;
  // How many of the items need him. Nothing else on the view counts.
  count: number;
  // Most pressing first, in the order of the alerts.
  items: Item[];
  // ended: how many chains a limit has stopped. waiting: how many messages from remote browsers wait.
  // Null in either: not known, which is never none, so the part is there then.
  limit: { ended: number | null; waiting: number | null } | null;
  messages: { shown: Message[]; more: number };
  olderFailures: Alert[];
  // Those that he can resume himself.
  paused: Agent[];
  // Rows that the view does not have. An old failure or message can be among them.
  leftOut: WorkspaceView["omitted"] | null;
};

// asOf: up to when the view tells what happened. currentAt: null when no view has been current yet.
export function compact(latest: WorkspaceView, { online, asOf, currentAt }: { online: boolean; asOf: number; currentAt: number | null }): Compact {
  // The clock goes on without a connection. What it alone would change since then, nobody has seen. So a failure
  // that had folded can stand in full again, as it was when the page last heard: nothing folds by a clock that
  // nobody confirms, and nothing by one that went back.
  const view = { ...latest, now: asOf };
  const alerts = deriveAlerts(view);
  const isOlder = (alert: Alert) => alert.kind === "failure" && alert.at !== null && asOf - alert.at > day;
  const items = alerts.filter(alert => !isOlder(alert)).map(alert => ({ kind: kindOf(view, alert), alert }));
  const count = items.length;
  const ended = view.chains?.ended.length ?? null, waiting = waitsFromAfar(view);
  const limit = ended !== 0 || waiting !== 0 ? { ended, waiting } : null;
  const messages = writtenToYou(view), { inFlight, held } = splitWork(view);
  return {
    frozen: view.frozen ? { inFlight: inFlight.length, held: held.length } : null,
    heading: count ? { text: headingOf(items, online, currentAt), asOf: null }
      : view.frozen || limit ? null
      : online ? { text: "Nothing needs you now.", asOf: `This is as of ${clock(asOf)}.` }
      : { text: "Nothing needed you when this page last heard.", asOf: null },
    count, items, limit,
    messages: { shown: messages.slice(0, shownMessages), more: Math.max(0, messages.length - shownMessages) },
    olderFailures: alerts.filter(isOlder),
    paused: view.agents.filter(agent => agent.session?.paused && runs(agent.session.expires, asOf)),
    leftOut: view.omitted.tasks || view.omitted.messages ? view.omitted : null
  };
}

function headingOf(items: Item[], online: boolean, currentAt: number | null) {
  const n = items.length, decisions = items.every(({ kind }) => kind === "approval" || kind === "result check");
  const what = capital(inWords(n, decisions ? "decision" : "thing"));
  if (online) return `${what} ${decisions ? n === 1 ? "waits for" : "wait for" : n === 1 ? "needs" : "need"} you`;
  return `${what} ${decisions ? "waited for" : "needed"} you ${currentAt === null ? "when this page last heard" : `at ${clock(currentAt)}`}`;
}
