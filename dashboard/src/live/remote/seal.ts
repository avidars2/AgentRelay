// The browser's half of Noise_XK_25519_AESGCM_SHA256 over Web Crypto, and the seal of a
// frame. docs/ar11/channel.md has every step. This file knows no socket and no clock.
import { handshakeSizes, noiseName, tagBytes } from "../contracts/channel.js";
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

// 4 zero bytes and the counter in 8. A counter stays far below 2^32.
function gcm(counter: number, extra?: Bytes) {
  const iv = new Uint8Array(12);
  new DataView(iv.buffer).setUint32(8, counter);
  return { name: "AES-GCM", iv, tagLength: tagBytes * 8, ...(extra && { additionalData: extra }) };
}
// The first frame of a direction is number 1 and has counter 0.
export const sealFrame = async (subtle: SubtleCrypto, key: CryptoKey, number: number, plain: Bytes) =>
  bytes(await subtle.encrypt(gcm(number - 1), key, plain));
export const openFrame = async (subtle: SubtleCrypto, key: CryptoKey, number: number, sealed: Bytes) =>
  bytes(await subtle.decrypt(gcm(number - 1), key, sealed));

export function createInitiator(options: {
  subtle: SubtleCrypto; prologue: Bytes; keys: BrowserKeys; servicePublic: Bytes;
}) {
  const { subtle, prologue, keys, servicePublic } = options;
  if (keys.privateKey.extractable) throw TypeError("The key of this browser must not be extractable");
  if (keys.publicKey.length !== keyBytes || servicePublic.length !== keyBytes) throw TypeError("A public key has 32 bytes");

  let h: Bytes = new Uint8Array(keyBytes);
  h.set(new TextEncoder().encode(noiseName));
  let ck: Bytes = h.slice();
  let k: CryptoKey | null = null;
  let n = 0;
  let ephemeral: CryptoKey | null = null;
  let peer: Bytes = nothing;

  const mixHash = async (data: Uint8Array) => { h = bytes(await subtle.digest("SHA-256", join(h, data))); };
  async function hmac(key: Bytes, ...data: Uint8Array[]) {
    const signing = await subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return bytes(await subtle.sign("HMAC", signing, join(...data)));
  }
  // Web Crypto gives the result of an HMAC only as bytes. They are overwritten after use.
  async function expand(input: Bytes) {
    const t = await hmac(ck, input);
    const first = await hmac(t, Uint8Array.of(1));
    const second = await hmac(t, first, Uint8Array.of(2));
    t.fill(0);
    return [first, second] as const;
  }
  async function cipherKey(raw: Bytes, ...uses: KeyUsage[]) {
    const key = await subtle.importKey("raw", raw, "AES-GCM", false, uses);
    raw.fill(0);
    return key;
  }
  async function agree(mine: CryptoKey, theirs: Bytes) {
    let shared: Bytes;
    try {
      const other = await subtle.importKey("raw", theirs, { name: "X25519" }, false, []);
      shared = bytes(await subtle.deriveBits({ name: "X25519", public: other }, mine, keyBytes * 8));
    } catch { throw new Refusal("zero", "H2"); }
    // Web Crypto must refuse this by itself.
    if (shared.every(byte => byte === 0)) throw new Refusal("zero", "H2");
    const [next, raw] = await expand(shared);
    shared.fill(0);
    ck.fill(0);
    ck = next;
    k = await cipherKey(raw, "encrypt", "decrypt");
    n = 0;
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

  // Each function is called once, in this order. A payload is empty in this protocol. The
  // published vectors have some.
  return {
    // Message 1. The ephemeral key is made here and nowhere else.
    async first(payload = nothing) {
      await mixHash(prologue);
      await mixHash(servicePublic);
      const pair = await subtle.generateKey({ name: "X25519" }, false, ["deriveBits"]) as CryptoKeyPair;
      ephemeral = pair.privateKey;
      const shown = bytes(await subtle.exportKey("raw", pair.publicKey));
      await mixHash(shown);
      await agree(ephemeral, servicePublic);
      return join(shown, await seal(payload));
    },
    // Message 2 of the service.
    async second(message: Bytes, payloadBytes = 0) {
      if (message.length !== handshakeSizes[1] + payloadBytes) throw new Refusal("length", "H1");
      peer = message.slice(0, keyBytes);
      await mixHash(peer);
      await agree(ephemeral!, peer);
      ephemeral = null;
      return open(message.slice(keyBytes));
    },
    // Message 3, and what the connection goes on with. All of it is ready before the
    // message leaves, because the welcome can follow at once.
    async third(payload = nothing): Promise<{ message: Bytes; hash: Bytes; keys: TransportKeys }> {
      const name = await seal(keys.publicKey);
      await agree(keys.privateKey, peer);
      const message = join(name, await seal(payload));
      const [toService, toBrowser] = await expand(nothing);
      ck.fill(0);
      k = null;
      return { message, hash: h.slice(), keys: {
        toService: await cipherKey(toService, "encrypt"), toBrowser: await cipherKey(toBrowser, "decrypt")
      } };
    }
  };
}
