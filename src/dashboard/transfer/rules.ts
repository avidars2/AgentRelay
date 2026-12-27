// The rules behind a transfer between two computers of the operator (AR7, slice 5c). One place for all moments: the
// question about the size, the offer, the first byte, each piece, going on after a break and the final name. talk.ts and
// running.ts ask it each time, and nothing here is kept. It reads no disk and changes nothing.
//
// This is the side that receives. What may leave a computer is decided in desk.ts, by leaves(). Both use the same people.
import type { TextRules } from "../text/rules.js";
import type { MachineChats } from "../text/chats.js";
import { chatName } from "../text/chat-frames.js";
import type { OwnComputers } from "../text/own.js";
import type { DeviceService } from "../devices/index.js";
import type { People } from "./desk.js";
import type { TransferLimits } from "./limit.js";
import type { Receives } from "./receives.js";
import type { RunningOptions } from "./running.js";

export type RuleParts = {
  devices: Pick<DeviceService, "proven">;
  own: Pick<OwnComputers, "counts" | "homeOf" | "isKept" | "agent">;
  chats: Pick<MachineChats, "chatOf" | "sessionsOf">;
  rules: Pick<TextRules, "grantOf" | "denial" | "active">;
  people: Pick<People, "chat" | "held" | "reader">;
  receives: Pick<Receives, "isOn" | "isKept">;
  limit: Pick<TransferLimits, "isFull">;
  // Everything on this computer is frozen.
  frozen(): boolean;
  clock: () => number;
};

export function createTransferRules({ devices, own, chats, rules, people, receives, limit, frozen, clock }: RuleParts): Pick<RunningOptions, "rules" | "names"> {
  // A chat of exactly that computer with a running working session here. The marks of both computers are there.
  const comesFrom = (session: string, machine: string) => people.reader(session)?.machine === machine;
  // Tier A that he set here, for a chat of the other computer. That computer does not know of it, so nobody is asked there. It
  // counts also when that computer says tier A too, or it could undo his choice by saying so.
  function isLoweredHere(session: string) {
    const home = own.homeOf(session);
    return rules.grantOf(session)?.tier === "A" && (!home || home.lowered || home.tier !== "A");
  }

  return {
    rules: {
      // Its key is approved and has a link now, and both computers confirmed the two marks over that link.
      counts: machine => devices.proven(machine) && own.counts(machine),

      takes(machine, again) {
        // Also when a mark or the key is gone or is another one: the switch belongs to those of its moment.
        if (!receives.isOn(machine)) return receives.isKept(machine) ? "held" : "off";
        if (frozen()) return "held";
        // One that was accepted before is asked about the limit in running.ts, which knows whether it was counted.
        return !again && limit.isFull() ? "limit" : null;
      },

      may(machine, offered, { from, to, whole }) {
        // First what ends it for good.
        const writer = rules.grantOf(from), reader = rules.grantOf(to);
        // He can keep a chat on this computer also while something comes for it. Then the other computer knows it no more.
        if (!writer || !reader || !people.chat(to) || own.isKept(to) || !comesFrom(from, machine)) return "route";
        const denial = rules.denial(writer, reader.role, to);
        if (denial?.code === "no_route" || isLoweredHere(from)) return "route";
        // Tier A for a reason that both computers know, and the offer does not say that he was asked. The other computer can hear
        // of the change a moment later than this one. Then it asks him, and the transfer goes on after his yes.
        const waits = (denial !== null || reader.tier === "A") && !offered.asked;
        // When everything is here already, nothing goes any more that a no could stop, so nobody is asked there.
        if (waits && whole) return "route";
        // The writer can also be paused at its home only, and this computer shows that too.
        if ([from, to].some(session => people.held(session) !== null) || own.agent(from).home?.paused) return "held";
        return waits ? "held" : null;
      }
    },

    // The names that the two computers use for their chats. Each lookup knows one side only.
    names: {
      there(session, machine) {
        if (people.chat(session)) return own.isKept(session) ? null : chatName(session, machine);
        const chat = chats.chatOf(session);
        return chat?.machine === machine ? chat.chat : null;
      },
      mine: (name, machine) => rules.active(clock()).find(({ session }) => people.chat(session) && !own.isKept(session) && chatName(session, machine) === name)?.session ?? null,
      theirs: (name, machine) => chats.sessionsOf(machine).find(session => chats.chatOf(session)?.chat === name && comesFrom(session, machine)) ?? null
    }
  };
}
