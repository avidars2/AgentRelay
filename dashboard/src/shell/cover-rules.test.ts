// The page's side of the minutes after a proof. The service decides, and the page only follows it.
import { expect, test } from "vitest";
import type { Intent, Outcome } from "../contracts";
import { browserLeaving, browserTabs, chooseLeaving, createCover, endsOnLeaving, wasReloaded, type CoverTime, type Told } from "../shared/cover";
import { changedMeanwhile, remoteProofNeeded } from "../shared/remote-role";

const first = "a".repeat(43), second = "b".repeat(43);
const time: CoverTime = { until: 900_000, count: 0 };
const intent: Intent = { kind: "freeze", enabled: false, policyVersion: 1, operationId: "op-1", expectedVersion: 1 };
const done: Outcome = { status: "confirmed", duplicate: false, version: 2, summary: "Resumed." };

function page({ reloaded = false, leaves = false, deaf = false }: { reloaded?: boolean; leaves?: boolean; deaf?: boolean } = {}) {
  const told: Told[] = [], ends: (() => void)[] = [], sent: [Intent, string, number][] = [];
  let hear!: (what: unknown) => void, hide!: () => void, hidden = false;
  const answers: Outcome[] = [], refusals: string[] = [];
  const cover = createCover({
    end: () => new Promise<void>(answer => { ends.push(answer); }),
    send: async (...what) => {
      sent.push(what);
      const outcome = answers.shift() ?? done;
      return { outcome, refused: refusals.shift() ?? (outcome.status === "denied" ? outcome.message : null) };
    }
  }, {
    reloaded, endsOnLeaving: () => leaves,
    tabs: { tell(what) { if (deaf) throw Error("closed"); told.push(what); }, hear(call) { hear = call; }, close() {} },
    leaving: { hidden: () => hidden, onHidden(call) { hide = call; return () => {}; } }
  });
  return { cover, told, ends, sent, answers, refusals, hear: (what: unknown) => hear(what), hide() { hidden = true; hide(); }, setHidden() { hidden = true; } };
}
const tick = () => new Promise(next => setTimeout(next));

test("nothing is covered before the service says so, and a covered action carries the value", async () => {
  const { cover, sent } = page();
  expect((await cover.send(intent, 7)).status).toBe("untouched");
  cover.arrived(first);
  expect(cover.state()).toEqual({ time: null, held: true, end: "no" });
  expect((await cover.send(intent, 7)).status).toBe("untouched");
  expect(sent).toEqual([]);
  cover.account(time);
  expect(cover.state()).toEqual({ time, held: true, end: "no" });
  expect(await cover.send(intent, 7)).toEqual(done);
  expect(sent).toEqual([[intent, first, 7]]);
  // The time without the value is one of another tab.
  const other = page();
  other.cover.account(time);
  expect(other.cover.state().held).toBe(false);
  expect((await other.cover.send(intent, 7)).status).toBe("untouched");
});

test("the end is the one of the last account, also when it is earlier", () => {
  const { cover } = page();
  cover.arrived(first);
  cover.account(time);
  cover.account({ until: 60_000, count: 3 });
  expect(cover.state().time).toEqual({ until: 60_000, count: 3 });
  cover.account(null);
  expect(cover.state()).toEqual({ time: null, held: false, end: "no" });
});

test("the value goes to the other tabs once, when it arrives, and no question gets an answer", () => {
  const { cover, told, hear } = page();
  cover.arrived(first);
  expect(told).toEqual([{ value: first }]);
  cover.account(time);
  for (const question of [{ ask: true }, { want: "value" }, "value", null, 1, {}, { value: 1 }, { value: "short" }, { type: "hello" }]) hear(question);
  cover.viewed();
  expect(told).toHaveLength(1);
  expect(cover.state().held).toBe(true);
  // What another tab says it got is taken, and not passed on.
  const other = page();
  other.hear({ value: first });
  other.cover.account(time);
  expect(other.cover.state().held).toBe(true);
  expect(other.told).toEqual([]);
  other.hear({ over: true });
  expect(other.cover.state().held).toBe(false);
});

test("a page that was loaded again ends the time after its first view, once, and takes no value before", async () => {
  const { cover, ends, hear, told } = page({ reloaded: true });
  cover.account(time);
  hear({ value: first });
  expect(cover.state().held).toBe(false);
  expect(ends).toHaveLength(0);
  cover.viewed();
  expect(ends).toHaveLength(1);
  expect(cover.state().end).toBe("asked");
  cover.account(null);
  ends[0]!();
  await tick();
  expect(cover.state()).toEqual({ time: null, held: false, end: "no" });
  // The next connection owes nothing.
  cover.viewed();
  expect(ends).toHaveLength(1);
  expect(told).toEqual([]);
  // Nor does a page that was opened.
  const opened = page();
  opened.cover.viewed();
  expect(opened.ends).toHaveLength(0);
});

test("an end without an answer is not shown as an end, and is asked for again with the next view", async () => {
  const { cover, ends, told } = page();
  cover.arrived(first);
  cover.account(time);
  void cover.end();
  expect(told.at(-1)).toEqual({ over: true });
  expect(cover.state()).toEqual({ time, held: false, end: "asked" });
  expect((await cover.send(intent, 7)).status).toBe("untouched");
  ends[0]!();
  await tick();
  expect(cover.state()).toEqual({ time, held: false, end: "open" });
  cover.viewed();
  expect(ends).toHaveLength(2);
  cover.account(null);
  ends[1]!();
  await tick();
  expect(cover.state().end).toBe("no");
  cover.viewed();
  expect(ends).toHaveLength(2);
});

test("an account for another reason that crosses the end is not the end, and it is asked for again", async () => {
  const { cover, ends } = page();
  cover.arrived(first);
  cover.account(time);
  void cover.end();
  // Of a covered action of another tab. Then the line breaks, and the service never got the end.
  cover.account({ ...time, count: 1 });
  ends[0]!();
  await tick();
  expect(cover.state()).toEqual({ time: { ...time, count: 1 }, held: false, end: "open" });
  cover.account({ ...time, count: 1 });
  cover.viewed();
  expect(ends).toHaveLength(2);
  expect(cover.state().end).toBe("asked");
  // The answer to this one is lost too, but the next account says that it is over.
  ends[1]!();
  await tick();
  cover.account(null);
  expect(cover.state()).toEqual({ time: null, held: false, end: "no" });
  cover.viewed();
  expect(ends).toHaveLength(2);
});

test("a tab that cannot be told does not keep the end from the service", () => {
  const { cover, ends } = page({ deaf: true });
  cover.arrived(first);
  cover.account(time);
  void cover.end();
  expect(ends).toHaveLength(1);
});

test("a new proof is not ended by the question about the time before", async () => {
  const { cover, ends } = page();
  cover.arrived(first);
  cover.account(time);
  void cover.end();
  cover.arrived(second);
  cover.account(time);
  ends[0]!();
  await tick();
  cover.viewed();
  expect(ends).toHaveLength(1);
  expect(cover.state()).toEqual({ time, held: true, end: "no" });
});

test("only the word of the service that a proof is needed takes the value away", async () => {
  const { cover, answers } = page();
  cover.arrived(first);
  cover.account(time);
  const denied = (message: string): Outcome => ({ status: "denied", code: "forbidden", message });
  const lost: Outcome = { status: "unknown", message: "The answer was lost." };
  answers.push(denied(changedMeanwhile), lost, denied(remoteProofNeeded));
  expect(await cover.send(intent, 7)).toEqual(denied(changedMeanwhile));
  expect(await cover.send(intent, 7)).toEqual(lost);
  expect(cover.state().held).toBe(true);
  expect((await cover.send(intent, 7)).status).toBe("untouched");
  expect(cover.state().held).toBe(false);
  // Of the retry of a lost one the outcome stays unknown, and the word of the service counts all the same.
  const retry = page();
  retry.cover.arrived(first);
  retry.cover.account(time);
  retry.answers.push(lost);
  retry.refusals.push(remoteProofNeeded);
  expect((await retry.cover.send(intent, 7)).status).toBe("untouched");
  expect(retry.cover.state().held).toBe(false);
});

test("leaving the page ends the time only when the switch is on, and also when the value comes to a hidden page", () => {
  const off = page();
  off.cover.arrived(first);
  off.hide();
  expect(off.ends).toHaveLength(0);
  const on = page({ leaves: true });
  on.hide();
  expect(on.ends).toHaveLength(0);
  const shown = page({ leaves: true });
  shown.cover.arrived(first);
  expect(shown.ends).toHaveLength(0);
  shown.hide();
  expect(shown.ends).toHaveLength(1);
  const late = page({ leaves: true });
  late.setHidden();
  late.cover.arrived(first);
  expect(late.ends).toHaveLength(1);
});

test("a page that is locked or signed out has neither the time nor the value", () => {
  const { cover } = page();
  cover.arrived(first);
  cover.account(time);
  cover.forget();
  expect(cover.state()).toEqual({ time: null, held: false, end: "no" });
});

const storage = (rows: Record<string, string> = {}) => ({ getItem: (key: string) => rows[key] ?? null, setItem(key: string, value: string) { rows[key] = value; } });
const broken = () => { throw Error("no storage"); };

test("the switch is off when it was never set, and on when it cannot be read", () => {
  const kept = storage();
  expect(endsOnLeaving(() => kept)).toBe(false);
  expect(chooseLeaving(true, () => kept)).toBe(true);
  expect(endsOnLeaving(() => kept)).toBe(true);
  chooseLeaving(false, () => kept);
  expect(endsOnLeaving(() => kept)).toBe(false);
  for (const damaged of ["", "OFF", "no", "0", "{}"]) expect(endsOnLeaving(() => storage({ "agentrelay.window.leave": damaged })), damaged).toBe(true);
  expect(endsOnLeaving(broken)).toBe(true);
  expect(chooseLeaving(true, broken)).toBe(false);
});

test("a page counts as loaded again when this tab had it before, or when that cannot be read", () => {
  const kept = storage();
  expect(wasReloaded(() => kept, () => "navigate")).toBe(false);
  expect(wasReloaded(() => kept, () => "navigate")).toBe(true);
  for (const kind of ["reload", "back_forward", undefined]) expect(wasReloaded(() => storage(), () => kind), kind).toBe(true);
  expect(wasReloaded(broken, () => "navigate")).toBe(true);
});

test("the tabs of one workspace hear each other over the channel of the browser, and those of another do not", async () => {
  const [one, two, other] = [browserTabs("a"), browserTabs("a"), browserTabs("b")], heard: [string, unknown][] = [];
  two.hear(what => { heard.push(["two", what]); });
  other.hear(what => { heard.push(["other", what]); });
  one.tell({ over: true });
  await expect.poll(() => heard).toEqual([["two", { over: true }]]);
  for (const tab of [one, two, other]) tab.close();
});

test("only a page that becomes hidden counts as left", () => {
  let left = 0, state = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  const off = browserLeaving.onHidden(() => { left++; });
  const turn = (next: string) => { state = next; document.dispatchEvent(new Event("visibilitychange")); };
  turn("visible");
  expect(left).toBe(0);
  turn("hidden");
  expect([left, browserLeaving.hidden()]).toEqual([1, true]);
  turn("visible");
  off();
  turn("hidden");
  expect(left).toBe(1);
  delete (document as { visibilityState?: unknown }).visibilityState;
});
