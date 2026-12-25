// #48, step 3. The envelope between relay and service, the close codes and the limits:
// the document against the code, and what the relay's files may use. No program is started.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import ts from "typescript";
import { sizes } from "../dashboard/src/live/contracts/channel.js";
import {
  closeCodes, encode, lastNumber, linkKinds, purposes, readFromRelay, readFromService, relayLimits, replacedBy,
  replacedReason, serviceCodes, type FromRelay, type FromService
} from "../relay/src/wire.js";

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const sources = (folder: string) => readdirSync(folder, { recursive: true, encoding: "utf8" })
  .filter(file => /\.[cm]?[jt]sx?$/.test(file)).map(file => ({ file: join(folder, file), text: readFileSync(join(folder, file), "utf8") }));
// Read by the compiler's own parser, so that neither a space nor a comment hides anything.
const parsed = (text: string) => ts.createSourceFile("file.ts", text, ts.ScriptTarget.Latest, true);
function importsOf(text: string): string[] {
  const found: string[] = [];
  const look = (node: ts.Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) found.push((node.moduleSpecifier as ts.StringLiteral).text);
    if (ts.isImportTypeNode(node)) found.push(node.argument.getText().slice(1, -1));
    if (ts.isExternalModuleReference(node)) found.push(node.expression.getText().slice(1, -1));
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText() === "require")) found.push(node.arguments[0]?.getText().slice(1, -1) ?? "");
    ts.forEachChild(node, look);
  };
  look(parsed(text));
  return found;
}
// Names of the surroundings that the relay's files may use. Every other free name is a fault, so
// a new way to load code, to ask for the time or to reach the network does not need to be known.
const surroundings = new Set(["Array", "BigInt", "Buffer", "DataView", "Error", "Infinity", "Map", "Math", "Number", "Object", "Set", "URL", "Uint8Array", "undefined"]);
function forbiddenIn(text: string, more: readonly string[] = []): string[] {
  const file = parsed(text);
  const known = new Set<string>([...surroundings, ...more]);
  const names: string[] = [];
  const bad: string[] = [];
  const bind = (name: ts.Node) => {
    if (ts.isIdentifier(name)) known.add(name.text);
    else ts.forEachChild(name, child => { if (ts.isBindingElement(child)) bind(child.name); });
  };
  const look = (node: ts.Node) => {
    if (ts.isTypeNode(node) || ts.isTypeParameterDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) return;
    if (ts.isImportDeclaration(node)) {
      const names = node.importClause?.namedBindings;
      if (names && ts.isNamedImports(names)) for (const item of names.elements) known.add(item.name.text);
      else bad.push(node.getText());
      return;
    }
    if (ts.isImportEqualsDeclaration(node) || ts.isMetaProperty(node) || node.kind === ts.SyntaxKind.ImportKeyword) bad.push(node.getText());
    if (ts.isExportDeclaration(node)) return;
    if (ts.isVariableDeclaration(node) || ts.isParameter(node)) bind(node.name);
    if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name) bind(node.name);
    // What hangs on a value leads from there to the constructor of all functions.
    if (ts.isPropertyAccessExpression(node) && (["constructor", "__proto__"].includes(node.name.text) || node.getText() === "Math.random")) bad.push(node.getText());
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) bad.push(node.getText());
    if (ts.isIdentifier(node)) {
      const { parent } = node;
      const label = (ts.isPropertyAccessExpression(parent) && parent.name === node) || (ts.isPropertyAssignment(parent) && parent.name === node)
        || (ts.isBindingElement(parent) && parent.propertyName === node) || (ts.isMethodDeclaration(parent) && parent.name === node)
        || ((ts.isGetAccessorDeclaration(parent) || ts.isPropertyDeclaration(parent)) && parent.name === node);
      if (!label) names.push(node.text);
    }
    ts.forEachChild(node, look);
  };
  look(file);
  return [...bad, ...names.filter(name => !known.has(name))];
}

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
    ["Offered names of an upgrade", `${relayLimits.offered} characters together`],
    ["Right claims for one room", `${relayLimits.claimsAtOnce} at once, and one more for every ${1 / relayLimits.claimsPerSecond} seconds`],
    ["Before `admit`, from one browser", `${relayLimits.earlyMessages} messages of at most ${relayLimits.earlyBytes} bytes`],
    ["Open connections of browsers in one room", `${relayLimits.connections}, with those that are ending or have another version`],
    ["New connections of one knock", `${relayLimits.opensAtOnce} at once, and one more for every second`],
    ["Message from an admitted browser", `1 to ${n(relayLimits.fromBrowser)} bytes`],
    ["Rate from one admitted browser", `${2 * relayLimits.messagesPerSecond} messages and ${n(2 * relayLimits.bytesPerSecond)} bytes at once, and ${relayLimits.messagesPerSecond} and ${n(relayLimits.bytesPerSecond)} more for every second`],
    ["Waiting for one browser", `${n(relayLimits.waitingBrowser)} bytes, twice the window`],
    ["Waiting in one room, in both directions", `${n(relayLimits.waitingRoom)} bytes`],
    ["Waiting in the whole relay, in both directions", `${n(relayLimits.waitingRelay)} bytes`],
    ["Waiting for the service, from one browser", `${n(relayLimits.waitingService)} bytes`],
    ["The same, with what was read already", `${n(relayLimits.waitingServiceMost)} bytes`]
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

// The core is given time, chance, timers and sockets through its options. The app around it brings
// them, and each of its files may use only what stands here.
const core = ["claim.ts", "core.ts", "rooms.ts", "socket.ts", "wire.ts"];
const app: Record<string, { modules: string[]; names: string[] }> = {
  "config.ts": { modules: ["node:net"], names: ["Boolean"] },
  "index.ts": { modules: [], names: [] },
  "limits.ts": { modules: [], names: [] },
  "main.ts": { modules: [], names: ["JSON", "process"] },
  "page.ts": { modules: ["node:fs", "node:path"], names: [] },
  "prepare.ts": { modules: ["node:fs", "node:path"], names: ["process"] },
  "server.ts": { modules: ["node:crypto", "node:http", "node:net", "node:perf_hooks"], names: ["Promise", "WeakSet", "clearTimeout", "setTimeout"] },
  "websocket.ts": { modules: ["node:http", "node:net", "ws"], names: ["clearTimeout", "queueMicrotask", "setTimeout"] }
};

test("the relay takes in one file from outside, each of its files uses only what it may, and the product uses only its messages", () => {
  const shared = "../../dashboard/src/live/contracts/channel.js";
  const files = sources(join("relay", "src"));
  assert.deepEqual(files.map(({ file }) => file).sort(), [...core, ...Object.keys(app)].sort().map(file => join("relay", "src", file)));
  for (const { file, text } of files) {
    const { modules, names } = app[basename(file)] ?? { modules: ["node:crypto"], names: [] };
    for (const name of importsOf(text)) {
      if (/^\.\/[a-z]+\.js$/.test(name)) assert.ok(!core.includes(basename(file)) || core.includes(name.slice(2).replace(".js", ".ts")), `${file} ${name}`);
      else assert.ok(name === shared || modules.includes(name), `${file} ${name}`);
    }
    assert.deepEqual(forbiddenIn(text, names), [], file);
  }
  assert.deepEqual(importsOf(readFileSync("dashboard/src/live/contracts/channel.ts", "utf8")), []);
  const manifest = JSON.parse(readFileSync("relay/package.json", "utf8")) as Record<string, unknown>;
  assert.equal(manifest.private, true);
  // Nothing that npm runs by itself when it installs, packs or publishes.
  assert.deepEqual(manifest.scripts, { build: "tsc", typecheck: "tsc --noEmit" });
  const root = JSON.parse(readFileSync("package.json", "utf8")) as { dependencies: Record<string, string> };
  assert.deepEqual(manifest.dependencies, { ws: root.dependencies.ws });
  type Lock = { packages: Record<string, { version: string; resolved: string; integrity: string; hasInstallScript?: boolean }> };
  const [own, whole] = ["relay/package-lock.json", "package-lock.json"].map(file => JSON.parse(readFileSync(file, "utf8")) as Lock);
  assert.deepEqual(Object.keys(own!.packages), ["", "node_modules/ws"]);
  for (const field of ["version", "resolved", "integrity", "hasInstallScript"] as const) assert.equal(own!.packages["node_modules/ws"]![field], whole!.packages["node_modules/ws"]![field]);
  for (const field of ["devDependencies", "peerDependencies", "optionalDependencies", "bundleDependencies", "bin", "gypfile", "imports"]) assert.equal(manifest[field], undefined);
  for (const { file, text } of [...sources("src"), ...sources(join("dashboard", "src"))]) {
    const used = importsOf(text).filter(name => /(^|\/)relay\/src\/|agentrelay-relay/.test(name));
    // The two files of the link read and write the relay's messages. Nothing else of it is used.
    const link = ["index.ts", "link.ts"].map(name => join("src", "dashboard", "remote", name)).includes(file);
    assert.deepEqual([...new Set(used)], link ? ["../../../relay/src/wire.js"] : [], file);
  }
});

test("the look at the relay's files finds each way out of them", () => {
  const outside = "../../src/store.js";
  for (const text of [`import { a } from "${outside}";`, `import "${outside}";`, `export * from "${outside}";`, `export { a } from "${outside}";`,
    `import type { a } from "${outside}";`, `import { a } from/* */"${outside}";`, `type A = import("${outside}").A;`, `const a = import("${outside}");`,
    `const a = import /* */ ("${outside}");`, `import a = require("${outside}");`, `const a = require("${outside}");`]) {
    assert.ok(importsOf(text).includes(outside), text);
  }
  for (const text of ["const name = \"a\"; const a = import(name);", "const name = \"a\"; const a = import (name);", "const name = \"a\"; const a = import/* */(name);",
    "const a = process.getBuiltinModule(\"fs\");", "const { getBuiltinModule } = process;", "const name = \"a\"; const a = require(name);", "const a = globalThis;",
    "import * as all from \"node:crypto\";", "import all from \"node:crypto\";", "const a = Math.random();", "const a = fetch(\"x\");", "const a = Date.now();", "const a = performance.now();",
    "setTimeout(() => {}, 1);", "queueMicrotask(() => {});", "console.log(1);", "const a = eval(\"1\");", "const a = new Function(\"1\");", "const a = (() => {}).constructor(\"1\");",
    "const a = (() => {})[\"constructor\"](\"1\");", "const a = import.meta.url;", "const a = new WebSocket(\"x\");", "const a = module;"]) {
    assert.notDeepEqual(forbiddenIn(text), [], text);
  }
  assert.deepEqual(forbiddenIn("import { a } from \"node:crypto\"; const b = (c: number) => ({ process: a(c), d: Math.max(b.length, 1) });"), []);
});
