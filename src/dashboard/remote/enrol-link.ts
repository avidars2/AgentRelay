import { createHash, createPrivateKey, createPublicKey, hkdfSync, timingSafeEqual } from "node:crypto";
import { labels } from "../../../dashboard/src/live/contracts/channel.js";

// What an enrolment shows and compares: the one-time link, the fingerprint and the name.
// Pure functions, no clock and no state.

const sha256 = (...parts: (string | Uint8Array)[]) => {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part);
  return hash.digest();
};

// RFC 8410 writes a private key as these bytes and then the 32 of the key. seal.ts can do the
// same for X25519, but only the end of the channel may import it.
const starts = { exchange: "302e020100300506032b656e04220420", signing: "302e020100300506032b657004220420" };
function publicHalf(kind: keyof typeof starts, secret: string): Buffer {
  const der = Buffer.from(starts[kind] + secret, "hex");
  try {
    return createPublicKey(createPrivateKey({ key: der, format: "der", type: "pkcs8" })).export({ format: "der", type: "spki" }).subarray(-32);
  } finally { der.fill(0); }
}
// The public half of the service key, and the id of the workspace, which is the hash of the
// public half of the room key. Both keys are 64 hex characters, as the credential store has them.
export function publicOf({ key, room }: { key: string; room: string }): { service: Buffer; workspace: Buffer } {
  return { service: publicHalf("exchange", key), workspace: sha256(`${labels.room}\0`, publicHalf("signing", room)) };
}

// Version, workspace id, public key of the service, one-time secret: 97 bytes, 130 characters.
// The part after # never goes to a server.
export function linkOf(origin: string, of: { workspace: Uint8Array; service: Uint8Array; secret: Uint8Array }): string {
  return `${origin}/#enrol=${Buffer.concat([Buffer.from([1]), of.workspace, of.service, of.secret]).toString("base64url")}`;
}

// The two values that both ends derive from the secret of a link. The relay sees the knock,
// or its digest, and cannot get from it to the key of the handshake.
export function fromSecret(secret: Uint8Array): { psk: Buffer; knock: Buffer; digest: Buffer } {
  const derive = (label: string) => Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), label, 32));
  const knock = derive("enrol knock");
  return { psk: derive("enrol psk"), knock, digest: sha256(knock) };
}

// Compared in a time that does not depend on where two texts differ.
export function same(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && timingSafeEqual(a, b);
}

// 80 bits as five groups of four, the form that machines have. passkey is the public key as
// SPKI. It comes last and the keys before it have a fixed length, so no two enrolments give
// the same bytes.
export function fingerprintOf(service: Uint8Array, browser: Uint8Array, passkey: Uint8Array | null): string[] {
  if (service.length !== 32 || browser.length !== 32) throw RangeError("A key has 32 bytes");
  return sha256("AgentRelay fingerprint 1\0", service, browser, passkey ?? Buffer.alloc(0)).toString("hex").slice(0, 20).match(/.{4}/g)!;
}
// The operator types the last two groups, with or without the sign between them.
export const typedGroups = 2;
export function typedRight(groups: readonly string[], typed: unknown): boolean {
  if (typeof typed !== "string" || typed.length > 64) return false;
  return same(Buffer.from(typed.toLowerCase().replace(/[\s-]/g, "")), Buffer.from(groups.slice(-typedGroups).join("")));
}

export const nameLength = 40;
// They show nothing, or an empty place, and are neither spaces nor ignorable for Unicode:
// Braille, two hieroglyphs, a note without a head, two fillers and a joiner.
const blank = /[\u2800\u303f\u2d7f\u{13441}\u{13442}\u{16fe4}\u{1d159}]/u;
const shows = /[\p{L}\p{N}\p{Extended_Pictographic}]/u;
// Accents and vowel signs without a letter before them, or more in a row than writing needs.
// So many could cover the text beside the name.
const loose = /(?:^|\s)\p{M}|\p{M}{4}/u;
// The name as it is stored, or null for one that may not be. Characters that nobody sees, or
// that turn the direction of the text around, could make one browser look like another. Letters
// of two scripts that look the same still can.
export function nameOf(text: unknown): string | null {
  if (typeof text !== "string" || text.length > 4 * nameLength || /[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(text)) return null;
  if (blank.test(text)) return null;
  const name = text.normalize("NFC").replace(/\s+/gu, " ").trim();
  return [...name].length <= nameLength && shows.test(name) && !loose.test(name) ? name : null;
}
// Two names that a person would read as one.
// A dot above an i or a j takes the place of its own dot, and that of a dotless one gives it one.
const plain = (name: string) => name.normalize("NFKC").toLowerCase().replace(/[i\u0131]\u0307/gu, "i").replace(/[j\u0237]\u0307/gu, "j")
  .replace(/\s+/gu, " ").trim();
export const alike = (a: string, b: string) => plain(a) === plain(b);
// What the machine proposes. A browser says its type, and nothing depends on what it says.
export function freeName(proposed: unknown, taken: readonly string[]): string {
  const base = nameOf(proposed) ?? "Browser";
  const free = (name: string) => !taken.some(other => alike(other, name));
  if (free(base)) return base;
  const short = [...base].slice(0, nameLength - 4).join("").trimEnd();
  for (let number = 2; ; number++) if (free(`${short} ${number}`)) return `${short} ${number}`;
}
