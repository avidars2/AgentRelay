// The browser's half of both handshakes over Web Crypto, XK for a channel and XKpsk3 for an
// enrolment, and the seal of a frame. docs/ar11/channel.md has every step. This file knows no socket and no clock.
import { enrolNoiseName, handshakeSizes, lastFrame, noiseName, tagBytes } from "../contracts/channel.js";
import { Refusal } from "../contracts/ends.js";

export type Bytes = Uint8Array<ArrayBuffer>;
// The lasting key of this browser. The private half must not be extractable.
export type BrowserKeys = { privateKey: CryptoKey; publicKey: Bytes };
// Both are Web Crypto keys that can do one thing and cannot be exported.
export type TransportKeys = { toService: CryptoKey; toBrowser: CryptoKey };

const keyBytes = 32;
const nothing = new Uint8Array(0);
export function join(...parts: Uint8Array[]): Bytes {
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    all.set(part, offset);
    offset += part.length;
  }
  return all;
}
const bytes = (buffer: ArrayBuffer) => new Uint8Array(buffer);

// 4 zero bytes and the counter in 8. The last frame has the highest counter.
function gcm(counter: number, extra?: Bytes) {
  if (!Number.isInteger(counter) || counter < 0 || counter >= lastFrame) throw RangeError("No frame has this number");
  const iv = new Uint8Array(12);
  new DataView(iv.buffer).setUint32(8, counter);
  return { name: "AES-GCM", iv, tagLength: tagBytes * 8, ...(extra && { additionalData: extra }) };
}
// The first frame of a direction is number 1 and has counter 0.
export const sealFrame = async (subtle: SubtleCrypto, key: CryptoKey, number: number, plain: Bytes) =>
  bytes(await subtle.encrypt(gcm(number - 1), key, plain));
// Null when the tag does not match, or when there is no room for one.
export async function openFrame(subtle: SubtleCrypto, key: CryptoKey, number: number, sealed: Bytes) {
  const how = gcm(number - 1);
  if (sealed.length < tagBytes) return null;
  try { return bytes(await subtle.decrypt(how, key, sealed)); } catch { return null; }
}

type InitiatorOptions = { subtle: SubtleCrypto; prologue: Bytes; keys: BrowserKeys; servicePublic: Bytes };
export const createInitiator = (options: InitiatorOptions) => initiator(options, null);
// psk is the shared key that the link of the enrolment gave. It is copied, so the caller can
// overwrite its own at once.
export function createEnrolInitiator(options: InitiatorOptions & { psk: Bytes }) {
  if (options.psk.length !== keyBytes) throw TypeError("A shared key has 32 bytes");
  // One that was overwritten already. Everybody could know it.
  if (options.psk.every(byte => byte === 0)) throw TypeError("The shared key is empty");
  return initiator(options, options.psk);
}
// With a shared key it is XKpsk3, without one XK.
function initiator(options: InitiatorOptions, given: Bytes | null) {
  const { subtle, prologue, keys, servicePublic } = options;
  const { type, algorithm, usages } = keys.privateKey;
  if (type !== "private" || algorithm.name !== "X25519" || !usages.includes("deriveBits")) {
    throw TypeError("The key of this browser is a private X25519 key for deriveBits");
  }
  if (keys.privateKey.extractable) throw TypeError("The key of this browser must not be extractable");
  if (keys.publicKey.length !== keyBytes || servicePublic.length !== keyBytes) throw TypeError("A public key has 32 bytes");

  // After the checks, because nobody could overwrite it when one of them throws.
  const psk = given && given.slice();
  let h: Bytes = new Uint8Array(keyBytes);
  h.set(new TextEncoder().encode(psk ? enrolNoiseName : noiseName));
  let ck: Bytes = h.slice();
  let k: CryptoKey | null = null;
  let n = 0;
  let ephemeral: CryptoKey | null = null;
  let peer: Bytes = nothing;
  // The last of the three calls that began. drop() goes past all of them.
  let stage = 0;
  let atWork = false;
  // One of the three calls. A call out of order does nothing, also one that comes while another is at
  // work. After one that failed, or that was dropped while Web Crypto was at work, the handshake is
  // over: no result, and no key that came late stays.
  async function call<T>(next: number, run: () => Promise<T>): Promise<T> {
    if (atWork || stage !== next - 1) throw Error("The handshake is called once and in order");
    stage = next;
    atWork = true;
    try {
      const result = await run();
      if (stage !== next) throw Error("The handshake was dropped");
      if (next === 3) drop();
      return result;
    } catch (error) {
      const dropped = stage !== next;
      drop();
      throw dropped ? Error("The handshake was dropped") : error;
    } finally { atWork = false; }
  }

  async function mixHash(data: Uint8Array) {
    const joined = join(h, data);
    try { h = bytes(await subtle.digest("SHA-256", joined)); } finally { joined.fill(0); }
  }
  async function hmac(key: Bytes, ...data: Uint8Array[]) {
    const signing = await subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const joined = join(...data);
    try { return bytes(await subtle.sign("HMAC", signing, joined)); } finally { joined.fill(0); }
  }
  // Web Crypto gives the result of an HMAC only as bytes. This file overwrites the buffers
  // that it holds itself. What Web Crypto and the engine keep is out of its reach.
  async function expand(input: Bytes, results = 2) {
    const t = await hmac(ck, input);
    const all: Bytes[] = [];
    try {
      while (all.length < results) all.push(await hmac(t, all.at(-1) ?? nothing, Uint8Array.of(all.length + 1)));
      return all;
    } catch (error) {
      for (const one of all) one.fill(0);
      throw error;
    } finally { t.fill(0); }
  }
  async function cipherKey(raw: Bytes, ...uses: KeyUsage[]) {
    try { return await subtle.importKey("raw", raw, "AES-GCM", false, uses); } finally { raw.fill(0); }
  }
  function drop() {
    stage = Infinity;
    ck.fill(0);
    psk?.fill(0);
    k = ephemeral = null;
  }
  // MixKey, and with three results MixKeyAndHash: the one in the middle goes into the hash.
  async function mixKey(input: Bytes, results: 2 | 3 = 2) {
    const all = await expand(input, results);
    ck.fill(0);
    ck = all[0]!;
    try {
      if (stage <= 3 && results === 3) await mixHash(all[1]!);
      // Dropped while Web Crypto was at work, so the new values go too.
      if (stage > 3) {
        ck.fill(0);
        throw Error("The handshake was dropped");
      }
      k = await cipherKey(all.at(-1)!, "encrypt", "decrypt");
    } finally { for (const one of all.slice(1)) one.fill(0); }
    n = 0;
  }
  // The public half of an ephemeral key. Beside a shared key it goes into the keys too.
  async function mixEphemeral(shown: Bytes) {
    await mixHash(shown);
    if (psk) await mixKey(shown);
  }
  async function agree(mine: CryptoKey, theirs: Bytes) {
    let shared: Bytes;
    try {
      const other = await subtle.importKey("raw", theirs, { name: "X25519" }, false, []);
      shared = bytes(await subtle.deriveBits({ name: "X25519", public: other }, mine, keyBytes * 8));
    } catch { throw new Refusal("zero", "H2"); }
    // Web Crypto must refuse this by itself.
    if (shared.every(byte => byte === 0)) throw new Refusal("zero", "H2");
    try { await mixKey(shared); } finally { shared.fill(0); }
  }
  async function seal(plain: Bytes) {
    const sealed = bytes(await subtle.encrypt(gcm(n++, h), k!, plain));
    await mixHash(sealed);
    return sealed;
  }
  async function open(sealed: Bytes) {
    let plain: Bytes;
    try { plain = bytes(await subtle.decrypt(gcm(n++, h), k!, sealed)); } catch { throw new Refusal("tag", "H3"); }
    await mixHash(sealed);
    return plain;
  }

  // Each of the three is called once, in this order. A payload is empty in this protocol. The
  // published vectors have some.
  return {
    // Message 1. The ephemeral key is made here and nowhere else.
    first: (payload = nothing) => call(1, async () => {
      await mixHash(prologue);
      await mixHash(servicePublic);
      const pair = await subtle.generateKey({ name: "X25519" }, false, ["deriveBits"]) as CryptoKeyPair;
      ephemeral = pair.privateKey;
      const shown = bytes(await subtle.exportKey("raw", pair.publicKey));
      await mixEphemeral(shown);
      await agree(ephemeral, servicePublic);
      return join(shown, await seal(payload));
    }),
    // Message 2 of the service.
    second: (message: Bytes, payloadBytes = 0) => call(2, async () => {
      if (message.length !== handshakeSizes[1] + payloadBytes) throw new Refusal("length", "H1");
      peer = message.slice(0, keyBytes);
      await mixEphemeral(peer);
      await agree(ephemeral!, peer);
      ephemeral = null;
      return open(message.slice(keyBytes));
    }),
    // Message 3, and what the connection goes on with. All of it is ready before the
    // message leaves, because the welcome can follow at once.
    third: (payload = nothing) => call(3, async (): Promise<{ message: Bytes; hash: Bytes; keys: TransportKeys }> => {
      const name = await seal(keys.publicKey);
      await agree(keys.privateKey, peer);
      if (psk) await mixKey(psk, 3);
      const message = join(name, await seal(payload));
      const [toService, toBrowser] = await expand(nothing) as [Bytes, Bytes];
      try {
        return { message, hash: h.slice(), keys: {
          toService: await cipherKey(toService, "encrypt"), toBrowser: await cipherKey(toBrowser, "decrypt")
        } };
      } finally { toBrowser.fill(0); }
    }),
    // The handshake is over, however it went. Overwrites the chaining key and the shared key.
    drop
  };
}
