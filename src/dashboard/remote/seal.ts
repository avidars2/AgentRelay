// The service's half of both handshakes over node:crypto, XK for a channel and XKpsk3 for an
// enrolment, and the seal of a frame. docs/ar11/channel.md has every step. This file knows no socket and no clock, and
// shares no code with the browser's half.
import {
  createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, createSecretKey, diffieHellman,
  generateKeyPairSync, hkdfSync, type KeyObject
} from "node:crypto";
import { enrolNoiseName, handshakeSizes, lastFrame, noiseName, tagBytes } from "../../../dashboard/src/live/contracts/channel.js";
import { Refusal } from "../../../dashboard/src/live/contracts/ends.js";

export type TransportKeys = { toService: KeyObject; toBrowser: KeyObject };

const keyBytes = 32;
// A name is sealed with its tag.
const nameBytes = keyBytes + tagBytes;
const nothing = Buffer.alloc(0);

// RFC 8410 writes a key of X25519 as these bytes and then the 32 of the key.
const privateStart = Buffer.from("302e020100300506032b656e04220420", "hex");
const publicStart = Buffer.from("302a300506032b656e032100", "hex");
export function privateKeyOf(raw: Uint8Array): KeyObject {
  if (raw.length !== keyBytes) throw TypeError("A private key has 32 bytes");
  const der = Buffer.concat([privateStart, raw]);
  try { return createPrivateKey({ key: der, format: "der", type: "pkcs8" }); } finally { der.fill(0); }
}
export const publicBytesOf = (key: KeyObject): Buffer =>
  Buffer.from(createPublicKey(key).export({ format: "der", type: "spki" }).subarray(-keyBytes));
export const newEphemeral = (): KeyObject => generateKeyPairSync("x25519").privateKey;

// 4 zero bytes and the counter in 8. The last frame has the highest counter.
function nonce(counter: number) {
  if (!Number.isInteger(counter) || counter < 0 || counter >= lastFrame) throw RangeError("No frame has this number");
  const iv = Buffer.alloc(12);
  iv.writeBigUInt64BE(BigInt(counter), 4);
  return iv;
}
function encrypt(key: KeyObject, counter: number, plain: Uint8Array, extra: Uint8Array = nothing) {
  const cipher = createCipheriv("aes-256-gcm", key, nonce(counter), { authTagLength: tagBytes }).setAAD(extra);
  return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
}
// Null when the tag does not match, or when there is no room for one.
function decrypt(key: KeyObject, counter: number, sealed: Uint8Array, extra: Uint8Array = nothing) {
  const iv = nonce(counter);
  if (sealed.length < tagBytes) return null;
  const cipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: tagBytes }).setAAD(extra);
  cipher.setAuthTag(sealed.subarray(-tagBytes));
  const plain = cipher.update(sealed.subarray(0, -tagBytes));
  try { cipher.final(); } catch { return null; }
  return plain;
}
// The first frame of a direction is number 1 and has counter 0.
export const sealFrame = (key: KeyObject, number: number, plain: Uint8Array) => encrypt(key, number - 1, plain);
export const openFrame = (key: KeyObject, number: number, sealed: Uint8Array) => decrypt(key, number - 1, sealed);

type ResponderOptions = { prologue: Uint8Array; key: KeyObject };
export const createResponder = (options: ResponderOptions) => responder(options, null);
// psk is the shared key that the link of the enrolment gave. It is copied, so the caller can
// overwrite its own at once.
export function createEnrolResponder(options: ResponderOptions & { psk: Uint8Array }) {
  if (options.psk.length !== keyBytes) throw TypeError("A shared key has 32 bytes");
  // One that was overwritten already. Everybody could know it.
  if (options.psk.every(byte => byte === 0)) throw TypeError("The shared key is empty");
  return responder(options, Buffer.from(options.psk));
}
// With a shared key it is XKpsk3, without one XK.
function responder(options: ResponderOptions, psk: Buffer | null) {
  let h: Buffer = Buffer.alloc(keyBytes);
  h.write(psk ? enrolNoiseName : noiseName, "latin1");
  let ck: Buffer = Buffer.from(h);
  let k: KeyObject | null = null;
  let n = 0;
  let ephemeral: KeyObject | null = null;
  let peer: Buffer = nothing;
  // The last of the three calls that began. drop() goes past all of them.
  let stage = 0;
  // One of the three calls. A call out of order does nothing. After one that failed the handshake is over.
  function call<T>(next: number, run: () => T): T {
    if (stage !== next - 1) throw Error("The handshake is called once and in order");
    stage = next;
    try { return run(); } catch (error) {
      drop();
      throw error;
    }
  }
  function drop() {
    stage = Infinity;
    ck.fill(0);
    psk?.fill(0);
    k = ephemeral = null;
  }

  const mixHash = (data: Uint8Array) => { h = createHash("sha256").update(h).update(data).digest(); };
  // The two or three results as one buffer. Whoever takes them overwrites it.
  const expand = (input: Uint8Array, results = 2) => Buffer.from(hkdfSync("sha256", input, ck, nothing, results * keyBytes));
  // MixKey, and with three results MixKeyAndHash: the one in the middle goes into the hash.
  function mixKey(input: Uint8Array, results: 2 | 3 = 2) {
    const all = expand(input, results);
    try {
      ck.fill(0);
      ck = Buffer.from(all.subarray(0, keyBytes));
      if (results === 3) mixHash(all.subarray(keyBytes, 2 * keyBytes));
      k = createSecretKey(all.subarray(-keyBytes));
    } finally { all.fill(0); }
    n = 0;
  }
  // The public half of an ephemeral key. Beside a shared key it goes into the keys too.
  function mixEphemeral(shown: Uint8Array) {
    mixHash(shown);
    if (psk) mixKey(shown);
  }
  function agree(mine: KeyObject, theirs: Uint8Array) {
    let shared: Buffer;
    try {
      const publicKey = createPublicKey({ key: Buffer.concat([publicStart, theirs]), format: "der", type: "spki" });
      shared = diffieHellman({ privateKey: mine, publicKey });
    } catch { throw new Refusal("zero", "H2"); }
    // Node refuses this by itself today.
    if (shared.every(byte => byte === 0)) throw new Refusal("zero", "H2");
    try { mixKey(shared); } finally { shared.fill(0); }
  }
  function open(sealed: Uint8Array) {
    const plain = decrypt(k!, n++, sealed, h);
    if (!plain) throw new Refusal("tag", "H3");
    mixHash(sealed);
    return plain;
  }
  function checkLength(message: Uint8Array, number: 1 | 3, payloadBytes: number) {
    if (message.length !== handshakeSizes[number - 1]! + payloadBytes) throw new Refusal("length", "H1");
  }

  // Each of the three is called once, in this order. A payload is empty in this protocol. The
  // published vectors have some.
  return {
    first: (message: Uint8Array, payloadBytes = 0) => call(1, () => {
      checkLength(message, 1, payloadBytes);
      mixHash(options.prologue);
      mixHash(publicBytesOf(options.key));
      peer = Buffer.from(message.subarray(0, keyBytes));
      mixEphemeral(peer);
      agree(options.key, peer);
      return open(message.subarray(keyBytes));
    }),
    // The key is made for this message, after message 1 has passed.
    second: (fresh: KeyObject, payload: Uint8Array = nothing) => call(2, () => {
      ephemeral = fresh;
      const shown = publicBytesOf(fresh);
      mixEphemeral(shown);
      agree(fresh, peer);
      const sealed = encrypt(k!, n++, payload, h);
      mixHash(sealed);
      return Buffer.concat([shown, sealed]);
    }),
    third: (message: Uint8Array, payloadBytes = 0) => call(3, (): { browserKey: Buffer; payload: Buffer; hash: Buffer; keys: TransportKeys } => {
      checkLength(message, 3, payloadBytes);
      const browserKey = open(message.subarray(0, nameBytes));
      agree(ephemeral!, browserKey);
      ephemeral = null;
      if (psk) mixKey(psk, 3);
      const payload = open(message.subarray(nameBytes));
      const both = expand(nothing);
      try {
        const keys = { toService: createSecretKey(both.subarray(0, keyBytes)), toBrowser: createSecretKey(both.subarray(keyBytes)) };
        return { browserKey, payload, hash: Buffer.from(h), keys };
      } finally {
        both.fill(0);
        drop();
      }
    }),
    // The handshake is over, however it went. Overwrites the chaining key and the shared key.
    // Copies that node:crypto and the engine made are out of its reach.
    drop
  };
}
