// The rules for the received folder that need no disk.
import assert from "node:assert/strict";
import { test } from "node:test";
import { asReceived, foldName, isNoticed, noticed, receivedLimits, receivedRefusals, receivedStates, receivedTold, stateOfRefusal } from "../dashboard/src/shared/received.js";
import { transferLimits, transferRefusals, type TransferRow } from "../dashboard/src/shared/transfer.js";
import { byParts } from "../src/dashboard/transfer/contract.js";
import { badName, sameName } from "../src/dashboard/transfer/names.js";
import { cloudMark, downloadsOf, downloadsScript, finishedName, inCloud, isPartId, projectMark, standardPlace, systemFile, tooLong } from "../src/dashboard/transfer/place.js";
import { loose } from "../src/dashboard/transfer/places.js";
import { badOffer } from "../src/dashboard/transfer/received-list.js";
import { writeMarks } from "../src/dashboard/transfer/reader.js";

test("the default place is only worked out", async () => {
  const never = () => assert.fail("Only Windows is asked");
  assert.equal(standardPlace((await downloadsOf("darwin", "/Users/me", never))!, "darwin"), "/Users/me/Downloads/AgentRelay");
  const asked: string[] = [];
  const windows = (said: string | null) => downloadsOf("win32", "C:\\Users\\me", async script => { asked.push(script); return said; });
  assert.equal(standardPlace((await windows("E:\\Moved\r\n"))!, "win32"), "E:\\Moved\\AgentRelay");
  // Never a guess, and never a network path.
  for (const said of [null, "", "\\\\server\\home\\Downloads", "Downloads"]) assert.equal(await windows(said), null);
  assert.ok(asked.every(script => script === downloadsScript) && !downloadsScript.includes('"'));
});

test("the folder of a finished transfer has its number and a short name", () => {
  assert.equal(finishedName(12, "Rock.uasset", "file", 0), "0012 Rock");
  assert.equal(finishedName(13, "Rock.uasset", "file", 2), "0013 Rock and 2 more");
  assert.equal(finishedName(12345, "Rock v1.2", "folder", 0), "12345 Rock v1.2");
  assert.equal(finishedName(1, ".gitignore", "file", 0), "0001 gitignore");
  assert.equal(finishedName(1, "a. .b", "file", 0), "0001 a");
  assert.equal(finishedName(1, "...x", "folder", 0), "0001 x");
  assert.equal(finishedName(1, "x".repeat(59) + "\u{1F600}y", "folder", 99), `0001 ${"x".repeat(59)} and 99 more`);
  assert.equal(badName([finishedName(1, "\u{1F600}".repeat(120), "folder", 0)]), false);
  assert.throws(() => finishedName(1, "a/b", "folder", 0));
});

test("only an id of our form names a part", () => {
  assert.equal(isPartId("3f2b8c1e-7a54-4d0b-9c39-0f6a5b1d2e3f"), true);
  for (const name of ["3F2B8C1E-7A54-4D0B-9C39-0F6A5B1D2E3F", "3f2b8c1e-7a54-1d0b-9c39-0f6a5b1d2e3f", "../3f2b8c1e-7a54-4d0b-9c39-0f6a5b1d2e3f", "notes", ""]) assert.equal(isPartId(name), false, name);
});

test("projects and cloud folders are known by names", () => {
  for (const name of [".GIT", "Agents.md"]) assert.equal(projectMark(name), true, name);
  for (const name of [".github", "readme.md"]) assert.equal(projectMark(name), false, name);
  for (const name of [".dropbox", ".sync_0a1b.db", ".nextcloudsync.log"]) assert.equal(cloudMark(name), true, name);
  assert.equal(cloudMark("dropbox.txt"), false);
  const mac = { system: "darwin" as const, home: "/Users/me", homes: ["/Users"], closed: [] }, windows = { system: "win32" as const, home: "C:\\Users\\me", homes: ["C:\\Users"], closed: [] };
  for (const path of ["/Users/me/Documents/x", "/Users/me/desktop/x", "/Volumes/D/Dropbox/x"]) assert.equal(inCloud(path, mac), true, path);
  assert.equal(inCloud("/Users/me/Downloads/AgentRelay", mac), false);
  assert.equal(inCloud("D:\\OneDrive - Made Up\\AgentRelay", windows), true);
  assert.equal(inCloud("D:\\AgentRelay", windows), false);
});

test("names that clients or the system pick up are told, at most twenty", () => {
  for (const name of ["AGENTS.md", "claude.MD", "GEMINI.md", ".mcp.json", ".vscode", ".claude", ".cursor", ".envrc", "desktop.ini", "a.lnk", "a.url", "a.scf", "a.library-ms", "a.COMMAND", "autorun.inf", "AGENT\u017f.md", "a.inetloc", "a.webloc", "A.terminal"]) assert.equal(isNoticed(name), true, name);
  for (const name of ["Rock.uasset", "agents.txt", "lnk"]) assert.equal(isNoticed(name), false, name);
  assert.deepEqual(noticed([["src"], ["src", ".vscode"], ["src", ".vscode", "a.json"], ["src", ".vscode", "AGENTS.md"], ["b"]].map(parts => ({ parts }))), { names: [["src", ".vscode"]], more: 0 });
  const many = noticed(Array.from({ length: 25 }, (_, at) => ({ parts: [`${at}.lnk`] })));
  assert.deepEqual([many.names.length, many.more], [receivedLimits.noticed, 5]);
});

test("each refusal has a state, and what the other computer is told never holds a reason of this one", () => {
  const told = new Set(receivedStates.map(state => receivedTold(state)));
  assert.deepEqual([...told], [null, "That computer does not take files from this one.", "That computer cannot write to its received folder yet.", "That computer cannot write to its received folder.", "That computer has too little space."]);
  assert.equal(receivedTold("space", { needed: 10e9, reserve: 20e9, missing: 4e9 }), "10 GB and a reserve of 20 GB are needed. 4 GB are missing.");
  assert.deepEqual((["off", "slow", "missing", "space", "denied", "link", "failed"] as const).map(stateOfRefusal), ["off", "waiting", "missing", "space", "blocked", "blocked", "blocked"]);
  // Whatever the reading side says has words of this side.
  for (const code of Object.keys(transferRefusals)) assert.ok(asReceived(code) in receivedRefusals, code);
  assert.deepEqual(["other_device", "away", "toString", "constructor"].map(asReceived), ["changed", "slow", "failed", "failed"]);
});

test("the child is given one folder to write in, and no path that could mean more", () => {
  assert.deepEqual(writeMarks("/a/Agent, Relay", "darwin"), ["--allow-fs-write=/a/Agent, Relay", "--allow-fs-write=/a/Agent, Relay/*"]);
  assert.deepEqual(writeMarks("D:\\AgentRelay", "win32"), ["--allow-fs-write=D:\\AgentRelay", "--allow-fs-write=D:\\AgentRelay\\*"]);
  for (const bad of ["/a*b", "a", "/a/../b"]) assert.throws(() => writeMarks(bad, "darwin"), bad);
});

test("the page folds a name as the service does", () => {
  for (const name of ["AGENT\u017f.md", "Caf\u00e9", "CAFE\u0301", "\u00df\u1e9e", "\u0130\u0131", "\u03a3\u03c3\u03c2"]) assert.equal(foldName(name), loose(name), name);
});

const places = { system: "darwin" as const, home: "/Users/me", homes: ["/Users"], closed: [] };
const list = (rows: TransferRow[]) => badOffer({ machine: "studio", transfer: "3f2b8c1e-7a54-4d0b-9c39-0f6a5b1d2e3f", kind: "folder", first: "x", rows }, places);

test("a long and deep list is checked in a moment", () => {
  const way = Array.from({ length: 61 }, (_, at) => `folder ${at}`), rows: TransferRow[] = way.map((_, at) => ({ kind: "folder", parts: way.slice(0, at + 1) }));
  for (let at = 0; rows.length < 19_900; at++) rows.push({ kind: "file", parts: [...way, `f${String(at).padStart(5, "0")}`], bytes: 1 });
  assert.ok(rows.length <= transferLimits.entries);
  // The best of three, so a busy computer does not fail it. The check before this one took more than four seconds.
  const times = [1, 2, 3].map(() => { const began = performance.now(); assert.equal(list(rows), false); return performance.now() - began; });
  assert.ok(Math.min(...times) < 1_000, times.join());
  // And the last row still counts.
  assert.equal(list([...rows.slice(0, -1), { kind: "file", parts: [...way, "F00000"], bytes: 1 }]), true);
});

test("the quick check of a list says the same as the slow one", () => {
  // Always the same made-up lists.
  let seed = 7;
  const next = (below: number) => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor(seed / 65_536) % below; };
  const letters = ["a", "A", "s", "\u017f", "\u00e9", "e\u0301", "b"], said = { true: 0, false: 0 };
  for (let round = 0; round < 3_000; round++) {
    const rows: TransferRow[] = Array.from({ length: 1 + next(5) }, () => {
      const parts = Array.from({ length: 1 + next(3) }, () => letters[next(letters.length)]!);
      return next(3) ? { kind: "folder", parts } : { kind: "file", parts, bytes: 1 };
    });
    // Mostly with the folders that a list needs, and sorted.
    if (next(4)) for (const { parts } of [...rows]) for (let end = 1; end < parts.length; end++) {
      const above = parts.slice(0, end);
      if (!rows.some(row => JSON.stringify(row.parts) === JSON.stringify(above))) rows.push({ kind: "folder", parts: above });
    }
    if (next(8)) rows.sort(byParts);
    const folders = new Set(rows.filter(({ kind }) => kind === "folder").map(({ parts }) => JSON.stringify(parts)));
    const slow = sameName(rows) !== null || rows.some((row, at) => at > 0 && byParts(rows[at - 1]!, row) > 0) || rows.some(({ parts }) => parts.length > 1 && !folders.has(JSON.stringify(parts.slice(0, -1))));
    assert.equal(list(rows), slow, JSON.stringify(rows));
    said[slow ? "true" : "false"]++;
  }
  assert.ok(said.true > 300 && said.false > 300, JSON.stringify(said));
});

test("the longest path is counted with the place and the longer of both names", () => {
  const rows = (length: number): TransferRow[] => [{ kind: "file", parts: ["d".repeat(length)], bytes: 1 }];
  // 10 and 5 letters and two separators.
  assert.deepEqual([1_006, 1_007].map(length => tooLong("/234567890", ["12345", "1"], rows(length), "darwin")), [false, true]);
  assert.deepEqual([242, 243].map(length => tooLong("D:\\4567890", ["1", "12345"], rows(length), "win32")), [false, true]);
  assert.equal(tooLong("/234567890", ["1"], [{ kind: "file", parts: ["\u00e9".repeat(506)], bytes: 1 }], "darwin"), true);
});

test("the files that a system makes for itself are an exact list for each system", () => {
  const inList = (name: string) => name === "a";
  const names = [".DS_Store", "._a", "Thumbs.db", "desktop.ini", ".ds_store", "._b", "._", "Icon\r", "thumbs.db", "Desktop.ini", "a"];
  for (const [system, its] of [["darwin", [".DS_Store", "._a"]], ["win32", ["Thumbs.db", "desktop.ini"]], ["linux", []]] as const) {
    assert.deepEqual(names.filter(name => systemFile(name, inList, system)), its, system);
  }
});

test("a list with a row in another form is refused and never throws", () => {
  const good = { kind: "file", parts: ["a"], bytes: 1 };
  const check = (rows: unknown) => list(rows as TransferRow[]);
  assert.equal(check([good]), false);
  for (const row of [null, undefined, 1, "a", [], {}, { kind: "file", bytes: 1 }, { ...good, parts: null }, { ...good, parts: "a" }, { ...good, parts: [] }, { ...good, parts: [1] }, { ...good, parts: [null] },
    { ...good, more: 1 }, { ...good, kind: "link" }, { ...good, bytes: "1" }, { ...good, bytes: -1 }, { ...good, bytes: 1.5 }, { kind: "file", parts: ["a"] }, { kind: "folder", parts: ["a"], bytes: 1 }, { kind: "folder", parts: ["a"], bytes: undefined }]) {
    assert.equal(check([row]), true, JSON.stringify(row));
    assert.equal(check([row, good]), true, JSON.stringify(row));
  }
  for (const rows of [null, undefined, {}, "a", 1]) assert.equal(check(rows), true);
  const offered = { machine: "studio", transfer: "3f2b8c1e-7a54-4d0b-9c39-0f6a5b1d2e3f", kind: "folder", first: "x", rows: [] };
  assert.equal(badOffer(offered as never, places), false);
  for (const more of [{ machine: null }, { machine: 1 }, { transfer: null }, { kind: "both" }, { kind: null }, { first: null }, { first: 1 }]) assert.equal(badOffer({ ...offered, ...more } as never, places), true, JSON.stringify(more));
});
