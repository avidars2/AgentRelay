// @vitest-environment node
import { afterEach, expect, test, vi } from "vitest";
import type { Intent, Outcome } from "../../contracts";
import { ageMs, beatMs, byeReasons, earlyTexts, largeAgeMs, sizes } from "../contracts/channel";
import { limits } from "../contracts/wire";
import { accountKinds, openRemote, readPlace, remoteText, remoteTiming, type AccountFrame, type AccountLine } from "./source";
import type { Ending } from "../contracts/ends";
import type { Found } from "./keys";
import { cancel, freeze, knock, relay, snapshot, tab, text43, view, workspace, type Tab } from "../../../e2e/support/remote-tab";

const done: Outcome = { status: "confirmed", duplicate: false, version: 2, summary: "Work is frozen." };
const forbidden = { status: "denied", code: "forbidden", message: "This action is not allowed from here. This attempt did nothing." };
// What the page says of a freeze or a pause that was not sent.
const unsent = (message: string) => `${message} ${remoteText.use}`;
const tabs: Tab[] = [];
const open = async (given?: Parameters<typeof tab>[0]) => {
  const page = await tab(given);
  tabs.push(page);
  return page;
};
const online = async (given?: Parameters<typeof tab>[0]) => {
  const page = await open(given);
  await page.online();
  expect(page.now).toEqual({ state: "online" });
  return page;
};
// The result of an action once it is there, else null.
function watch(result: Promise<Outcome>) {
  const seen: { outcome: Outcome | null } = { outcome: null };
  void result.then(outcome => { seen.outcome = outcome; });
  return seen;
}
afterEach(() => {
  for (const page of tabs.splice(0)) {
    page.source.close();
    // Nothing stays behind a page that was closed.
    for (const wire of page.wires) wire.close();
    expect([page.time.pending, page.wakes.size]).toEqual([0, 0]);
  }
  vi.restoreAllMocks();
});

// --- The start ---

test("the page connects with the three names, waits for the view, and only then is live", async () => {
  const page = await open();
  expect(page.now).toEqual({ state: "reconnecting", reason: remoteText.connecting });
  expect([page.wire.address, page.wire.names]).toEqual([relay, ["agentrelay.channel.1", workspace, knock]]);
  expect(page.wire.binaryType).toBe("arraybuffer");
  const first = page.source.snapshot();
  await page.open();
  expect(page.now).toEqual({ state: "reconnecting", cause: "view", connected: true, reason: "Connected. Waiting for the view." });
  // Also for minutes, as long as the service sends its beats.
  await page.live(240_000);
  expect([page.now.reason, page.wires.length]).toEqual([remoteText.waiting, 1]);
  page.wire.say(snapshot());
  await page.idle();
  expect(page.now).toEqual({ state: "online" });
  expect((await first).name).toBe("Studio");
  expect((await page.source.snapshot()).version).toBe(1);
});

test("nothing starts inside a frame: no record is read and no connection made", async () => {
  const page = await open({ outside: { framed: () => true } });
  await page.pass(3_600_000);
  page.source.reconnect();
  page.wake();
  expect([page.now, page.reads, page.wires.length]).toEqual([{ state: "error", reason: remoteText.framed }, 0, 0]);
});

test("a browser that does not say whether the page is in a frame counts as one", () => {
  vi.stubGlobal("window", { get top() { throw Error("no"); }, self: null });
  const seen: unknown[] = [];
  const source = openRemote({} as never, undefined, { onWake: () => () => {} });
  source.watchConnection(next => { seen.push(next); });
  source.close();
  vi.unstubAllGlobals();
  expect(seen).toEqual([{ state: "error", reason: remoteText.framed }]);
});

test("without a record there is no connection, no retry and the text of the design", async () => {
  const cases = [["none", "This browser is not enrolled, or it has forgotten its enrolment. Safari deletes it after seven days without a visit. " +
    "You can add it again only at the computer."], ["unreadable", remoteText.unreadable]] as const;
  for (const [record, reason] of cases) {
    const page = await open({ record });
    void page.source.snapshot().catch(() => {});
    await page.pass(3_600_000);
    page.source.reconnect();
    page.wake();
    await page.idle();
    expect([page.now, page.reads, page.wires.length]).toEqual([{ state: "error", reason }, 1, 0]);
    expect(await page.source.submit(freeze)).toMatchObject({ status: "denied", message: unsent(remoteText.notConnected) });
  }
});

test("a browser that is enrolled elsewhere or has no Web Crypto makes no connection", async () => {
  const other = await open({ rooms: `${text43(8)} ${text43(9)}` });
  expect([other.now.reason, other.wires.length]).toEqual([remoteText.elsewhere, 0]);
  const old = await open({ outside: { able: () => false } });
  expect([old.now.reason, old.reads, old.wires.length]).toEqual(["This browser is too old for remote access.", 0, 0]);
  const second = await open({ rooms: `${text43(8)} ${workspace}` });
  expect(second.wires.length).toBe(1);
});

const page = (address: unknown, rooms: unknown = workspace, times = 1) => ({ querySelectorAll: (query: string) =>
  Array.from({ length: times }, () => ({ getAttribute: () => query.includes("agentrelay-relay") ? address : rooms })) }) as unknown as Document;
test("the two tags are checked again in the page", () => {
  const good = ["wss://agents.example.com", "wss://agents.example.com:8443", "wss://a", "ws://localhost:3000", "ws://127.0.0.1:9", "ws://localhost"];
  for (const address of good) expect(readPlace(page(address)), address).toEqual({ address, workspaces: [workspace] });
  const bad = [null, "", "wss://agents..example.com", "agents.example.com", "https://agents.example.com", "ws://agents.example.com", "ws://192.168.0.2:80", "ws://127.0.0.1.example.com",
    "ws://localhost.example.com", "WSS://agents.example.com", "wss://Agents.example.com", "wss://agents.example.com/", "wss://agents.example.com/x", "wss://agents.example.com?x",
    "wss://agents.example.com#x", "wss://me@agents.example.com", "wss://me:x@agents.example.com", "wss://agents.example.com:443", "wss://agents.example.com:0", "wss://agents.example.com:65536",
    "wss://agents.example.com:08443", " wss://agents.example.com", "wss://agents.example.com ", "wss://agents.example.com\n", "wss://agents.example.com.", "wss://-", "wss://[::1]", "ws://[::1]:3000",
    "wss://1", "wss://0x7f.1", "wss://a b", "wss://é.example.com", `wss://${"a".repeat(260)}`, "javascript:alert(1)"];
  for (const address of bad) expect(readPlace(page(address)), String(address)).toBeNull();
  const sixteen = Array.from({ length: 16 }, (_, i) => text43(i + 1));
  expect(readPlace(page(relay, sixteen.join(" ")))?.workspaces).toEqual(sixteen);
  for (const rooms of [null, "", " ", ` ${workspace}`, `${workspace} `, `${text43(1)}  ${text43(2)}`, `${text43(1)},${text43(2)}`, `${text43(1)}\n${text43(2)}`, workspace.slice(1), `${workspace}A`,
    `${workspace.slice(1)}=`, `${"A".repeat(42)}B`, `${workspace} ${workspace}`, [...sixteen, text43(99)].join(" ")]) {
    expect(readPlace(page(relay, rooms)), String(rooms)).toBeNull();
  }
  // None, or two of which one was put in by somebody else.
  for (const times of [0, 2]) expect(readPlace(page(relay, workspace, times))).toBeNull();
});
test("an error at the start is told, and an old browser is named before the tags are read", async () => {
  const broken = () => { throw TypeError("no such function"); };
  const page = await open({ outside: { page: broken } });
  expect([page.now, page.wires.length]).toEqual([{ state: "error", reason: remoteText.failed }, 0]);
  const old = await open({ outside: { able: () => false, page: broken } });
  expect(old.now).toEqual({ state: "error", reason: remoteText.tooOld });
});

test("a wrong tag makes no connection, and none leads to the local source", async () => {
  for (const given of [{ address: "ws://agents.example.com" }, { rooms: "x" }, { rooms: null }]) {
    const page = await open(given);
    await page.pass(600_000);
    expect([page.now, page.reads, page.wires.length]).toEqual([{ state: "error", reason: remoteText.tags }, 0, 0]);
  }
});

// --- Connecting again ---

test("every end leads to the same wait, whatever code the relay gives", async () => {
  const waits: number[][] = [];
  for (const code of [undefined, 1000, 1001, 1006, 4100, 4101, 4103, 4104, 4105, 4202, 4500]) {
    const page = await open({ random: 0.5 });
    const own: number[] = [];
    for (let i = 0; i < 9; i++) {
      const from = page.time.clocks.steady();
      const count = page.wires.length;
      page.wire.drop(code);
      while (page.wires.length === count) await page.pass(250);
      own.push(page.time.clocks.steady() - from);
      expect(page.now, `${code}`).toEqual({ state: i < 3 ? "reconnecting" : "offline", reason: i < 3 ? remoteText.lost : remoteText.offline });
    }
    waits.push(own);
  }
  // 1 second doubled up to 60, and here a quarter more each time.
  for (const own of waits) expect(own).toEqual([1_250, 2_500, 5_000, 10_000, 20_000, 40_000, 75_000, 75_000, 75_000]);
});

test("the random part is from nothing up to half", async () => {
  for (const [random, wait] of [[0, 1_000], [0.999, 1_499.5]] as const) {
    const page = await open({ random });
    page.wire.drop();
    await page.pass(wait - 1);
    expect(page.wires.length).toBe(1);
    await page.pass(1);
    expect(page.wires.length).toBe(2);
  }
});

test("the wait begins at one second again only after a channel has held for 60 seconds", async () => {
  for (const [held, wait] of [[59_999, 4_000], [60_000, 1_000]] as const) {
    const page = await open();
    page.wire.drop();
    await page.pass(1_000);
    page.wire.drop();
    await page.pass(2_000);
    expect(page.wires.length).toBe(3);
    await page.online();
    await page.live(held);
    await page.cut();
    await page.pass(wait - 1);
    expect(page.wires.length, `${held}`).toBe(3);
    await page.pass(1);
    expect(page.wires.length).toBe(4);
  }
});

test("a WebSocket that never opens is given up after ten seconds, and a handshake too", async () => {
  const page = await open();
  await page.pass(9_999);
  expect(page.wire.closed).toBe(false);
  await page.pass(1);
  expect([page.wires[0]!.closed, page.now.state]).toEqual([true, "reconnecting"]);
  await page.pass(1_000);
  expect(page.wires.length).toBe(2);
  page.wire.holds.down = true;
  await page.open();
  await page.pass(10_001);
  expect([page.wires[1]!.closed, page.wires[1]!.sent.length]).toEqual([true, 1]);
  // An old WebSocket that opens after all changes nothing.
  expect(page.wires[0]!.onopen).toBeNull();
});

test("a relay that names another subprotocol or agrees an extension gets no handshake", async () => {
  for (const [protocol, extensions] of [["", ""], [knock, ""], [workspace, ""], ["agentrelay.channel.1", "permessage-deflate"]] as const) {
    const page = await open();
    page.wire.accept(protocol, extensions);
    await page.idle();
    expect([page.wire.sent.length, page.wire.closed, page.now.state], protocol).toEqual([0, true, "reconnecting"]);
  }
});

test("a WebSocket that cannot be made is one more end", async () => {
  let made = 0;
  const page = await open({ outside: { socket() { made++; throw Error("no"); } } });
  await page.pass(1_000);
  await page.pass(2_000);
  expect([made, page.now.reason]).toEqual([3, remoteText.lost]);
});

test("a line that stalls after 40 seconds has not held for 60, though it ends later", async () => {
  const page = await open();
  page.wire.drop();
  await page.pass(1_000);
  page.wire.drop();
  await page.pass(2_000);
  await page.online();
  await page.live(40_000);
  const { wire } = page;
  while (!wire.closed) await page.pass(1);
  await page.pass(3_998);
  expect(page.wires.length).toBe(3);
  await page.pass(2);
  expect(page.wires.length).toBe(4);
}, 30_000);

test("a sealed goodbye is told in words and leads to the same wait", async () => {
  const cases = [["expired", "reconnecting", remoteText.bye.expired], ["slow", "reconnecting", remoteText.bye.slow], ["busy", "reconnecting", remoteText.bye.busy],
    ["shutdown", "offline", remoteText.bye.shutdown], ["tabs", "reconnecting", remoteText.bye.tabs], ["removed", "reconnecting", remoteText.ended]] as const;
  for (const [reason, state, words] of cases) {
    const page = await online();
    page.wire.service!.goodbye(reason);
    await page.idle();
    expect(page.now, reason).toEqual({ state, reason: words!.join(" "), ...(reason === "tabs" && { cause: "tabs" }) });
    // Never the sign-in screen, whose words are for the computer itself.
    expect(page.seen.some(item => item.state === "signed_out")).toBe(false);
    // What such a session showed is not given out again.
    expect(page.store.current() === null, reason).toBe(reason === "removed");
    await page.pass(999);
    expect(page.wires.length).toBe(1);
    await page.pass(1);
    expect(page.wires.length, reason).toBe(2);
  }
});

test("a new connection makes new keys and shows no old view as live", async () => {
  const page = await online();
  await page.cut();
  await page.pass(1_000);
  await page.open();
  expect([page.now.state, page.now.reason, page.store.current()?.version]).toEqual(["reconnecting", remoteText.waiting, 1]);
  // The delta fits the old view. Nothing of this connection says that it is still right.
  page.wire.say({ type: "delta", now: 1, delta: { from: 1, to: 2, set: { frozen: true }, upsert: {}, remove: {}, order: {} } });
  await page.idle();
  expect([page.store.current()?.version, page.now.reason]).toEqual([1, remoteText.mismatch]);
  expect(page.wires[0]!.sent[0]).not.toEqual(page.wires[1]!.sent[0]);
});

test("Try now connects at once, once, and does nothing on an open connection", async () => {
  const page = await open();
  for (let i = 0; i < 6; i++) {
    page.wire.drop();
    await page.pass(60_000);
  }
  page.wire.drop();
  expect(page.now.state).toBe("offline");
  const count = page.wires.length;
  page.source.reconnect();
  page.source.reconnect();
  expect([page.wires.length, page.now.reason]).toEqual([count + 1, remoteText.connecting]);
  // The wait that was running is gone.
  await page.pass(9_000);
  expect(page.wires.length).toBe(count + 1);
  await page.online();
  page.source.reconnect();
  expect(page.wires.length).toBe(count + 1);
});

test("after Try now the wait from before makes no second connection", async () => {
  const page = await online();
  await page.cut();
  page.source.reconnect();
  await page.online();
  await page.pass(5_000);
  expect([page.wires.length, page.now.state]).toEqual([2, "online"]);
});

test("closing ends the connection, tells what is unanswered, and starts nothing again", async () => {
  const page = await online();
  const result = page.source.submit(freeze);
  await page.idle();
  page.source.close();
  page.source.close();
  page.source.reconnect();
  await page.pass(600_000);
  expect([page.wires.length, page.wire.closed, (await result).status]).toEqual([1, true, "unknown"]);
  const waiting = await open();
  const first = waiting.source.snapshot();
  waiting.source.close();
  await expect(first).rejects.toThrow(remoteText.closed);
  expect(waiting.wire.closed).toBe(true);
  // While the storage still answers.
  let answer = (_: Found) => {};
  const early = await open({ outside: { record: () => new Promise(give => { answer = give; }) } });
  early.source.close();
  answer(early.record);
  await early.idle();
  expect(early.wires.length).toBe(0);
});

// --- Live, updating, offline ---

const large = (version: number) => snapshot(version, { name: "x".repeat(200_000) });

test("the page is live for at most 60 seconds after the last word of the service, and then connects again", async () => {
  const page = await online();
  await page.live(60_000);
  const left = page.time.clocks.steady();
  // The relay holds back everything from now on.
  page.wire.holds.down = true;
  while (page.now.state === "online") await page.pass(1);
  expect(page.time.clocks.steady() - left).toBeLessThanOrEqual(ageMs + 1);
  expect([page.wires[0]!.closed, page.now.reason]).toEqual([true, remoteText.lost]);
}, 60_000);

test("under the longer bound the page says that it is updating, and never that it is live", async () => {
  const page = await online();
  await page.live(20_000);
  const last = page.time.clocks.steady();
  await page.pass(50_000);
  // The frames name what the service had heard before.
  const heard = page.wire.service!;
  page.wire.holds.up = true;
  page.wire.say(large(2));
  await page.idle();
  expect([page.store.current()?.version, page.now.state]).toEqual([2, "online"]);
  while (page.now.state === "online") await page.pass(1);
  expect(page.now).toEqual({ state: "reconnecting", cause: "view", connected: true, reason: "Updating. What you see can be two minutes old." });
  expect(page.time.clocks.steady() - last).toBeLessThanOrEqual(ageMs + 1);
  expect(page.wire.closed).toBe(false);
  // Once the service has heard more, the page is live again.
  page.wire.release("up");
  expect(heard.ending).toBeNull();
  page.wire.beat();
  await page.idle();
  await page.pass(1_000);
  expect(page.now).toEqual({ state: "online" });
}, 60_000);

test("an updating page that hears nothing more goes offline by the longer bound", async () => {
  const page = await online();
  await page.live(20_000);
  const last = page.time.clocks.steady();
  await page.pass(40_000);
  page.wire.holds.up = true;
  page.wire.say(large(2));
  await page.idle();
  page.wire.holds.down = true;
  while (!page.wires[0]!.closed) await page.pass(500);
  expect(page.time.clocks.steady() - last).toBeLessThanOrEqual(largeAgeMs + 500);
  expect(page.seen.map(item => item.state)).toEqual(["reconnecting", "reconnecting", "online", "reconnecting", "reconnecting"]);
}, 60_000);

test("a tab that slept looks at its clocks when it wakes, by each clock alone", async () => {
  for (const [wall, steady] of [[3_600_000, 0], [0, 3_600_000], [ageMs + 1, 0]] as const) {
    const page = await online();
    page.time.sleep(wall, steady);
    page.wake();
    expect([page.now.state, page.wire.closed], `${wall} ${steady}`).toEqual(["reconnecting", true]);
  }
  const short = await online();
  short.time.sleep(ageMs - 1);
  short.wake();
  expect(short.now.state).toBe("online");
  // A wall clock that is set back does not help: the steady one goes on.
  const back = await online();
  back.time.sleep(-3_600_000, ageMs + 1);
  back.wake();
  expect(back.wire.closed).toBe(true);
});

test("a computer that slept by the wall clock alone, without any event, leaves an old view live for at most five seconds", async () => {
  const page = await online();
  await page.live(beatMs);
  page.time.sleep(3_600_000, 0);
  await page.pass(5_000);
  expect([page.now.state, page.wire.closed]).toEqual(["reconnecting", true]);
});

test("a request for a fresh view that was never sent ends the connection at once", async () => {
  const page = await online();
  page.web.hold();
  page.wire.beat();
  await page.idle();
  // The answer to the beat is being sealed, so the request waits behind it.
  page.wire.say({ type: "delta", now: 1, delta: { from: 4, to: 5, set: {}, upsert: {}, remove: {}, order: {} } });
  await page.idle();
  await page.pass(19_999);
  expect(page.wire.closed).toBe(false);
  await page.pass(1);
  expect(page.wires[0]!.closed).toBe(true);
  page.web.go();
});

test("a gap in the updates asks once for a fresh view, and the page is not live until it comes", async () => {
  const page = await online();
  const delta = (from: number, to: number) => ({ type: "delta", now: 1, delta: { from, to, set: {}, upsert: {}, remove: {}, order: {} } });
  page.wire.say(delta(4, 5));
  page.wire.say(delta(5, 6));
  await page.idle();
  expect(page.wire.texts.filter(text => text.type === "resync")).toEqual([{ type: "resync" }]);
  expect(page.now).toEqual({ state: "reconnecting", cause: "view", connected: true, reason: remoteText.waiting });
  page.wire.say(snapshot(6));
  await page.idle();
  expect([page.now.state, page.store.current()?.version]).toEqual(["online", 6]);
  page.wire.say(delta(8, 9));
  await page.idle();
  await page.live(remoteTiming.freshMs - 1);
  expect(page.wire.closed).toBe(false);
  await page.pass(1);
  expect(page.wires[0]!.closed).toBe(true);
});

// The next WebSocket of the page, after whatever wait.
const next = async (page: Tab) => { while (page.wire.closed) await page.pass(1_000); };
// A connection whose view does not arrive before the page's own deadline.
const slowly = async (page: Tab) => {
  await next(page);
  const { wire } = page;
  await page.open();
  wire.holds.down = true;
  await page.pass(ageMs + 1);
  expect(wire.closed).toBe(true);
};
test("after five views in a row that took too long the page stops, and Try now starts again", async () => {
  const page = await open();
  for (let i = 1; i <= 4; i++) {
    await slowly(page);
    expect(page.now.reason).not.toBe(remoteText.slow);
    // One that is cut is no slow one, before or after the handshake.
    await next(page);
    page.wire.drop();
    await next(page);
    await page.open();
    await page.cut();
  }
  await slowly(page);
  expect(page.now).toEqual({ state: "offline", reason: remoteText.slow });
  const count = page.wires.length;
  await page.pass(3_600_000);
  expect(page.wires.length).toBe(count);
  page.source.reconnect();
  expect(page.wires.length).toBe(count + 1);
  await slowly(page);
  expect(page.now.reason).not.toBe(remoteText.slow);
});

test("a view that comes and then stalls does not take the slow views back", async () => {
  const page = await open();
  for (let i = 0; i < 4; i++) await slowly(page);
  await next(page);
  await page.online();
  await page.live(40_000);
  const { wire } = page;
  while (!wire.closed) await page.pass(1_000);
  await slowly(page);
  expect(page.now).toEqual({ state: "offline", reason: remoteText.slow });
});

test("a view that came too old counts as a slow one, and a break of the relay does not", async () => {
  for (const [by, stops] of [["age", true], ["deadline", true], ["closed", false], ["tag", false]] as const) {
    let over: ((ending: Ending) => void) | null = null;
    const page = await open({ outside: { open(options) {
      over = options.onEnd;
      queueMicrotask(() => options.onOpen(new Uint8Array(32)));
      return { page: "live", heard: 0, ending: null, receive() {}, say: () => null, look() {}, closed() {}, leave() {} };
    } } });
    for (let i = 0; i < 5; i++) {
      page.wire.protocol = "agentrelay.channel.1";
      page.wire.onopen!({} as never);
      await page.idle();
      over!({ by });
      const { length } = page.wires;
      for (let seconds = 0; seconds < 20 && page.wires.length === length; seconds++) await page.pass(1_000);
    }
    expect(page.now.reason === remoteText.slow, by).toBe(stops);
  }
});

test("the count of slow views starts again after 60 seconds with a view", async () => {
  for (const [held, stops] of [[59_999, true], [60_000, false]] as const) {
    const page = await open();
    for (let i = 0; i < 4; i++) await slowly(page);
    await next(page);
    await page.online();
    await page.live(held);
    await page.cut();
    await slowly(page);
    expect(page.now.reason === remoteText.slow, `${held}`).toBe(stops);
  }
});

test("what has arrived before the socket closes is still read, in order, and nothing is sent after it", async () => {
  const page = await online();
  // All of it arrives before the page has opened the first frame. The answer to the beat has nowhere to go.
  const sent = page.wire.sent.length;
  page.wire.beat();
  page.wire.service!.goodbye("busy");
  expect([page.wire.closed, page.now.state]).toEqual([true, "online"]);
  expect(await page.source.submit(freeze)).toMatchObject({ status: "denied", message: unsent(remoteText.notConnected) });
  await page.idle();
  expect([page.now.reason, page.wire.sent.length]).toEqual([remoteText.bye.busy!.join(" "), sent]);
  for (const [status, body] of [[200, done], [403, forbidden]] as const) {
    const answered = await online();
    const result = answered.source.submit(freeze);
    await answered.idle();
    answered.wire.say({ type: "reply", id: answered.wire.last("intent")!.id, status, body });
    answered.wire.drop();
    // A browser says it once. A second time changes nothing.
    answered.wire.onclose!({} as never);
    await answered.idle();
    expect([await result, answered.now.reason], `${status}`).toEqual([body, remoteText.lost]);
  }
  // A gap needs a fresh view, which no longer comes. The goodbye behind it is read all the same.
  const gap = await online();
  gap.wire.say({ type: "delta", now: 1, delta: { from: 4, to: 5, set: {}, upsert: {}, remove: {}, order: {} } });
  gap.wire.service!.goodbye("shutdown");
  await gap.idle();
  expect(gap.now.reason).toBe(remoteText.bye.shutdown!.join(" "));
});

test("a fifth page hears only the goodbye behind its welcome, and reads it though the socket closes in the same turn", async () => {
  const heard: string[] = [];
  const page = await open({ listener: { frame: ({ type }) => { heard.push(type); }, goodbye: reason => { heard.push(reason); return "again"; } } });
  const { wire } = page;
  wire.arrived = () => wire.service!.goodbye("tabs");
  await page.open();
  expect([wire.closed, heard, page.now]).toEqual([true, ["tabs"], { state: "reconnecting", cause: "tabs", reason: remoteText.bye.tabs!.join(" ") }]);
});

test("a socket that closes with nothing to read ends the connection at once, and a frame that is being sealed is not sent", async () => {
  const page = await online();
  page.web.hold();
  const result = page.source.submit(cancel);
  page.wire.drop();
  expect(page.now.reason).toBe(remoteText.lost);
  page.web.go();
  await page.idle();
  expect(await result).toEqual({ status: "denied", code: "unavailable", message: remoteText.notSent });
});

test("Web Crypto that hangs holds a closed connection for two seconds, by a timer or at a wake", async () => {
  for (const how of ["timer", "wake"]) {
    const page = await online();
    page.web.stall();
    page.wire.beat();
    page.wire.drop();
    await page.pass(2_000);
    expect(page.now.state).toBe("online");
    if (how === "timer") await page.pass(1);
    else {
      page.time.sleep(1);
      page.wake();
    }
    expect(page.now.reason, how).toBe(remoteText.lost);
  }
});

// --- What others throw or call in their callbacks ---

test("a connection that a listener asks for and that fails at once leaves one wait", async () => {
  let made = 0;
  const act: { call: (() => void) | null } = { call: null };
  const page = await online({ listener: { frame() {}, goodbye() { act.call!(); return "again"; } } });
  act.call = () => {
    page.fails = true;
    page.source.reconnect();
    made++;
  };
  page.wire.service!.goodbye("busy");
  await page.idle();
  expect([made, page.time.pending]).toEqual([1, 1]);
});

test("what a listener, a watcher or the store throws stops neither the next connection nor the answer to an action", async () => {
  for (const who of ["listener", "watcher", "store"]) {
    const broken = () => { throw Error("mine"); };
    const page = await online({ listener: { frame() {}, goodbye: () => who === "listener" ? broken() : "again" } });
    if (who === "watcher") {
      let calls = 0;
      page.source.watchConnection(() => { if (calls++) broken(); });
    }
    if (who === "store") page.store.clear = broken;
    const result = watch(page.source.submit(freeze));
    await page.idle();
    page.wire.service!.goodbye("idle");
    await page.idle();
    expect([page.now.state, result.outcome?.status], who).toEqual(["reconnecting", "unknown"]);
    await page.pass(1_000);
    await page.online();
    expect([page.wires.length, page.now.state], who).toEqual([2, "online"]);
  }
});

test("reconnect() and close() inside a callback leave one connection or none", async () => {
  for (const who of ["listener", "watcher"]) {
    const act: { call: (() => void) | null } = { call: null };
    const page = await online({ listener: { frame() {}, goodbye() { if (who === "listener") act.call?.(); return "again"; } } });
    page.source.watchConnection(({ state }) => { if (who === "watcher" && state === "reconnecting") act.call?.(); });
    act.call = () => page.source.reconnect();
    page.wire.service!.goodbye("busy");
    await page.idle();
    expect([page.wires.length, page.now.reason], who).toEqual([2, remoteText.connecting]);
    await page.online();
    await page.pass(5_000);
    expect([page.wires.length, page.now.state], who).toEqual([2, "online"]);
    act.call = () => page.source.close();
    page.wire.service!.goodbye("busy");
    await page.idle();
    expect(page.time.pending, who).toBe(0);
    await page.pass(120_000);
    expect([page.wires.length, page.time.pending], who).toEqual([2, 0]);
  }
});

// --- Actions ---

test("an action is handed over at the press under the name of the relay, and its answer is shown", async () => {
  const joined: [text: string, seen: number][] = [];
  const page = await online({ joined: (text, seen) => { joined.push([text, seen]); } });
  joined.length = 0;
  const result = page.source.submit(freeze);
  // Its place in the queue is taken before the call is over, with the two frames that were opened by then.
  expect(joined.map(([text, seen]) => [(JSON.parse(text) as { type: string }).type, seen])).toEqual([["intent", 2]]);
  page.wire.beat();
  await page.idle();
  const sent = page.wire.last("intent")!;
  expect(JSON.parse(sent.body)).toEqual({ ...freeze, operationId: "relay:op-1" });
  expect(Object.keys(sent).sort()).toEqual(["body", "id", "type"]);
  await page.answer(200, done);
  expect(await result).toEqual(done);
  void page.source.submit({ ...freeze, operationId: "relay:mine" });
  await page.idle();
  expect(JSON.parse(page.wire.last("intent")!.body).operationId).toBe("relay:mine");
});

test("answers join their own action", async () => {
  const page = await online();
  const [one, two] = [page.source.submit(freeze), page.source.submit(cancel)];
  await page.idle();
  const [first, second] = page.wire.texts.filter(text => text.type === "intent").map(text => text.id as number);
  await page.answer(200, { ...done, summary: "two" }, second);
  await page.answer(200, { ...done, summary: "one" }, first);
  expect([await one, await two]).toEqual([{ ...done, summary: "one" }, { ...done, summary: "two" }]);
  // A second answer to the same action, or to one that was never sent, is no answer of this service.
  await page.answer(200, done, first);
  expect([page.now.reason, page.wire.closed]).toEqual([remoteText.mismatch, true]);
});

test("a refusal is a refusal, and what the service cannot say is unknown", async () => {
  const cases: [number, unknown, Outcome][] = [
    [403, forbidden, forbidden as Outcome],
    [429, { status: "denied", code: "failed", message: "Too many." }, { status: "denied", code: "failed", message: "Too many." }],
    [401, { error: "session" }, { status: "denied", code: "expired", message: remoteText.session }],
    [400, { error: "form" }, { status: "denied", code: "failed", message: remoteText.refused }],
    [504, { status: "unknown", message: "The service took too long to answer." }, { status: "unknown", message: "The service took too long to answer." }],
    [500, { error: "internal" }, { status: "unknown", message: remoteText.noResult }],
    // Forms that do not fit together are no result.
    [200, { error: "x" }, { status: "unknown", message: remoteText.noResult }], [403, done, { status: "unknown", message: remoteText.noResult }],
    [500, forbidden, { status: "unknown", message: remoteText.noResult }], [200, null, { status: "unknown", message: remoteText.noResult }]
  ];
  for (const [status, body, outcome] of cases) {
    const page = await online();
    const result = page.source.submit(freeze);
    await page.idle();
    await page.answer(status, body);
    expect(await result, `${status} ${JSON.stringify(body)}`).toEqual(outcome);
  }
});

test("a refusal of a retry leaves an action in doubt unknown, until the service answers it", async () => {
  const page = await online();
  const first = page.source.submit(cancel);
  await page.idle();
  await page.live(20_000);
  expect((await first).status).toBe("unknown");
  const inDoubt = { status: "unknown", message: remoteText.uncertain };
  for (const [status, body] of [[403, forbidden], [401, { error: "session" }], [429, { status: "denied", code: "failed", message: "Too many. Nothing was sent." }], [413, { error: "size" }]] as const) {
    const retry = page.source.submit(cancel);
    await page.idle();
    await page.answer(status, body);
    expect(await retry, `${status}`).toEqual(inDoubt);
  }
  expect(remoteText.uncertain).not.toMatch(/nothing was/i);
  // Not connected at the retry: the same.
  await page.cut();
  expect(await page.source.submit(cancel)).toEqual(inDoubt);
  await page.pass(1_000);
  await page.online();
  const settled = page.source.submit(cancel);
  await page.idle();
  await page.answer(200, { ...done, duplicate: true });
  expect(await settled).toEqual({ ...done, duplicate: true });
  // Now a refusal is plain again.
  const later = page.source.submit(cancel);
  await page.idle();
  await page.answer(403, forbidden);
  expect(await later).toEqual(forbidden);
});

test("a second press while the first has no answer is in doubt as well", async () => {
  const page = await online();
  void page.source.submit(cancel);
  const second = page.source.submit(cancel);
  await page.idle();
  await page.answer(403, forbidden);
  expect(await second).toEqual({ status: "unknown", message: remoteText.uncertain });
});

test("attempts of one operation that overlap leave it in doubt until the service answers it with 200", async () => {
  const page = await online();
  const inDoubt = { status: "unknown", message: remoteText.uncertain };
  const [first, second] = [page.source.submit(cancel), page.source.submit({ ...cancel, operationId: `relay:${cancel.operationId}` })];
  await page.idle();
  const ids = page.wire.texts.filter(text => text.type === "intent").map(text => text.id as number);
  await page.answer(403, forbidden, ids[0]);
  // The other one is still under way, under the other spelling of the same name.
  expect(await first).toEqual(inDoubt);
  await page.live(20_000);
  expect((await second).status).toBe("unknown");
  for (const operationId of [cancel.operationId, `relay:${cancel.operationId}`]) {
    const third = page.source.submit({ ...cancel, operationId });
    await page.idle();
    await page.answer(403, forbidden);
    expect(await third).toEqual(inDoubt);
  }
  // An attempt that never left does not take the doubt away either.
  page.web.hold();
  void page.source.history({}).catch(() => {});
  const late = page.source.submit(cancel);
  await page.cut();
  page.web.go();
  expect(await late).toEqual(inDoubt);
});

test("a late answer to an old attempt does not take the doubt of a new one", async () => {
  const page = await online();
  const press = async () => {
    const result = page.source.submit(cancel);
    await page.idle();
    return { result, id: page.wire.last("intent")!.id };
  };
  const [first, second] = [await press(), await press()];
  await page.answer(200, done, first.id);
  const third = await press();
  await page.answer(200, done, second.id);
  await page.live(20_000);
  expect((await third.result).status).toBe("unknown");
  const { result } = await press();
  await page.answer(403, forbidden);
  expect(await result).toEqual({ status: "unknown", message: remoteText.uncertain });
});

test("after 20 seconds without an answer the page says until when the action can still start", async () => {
  const page = await online();
  await page.pass(500);
  page.wire.holds.up = true;
  const result = watch(page.source.submit(cancel));
  await page.pass(19_999);
  expect(result.outcome).toBeNull();
  await page.pass(1);
  // Pressed half a second after 14:02:00 UTC. Rounded up, so it never names a time that is too early.
  const until = new Date(Date.UTC(2026, 11, 25, 14, 3, 1)).toLocaleTimeString("en-GB");
  expect(result.outcome).toEqual({ status: "unknown",
    message: `No answer. It can still start until ${until}. After that it has started, or it will not. Look at the fresh view, or retry.` });
  expect(page.wire.closed).toBe(false);
});

test("each clock alone takes an action back when the tab wakes, before the end of the connection is told", async () => {
  for (const [wall, steady] of [[20_000, 0], [0, 20_000], [ageMs + 1, 0]] as const) {
    const page = await online();
    const result = watch(page.source.submit(cancel));
    await page.idle();
    page.time.sleep(wall, steady);
    page.wake();
    await page.idle();
    expect((result.outcome as { message: string } | null)?.message, `${wall} ${steady}`).toMatch(/^No answer\. /);
  }
});

test("a freeze and a pause without an answer are told as not confirmed after 10 seconds", async () => {
  const pause = { operationId: "op-3", expectedVersion: 1, kind: "pause", agentId: "a", paused: true, policyVersion: 1 } as Intent;
  for (const intent of [freeze, pause]) {
    const page = await online();
    page.wire.holds.up = true;
    const result = watch(page.source.submit(intent));
    await page.pass(9_999);
    expect(result.outcome).toBeNull();
    await page.pass(1);
    expect(result.outcome).toMatchObject({ status: "unknown" });
    expect((result.outcome as { message: string }).message).toMatch(/^Not confirmed\. Use the computer that runs AgentRelay if you can\. It can still start until \d\d:\d\d:\d\d\./);
  }
});

test("when the service has named the frame, the page says that the computer has received it, and never that it is over", async () => {
  const page = await online();
  const [action, stop] = [watch(page.source.submit(cancel)), watch(page.source.submit({ ...freeze }))];
  await page.idle();
  // The beat names both frames. The answers never come.
  page.wire.beat();
  await page.idle();
  await page.pass(20_000);
  expect(action.outcome).toEqual({ status: "unknown", message: remoteText.received });
  expect(stop.outcome).toEqual({ status: "unknown", message: `${remoteText.notConfirmed} ${remoteText.received}` });
  // A late answer changes nothing that was told, and is no fault.
  await page.answer(200, done);
  expect(page.now.state).toBe("online");
});

test("an action that is not sealed in time is taken back and never leaves", async () => {
  const page = await online();
  page.web.hold();
  // One is being sealed and the others wait behind it.
  const history = page.source.history({}).catch((error: Error) => error.message);
  const waiting = [watch(page.source.submit(cancel)), watch(page.source.submit(freeze))];
  await page.pass(10_000);
  expect(waiting.map(item => item.outcome)).toEqual([null, { status: "denied", code: "unavailable", message: unsent(remoteText.late) }]);
  page.wire.holds.up = false;
  await page.pass(9_999);
  expect(waiting[0]!.outcome).toBeNull();
  const before = page.wire.sent.length;
  await page.pass(1);
  // The one under way could not be taken out of the queue, so the connection ended. That does
  // not wait for Web Crypto.
  expect([page.wires[0]!.closed, waiting[0]!.outcome === null]).toEqual([true, false]);
  page.web.go();
  await page.idle();
  expect([page.wire.sent.length, page.wires[0]!.closed]).toEqual([before, true]);
  expect(waiting[0]!.outcome).toMatchObject({ status: "denied", code: "unavailable" });
  expect((waiting[0]!.outcome as { message: string }).message).toMatch(/Nothing was sent\.$/);
  expect(await history).toBe(remoteText.history);
  expect(page.wire.texts.some(text => text.type === "intent")).toBe(false);
});

test("an action that waits behind another is taken back alone, and the connection goes on", async () => {
  const page = await online();
  page.web.hold();
  const text = page.wire;
  // An action of 20 seconds is being sealed, and a freeze of 10 seconds waits behind it.
  const first = watch(page.source.submit(cancel));
  const stop = watch(page.source.submit(freeze));
  await page.pass(10_000);
  expect(stop.outcome).toMatchObject({ status: "denied", message: unsent(remoteText.late) });
  page.web.go();
  await page.idle();
  await page.answer(200, done);
  expect([first.outcome, text.closed, text.texts.filter(item => item.type === "intent").length]).toEqual([done, false, 1]);
});

test("a tab that slept while an action was sealed does not send it when it wakes", async () => {
  for (const [slept, leaves] of [[19_999, true], [20_000, false]] as const) {
    const page = await online();
    page.web.hold();
    const result = watch(page.source.submit(cancel));
    page.time.sleep(slept);
    // Web Crypto answers before any timer or wake of the page.
    page.web.go();
    await page.idle();
    expect(page.wire.texts.some(text => text.type === "intent"), `${slept}`).toBe(leaves);
    if (!leaves) expect(result.outcome).toMatchObject({ status: "denied", message: remoteText.notSent });
  }
});

test("an action whose connection ends is unknown if it left and was not sent if it did not", async () => {
  const page = await online();
  const result = page.source.submit(cancel);
  await page.idle();
  await page.cut(4103);
  const outcome = await result;
  expect(outcome.status).toBe("unknown");
  expect((outcome as { message: string }).message).toMatch(/^The connection ended before an answer came\. It can still start until/);
  // The page sends nothing again by itself.
  await page.pass(1_000);
  await page.online();
  expect(page.wire.texts.some(text => text.type === "intent")).toBe(false);
  page.web.hold();
  const never = page.source.submit(freeze);
  await page.cut();
  page.web.go();
  expect(await never).toEqual({ status: "denied", code: "unavailable", message: unsent(remoteText.notSent) });
});

test("say() that ends the connection in the same call counts as not sent", async () => {
  const page = await online();
  // More than 60 seconds since this end last sent, but the deadline still holds under the longer bound.
  // It sent its last report after ten seconds. Two parts are too few for another one at once.
  await page.pass(15_000);
  page.wire.say(snapshot(2, { name: "x".repeat(70_000) }));
  await page.idle();
  page.time.sleep(ageMs - 4_000);
  const result = await page.source.submit(freeze);
  expect([result, page.wire.sent.length > 0, page.wires[0]!.closed]).toEqual([
    { status: "denied", code: "unavailable", message: unsent(remoteText.notConnected) }, true, true]);
  // The refusal left no doubt behind.
  await page.pass(1_000);
  await page.online();
  const next = page.source.submit(freeze);
  await page.idle();
  await page.answer(403, forbidden);
  expect(await next).toEqual(forbidden);
});

test("an action of 16,384 bytes is sent and one byte more is not", async () => {
  const page = await online();
  const prompt = (length: number) => ({ operationId: "op-9", expectedVersion: 1, kind: "role_prompt", role: "builder", promptVersion: 1,
    prompt: "x".repeat(length), policyVersion: 1 }) as unknown as Intent;
  const rest = JSON.stringify({ ...prompt(0), operationId: "relay:op-9" }).length;
  void page.source.submit(prompt(limits.intentBytes - rest));
  await page.idle();
  expect(page.wire.last("intent")!.body.length).toBe(limits.intentBytes);
  const sent = page.wire.sent.length;
  expect(await page.source.submit({ ...prompt(limits.intentBytes - rest + 1), operationId: "op-8" })).toEqual({ status: "denied", code: "invalid",
    message: "This action is larger than 16,384 bytes, so a remote browser cannot send it. Nothing was sent. You can make this change only at the computer that runs AgentRelay." });
  // Bytes and not letters. Text whose every byte is escaped still fits its frame.
  expect((await page.source.submit({ ...prompt(0), operationId: "op-7", prompt: "é".repeat(8_200) } as unknown as Intent)).status).toBe("denied");
  await page.idle();
  expect(page.wire.sent.length).toBe(sent);
  void page.source.submit({ ...prompt(0), operationId: "op-6", prompt: "\"".repeat(Math.floor((limits.intentBytes - rest) / 2)) } as unknown as Intent);
  await page.idle();
  expect([page.wire.sent.length, page.now.state]).toEqual([sent + 1, "online"]);
});

test("at most 262,144 bytes wait for an answer, and an answer makes room", async () => {
  const page = await online();
  const filled = (i: number, length = 16_000) => ({ operationId: `op-${i}`, expectedVersion: 1, kind: "message", to: "a", text: "x".repeat(length),
    taskId: null, replyTo: null, ackRequested: false }) as unknown as Intent;
  const results: Promise<Outcome>[] = [];
  let bytes = 0;
  for (let i = 0; bytes + 16_300 < sizes.windowBytes; i++) {
    results.push(page.source.submit(filled(1_000 + i)));
    await page.idle();
    bytes = page.wire.sent.slice(2).filter(data => data.length > 1_000).reduce((sum, data) => sum + data.length, 0);
  }
  // Exactly up to the bound, then one byte more.
  const before = page.wire.sent.length;
  void page.source.submit(filled(500, 1));
  await page.idle();
  const least = page.wire.sent.at(-1)!.length;
  bytes += least;
  const fits = sizes.windowBytes - bytes - least + 1;
  expect(await page.source.submit(filled(501, fits + 1))).toEqual({ status: "denied", code: "unavailable", message: remoteText.full });
  void page.source.submit(filled(502, fits));
  await page.idle();
  expect(page.wire.sent.length).toBe(before + 2);
  expect(page.wire.sent.slice(2).filter(data => data.length > 100).reduce((sum, data) => sum + data.length, 0)).toBe(sizes.windowBytes);
  await expect(page.source.history({})).rejects.toThrow(remoteText.full);
  // That the page gave up waiting makes no room. Only an answer does.
  await page.live(20_000);
  expect((await results[0])?.status).toBe("unknown");
  expect(await page.source.submit(freeze)).toMatchObject({ message: unsent(remoteText.full) });
  await page.answer(200, done, 1);
  void page.source.submit(freeze);
  await page.idle();
  expect(page.wire.last("intent")!.body).toContain("freeze");
});

test("an action that was taken back makes room for the next one", async () => {
  const page = await online();
  page.web.hold();
  void page.source.history({}).catch(() => {});
  const big = { ...freeze, note: "x".repeat(16_000) } as Intent;
  const waiting = Array.from({ length: 16 }, (_, i) => watch(page.source.submit({ ...big, operationId: `big-${i}` })));
  expect(await page.source.submit(big)).toMatchObject({ message: unsent(remoteText.full) });
  // One that is still under way does not count as undone when a second press finds no room.
  expect(await page.source.submit({ ...big, operationId: "big-0" })).toEqual({ status: "unknown", message: unsent(remoteText.uncertain) });
  await page.pass(10_000);
  expect(waiting.every(item => item.outcome?.status === "denied")).toBe(true);
  const next = watch(page.source.submit({ ...big, operationId: "next" }));
  page.web.go();
  await page.idle();
  await page.answer(200, done);
  expect(next.outcome).toEqual(done);
});

test("before the first view an action may go, but no history, and no more texts than the service takes", async () => {
  const page = await open();
  await page.open();
  await expect(page.source.history({})).rejects.toThrow(remoteText.history);
  const result = page.source.submit(freeze);
  await page.idle();
  await page.answer(403, forbidden);
  expect(await result).toEqual(forbidden);
  for (let i = 1; i < earlyTexts.most; i++) void page.source.submit({ ...cancel, operationId: `op-${i}-x` });
  await page.idle();
  expect(await page.source.submit({ ...cancel, operationId: "one more" })).toMatchObject({ status: "denied", message: remoteText.full });
  await page.idle();
  expect([page.wire.texts.length, page.wire.service!.ending, page.wire.closed]).toEqual([earlyTexts.most, null, false]);
  page.wire.say(snapshot());
  page.wire.service!.doorStarted();
  await page.idle();
  void page.source.submit({ ...cancel, operationId: "after" });
  await page.idle();
  expect(page.wire.texts.length).toBe(earlyTexts.most + 1);
});

test("history asks with the query of the local page and gives its page or one plain error", async () => {
  const page = await online();
  const found = page.source.history({ search: "a b", importantOnly: true, limit: 20 });
  await page.idle();
  const { id, query } = page.wire.last("history")!;
  expect(query).toBe("search=a+b&importantOnly=true&limit=20");
  await page.answer(200, { entries: [], next: null }, id);
  expect(await found).toEqual({ entries: [], next: null });
  for (const [status, body] of [[429, { error: "busy" }], [429, { entries: [], next: null }], [200, { entries: 1 }], [500, { error: "SECRET" }]] as const) {
    const failed = page.source.history({});
    await page.idle();
    await Promise.all([expect(failed).rejects.toThrow(remoteText.history), page.answer(status, body, page.wire.last("history")!.id)]);
  }
  const silent = page.source.history({});
  await Promise.all([expect(silent).rejects.toThrow(remoteText.history), page.live(20_000)]);
});

// --- What the page does not understand, and the seam for #49 ---

test("a text that is no frame ends the connection and is never shown", async () => {
  const wrong = ["x", "[]", "null", "{}", '{"type":"other"}', '{"type":"bye","reason":"odd"}', '{"type":"reply","id":1,"status":"200"}', '{"type":"snapshot","protocol":2,"now":1,"view":{}}',
    '{"type":"snapshot","protocol":1,"now":1}', '{"type":"delta"}', '{"type":"beat" }', ...accountKinds.map(type => JSON.stringify({ type }))];
  for (const text of wrong) {
    const page = await online();
    page.wire.say(text);
    await page.idle();
    expect([page.wire.closed, page.now.reason, page.store.current()?.version], text).toEqual([true, remoteText.mismatch, 1]);
    await page.pass(1_000);
    expect(page.wires.length, text).toBe(2);
  }
});

test("a listener gets the frames of #49 with the hash of the connection and a way to answer", async () => {
  const got: [AccountFrame, AccountLine][] = [];
  const page = await open({ listener: { frame: (frame, line) => { got.push([frame, line]); }, goodbye: () => "again" } });
  await page.open();
  for (const type of accountKinds) page.wire.say({ type, state: "locked" });
  await page.idle();
  expect(got.map(([frame]) => frame)).toEqual(accountKinds.map(type => ({ type, state: "locked" })));
  const [, line] = got[0]!;
  expect(line.hash.length).toBe(32);
  const said = line.say('{"type":"prove_begin","purpose":"sign_in"}')!;
  await page.idle();
  expect([said.number !== null, page.wire.last("prove_begin")]).toEqual([true, { type: "prove_begin", purpose: "sign_in" }]);
  // Before the first view nothing leaves that would end the connection.
  for (const text of ["x", '{"type":"resync"}', '{"type":"history","id":1,"query":""}', '{"type":"intent","id":1,"body":"{}"}', JSON.stringify({ type: "prove", text: "x".repeat(earlyTexts.bodyBytes) })]) {
    expect(line.say(text), text.slice(0, 40)).toBeNull();
  }
  await page.cut();
  expect(line.say('{"type":"sign_out"}')).toBeNull();
  // The line of an old connection does not reach the new one.
  await page.pass(1_000);
  await page.online();
  expect(line.say('{"type":"sign_out"}')).toBeNull();
});

test("texts of #49 count for the bound until the service has opened them, and are taken back like an action", async () => {
  let line: AccountLine | null = null;
  const page = await online({ listener: { frame: (_, given) => { line = given; }, goodbye: () => "again" } });
  page.wire.say({ type: "account" });
  await page.idle();
  const text = JSON.stringify({ type: "prove", text: "x".repeat(30_000) });
  let count = 0;
  while (line!.say(text)) { count++; await page.idle(); }
  expect(count).toBe(Math.floor(sizes.windowBytes / (text.length + sizes.smallestFrame)));
  page.wire.beat();
  await page.idle();
  // One byte more than a browser may send. The service would end the connection.
  const longest = JSON.stringify({ type: "prove", text: "" });
  expect(line!.say(longest.replace('""', `"${"x".repeat(sizes.requestBytes - longest.length + 1)}"`))).toBeNull();
  expect(line!.say(text)).not.toBeNull();
  await page.idle();
  page.web.hold();
  void page.source.history({}).catch(() => {});
  const late = line!.say('{"type":"prove"}')!;
  await page.pass(20_000);
  page.web.go();
  await page.idle();
  expect([late.number, page.wire.last("prove")]).toEqual([null, JSON.parse(text)]);
});

test("the line of a listener takes only the kinds of #49, never throws, and forgets a text that was taken back", async () => {
  let line: AccountLine | null = null;
  const page = await online({ listener: { frame: (_, given) => { line = given; }, goodbye: () => "again" } });
  page.wire.say({ type: "account" });
  await page.idle();
  const right = '{"type":"prove"}';
  for (const text of ["", "x", "null", `\uFEFF${right}`, '{"type":"beat"}', '{"type":"resync"}', '{"type":"history","id":1,"query":""}',
    '{"type":"intent","id":9,"body":"{}"}', '{"type":"other"}']) expect(line!.say(text), text).toBeNull();
  page.web.hold();
  void line!.say(right);
  const back = line!.say(right)!;
  expect([back.seen, back.number, back.drop(), back.drop()]).toEqual([3, null, true, false]);
  page.web.go();
  await page.live(40_000);
  expect([page.now.state, page.wires.length, page.wire.texts.filter(text => text.type === "prove").length]).toEqual(["online", 1, 1]);
});

// --- The time after a proof ---

const windowFrame = { type: "window", value: "w".repeat(43), until: 900_000 };

test("the frame of the time after a proof reaches the listener, in exactly its form", async () => {
  const got: AccountFrame[] = [];
  const page = await online({ listener: { frame: frame => { got.push(frame); }, goodbye: () => "again" } });
  page.wire.say(windowFrame);
  await page.idle();
  expect(got).toEqual([windowFrame]);
  expect([page.now.state, page.wire.closed]).toEqual(["online", false]);
});

test.each<[string, object]>([
  ["one field more", { ...windowFrame, count: 0 }],
  ["no value", { type: "window", until: 900_000 }],
  ["no end", { type: "window", value: windowFrame.value }],
  ["another name for a field", { type: "window", value: windowFrame.value, end: 900_000 }],
  ["a value that is too short", { ...windowFrame, value: "w".repeat(42) }],
  ["a value that is too long", { ...windowFrame, value: "w".repeat(44) }],
  ["a value with another character", { ...windowFrame, value: `${"w".repeat(42)}=` }],
  ["a value that is a list", { ...windowFrame, value: [windowFrame.value] }],
  ["an end that is a text", { ...windowFrame, until: "900000" }],
  ["an end that is no whole number", { ...windowFrame, until: 1.5 }],
  ["an end that is not after zero", { ...windowFrame, until: 0 }],
  ["another kind", { ...windowFrame, type: "windows" }],
  ["the kind of the way out", { type: "end_window" }],
  ["a covered action", { type: "covered", ref: "a", value: windowFrame.value, policyVersion: 1, body: "{}" }]
])("a frame about it with %s ends the connection and reaches nobody", async (_, frame) => {
  const got: AccountFrame[] = [];
  const page = await online({ listener: { frame: next => { got.push(next); }, goodbye: () => "again" } });
  page.wire.say(frame);
  await page.idle();
  expect(got).toEqual([]);
  expect([page.wire.closed, page.now.reason]).toEqual([true, remoteText.mismatch]);
});

test("the end of the time goes out after the first view, alone in its frame, and nothing else new does", async () => {
  let line: AccountLine | null = null;
  const page = await open({ listener: { frame: (_, given) => { line = given; }, goodbye: () => "again" } });
  await page.open();
  page.wire.say({ type: "account" });
  await page.idle();
  // The service would end the connection.
  expect(line!.say('{"type":"end_window"}')).toBeNull();
  page.wire.say(snapshot());
  page.wire.service!.doorStarted();
  await page.idle();
  for (const text of ['{"type":"end_window","value":"x"}', '{"type":"end_window","__proto__":1}', '{"type":"end_windows"}', '["end_window"]', '{"type":["end_window"]}',
    JSON.stringify(windowFrame), JSON.stringify({ type: "covered", ref: "a", value: windowFrame.value, policyVersion: 1, body: "{}" })]) expect(line!.say(text), text).toBeNull();
  expect(line!.say('{"type":"end_window"}')).not.toBeNull();
  await page.idle();
  expect(page.wire.texts.filter(text => text.type !== "beat").map(text => text.type)).toEqual(["end_window"]);
  expect(page.now.state).toBe("online");
});

const withAccount = async () => {
  const got: AccountFrame[] = [];
  const page = await online({ listener: { frame: frame => { got.push(frame); }, goodbye: () => "again" } });
  const covered = () => page.wire.texts.filter(text => text.type === "covered") as { [field: string]: unknown }[];
  const outcome = async (status: unknown, body: unknown, ref = covered().at(-1)!.ref) => { page.wire.say({ type: "outcome", ref, status, body }); await page.idle(); };
  return { ...page, page, got, covered, outcome };
};
const value = windowFrame.value;

test("a covered action goes out with its value and its own name, and its outcome does not reach the account", async () => {
  const { page, got, covered, outcome } = await withAccount();
  const [one, two] = [page.source.covered(freeze, value, 7), page.source.covered(cancel, value, 7)];
  await page.idle();
  const [first, second] = covered();
  expect(first).toEqual({ type: "covered", ref: expect.stringMatching(/^[\w-]{1,64}$/), value, policyVersion: 7, body: expect.any(String) });
  expect(JSON.parse(first!.body as string)).toEqual({ ...freeze, operationId: "relay:op-1" });
  expect(second!.ref).not.toBe(first!.ref);
  await outcome(200, { ...done, summary: "two" }, second!.ref);
  await outcome(200, done, first!.ref);
  expect([await one, await two]).toEqual([{ outcome: done, refused: null }, { outcome: { ...done, summary: "two" }, refused: null }]);
  expect(got).toEqual([]);
  // One that belongs to a proof is still for the account.
  await outcome(200, done, "p-1");
  // So is a second one with the same name. The account ends the connection then.
  await outcome(200, done, first!.ref);
  expect(got.map(frame => frame.ref)).toEqual(["p-1", first!.ref]);
  expect(page.now.state).toBe("online");
});

test("a reply never answers a covered action, and an outcome without a right status ends the connection", async () => {
  const { page } = await withAccount();
  void page.source.covered(freeze, value, 7);
  await page.idle();
  await page.answer(200, done, 1);
  expect(page.now.reason).toBe(remoteText.mismatch);
  const other = await withAccount();
  void other.page.source.covered(freeze, value, 7);
  await other.page.idle();
  await other.outcome("200", done);
  expect([other.got, other.page.now.reason]).toEqual([[], remoteText.mismatch]);
});

test("a covered action is not sent before the first view, too large, or in a form that the service would not name", async () => {
  const page = await open({ listener: { frame() {}, goodbye: () => "again" } });
  const nothing = (message: string, code = "unavailable") => ({ outcome: { status: "denied", code, message }, refused: null });
  expect(await page.source.covered(cancel, value, 7)).toEqual(nothing(remoteText.notConnected));
  await page.open();
  expect(await page.source.covered(cancel, value, 7)).toEqual(nothing(remoteText.notConnected));
  page.wire.say(snapshot());
  page.wire.service!.doorStarted();
  await page.idle();
  for (const [bad, version] of [["", 7], [value.slice(1), 7], [`${value}w`, 7], [value, 1.5], [value, -1], [value, NaN]] as const) {
    expect(await page.source.covered(cancel, bad, version)).toEqual(nothing(remoteText.notCovered, "invalid"));
  }
  expect(await page.source.covered({ ...cancel, evidence: "x".repeat(limits.intentBytes) } as never, value, 7)).toEqual(nothing(remoteText.tooLarge, "invalid"));
  expect(page.wire.texts.filter(text => text.type === "covered")).toEqual([]);
  expect(page.now.state).toBe("online");
  // The largest one still fits into its frame, with every letter of it escaped.
  const size = (evidence: string) => new TextEncoder().encode(JSON.stringify({ ...cancel, operationId: "relay:op-2", evidence })).length;
  void page.source.covered({ ...cancel, evidence: '"'.repeat(Math.floor((limits.intentBytes - size("")) / 2)) } as never, value, 7);
  await page.idle();
  expect(page.wire.texts.filter(text => text.type === "covered")).toHaveLength(1);
});

test("a covered action has one doubt with submit(), and what the service said of the attempt is told beside it", async () => {
  const { page, got, covered, outcome } = await withAccount();
  const first = page.source.covered(cancel, value, 7);
  await page.idle();
  await page.live(20_000);
  expect(await first).toEqual({ outcome: { status: "unknown", message: expect.stringContaining(remoteText.noAnswer) }, refused: null });
  const inDoubt = { status: "unknown", message: remoteText.uncertain };
  const again = page.source.covered(cancel, value, 7);
  await page.idle();
  await outcome(403, forbidden);
  expect(await again).toEqual({ outcome: inDoubt, refused: forbidden.message });
  const plain = page.source.submit(cancel);
  await page.idle();
  await page.answer(403, forbidden);
  expect(await plain).toEqual(inDoubt);
  // The late answer to the first one is taken out too. It tells nothing any more.
  await outcome(200, done, covered()[0]!.ref);
  expect([got, page.now.state]).toEqual([[], "online"]);
  const settled = page.source.covered(cancel, value, 7);
  await page.idle();
  await outcome(200, { ...done, duplicate: true });
  expect((await settled).outcome).toEqual({ ...done, duplicate: true });
  const later = page.source.covered(cancel, value, 7);
  await page.idle();
  await outcome(429, { status: "denied", code: "failed", message: "Too many." });
  expect(await later).toEqual({ outcome: { status: "denied", code: "failed", message: "Too many." }, refused: null });
  // Its connection ends after it left.
  const cut = page.source.covered(cancel, value, 7);
  await page.idle();
  await page.cut();
  expect((await cut).outcome.status).toBe("unknown");
});

test("a listener can keep the page from connecting after a sealed goodbye, and only then", async () => {
  const reasons: string[] = [];
  const page = await online({ listener: { frame() {}, goodbye: reason => { reasons.push(reason); return reason === "idle" ? "stay" : "again"; } } });
  await page.cut(1000);
  await page.pass(1_000);
  await page.online();
  page.wire.service!.goodbye("idle");
  await page.idle();
  await page.pass(3_600_000);
  expect([reasons, page.wires.length, page.now]).toEqual([["idle"], 2, { state: "offline", reason: `${remoteText.ended[0]} ${remoteText.stays}` }]);
  page.source.reconnect();
  expect(page.wires.length).toBe(3);
  // No text of a page that stays promises that it goes on by itself.
  for (const reason of byeReasons) {
    const other = await online({ listener: { frame() {}, goodbye: () => "stay" } });
    other.wire.service!.goodbye(reason);
    await other.idle();
    expect([other.now.state, other.time.pending], reason).toEqual(["offline", 0]);
    expect(other.now.reason, reason).not.toMatch(/trying|tries|connecting again/i);
  }
});

test("nothing confirms a sign-out yet", async () => {
  const page = await online();
  const sent = page.wire.sent.length;
  expect(await page.source.signOut()).toBe(false);
  await page.idle();
  expect(page.wire.sent.length).toBe(sent);
});

test("no text of the page and nothing on the console names a key, a knock or an id", async () => {
  const written = (["log", "warn", "error", "info", "debug"] as const).map(name => vi.spyOn(console, name).mockImplementation(() => {}));
  const page = await online();
  void page.source.submit(freeze);
  page.wire.bytes(new Uint8Array(40));
  await page.idle();
  await page.pass(1_000);
  page.wire.accept(knock);
  await page.idle();
  const shown = JSON.stringify([page.seen, remoteText]);
  for (const secret of [knock, workspace, relay, "agents.example.com"]) expect(shown).not.toContain(secret);
  for (const spy of written) expect(spy).not.toHaveBeenCalled();
  expect(view().name).toBe("Studio");
});

// --- Five rules that had no test (#48, step 7) ---

test("each clock alone ends the two seconds for what arrived before the close", async () => {
  for (const [wall, steady] of [[1, 0], [0, 1]] as const) {
    const page = await online();
    page.web.stall();
    page.wire.beat();
    page.wire.drop();
    page.time.sleep(2_000 * wall, 2_000 * steady);
    page.wake();
    expect(page.now.state).toBe("online");
    page.time.sleep(wall, steady);
    page.wake();
    expect(page.now.reason, `${wall} ${steady}`).toBe(remoteText.lost);
  }
});

test("a gap whose request for a fresh view finds no room ends the connection at once", async () => {
  const page = await online();
  const big = { ...freeze, note: "x".repeat(16_000) } as Intent;
  // The first two messages belong to the handshake. Everything after them has no answer yet.
  const room = () => sizes.windowBytes - page.wire.sent.slice(2).reduce((sum, data) => sum + data.length, 0);
  let id = 0;
  while (room() > 17_000) {
    void page.source.submit({ ...big, operationId: `big-${++id}` });
    await page.idle();
  }
  // To the last byte.
  const least = JSON.stringify({ type: "history", id: ++id, query: "search=" }).length + sizes.smallestFrame;
  void page.source.history({ search: "x".repeat(room() - least) }).catch(() => {});
  await page.idle();
  expect(room()).toBe(0);
  const sent = page.wire.sent.length;
  page.wire.say({ type: "delta", now: 1, delta: { from: 4, to: 5, set: {}, upsert: {}, remove: {}, order: {} } });
  await page.idle();
  // Without it no fresh view would come, and the page would show an old one.
  expect([page.wires[0]!.closed, page.wire.sent.length, page.now.state]).toEqual([true, sent, "reconnecting"]);
  await page.pass(1_000);
  await page.online();
  expect(page.now.state).toBe("online");
});

test("the number of a text of #49 is there once its frame is sealed, and is the one that the service names", async () => {
  let line: AccountLine | null = null;
  const page = await online({ listener: { frame: (_, given) => { line = given; }, goodbye: () => "again" } });
  page.wire.say({ type: "account" });
  await page.idle();
  page.web.hold();
  const said = [line!.say('{"type":"prove"}')!, line!.say('{"type":"prove_begin"}')!, line!.say('{"type":"prove"}')!];
  expect(said[1]!.drop()).toBe(true);
  expect([said[1]!.number, said[2]!.number]).toEqual([null, null]);
  page.web.go();
  await page.idle();
  // Message 1 and 3 of the handshake have none.
  const last = page.wire.sent.length - 2;
  expect(said.map(item => item.number)).toEqual([last - 1, null, last]);
  expect(page.wire.service!.opened).toBe(last);
});

test("a first attempt that never left is no refusal while a second one of the same action is open", async () => {
  const page = await online();
  page.web.hold();
  void page.source.history({}).catch(() => {});
  const first = watch(page.source.submit(freeze));
  await page.pass(5_000);
  const second = watch(page.source.submit(freeze));
  await page.pass(5_000);
  expect([first.outcome, second.outcome]).toEqual([{ status: "unknown", message: unsent(remoteText.uncertain) }, null]);
  page.web.go();
  await page.idle();
  expect(page.wire.texts.filter(text => text.type === "intent").length).toBe(1);
  await page.answer(200, done);
  expect(second.outcome).toEqual(done);
});

test("a retry that is too large says nothing about the attempt before it", async () => {
  const page = await online();
  const large = { ...cancel, note: "x".repeat(limits.intentBytes) } as Intent;
  expect(await page.source.submit(large)).toEqual({ status: "denied", code: "invalid", message: remoteText.tooLarge });
  const first = watch(page.source.submit(cancel));
  await page.idle();
  expect(await page.source.submit(large)).toEqual({ status: "unknown", message: remoteText.uncertain });
  expect(first.outcome).toBeNull();
  await page.answer(200, done);
  expect(first.outcome).toEqual(done);
});

test("a remote browser has no way to the route of remote access at the machine", async () => {
  const page = await online();
  expect("remoteAccess" in page.source).toBe(false);
});
