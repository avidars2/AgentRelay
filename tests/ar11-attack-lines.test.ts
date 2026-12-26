// #48, step 7. Slow lines, busy workspaces, tabs that ask for more than their share, and a relay
// that takes nothing from the service. The lines have a speed, and their time is a test clock.
import assert from "node:assert/strict";
import { test } from "node:test";
import { largeAgeMs } from "../dashboard/src/live/contracts/channel.js";
import { remoteText } from "../dashboard/src/live/remote/source.js";
import { remoteBounds } from "../src/dashboard/remote/index.js";
import { linkBounds, turnBounds } from "../src/dashboard/remote/link.js";
import {
  createWorld, kbit, minute, second, wireOf, type World, type WorldOptions, type WorldPage
} from "./ar11-attack-kit.js";
import { initiator, person } from "./ar11-link-kit.js";

const mbit = (n: number) => kbit(n * 1_000);
// A view or a change of nearly 1,048,576 bytes, the most that there can be.
let bodies = 0;
const large = () => ({ messages: [{ id: "m", body: `${bodies++ % 10}`.repeat(1_040_000) }] as never });
const eight = ["a", "b", "c", "d", "e", "f", "g", "h"].map(person);

// Opens a page for each browser at once, over a line of this speed.
function dialIn(world: World, who: WorldOptions["people"], downlink = Infinity) {
  world.relay.downlink = downlink;
  return Promise.all(who!.map(one => world.open(one)));
}
async function until(world: World, done: () => boolean, most: number, slice = 250) {
  const start = world.relay.clock();
  while (!done() && world.relay.clock() - start < most) await world.pass(slice);
  return world.relay.clock() - start;
}

test("a view of 1 MiB comes through 70 kbit/s, and through 68 the page stops after five attempts", async t => {
  // Of the messages alone, as this line has no overhead of its own. It is what fits in 120 seconds. An
  // asked view starts with a fresh age. The update here is made one second after the page was, which is
  // its best moment. The next test has the worst one.
  for (const asked of [true, false]) for (const speed of [100, 70, 68]) await t.test(`${speed} kbit/s, ${asked ? "the first view" : "an update that nobody asked for"}`, async () => {
    const world = await createWorld();
    if (asked) world.service.state.change(large());
    const [page] = await dialIn(world, [world.service.people[0]!], kbit(speed)) as [WorldPage];
    if (!asked) {
      await world.pass(second);
      assert.ok(page.online);
      world.service.state.change(large());
    }
    const there = () => page.online && page.store.current()!.version === world.service.state.version;
    if (speed !== 68) {
      const took = await until(world, there, 5 * minute);
      assert.ok(there() && page.wires.length === 1, JSON.stringify(page.now));
      assert.ok(took > 80 * second && took <= largeAgeMs, `${took}`);
      // And it stays.
      await world.pass(5 * minute);
      assert.ok(there() && page.wires.length === 1);
    } else {
      await world.pass(20 * minute);
      assert.deepEqual([page.now.state, page.now.reason, page.wires.length], ["offline", remoteText.slow, asked ? 5 : 6]);
    }
    await world.end();
  });
});

test("an update of 1 MiB right before a beat comes through 100 kbit/s, and at 80 only with the next connection", async t => {
  // It carries the seen of the moment in which it was made, and that is nearly 20 seconds old then.
  for (const speed of [100, 80]) await t.test(`${speed} kbit/s`, async () => {
    const world = await createWorld();
    const [page] = await dialIn(world, [world.service.people[0]!], kbit(speed)) as [WorldPage];
    await world.pass(39.5 * second);
    world.service.state.change(large());
    const there = () => page.online && page.store.current()!.version === world.service.state.version;
    const took = await until(world, there, 10 * minute);
    assert.ok(there(), JSON.stringify(page.now));
    assert.equal(page.wires.length, speed === 100 ? 1 : 2, `${took}`);
    await world.end();
  });
});

test("eight tabs with large views are all back after the relay went away, on 1 Mbit/s", async t => {
  const world = await createWorld({ people: eight.slice(0, 2), uplink: mbit(1) });
  t.after(world.end);
  world.service.state.change(large());
  const people = world.service.people;
  const pages = await dialIn(world, [...people, ...people, ...people, ...people]);
  await until(world, () => pages.every(page => page.online), 5 * minute);
  assert.ok(pages.every(page => page.wires.length === 1));
  world.relay.lose();
  await world.idle();
  assert.ok(pages.every(page => !page.online));
  const took = await until(world, () => pages.every(page => page.online), 5 * minute);
  assert.ok(pages.every(page => page.online) && took < 2 * minute, `${took}`);
  // The first try comes before the service is back.
  assert.ok(pages.every(page => page.wires.length <= 3), pages.map(page => page.wires.length).join(" "));
});

test("a phone on a slow line does not hold up a computer on a fast one", async t => {
  await t.test("a large update", async () => {
    const world = await createWorld({ people: eight.slice(0, 2), uplink: mbit(10) });
    const [phone] = await dialIn(world, [eight[0]!], kbit(100)) as [WorldPage];
    const [desktop] = await dialIn(world, [eight[1]!]) as [WorldPage];
    await world.pass(5 * second);
    const from = desktop.seen.length;
    world.service.state.change(large());
    const has = (page: WorldPage) => page.store.current()!.version === world.service.state.version;
    const fast = await until(world, () => has(desktop), 5 * minute);
    assert.ok(fast <= 5 * second && !has(phone), `${fast}`);
    await until(world, () => has(phone), 5 * minute);
    assert.ok(phone.online && desktop.online);
    assert.deepEqual([desktop.seen.length, desktop.wires.length, phone.wires.length], [from, 1, 1], "the fast one was live all the time");
    await world.end();
  });
  await t.test("three phones with first views, and 1 Mbit/s for all", async () => {
    const world = await createWorld({ people: eight.slice(0, 4), uplink: mbit(1) });
    world.service.state.change(large());
    const phones = await dialIn(world, eight.slice(0, 3), kbit(100));
    await world.pass(second);
    const [desktop] = await dialIn(world, [eight[3]!]) as [WorldPage];
    const took = await until(world, () => desktop.online, 5 * minute);
    assert.ok(took <= 60 * second && phones.every(page => !page.online), `${took}`);
    await until(world, () => phones.every(page => page.online), 5 * minute);
    assert.ok([desktop, ...phones].every(page => page.online && page.wires.length === 1));
    await world.end();
  });
});

test("tabs that ask for the whole view again and again do not keep a new page out", async t => {
  // The page is the real one, with a store that never has what it needs.
  function greedy(page: WorldPage) {
    const { receive } = page.store;
    page.store.receive = frame => { const said = receive(frame); return frame.type === "delta" ? "resync" : said; };
  }
  for (const [asking, speed, most] of [[4, 1, 60], [4, 4, 30]] as const) await t.test(`${asking} of them on ${speed} Mbit/s`, async () => {
    const world = await createWorld({ people: eight.slice(0, 2), uplink: mbit(speed) });
    world.service.state.change(large());
    const tabs = await dialIn(world, Array(asking).fill(eight[0]!) as typeof eight);
    await until(world, () => tabs.every(page => page.online), 5 * minute);
    tabs.forEach(greedy);
    const tick = async (ms: number, done = () => false) => {
      const start = world.relay.clock();
      for (let i = 0; world.relay.clock() - start < ms && !done(); i++) {
        world.service.state.change({ name: `Tick ${i}` });
        await world.pass(second);
      }
      return world.relay.clock() - start;
    };
    await tick(20 * second);
    const before = tabs.map(page => wireOf(page).came.down.length);
    const [phone] = await dialIn(world, [eight[1]!]) as [WorldPage];
    const took = await tick(5 * minute, () => phone.store.current() !== null);
    assert.ok(phone.store.current() && took <= most * second, `${took}`);
    assert.ok(tabs.every((page, i) => wireOf(page).came.down.length > before[i]! || page.wires.length > 1), "they went on asking");
    await world.end();
  });
  await t.test("32 honest first views on 1 Mbit/s all come before anybody is told that the computer is busy", async () => {
    const world = await createWorld({ people: eight, uplink: mbit(1) });
    world.service.state.change(large());
    const pages = await dialIn(world, [...eight, ...eight, ...eight, ...eight]);
    const took = await until(world, () => pages.every(page => page.online), 8 * minute, second);
    assert.ok(pages.every(page => page.online && page.wires.length === 1), `${pages.filter(page => page.online).length} of 32`);
    assert.ok(took < turnBounds.busyMs, `${took}`);
    await world.end();
  });
});

test("5,000 small changes in ten seconds leave a page that only looks online", async t => {
  const world = await createWorld();
  t.after(world.end);
  const page = await world.online();
  const from = page.seen.length;
  for (let i = 0; i < 5_000; i++) {
    world.service.state.change({ name: `Change ${i}` });
    await world.pass(2);
  }
  assert.deepEqual([page.store.current()?.name, page.online, page.wires.length, page.seen.length], ["Change 4999", true, 1, from]);
  // It reports by the number of frames, long before the 1,024 of the window.
  assert.ok(wireOf(page).came.up.length >= 2 + Math.floor(5_000 / 512));
});

test("what waits for 32 pages that the relay does not read stays below 64 MiB, and after 60 seconds the link ends", async () => {
  const world = await createWorld({ people: eight });
  const pages = await dialIn(world, [...eight, ...eight, ...eight, ...eight]);
  assert.ok(pages.every(page => page.online));
  world.relay.stuck = true;
  world.relay.link.at.held = true;
  const waiting = () => world.service.joined.filter(it => !it.closes).reduce((sum, it) => sum + it.line.waiting, 0);
  let most = 0;
  for (let i = 0; i < 6; i++) {
    world.service.state.change({ messages: [{ id: "m", body: `${i}`.repeat(500_000) }] as never });
    most = Math.max(most, waiting());
    // The part in the socket counts twice here. The rest of it are the link's own messages.
    assert.ok(waiting() + world.relay.link.waiting <= remoteBounds.totalBytes);
    for (const { line } of world.service.joined) assert.ok(line.waiting <= remoteBounds.queueBytes);
    await world.idle();
  }
  assert.ok(most > 60 * 1_048_576 && most <= remoteBounds.totalBytes, `${most}`);
  world.relay.away = true;
  const lost = () => world.service.log.filter(entry => entry.event === "lost");
  await world.pass(linkBounds.stalledMs - 1);
  assert.deepEqual(lost(), []);
  await world.pass(1);
  assert.deepEqual(lost(), [{ event: "lost", why: "stalled" }]);
  assert.equal(waiting(), 0);
  // Every page comes back once it reads again.
  world.relay.stuck = world.relay.away = false;
  await world.pass(3 * minute);
  assert.ok(pages.every(page => page.online));
  await world.end();
});

test("a relay that lets one message through each 59 seconds costs a bounded memory and shows nobody anything as live", async t => {
  const world = await createWorld({ people: eight.slice(0, 2) });
  t.after(world.end);
  const pages = await dialIn(world, eight.slice(0, 2));
  world.relay.stuck = true;
  world.relay.link.at.held = true;
  const { link } = world.relay;
  // Of both pages together: they share the one message, and most of them come too late for either.
  const came = () => pages.flatMap(page => page.wires).reduce((sum, wire) => sum + wire.came.down.length, 0);
  const before = came();
  let most = 0, live = 0, inARow = 0;
  for (let i = 0; i < 61; i++) {
    world.service.state.change({ messages: [{ id: "m", body: `${i % 10}`.repeat(300_000) }] as never });
    await world.pass(59 * second);
    world.relay.passOn();
    await world.idle();
    most = Math.max(most, link.waiting + world.service.joined.filter(it => !it.closes).reduce((sum, it) => sum + it.line.waiting, 0));
    if (i > 0) live += pages.filter(page => page.online).length;
    // The numbers of one link go on, so it was never a new one.
    if (world.relay.link === link) inARow++;
  }
  assert.equal(live, 0);
  assert.ok(came() > before, `${before} then ${came()}`);
  // It is not ended, because each message that leaves starts the 60 seconds anew. The document says so.
  assert.equal(inARow, 61);
  assert.ok(most < 6 * 1_048_576, `${most}`);
});

test("all browsers together have 32 unfinished handshakes, and the places are free again after ten seconds", async t => {
  const world = await createWorld({ people: eight });
  t.after(world.end);
  const back: string[] = [];
  const begin = (who: typeof eight[number]) => {
    const n = world.relay.invent(who.digest, item => back.push("bytes" in item ? `${item.bytes.length}` : item.kind));
    world.relay.link.give({ kind: "data", n, bytes: initiator(who.key).first });
  };
  for (let i = 0; i < 4; i++) eight.forEach(begin);
  assert.deepEqual(back.splice(0), Array(32).fill("48"));
  // The 33rd costs nothing but the answer.
  begin(eight[0]!);
  assert.deepEqual(back.splice(0), ["close"]);
  assert.equal((await world.open(eight[1]!)).online, false);
  await world.pass(10 * second + 1);
  assert.equal(back.filter(kind => kind === "close").length, 32);
  await world.pass(5 * second);
  assert.ok(world.pages[0]!.online);
});
