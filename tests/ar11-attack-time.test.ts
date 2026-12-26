// #48, step 7. A relay that delays, and computers that sleep, between the two real ends. What a
// page shows as live, and what the service still carries out, may be 60,000 ms old and not more.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ageMs, largeAgeMs } from "../dashboard/src/live/contracts/channel.js";
import { remoteText, remoteTiming, type AccountLine } from "../dashboard/src/live/remote/source.js";
import {
  cancel, createWorld, freeze, hour, minute, second, watched, wireOf, type World, type WorldPage
} from "./ar11-attack-kit.js";
import { person } from "./ar11-link-kit.js";

const actions = (world: World) => world.service.actions.calls.length;

// Makes a change each second, and notes at each step how old a page is whose view is behind while
// it calls itself live, or updating. The age is by the clock of the relay, which never sleeps.
function watch(world: World, page: WorldPage) {
  const clock = world.relay.clock;
  const made = new Map([[world.service.state.version, clock()]]);
  const worst = { live: 0, updating: 0 };
  let next = clock() + second;
  return {
    worst,
    look() {
      if (clock() >= next && !world.asleep.service) {
        world.service.state.change({ name: `At ${clock()}` });
        made.set(world.service.state.version, clock());
        next = clock() + second;
      }
      const shown = page.store.current()?.version;
      const { state, connected } = page.now as { state: string; connected?: boolean };
      if (!shown || (state !== "online" && !connected)) return;
      // Since when a newer one was there.
      const since = made.get(shown + 1);
      const age = since === undefined ? 0 : clock() - since;
      const kind = state === "online" ? "live" : "updating";
      worst[kind] = Math.max(worst[kind], age);
    }
  };
}
async function run(world: World, ms: number, look?: () => void, slice = 250) {
  for (let left = ms; left > 0; left -= slice) await world.pass(Math.min(slice, left), look);
}

test("an action that the relay keeps back runs after 60,000 ms and not after 60,001, by each clock alone", async t => {
  const late: [name: string, wall: number, steady: number, runs: boolean][] = [
    ["60,000 by both", 1, 1, true], ["60,001 by both", 2, 2, false], ["60,001 by the wall clock", 2, 0, false], ["60,001 by the steady clock", 0, 2, false],
    ["the wall clock was set back", -2 * hour, 1, true], ["the wall clock was set back, 60,001 by the steady clock", -2 * hour, 2, false]
  ];
  for (const [name, wall, steady, runs] of late) await t.test(name, async () => {
    const world = await createWorld();
    const page = await world.online();
    wireOf(page).holds.up = true;
    const answer = watched(page.source.submit(freeze));
    await world.pass(ageMs - 1);
    assert.equal(answer.outcome?.status, "unknown");
    assert.ok(answer.outcome?.status === "unknown" && answer.outcome.message.includes("It can still start until"));
    // The last step without the timers, which come late. At that moment the beat gives up too.
    world.service.time.sleep(wall, steady);
    wireOf(page).release("up", 1);
    await world.idle();
    assert.equal(actions(world), runs ? 1 : 0);
    await world.end();
  });
});

test("a proof and the text before it are held to the same 60,000 ms", async t => {
  // The kinds of #49 with an owner that only listens. Its real code has to pass this again.
  for (const late of [false, true]) await t.test(late ? "60,001" : "60,000", async () => {
    const heard: string[] = [];
    let line: AccountLine | null = null;
    const world = await createWorld({ owner: (at) => {
      at.send(JSON.stringify({ type: "prove_with" }));
      return { early: () => true, onText: text => { heard.push(text); }, closed() {} };
    } });
    const page = await world.open(undefined, { listener: { frame(_, at) { line = at; }, goodbye: () => "again" } });
    wireOf(page).holds.up = true;
    assert.ok(line!.say(JSON.stringify({ type: "prove", made: "up" })));
    await world.pass(ageMs - 1);
    world.service.time.sleep(late ? 2 : 1, late ? 2 : 1);
    wireOf(page).release("up", 1);
    await world.idle();
    assert.equal(heard.length, late ? 0 : 1);
    await world.end();
  });
});

test("nothing is sent from a tab that slept, and nothing before the service has said welcome", async t => {
  // After 15 seconds the service would still take it. Only the page itself knows that it is too late.
  for (const sleeps of [15 * second, 5 * minute]) await t.test(`a press just before the tab sleeps for ${sleeps} ms`, async () => {
    const world = await createWorld();
    const page = await world.online();
    world.hold();
    const answer = watched(page.source.submit(freeze));
    await Promise.resolve();
    page.asleep = true;
    await world.pass(sleeps);
    page.time.sleep(sleeps, 0);
    page.asleep = false;
    await world.go();
    await world.pass(3 * second);
    assert.deepEqual([actions(world), answer.outcome?.status], [0, "denied"]);
    assert.ok(page.online);
    await world.end();
  });
  await t.test("a press before the welcome", async () => {
    const world = await createWorld();
    world.relay.refuses = true;
    const page = await world.open();
    page.onWire = wire => { wire.change = (way, bytes, index) => { if (way === "down" && index === 1) wire.holds.down = true; return [bytes]; }; };
    world.relay.refuses = false;
    await world.pass(2 * second);
    const wire = wireOf(page);
    assert.deepEqual([wire.came.up.length, wire.came.down.length], [2, 3], "the service has sent the welcome and the view");
    const outcome = await page.source.submit(freeze);
    assert.equal(outcome.status, "denied");
    wire.release("down");
    await world.pass(5 * second);
    assert.deepEqual([page.online, actions(world), wire.came.up.length], [true, 0, 2]);
    await world.end();
  });
});

test("a view is never shown as live when it is more than 60 seconds behind, however the relay delays", async t => {
  await t.test("it keeps everything from one moment on, and lets it come just in time", async () => {
    const world = await createWorld();
    const page = await world.online(), wire = wireOf(page);
    const at = watch(world, page);
    await run(world, 30 * second, at.look);
    wire.holds.down = true;
    await run(world, 49 * second, at.look);
    assert.ok(page.online);
    // One old message at a time, which tells nothing about how late it is.
    for (let i = 0; i < 40; i++) {
      wire.release("down", 1);
      await run(world, second, at.look);
    }
    assert.equal(wire.over, true);
    assert.ok(at.worst.live > ageMs - 12 * second && at.worst.live <= ageMs, `${at.worst.live}`);
    await world.end();
  });
  for (const step of [500, 2_000]) await t.test(`each beat ${step} ms later than the one before, in both directions`, async () => {
    const world = await createWorld();
    const page = await world.online(), wire = wireOf(page);
    const at = watch(world, page);
    for (let i = 0; i < 400 && !wire.over; i++) {
      wire.delay = { up: i * step / 2, down: i * step / 2 };
      await run(world, second, at.look);
    }
    assert.equal(wire.over, true);
    assert.ok(at.worst.live > 25 * second && at.worst.live <= ageMs, `${at.worst.live}`);
    await world.end();
  });
  await t.test("only the direction of the view", async () => {
    const world = await createWorld();
    const page = await world.online(), wire = wireOf(page);
    const at = watch(world, page);
    for (let i = 0; i < 400 && !wire.over; i++) {
      wire.delay.down = i * 400;
      await run(world, second, at.look);
    }
    assert.equal(wire.over, true);
    assert.ok(at.worst.live > 40 * second && at.worst.live <= ageMs, `${at.worst.live}`);
    await world.end();
  });
  await t.test("while a large view arrives, for 120 seconds and then as updating", async () => {
    const world = await createWorld();
    const page = await world.online(), wire = wireOf(page);
    // A freeze, behind a change of 900 kB that would need 150 seconds.
    wire.line.rate = 6;
    world.service.state.change({ messages: [{ id: "m", body: "m".repeat(900_000) }] as never });
    world.service.state.change({ frozen: true });
    const start = world.relay.clock();
    let live = 0, updating = 0;
    const look = () => {
      const now = world.relay.clock() - start;
      if (page.online) live = now;
      else if ((page.now as { connected?: boolean }).connected) updating = now;
    };
    while (!wire.over && world.relay.clock() - start < 4 * minute) await world.pass(250, look);
    const end = world.relay.clock() - start;
    assert.equal(page.store.current()!.frozen, false);
    assert.ok(live > ageMs - 5 * second && live <= ageMs, `live ${live}`);
    assert.ok(updating > largeAgeMs - 5 * second && updating <= largeAgeMs, `updating ${updating}`);
    assert.ok(end > largeAgeMs && end <= largeAgeMs + 250, `the end ${end}`);
    await world.end();
  });
});

test("a computer that slept knows it by either clock, without any event, and a wall clock set back gives nothing", async t => {
  for (const who of ["page", "service"] as const) for (const [name, wall, steady] of [
    ["the wall clock alone", 5 * minute, 0], ["the steady clock alone", 0, 5 * minute], ["both", 5 * minute, 5 * minute], ["set back an hour while the steady clock went on", -hour, 5 * minute]
  ] as const) await t.test(`${who}: ${name}`, async () => {
    const world = await createWorld();
    const page = await world.online(), wire = wireOf(page);
    world.service.state.change({ name: "Before" });
    await world.idle();
    if (who === "page") {
      page.asleep = wire.holds.down = true;
      // A second is enough for the relay's clocks here. The freeze lies at the relay.
      world.service.state.change({ frozen: true });
      await world.pass(second);
      page.time.sleep(wall, steady);
      page.asleep = false;
      // Its timers may still need as long as it looks at its clocks.
      await world.pass(steady ? 1 : remoteTiming.lookMs);
      assert.notEqual(page.now.state, "online");
      assert.equal(wire.over, true);
    } else {
      wire.holds.up = true;
      const answer = watched(page.source.submit(cancel("1")));
      await world.idle();
      world.asleep.service = true;
      await world.pass(second);
      world.service.time.sleep(wall, steady);
      wire.release("up");
      await world.idle();
      assert.equal(actions(world), 0);
      assert.equal(answer.outcome?.status, "unknown");
      world.asleep.service = false;
    }
    // And it comes back by itself.
    await world.pass(minute);
    assert.ok(page.online);
    assert.equal(page.store.current()!.frozen, who === "page");
    await world.end();
  });
  for (const [name, wall, steady] of [["wall", 15 * second, 0], ["steady", 0, 15 * second]] as const) await t.test(`page: what the relay kept comes at the moment it wakes, by the ${name} clock`, async () => {
    const world = await createWorld();
    const page = await world.online(), wire = wireOf(page);
    wire.holds.down = true;
    await world.pass(50 * second);
    // The service then names a frame that is 15 seconds old. The page has heard nothing for 65.
    void page.source.submit(cancel("1"));
    await world.idle();
    world.service.state.change({ name: "While it slept" });
    page.time.sleep(wall, steady);
    wire.release("down");
    await world.idle();
    assert.deepEqual([page.store.current()!.name, page.online, wire.over], ["Studio", false, true]);
    await world.pass(2 * second);
    assert.deepEqual([page.store.current()!.name, page.online], ["While it slept", true]);
    await world.end();
  });
  await t.test("the page sleeps and the service does not: it is told to go, and comes back", async () => {
    const world = await createWorld();
    const page = await world.online();
    // It reads nothing either.
    page.asleep = wireOf(page).holds.down = true;
    await world.pass(2 * minute);
    assert.equal(world.joinedBy(page)[0]!.closes, 1, "a page that says nothing gives up its place");
    page.time.sleep(2 * minute, 0);
    page.asleep = false;
    wireOf(page).release("down");
    page.wake();
    assert.notEqual(page.now.state, "online");
    await world.pass(3 * second);
    assert.ok(page.online);
    await world.end();
  });
  await t.test("the wall clock of each is set back by an hour while they talk", async () => {
    const world = await createWorld();
    const page = await world.online();
    page.time.sleep(-hour, 0);
    world.service.time.sleep(-hour, 0);
    const at = watch(world, page);
    await run(world, 2 * minute, at.look);
    assert.ok(page.online && page.wires.length === 1);
    wireOf(page).holds.down = true;
    await run(world, 2 * minute, at.look);
    assert.ok(at.worst.live > ageMs - 12 * second && at.worst.live <= ageMs, `${at.worst.live}`);
    await world.end();
  });
});

test("before its view a page stays connected, and one owner after the other sends the beats", async t => {
  // A beat of the service is a frame of 36 bytes.
  const beats = (world: World, page: WorldPage) => {
    const times: number[] = [];
    let seen = 0;
    return { times, look() {
      const { down } = wireOf(page).came;
      for (; seen < down.length; seen++) if (down[seen]!.length === 36) times.push(world.relay.clock());
    }, gaps: () => times.slice(1).map((at, i) => at - times[i]!) };
  };
  // At a beat, right after it, on both sides of ten seconds, and right before the next.
  for (const waits of [4 * minute, 4 * minute + 1, 4 * minute + 9_999, 4 * minute + 10_000, 4 * minute + 19_999]) await t.test(`the view comes after ${waits} ms`, async () => {
    let begin = () => {};
    const world = await createWorld({ view: (_, start) => { begin = start; } });
    const page = await world.open();
    const at = beats(world, page);
    await run(world, waits, at.look);
    assert.deepEqual([page.wires.length, wireOf(page).over, page.now.reason], [1, false, remoteText.waiting]);
    world.joinedBy(page)[0]!.line.firstView(begin);
    await run(world, 2 * minute, at.look);
    assert.ok(page.online && page.wires.length === 1);
    const gaps = at.gaps();
    assert.ok(gaps.length >= 16 && gaps.every(gap => gap >= 20 * second && gap <= 40 * second), gaps.join(" "));
    await world.end();
  });
  await t.test("locked for nine minutes, with an owner that asks for no view", async () => {
    const heard: string[] = [];
    const world = await createWorld({ owner: () => ({ early: () => true, onText: text => { heard.push(text); }, closed() {} }) });
    const page = await world.open();
    const at = beats(world, page);
    await run(world, 9 * minute, at.look);
    assert.deepEqual([page.wires.length, wireOf(page).over, page.store.current(), heard], [1, false, null, []]);
    assert.ok(at.gaps().every(gap => gap === 20 * second) && at.times.length === 27, at.times.join(" "));
    await world.end();
  });
});

test("an action that hangs is told as unknown, takes only its own places, and its answer may still come", async t => {
  // What the service does with an action until the test lets go.
  function hang(world: World) {
    const open: ((outcome: never) => void)[] = [];
    world.service.actions.answer = input => (input as { kind: string }).kind === "freeze"
      ? Promise.resolve({ status: "confirmed", duplicate: false, version: 2, summary: "Frozen." }) : new Promise(done => { open.push(done); });
    return open;
  }
  await t.test("one page", async () => {
    const world = await createWorld();
    const page = await world.online();
    const open = hang(world);
    const answers = ["1", "2", "3"].map(id => watched(page.source.submit(cancel(id))));
    await world.idle();
    assert.deepEqual(answers.map(it => it.outcome?.status), [undefined, undefined, "denied"]);
    assert.equal((await page.source.submit(freeze)).status, "confirmed");
    await world.pass(remoteTiming.requestMs);
    assert.deepEqual(answers.map(it => it.outcome?.status), ["unknown", "unknown", "denied"]);
    open[0]!({ status: "confirmed", duplicate: false, version: 3, summary: "Late." } as never);
    await world.pass(minute);
    assert.ok(page.online && page.wires.length === 1, "the late answer is no fault");
    await world.end();
  });
  await t.test("one that is done, with its answer kept back by the relay", async () => {
    const world = await createWorld();
    const page = await world.online(), wire = wireOf(page);
    wire.holds.down = true;
    const answer = watched(page.source.submit(cancel("1")));
    await world.pass(remoteTiming.requestMs - 1);
    assert.deepEqual([actions(world), answer.outcome], [1, null]);
    await world.pass(1);
    assert.ok(answer.outcome?.status === "unknown" && answer.outcome.message.includes("It can still start until"), JSON.stringify(answer.outcome));
    wire.release("down");
    await world.pass(minute);
    assert.ok(page.online && page.wires.length === 1, "the late answer is no fault");
    await world.end();
  });
  await t.test("four other browsers with two each, and the freeze of a fifth", async () => {
    const world = await createWorld({ people: ["a", "b", "c", "d", "e"].map(person) });
    const pages = [];
    for (const who of world.service.people) pages.push(await world.online(who));
    const open = hang(world);
    for (const page of pages.slice(0, 4)) for (const id of ["1", "2"]) void page.source.submit(cancel(`${page.who.name}${id}`));
    await world.idle();
    assert.equal(open.length, 8);
    assert.equal((await pages[4]!.source.submit(cancel("e1"))).status, "denied");
    assert.equal((await pages[4]!.source.submit(freeze)).status, "confirmed");
    for (const done of open) done({ status: "unknown", message: "" } as never);
    await world.end();
  });
  await t.test("a second attempt of one that hangs is refused, and that is no word about the first", async () => {
    const world = await createWorld();
    const page = await world.online();
    const open = hang(world);
    const first = watched(page.source.submit(cancel("1")));
    void page.source.submit(cancel("2"));
    await world.idle();
    // Both places of this browser are taken, so the host refuses it. The first may still happen.
    const again = watched(page.source.submit(cancel("1")));
    await world.idle();
    assert.deepEqual([again.outcome?.status, first.outcome, open.length], ["unknown", null, 2]);
    for (const done of open) done({ status: "confirmed", duplicate: false, version: 2, summary: "First." } as never);
    await world.idle();
    assert.equal(first.outcome!.status, "confirmed");
    await world.end();
  });
});

test("a session that expires takes the page along, and a new one brings it back", async () => {
  const world = await createWorld();
  const page = await world.online();
  await world.pass(hour - 1);
  assert.ok(page.online && page.wires.length === 1);
  await world.pass(20 * second);
  assert.ok(page.seen.some(it => (it as { reason?: string }).reason?.startsWith(remoteText.bye.expired![0])));
  await world.pass(3 * second);
  assert.ok(page.online);
  assert.equal(page.wires.length, 2);
  await world.end();
});

test("a relay that keeps the view back five times stops the page, until the operator tries again", async () => {
  const world = await createWorld();
  world.relay.refuses = true;
  const page = await world.open();
  page.onWire = wire => { wire.change = (way, bytes, index) => { if (way === "down" && index === 2) wire.holds.down = true; return [bytes]; }; };
  world.relay.refuses = false;
  await world.pass(20 * minute);
  assert.deepEqual([page.now.state, page.now.reason, page.wires.length], ["offline", remoteText.slow, 6]);
  await world.pass(hour);
  assert.equal(page.wires.length, 6);
  page.onWire = null;
  page.source.reconnect();
  await world.idle();
  assert.ok(page.online);
  await world.end();
});

test("what the service said just before the connection closed still counts, and nothing more is sent", async t => {
  const cut = async (what: (world: World, page: WorldPage) => void | Promise<void>) => {
    const world = await createWorld();
    const page = await world.online();
    await what(world, page);
    await world.end();
  };
  await t.test("a goodbye", () => cut(async (world, page) => {
    world.joinedBy(page)[0]!.line.goodbye("tabs");
    wireOf(page).cut();
    await world.idle();
    assert.equal(page.now.cause, "tabs");
  }));
  await t.test("the answer to an action", () => cut(async (world, page) => {
    const wire = wireOf(page);
    wire.holds.down = true;
    const answer = watched(page.source.submit(freeze));
    await world.idle();
    wire.release("down");
    wire.cut();
    await world.idle();
    assert.equal(answer.outcome?.status, "confirmed");
    assert.equal(page.store.current()?.frozen, true);
    assert.equal(page.online, false);
  }));
  await t.test("a press at that moment", () => cut(async (world, page) => {
    const answer = watched(page.source.submit(freeze));
    wireOf(page).cut();
    await world.idle();
    assert.deepEqual([actions(world), answer.outcome?.status], [0, "denied"]);
  }));
  for (const [ms, kept] of [[2_000, true], [2_001, false]] as const) await t.test(`the tab is frozen for ${ms} ms before it is opened`, () => cut(async (world, page) => {
    const wire = wireOf(page);
    world.hooks.crypto = operation => {
      if (operation.name !== "decrypt" || !wire.over) return;
      world.hooks.crypto = null;
      page.time.sleep(ms, 0);
    };
    wire.holds.down = true;
    world.service.state.change({ name: "Last word" });
    wire.release("down");
    wire.cut();
    await world.idle();
    assert.equal(page.store.current()?.name, kept ? "Last word" : "Studio");
    assert.equal(page.online, false);
    await world.pass(3 * second);
    assert.ok(page.online, "either way it comes back");
    assert.equal(page.store.current()?.name, "Last word");
  }));
});
