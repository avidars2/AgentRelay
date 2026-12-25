// #48, step 3. The envelope between relay and service, the close codes and the limits:
// the document against the code, and the relay's own package. One test runs the compiler.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { sizes } from "../dashboard/src/live/contracts/channel.js";
import {
  closeCodes, encode, lastNumber, linkKinds, purposes, readFromRelay, readFromService, relayLimits, replacedBy,
  replacedReason, serviceCodes, type FromRelay, type FromService
} from "../relay/src/wire.js";

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const sources = (folder: string) => readdirSync(folder, { recursive: true, encoding: "utf8" })
  .filter(file => /\.[cm]?[jt]sx?$/.test(file)).map(file => ({ file: join(folder, file), text: readFileSync(join(folder, file), "utf8") }));
const importsOf = (text: string) => [...text.matchAll(/\bfrom\s*["']([^"']+)["']|\b(?:import|require)\s*\(?\s*["'`]([^"'`]+)["'`]/g)].map(found => (found[1] ?? found[2])!);

test("the document names the kinds, codes and limits of the code", () => {
  const text = readFileSync("docs/ar11/channel.md", "utf8");
  const flowing = text.replaceAll("\n", " ");
  const row = (start: string) => {
    const found = text.split("\n").filter(line => line.startsWith(`| ${start} |`));
    assert.equal(found.length, 1, start);
    return found[0]!;
  };
  const n = (value: number) => value.toLocaleString("en");
  const envelope = text.split("## Between relay and service")[1]!.split("### Close codes")[0]!;
  assert.deepEqual(Object.fromEntries([...envelope.matchAll(/^\| (\d) \| `(\w+)` \|/gm)].map(found => [found[2], Number(found[1])])), linkKinds);
  assert.ok(envelope.includes(`6 to ${n(relayLimits.toService)} from the relay, 6 to ${n(relayLimits.fromService)} from the service`));
  assert.ok(envelope.includes(`0 to ${relayLimits.knocks} times a digest of 32 bytes and one byte: ${purposes.browser} for a browser, ${purposes.enrol} for an enrolment | 1 to ${n(1 + 33 * relayLimits.knocks)} |`));
  assert.ok(envelope.includes(`only while less than ${n(relayLimits.linkAhead)} bytes`));
  assert.ok(envelope.includes(`send \`beat\` every ${n(relayLimits.beatMs)} ms`));
  assert.ok(flowing.includes(`has come from the other for ${n(relayLimits.silenceMs)} ms`));
  assert.equal(lastNumber, 2 ** 32 - 1);

  const codes = [...text.split("### Close codes")[1]!.split("### Limits")[0]!.matchAll(/^\| (\d{4})(?: to (\d{4}))? \|/gm)]
    .flatMap(found => [found[1], found[2]].filter(Boolean).map(Number));
  assert.deepEqual(codes, [...Object.values(closeCodes), closeCodes.otherVersion + 255, serviceCodes.first, serviceCodes.last]);
  assert.ok(flowing.includes(`still open ${n(relayLimits.closeMs)} ms later, or ${n(relayLimits.goodbyeMs)} ms later`));

  for (const [name, value] of [
    ["Rooms in the configuration", `1 to ${relayLimits.rooms}`], ["Digests in one list", `${relayLimits.knocks}`],
    ["Admitted in one room", `${relayLimits.browsers} browsers and ${relayLimits.enrolments} enrolment`],
    ["Admitted for one knock", `${relayLimits.admitted}, for an enrolment ${relayLimits.enrolments}`],
    ["Not yet admitted, for one knock", `${relayLimits.waitingForAdmit}`],
    ["Time until `admit`", `${n(relayLimits.admitMs)} ms. At ${n(relayLimits.admitMs)} it is over`],
    ["New connections of one knock", `${relayLimits.opensAtOnce} at once, and one more for every second`],
    ["Message from a browser", `1 to ${n(relayLimits.fromBrowser)} bytes`],
    ["Rate from one browser", `${2 * relayLimits.messagesPerSecond} messages and ${n(2 * relayLimits.bytesPerSecond)} bytes at once, and ${relayLimits.messagesPerSecond} and ${n(relayLimits.bytesPerSecond)} more for every second`],
    ["Waiting for one browser", `${n(relayLimits.waitingBrowser)} bytes, twice the window`],
    ["Waiting in one room, in both directions", `${n(relayLimits.waitingRoom)} bytes`],
    ["Waiting in the whole relay, in both directions", `${n(relayLimits.waitingRelay)} bytes`],
    ["Waiting for the service, from one browser", `${n(relayLimits.waitingService)} bytes`]
  ] as const) assert.ok(row(name).startsWith(`| ${name} | ${value} |`), name);
  assert.equal(relayLimits.opensPerSecond, 1);
  assert.ok(text.includes(`Each message counts ${relayLimits.messageCost} bytes more than it is long`));

  // What the numbers follow from.
  assert.equal(relayLimits.waitingBrowser, 2 * sizes.windowBytes);
  assert.ok(sizes.windowBytes + sizes.windowFrames * relayLimits.messageCost < relayLimits.waitingBrowser);
  assert.equal(relayLimits.waitingRoom, relayLimits.browsers * relayLimits.waitingBrowser);
  assert.equal(relayLimits.fromBrowser, sizes.browserFrame);
  assert.equal(relayLimits.toBrowser, sizes.serviceFrame);
});

const digest = new Uint8Array(32).fill(0xab);
const fromRelay: [FromRelay, string][] = [
  [{ kind: "open", n: 1, digest }, `0100000001${"ab".repeat(32)}`],
  [{ kind: "data", n: 0x01020304, bytes: Uint8Array.of(9) }, "020102030409"],
  [{ kind: "closed", n: 0xffffffff }, "03ffffffff"],
  [{ kind: "beat" }, "04"]
];
const fromService: [FromService, string][] = [
  [{ kind: "data", n: 2, bytes: Uint8Array.of(8, 9) }, "02000000020809"],
  [{ kind: "beat" }, "04"],
  [{ kind: "admit", n: 3 }, "0500000003"],
  [{ kind: "close", n: 4, code: 1000 }, "060000000403e8"],
  [{ kind: "close", n: 4, code: 4500 }, "06000000041194"],
  [{ kind: "close", n: 4, code: 4599 }, "060000000411f7"],
  [{ kind: "knocks", entries: [] }, "07"],
  [{ kind: "knocks", entries: [{ digest, purpose: "browser" }, { digest: new Uint8Array(32), purpose: "enrol" }] },
    `07${"ab".repeat(32)}00${"00".repeat(32)}01`]
];

test("each message of the envelope has the bytes of the document, and nothing else is read", () => {
  // Read from the middle of a larger buffer, as a WebSocket gives it.
  const within = (text: string) => Buffer.concat([Buffer.from("0505", "hex"), Buffer.from(text, "hex"), Buffer.from("05", "hex")]).subarray(2, 2 + text.length / 2);
  for (const [item, bytes] of fromRelay) {
    assert.equal(hex(encode(item)), bytes);
    assert.deepEqual(plain(readFromRelay(within(bytes))), plain(item));
  }
  for (const [item, bytes] of fromService) {
    assert.equal(hex(encode(item)), bytes);
    assert.deepEqual(plain(readFromService(within(bytes))), plain(item));
  }
  const one = `${"ab".repeat(32)}00`;
  for (const bad of ["", "00", "01", "02", "0200000001", "020000000009", "0300000001", "0400", "0400000001", `0100000001${"ab".repeat(32)}`, "05", "050000000100", "05000000",
    "0500000000", "0600000001", "06000000010003e8", "0600000001e8", "060000000103e9", "06000000011193", "060000000111f8", "060000000003e8", "0600000001ffff",
    "0700", `07${one}00`, `07${one.slice(2)}`, `07${"ab".repeat(32)}02`, `07${one}${one}`, `07${one}${"ab".repeat(32)}01`, "0800000001", "ff"]) {
    assert.equal(readFromService(Buffer.from(bad, "hex")), null, bad);
  }
  for (const bad of ["", "00", "0400", "0100000001", `0100000001${"ab".repeat(31)}`, `0100000001${"ab".repeat(33)}`, `0100000000${"ab".repeat(32)}`, "0200000001",
    "020000000009", "030000000100", "03000000", "0500000001", "060000000103e8", "07", "0800000001"]) {
    assert.equal(readFromRelay(Buffer.from(bad, "hex")), null, bad);
  }
  const data = (size: number) => encode({ kind: "data", n: 1, bytes: new Uint8Array(size) });
  assert.ok(readFromRelay(data(33_813)));
  assert.equal(readFromRelay(data(33_814)), null);
  assert.ok(readFromService(data(65_535)));
  assert.equal(readFromService(data(65_536)), null);
  const list = (count: number) => encode({ kind: "knocks", entries: Array.from({ length: count }, (_, i) => ({ digest: new Uint8Array(32).fill(i), purpose: "browser" as const })) });
  assert.ok(readFromService(list(64)));
  assert.equal(readFromService(list(65)), null);

  const process = new Uint8Array(16).fill(0xfe);
  assert.equal(replacedReason(process).length, 22);
  assert.deepEqual(replacedBy(replacedReason(process)), process);
  for (const bad of ["", "a", `${replacedReason(process)}=`, replacedReason(process).slice(0, -1), `${replacedReason(process).slice(0, -1)}h`]) assert.equal(replacedBy(bad), null, bad);
});
const plain = (item: unknown) => JSON.parse(JSON.stringify(item, (_, value) => value instanceof Uint8Array ? hex(value) : value?.type === "Buffer" ? hex(Buffer.from(value.data)) : value)) as unknown;

test("the relay takes in one file from outside, asks nobody for time or chance, and the product does not use it", () => {
  const shared = "../../dashboard/src/live/contracts/channel.js";
  const outside = new Set<string>();
  const files = sources(join("relay", "src"));
  assert.deepEqual(files.map(({ file }) => file).sort(), ["claim.ts", "index.ts", "rooms.ts", "wire.ts"].map(file => join("relay", "src", file)));
  for (const { file, text } of files) {
    for (const name of importsOf(text)) {
      if (!/^\.\/[a-z]+\.js$/.test(name)) outside.add(name);
    }
    // Everything of that kind comes in through the options.
    assert.doesNotMatch(text.replace(/^\s*\/\/.*$/gm, ""), /\bDate\b|\bperformance\b|\bset(Timeout|Interval|Immediate)\b|\bconsole\b|\brandomBytes\b|\bprocess\.(env|std|hrtime|on)|\bimport\(/, file);
  }
  assert.deepEqual([...outside].sort(), [shared, "node:crypto"]);
  assert.deepEqual(importsOf(readFileSync("dashboard/src/live/contracts/channel.ts", "utf8")), []);
  const manifest = JSON.parse(readFileSync("relay/package.json", "utf8")) as Record<string, unknown>;
  assert.equal(manifest.private, true);
  for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) assert.equal(manifest[field], undefined);
  for (const { file, text } of [...sources("src"), ...sources(join("dashboard", "src"))]) {
    assert.ok(!importsOf(text).some(name => /(^|\/)relay\/src\/|agentrelay-relay/.test(name)), file);
  }
});

test("the relay's own package builds and runs without the repository", async () => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "agentrelay-relay-")));
  try {
    const compiler = createRequire(import.meta.url).resolve("typescript/lib/tsc.js");
    execFileSync(process.execPath, [compiler, "-p", "relay", "--outDir", join(folder, "dist")], { stdio: "pipe" });
    copyFileSync(join("relay", "package.json"), join(folder, "package.json"));
    const { main } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as { main: string };
    const built = await import(pathToFileURL(join(folder, main)).href) as { createRelayCore: unknown };
    assert.equal(typeof built.createRelayCore, "function");
    const files = readdirSync(join(folder, "dist"), { recursive: true, encoding: "utf8" }).filter(file => file.endsWith(".js"));
    assert.deepEqual(files.filter(file => !file.startsWith("relay")), [join("dashboard", "src", "live", "contracts", "channel.js")]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
