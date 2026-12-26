import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { RemoteAccess, RemoteRequest } from "../live/contracts/remote";
import { canAddBrowser, createRemoteAccess, hasNoLink, lookAgainMs, remoteProblems, shownLink, type Known, type SendRemote } from "./remote-access";

const now = (more: Partial<RemoteAccess> = {}): RemoteAccess => ({
  mode: "on", open: true, epoch: 1, damaged: null, unsaved: false, folderSyncs: true, undeleted: [], deleting: [], store: true,
  addresses: { page: "https://agents.example.com", relayAddress: "wss://agents.example.com", way: "alone" }, link: "connected", workspace: "id",
  password: { set: false, works: false }, mostBrowsers: 8, events: [],
  browsers: [{ id: "1", name: "Phone", method: "passkey", synchronised: true, state: "active", altered: false, enrolledAt: 1, connectedAt: null, usedAt: null, removedAt: null, tries: 0 }], ...more
});
type Waiting = { wanted: RemoteRequest | undefined; answer(status: number, body: unknown): Promise<void> };
function world() {
  const calls: Waiting[] = [];
  const send: SendRemote = wanted => new Promise(done => { calls.push({ wanted, async answer(status, body) { done({ status, body }); await vi.advanceTimersByTimeAsync(0); } }); });
  return { calls, store: createRemoteAccess(send) };
}
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

test("only the known fields go on, as copies", async () => {
  const { calls, store } = world(), read = store.read();
  const given = Object.assign(now({ events: [{ at: 5, event: "enrolled", browser: "1" }] }), { extra: "x" });
  Object.assign(given.browsers[0]!, { key: "k" });
  Object.assign(given.password, { hash: "h" });
  await calls[0]!.answer(200, given);
  await read;
  const kept = store.state().now!;
  expect(JSON.stringify(kept)).not.toMatch(/extra|"key"|hash/);
  expect(kept.events).toEqual([{ at: 5, event: "enrolled", browser: "1" }]);
  for (const field of ["addresses", "password", "browsers", "undeleted", "deleting", "events"] as const) expect(kept[field], field).not.toBe(given[field]);
  expect(kept).not.toBe(given);
});

test("only a clear no says that an entry was not changed", async () => {
  const [row] = now().browsers;
  for (const [altered, is] of [[false, false], [true, true], [undefined, true], [null, true], ["false", true]]) {
    const { calls, store } = world(), read = store.read();
    await calls[0]!.answer(200, { ...now(), browsers: [{ ...row, altered }] });
    await read;
    expect(store.state().now!.browsers[0]!.altered, String(altered)).toBe(is);
  }
});

test("of an event only the time, the kind and the browser go on, whatever else it carries", async () => {
  const { calls, store } = world(), read = store.read();
  const event = { at: 5, event: "wrong_password", browser: "1" } as const;
  await calls[0]!.answer(200, now({ events: [{ ...event, address: "192.0.2.7", nobodyKnows: { this: "one" } } as typeof event, { ...event, browser: null }] }));
  await read;
  const { events } = store.state().now!;
  expect(events!.map(item => Object.keys(item).sort())).toEqual([["at", "browser", "event"], ["at", "browser", "event"]]);
  expect(events).toEqual([event, { ...event, browser: null }]);
  expect(JSON.stringify(store.state())).not.toMatch(/192\.0\.2\.7|nobodyKnows/);
});

test("an entry that is no event is left out, and a browser that is none makes no state", async () => {
  const good = { at: 5, event: "enrolled", browser: "1" };
  for (const [events, kept] of [[[null, good], [good]], [["text", { ...good, at: "5" }, { ...good, event: 1 }, { ...good, browser: 2 }, { at: 5, event: "enrolled" }], []]]) {
    const { calls, store } = world(), read = store.read();
    await calls[0]!.answer(200, { ...now(), events });
    await read;
    expect(store.state()).toMatchObject({ status: "read", now: { events: kept } });
    expect(store.state().now!.events).toHaveLength(kept!.length);
  }
  const { calls, store } = world(), read = store.read();
  await calls[0]!.answer(200, { ...now(), browsers: [null] });
  await read;
  expect(store.state()).toMatchObject({ now: null, status: "unread" });
});

test("a request that opens access and got no answer counts until access is open or an end is answered", async () => {
  const closed = now({ mode: "revoked", open: false });
  for (const [status, after, is] of [[500, closed, true], [500, now(), false], [400, closed, false]] as const) {
    const { calls, store } = world(), told = store.ask({ do: "let_back_in", epoch: 1, browsers: [] });
    await calls[0]!.answer(status, null);
    await calls[1]!.answer(200, after);
    await told;
    expect(store.state().mayOpen, `${status} ${after.mode}`).toBe(is);
    if (!is) continue;
    // Another answer and an end that failed do not settle it.
    for (const [wanted, ok, still] of [[{ do: "remove", browser: "1" }, true, true], [{ do: "revoke" }, false, true], [{ do: "revoke" }, true, false]] as const) {
      const next = store.ask(wanted);
      await calls.at(-1)!.answer(200, { answer: ok ? { ok } : { ok, why: "database" }, now: closed });
      await next;
      expect(store.state().mayOpen, `${wanted.do} ${ok}`).toBe(still);
    }
  }
});

test("what is no state is none, and the last one stays", async () => {
  const { calls, store } = world();
  let at = 0;
  const reads = async (status: number, body: unknown) => { const read = store.read(); await calls[at++]!.answer(status, body); await read; return store.state(); };
  expect(await reads(200, {})).toMatchObject({ now: null, status: "unread" });
  expect(await reads(200, now())).toMatchObject({ status: "read" });
  for (const [status, body] of [[500, null], [200, "text"], [200, { ...now(), mode: "other" }], [200, { ...now(), browsers: null }], [401, {}]] as const) {
    expect(await reads(status, body)).toMatchObject({ now: { mode: "on" }, status: "unread" });
  }
  expect(await reads(404, {})).toMatchObject({ now: null, status: "absent" });
});

test("only an answer of the service says that nothing was done", async () => {
  for (const [status, kind] of [[400, "nothing"], [413, "nothing"], [500, "unknown"], [401, "unknown"], [502, "unknown"], [200, "unknown"]] as const) {
    const { calls, store } = world(), told = store.ask({ do: "on" });
    await calls[0]!.answer(status, { error: "x" });
    // It looks again before it says so.
    await calls[1]!.answer(200, now({ epoch: 7 }));
    expect(await told, `${status}`).toEqual({ kind });
    expect(store.state()).toMatchObject({ now: { epoch: 7 }, busy: null });
  }
  const { calls, store } = world(), told = store.ask({ do: "on" });
  await calls[0]!.answer(200, { answer: { ok: false, why: "changed" }, now: now({ epoch: 9 }) });
  expect(await told).toEqual({ kind: "answer", answer: { ok: false, why: "changed" } });
  expect([calls.length, store.state().now!.epoch]).toEqual([1, 9]);
});

test("one request at a time, and an end waits for none", async () => {
  const { calls, store } = world(), first = store.ask({ do: "set_password", password: "x" });
  expect(store.state().busy).toBe("set_password");
  expect(await store.ask({ do: "on" })).toEqual({ kind: "nothing" });
  expect(calls).toHaveLength(1);
  const end = store.ask({ do: "revoke" });
  expect(calls).toHaveLength(2);
  // Two were under way at once, so neither answer says how it stands. The page looks again.
  await calls[1]!.answer(200, { answer: { ok: true, saved: true }, now: now({ mode: "revoked", open: false }) });
  await calls[0]!.answer(200, { answer: { ok: true }, now: now() });
  await calls.at(-1)!.answer(200, now({ mode: "revoked", open: false, epoch: 2 }));
  if (calls.length > 3) await calls.at(-1)!.answer(200, now({ mode: "revoked", open: false, epoch: 2 }));
  expect([await first, await end].map(told => told.kind)).toEqual(["answer", "answer"]);
  expect(store.state()).toMatchObject({ now: { mode: "revoked", epoch: 2 }, busy: null });
});

test("what was read across an answer does not count, and an end shows while its answer waits", async () => {
  const { calls, store } = world(), read = store.read(), ask = store.ask({ do: "off" });
  await calls[0]!.answer(200, now({ epoch: 1 }));
  expect(store.state().now).toBeNull();
  await calls[2]!.answer(200, now({ mode: "off", open: false }));
  await read;
  expect(store.state()).toMatchObject({ now: { mode: "off" }, busy: "off" });
  const late = store.read();
  await calls[1]!.answer(200, { answer: { ok: true, saved: true }, now: now({ mode: "off", open: false, epoch: 5 }) });
  await ask;
  await calls[3]!.answer(200, now({ epoch: 1 }));
  expect(store.state().now!.epoch).toBe(5);
  await calls[4]!.answer(200, now({ epoch: 6 }));
  await late;
  expect(store.state().now!.epoch).toBe(6);
});

test("it looks again while somebody watches and the page is in sight, and never without the route", async () => {
  const { calls, store } = world(), leave = store.subscribe(() => {});
  await calls[0]!.answer(200, now());
  await vi.advanceTimersByTimeAsync(lookAgainMs);
  expect(calls).toHaveLength(2);
  await calls[1]!.answer(200, now());
  const sight = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  await vi.advanceTimersByTimeAsync(3 * lookAgainMs);
  expect(calls).toHaveLength(2);
  sight.mockRestore();
  document.dispatchEvent(new Event("visibilitychange"));
  expect(calls).toHaveLength(3);
  await calls[2]!.answer(404, {});
  await vi.advanceTimersByTimeAsync(3 * lookAgainMs);
  expect(calls).toHaveLength(3);
  leave();
  expect(vi.getTimerCount()).toBe(0);
});

test("a browser can be added only while access is open and connected", () => {
  for (const [link, is] of [["connected", true], ["connecting", false], ["waiting", false], ["refused", false], ["replaced", false], ["bad_address", false], ["broken", false], ["none", false]] as const) {
    expect([canAddBrowser({ open: true, link }), canAddBrowser({ open: false, link }), hasNoLink({ link })], link).toEqual([is, false, link === "bad_address" || link === "broken"]);
  }
});

test("a new try is told as the same outage, and the kept word never outlives it", async () => {
  const { calls, store } = world();
  let at = 0;
  // The real link and the one for the words.
  const reads = async (more: Partial<RemoteAccess>) => {
    const read = store.read();
    await calls[at++]!.answer(200, now(more));
    await read;
    return [store.state().now!.link, shownLink(store.state().now!)];
  };
  expect(await reads({ link: "connecting" })).toEqual(["connecting", "connecting"]);
  expect(await reads({ link: "waiting" })).toEqual(["waiting", "waiting"]);
  for (let again = 0; again < 3; again++) expect(await reads({ link: "connecting" })).toEqual(["connecting", "waiting"]);
  expect(await reads({ link: "connected" })).toEqual(["connected", "connected"]);
  for (const other of [{ epoch: 2 }, { mode: "off" }] as const) {
    await reads({ link: "waiting" });
    expect(await reads({ link: "connecting", ...other })).toEqual(["connecting", "connecting"]);
  }
  for (const link of ["connected", "none", "refused", "replaced", "bad_address", "broken"] as const) {
    await reads({ link: "waiting" });
    await reads({ link: "connecting" });
    expect(await reads({ link }), link).toEqual([link, link]);
    expect(await reads({ link: "connecting" }), link).toEqual(["connecting", "connecting"]);
  }
});

test("the answer to a request keeps the word of the outage as a look does", async () => {
  const { calls, store } = world(), read = store.read();
  await calls[0]!.answer(200, now({ link: "waiting" }));
  await read;
  const told = store.ask({ do: "delete_old" });
  await calls[1]!.answer(200, { answer: { ok: true }, now: now({ link: "connecting" }) });
  expect(await told).toMatchObject({ kind: "answer" });
  expect([store.state().now!.link, shownLink(store.state().now!)]).toEqual(["connecting", "waiting"]);
});

test("only the words read the kept link", () => {
  for (const link of ["none", "connecting", "connected", "waiting", "replaced", "refused", "bad_address", "broken"] as const) {
    const rest = now({ link }), real: Known = { ...rest, stillAway: false }, kept: Known = { ...rest, stillAway: true };
    expect(shownLink(kept), link).toBe("waiting");
    expect([canAddBrowser(kept), hasNoLink(kept), remoteProblems(kept)], link).toEqual([canAddBrowser(real), hasNoLink(real), remoteProblems(real)]);
  }
});
