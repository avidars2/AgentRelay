// @vitest-environment node
// The browser's end of the sealed channel as the dashboard's own build sees it. Its rules
// are tested in tests/ar11-ends*.test.ts at the root, together with the service's end.
import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { beatText } from "../contracts/channel";
import type { Ending } from "../contracts/ends";
import { openBrowserEnd, openEnrolEnd } from "./channel";

const vectors = JSON.parse(readFileSync("../tests/ar11-vectors/handshake.json", "utf8"));
const frames = JSON.parse(readFileSync("../tests/ar11-vectors/frames.json", "utf8"));
const bytes = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], pair => parseInt(pair, 16));
const hex = (data: Uint8Array) => Array.from(data, byte => byte.toString(16).padStart(2, "0")).join("");
const x25519 = { name: "X25519" };
const privateKey = (scalar: string) =>
  crypto.subtle.importKey("pkcs8", bytes(`302e020100300506032b656e04220420${scalar}`), x25519, false, ["deriveBits"]);

test("the browser's end gives the handshake of the vectors with Web Crypto alone", async () => {
  const { scalars, points, messages, workspace, handshakeHash } = vectors;
  const pair = { privateKey: await privateKey(scalars.browserEphemeral),
    publicKey: await crypto.subtle.importKey("raw", bytes(points.browserEphemeral), x25519, true, []) };
  const subtle = new Proxy(crypto.subtle, { get(target, name) {
    if (name === "generateKey") return () => Promise.resolve(pair);
    return (Reflect.get(target, name) as (...given: unknown[]) => unknown).bind(target);
  } });
  const sent: string[] = [];
  const texts: string[] = [];
  let opened = (_hash: string) => {};
  const welcomed = new Promise<string>(done => { opened = done; });
  let over = (_ending: Ending) => {};
  const ended = new Promise<Ending>(done => { over = done; });
  const end = openBrowserEnd({
    keys: { privateKey: await privateKey(scalars.browserStatic), publicKey: bytes(points.browserStatic) },
    servicePublic: bytes(points.serviceStatic), workspace: bytes(workspace), extensions: "",
    clocks: { wall: () => 0, steady: () => 0 }, timers: { set: () => 0, clear() {} },
    socket: { send: data => { sent.push(hex(data)); }, close() {} },
    onOpen: hash => opened(hex(hash)), onText: text => { texts.push(text); }, onEnd: ending => over(ending)
  }, { subtle });
  end.receive(bytes(messages[1].bytes).buffer);
  const [welcome, text] = frames.messages.filter((message: { to: string }) => message.to === "browser");
  end.receive(bytes(welcome.frames[0].sealed).buffer);
  expect(await welcomed).toBe(handshakeHash);
  expect(sent).toEqual([messages[0].bytes, messages[2].bytes]);
  end.say(beatText);
  await vi.waitFor(() => expect(sent).toHaveLength(3));
  const report = frames.messages.find((message: { to: string }) => message.to === "service");
  expect(sent[2]).toBe(report.frames[0].sealed);
  end.receive(bytes(text.frames[0].sealed).buffer);
  // The same frame again has another number by now.
  end.receive(bytes(text.frames[0].sealed).buffer);
  expect(await ended).toEqual({ by: "tag", check: 2 });
  expect(texts).toHaveLength(1);
});

test("the browser's end gives the handshake of an enrolment with Web Crypto alone", async () => {
  const { scalars, points, messages, psk } = vectors.enrol;
  const pair = { privateKey: await privateKey(scalars.browserEphemeral),
    publicKey: await crypto.subtle.importKey("raw", bytes(points.browserEphemeral), x25519, true, []) };
  const subtle = new Proxy(crypto.subtle, { get(target, name) {
    if (name === "generateKey") return () => Promise.resolve(pair);
    return (Reflect.get(target, name) as (...given: unknown[]) => unknown).bind(target);
  } });
  const sent: string[] = [];
  const endings: Ending[] = [];
  const end = openEnrolEnd({
    keys: { privateKey: await privateKey(scalars.browserStatic), publicKey: bytes(points.browserStatic) },
    servicePublic: bytes(points.serviceStatic), workspace: bytes(vectors.workspace), psk: bytes(psk), extensions: "",
    clocks: { wall: () => 0, steady: () => 0 }, timers: { set: () => 0, clear() {} },
    socket: { send: data => { sent.push(hex(data)); }, close() {} },
    onOpen() {}, onText() {}, onEnd: ending => { endings.push(ending); }
  }, { subtle });
  end.receive(bytes(messages[1].bytes).buffer);
  await vi.waitFor(() => expect(sent).toEqual([messages[0].bytes, messages[2].bytes]));
  expect(endings).toEqual([]);
});
