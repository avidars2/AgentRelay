// The service's side of a proof, for the unit tests of the remote page: its real requests and its
// real challenge, over a double of its state. The double takes any signature and looks only at the
// challenge. No key and no passkey is a real one.
import { challengeOf, createProofs, requestMs, type ProofChannel, type ProofOptions } from "../../../src/dashboard/remote/proofs";
import type { Intent } from "../../src/contracts";
import type { Clocks } from "../../src/live/contracts/ends";

// How long a request lives at the service.
export const serviceRequestMs = requestMs;
export const serviceChallenge = (of: { hash: Uint8Array; browser: string; nonce: Uint8Array; expires: number; text: string | null }) =>
  Buffer.from(challengeOf({ binding: of.hash, browser: of.browser, nonce: of.nonce, expires: of.expires,
    purpose: of.text === null ? "sign_in" : "action", action: of.text })).toString("hex");

// One signed-in browser with a passkey, on one connection.
export function serviceProofs(browser: string, clocks: Clocks, hash: () => Uint8Array) {
  // Whether each answer was over the challenge of the service.
  const proven: boolean[] = [];
  const proofs = createProofs({ clock: () => clocks.wall(), steady: () => clocks.steady(), policy: () => 1,
    read: (input: unknown) => ({ intent: input as Intent }),
    facts: () => ({ now: 0, endOf: () => null, agentOf: () => null, stoppedOf: () => null, limitOf: () => null, primaryOf: () => null, readersShown: () => false, elsewhere: () => "yes",
      taskOf: () => ({ version: 1, owner: null, hidden: false, work: "edit" }), wakeOf: () => null, numberOf: () => null, restarts: () => undefined }),
    state: { open: true, browser: () => ({ id: browser, state: "active", method: "passkey", passkey: { id: "CQ" } }), guard: { ticket: (_: unknown, still: () => boolean) => ({ holds: still }) },
      provePasskey(_: string, answer: { clientData: string }, challenge: Buffer) {
        proven.push(JSON.parse(Buffer.from(answer.clientData, "base64url").toString()).challenge === challenge.toString("base64url"));
        return { ok: true, at: 1 };
      } }
  } as unknown as ProofOptions);
  const session = { id: browser, transport: "relay", expires: Infinity } as const;
  let channel: ProofChannel | null = null;
  const own = () => channel ??= { browser, handshake: hash(), session, isOpen: () => true } as unknown as ProofChannel;
  return { proven, begin: (frame: unknown) => proofs.begin(own(), frame as Parameters<typeof proofs.begin>[1]).send,
    prove: (frame: unknown) => proofs.prove(own(), frame as Parameters<typeof proofs.prove>[1]) };
}
