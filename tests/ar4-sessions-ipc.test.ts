import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { taskEndpoint, windowsScripts, type Host } from "../src/dashboard/sessions/ipc.js";
import { applicationData } from "../src/paths.js";
import { serveTasks } from "../src/task-socket.js";
import { disposable } from "./helpers.js";

test("state lives in the folder of this user on each platform", () => {
  for (const platform of ["darwin", "linux"] as const) {
    assert.equal(applicationData(platform, {}, "/home/avi"), "/home/avi/Library/Application Support/AgentRelay");
  }
  assert.equal(applicationData("win32", { LOCALAPPDATA: "C:\\Users\\Avi\\AppData\\Local" }, "unused"),
    "C:\\Users\\Avi\\AppData\\Local\\AgentRelay");
  for (const LOCALAPPDATA of [undefined, "", "AppData", "\\\\server\\share", "C:relative"]) {
    assert.throws(() => applicationData("win32", { LOCALAPPDATA }, "C:\\Users\\Avi"), /required/);
  }
});

test("on Unix the socket is private and a directory open to others is refused", async t => {
  const home = join(disposable(t), "state");
  for (const platform of ["darwin", "linux"] as const) {
    assert.equal(taskEndpoint(home, { platform }).address, join(home, "tasks.sock"));
  }
  assert.throws(() => taskEndpoint("/" + "x".repeat(100)), /too long/);
  const service = await serveTasks(home);
  assert.equal(lstatSync(join(home, "tasks.sock")).mode & 0o777, 0o600);
  await service.close();
  const open = join(home, "open");
  mkdirSync(open);
  chmodSync(open, 0o755);
  await assert.rejects(serveTasks(open), /Private/);
  assert.throws(() => taskEndpoint(open).directory(false), /Private/);
  assert.equal(existsSync(join(open, "tasks.sqlite")), false);
});

test("on Unix a link in place of the socket is refused", async t => {
  const root = disposable(t);
  const home = join(root, "state");
  mkdirSync(home, { mode: 0o700 });
  symlinkSync(join(root, "elsewhere"), join(home, "tasks.sock"));
  await assert.rejects(serveTasks(home), /must not be a link/);
  assert.deepEqual([existsSync(join(root, "elsewhere")), existsSync(join(home, "tasks.sqlite"))], [false, false]);
});

// This pins the text of each check. Only a Windows run can show that it works.
test("the Windows scripts keep every check that they need", () => {
  const { inspect, create, pipe } = windowsScripts;
  const owner = "if($trusted -notcontains $acl.GetOwner($sid).Value){exit 3};";
  for (const script of [inspect, create]) {
    for (const check of [owner, "-band [IO.FileAttributes]::ReparsePoint)){exit 3};", "DriveType -ne [IO.DriveType]::Fixed){exit 3};",
      "if($rule.AccessControlType -eq 'Allow' -and $trusted -notcontains $rule.IdentityReference.Value){exit 3}"]) {
      assert.ok(script.includes(check), check);
    }
  }
  assert.ok(create.indexOf("DriveType") < create.indexOf("CreateDirectory"));
  assert.match(create, /SetAccessRuleProtection\(\$true,\$false\)/);
  assert.ok(pipe.includes(owner));
  for (const right of ["WriteData", "CreateNewInstance", "ChangePermissions", "TakeOwnership"]) assert.ok(pipe.includes(right));
  for (const script of [inspect, create, pipe]) {
    assert.match(script, /^\$ErrorActionPreference='Stop';/);
    assert.match(script, /'S-1-5-18','S-1-5-32-544'\);/);
    assert.ok(script.endsWith("[Console]::Out.Write('private')"));
  }
});

const directory = "C:\\Users\\Zoë\\AppData\\Local\\AgentRelay\\ar3";
function windows(answer = { code: 0 as number | null, stdout: "private" }, env: Host["env"] = { SystemRoot: "C:\\Windows" }) {
  const calls: { file: string; script: string; value: string; input: string }[] = [];
  const endpoint = taskEndpoint(directory, { platform: "win32", env, run(file, args, input) {
    calls.push({ file, script: args.at(-1)!, value: Buffer.from(input, "base64").toString(), input });
    return answer;
  } });
  return { endpoint, calls };
}

test("on Windows one named pipe belongs to one directory and both are proven private", () => {
  const { endpoint, calls } = windows();
  assert.match(endpoint.address, /^\\\\\.\\pipe\\agentrelay-[0-9a-f]{32}$/);
  assert.equal(taskEndpoint(directory.toUpperCase(), { platform: "win32", env: { SystemRoot: "C:\\Windows" } }).address,
    taskEndpoint(directory.toLowerCase(), { platform: "win32", env: { SystemRoot: "C:\\Windows" } }).address);
  assert.notEqual(taskEndpoint(directory + "x", { platform: "win32", env: { SystemRoot: "C:\\Windows" } }).address, endpoint.address);

  endpoint.directory(true);
  endpoint.directory(false);
  endpoint.channel("service");
  endpoint.channel("client");
  assert.deepEqual(calls.map(call => call.script),
    [windowsScripts.create, windowsScripts.inspect, windowsScripts.pipe, windowsScripts.pipe]);
  const pipe = endpoint.address.slice("\\\\.\\pipe\\".length);
  assert.deepEqual(calls.map(call => call.value), [directory, directory, pipe, pipe]);
  for (const { file, script, input } of calls) {
    assert.equal(file, "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
    // No path in the arguments, no quote that ends one, and only ASCII on stdin.
    assert.doesNotMatch(script, /"|Users|agentrelay-/);
    assert.match(input, /^[A-Za-z0-9+/=]+\n$/);
  }
});

test("on Windows anything but a clear answer fails closed", () => {
  for (const answer of [{ code: 3, stdout: "" }, { code: 3, stdout: "private" }, { code: 0, stdout: "" },
    { code: null, stdout: "" }, { code: 0, stdout: "private\r\nmore" }]) {
    const { endpoint } = windows(answer);
    assert.throws(() => endpoint.directory(true), /directory required/);
    assert.throws(() => endpoint.directory(false), /directory required/);
    assert.throws(() => endpoint.channel("service"), /pipe required/);
    assert.throws(() => endpoint.channel("client"), /pipe required/);
  }
  for (const env of [{}, { SystemRoot: "Windows" }]) assert.throws(() => windows(undefined, env), /installed/);
});

test("on Windows a refusal says that there is nothing only where that is known, and only to a client", t => {
  const before = process.cwd();
  process.chdir(disposable(t));
  t.after(() => process.chdir(before));
  const refused = (pipes: () => string[], directory = "C:\\nowhere") => taskEndpoint(directory, { platform: "win32", env: { SystemRoot: "C:\\Windows" }, pipes, run: () => ({ code: 3, stdout: "" }) });
  const none = { code: "ENOENT", message: /^Private user-owned (directory|pipe) required\. There is none/ };
  const one = (what: string) => (error: NodeJS.ErrnoException) => error.code === undefined && error.message === `Private user-owned ${what} required`;
  assert.throws(() => refused(() => ["x"]).channel("client"), none);
  assert.throws(() => refused(() => ["x"]).directory(false), none);
  assert.throws(() => refused(() => ["x"]).directory(true), one("directory"));
  assert.throws(() => refused(() => ["x"]).channel("service"), one("pipe"));
  // A pipe whose name has another case is there, and so may be a folder that cannot be looked at.
  const { address } = refused(() => []);
  assert.throws(() => refused(() => ["x", address.split("\\").at(-1)!.toUpperCase()]).channel("client"), one("pipe"));
  assert.throws(() => refused(() => ["x"], "C:\\no\0where").directory(false), one("directory"));
  for (const pipes of [() => [], () => { throw Error("No list"); }]) assert.throws(() => refused(pipes).channel("client"), one("pipe"));
});

// The real list and a real folder, but on this system: a folder with that name where the
// client works stands in for the pipes. Another file stands in for PowerShell.
test("on Windows the console client of the tasks tells a stopped service from a pipe that is not private",
  { skip: process.platform === "win32" && "It would start the real PowerShell or ask the real pipes" }, t => {
    const root = disposable(t);
    // The name of the program has backslashes, so here it is one file name in a folder of the PATH.
    const shell = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
    writeFileSync(join(root, shell), "#!/bin/sh\nread -r line\ncase \"$*\" in *NamedPipeClientStream*) exit 3;; esac\nprintf private\n", { mode: 0o755 });
    const env = { HOME: root, PATH: root, SystemRoot: "C:\\Windows", LOCALAPPDATA: "C:\\none" };
    const run = () => spawnSync(process.execPath, ["--import", "data:text/javascript,Object.defineProperty(process,'platform',{value:'win32'})",
      resolve("dist/src/tasks.js"), "client"], { cwd: root, env, encoding: "utf8", timeout: 10_000 }).stderr;
    const pipes = join(root, "\\\\.\\pipe\\");
    assert.match(run(), /Private user-owned pipe required\n/);
    mkdirSync(pipes);
    writeFileSync(join(pipes, "another pipe"), "");
    assert.match(run(), /pipe required\. There is none, so the service is not running/);
    const { address } = taskEndpoint("C:\\none\\AgentRelay\\ar3", { platform: "win32", env });
    writeFileSync(join(pipes, address.split("\\").at(-1)!), "");
    assert.match(run(), /Private user-owned pipe required\n/);
  });

test("a channel that is not proven private serves nobody and opens no store", async t => {
  const home = disposable(t);
  const endpoint = { ...taskEndpoint(home), channel() { throw Error("Private user-owned pipe required"); } };
  await assert.rejects(serveTasks(home, { endpoint }), /pipe required/);
  assert.equal(existsSync(join(home, "tasks.sqlite")), false);
  // The address is free again.
  await (await serveTasks(home)).close();
});
