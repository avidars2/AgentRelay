// The challenge of the relay and the checks C0 to C5 of a claim. docs/ar11/channel.md
// explains them, in the section "The claim".
import { createHash, createHmac, createPublicKey, timingSafeEqual, verify } from "node:crypto";
import {
  challengeMs, challengeSizes, claimSizes, labels
} from "../../dashboard/src/live/contracts/channel.js";

export type Timers = { set(run: () => void, ms: number): unknown; clear(handle: unknown): void };
export type Claim = { workspace: string; process: Uint8Array; version: number; takeover: boolean };
export type Check = "C0" | "C1" | "C2" | "C3" | "C4" | "C5";
export type ClaimsOptions = {
  // The relay's name, as the service signs it.
  name: string;
  // The workspace ids of the configuration, 43 characters each.
  rooms: ReadonlySet<string>;
  // Milliseconds of the steady clock since the relay started. Infinity when it gives none.
  now(): number;
  random(size: number): Uint8Array;
  timers: Timers;
};

const claimBytes = Object.values(claimSizes).reduce<number>((sum, bytes) => sum + bytes, 0);
const startBytes = challengeSizes.random + challengeSizes.end;

// The bytes of a text in base64url, or null for any other length or spelling.
export function exactBytes(text: string, size: number): Buffer | null {
  if (text.length !== Math.ceil(size * 8 / 6)) return null;
  const bytes = Buffer.from(text, "base64url");
  return bytes.length === size && bytes.toString("base64url") === text ? bytes : null;
}

export function createClaims(options: ClaimsOptions) {
  const { name, rooms, now, timers } = options;
  const drawn = (size: number) => {
    const bytes = options.random(size);
    if (bytes.length !== size) throw new Error("The source of random bytes gave another number of them.");
    return bytes;
  };
  const key = drawn(challengeSizes.mac);
  const macOf = (start: Uint8Array) => createHmac("sha256", key).update(start).digest();
  // Used challenges, and the timer that forgets each at its end.
  const used = new Map<string, unknown>();

  function challenge(): Uint8Array | null {
    const time = now();
    if (!Number.isFinite(time)) return null;
    const start = Buffer.alloc(startBytes);
    start.set(drawn(challengeSizes.random));
    start.writeBigUInt64BE(BigInt(Math.floor(time) + challengeMs), challengeSizes.random);
    return new Uint8Array(Buffer.concat([start, macOf(start)]));
  }

  function remember(id: string, end: number) {
    const left = end - now();
    // A timer may run a little early. Forgotten before its end, a challenge would be new again.
    used.set(id, timers.set(() => { if (now() < end) remember(id, end); else used.delete(id); }, Math.max(1, Math.ceil(left))));
  }

  // Everything happens in this one turn, the remembering too. So the same claim cannot
  // pass twice, however close together it comes.
  function check(headers: readonly string[]): Check | Claim {
    const raw = headers.length === 1 ? exactBytes(headers[0]!, claimBytes) : null;
    if (!raw) return "C0";
    let offset = 0;
    const next = (size: number) => raw.subarray(offset, offset += size);
    const roomPublic = next(claimSizes.roomPublic);
    const given = next(claimSizes.challenge);
    const signature = next(claimSizes.signature);
    const process = next(claimSizes.process);
    const version = next(claimSizes.version);
    const takeover = next(claimSizes.takeover);
    if (takeover[0]! > 1) return "C0";

    const id = createHash("sha256").update(`${labels.room}\0`).update(roomPublic).digest();
    const workspace = id.toString("base64url");
    if (!rooms.has(workspace)) return "C1";

    const start = given.subarray(0, startBytes);
    if (!timingSafeEqual(macOf(start), given.subarray(startBytes))) return "C2";
    const end = Number(start.readBigUInt64BE(challengeSizes.random));
    if (!(now() < end)) return "C3";

    const length = Buffer.alloc(2);
    length.writeUInt16BE(name.length);
    const signed = Buffer.concat([Buffer.alloc(64, " "), Buffer.from(`${labels.claim}\0`), length, Buffer.from(name, "latin1"),
      id, given, process, version, takeover]);
    if (!signedBy(roomPublic, signed, signature)) return "C4";

    const challengeId = start.toString("hex");
    if (used.has(challengeId)) return "C5";
    remember(challengeId, end);
    return { workspace, process: new Uint8Array(process), version: version[0]!, takeover: takeover[0] === 1 };
  }

  return {
    challenge,
    check,
    remembered: () => used.size,
    stop() {
      for (const timer of used.values()) timers.clear(timer);
      used.clear();
    }
  };
}

function signedBy(roomPublic: Buffer, text: Buffer, signature: Buffer) {
  try {
    const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: roomPublic.toString("base64url") }, format: "jwk" });
    return verify(null, text, key, signature);
  } catch {
    // The bytes are no key.
    return false;
  }
}
