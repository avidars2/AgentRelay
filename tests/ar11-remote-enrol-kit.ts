// What the tests of the enrolment share: the real state, sign-in and door of the sign-in kit,
// and a page that is written here from the design and uses nothing of the product.
import { right, sha256, signInKit, turn, type Frame } from "./ar11-remote-sign-in-kit.js";
import assert from "node:assert/strict";
import { createHmac, createPrivateKey, createPublicKey, randomBytes } from "node:crypto";
import type { TestContext } from "node:test";
import { createEnrolments, type Enrolments, type EnrolPage } from "../src/dashboard/remote/enrol.js";
import type { Line } from "../src/dashboard/remote/wrapper.js";
import { b64, device, names, type Device } from "./ar11-remote-kit.js";

export const computer = "Studio desk";
// HKDF of RFC 5869 with an empty salt, for one block.
export const hkdf = (secret: Uint8Array, label: string) => {
  const key = createHmac("sha256", Buffer.alloc(32)).update(secret).digest();
  return createHmac("sha256", key).update(label).update(Buffer.from([1])).digest();
};
const publicFrom = (start: string, secret: string) => createPublicKey(createPrivateKey({ key: Buffer.from(start + secret, "hex"), format: "der", type: "pkcs8" }))
  .export({ format: "der", type: "spki" }).subarray(-32);
export const publicKeys = (key: string, room: string) => ({ service: publicFrom("302e020100300506032b656e04220420", key),
  workspace: sha256(Buffer.concat([Buffer.from("AgentRelay room 1\0"), publicFrom("302e020100300506032b657004220420", room)])) });
export function readLink(link: string) {
  const [, page, text] = /^(https:\/\/[^/]+)\/#enrol=([\w-]{130})$/.exec(link)!;
  const bytes = Buffer.from(text!, "base64url");
  assert.equal(bytes.length, 97);
  const secret = bytes.subarray(65);
  return { page, version: bytes[0], workspace: bytes.subarray(1, 33), service: bytes.subarray(33, 65), secret,
    psk: hkdf(secret, "enrol psk"), digest: sha256(hkdf(secret, "enrol knock")) };
}
export type How = { breaks?: boolean; uncut?: boolean; stuck?: boolean; waiting?: number; handshake?: Uint8Array };
export type Kit = Awaited<ReturnType<typeof enrolKit>>;
export type Phone = ReturnType<Kit["phone"]>;
export type Started = { id: string; link: string };

export async function enrolKit(t: TestContext, options: Parameters<typeof signInKit>[1] = {}) {
  const kit = await signInKit(t, options), { of } = kit;
  let enrolments!: Enrolments, changes = 0;
  const seenBy: { digests: number; browsers: number }[] = [];
  const build = () => {
    enrolments = createEnrolments({ state: of.state, clock: () => of.clock.now, steady: () => of.steady.now, computer,
      timers: { set: (run, ms) => { kit.waiting.set(--next, { run, due: of.steady.now + ms }); return next; }, clear: handle => { kit.waiting.delete(handle as number); } },
      changed() { changes++; seenBy.push({ digests: enrolments.digests().length, browsers: of.inside().length }); } });
  };
  let next = 0, lines = 0;
  build();
  function start(replaces: string | null = null): Started {
    const made = enrolments.start(replaces);
    assert.ok(made.ok, JSON.stringify(made));
    return made;
  }
  // One browser with the link: its key, its passkey and its connections.
  function phone(link: string, own: { key?: Buffer; device?: Device } = {}) {
    const read = readLink(link), key = own.key ?? randomBytes(32), passkey = own.device ?? device();
    let user: string | undefined, id = "";
    function connect(how: How = {}) {
      const handshake = Buffer.from(how.handshake ?? sha256("enrolment " + ++lines));
      const made = { frames: [] as Frame[], ends: [] as string[], open: true, waiting: how.waiting ?? 0, breaks: how.breaks === true, page: null as EnrolPage | null,
        met: false, handshake,
        over() { if (made.open) { made.open = false; made.page?.closed(); } },
        send(frame: object | string) {
          const text = typeof frame === "string" ? frame : JSON.stringify(frame);
          if (!made.open || made.ends.length) return;
          if (!made.page!.early(text)) { made.ends.push("early"); return made.over(); }
          made.page!.onText(text);
        },
        types: () => made.frames.map(({ type, reason }) => reason ? `${type} ${reason}` : type),
        last: (type: string) => made.frames.findLast(frame => frame.type === type)
      };
      const line: Pick<Line, "waiting" | "send" | "finish" | "cut"> = {
        get waiting() { return made.waiting; },
        send(text) {
          if (made.breaks) throw Error("SECRET broken line");
          assert.deepEqual([made.open, made.ends], [true, []], "sent after the end");
          const frame = JSON.parse(text) as Frame;
          made.frames.push(frame);
          if (frame.type === "enrol_ready") ({ user, id } = frame as unknown as { user: string; id: string });
        },
        finish() { made.ends.push("finish"); if (!how.stuck) made.over(); },
        cut() { made.ends.push("cut"); if (how.uncut) throw Error("SECRET cut"); made.over(); }
      };
      const meeting = enrolments.meet(read.digest);
      made.met = meeting !== null;
      if (meeting) {
        assert.deepEqual(Buffer.from(meeting.psk), read.psk);
        made.page = meeting.enrolling(line, { key, handshake });
        if (!made.open) made.page?.closed();
      }
      return made;
    }
    type Made = ReturnType<typeof connect>;
    const challenge = (on: Made, purpose: 3 | 4, asked: Frame) => {
      const expires = Buffer.alloc(8);
      expires.writeBigUInt64BE(BigInt(asked.expires));
      return sha256(Buffer.concat([Buffer.from("AgentRelay proof 1\0"), on.handshake, Buffer.from(id, "hex"), Buffer.from(asked.nonce, "base64url"),
        expires, Buffer.from([purpose]), Buffer.alloc(32)]));
    };
    const creation = (on: Made, more: object = {}) => ({ type: "enrol_key", method: "passkey", name: "Safari on iPhone",
      passkey: passkey.create({ challenge: challenge(on, 3, on.last("enrol_ready")!), ...more }) });
    const firstUse = (on: Made, more: object = {}) => ({ type: "enrol_proof",
      passkey: passkey.get({ challenge: challenge(on, 4, on.last("enrol_check")!), user, ...more }) });
    return { read, key, passkey, connect, creation, firstUse, get id() { return id; },
      password: { type: "enrol_key", method: "password", name: "Firefox on Linux" },
      // The five groups, as both screens show them.
      groups: (withPasskey = true) => sha256(Buffer.concat([Buffer.from("AgentRelay fingerprint 1\0"), read.service, key,
        withPasskey ? Buffer.from(passkey.key, "base64url") : Buffer.alloc(0)])).toString("hex").slice(0, 20).match(/.{4}/g)! };
  }
  // Up to the confirmation.
  function prepared(replaces: string | null = null, method: "passkey" | "password" = "passkey") {
    const link = start(replaces), browser = phone(link.link), on = browser.connect();
    if (method === "passkey") {
      on.send(browser.creation(on));
      on.send(browser.firstUse(on));
    } else on.send(browser.password);
    assert.equal(on.frames.at(-1)!.type, "enrol_wait", on.types().join());
    return { ...link, browser, on, typed: browser.groups(method === "passkey").slice(3).join("-") };
  }
  const show = (id: string) => enrolments.show(id);
  const why = (id: string) => { const shown = show(id); return shown?.step === "ended" ? shown.why : shown?.step ?? null; };
  // An enrolled browser connects as every other, with its lasting knock.
  function arrive(browser: ReturnType<typeof phone>) {
    const row = of.state.browser(browser.id)!;
    return kit.tab(1, { browser: row.id, key: browser.key });
  }
  // Nothing of an enrolment is anywhere: no row, no entry, no note, no session.
  function nothing(rows: number) {
    assert.equal(of.state.browsers().length, rows);
    const known = of.state.browsers().filter(({ state }) => state !== "removed").map(({ id }) => names.pin(id)).sort();
    assert.deepEqual(of.entries("browser."), known);
    assert.equal(of.self().leftovers, "");
    assert.deepEqual([kit.begun, kit.acts.calls, kit.view.queries], [[], [], []]);
  }
  return { ...kit, known: kit.phone, get enrolments() { return enrolments; }, get changes() { return changes; }, seenBy, start, phone, prepared, show, why, arrive, nothing,
    get browsers() { return kit.browsers; }, get access() { return kit.access; }, get door() { return kit.door; },
    async restart() { const result = await kit.restart(); build(); return result; } };
}
export { b64, right, turn };
