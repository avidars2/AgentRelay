// One link from its request to its end, on the real store of remote access. The test is the service.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { RemoteAccess, RemoteRequest, ShownEnrolment } from "../../live/contracts/remote";
import { createRemoteAccess } from "../../shared/remote-access";
import { askAgainMs, createAdding } from "./add-browser-state";

const id = "e".repeat(32), minutes = 5 * 60_000;
const madeUpLink = "https://agents.example.com/#enrol=made-up-for-this-test";
const now = (more: Partial<RemoteAccess> = {}): RemoteAccess => ({
  mode: "on", open: true, epoch: 1, damaged: null, unsaved: false, folderSyncs: true, undeleted: [], deleting: [], store: true,
  addresses: { page: "https://agents.example.com", relayAddress: "wss://agents.example.com", way: "alone" }, link: "connected", workspace: "id",
  password: { set: false, works: false }, mostBrowsers: 8, events: [], browsers: [], ...more
});
type Call = { wanted: RemoteRequest | undefined; done(status: number, body: unknown): Promise<void>; say(answer: object, how?: RemoteAccess): Promise<void> };
type Step<S = ShownEnrolment> = S extends ShownEnrolment ? Omit<S, "id" | "replaces"> : never;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function world(replaces: string | null = null) {
  const calls: Call[] = [], later: string[] = [];
  const store = createRemoteAccess(wanted => new Promise(answer => {
    const done = async (status: number, body: unknown) => { answer({ status, body }); await vi.advanceTimersByTimeAsync(0); };
    calls.push({ wanted, done, say: (told, how = now()) => done(200, { answer: told, now: how }) });
  }));
  const adding = createAdding(store, replaces, text => later.push(text));
  const named = (name: string) => calls.filter(call => call.wanted?.do === name);
  return {
    calls, later, store, adding, named, state: adding.state, last: (name: string) => named(name).at(-1)!,
    link: () => named("enrol")[0]!.say({ ok: true, enrolment: id, link: madeUpLink, expires: Date.now() + minutes }),
    // The next question of the page, and what the service says to it.
    async show(step: Step) {
      const before = named("enrol_show").length;
      await vi.advanceTimersByTimeAsync(askAgainMs);
      expect(named("enrol_show").length).toBe(before + 1);
      await named("enrol_show").at(-1)!.say({ ok: true, shown: { id, replaces, ...step } });
    }
  };
}
const confirm = (more: object = {}) => ({ step: "confirm" as const, expires: Date.now() + minutes, connected: true, groups: ["3f2a", "91c4", "07de"], toType: 2, left: 3,
  name: "Phone", method: "passkey" as const, synchronised: true, ...more });
const over = (why: Extract<ShownEnrolment, { step: "ended" }>["why"], failed: string | null = null) => ({ step: "ended", why, failed, browser: null }) as Step;
const said = (state: ReturnType<ReturnType<typeof world>["state"]>) => "said" in state ? state.said?.text ?? "" : "";

test("the link is kept only until a browser uses it", async () => {
  const at = world(), expires = Date.now() + minutes;
  await at.link();
  expect(at.state()).toMatchObject({ at: "open", link: madeUpLink, seconds: 300 });
  // The store of the page never has it.
  expect(JSON.stringify(at.store.state())).not.toContain("made-up");
  await at.show({ step: "link", expires });
  expect(at.state()).toMatchObject({ link: madeUpLink, seconds: 299 });
  await at.show({ step: "browser", expires: Date.now() + askAgainMs + minutes, connected: true });
  expect(JSON.stringify(at.state())).not.toContain("made-up");
  expect(at.state()).toMatchObject({ at: "open", seconds: 300, shown: { step: "browser" } });
});

test("closing drops the link and ends it at the service, also when it comes after that", async () => {
  const first = world();
  await first.link();
  first.adding.close();
  first.adding.close();
  expect(JSON.stringify(first.state())).not.toContain("made-up");
  expect(first.named("enrol_cancel").map(call => call.wanted)).toEqual([{ do: "enrol_cancel", enrolment: id }]);
  await first.last("enrol_cancel").say({ ok: true });
  await vi.advanceTimersByTimeAsync(10 * askAgainMs);
  expect(first.named("enrol_show")).toEqual([]);
  expect(first.later).toEqual([]);

  const second = world();
  second.adding.close();
  await second.link();
  expect(JSON.stringify(second.state())).not.toContain("made-up");
  expect(second.named("enrol_cancel")).toHaveLength(1);
  // No answer: nobody claims that it is closed.
  await second.last("enrol_cancel").done(500, null);
  expect(second.later).toEqual([expect.stringMatching(/did not answer.*90 seconds/)]);
  expect(vi.getTimerCount()).toBe(0);
});

test("the question of every second holds nothing back, waits for nothing and changes nothing else", async () => {
  const at = world();
  await at.link();
  await vi.advanceTimersByTimeAsync(askAgainMs);
  // It hangs. All of these go out at once all the same, in the order in which they were asked.
  expect(at.store.state().busy).toBeNull();
  const on = at.store.ask({ do: "delete_old" }), revoke = at.store.ask({ do: "revoke" }), off = at.store.ask({ do: "off" });
  expect(at.calls.slice(-3).map(call => call.wanted?.do)).toEqual(["delete_old", "revoke", "off"]);
  for (const name of ["delete_old", "revoke", "off"]) await at.last(name).say({ ok: true, saved: true }, now({ mode: "revoked", open: false }));
  await at.calls.at(-1)!.done(200, now({ mode: "revoked", open: false, epoch: 2 }));
  await at.calls.at(-1)!.done(200, now({ mode: "revoked", open: false, epoch: 2 }));
  expect((await Promise.all([on, revoke, off])).map(told => told.kind)).toEqual(["answer", "answer", "answer"]);
  // Its own answer is older, so what comes with it does not count.
  await at.last("enrol_show").say({ ok: true, shown: { id, replaces: null, step: "link", expires: Date.now() + minutes } }, now());
  expect(at.store.state()).toMatchObject({ now: { mode: "revoked", epoch: 2 }, busy: null });
  // The other way round: it goes out while a change waits, and that change stays the only one.
  const waiting = at.store.ask({ do: "revoke" });
  await at.show(over("revoked"));
  await at.last("revoke").say({ ok: true, saved: true }, now({ mode: "revoked", open: false, epoch: 3 }));
  await waiting;
  expect(at.store.state().now!.epoch).toBe(3);
  expect(said(at.state())).toBe("Remote access was revoked. No browser was added.");
});

test("one question at a time, and the page says when it hears nothing", async () => {
  const at = world();
  await at.link();
  await vi.advanceTimersByTimeAsync(4 * askAgainMs);
  expect(at.named("enrol_show")).toHaveLength(1);
  expect(at.state()).toMatchObject({ heard: true });
  await vi.advanceTimersByTimeAsync(3 * askAgainMs);
  expect(at.named("enrol_show")).toHaveLength(1);
  expect(at.state()).toMatchObject({ at: "open", heard: false });
  await at.last("enrol_show").say({ ok: true, shown: { id, replaces: null, step: "link", expires: Date.now() + minutes } });
  expect(at.state()).toMatchObject({ heard: true });
  for (const [status, body] of [[500, null], [401, {}], [200, "text"], [200, { answer: { ok: true, shown: { ...confirm(), id: "f".repeat(32), replaces: null } } }]] as const) {
    await vi.advanceTimersByTimeAsync(askAgainMs);
    await at.last("enrol_show").done(status, body);
    // What it was before, and never another enrolment.
    expect(at.state(), String(status)).toMatchObject({ at: "open", heard: false, shown: { step: "link" } });
  }
});

test("the time left follows whichever clock is ahead, and the link goes with it", async () => {
  const at = world();
  await at.link();
  // The clock of the wall is set back an hour. The time that has passed still counts.
  vi.setSystemTime(Date.now() - 3_600_000);
  await vi.advanceTimersByTimeAsync(minutes - 2 * askAgainMs);
  expect(at.state()).toMatchObject({ seconds: 2, link: madeUpLink });
  await vi.advanceTimersByTimeAsync(3 * askAgainMs);
  expect(at.state()).toMatchObject({ at: "open", seconds: 0, link: null });
  // It is over when the service says so.
  await at.last("enrol_show").say({ ok: true, shown: { id, replaces: null, ...over("over") } });
  expect(at.state()).toMatchObject({ at: "over", said: { text: "The time is over. No browser was added." } });

  const ahead = world();
  await ahead.link();
  vi.setSystemTime(Date.now() + minutes - 60_000);
  await vi.advanceTimersByTimeAsync(askAgainMs);
  expect(ahead.state()).toMatchObject({ seconds: 59 });
  // A time from a clock that is far off never gives more than five minutes.
  await ahead.last("enrol_show").say({ ok: true, shown: { id, replaces: null, step: "browser", connected: true, expires: Date.now() + 3_600_000 } });
  expect(ahead.state()).toMatchObject({ seconds: 300 });
});

test("added is said only after the answer", async () => {
  const at = world();
  await at.link();
  await at.show(confirm());
  void at.adding.add("b85e 4d19", "My phone");
  void at.adding.add("b85e 4d19", "My phone");
  expect(at.named("enrol_confirm").map(call => call.wanted)).toEqual([{ do: "enrol_confirm", enrolment: id, typed: "b85e 4d19", name: "My phone" }]);
  // The service has added it already, and its answer is still on the way.
  await at.show({ step: "ended", why: "added", browser: "a", failed: null });
  expect(at.state()).toMatchObject({ at: "open", sending: true });
  await at.last("enrol_confirm").say({ ok: true, browser: "a", permit: "destroyed" });
  expect(at.state()).toEqual({ at: "added", name: "My phone", permit: "destroyed", lost: false });
  expect(vi.getTimerCount()).toBe(0);
});

test("without an answer nobody knows, and then the service says how it stands", async () => {
  for (const [next, ends] of [[{ step: "ended", why: "added", browser: "a", failed: null }, { at: "added", lost: true }], [null, { at: "over", said: { tone: "unknown" } }]] as const) {
    for (const status of [500, 401]) {
      const at = world();
      await at.link();
      await at.show(confirm());
      void at.adding.add("b85e4d19", "Phone");
      await at.last("enrol_confirm").done(status, null);
      await at.calls.at(-1)!.done(200, now());
      expect(at.state()).toMatchObject({ at: "open", said: { tone: "unknown" } });
      expect(said(at.state())).toContain("It may have happened.");
      expect(said(at.state())).not.toMatch(/nothing|not added|no browser/i);
      // It asked at once.
      await at.last("enrol_show").say(next ? { ok: true, shown: { id, replaces: null, ...next } } : { ok: false, why: "not_now" });
      expect(at.state()).toMatchObject(ends);
      expect(said(at.state())).not.toMatch(/No browser was added/);
    }
  }
});

test("wrong groups say how many tries are left, and an older answer gives none back", async () => {
  const at = world();
  await at.link();
  await at.show(confirm());
  await vi.advanceTimersByTimeAsync(askAgainMs);
  const older = at.last("enrol_show");
  void at.adding.add("00000000", "Phone");
  await at.last("enrol_confirm").say({ ok: false, why: "fingerprint", left: 2 });
  await older.say({ ok: true, shown: { id, replaces: null, ...confirm({ left: 3 }) } });
  expect(at.state()).toMatchObject({ at: "open", shown: { left: 2 }, said: { text: expect.stringContaining("2 tries are left.") } });
  void at.adding.add("00000000", "Phone");
  await at.last("enrol_confirm").say({ ok: false, why: "fingerprint", left: 0 });
  expect(said(at.state())).toBe("The groups were wrong three times. No browser was added. Somebody else's browser may have used the link.");
});

test("each end has its words, and a replacement that changed says what to do first", async () => {
  for (const [why, words] of [["used_twice", /^Two browsers used this link\. Somebody else may have seen it\./], ["left", /gave up/], ["refused", /not right/], ["unwatched", /heard nothing from this page/],
    ["another", /Another link was made/], ["locked", /five wrong passwords/], ["off", /turned off/], ["changed", /changed meanwhile/], ["stopped", /comes back only when you start AgentRelay again/]] as const) {
    const at = world();
    await at.link();
    await at.show(over(why));
    expect(at.state().at).toBe("over");
    expect(said(at.state()), why).toMatch(words);
    expect(said(at.state()), why).toMatch(/No browser was added\./);
    expect(vi.getTimerCount()).toBe(0);
  }
  for (const [why, failed] of [["changed", null], ["not_added", "changed"]] as const) {
    const at = world("a".repeat(32));
    await at.link();
    await at.show(over(why, failed));
    expect(said(at.state())).toContain("Make a new link to try again");
  }
  const at = world("a".repeat(32));
  await at.link();
  await at.show(confirm());
  void at.adding.add("b85e4d19", "Phone");
  await at.last("enrol_confirm").say({ ok: false, why: "changed" });
  expect(said(at.state())).toContain("Make a new link to try again");
  const store = world();
  await store.link();
  await store.show(over("not_added", "store_locked"));
  expect(said(store.state())).toMatch(/credential store did not keep the key.*not added/);
});

test("no link: refused, or nobody knows", async () => {
  for (const [answer, words] of [[{ ok: false, why: "stopped" }, /comes back only when you start AgentRelay again/], [{ ok: false, why: "full" }, /Remove one first/], [{ ok: false, why: "not_now" }, /Access may be closed/]] as const) {
    const at = world();
    await at.last("enrol").say(answer);
    expect(said(at.state())).toMatch(words);
  }
  for (const status of [500, 401]) {
    const at = world();
    await at.last("enrol").done(status, null);
    await at.calls.at(-1)!.done(200, now());
    expect(at.state()).toMatchObject({ at: "over", said: { tone: "unknown" } });
    expect(said(at.state())).toMatch(/^No answer\. A link may have been made/);
    expect(said(at.state())).not.toMatch(/nothing was done/i);
    expect(said(at.state())).toMatch(/The page has looked again\./);
  }
  // It says that it has looked again only when that worked.
  const blind = world();
  await blind.last("enrol").done(500, null);
  await blind.calls.at(-1)!.done(500, null);
  expect(said(blind.state())).toMatch(/^No answer\. A link may have been made.*could not look again either/);
  expect(said(blind.state())).not.toMatch(/has looked again/);
});

test("what comes of a confirmation is told also when the dialog was closed", async () => {
  for (const [answer, words] of [[{ ok: true, browser: "a" }, /was added before the dialog closed/], [{ ok: false, why: "changed" }, /Something else happened/], [null, /It may have happened/]] as const) {
    const at = world();
    await at.link();
    await at.show(confirm());
    void at.adding.add("b85e4d19", "Phone");
    at.adding.close();
    // The end does not wait for the confirmation.
    expect(at.named("enrol_cancel")).toHaveLength(1);
    await at.last("enrol_cancel").say({ ok: true });
    if (answer) await at.last("enrol_confirm").say(answer);
    else { await at.last("enrol_confirm").done(500, null); await at.calls.at(-1)!.done(200, now()); }
    expect(at.later).toEqual([expect.stringMatching(words)]);
  }
});

// Until here nobody knows whether the first try added it.
async function lost() {
  const at = world();
  await at.link();
  await at.show(confirm());
  void at.adding.add("b85e4d19", "Phone");
  await at.last("enrol_confirm").done(500, null);
  await at.calls.at(-1)!.done(200, now());
  return at;
}

test("a second try after a lost answer does not claim that nothing was added", async () => {
  const at = await lost();
  void at.adding.add("b85e4d19", "Phone");
  await at.last("enrol_confirm").say({ ok: false, why: "not_now" });
  expect(said(at.state())).toMatch(/may have been added/);
  expect(said(at.state())).not.toMatch(/was not added|no browser/i);
  // The same as a notice, and still in full where the first answer did come.
  const closed = await lost();
  void closed.adding.add("b85e4d19", "Phone");
  closed.adding.close();
  await closed.last("enrol_cancel").say({ ok: false, why: "not_now" });
  await closed.last("enrol_confirm").say({ ok: false, why: "not_now" });
  expect(closed.later).toEqual([expect.stringMatching(/may have been added/), expect.stringMatching(/may have been added/)]);
  const known = world();
  await known.link();
  await known.show(confirm());
  void known.adding.add("b85e4d19", "Phone");
  await known.last("enrol_confirm").say({ ok: false, why: "not_now" });
  expect(said(known.state())).toMatch(/was not added/);
});

test("closing after a lost answer says what is known", async () => {
  for (const [answer, words] of [[{ ok: false, why: "not_now" }, /may have been added/], [null, /90 seconds\. It is not known whether the browser was added\./],
    // It was still open, so it had added nobody.
    [{ ok: true }, /^The link was closed\. No browser was added\.$/]] as const) {
    const at = await lost();
    at.adding.close();
    if (answer) await at.last("enrol_cancel").say(answer);
    else await at.last("enrol_cancel").done(500, null);
    expect(at.later).toEqual([expect.stringMatching(words)]);
  }
});

test("a late answer does not open a closed dialog again", async () => {
  const at = world();
  await at.link();
  await vi.advanceTimersByTimeAsync(askAgainMs);
  at.adding.close();
  const drawn = vi.fn();
  at.adding.subscribe(drawn);
  await at.last("enrol_show").say({ ok: true, shown: { id, replaces: null, ...confirm() } });
  await at.last("enrol_cancel").say({ ok: true });
  expect(at.state()).toEqual({ at: "making" });
  expect(drawn).not.toHaveBeenCalled();
  // The same for one that says that it is over.
  const other = world();
  await other.link();
  await vi.advanceTimersByTimeAsync(askAgainMs);
  other.adding.close();
  await other.last("enrol_show").say({ ok: true, shown: { id, replaces: null, ...over("cancelled") } });
  expect(other.state()).toEqual({ at: "making" });
});

test("only an answer with status 200 counts, whatever it says", async () => {
  const at = world();
  await at.link();
  for (const status of [201, 401, 500]) {
    await vi.advanceTimersByTimeAsync(askAgainMs);
    await at.last("enrol_show").done(status, { answer: { ok: true, shown: { id, replaces: null, ...confirm() } }, now: now() });
    expect(at.state(), String(status)).toMatchObject({ at: "open", heard: false, shown: { step: "link" } });
  }
});

test("a link in a form that cannot be right is not shown, and its enrolment is ended", async () => {
  const at = world();
  await at.last("enrol").say({ ok: true, enrolment: id, expires: Date.now() + minutes });
  expect(at.state()).toMatchObject({ at: "over", said: { tone: "unknown" } });
  expect(at.named("enrol_cancel").map(call => call.wanted)).toEqual([{ do: "enrol_cancel", enrolment: id }]);
});
