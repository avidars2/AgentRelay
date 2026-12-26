// What this browser signs, and with what. The text of an action, the challenge over it, the
// options of the browser's prompt and the answer of a passkey. No state and no clock.
// The service has the other half in its proofs.ts, and a test compares the two.
import type { Intent } from "../../contracts.js";

type Bytes = Uint8Array<ArrayBuffer>;

// The service takes an action of a relay only under such a name. The one place that makes it, for a proof, for
// an action without one and for each retry, because another name is another action.
export const relayId = (operationId: string) => operationId.startsWith("relay:") ? operationId : `relay:${operationId}`;
// Each action with an attempt that is open or may have happened, by that name. One memory for the attempts with
// a proof and those without, because a refusal of one says nothing about the other. marked: one may have
// happened, or a second one began. Only the service's own answer to the action takes a marked one out.
export type Attempts = Map<string, { marked: boolean }>;
// The text of an action, as it is sent, hashed and carried out. Two actions are the same only when
// their texts are, so whoever shows one keeps its object as it is.
export function textOf(intent: Intent): string {
  return JSON.stringify({ ...intent, operationId: relayId(intent.operationId) });
}

const encoder = new TextEncoder();
const label = encoder.encode("AgentRelay proof 1\0");
// 16 bytes as hex, as the service names a browser.
export const isBrowserId = (id: unknown): id is string => typeof id === "string" && /^[a-f0-9]{32}$/.test(id);

export async function challengeOf(of: { hash: Bytes; browser: string; nonce: Bytes; expires: number; text: string | null },
  subtle: Pick<SubtleCrypto, "digest">): Promise<Bytes> {
  if (of.hash.length !== 32 || of.nonce.length !== 32 || !isBrowserId(of.browser)) throw RangeError("Not the fields of a challenge");
  const sha256 = async (data: Bytes) => new Uint8Array(await subtle.digest("SHA-256", data));
  const browser = Uint8Array.from(of.browser.match(/../g)!, pair => parseInt(pair, 16));
  const expires = new Uint8Array(8);
  new DataView(expires.buffer).setBigUint64(0, BigInt(of.expires));
  const action = of.text === null ? new Uint8Array(32) : await sha256(encoder.encode(of.text));
  return sha256(Uint8Array.from([...label, ...of.hash, ...browser, ...of.nonce, ...expires, of.text === null ? 1 : 2, ...action]));
}

// Null unless it is the one right way to write 1 to 1,023 bytes, the longest id of a passkey.
export function credentialBytes(text: unknown): Bytes | null {
  if (typeof text !== "string" || !/^[A-Za-z0-9_-]{2,1364}$/.test(text) || text.length % 4 === 1) return null;
  const raw = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  const bytes = Uint8Array.from(raw, letter => letter.charCodeAt(0));
  return base64url(bytes) === text ? bytes : null;
}
function base64url(data: Uint8Array) {
  let raw = "";
  for (const byte of data) raw += String.fromCharCode(byte);
  return btoa(raw).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

// Only the passkey of this browser, and only with the finger, the face or the code of the device.
// Without an rpId the browser takes the full hostname of the page, as the service does.
export const promptFor = (challenge: Bytes, credential: Bytes, timeout: number): PublicKeyCredentialRequestOptions =>
  ({ challenge, allowCredentials: [{ type: "public-key", id: credential }], userVerification: "required", timeout });

export type PasskeyAnswer = { clientData: string; authenticatorData: string; signature: string; id: string; userHandle?: string };
// Null for anything that is not the answer of a passkey.
export function answerOf(credential: unknown): PasskeyAnswer | null {
  try {
    const { rawId, response } = credential as { rawId: ArrayBuffer; response: AuthenticatorAssertionResponse };
    const text = (data: ArrayBuffer) => base64url(new Uint8Array(data));
    const answer = { clientData: text(response.clientDataJSON), authenticatorData: text(response.authenticatorData),
      signature: text(response.signature), id: text(rawId) };
    if (!Object.values(answer).every(Boolean)) return null;
    return response.userHandle?.byteLength ? { ...answer, userHandle: text(response.userHandle) } : answer;
  } catch { return null; }
}
