import { constants, createHash, createPublicKey, timingSafeEqual, verify, type KeyObject } from "node:crypto";
import type { Passkey } from "./records.js";

// The checks of a passkey, at its creation and at each proof, after Web Authentication
// Level 3, sections 7.1 and 7.2. Pure functions over what a browser sent: no clock, no
// state, no secret. Everything binary is base64url without padding, also in the stored row.

// Where the page is served from. A passkey belongs to the full hostname of it.
export type Party = { origin: string; id: string };
export type Expected = Party & { challenge: Uint8Array };
export type Created = { clientData: string; authenticatorData: string; key: string; algorithm: number; id: string };
export type Asserted = { clientData: string; authenticatorData: string; signature: string; id: string; userHandle?: string | undefined };

// For the service and its tests. A remote page never gets one of these.
export type Flaw = "form" | "client_data" | "type" | "challenge" | "origin" | "frame" | "party" | "flags" | "length"
  | "id" | "key" | "user" | "eligibility" | "signature" | "counter";
type Flawed = { ok: false; why: Flaw };

// Bytes, of one answer. The whole text of a browser has 8,192 at most before its first view.
export const answerBytes = { clientData: 4_096, authenticatorData: 4_096, signature: 512, id: 1_023, userHandle: 64, key: 600 } as const;

const no = (why: Flaw): Flawed => ({ ok: false, why });
const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest();
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && timingSafeEqual(a, b);

// Null unless the text is the one right way to write 1 to most bytes.
export function bytesOf(text: unknown, most: number): Buffer | null {
  if (typeof text !== "string" || !text.length || text.length > Math.ceil(most * 4 / 3)) return null;
  const bytes = Buffer.from(text, "base64url");
  return bytes.length <= most && bytes.toString("base64url") === text ? bytes : null;
}

// Null for an address that no passkey can belong to. It has to be written exactly as a
// browser writes an origin. local lets the tests use http://localhost, and only code of
// the tests may set it.
export function partyOf(page: string, local = false): Party | null {
  let url: URL;
  try { url = new URL(page); } catch { return null; }
  const id = url.hostname;
  if (url.origin !== page) return null;
  if (local && url.protocol === "http:" && id === "localhost") return { origin: page, id };
  const labels = id.split(".");
  // The parser writes every form of an IPv4 address with four numbers.
  if (url.protocol !== "https:" || !labels.every(label => /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(label)) ||
    /^\d+$/.test(labels.at(-1)!) || labels.at(-1) === "localhost") return null;
  return { origin: page, id };
}

const flag = { present: 0x01, verified: 0x04, eligible: 0x08, backedUp: 0x10, attested: 0x40, extensions: 0x80, reserved: 0x22 } as const;
const fixedBytes = 37;

type Seen = { client: Buffer; data: Buffer; flags: number; counter: number };

// What creation and proof have in common, in one place.
function common(type: "webauthn.create" | "webauthn.get", answer: Pick<Asserted, "clientData" | "authenticatorData">, expected: Expected): Seen | Flawed {
  const client = bytesOf(answer.clientData, answerBytes.clientData);
  const data = bytesOf(answer.authenticatorData, answerBytes.authenticatorData);
  if (!client || !data) return no("form");
  let said: Record<string, unknown>;
  try {
    // toString would replace wrong bytes. A mark at the beginning is no JSON.
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(client));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return no("client_data");
    said = parsed as Record<string, unknown>;
  } catch {
    return no("client_data");
  }
  // Fields that nobody knows are left alone. Chromium adds one on purpose.
  if (said.type !== type) return no("type");
  const challenge = bytesOf(said.challenge, 32);
  if (!challenge || !same(challenge, expected.challenge)) return no("challenge");
  if (said.origin !== expected.origin) return no("origin");
  if ((said.crossOrigin !== undefined && said.crossOrigin !== false) || said.topOrigin !== undefined) return no("frame");

  if (data.length < fixedBytes) return no("length");
  if (!same(data.subarray(0, 32), sha256(expected.id))) return no("party");
  const flags = data[32]!;
  const has = (bit: number) => (flags & bit) !== 0;
  if (!has(flag.present) || !has(flag.verified) || has(flag.reserved) || (has(flag.backedUp) && !has(flag.eligible))) return no("flags");
  return { client, data, flags, counter: data.readUInt32BE(33) };
}

// The end of one CBOR item, or -1. Extensions are not read, but nothing may follow them.
// CTAP2 allows four levels and no length that is left open.
function itemEnd(data: Buffer, at: number, depth = 4): number {
  if (at >= data.length || depth < 0) return -1;
  const major = data[at]! >> 5, short = data[at]! & 31;
  let value = short, next = at + 1;
  if (short >= 24) {
    const size = 2 ** (short - 24);
    if (short > 27 || next + size > data.length) return -1;
    value = size === 8 ? Number(data.readBigUInt64BE(next)) : data.readUIntBE(next, size);
    next += size;
  }
  if (major === 0 || major === 1 || major === 7) return next;
  if (major === 2 || major === 3) return next + value <= data.length ? next + value : -1;
  if (major === 6) return -1;
  // Each item takes a byte at least, so a large number ends with the data.
  for (let left = major === 5 ? value * 2 : value; left > 0 && next !== -1; left--) next = itemEnd(data, next, depth - 1);
  return next;
}
// Whether the data ends at this place, or one map of extensions ends it.
function ends(data: Buffer, at: number, flags: number) {
  if (!(flags & flag.extensions)) return data.length === at;
  return data.length > at && data[at]! >> 5 === 5 && itemEnd(data, at) === data.length;
}

// The key, if it is written in the one right way and of the kind that its algorithm needs.
// Without this Node also verifies with RSA of 512 bits, P-384 and Ed448. cose is what an
// authenticator writes for the same key.
function keyFor(spki: Buffer, algorithm: number): { key: KeyObject; cose: Buffer } | null {
  try {
    const key = createPublicKey({ key: spki, format: "der", type: "spki" });
    if (!key.export({ format: "der", type: "spki" }).equals(spki)) return null;
    const { asymmetricKeyType: type, asymmetricKeyDetails: details } = key;
    const jwk = key.export({ format: "jwk" });
    const part = (text: string | undefined) => Buffer.from(text!, "base64url");
    const written = (...parts: (string | Buffer)[]) => Buffer.concat(parts.map(item => typeof item === "string" ? Buffer.from(item, "hex") : item));
    // 91 bytes: with both coordinates. A shorter one leaves the second to be calculated.
    if (algorithm === -7 && type === "ec" && details?.namedCurve === "prime256v1" && spki.length === 91) {
      return { key, cose: written("a5010203262001215820", part(jwk.x), "225820", part(jwk.y)) };
    }
    if (algorithm === -8 && type === "ed25519") return { key, cose: written("a4010103272006215820", part(jwk.x)) };
    if (algorithm === -257 && type === "rsa" && details?.publicExponent === 65_537n &&
      details.modulusLength! >= 2_048 && details.modulusLength! <= 4_096) {
      const modulus = part(jwk.n), length = Buffer.alloc(2);
      length.writeUInt16BE(modulus.length);
      return { key, cose: written("a40103033901002059", length, modulus, "2143010001") };
    }
  } catch {
    // No key at all.
  }
  return null;
}

// A new passkey. user is the id that the service gave it. It counts only once it has
// answered a challenge of its own, see checkProof.
export function checkCreation(answer: Created, user: string, expected: Expected): { ok: true; passkey: Passkey } | Flawed {
  const seen = common("webauthn.create", answer, expected);
  if ("ok" in seen) return seen;
  const { data, flags, counter } = seen;
  const id = bytesOf(answer.id, answerBytes.id), spki = bytesOf(answer.key, answerBytes.key);
  if (!id || !spki) return no("form");
  if (!(flags & flag.attested) || data.length < fixedBytes + 18) return no("length");
  const idEnd = fixedBytes + 18 + data.readUInt16BE(fixedBytes + 16);
  if (!same(data.subarray(fixedBytes + 18, idEnd), id)) return no("id");
  const known = keyFor(spki, answer.algorithm);
  if (!known || !same(data.subarray(idEnd, idEnd + known.cose.length), known.cose)) return no("key");
  if (!ends(data, idEnd + known.cose.length, flags)) return no("length");
  return { ok: true, passkey: { id: answer.id, user, key: answer.key, algorithm: answer.algorithm, counter,
    eligible: (flags & flag.eligible) !== 0, backedUp: (flags & flag.backedUp) !== 0 } };
}

// One answer of the passkey of this browser. counter and backedUp are to be stored.
export function checkProof(answer: Asserted, passkey: Passkey, expected: Expected): { ok: true; counter: number; backedUp: boolean } | Flawed {
  const id = bytesOf(answer.id, answerBytes.id), signature = bytesOf(answer.signature, answerBytes.signature);
  if (!id || !signature) return no("form");
  if (!same(id, Buffer.from(passkey.id, "base64url"))) return no("id");
  if (answer.userHandle !== undefined) {
    const user = bytesOf(answer.userHandle, answerBytes.userHandle);
    if (!user || !same(user, Buffer.from(passkey.user, "base64url"))) return no("user");
  }
  const seen = common("webauthn.get", answer, expected);
  if ("ok" in seen) return seen;
  const { client, data, flags, counter } = seen;
  if ((flags & flag.attested) || !ends(data, fixedBytes, flags)) return no("length");
  // The state may change at any time, for example when an account starts to synchronise.
  if (((flags & flag.eligible) !== 0) !== passkey.eligible) return no("eligibility");
  // The stored algorithm, never one that was sent.
  const known = keyFor(Buffer.from(passkey.key, "base64url"), passkey.algorithm);
  if (!known) return no("key");
  const signed = Buffer.concat([data, sha256(client)]);
  let right = false;
  try {
    right = passkey.algorithm === -8 ? verify(null, signed, known.key, signature)
      : verify("sha256", signed, passkey.algorithm === -7 ? { key: known.key, dsaEncoding: "der" }
        : { key: known.key, padding: constants.RSA_PKCS1_PADDING }, signature);
  } catch {
    // Not a signature.
  }
  if (!right) return no("signature");
  // After the signature, so nobody but the passkey can cause this one. A passkey without a
  // counter always says 0.
  if ((counter !== 0 || passkey.counter !== 0) && counter <= passkey.counter) return no("counter");
  return { ok: true, counter, backedUp: (flags & flag.backedUp) !== 0 };
}
