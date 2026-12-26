// The rules of a transfer that need no disk, for macOS and for Windows. The rules of
// Windows run here on any system. That says nothing about a real Windows computer.
import assert from "node:assert/strict";
import { test } from "node:test";
import { win32 } from "node:path";
import { endedTransfer, transferLimits, transferRefusals, transferStates, type TransferRefusalCode } from "../dashboard/src/shared/transfer.js";
import { askShape, byParts, holdsGit, leftDigest, leftPartShape, leftParts, listDigest, listPartShape, listParts, printFrom, printText, refusal, rowShape, sentRows, transferPrint, type Fingerprint, type Seen, type SeenRow } from "../src/dashboard/transfer/contract.js";
import { namedRows, standing } from "../src/dashboard/transfer/decide.js";
import { badName, leftOut, sameName } from "../src/dashboard/transfer/names.js";
import { badPath, closedPlaces, holds, isClosed, isLink, tooWide, type System } from "../src/dashboard/transfer/places.js";
import { localMounts } from "../src/dashboard/transfer/reader.js";
import { inName } from "../src/dashboard/transfer/secrets.js";

const both: System[] = ["darwin", "win32"];
const full = (system: System, rest: string) => system === "win32" ? `C:\\${rest.replaceAll("/", "\\")}` : `/${rest}`;
const half = "\ud83d";

test("a path that is not full, plain and short is refused as text on both systems", () => {
  for (const system of both) {
    for (const good of ["work/rock.uasset", "work/a b/Ü.txt", "work/", "a.b/c..d/...e", ""]) assert.equal(badPath(full(system, good), system), false, `${system} ${good}`);
    for (const bad of ["work/../keys", "work/..", "../work", "work/./rock", ".", "work//rock", "work/a\0b", "work/a\nb", "work/\u0085", `work/${half}`,
      "x".repeat(transferLimits.pathLength), "a/".repeat(transferLimits.pathParts) + "b"]) assert.equal(badPath(full(system, bad), system), true, `${system} ${JSON.stringify(bad.slice(0, 30))}`);
    for (const bad of ["", "work/rock", "./rock", "~/rock", "../rock"]) assert.equal(badPath(bad, system), true, `${system} ${bad}`);
    assert.equal(badPath(full(system, "a/".repeat(transferLimits.pathParts - 1) + "b"), system), false);
  }
});

test("on Windows only a drive letter with a colon and a separator starts a path", () => {
  for (const bad of ["C:rock", "C:", "\\rock", "/rock", "\\\\server\\share\\rock", "//server/share/rock", "\\\\?\\C:\\rock", "\\\\.\\C:\\rock", "\\??\\C:\\rock",
    "C:\\\\server\\rock"]) assert.equal(badPath(bad, "win32"), true, bad);
  // The check of Node lets these through, so it is none.
  for (const path of ["\\rock", "\\\\?\\C:\\rock", "\\\\server\\share"]) assert.equal(win32.isAbsolute(path), true);
  for (const good of ["C:\\work\\rock", "c:/work/rock", "D:\\"]) assert.equal(badPath(good, "win32"), false, good);
});

test("on Windows a stream, an ending that is dropped and a device name are refused", () => {
  for (const part of ["rock.txt:hidden", "rock.txt::$DATA", "work:x\\rock", "rock.txt.", "rock.txt ", "work.\\rock", "work \\rock", "what?", "a*", "a<b", "a|b", "a\"b",
    "NUL", "nul.txt", "Con", "CON .txt", "aux.tar.gz", "prn", "COM0", "com9.log", "LPT1", "COM¹", "lpt³.txt", "conin$", "CONOUT$", "NUL\\rock"]) {
    assert.equal(badPath(`C:\\work\\${part}`, "win32"), true, part);
  }
  for (const part of ["console", "nullable.txt", "com10", "company", "lpt", "rock.con"]) assert.equal(badPath(`C:\\work\\${part}`, "win32"), false, part);
});

test("on macOS the special ways into the file system are refused", () => {
  for (const bad of ["/.vol/1/2", "/.VOL/1/2", "/.nofollow/x", "/.resolve/1/x", "/dev/fd/3", "/DEV/null", "/net/host", "/Network/Servers", "/work/rock/..namedfork/rsrc", "/work/rock/..NamedFork/rsrc"]) {
    assert.equal(badPath(bad, "darwin"), true, bad);
  }
  assert.equal(badPath("/work/dev/net/.vol", "darwin"), false);
});

const own = ["/data/relay", "/srv/checkout"];
const mac = closedPlaces({ system: "darwin", home: "/Users/me", env: { CODEX_HOME: "/work/codex", CLAUDE_CONFIG_DIR: "relative" }, own });
const windows = closedPlaces({ system: "win32", home: "C:\\Users\\me", env: { SystemRoot: "E:\\Win", ProgramData: "C:\\ProgramData", CODEX_HOME: "D:\\codex" }, own: ["D:\\checkout"] });

test("the closed places are closed in each spelling, with all that is in them", () => {
  for (const path of ["/Users/me/.ssh", "/Users/me/.ssh/id", "/Users/me/.netrc", "/Users/me/.anything/x", "/users/ME/.SSH/id", "/Users/me/.\u017fsh", "/work/.ssh/id", "/work/.Git", "/work/tree/.git", "/work/.gnupg/x",
    "/work/.aws/x", "/Volumes/Stick/.Trashes/x", "/Users/me/Library/x", "/Users/me/library", "/Users/other/x", "/Users/other", "/USERS/Other/x", "/Users/Shared/x", "/System/x", "/Library/x", "/Applications/x", "/usr/x", "/bin/x",
    "/sbin/x", "/opt/x", "/etc/x", "/private/tmp/x", "/dev/x", "/System/Volumes/Data/Users/me/x", "/data/relay/x", "/DATA/Relay", "/srv/checkout", "/work/codex/auth"]) assert.equal(isClosed(path, mac), true, path);
  for (const path of ["/Users/me/work/x", "/Users/me/work/.config/x", "/Users/me/ssh", "/Users/me/work/.gitignore", "/data/relays", "/data", "/Users", "/Users/me", "/Volumes/Stick/x", "/relative/x"]) {
    assert.equal(isClosed(path, mac), false, path);
  }
  for (const path of ["C:\\Users\\me\\.ssh\\id", "c:/users/ME/.gitconfig", "D:\\work\\.GIT", "C:\\Users\\me\\AppData\\x", "C:\\Users\\other\\x", "C:\\Windows\\x", "D:\\windows\\x", "C:\\Program Files\\x", "C:\\Program Files (x86)\\x",
    "C:\\ProgramData\\x", "D:\\$Recycle.Bin\\x", "D:\\System Volume Information", "E:\\WIN\\x", "D:\\codex\\x", "D:\\Checkout\\src"]) assert.equal(isClosed(path, windows), true, path);
  for (const path of ["C:\\Users\\me\\work\\x", "D:\\work\\windows\\x", "D:\\checkouts"]) assert.equal(isClosed(path, windows), false, path);
});

test("the places of keys are a short list, with the folders that the clients were given", () => {
  const { keys } = closedPlaces({ system: "darwin", home: "/Users/me", env: { CODEX_HOME: "/work/codex", GEMINI_CLI_HOME: "/work/gemini", CLAUDE_CONFIG_DIR: "/work/claude" }, own, data: ["/data/relay"] });
  for (const path of ["/Users/me/.ssh", "/Users/me/.gnupg", "/Users/me/.aws", "/Users/me/.azure", "/Users/me/.kube", "/Users/me/.docker", "/Users/me/.config/gh", "/Users/me/.config/gcloud", "/Users/me/Library/Keychains",
    "/Users/me/.claude/.credentials.json", "/Users/me/.codex/auth.json", "/Users/me/.gemini/oauth_creds.json", "/work/claude/.credentials.json", "/work/codex/auth.json", "/work/gemini/.gemini/oauth_creds.json", "/data/relay"]) assert.ok(keys!.includes(path), path);
  // Their files have second names in many projects, or they are too large to read for each job.
  for (const path of ["/Users/me", "/Users/me/Library", "/Users/me/.config", "/Users/me/.local", "/Users/me/.cache", "/Users/me/.claude", "/Users/me/.codex", "/Users/me/.gemini", "/work/codex", "/srv/checkout"]) assert.ok(!keys!.includes(path), path);
  assert.ok(!windows.keys!.some(path => path.includes("Keychains")) && windows.keys!.includes("C:\\Users\\me\\.ssh") && windows.keys!.includes("D:\\codex\\auth.json"));
  // Each of them is closed by its text too.
  for (const path of mac.keys!) assert.ok(isClosed(path, mac), path);
});

test("a home folder, what is above it and the root of a drive are too wide", () => {
  for (const path of ["/", "/Users", "/Users/me", "/users/ME", "/Volumes"]) assert.equal(tooWide(path, mac, false), true, path);
  for (const path of ["C:\\", "D:\\", "C:\\Users", "c:\\users\\me"]) assert.equal(tooWide(path, windows, false), true, path);
  assert.equal(tooWide("/Volumes/Stick", mac, true), true);
  for (const path of ["/Users/me/work", "/work"]) assert.equal(tooWide(path, mac, false), false, path);
});

test("an approved folder holds a path only part by part and exactly", () => {
  assert.equal(holds("/work/game", "/work/game/a/rock", "darwin"), true);
  for (const path of ["/work/game-keys/rock", "/work/Game/rock", "/work/game", "/work", "/other/work/game/rock"]) assert.equal(holds("/work/game", path, "darwin"), false, path);
  assert.equal(holds("/work/\u00e9", "/work/e\u0301/rock", "darwin"), false);
  assert.equal(holds("C:\\work", "C:\\work\\rock", "win32"), true);
  for (const path of ["C:\\workshop\\rock", "D:\\work\\rock", "c:\\work\\rock"]) assert.equal(holds("C:\\work", path, "win32"), false, path);
  assert.equal(holds("D:\\", "D:\\work", "win32"), true);
});

const print = (more: Partial<Fingerprint> = {}): Fingerprint => ({ device: 1n, file: 9_007_199_254_740_993n, size: 5n, modified: 1_700_000_000_123_456_789n, changed: 1_700_000_000_123_456_790n, ...more });
const file = (real: string, more: Partial<Seen> = {}): Seen => ({ ok: true, given: real, real, kind: "file", print: print(), names: 1, volume: false, ...more });

test("a file outside is told why, and all approved folders around it count", () => {
  const folders = [{ real: "/work", device: 1n }, { real: "/work/game", device: 1n }, { real: "/other", device: 1n }];
  assert.deepEqual(standing(file("/work/game/rock"), folders, "darwin"), { inside: folders.slice(0, 2) });
  assert.deepEqual(standing(file("/work-keys/rock"), folders, "darwin"), { outside: "place" });
  // A second name of the file changes nothing.
  assert.deepEqual(standing(file("/work/rock", { names: 2 }), folders, "darwin"), { inside: folders.slice(0, 1) });
  assert.deepEqual(standing(file("/nowhere/rock", { names: 2 }), folders, "darwin"), { outside: "place" });
  assert.deepEqual(standing(file("/work/rock", { print: print({ device: 2n }) }), folders, "darwin"), { outside: "other_device" });
  // The number of names of a folder counts the folders in it.
  assert.deepEqual(standing(file("/work", { kind: "folder", names: 7 }), folders, "darwin"), { inside: folders.slice(0, 1) });
});

test("a name that some computer cannot store or show is refused", () => {
  for (const name of ["", ".", "..", "a/b", "a\\b", "a:b", "a*", "a?", "a\"b", "a<b", "a>b", "a|b", "a\tb", "Icon\r", "a\u202egpj.exe", "a\u200bb", "a\u2028b", "\ufeffa", "a\u00adb", half, "\udc00a", "a.", "a ", "NUL", "nul.txt", "COM1.log", "conout$",
    "a".repeat(256)]) {
    assert.equal(badName([name]), true, JSON.stringify(name));
    assert.equal(badName(["folder", name, "rock"]), true, JSON.stringify(name));
  }
  for (const name of [".env", "a b", "Ü é 漢字 😀.txt", "a".repeat(255), "😀".repeat(127), "...a"]) assert.equal(badName([name]), false, name);
  assert.equal(badName([]), true);
  assert.equal(badName(Array(64).fill("a")), false);
  assert.equal(badName(Array(65).fill("a")), true);
  assert.equal(badName(Array(4).fill("a".repeat(255))), false);
  assert.equal(badName([...Array(4).fill("a".repeat(255)), "a"]), true);
});

test("two names that one computer takes for the same are found, also for folders", () => {
  const row = (kind: "file" | "folder", ...parts: string[]) => ({ kind, parts });
  for (const [one, other] of [[["Rock"], ["rock"]], [["\u00e9"], ["e\u0301"]], [["\u017fea"], ["Sea"]], [["A", "x"], ["a", "y"]], [["a"], ["a"]]] as const) {
    assert.ok(sameName([row("file", ...one), row("file", ...other)]), JSON.stringify([one, other]));
  }
  assert.deepEqual(sameName([row("file", "Rock"), row("file", "x"), row("file", "rock")]), [["Rock"], ["rock"]]);
  assert.ok(sameName([row("file", "a"), row("folder", "A")]));
  assert.ok(sameName([row("file", "a"), row("file", "a", "b")]));
  assert.equal(sameName([row("folder", "a"), row("file", "a", "b"), row("file", "a", "c"), row("file", "b")]), null);
  assert.equal(sameName([row("file", "a", "b"), row("folder", "a")]), null);
  for (const between of [[], [row("file", "a", "b")]]) assert.ok(sameName([row("folder", "a"), ...between, row("folder", "a")]));
  const named = namedRows([file("/one/Rock"), file("/two/rock")], "darwin");
  assert.deepEqual(named, refusal("same_name", { names: [["Rock"], ["rock"]] }));
  assert.deepEqual(namedRows([file("/one/a"), file("/two/b:c")], "darwin"), refusal("name", { names: [["b:c"]], at: 1 }));
});

test("files that a system makes for itself are left out", () => {
  for (const name of [".DS_Store", ".ds_store", "Thumbs.db", "thumbs.DB", "Icon\r", "._rock"]) assert.equal(leftOut(name), true, name);
  for (const name of ["Icon", "_rock", ".rock", "DS_Store"]) assert.equal(leftOut(name), false, name);
});

test("a fingerprint keeps every digit and changes with each of its values", () => {
  assert.deepEqual(printFrom(printText(print())), print());
  assert.deepEqual(printFrom(printText(print({ modified: -5n }))), print({ modified: -5n }));
  for (const text of ["", "1:2:3:4", "1:2:3:4:x", "1:2:3:4:5:6", "-1:2:3:4:5"]) assert.throws(() => printFrom(text));
  const rows = (more: Partial<Fingerprint> = {}): SeenRow[] => [{ kind: "folder", parts: ["a"] }, { kind: "file", parts: ["a", "b"], print: print(more) }];
  const whole = transferPrint(rows());
  assert.equal(transferPrint(rows().reverse()), whole);
  for (const field of ["device", "file", "size", "modified", "changed"] as const) assert.notEqual(transferPrint(rows({ [field]: print()[field] + 1n })), whole, field);
  assert.notEqual(transferPrint([{ kind: "file", parts: ["a/b"], print: print() }]), transferPrint([{ kind: "file", parts: ["a", "b"], print: print() }]));
  // What is left out counts with its reason: a link .git that becomes a file .git is another folder.
  const left = (reason: "link" | "git_pointer") => transferPrint(rows(), [{ parts: ["a", ".git"], reason }]);
  assert.equal(new Set([whole, left("link"), left("git_pointer")]).size, 3);
});

test("the list for the other computer goes in parts, with one digest and nothing of this computer", () => {
  const rows: SeenRow[] = Array.from({ length: 900 }, (_, at) => ({ kind: "file", parts: ["folder", `rock ${at}`], print: print({ size: BigInt(at) }) }));
  const sent = sentRows(rows), parts = listParts(sent);
  assert.ok(parts.length > 1);
  for (const part of parts) {
    assert.ok(listPartShape.safeParse(part).success);
    assert.ok(Buffer.byteLength(JSON.stringify(part)) < 32_768 - 1_000);
    assert.equal(part.total, 900);
  }
  const together = parts.flatMap(({ rows }) => rows);
  assert.deepEqual(together, sent);
  assert.equal(listDigest(together), parts[0]!.digest);
  assert.notEqual(listDigest(together.slice(1)), parts[0]!.digest);
  assert.ok(!JSON.stringify(parts).includes("9007199254740993"));
  assert.deepEqual(Object.keys(sent[0]!), ["kind", "parts", "bytes"]);
  assert.ok(!listPartShape.safeParse({ ...parts[0], rows: [{ kind: "file", parts: ["..", "x"], bytes: 1 }] }).success);
  assert.ok(listPartShape.safeParse(listParts([])[0]).success);
});

test("a request names one file, up to 100 files or one folder, and nothing else", () => {
  const fits = (ask: unknown) => askShape.safeParse(ask).success;
  assert.ok(fits({ kind: "file", path: "/a" }) && fits({ kind: "folder", path: "/a" }) && fits({ kind: "files", paths: Array(100).fill("/a") }));
  for (const bad of [{ kind: "files", paths: [] }, { kind: "files", paths: Array(101).fill("/a") }, { kind: "file", path: "" }, { kind: "file", path: "/a", by: "me" }, { kind: "folder", paths: ["/a"] }]) assert.ok(!fits(bad));
});

test("the words of a refusal are fixed, and a closed place is never named", () => {
  for (const code of Object.keys(transferRefusals) as TransferRefusalCode[]) {
    const said = refusal(code, { names: [["rock"]], at: 2 });
    assert.equal(said.words, transferRefusals[code]);
    assert.equal("names" in said, code !== "closed");
  }
  assert.ok(endedTransfer.every(state => transferStates.includes(state)));
});

test("only drives that macOS calls local count", () => {
  const list = ["/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)", "map auto_home on /System/Volumes/Data/home (autofs, automounted, nobrowse)",
    "//me@server/local on /Volumes/share (smbfs, nodev, nosuid, mounted by me)", "/dev/disk5s2 on /Volumes/Some Stick (1) (hfs, local, nodev, mounted by me)",
    "//me@server/x on /Volumes/fake (local) on /Volumes/real (smbfs, nodev)", ""].join("\n");
  assert.deepEqual(localMounts(list), ["/", "/Volumes/Some Stick (1)"]);
});

test("names of files that are kept for secrets are known, with their copies, and harmless ones pass", () => {
  for (const name of [".env", ".env.local", ".ENV.production", "prod.env", ".envrc", ".mcp.json", "secrets.yaml", "Secrets.yml", "terraform.tfstate", "terraform.tfstate.backup",
    ".npmrc", ".dockercfg", "credentials.json", "id_rsa", "id_rsa.bak", "id_ed25519_sk-old", "server.pem", "server.pem.bak", "server.p12~", "store.jks.1", "site.key", "site.key.old"]) assert.equal(inName(name).length, 1, name);
  for (const name of [".env.example", "environment.ts", "id_rsa.pub", "id_ed25519_sk.pub", "keys.ts", "key.txt", "monkey", "secrets.ts", "credentials.ts", "server.pem.md", "mcp.json"]) assert.deepEqual(inName(name), [], name);
  assert.deepEqual(inName("talk.key"), ["a file that ends in .key, as private keys do"]);
});

test("a folder that the environment names is closed however it is written", () => {
  const closed = (system: System, home: string, value: string, path: string) => isClosed(path, closedPlaces({ system, home, env: { CODEX_HOME: value }, own: [] }));
  for (const value of ["/x/../codex", "/./codex", "/codex/", "//codex"]) assert.ok(closed("darwin", "/Users/me", value, "/codex/auth.json"), value);
  for (const value of ["C:\\work\\..\\codex", "\\codex", "\\\\?\\C:\\codex", "C:/codex", "\\x\\..\\codex"]) assert.ok(closed("win32", "C:\\Users\\me", value, "C:\\codex\\auth.json"), value);
  assert.ok(closed("win32", "D:\\Users\\me", "\\codex", "D:\\codex\\auth.json"));
  assert.ok(!closed("win32", "C:\\Users\\me", "codex", "C:\\codex\\auth.json"));
});

test("a copy of a home on another drive keeps its closed places, and is not sent as a whole", () => {
  const places = closedPlaces({ system: "darwin", home: "/Users/me", env: {}, own: [] });
  for (const path of ["/Volumes/disk/Users/me/.config/x", "/Volumes/disk/users/old/Library/Mail", "/Volumes/disk/Users/me/LIBRARY"]) assert.ok(isClosed(path, places), path);
  for (const path of ["/Volumes/disk/Users/me/work/x", "/Volumes/disk/work/Library/x", "/Volumes/disk/Users/me/work/.config"]) assert.ok(!isClosed(path, places), path);
  for (const path of ["/Volumes/disk/Users", "/Volumes/disk/Users/me"]) assert.ok(tooWide(path, places, false), path);
  assert.ok(!tooWide("/Volumes/disk/Users/me/work", places, false));
  // The own home can lie on such a drive.
  const there = closedPlaces({ system: "darwin", home: "/Volumes/disk/Users/me", env: {}, own: [] });
  assert.ok(isClosed("/Volumes/disk/Users/me/.ssh", there) && !isClosed("/Volumes/disk/Users/me/work", there));
});

test("more places of Windows are closed, and a home in a folder of the system stays open", () => {
  const windows = closedPlaces({ system: "win32", home: "C:\\Users\\me", env: {}, own: [] });
  for (const path of ["C:\\Windows.old\\x", "D:\\boot\\x", "C:\\Users\\me\\NTUSER.DAT", "C:\\Users\\me\\ntuser.dat.LOG1", "D:\\Users\\other\\notes.txt"]) assert.ok(isClosed(path, windows), path);
  for (const path of ["C:\\Users\\me\\work\\x", "D:\\work\\users\\x", "C:\\Users\\me\\work\\ntuser.dat"]) assert.ok(!isClosed(path, windows), path);
  const linux = closedPlaces({ system: "linux", home: "/var/home/me", env: {}, own: [] });
  assert.ok(!isClosed("/var/home/me/work/x", linux));
  for (const path of ["/var/log/x", "/var/home/me/.ssh/x", "/var/home/me/.config"]) assert.ok(isClosed(path, linux), path);
});

test("the type in the list of a folder counts on Windows, where lstat does not tell every link", () => {
  const yes = { isSymbolicLink: () => true }, no = { isSymbolicLink: () => false };
  for (const system of ["darwin", "linux", "win32"] as const) assert.deepEqual([isLink(system, yes, no), isLink(system, no, no)], [true, false]);
  assert.deepEqual((["darwin", "linux", "win32"] as const).map(system => isLink(system, no, yes)), [false, false, true]);
});

test(".git closes nothing below a folder that is sent, and everything else stays closed there", () => {
  const mac = { system: "darwin" as const, home: "/Users/me", homes: ["/Users"], closed: ["/work/game/.git/own"] }, sent = "/work/game";
  for (const path of ["/work/game/.git", "/work/game/a/.GIT/x", "/work/game/.git/modules/.git/x"]) assert.deepEqual([isClosed(path, mac), isClosed(path, mac, sent)], [true, false], path);
  for (const path of ["/work/.git/x", "/work/game-2/.git", "/work/GAME/.git", "/work/game/.git/.ssh", "/work/game/.ssh/.git", "/work/game/.git/own/x", "/work/game/.aws"]) assert.equal(isClosed(path, mac, sent), true, path);
  // In front of the sent folder it closes as ever.
  assert.equal(isClosed("/x/.git/y/.git", mac, "/x/.git/y"), true);
  const windows = { system: "win32" as const, home: "C:\\Users\\me", homes: ["C:\\Users"], closed: [] };
  assert.deepEqual([isClosed("D:\\work\\a\\.git\\x", windows, "D:\\work\\a"), isClosed("D:\\work\\.git", windows, "D:\\work\\a")], [false, true]);
});

test("a repository is known by its name or by its parts in one folder", () => {
  const row = (kind: "file" | "folder", ...parts: string[]) => ({ kind, parts });
  const bare = (...at: string[]) => [row("file", ...at, "HEAD"), row("folder", ...at, "objects"), row("folder", ...at, "refs")];
  for (const rows of [[row("folder", "a", ".GIT")], bare(), bare("tool"), bare("a", "b").reverse(), [row("file", "Head"), row("folder", "OBJECTS"), row("folder", "Refs")],
    // Git finds the other two by this file.
    [row("file", "tool", "HEAD"), row("file", "tool", "commondir")], [row("file", "CommonDir"), row("file", "head"), row("folder", "objects")]]) assert.equal(holdsGit(rows), true, JSON.stringify(rows));
  const [head, objects, refs] = bare("tool") as [ReturnType<typeof row>, ReturnType<typeof row>, ReturnType<typeof row>];
  for (const rows of [[], [head, objects], [objects, refs], [head, refs], [head, objects, row("folder", "other", "refs")], [head, objects, row("file", "tool", "refs")], [row("folder", "tool", "HEAD"), objects, refs],
    [head, head, objects], [row("file", ".git")], [row("file", "constructor")],
    [row("file", "commondir")], [head, row("folder", "commondir")], [head, row("file", "sub", "commondir")], [row("file", "commondir"), objects, row("folder", "refs")]]) assert.equal(holdsGit(rows), false, JSON.stringify(rows));
});

test("what is left out goes in parts of its own, with the checks of other names", () => {
  assert.deepEqual(leftParts([]), []);
  const left = Array.from({ length: 1_000 }, (_, at) => ({ parts: ["n".repeat(90), `l${at}`], reason: at % 2 ? "link" as const : "git_pointer" as const })), parts = leftParts(left);
  assert.ok(parts.length > 3 && parts.every(part => leftPartShape.safeParse(part).success && Buffer.byteLength(JSON.stringify(part)) < 25_000));
  assert.deepEqual(parts.flatMap(part => part.left), [...left].sort(byParts));
  let from = 0;
  for (const part of parts) { assert.deepEqual([part.from, part.total, part.digest], [from, 1_000, leftDigest(left)]); from += part.left.length; }
  assert.notEqual(leftDigest(left.slice(1)), leftDigest(left));
  for (const one of [{ parts: ["..", "x"], reason: "link" }, { parts: ["a/b"], reason: "link" }, { parts: ["\u202ex"], reason: "link" }, { parts: ["x".repeat(256)], reason: "link" }, { parts: [], reason: "link" }, { parts: ["a"], reason: "other" }, { parts: ["a"], reason: "link", to: "/x" }])
    assert.equal(leftPartShape.safeParse({ ...parts[0]!, left: [one] }).success, false, JSON.stringify(one));
  for (const more of [{ total: 1_001 }, { git: true }, { left: Array(1_001).fill(left[0]) }]) assert.equal(leftPartShape.safeParse({ ...parts[0]!, ...more }).success, false);
  // The list of the files itself names no link.
  assert.equal(rowShape.safeParse({ kind: "link", parts: ["a"] }).success, false);
});
