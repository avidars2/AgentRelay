import type { DeviceService } from "../devices/index.js";
import type { Timers } from "../messages/coordination.js";
import type { createGuests } from "./guests.js";
import { guestKey, limiter, machineFrame, maxGuests, type MachineFrame, type Online, type Reply, type ServiceFrame } from "./frames.js";

// Registration and text between two paired machines, and nothing else. A guest
// runs next to the service of its own machine. That service carries it to the
// one that the guest named, where the operator may grant it a session.

export type Client = { fingerprint: string; send(frame: ServiceFrame): boolean; end(): void };
type Connect = (link: { fingerprint: string; machine: string; end(): void }) => () => void;

const seconds = (...list: number[]) => list.map(item => item * 1_000);
// Waits before the list of guests is sent again when no answer came.
const announceAfter = seconds(1, 2, 4, 8, 16, 30);
const askAfter = seconds(1, 5, 15);
const framesPerMinute = 120;
// Guests of all other machines together.
const maxHosted = 16;
const reasons = {
  unpaired: "That machine is not paired with this one, or pairing is off here. Pair both machines first.",
  crowded: `One machine can bring at most ${maxGuests} text guests to another.`,
  silent: "The other machine did not register this guest. It may have too many guests, or an older AgentRelay.",
  away: "The other machine is not connected now. This guest registers when it is.",
  removed: "The machine that this guest was registered with is no longer trusted here."
};

export function createMachineText({ devices, guests, connect, clock, timers }: {
  devices: DeviceService;
  guests: ReturnType<typeof createGuests>;
  connect: Connect;
  clock: () => number;
  timers: Timers;
}) {
  // Machines with a link that works, as last seen.
  const linked = new Set<string>();
  const limits = new Map<string, () => boolean>();
  const self = () => devices.list().find(machine => machine.host)!;
  const send = (machine: string, frame: MachineFrame) => devices.send(machine, frame);

  // Runs now and after each wait, until it is stopped. end follows the last run.
  function repeating(waits: number[], run: () => void, end = () => {}) {
    let timer: unknown;
    let next = 0;
    const go = () => {
      timer = undefined;
      run();
      const wait = waits[next++];
      if (wait === undefined) end();
      else timer = timers.set(go, wait);
    };
    go();
    return {
      stop() {
        if (timer !== undefined) timers.clear(timer);
        timer = undefined;
      }
    };
  }

  // Guests on this machine that another machine's service gives text to.
  type Route = { guests: Map<string, { client: Client; online: Online; registered: boolean }>;
    announcing?: ReturnType<typeof repeating> };
  const routes = new Map<string, Route>();
  const carried = new Map<Client, string>();

  function announce(machine: string) {
    const route = routes.get(machine);
    if (!route) return;
    route.announcing?.stop();
    route.announcing = undefined;
    if (!linked.has(machine)) return;
    route.announcing = repeating(announceAfter, () => {
      send(machine, { op: "text_guests", guests: [...route.guests].map(([guest, { online }]) => ({ guest, packet: online })) });
    }, () => {
      for (const { client, registered } of route.guests.values()) {
        if (!registered) client.send({ op: "text", state: "waiting", reason: reasons.silent });
      }
    });
  }

  function seen(machine: string, there: string[]) {
    const route: Route = routes.get(machine) ?? { guests: new Map() };
    const { id, fingerprint } = self();
    for (const [guest, entry] of route.guests) {
      const registered = there.includes(guest);
      if (registered && !entry.registered) {
        entry.client.send({ op: "text", state: "registered", fingerprint: guestKey(id, fingerprint!, guest) });
      }
      entry.registered = registered;
    }
    if (there.length === route.guests.size && [...route.guests.values()].every(entry => entry.registered)) {
      route.announcing?.stop();
      route.announcing = undefined;
      if (!route.guests.size) routes.delete(machine);
      return;
    }
    // A list that is on its way already answers this. One that was never
    // accepted in full is not started again, or both ends would go on forever.
    if (route.announcing) return;
    routes.set(machine, route);
    announce(machine);
  }

  function drop(client: Client) {
    const machine = carried.get(client);
    if (machine === undefined) return;
    carried.delete(client);
    routes.get(machine)?.guests.delete(client.fingerprint);
    announce(machine);
  }

  // Guests on other machines that registered here.
  type Hosted = { key: string; owner: string; disconnect: () => void };
  const hosted = new Map<string, Map<string, Hosted>>();
  // Machines whose guests went with the link. They are asked for once it is back.
  const missing = new Map<string, ReturnType<typeof repeating> | null>();

  const of = (machine: string) => hosted.get(machine) ?? new Map<string, Hosted>();
  const answer = (machine: string) => send(machine, { op: "text_seen", guests: [...of(machine).keys()] });

  function remove(machine: string, guest: string) {
    const entry = of(machine).get(guest);
    if (!entry) return;
    of(machine).delete(guest);
    if (!of(machine).size) hosted.delete(machine);
    guests.leave(entry.key);
    entry.disconnect();
  }

  function roster(machine: string, named: { guest: string; packet: Online }[]) {
    missing.get(machine)?.stop();
    missing.delete(machine);
    for (const [guest, { owner }] of [...of(machine)]) {
      if (!named.some(item => item.guest === guest && item.packet.owner === owner)) remove(machine, guest);
    }
    const { fingerprint } = devices.list().find(item => item.id === machine)!;
    for (const { guest, packet } of named) {
      if (of(machine).has(guest) || [...hosted.values()].reduce((sum, item) => sum + item.size, 0) >= maxHosted) continue;
      const key = guestKey(machine, fingerprint!, guest);
      // Called when its session or the trust in its machine was revoked.
      const end = () => {
        remove(machine, guest);
        answer(machine);
      };
      const entry: Hosted = { key, owner: packet.owner, disconnect: connect({ fingerprint: key, machine, end }) };
      hosted.set(machine, of(machine).set(guest, entry));
      guests.join(key, packet, text => send(machine, { op: "text", guest, packet: text as Reply }));
    }
    answer(machine);
  }

  function lost(machine: string) {
    const here = [...of(machine).keys()];
    if (here.length && devices.proven(machine)) missing.set(machine, null);
    else missing.get(machine)?.stop();
    for (const guest of here) remove(machine, guest);
    const route = routes.get(machine);
    if (!route) return;
    route.announcing?.stop();
    const trusted = devices.proven(machine);
    for (const [, entry] of route.guests) {
      entry.registered = false;
      if (trusted) entry.client.send({ op: "text", state: "waiting", reason: reasons.away });
      else {
        carried.delete(entry.client);
        entry.client.send({ op: "text", state: "refused", reason: reasons.removed });
      }
    }
    if (!trusted || !route.guests.size) routes.delete(machine);
  }

  // Call after each change of a machine or its link.
  function changed() {
    for (const { id, host, connected } of devices.list()) {
      const works = !host && connected === true && devices.proven(id);
      if (works === linked.has(id)) {
        if (!works && routes.has(id) && !devices.proven(id)) lost(id);
        continue;
      }
      if (works) {
        linked.add(id);
        announce(id);
        // The other end may not have noticed that the link was gone.
        if (missing.has(id)) missing.set(id, repeating(askAfter, () => { answer(id); }));
      } else {
        linked.delete(id);
        lost(id);
      }
    }
  }

  const stopListening = [devices.onChange(changed), devices.onMessage((machine, body) => {
    const parsed = machineFrame.safeParse(body);
    // A link that has just been made can bring a frame before its event.
    if (!parsed.success || !devices.proven(machine)) return;
    let admit = limits.get(machine);
    if (!admit) limits.set(machine, admit = limiter(framesPerMinute, clock));
    if (!admit()) return;
    const frame = parsed.data;
    if (frame.op === "text_guests") return roster(machine, frame.guests);
    if (frame.op === "text_seen") return seen(machine, frame.guests);
    const { guest, packet } = frame;
    if (packet?.kind === "ask") {
      // Only the machine that the guest itself named may ask it.
      routes.get(machine)?.guests.get(guest)?.client.send({ op: "text", packet });
      return;
    }
    const entry = of(machine).get(guest);
    if (!entry) return;
    if (packet) guests.receive(entry.key, packet);
    else guests.over(entry.key);
  })];
  changed();

  return {
    // Whether another machine's service gives this guest its text.
    carries: (client: Client) => carried.has(client),

    // Brings a guest to the machine that it named, by name or id.
    carry(client: Client, name: string, online: Online) {
      const refuse = (reason: string) => void client.send({ op: "text", state: "refused", reason });
      const found = devices.list().filter(item => !item.host && devices.proven(item.id) && (item.id === name || item.name === name));
      if (found.length !== 1) return refuse(reasons.unpaired);
      const machine = found[0]!.id;
      const known = carried.get(client);
      if (known !== undefined) {
        // It says again that it is there. Nothing else may change.
        if (known !== machine || routes.get(known)?.guests.get(client.fingerprint)?.online.owner !== online.owner) client.end();
        return;
      }
      const route = routes.get(machine) ?? { guests: new Map() };
      if (route.guests.size >= maxGuests) return refuse(reasons.crowded);
      routes.set(machine, route);
      route.guests.set(client.fingerprint, { client, online, registered: false });
      carried.set(client, machine);
      if (!linked.has(machine)) client.send({ op: "text", state: "waiting", reason: reasons.away });
      announce(machine);
    },

    // An answer to the other machine. One that is lost is asked for again.
    answer(client: Client, packet: Reply | null) {
      send(carried.get(client)!, { op: "text", guest: client.fingerprint, packet });
    },
    drop,

    close() {
      for (const stop of stopListening) stop();
      for (const route of routes.values()) route.announcing?.stop();
      for (const asking of missing.values()) asking?.stop();
    }
  };
}
