// @vitest-environment node
import { expect, test } from "vitest";
import { challengeOf as ofService, requestMs } from "../../../../src/dashboard/remote/proofs";
import type { Intent } from "../../contracts";
import { accountTiming } from "./account";
import { answerOf, challengeOf, credentialBytes, promptFor, textOf } from "./proof";

const thaw = { operationId: "op-1", expectedVersion: 1, kind: "freeze", enabled: false, policyVersion: 1 } as Intent;
const bytes = (fill: number) => new Uint8Array(32).fill(fill);
const browser = "0123456789abcdef0123456789abcdef";
const hex = (data: Uint8Array) => Buffer.from(data).toString("hex");

test("the page and the service compute the same challenge, and each field changes it", async () => {
  const seen = new Set<string>();
  const base = { hash: bytes(1), browser, nonce: bytes(2), expires: 1_800_000_000_123, text: textOf(thaw) };
  const others = [{}, { hash: bytes(3) }, { browser: "f".repeat(32) }, { nonce: bytes(4) }, { expires: base.expires + 1 }, { text: null }, { text: `${base.text} ` },
    { text: textOf({ ...thaw, note: "Grüße 👋" } as unknown as Intent) }];
  for (const other of others) {
    const { hash, text, ...rest } = { ...base, ...other };
    const page = hex(await challengeOf({ hash, text, ...rest }, crypto.subtle));
    expect(page).toBe(hex(ofService({ ...rest, binding: hash, action: text, purpose: text === null ? "sign_in" : "action" })));
    seen.add(page);
  }
  expect(seen.size).toBe(others.length);
  for (const wrong of [{ hash: bytes(1).slice(1) }, { nonce: bytes(1).slice(1) }, { browser: browser.toUpperCase() }, { browser: "" }]) {
    await expect(challengeOf({ ...base, ...wrong }, crypto.subtle)).rejects.toThrow("Not the fields of a challenge");
  }
  // The page counts a request by the time that the service gives it.
  expect(accountTiming.requestMs).toBe(requestMs);
});

test("the text of an action names the transport once, and a sign-in has none", () => {
  expect(JSON.parse(textOf(thaw)!)).toEqual({ ...thaw, operationId: "relay:op-1" });
  expect(textOf({ ...thaw, operationId: "relay:op-1" })).toBe(textOf(thaw));
  expect(textOf("sign_in")).toBeNull();
});

test("the prompt names one passkey, asks for the person and ends with the request", () => {
  const id = credentialBytes("AQID")!;
  expect(promptFor(bytes(1), id, 5_000)).toEqual({ challenge: bytes(1), allowCredentials: [{ type: "public-key", id: Uint8Array.of(1, 2, 3) }],
    userVerification: "required", timeout: 5_000 });
  expect(credentialBytes(Buffer.alloc(1_023, 251).toString("base64url"))).toHaveLength(1_023);
  for (const wrong of [null, "", "A", "AQI=", "AQJ", "AQ+D", "AAAAA", Buffer.alloc(1_024).toString("base64url"), 5]) expect(credentialBytes(wrong), String(wrong)).toBeNull();
});

test("an answer is written as the service reads it, and anything else is none", () => {
  const part = (...data: number[]) => Uint8Array.from(data).buffer;
  const response = { clientDataJSON: part(251, 255), authenticatorData: part(1), signature: part(2), userHandle: null as ArrayBuffer | null };
  const answer = { clientData: "-_8", authenticatorData: "AQ", signature: "Ag", id: "Aw" };
  expect(answerOf({ rawId: part(3), response })).toEqual(answer);
  expect(answerOf({ rawId: part(3), response: { ...response, userHandle: part() } })).toEqual(answer);
  expect(answerOf({ rawId: part(3), response: { ...response, userHandle: part(4) } })).toEqual({ ...answer, userHandle: "BA" });
  for (const wrong of [null, undefined, {}, { rawId: part(3) }, { rawId: part(), response }, { rawId: part(3), response: { ...response, signature: part() } }]) expect(answerOf(wrong)).toBeNull();
});
