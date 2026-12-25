// #49, step 2. What the service checks in the answer of a passkey. The fixed bytes come from
// ar11-remote-passkeys.py, the others from the model of an authenticator in the kit. No
// browser and no real authenticator took part.
import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { challengeOf, purposes, type Purpose } from "../src/dashboard/remote/proofs.js";
import { answerBytes, bytesOf, checkCreation, checkProof, partyOf, type Asserted, type Created } from "../src/dashboard/remote/webauthn.js";
import { b64, device, type Making } from "./ar11-remote-kit.js";

type Fixed = {
  origin: string; party: string;
  challenges: { binding: string; browser: string; nonce: string; expires: number; purpose: number; action: string | null; challenge: string }[];
  passkeys: { name: string; user: string; creation: Created; creationChallenge: string; proof: Asserted; withExtensions: Asserted; reserved: Asserted[];
    proofChallenge: string; bad: Record<string, Asserted[]> }[];
};
const fixed = JSON.parse(readFileSync("tests/ar11-remote-passkeys.json", "utf8")) as Fixed;
const bytes = (hex: string) => Buffer.from(hex, "hex");
const party = { origin: fixed.origin, id: fixed.party };
const challenge = Buffer.alloc(32, 9);
const expected = { ...party, challenge };
const no = (why: string) => ({ ok: false, why });
const algorithms = [-7, -8, -257] as const;

test("the challenge has the fixed form of the design", () => {
  assert.equal(fixed.challenges.length, 9);
  for (const item of fixed.challenges) {
    const purpose = Object.entries(purposes).find(([, number]) => number === item.purpose)![0] as Purpose;
    const made = challengeOf({ ...item, purpose, binding: bytes(item.binding), nonce: bytes(item.nonce) });
    assert.equal(made.toString("hex"), item.challenge);
  }
  const good = { binding: Buffer.alloc(32), browser: "00".repeat(16), nonce: Buffer.alloc(32), expires: 1, purpose: "sign_in" as Purpose, action: null };
  const all = new Set([good, { ...good, binding: Buffer.alloc(32, 1) }, { ...good, browser: "01".repeat(16) }, { ...good, nonce: Buffer.alloc(32, 1) },
    { ...good, expires: 2 }, { ...good, purpose: "creation" as const }, { ...good, purpose: "action" as const, action: "a" },
    { ...good, purpose: "action" as const, action: "b" }].map(item => challengeOf(item).toString("hex")));
  assert.equal(all.size, 8);
  for (const wrong of [{ binding: Buffer.alloc(31) }, { binding: Buffer.alloc(33) }, { browser: "00".repeat(15) }, { browser: "x" }, { nonce: Buffer.alloc(31) },
    { action: "a" }, { purpose: "action" as const }]) assert.throws(() => challengeOf({ ...good, ...wrong }), RangeError);
});

test("fixed bytes of another implementation: the good ones pass, each bad one fails for its reason", () => {
  for (const item of fixed.passkeys) {
    const created = checkCreation(item.creation, item.user, { ...party, challenge: bytes(item.creationChallenge) });
    assert.ok(created.ok, item.name);
    assert.deepEqual(created.passkey, { id: item.creation.id, user: item.user, key: item.creation.key, algorithm: item.creation.algorithm,
      counter: 7, eligible: true, backedUp: true });
    const now = { ...party, challenge: bytes(item.proofChallenge) };
    for (const answer of [item.proof, item.withExtensions, ...item.reserved]) {
      assert.deepEqual(checkProof(answer, created.passkey, now), { ok: true, counter: 8, backedUp: true }, item.name);
    }
    let count = 0;
    for (const [why, answers] of Object.entries(item.bad)) for (const answer of answers) {
      count++;
      assert.deepEqual(checkProof(answer, created.passkey, now), no(why), `${item.name} ${why}`);
    }
    assert.equal(count, 19);
    // Every single bit of what is signed counts, and of the signature.
    for (const field of ["clientData", "authenticatorData", "signature"] as const) for (let at = 0; at < Buffer.from(item.proof[field], "base64url").length; at += 5) {
      const changed = Buffer.from(item.proof[field], "base64url");
      changed[at]! ^= 1;
      assert.equal(checkProof({ ...item.proof, [field]: b64(changed) }, created.passkey, now).ok, false, `${item.name} ${field} ${at}`);
    }
    for (const other of fixed.passkeys) if (other !== item) {
      assert.deepEqual(checkProof({ ...other.proof, id: item.proof.id, userHandle: undefined }, created.passkey, now), no("challenge"));
      assert.equal(checkProof(item.proof, { ...created.passkey, key: other.creation.key, algorithm: other.creation.algorithm }, now).ok, false);
    }
  }
});

test("an address that no passkey can belong to is refused", () => {
  assert.deepEqual(partyOf("https://agents.example.com"), { origin: "https://agents.example.com", id: "agents.example.com" });
  assert.deepEqual(partyOf("https://agents.example.com:8443"), { origin: "https://agents.example.com:8443", id: "agents.example.com" });
  for (const page of ["", "agents.example.com", "http://agents.example.com", "https://agents.example.com/", "https://agents.example.com/a",
    "https://agents.example.com?a", "https://agents.example.com#a", "https://me@agents.example.com", "https://agents.example.com:443",
    "https://AGENTS.example.com", "https://agents.example.com.", "https://127.0.0.1", "https://127.1", "https://0x7f.1", "https://[::1]",
    "https://localhost", "https://a.localhost", "http://localhost:4180", "wss://agents.example.com", "https://a_b.example.com"]) {
    assert.equal(partyOf(page), null, page);
  }
  // Only code of the tests passes the second argument.
  assert.deepEqual(partyOf("http://localhost:4180", true), { origin: "http://localhost:4180", id: "localhost" });
  for (const page of ["http://127.0.0.1:4180", "http://agents.example.com", "http://localhost:4180/"]) assert.equal(partyOf(page, true), null, page);
});

test("a passkey is created and proves itself, with each of the three algorithms", () => {
  for (const algorithm of algorithms) {
    const phone = device(algorithm);
    const created = checkCreation(phone.create({ challenge }), phone.user, expected);
    assert.deepEqual(created, { ok: true, passkey: phone.row() });
    assert.deepEqual(checkProof(phone.get({ challenge }), phone.row(), expected), { ok: true, counter: 8, backedUp: false });
    // Without the user handle, which a named passkey may leave out.
    assert.equal(checkProof(phone.get({ challenge, user: undefined }), phone.row(), expected).ok, true);
    // The answer of one step is none for the other.
    assert.deepEqual(checkProof(phone.get({ challenge, client: { type: "webauthn.create" } }), phone.row(), expected), no("type"));
    assert.deepEqual(checkCreation(phone.create({ challenge, client: { type: "webauthn.get" } }), phone.user, expected), no("type"));
  }
});

test("client data: every field that decides must be right, at the creation and at a proof", () => {
  const phone = device();
  const good = JSON.stringify({ type: "webauthn.get", challenge: b64(challenge), origin: party.origin });
  const cases: [string, Partial<Making>][] = [
    ["type", { client: { type: undefined } }], ["type", { client: { type: "payment.get" } }], ["type", { client: { type: ["webauthn.get"] } }],
    ["challenge", { client: { challenge: undefined } }], ["challenge", { client: { challenge: b64(Buffer.alloc(32, 8)) } }],
    ["challenge", { client: { challenge: b64(challenge) + "=" } }], ["challenge", { client: { challenge: b64(challenge.subarray(1)) } }],
    ["challenge", { client: { challenge: "" } }], ["challenge", { client: { challenge: 9 } }], ["challenge", { client: { challenge: challenge.toString("hex") } }],
    ["origin", { client: { origin: undefined } }], ["origin", { origin: "https://example.com" }], ["origin", { origin: "https://a.agents.example.com" }],
    ["origin", { origin: "https://agents.example.com:444" }], ["origin", { origin: "http://agents.example.com" }], ["origin", { origin: "https://agents.example.com/" }], ["origin", { origin: "https://Agents.example.com" }], ["origin", { origin: "HTTPS://agents.example.com" }],
    ["frame", { client: { crossOrigin: true } }], ["frame", { client: { crossOrigin: "false" } }], ["frame", { client: { crossOrigin: null } }],
    ["frame", { client: { topOrigin: party.origin } }], ["frame", { client: { topOrigin: null } }]
  ];
  for (const [why, change] of cases) {
    assert.deepEqual(checkProof(phone.get({ challenge, ...change }), phone.row(), expected), no(why), JSON.stringify(change));
    assert.deepEqual(checkCreation(phone.create({ challenge, ...change }), phone.user, expected), no(why), JSON.stringify(change));
  }
  for (const clientText of ["{}x", "[]", "null", "7", '"text"', good + " x", "\uFEFF" + good, good.slice(0, -1),
    // One name twice: the same, a harmless one, written as an escape, and deeper.
    good.slice(0, -1) + `,"challenge":"${b64(challenge)}"}`, good.slice(0, -1) + ',"a":1,"a":1}', good.slice(0, -1) + ',"\\u006frigin":"https://example.com"}', '{"origin":"https://example.com",' + good.slice(1),
    good.slice(0, -1) + ',"a":{"b":[{"c":1,"c":2}]}}', good.slice(0, -1) + ',"__proto__":1,"__proto__":2}', good.slice(0, -1) + ',"":1 , "" : 2}', Buffer.concat([Buffer.from(good.slice(0, -1) + ',"a":"'), Buffer.from([0xff]), Buffer.from('"}')])]) {
    assert.deepEqual(checkProof(phone.get({ challenge, clientText }), phone.row(), expected), no("client_data"), String(clientText));
  }
  for (const change of [{ client: { crossOrigin: undefined } }, { client: { other: { a: 1 }, tokenBinding: { status: "supported" } } }, { clientText: good },
    // The same name in two objects, a name that is also a value, and signs inside a text.
    ...[',"a":{"a":1,"type":2},"b":[{"a":1},{"a":1}]}', ',"a":"type","b":["type","type"]}', ',"a":"\\"type\\":{","b":"}\\\\","c":"\\"a\\":"}'].map(more => ({ clientText: good.slice(0, -1) + more }))]) {
    assert.equal(checkProof(phone.get({ challenge, ...change }), phone.row(), expected).ok, true, JSON.stringify(change));
  }
});

test("authenticator data: the party, each flag and the exact length", () => {
  const phone = device();
  const proof = (change: Partial<Making>) => checkProof(phone.get({ challenge, ...change }), phone.row(), expected);
  const creation = (change: Partial<Making>) => checkCreation(phone.create({ challenge, ...change }), phone.user, expected);
  for (const name of ["example.com", "a.agents.example.com", party.origin, ""]) {
    assert.deepEqual(proof({ party: name }), no("party"));
    assert.deepEqual(creation({ party: name }), no("party"));
  }
  // Present 1, verified 4, may be synchronised 8, is synchronised 16, attested 64, extensions 128.
  for (const flags of [0x0c, 0x09, 0x08, 0x2e, 0x2b, 0x15, 0x11]) {
    assert.deepEqual(proof({ flags }), no("flags"), String(flags));
    assert.deepEqual(creation({ flags: flags | 0x40 }), no("flags"), String(flags));
  }
  // Two bits have no meaning yet. A relying party is not asked to refuse them.
  for (const flags of [0x0f, 0x2d, 0x2f]) {
    assert.equal(proof({ flags }).ok, true, String(flags));
    assert.equal(creation({ flags: flags | 0x40 }).ok, true, String(flags));
  }
  assert.deepEqual(creation({ flags: 0x0d }), no("length"));
  assert.deepEqual(proof({ flags: 0x4d }), no("length"));
  assert.deepEqual(proof({ flags: 0x4d, tail: phone.attested() }), no("length"));
  assert.deepEqual(proof({ tail: Buffer.from([0xa0]) }), no("length"));
  const short = phone.get({ challenge });
  assert.deepEqual(checkProof({ ...short, authenticatorData: b64(Buffer.from(short.authenticatorData, "base64url").subarray(0, 36)) }, phone.row(), expected), no("length"));

  // One map of extensions and nothing after it.
  const map = (hex: string) => Buffer.from(hex, "hex");
  for (const tail of ["a0", "a10102", "a1616120", "a2016161024101", "a101a10281a103f5", "a1011a00010000", "a1011b0000000100000000", "a101fb3ff0000000000000", "a101f90000", "a1015818" + "ff".repeat(24),
    // At the smallest number of each size, and the longest that needs none.
    "a10117", "a1011818", "a101190100", "a1011b0001000000000000", "a10137", "a101f820", "a101590100" + "00".repeat(256),
    // The order of the keys is not looked at. Equal values and equal keys at two levels are no matter.
    "a202010101", "a201010201", "a101a10101", "a162c3a901"]) {
    assert.equal(proof({ flags: 0x8d, tail: map(tail) }).ok, true, tail);
    assert.equal(creation({ flags: 0xcd, tail: Buffer.concat([phone.attested(), map(tail)]) }).ok, true, tail);
  }
  for (const tail of ["", "80", "01", "a000", "a1", "a101", "a10102a0", "a141", "a1015802ff", "bf0102ff", "a1019fff", "a101c001", "a101c0", "a1011c", "a1011f", "a1011f" + "00".repeat(200), "a1015c" + "00".repeat(16), "a119", "a101a101a101a101a10101",
    "bbffffffffffffffff", "a1015bffffffffffffffff", "a1017a00000002ff",
    // A number, a length or a count that is longer than it has to be.
    "a1011817", "a10119" + "00ff", "a1011a0000ffff", "a1011b00000000ffffffff", "a1013817", "a1015801ff", "a1017801" + "61", "a1019801" + "01", "a101b80101" + "01", "b8010101", "a1" + "1801" + "01",
    // A simple value in two bytes that has one, or that nobody may use.
    "a101f814", "a101f81f",
    // The same key twice, also deeper and in a longer map.
    "a201010102", "a2616101616102", "a3010102020103", "a101a201010102", "a10181a201010102",
    // Text that is no UTF-8.
    "a10161ff", "a161c301", "a10163eda080"]) {
    assert.deepEqual(proof({ flags: 0x8d, tail: map(tail) }), no("length"), tail);
    assert.deepEqual(creation({ flags: 0xcd, tail: Buffer.concat([phone.attested(), map(tail)]) }), no("length"), tail);
  }
});

test("the attested data holds exactly the id and the key that were sent", () => {
  for (const algorithm of algorithms) {
    const phone = device(algorithm), other = device(algorithm);
    const creation = (tail: Uint8Array) => checkCreation(phone.create({ challenge, tail }), phone.user, expected);
    const own = Buffer.from(phone.id, "base64url");
    assert.deepEqual(creation(Buffer.concat([phone.attested(), Buffer.from([0])])), no("length"));
    assert.deepEqual(creation(phone.attested().subarray(0, -1)), no("key"));
    assert.deepEqual(creation(phone.attested(Buffer.from("another id 12345"))), no("id"));
    assert.deepEqual(creation(phone.attested(own, own.length + 1)), no("id"));
    assert.deepEqual(creation(phone.attested(own, own.length - 1)), no("id"));
    assert.deepEqual(creation(phone.attested(own, 65_535)), no("id"));
    assert.deepEqual(creation(Buffer.alloc(17)), no("length"));
    assert.deepEqual(creation(other.attested(own)), no("key"));
    // The page names a key that the passkey does not have.
    assert.deepEqual(checkCreation({ ...phone.create({ challenge }), key: other.key }, phone.user, expected), no("key"));
  }
});

test("a weak key, a key of another kind and one with the wrong algorithm are refused", () => {
  const rsa = (modulusLength: number, publicExponent = 65_537) => generateKeyPairSync("rsa", { modulusLength, publicExponent });
  const wrong: [string, Parameters<typeof device>][] = [
    ["RSA 1024", [-257, { keys: rsa(1_024) }]], ["RSA 2040", [-257, { keys: rsa(2_040) }]], ["RSA 4104", [-257, { keys: rsa(4_104) }]],
    ["exponent 3", [-257, { keys: rsa(2_048, 3) }]], ["P-384 as ES256", [-7, { keys: generateKeyPairSync("ec", { namedCurve: "P-384" }) }]],
    ["Ed448 as Ed25519", [-8, { keys: generateKeyPairSync("ed448") }]]
  ];
  for (const [name, options] of wrong) {
    const phone = device(...options);
    assert.deepEqual(checkCreation(phone.create({ challenge }), phone.user, expected), no("key"), name);
    // Also when the row has it already. The signature of RSA 4104 is too long before that.
    assert.deepEqual(checkProof(phone.get({ challenge }), phone.row(), expected), no(name === "RSA 4104" ? "form" : "key"), name);
  }
  for (const [name, options] of [["RSA 2048", [-257]], ["RSA 4096", [-257, { keys: rsa(4_096) }]]] as [string, Parameters<typeof device>][]) {
    const phone = device(...options);
    assert.equal(checkCreation(phone.create({ challenge }), phone.user, expected).ok, true, name);
    assert.equal(checkProof(phone.get({ challenge }), phone.row(), expected).ok, true, name);
  }
  for (const algorithm of algorithms) for (const other of [-7, -8, -257, -35, 0, Number.NaN]) if (other !== algorithm) {
    const phone = device(algorithm);
    assert.deepEqual(checkCreation({ ...phone.create({ challenge }), algorithm: other }, phone.user, expected), no("key"));
    assert.deepEqual(checkProof(phone.get({ challenge }), { ...phone.row(), algorithm: other }, expected), no("key"));
  }
  // A point that is not on the curve, in the right form. The attested key names the same one.
  for (const algorithm of [-7, -8] as const) {
    const phone = device(algorithm), key = Buffer.from(phone.key, "base64url"), cose = Buffer.from(phone.cose);
    if (algorithm === -7) for (const data of [key, cose]) data[data.length - 1]! ^= 1;
    // y = 2 belongs to no point of Ed25519.
    else for (const data of [key, cose]) Buffer.concat([Buffer.from([2]), Buffer.alloc(31)]).copy(data, data.length - 32);
    const tail = Buffer.concat([phone.attested().subarray(0, -cose.length), cose]);
    const created = checkCreation({ ...phone.create({ challenge, tail }), key: b64(key) }, phone.user, expected);
    if (algorithm === -7) assert.deepEqual(created, no("key"));
    // Whatever Node says to the key, no answer counts for it.
    assert.equal(checkProof(phone.get({ challenge }), { ...phone.row(), key: b64(key) }, expected).ok, false);
  }
  const phone = device();
  const spki = Buffer.from(phone.key, "base64url");
  const compressed = Buffer.concat([Buffer.from("3039301306072a8648ce3d020106082a8648ce3d030107032200", "hex"), Buffer.from([2 + (spki.at(-1)! & 1)]), spki.subarray(27, 59)]);
  assert.equal(createPublicKey({ key: compressed, format: "der", type: "spki" }).asymmetricKeyType, "ec", "Node would take it");
  for (const key of [compressed, Buffer.concat([spki, Buffer.from([0])]), spki.subarray(1), Buffer.from("rubbish"), Buffer.alloc(91, 4)]) {
    assert.deepEqual(checkCreation({ ...phone.create({ challenge }), key: b64(key) }, phone.user, expected), no("key"));
  }
  // The same key with a byte behind it, which OpenSSL does not mind.
  for (const algorithm of algorithms) {
    const other = device(algorithm), key = b64(Buffer.concat([Buffer.from(other.key, "base64url"), Buffer.from([0])]));
    assert.deepEqual(checkCreation({ ...other.create({ challenge }), key }, other.user, expected), no("key"), String(algorithm));
    assert.deepEqual(checkProof(other.get({ challenge }), { ...other.row(), key }, expected), no("key"), String(algorithm));
  }
});

test("a signature is taken only in its one form", () => {
  for (const algorithm of algorithms) {
    const phone = device(algorithm), answer = phone.get({ challenge }), signature = Buffer.from(answer.signature, "base64url");
    const other = device(algorithm).get({ challenge });
    for (const wrong of [Buffer.concat([signature, Buffer.from([0])]), Buffer.concat([Buffer.from([0]), signature]), signature.subarray(1), signature.subarray(0, -1),
      Buffer.alloc(signature.length), Buffer.from(other.signature, "base64url"), Buffer.from("rubbish")]) {
      assert.deepEqual(checkProof({ ...answer, signature: b64(wrong) }, phone.row(), expected), no("signature"));
    }
  }
  // The same two numbers of ES256 without their DER form, and with a length in two bytes.
  const phone = device(), answer = phone.get({ challenge }), der = Buffer.from(answer.signature, "base64url");
  const r = der.subarray(4, 4 + der[3]!), s = der.subarray(6 + r.length);
  const plain = Buffer.concat([r, s].map(number => Buffer.concat([Buffer.alloc(32), number]).subarray(-32)));
  for (const wrong of [plain, Buffer.concat([Buffer.from([0x30, 0x81]), der.subarray(1)])]) {
    assert.deepEqual(checkProof({ ...answer, signature: b64(wrong) }, phone.row(), expected), no("signature"));
  }
  // Every ES256 signature has a second one that is as good. Both are taken, since a request
  // counts once and nothing is remembered by its signature.
  const order = BigInt("0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551");
  const second = order - BigInt("0x" + s.toString("hex")), number = (value: bigint) => {
    const data = Buffer.from(value.toString(16).padStart(64, "0"), "hex"), short = data.subarray(data.findIndex(byte => byte !== 0));
    return short[0]! & 0x80 ? Buffer.concat([Buffer.from([0]), short]) : short;
  };
  const body = Buffer.concat([der.subarray(2, 4 + r.length), Buffer.from([2, number(second).length]), number(second)]);
  assert.equal(checkProof({ ...answer, signature: b64(Buffer.concat([Buffer.from([0x30, body.length]), body])) }, phone.row(), expected).ok, true);
});

test("the key and the algorithm of the stored passkey count, and what else an answer names is not read", () => {
  const phone = device(), other = device(-8), answer = other.get({ challenge });
  // Signed by another key that the answer brings along.
  const foreign = { ...answer, id: phone.id, userHandle: phone.user, key: other.key, algorithm: -8, publicKey: other.key, alg: -8 };
  assert.deepEqual(checkProof(foreign, phone.row(), expected), no("signature"));
  assert.equal(checkProof({ ...phone.get({ challenge }), ...{ key: other.key, algorithm: -8 } }, phone.row(), expected).ok, true);
});

test("the row of a new passkey says what the authenticator said about a copy", () => {
  const phone = device();
  for (const [flags, eligible, backedUp] of [[0x45, false, false], [0x4d, true, false], [0x5d, true, true]] as const) {
    const created = checkCreation(phone.create({ challenge, flags }), phone.user, expected);
    assert.ok(created.ok);
    assert.deepEqual([created.passkey.eligible, created.passkey.backedUp], [eligible, backedUp]);
  }
});

test("the passkey is the one of this browser", () => {
  const phone = device(), other = device();
  assert.deepEqual(checkProof({ ...phone.get({ challenge }), id: other.id }, phone.row(), expected), no("id"));
  assert.deepEqual(checkProof(other.get({ challenge }), phone.row(), expected), no("id"));
  assert.deepEqual(checkProof(phone.get({ challenge, user: other.user }), phone.row(), expected), no("user"));
  assert.deepEqual(checkProof(phone.get({ challenge, user: "" }), phone.row(), expected), no("user"));
});

test("the backup state may change, whether it can be backed up may not", () => {
  const phone = device();
  assert.deepEqual(checkProof(phone.get({ challenge, flags: 0x1d }), phone.row(), expected), { ok: true, counter: 8, backedUp: true });
  assert.deepEqual(checkProof(phone.get({ challenge }), { ...phone.row(), backedUp: true }, expected), { ok: true, counter: 9, backedUp: false });
  assert.deepEqual(checkProof(phone.get({ challenge, flags: 0x05 }), phone.row(), expected), no("eligibility"));
  assert.deepEqual(checkProof(phone.get({ challenge }), { ...phone.row(), eligible: false }, expected), no("eligibility"));
});

test("a counter has to rise, and one that is always 0 is none", () => {
  const phone = device();
  const cases: [number, number, boolean][] = [[0, 0, true], [0, 1, true], [7, 8, true], [7, 0xffffffff, true], [7, 7, false], [7, 6, false], [7, 0, false], [0xffffffff, 0, false]];
  for (const [stored, counter, right] of cases) {
    assert.deepEqual(checkProof(phone.get({ challenge, counter }), { ...phone.row(), counter: stored }, expected),
      right ? { ok: true, counter, backedUp: false } : no("counter"), `${stored} ${counter}`);
  }
  // Without a right signature nobody can report a copy.
  assert.deepEqual(checkProof({ ...phone.get({ challenge, counter: 3 }), signature: b64("x") }, phone.row(), expected), no("signature"));
  assert.equal((checkCreation(phone.create({ challenge, counter: 99 }), phone.user, expected) as { passkey: { counter: number } }).passkey.counter, 99);
});

test("each length passes at its bound and not one byte later", () => {
  const at = (most: number) => [Buffer.alloc(most, 7), Buffer.alloc(most + 1, 7)].map(data => bytesOf(b64(data), most)?.length ?? null);
  for (const most of Object.values(answerBytes)) assert.deepEqual(at(most), [most, null]);
  for (const text of ["", "QQ==", "QR", "Q", "Q+", "Q/", "QQ ", " QQ", "QQ\n", undefined, null, 7, ["QQ"]]) assert.equal(bytesOf(text, 9), null, JSON.stringify(text));

  const sized = (size: number) => { const phone = device(-7, { id: Buffer.alloc(size, 3) }); return checkCreation(phone.create({ challenge }), phone.user, expected); };
  assert.equal(sized(1_023).ok, true);
  assert.deepEqual(sized(1_024), no("form"));
  const phone = device();
  const base = phone.client("webauthn.get", { challenge, client: { pad: "" } }).length;
  const padded = (size: number) => checkProof(phone.get({ challenge, client: { pad: "x".repeat(size - base) } }), phone.row(), expected);
  assert.equal(padded(answerBytes.clientData).ok, true);
  assert.deepEqual(padded(answerBytes.clientData + 1), no("form"));
  // A map with one text of bytes that fills the rest: 1 for the map, 1 for the key, 3 for the length.
  const extended = (size: number) => {
    const length = size - 37 - 5, tail = Buffer.concat([Buffer.from([0xa1, 1, 0x59, length >> 8, length & 255]), Buffer.alloc(length)]);
    return checkProof(phone.get({ challenge, flags: 0x8d, tail }), phone.row(), expected);
  };
  assert.equal(extended(answerBytes.authenticatorData).ok, true);
  assert.deepEqual(extended(answerBytes.authenticatorData + 1), no("form"));
  assert.deepEqual(checkProof({ ...phone.get({ challenge }), signature: b64(Buffer.alloc(512)) }, phone.row(), expected), no("signature"));
  assert.deepEqual(checkProof({ ...phone.get({ challenge }), signature: b64(Buffer.alloc(513)) }, phone.row(), expected), no("form"));
  const long = (size: number) => { const user = b64(Buffer.alloc(size, 5)); return checkProof(phone.get({ challenge, user }), { ...phone.row(), user }, expected); };
  assert.equal(long(64).ok, true);
  assert.deepEqual(long(65), no("user"));
});
