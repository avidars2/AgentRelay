import type { DeviceService } from "../devices/index.js";
import type { Timers } from "../messages/coordination.js";
import type { MachineChats } from "./chats.js";
import type { Answer } from "./client-frames.js";
import type { createGuests } from "./guests.js";
import { guestKey, limiter, machineFrame, maxGuests, type MachineFrame, type Online, type Pinned, type Reply, type ServiceFrame } from "./frames.js";

// Registration and text between two paired machines, and nothing else. A guest
// runs next to the service of its own machine. That service carries it to the
// one that the guest named, where the operator may grant it a session. Chats
// that joined their own machine use the same link. See chats.ts.

export type Client = { fingerprint: string; send(frame: ServiceFrame | Answer): boolean; end(): void };
type Connect = (link: { fingerprint: string; machine: string; end(): void }) => () => void;

const seconds = (...list: number[]) => list.map(item => item * 1_000);
// Waits before the list of guests is sent again when no answer came, and
// before a freeze or a resume is told again, which nobody answers.
const announceAfter = seconds(1, 2, 4, 8, 16, 30);
const askAfter = seconds(1, 5, 15);
const framesPerMinute = 120;
// Guests of all other machines together.
const maxHosted = 16;
const reasons = {
  unpaired: "That machine is not paired with this one, or pairing is off here. Pair both machines first.",
  ambiguous: "More than one paired machine has that name. Use the id of the machine instead.",
  crowded: `One machine can bring at most ${maxGuests} text guests to another.`,
  silent: "The other machine did not register this guest. It may have too many guests, or an older AgentRelay.",
  away: "The other machine is not connected now. This guest registers when it is.",
  removed: "The machine that this guest is for is no longer trusted here, or has another key now. Start a new guest."
};

export function createMachineText({ devices, guests, chats, connect, frozen, freezeChanged, clock, timers }: {
  devices: DeviceService;
  guests: ReturnType<typeof createGuests>;
  chats: Pick<MachineChats, "up" | "down" | "receive">;
  connect: Connect;
  // The stored freeze of this workspace, read again for each text.
  frozen(): boolean;
  // Another machine was frozen or resumed, or its link ended.
  freezeChanged(): void;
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

  // Linked machines whose operator stopped everything there.
  const freezes = new Set<string>();
  function hear(machine: string, enabled: boolean) {
    if (enabled === freezes.has(machine)) return;
    if (enabled) freezes.add(machine);
    else freezes.delete(machine);
    freezeChanged();
  }
  // What the other machines were told last about this one.
  let told = frozen();
  const telling = new Map<string, ReturnType<typeof repeating>>();
  function tell(machine: string) {
    telling.get(machine)?.stop();
    telling.set(machine, repeating(announceAfter, () => { send(machine, { op: "text_frozen", frozen: frozen() }); }));
  }

  // Guests on this machine that another machine's service gives text to.
  // They belong to its approved key as well and never move to another one.
  type Route = { fingerprint: string | null; guests: Map<string, { client: Client; online: Online; registered: boolean }>;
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
    const route: Route = routes.get(machine) ?? { fingerprint: null, guests: new Map() };
    let removed = false;
    const { id, fingerprint } = self();
    for (const [guest, entry] of route.guests) {
      const registered = there.includes(guest);
      if (registered && !entry.registered) {
        entry.client.send({ op: "text", state: "registered", fingerprint: guestKey(id, fingerprint!, guest) });
      }
      removed ||= entry.registered && !registered;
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
    // Only when the other end removed a guest that it had.
    if (route.announcing && !removed) return;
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

  // Says who is here until the other end answers with its list.
  function ask(machine: string) {
    missing.get(machine)?.stop();
    missing.set(machine, repeating(askAfter, () => { answer(machine); }));
  }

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
        ask(machine);
      };
      const entry: Hosted = { key, owner: packet.owner, disconnect: connect({ fingerprint: key, machine, end }) };
      hosted.set(machine, of(machine).set(guest, entry));
      guests.join(key, packet, text => send(machine, { op: "text", guest, packet: text as Reply }));
    }
    answer(machine);
  }

  // Ends every guest that is for this machine. They do not come back to it.
  function refuseAll(machine: string) {
    const route = routes.get(machine);
    if (!route) return;
    route.announcing?.stop();
    routes.delete(machine);
    for (const { client } of route.guests.values()) {
      carried.delete(client);
      client.send({ op: "text", state: "refused", reason: reasons.removed });
    }
  }

  function lost(machine: string) {
    const here = [...of(machine).keys()];
    if (here.length && devices.proven(machine)) missing.set(machine, null);
    else missing.get(machine)?.stop();
    for (const guest of here) remove(machine, guest);
    const route = routes.get(machine);
    if (!route) return;
    route.announcing?.stop();
    for (const entry of route.guests.values()) {
      entry.registered = false;
      entry.client.send({ op: "text", state: "waiting", reason: reasons.away });
    }
    if (!route.guests.size) routes.delete(machine);
  }

  // Call after each change of a machine or its link.
  function changed() {
    for (const { id, host, connected, fingerprint } of devices.list()) {
      const route = routes.get(id);
      // Trust is gone, or another key was accepted for this machine.
      if (route?.guests.size && (!devices.proven(id) || route.fingerprint !== fingerprint)) refuseAll(id);
      const works = !host && connected === true && devices.proven(id);
      if (works === linked.has(id)) continue;
      if (works) {
        linked.add(id);
        // First, so the other end holds its text before it knows the guests.
        if (frozen() || routes.get(id)?.guests.size) tell(id);
        announce(id);
        chats.up(id);
        // The other end may not have noticed that the link was gone.
        if (missing.has(id)) ask(id);
      } else {
        linked.delete(id);
        telling.get(id)?.stop();
        telling.delete(id);
        lost(id);
        chats.down(id);
        // Its text waits for the link now. The freeze is told again with it.
        freezes.delete(id);
        freezeChanged();
      }
    }
  }

  const stopListening = [devices.onChange(changed), devices.onMessage((machine, body) => {
    if (devices.proven(machine) && chats.receive(machine, body, enabled => hear(machine, enabled))) return;
    const parsed = machineFrame.safeParse(body);
    // A link that has just been made can bring a frame before its event.
    if (!parsed.success || !devices.proven(machine)) return;
    let admit = limits.get(machine);
    if (!admit) limits.set(machine, admit = limiter(framesPerMinute, clock));
    if (!admit()) return;
    const frame = parsed.data;
    if (frame.op === "text_guests") return roster(machine, frame.guests);
    if (frame.op === "text_seen") return seen(machine, frame.guests);
    if (frame.op === "text_frozen") return hear(machine, frame.frozen);
    const { guest, packet } = frame;
    if (packet?.kind === "ask") {
      // No new turn here while this machine is frozen, whoever asks. The other
      // end repeats the text under the same id once it hears of the resume.
      if (frozen()) return void send(machine, { op: "text_frozen", frozen: true });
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
    // Whether the operator of that machine has frozen it.
    isFrozen: (machine: string) => freezes.has(machine),

    // Call after each commit that may have frozen or resumed this workspace.
    sync() {
      const now = frozen();
      if (now === told) return;
      told = now;
      for (const machine of linked) tell(machine);
    },

    // Whether another machine's service gives this guest its text.
    carries: (client: Client) => carried.has(client),

    // Brings a guest to the machine that it named. A machine chooses its own
    // name and can change it, so a name counts only the first time, only when no
    // other has it, and never when it looks like an id.
    carry(client: Client, wanted: string | Pinned, online: Online) {
      const refuse = (reason: string) => void client.send({ op: "text", state: "refused", reason });
      const isWanted = ({ id, name, fingerprint }: { id: string; name: string; fingerprint: string | null }) =>
        typeof wanted !== "string" ? id === wanted.id && fingerprint === wanted.fingerprint
          : /^[a-f0-9]{32}$/.test(wanted) ? id === wanted : name === wanted;
      const found = devices.list().filter(item => !item.host && devices.proven(item.id) && isWanted(item));
      if (found.length !== 1) {
        return refuse(typeof wanted !== "string" ? reasons.removed : found.length ? reasons.ambiguous : reasons.unpaired);
      }
      const machine = found[0]!.id;
      const fingerprint = found[0]!.fingerprint!;
      const known = carried.get(client);
      if (known !== undefined) {
        // It says again that it is there. Nothing else may change.
        if (known !== machine || routes.get(known)?.guests.get(client.fingerprint)?.online.owner !== online.owner) client.end();
        return;
      }
      const route: Route = routes.get(machine) ?? { fingerprint, guests: new Map() };
      if (route.guests.size >= maxGuests) return refuse(reasons.crowded);
      routes.set(machine, Object.assign(route, { fingerprint }));
      client.send({ op: "text", state: "carried", machine: { id: machine, fingerprint } });
      route.guests.set(client.fingerprint, { client, online, registered: false });
      carried.set(client, machine);
      if (!linked.has(machine)) client.send({ op: "text", state: "waiting", reason: reasons.away });
      // The other end may still know a freeze from before a restart here.
      else if (route.guests.size === 1) tell(machine);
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
      for (const repeats of telling.values()) repeats.stop();
    }
  };
}
