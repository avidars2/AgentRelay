// The frames that carry a managed text session: between the service and a
// guest on its private socket, and between two services over a machine link.
// Each holds one AR6 packet or says who is there. None names a command.
import { createHash } from "node:crypto";
import { z } from "zod";
import { incoming, request } from "../../coordination.js";

// Guests that one machine may bring. Each has a provider process of its own.
export const maxGuests = 8;
const key = z.string().regex(/^[a-f0-9]{32}$/);
const online = incoming.options[0];
const reply = z.union([incoming.options[1], incoming.options[2]]);
export type Online = z.infer<typeof online>;
export type Reply = z.infer<typeof reply>;

// From a guest on the private socket. null: its text session is over. machine
// names the paired machine whose service it wants, instead of this one: as it was
// typed the first time, then always the machine and key that the service chose.
const pinned = z.strictObject({ id: key, fingerprint: z.string().min(1).max(64) });
export type Pinned = z.infer<typeof pinned>;
export const guestFrame = z.union([
  z.strictObject({ op: z.literal("text"), packet: online, machine: z.union([z.string().min(1).max(64), pinned]).optional() }),
  z.strictObject({ op: z.literal("text"), packet: reply.nullable() })
]);
// To a guest. fingerprint is what the operator sees where the text comes from.
export const serviceFrame = z.union([
  z.strictObject({ op: z.literal("text"), packet: request }),
  z.strictObject({ op: z.literal("text"), state: z.literal("registered"), fingerprint: key }),
  // Comes before anything else from there. The guest stays with that machine.
  z.strictObject({ op: z.literal("text"), state: z.literal("carried"), machine: pinned }),
  z.strictObject({ op: z.literal("text"), state: z.enum(["waiting", "refused"]), reason: z.string().max(300) })
]);
export type ServiceFrame = z.infer<typeof serviceFrame>;

// Over a machine link, where a frame can be lost without any sign of it. So
// the machine of the guests always names all of them, until the other one has
// named the same guests back.
export const machineFrame = z.union([
  z.strictObject({ op: z.literal("text_guests"),
    guests: z.array(z.strictObject({ guest: key, packet: online })).max(maxGuests) }),
  z.strictObject({ op: z.literal("text_seen"), guests: z.array(key).max(maxGuests) }),
  z.strictObject({ op: z.literal("text"), guest: key, packet: z.union([request, reply]).nullable() }),
  // Whether the sender is frozen. Its guests then get no text from anybody.
  z.strictObject({ op: z.literal("text_frozen"), frozen: z.boolean() })
]);
export type MachineFrame = z.infer<typeof machineFrame>;

// Who a guest of another machine is here. Bound to the approved key of that
// machine: with another key nobody can take over the session of a guest.
export function guestKey(machine: string, fingerprint: string, guest: string) {
  return createHash("sha256").update(["agentrelay-ar4/guest", machine, fingerprint, guest].join("\n"))
    .digest("hex").slice(0, 32);
}

// How many frames of one sender count in a minute, wherever that minute starts. One
// that is refused does not count.
export function limiter(perMinute: number, clock: () => number) {
  let times: number[] = [];
  return () => {
    const now = clock();
    // A clock that was set back must not hold anybody for longer than a minute.
    times = times.map(at => Math.min(at, now)).filter(at => now - at < 60_000);
    if (times.length >= perMinute) return false;
    times.push(now);
    return true;
  };
}

// When the next frame of one kind may leave: some at once, then one after each
// wait. In no minute more than both together.
export function pacer(atOnce: number, everyMs: number, clock: () => number) {
  let due = -Infinity;
  return {
    wait: () => Math.max(0, due - (atOnce - 1) * everyMs - clock()),
    left() { due = Math.max(due, clock()) + everyMs; }
  };
}
