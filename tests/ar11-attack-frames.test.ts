// #48, step 7. A relay that reads, changes, repeats, swaps, drops and invents messages between
// the two real ends. docs/ar11/channel.md says what then may happen.
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { test } from "node:test";
import { remoteText } from "../dashboard/src/live/remote/source.js";
import { newEphemeral } from "../src/dashboard/remote/seal.js";
import {
  cancel, changed, createWorld, forged, freeze, minute, seals, second, secretOf, takeRepeats, watched, wireOf, type World
} from "./ar11-attack-kit.js";
import { exchangeKey, initiator, person, publicOf, room, serviceSeed } from "./ar11-link-kit.js";
import { made } from "./ar11-relay-kit.js";

const actions = (world: World) => world.service.actions.calls.length;
const nameOf = (page: { store: { current(): { name: string } | null } }) => page.store.current()?.name;

test("all that the relay handles holds no word, no name and no key, and its sizes and numbers are those of A8", async t => {
  const secrets = ["Quarterly zebra plan", "reviewer-otter", "launch the walrus"];
  const world = await createWorld();
  t.after(world.end);
  world.service.state.change({ name: secrets[0]!, agents: [{ id: "a", name: secrets[1]! }] as never });
  const page = await world.online();
  const wire = wireOf(page);
  const view = Buffer.byteLength(JSON.stringify({ type: "snapshot", protocol: 1, now: 0, view: page.store.current() }));
  const sealedView = wire.came.down[2]!.length - 21;
  assert.ok(Math.abs(sealedView - view) < 30, "a frame is 21 bytes longer than its text, so the relay learns the size");
  assert.deepEqual(wire.came.up.map(bytes => bytes.length), [48, 64]);
  assert.deepEqual(wire.came.down.slice(0, 2).map(bytes => bytes.length), [48, 21]);

  const answer = watched(page.source.submit({ ...freeze, operationId: secrets[2]! }));
  await world.idle();
  assert.equal(answer.outcome?.status, "confirmed");
  await page.source.history({ search: secrets[2]! });
  // One message for each text and none more: an action, then a question. Its update and two answers.
  assert.deepEqual([wire.came.up.length, wire.came.down.length], [4, 6]);

  const handled = Buffer.concat([
    ...wire.came.up, ...wire.came.down, Buffer.from(wire.names.join(" ")),
    ...world.relay.told.flatMap(item => item.kind === "knocks" ? item.entries.map(entry => entry.digest) : [])
  ]);
  const holds = (secret: Uint8Array) => {
    const raw = Buffer.from(secret);
    return handled.includes(raw) || ["hex", "base64", "base64url"].some(form => handled.includes(raw.toString(form as "hex")));
  };
  const { key, digest, knock } = page.who;
  const privateOf = (own: typeof key) => own.export({ format: "der", type: "pkcs8" }).subarray(-32);
  for (const secret of [...secrets.map(text => Buffer.from(text)), Buffer.from("snapshot"), Buffer.from("operationId"),
    privateOf(key), publicOf(key), Buffer.from(serviceSeed), publicOf(exchangeKey(serviceSeed)), room.seed]) assert.equal(holds(secret), false);
  // The search finds what the relay is meant to know.
  assert.ok(holds(digest) && holds(knock));
});

test("one changed byte in a frame ends the connection: no action runs and no view is shown", async t => {
  for (const at of [0, 60, -1]) for (const way of ["up", "down"] as const) await t.test(`byte ${at}, ${way}`, async () => {
    const world = await createWorld();
    const page = await world.online();
    const wire = wireOf(page);
    wire.change = (which, bytes) => [which === way ? changed(bytes, at) : bytes];
    if (way === "up") {
      const answer = watched(page.source.submit(freeze));
      await world.idle();
      assert.equal(answer.outcome?.status, "unknown", "it left, so the page does not claim that it did not happen");
    } else {
      world.service.state.change({ name: "Changed on the way" });
      await world.idle();
    }
    assert.equal(actions(world), 0);
    assert.notEqual(nameOf(page), "Changed on the way");
    assert.equal(page.now.state, "reconnecting");
    assert.equal(wire.over, true);
    // It comes back by itself, and through an honest relay all is well.
    await world.pass(2 * second);
    assert.ok(page.online);
    assert.equal(nameOf(page), way === "down" ? "Changed on the way" : "Studio");
    await world.end();
  });
  await t.test("the first view", async () => {
    const world = await createWorld();
    world.relay.refuses = true;
    const page = await world.open();
    page.onWire = wire => { wire.change = (way, bytes, index) => [way === "down" && index === 2 ? changed(bytes, 100) : bytes]; };
    world.relay.refuses = false;
    await world.pass(2 * second);
    assert.equal(page.wires.length, 2);
    assert.equal(page.store.current(), null);
    assert.equal(page.online, false);
    await world.end();
  });
});

test("a frame that comes twice is never carried out twice, on its own connection or on another", async t => {
  await t.test("an action, twice in a row", async () => {
    const world = await createWorld();
    const page = await world.online();
    wireOf(page).change = (way, bytes) => way === "up" ? [bytes, bytes] : [bytes];
    page.source.submit(freeze).catch(() => {});
    await world.idle();
    assert.equal(actions(world), 1);
    assert.equal(page.online, false, "the second one ended the connection");
    await world.end();
  });
  await t.test("an action, once more when others have passed", async () => {
    const world = await createWorld();
    const page = await world.online(), wire = wireOf(page);
    for (const id of ["1", "2", "3"]) await page.source.submit(cancel(id));
    assert.equal(actions(world), 3);
    wire.give("up", wire.came.up[2]!);
    await world.idle();
    assert.deepEqual([actions(world), page.online], [3, false]);
    await world.end();
  });
  await t.test("an update of the view", async () => {
    const world = await createWorld();
    const page = await world.online();
    wireOf(page).change = (way, bytes) => way === "down" ? [bytes, bytes] : [bytes];
    world.service.state.change({ name: "Once" });
    await world.idle();
    assert.deepEqual([nameOf(page), page.store.current()?.version, page.online], ["Once", 2, false]);
    await world.end();
  });
  await t.test("on another tab of the same browser, and on the next connection of the same tab", async () => {
    const world = await createWorld();
    const [one, two] = [await world.online(), await world.online()];
    await one.source.submit(cancel("1"));
    const action = wireOf(one).came.up[2]!, update = wireOf(one).came.down[3]!;
    wireOf(two).give("up", action);
    await world.idle();
    assert.deepEqual([actions(world), one.online, two.online], [1, true, false]);
    await world.pass(2 * second);
    assert.ok(two.online);
    wireOf(two).give("down", update);
    await world.idle();
    assert.equal(two.online, false);
    wireOf(one).cut();
    await world.pass(2 * second);
    assert.ok(one.online && one.wires.length === 2);
    wireOf(one).give("up", action);
    await world.idle();
    assert.deepEqual([actions(world), one.online], [1, false]);
    await world.end();
  });
});

test("a handshake that is repeated gets 48 bytes and nothing more", async t => {
  const world = await createWorld();
  t.after(world.end);
  const page = await world.online(), { came } = wireOf(page);
  await page.source.submit(cancel("1"));
  const joined = world.service.joined.length;
  const back: string[] = [];
  const replay = (messages: Uint8Array[]) => {
    const n = world.relay.invent(page.who.digest);
    world.relay.inventions.set(n, item => back.push("bytes" in item ? `${item.kind} ${item.bytes.length}` : item.kind));
    for (const bytes of messages) world.relay.link.give({ kind: "data", n, bytes });
  };
  replay(came.up.slice(0, 1));
  await world.pass(10 * second);
  assert.deepEqual(back, ["data 48"], "at the end of the 10 seconds it is still there");
  await world.pass(1);
  assert.deepEqual(back.splice(0), ["data 48", "close"]);
  // With all that followed, in one go.
  replay(came.up);
  await world.idle();
  assert.deepEqual(back, ["data 48", "close"]);
  assert.deepEqual([world.service.joined.length, actions(world)], [joined, 1]);
  assert.ok(page.online);
});

test("a fresh ephemeral key is what keeps a repeated connection out, and one that comes again ends remote access", async () => {
  const fixed = newEphemeral();
  const seams = { ephemeral: () => fixed };
  const first = await createWorld({ seams });
  const page = await first.online();
  await page.source.submit(freeze);
  assert.equal(actions(first), 1);
  const recorded = [...wireOf(page).came.up];

  // The same service, which remembers the keys that it has used.
  const again = first.relay.invent(page.who.digest);
  const back: string[] = [];
  first.relay.inventions.set(again, item => back.push(item.kind));
  for (const bytes of recorded) first.relay.link.give({ kind: "data", n: again, bytes });
  await first.idle();
  assert.deepEqual(back.filter(kind => kind === "data"), [], "not even message 2");
  assert.equal(first.service.remote.state, "broken");
  assert.equal(actions(first), 1);
  assert.equal(first.service.log.filter(entry => entry.event === "repeatedKey").length, 1);
  assert.equal(page.online, false);
  await first.end();
  assert.deepEqual(takeRepeats(), []);

  // One that has forgotten them, with a generator that is just as broken. Then the attack works.
  const second = await createWorld({ seams });
  const n = second.relay.invent(page.who.digest);
  for (const bytes of recorded) second.relay.link.give({ kind: "data", n, bytes });
  await second.idle();
  assert.equal(actions(second), 1, "without the memory a recorded freeze runs again");
  assert.ok(takeRepeats().length > 0, "and the record of keys and numbers shows it");
  await second.end();
});

test("frames in another order, or sent back to whoever sealed them, end the connection", async t => {
  await t.test("two actions", async () => {
    const world = await createWorld();
    const page = await world.online(), wire = wireOf(page);
    wire.holds.up = true;
    const answers = [watched(page.source.submit(cancel("1"))), watched(page.source.submit(cancel("2")))];
    await world.idle();
    assert.equal(wire.kept.up.length, 2);
    wire.kept.up.reverse();
    wire.release("up");
    await world.idle();
    assert.deepEqual([actions(world), page.online, ...answers.map(it => it.outcome?.status)], [0, false, "unknown", "unknown"]);
    await world.end();
  });
  await t.test("two updates", async () => {
    const world = await createWorld();
    const page = await world.online(), wire = wireOf(page);
    wire.holds.down = true;
    world.service.state.change({ name: "One" });
    world.service.state.change({ name: "Two" });
    wire.kept.down.reverse();
    wire.release("down");
    await world.idle();
    assert.deepEqual([nameOf(page), page.online], ["Studio", false]);
    await world.end();
  });
  await t.test("two parts of one view", async () => {
    const world = await createWorld();
    world.service.state.change({ name: "n".repeat(200_000) });
    world.relay.refuses = true;
    const page = await world.open();
    page.onWire = wire => { wire.change = (way, bytes, index) => way === "up" || index < 2 ? [bytes] : index === 2 ? [] : index === 3 ? [bytes, wire.came.down[2]!] : [bytes]; };
    world.relay.refuses = false;
    await world.pass(2 * second);
    assert.ok(wireOf(page).came.down[2]!.length === 65_535 && wireOf(page).over);
    assert.equal(page.store.current(), null);
    await world.end();
  });
  await t.test("back to its sender", async () => {
    const world = await createWorld();
    const page = await world.online(), wire = wireOf(page);
    // The number of each frame that goes back is the one that is due, and its seen would pass. So
    // only the key of the other direction is in the way.
    wire.holds.down = true;
    for (let i = 1; i <= 5; i++) void page.source.submit(cancel(`${i}`));
    await world.idle();
    const [joined] = world.joinedBy(page);
    assert.equal(joined!.heard.length, 5);
    wire.give("up", wire.came.down[6]!);
    await world.idle();
    assert.deepEqual([joined!.closes, joined!.heard.length], [1, 5], "it did not even read it");
    wire.release("down");
    await world.pass(2 * second);
    assert.ok(page.online);
    const next = wireOf(page);
    next.holds.down = true;
    for (let i = 6; i <= 8; i++) void page.source.submit(cancel(`${i}`));
    await world.idle();
    next.give("down", next.came.up[4]!);
    await world.idle();
    // A text that it had read and not understood would be a mismatch.
    assert.deepEqual([page.online, page.now.reason, actions(world)], [false, remoteText.lost, 8]);
    await world.end();
  });
});

test("a frame that is left out is noticed with the next one, or by the clock when none follows", async t => {
  await t.test("an action, and the next one does not run in its place", async () => {
    const world = await createWorld();
    const page = await world.online(), wire = wireOf(page);
    wire.change = (way, bytes, index) => way === "up" && index === 2 ? [] : [bytes];
    const answers = ["1", "2"].map(id => watched(page.source.submit(cancel(id))));
    await world.idle();
    assert.deepEqual([actions(world), page.online, ...answers.map(it => it.outcome?.status)], [0, false, "unknown", "unknown"]);
    await world.end();
  });
  await t.test("an update, and the next one is not taken for it", async () => {
    const world = await createWorld();
    const page = await world.online(), wire = wireOf(page);
    wire.change = (way, bytes, index) => way === "down" && index === 3 ? [] : [bytes];
    world.service.state.change({ frozen: true });
    await world.idle();
    assert.ok(page.online, "nobody can know yet");
    world.service.state.change({ name: "Later" });
    await world.idle();
    assert.deepEqual([page.store.current()?.frozen, nameOf(page), page.online], [false, "Studio", false]);
    await world.end();
  });
  await t.test("the last one before the relay falls silent", async () => {
    const world = await createWorld();
    const page = await world.online(), wire = wireOf(page);
    wire.holds.down = true;
    world.service.state.change({ frozen: true });
    await world.pass(minute);
    assert.ok(page.online && !page.store.current()!.frozen, "60,000 ms after its last word that the service has named");
    await world.pass(1);
    assert.equal(page.online, false);
    await world.end();
  });
  await t.test("one part of a view", async () => {
    const world = await createWorld();
    world.service.state.change({ name: "n".repeat(200_000) });
    world.relay.refuses = true;
    const page = await world.open();
    page.onWire = wire => { wire.change = (way, bytes, index) => way === "down" && index === 3 ? [] : [bytes]; };
    world.relay.refuses = false;
    await world.pass(2 * second);
    assert.deepEqual([page.store.current(), page.online, wireOf(page).over], [null, false, true]);
    await world.end();
  });
});

test("a browser that somebody invents gets 48 bytes, also when he knows every public key and the knock", async t => {
  const world = await createWorld();
  t.after(world.end);
  const phone = world.service.people[0]!;
  const stranger = generateKeyPairSync("x25519").privateKey;
  for (const [what, shown] of [["a key of his own", publicOf(stranger)], ["the key of the phone, without its private part", publicOf(phone.key)]] as const) {
    const side = initiator(stranger);
    const n = world.relay.invent(phone.digest);
    const back: Uint8Array[] = [];
    let closed = 0;
    world.relay.inventions.set(n, item => { if (item.kind === "data") back.push(item.bytes); else if (item.kind === "close") closed++; });
    world.relay.link.give({ kind: "data", n, bytes: side.first });
    assert.deepEqual(back.map(bytes => bytes.length), [48]);
    world.relay.link.give({ kind: "data", n, bytes: side.third(back[0]!, shown).message });
    // At once, and not when the ten seconds are over.
    assert.deepEqual([back.length, closed], [1, 1], what);
    await world.pass(minute);
    assert.deepEqual([back.length, closed, world.service.joined.length], [1, 1, 0], what);
  }
});

test("a service that somebody invents never gets the key of the browser", async t => {
  const other = made("service of another");
  await t.test("one with a key of its own", async () => {
    const world = await createWorld({ options: { serviceKey: other } });
    const page = await world.open();
    await world.pass(10 * minute);
    assert.ok(page.wires.length > 3);
    // Message 1 holds a fresh key and a tag. Its own key would come in message 3.
    for (const wire of page.wires) assert.deepEqual([wire.came.up.map(bytes => bytes.length), wire.came.down.length], [[48], 0]);
    assert.deepEqual([page.now.state, page.store.current()], ["offline", null]);
    await world.end();
  });
  await t.test("one that makes a right message 2 from all that is public", async () => {
    const stranger = generateKeyPairSync("x25519").privateKey;
    for (const [what, secret, sent] of [
      ["a key of its own", (first: Uint8Array) => secretOf(stranger, first), [48]], ["no secret at all", () => new Uint8Array(32), [48]],
      // Shows that nothing else is wrong with what it makes.
      ["the real key", (first: Uint8Array) => secretOf(exchangeKey(serviceSeed), first), [48, 64]]
    ] as const) {
      const world = await createWorld();
      world.relay.refuses = true;
      const page = await world.open();
      page.onWire = wire => { wire.change = (way, bytes, index) => {
        if (way === "up" && index === 0) wire.give("down", forged(bytes, secret(bytes)));
        return [];
      }; };
      world.relay.refuses = false;
      await world.pass(second);
      const [, wire] = page.wires;
      assert.deepEqual([wire!.came.up.map(bytes => bytes.length), wire!.over], [sent, sent.length === 1], what);
      await world.end();
    }
  });
  await t.test("one that answers something", async () => {
    const world = await createWorld();
    world.relay.refuses = true;
    const page = await world.open();
    let reply = () => randomBytes(48) as Uint8Array;
    page.onWire = wire => { wire.change = (way, bytes, index) => way === "down" && index === 0 ? [reply()] : [bytes]; };
    world.relay.refuses = false;
    await world.pass(2 * second);
    // A real message 2 that was meant for an earlier connection.
    const old = wireOf(page).came.down[0]!;
    reply = () => old;
    await world.pass(4 * second);
    const tried = page.wires.slice(1);
    assert.equal(tried.length, 2);
    for (const wire of tried) assert.deepEqual([wire.came.up.map(bytes => bytes.length), wire.over], [[48], true]);
    await world.end();
  });
});

test("two browsers whose messages change places both end, at the start and later", async t => {
  const swap = (a: { wires: World["relay"]["wires"] }, b: { wires: World["relay"]["wires"] }) => {
    const [one, two] = [a.wires.at(-1)!, b.wires.at(-1)!];
    [one.n, two.n] = [two.n, one.n];
  };
  await t.test("the numbers later", async () => {
    const world = await createWorld();
    const phone = await world.online(world.service.people[0]), laptop = await world.online(world.service.people[1]);
    swap(phone, laptop);
    void phone.source.submit(freeze);
    void laptop.source.submit(cancel("1"));
    await world.idle();
    assert.deepEqual([actions(world), phone.online, laptop.online], [0, false, false]);
    await world.end();
  });
  await t.test("the digests at the start", async () => {
    // The knock of each opens the place of the other.
    const [phone, laptop] = [person("phone"), person("laptop")];
    const world = await createWorld({ people: [{ ...phone, digest: laptop.digest }, { ...laptop, digest: phone.digest }], options: { knocks: [phone.entry, laptop.entry] } });
    const pages = [await world.open(world.service.people[0]), await world.open(world.service.people[1])];
    assert.deepEqual([world.service.joined.length, ...pages.map(page => page.store.current())], [0, null, null]);
    for (const page of pages) assert.deepEqual([wireOf(page).came.down.map(bytes => bytes.length), wireOf(page).over], [[48], true]);
    await world.end();
  });
});

test("a browser that may only look sees the view and its history, and a refused action costs it nothing", async t => {
  const world = await createWorld({ mayAct: () => false });
  t.after(world.end);
  const page = await world.online();
  const outcome = await page.source.submit(freeze);
  assert.equal(outcome.status, "denied");
  assert.equal(actions(world), 0);
  world.service.state.change({ name: "Still here" });
  await world.idle();
  assert.deepEqual([nameOf(page), page.online, page.wires.length], ["Still here", true, 1]);
  assert.deepEqual(await page.source.history({}), { entries: [], next: null });
});

test("a seal that fails ends the connection, and its number is not used again", async () => {
  const world = await createWorld();
  const page = await world.online();
  seals.fails = "page";
  const answer = watched(page.source.submit(freeze));
  await world.idle();
  assert.deepEqual([seals.fails, wireOf(page).came.up.length, page.online, answer.outcome?.status, actions(world)], [null, 2, false, "denied", 0]);
  await world.pass(2 * second);
  assert.ok(page.online);
  seals.fails = "service";
  world.service.state.change({ name: "Not sealed" });
  await world.idle();
  assert.deepEqual([seals.fails, nameOf(page), page.online], [null, "Studio", false]);
  await world.pass(3 * second);
  assert.deepEqual([nameOf(page), page.online, page.wires.length], ["Not sealed", true, 3]);
  await world.end();
});

test("both ends were watched while they sealed", async () => {
  const before = seals.count;
  const world = await createWorld();
  const page = await world.online();
  await page.source.submit(freeze);
  // Two tags of the page's handshake and one of the service's, three with the payloads, then four
  // frames: the welcome, the view, the action, and the update with its answer.
  assert.equal(seals.count - before, 4 + 5);
  await world.end();
});
