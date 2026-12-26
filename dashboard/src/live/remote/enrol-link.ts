// What the page works out for an enrolment: the one-time link and how it leaves the address, the
// two values from its secret, the challenges of the passkey and the fingerprint. No state and no
// clock. docs/ar11/channel.md has the derivation, and the file of the same name in the service is the other end.

import type { BadLink } from "../../shared/remote-page.js";

export type Bytes = Uint8Array<ArrayBuffer>;

// servicePublic is the only key of the service that an enrolment trusts, and it comes from here.
export type EnrolLink = { workspace: string; servicePublic: Bytes; secret: Bytes };

const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const linkVersion = 1;
const linkBytes = 97;
const encoder = new TextEncoder();
const join = (...parts: Uint8Array[]): Bytes => Uint8Array.from(parts.flatMap(part => [...part]));
const label = encoder.encode("AgentRelay fingerprint 1\0");
const proofLabel = encoder.encode("AgentRelay proof 1\0");

export const textOf = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
// Null for every spelling but the one right one. It makes no other text of the secret.
export function readBytes(text: string): Bytes | null {
  if (!/^[A-Za-z0-9_-]{1,8192}$/.test(text) || text.length % 4 === 1) return null;
  const bytes = new Uint8Array(Math.floor(text.length * 6 / 8));
  let [held, bits, at] = [0, 0, 0];
  for (const letter of text) {
    held = held << 6 | letters.indexOf(letter);
    bits += 6;
    if (bits < 8) continue;
    bits -= 8;
    bytes[at++] = held >> bits;
    held &= (1 << bits) - 1;
  }
  if (!held) return bytes;
  bytes.fill(0);
  return null;
}

// Takes a link out of the address and out of its entry in the history, right or damaged. Throws
// when the browser does not let it, and then nobody may use the link.
export function takeFromAddress(address: Pick<Location, "origin" | "hash" | "pathname" | "search">, history: Pick<History, "replaceState">): string | null {
  const { hash } = address;
  if (!/^#enrol/i.test(hash)) return null;
  // The whole address, because a path that begins with // alone would name another server.
  history.replaceState(null, "", address.origin + address.pathname + address.search);
  if (address.hash) throw Error("The address could not be changed");
  return `${address.origin}/${hash}`;
}

// The whole link, as the machine shows it. here is the page's own origin and the workspaces that
// it is for. The version comes first, because another one can have another length.
export function readLink(text: string, here: { origin: string; workspaces: readonly string[] }): EnrolLink | BadLink {
  const [, origin, code] = /^(https?:\/\/[^/\s]+)\/#enrol=(\S+)$/.exec(text.trim()) ?? [];
  const bytes = code ? readBytes(code) : null;
  if (!bytes) return "damaged";
  try {
    if (bytes[0] !== linkVersion) return "version";
    if (bytes.length !== linkBytes) return "damaged";
    const workspace = textOf(bytes.subarray(1, 33));
    if (origin !== here.origin || !here.workspaces.includes(workspace)) return "elsewhere";
    return { workspace, servicePublic: bytes.slice(33, 65), secret: bytes.slice(65) };
  } finally { bytes.fill(0); }
}

// HKDF-SHA-256 with an empty salt. The secret is overwritten, also when this fails.
export async function deriveFrom(subtle: SubtleCrypto, secret: Bytes): Promise<{ psk: Bytes; knock: Bytes }> {
  try {
    const key = await subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
    const derive = async (info: string) => new Uint8Array(await subtle.deriveBits(
      { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: encoder.encode(info) }, key, 256));
    const psk = await derive("enrol psk");
    try { return { psk, knock: await derive("enrol knock") }; } catch (error) {
      psk.fill(0);
      throw error;
    }
  } finally { secret.fill(0); }
}

// What the passkey signs, as challengeOf in proofs.ts of the service. Without an action.
export type Question = { hash: Bytes; browser: string; nonce: Bytes; expires: number };
export async function challengeOf(subtle: SubtleCrypto, { hash, browser, nonce, expires }: Question, purpose: "creation" | "first_use"): Promise<Bytes> {
  const tail = new Uint8Array(8 + 1 + 32);
  new DataView(tail.buffer).setBigUint64(0, BigInt(expires));
  tail[8] = purpose === "creation" ? 3 : 4;
  const id = Uint8Array.from(browser.match(/../g)!, pair => parseInt(pair, 16));
  return new Uint8Array(await subtle.digest("SHA-256", join(proofLabel, hash, id, nonce, tail)));
}

// Five groups of four. passkey is its public key as SPKI, null in a browser with the password.
export async function fingerprintOf(subtle: SubtleCrypto, service: Bytes, browser: Bytes, passkey: Bytes | null): Promise<string[]> {
  const digest = new Uint8Array(await subtle.digest("SHA-256", join(label, service, browser, passkey ?? new Uint8Array(0))));
  return Array.from(digest.subarray(0, 10), byte => byte.toString(16).padStart(2, "0")).join("").match(/.{4}/g)!;
}

// What this browser proposes as its name. The operator can change it at the machine.
export function nameFrom(agent: string): string {
  const first = (of: [RegExp, string][]) => of.find(([sign]) => sign.test(agent))?.[1];
  const program = first([[/Edg/, "Edge"], [/OPR\//, "Opera"], [/Firefox|FxiOS/, "Firefox"], [/Chrome|CriOS/, "Chrome"], [/Safari/, "Safari"]]) ?? "Browser";
  const device = first([[/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android"], [/Windows/, "Windows"], [/Mac OS X/, "Mac"], [/Linux/, "Linux"]]);
  return device ? `${program} on ${device}` : program;
}
