// The native adapters are checked by what they would run. No test here
// reaches a real Keychain or the Windows data protection of this machine.
import "./no-store.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CredentialFailure, dpapiScripts, platformCredentialStore, spawnRun, type Run
} from "../src/dashboard/devices/credentials.js";

const scripts = dpapiScripts();
const secret = "5e".repeat(32);
const other = "7a".repeat(32);
const name = "peer." + "a".repeat(32) + "." + "b".repeat(32);

// Records every call. Answers come from a small in-memory stand-in.
function recorder(answer: (file: string, args: readonly string[], input: string) => { code: number | null; stdout: string }) {
  const calls: { file: string; args: readonly string[]; input: string }[] = [];
  const run: Run = async (file, args, input) => {
    calls.push({ file, args, input });
    return answer(file, args, input);
  };
  return { calls, run };
}

const failure = (work: Promise<unknown>) => assert.rejects(work, (error: Error) => {
  assert.ok(error instanceof CredentialFailure);
  assert.doesNotMatch(error.message + error.stack, new RegExp(secret + "|" + other));
  return true;
});

test("macOS reads, writes and deletes through /usr/bin/security with the secret on stdin only", async () => {
  const kept = new Map<string, string>();
  const { calls, run } = recorder((_, args, input) => {
    if (args[0] === "-i") {
      const [, account, value] = /^add-generic-password -U -a (\S+) -s agentrelay\.devices -w (\S+)\n$/.exec(input)!;
      kept.set(account!, value!);
      return { code: 0, stdout: "" };
    }
    const account = args[args.indexOf("-a") + 1]!;
    if (!kept.has(account)) return { code: 44, stdout: "" };
    if (args[0] === "delete-generic-password") return { code: kept.delete(account) ? 0 : 1, stdout: "" };
    return { code: 0, stdout: kept.get(account) + "\n" };
  });
  const store = platformCredentialStore({ platform: "darwin", run });
  assert.deepEqual(store.capability(), { available: true });

  assert.equal(await store.get(name), null);
  await store.set(name, secret);
  assert.equal(await store.get(name), secret);
  await store.delete(name);
  await store.delete(name);
  assert.equal(await store.get(name), null);

  assert.deepEqual(calls.map(call => [call.file, ...call.args]), [
    ["/usr/bin/security", "find-generic-password", "-a", name, "-s", "agentrelay.devices", "-w"],
    ["/usr/bin/security", "-i"],
    // Every write is read back before it counts.
    ["/usr/bin/security", "find-generic-password", "-a", name, "-s", "agentrelay.devices", "-w"],
    ["/usr/bin/security", "find-generic-password", "-a", name, "-s", "agentrelay.devices", "-w"],
    ["/usr/bin/security", "delete-generic-password", "-a", name, "-s", "agentrelay.devices"],
    ["/usr/bin/security", "delete-generic-password", "-a", name, "-s", "agentrelay.devices"],
    ["/usr/bin/security", "find-generic-password", "-a", name, "-s", "agentrelay.devices", "-w"]
  ]);
  assert.equal(calls[1]!.input, `add-generic-password -U -a ${name} -s agentrelay.devices -w ${secret}\n`);
  for (const [index, call] of calls.entries()) {
    assert.ok(!call.args.join(" ").includes(secret), "secret in arguments");
    if (index !== 1) assert.equal(call.input, "");
  }
});

test("Windows protects the secret for the current user and passes path and secret on stdin only", async () => {
  const files = new Map<string, string>();
  const { calls, run } = recorder((_, args, input) => {
    const [entry, value] = input.split("\n");
    const script = args.at(-1);
    if (script === scripts.write) files.set(entry!, value!);
    else if (script === scripts.remove) files.delete(entry!);
    else if (!files.has(entry!)) return { code: 44, stdout: "" };
    return { code: 0, stdout: script === scripts.read ? files.get(entry!)! : "" };
  });
  const store = platformCredentialStore({ platform: "win32", run, env: { SystemRoot: "C:\\Windows" } });
  assert.deepEqual(store.capability(), { available: true });

  assert.equal(await store.get(name), null);
  await store.set(name, secret);
  assert.equal(await store.get(name), secret);
  await store.delete(name);
  assert.equal(await store.get(name), null);

  const shell = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
  const expected = [scripts.read, scripts.write, scripts.read, scripts.read,
    scripts.remove, scripts.read];
  assert.equal(calls.length, expected.length);
  for (const [index, call] of calls.entries()) {
    assert.equal(call.file, shell);
    assert.deepEqual(call.args, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", expected[index]]);
    assert.equal(call.input, expected[index] === scripts.write ? `${name}\n${secret}\n` : `${name}\n`);
  }
  for (const script of Object.values(scripts)) {
    // Node quotes arguments for Windows. A script without double quotes needs no escaping.
    assert.doesNotMatch(script, /"/);
    // PowerShell reads redirected stdin itself. Nothing else may compete for it, and
    // the script takes it first, before any line that could fail.
    assert.match(script, /^\$lines=@\(\$input\);\$ErrorActionPreference='Stop';if\(\$lines\.Count -ne [12]\)\{exit 1\};/);
    assert.equal(script.split("$input").length, 2);
    assert.doesNotMatch(script, /\[Console\]::(In|OpenStandardInput|Read)|Read-Host/);
    // Input that went missing is a failure. It must never look like exit 44, a missing entry.
    assert.ok(script.indexOf("exit 1}") < (script.indexOf("exit 44") + 1 || Infinity));
    // The file sits in the profile that Windows reports, under a name the script checks again.
    assert.match(script, /\$name=\[string\]\$lines\[0\];if\(\$name -cnotmatch '\^\[a-z0-9\.\]\{1,80\}\\z'\)\{exit 1\};/);
    assert.match(script, /GetFolderPath\('LocalApplicationData'\),'AgentRelay','credentials',\$name\+'\.bin'\)/);
  }
  assert.match(scripts.read, /Count -ne 1/);
  assert.match(scripts.remove, /Count -ne 1/);
  assert.match(scripts.write, /Count -ne 2.*\$secret=\[string\]\$lines\[1\];if\(\$secret -cnotmatch '\^\[a-f0-9\]\{64\}\\z'\)\{exit 1\};/);
  // A new entry is complete on disk before it takes the place of the old one.
  assert.match(scripts.write, /Create\(\$new\).*Flush\(\$true\).*Replace\(\$new,\$path,.*Move\(\$new,\$path\)/);
  assert.doesNotMatch(scripts.write, /WriteAllBytes/);
  assert.match(scripts.write, /ProtectedData\]::Protect\(.*\$scope\)/);
  assert.match(scripts.write, /DataProtectionScope\]::CurrentUser/);
  assert.match(scripts.read, /ProtectedData\]::Unprotect\(/);
});

test("adding a secret never replaces one that exists, and everyone gets the stored one", async () => {
  const env = { SystemRoot: "C:\\Windows" };
  for (const platform of ["darwin", "win32"] as const) {
    const kept = new Map<string, string>();
    const { calls, run } = recorder((_, args, input) => {
      const adding = platform === "darwin" ? args[0] === "-i" : args.at(-1) === scripts.add;
      if (!adding) return kept.has(name) ? { code: 0, stdout: kept.get(name)! } : { code: 44, stdout: "" };
      const value = platform === "darwin" ? /^add-generic-password -a (\S+) -s agentrelay\.devices -w (\S+)\n$/.exec(input)![2]! : input.split("\n")[1]!;
      if (kept.has(name)) return { code: 45, stdout: "" };
      kept.set(name, value);
      return { code: 0, stdout: "" };
    });
    const store = platformCredentialStore({ platform, env, run });
    assert.equal(await store.add(name, secret), secret);
    assert.equal(await store.add(name, other), secret);
    for (const call of calls) assert.ok(!call.args.join(" ").includes(secret), "secret in arguments");
    await failure(store.add("a b", secret));
    await failure(store.add(name, "short"));
    await failure(platformCredentialStore({ platform, env, run: async () => ({ code: 44, stdout: "" }) }).add(name, secret));
  }
  await failure(platformCredentialStore({ platform: "linux" }).add(name, secret));
  // The file appears under its name in one step that refuses an existing one.
  assert.match(scripts.add, /Flush\(\$true\).*\[IO\.File\]::Move\(\$new,\$path\)\}finally\{\[IO\.File\]::Delete\(\$new\)\}$/);
  assert.match(scripts.add, /NewGuid/);
  assert.doesNotMatch(scripts.add, /Replace|Move\(\$new,\$path,/);
});

test("a native store fails closed on any answer it cannot trust", async () => {
  for (const platform of ["darwin", "win32"] as const) {
    const env = { SystemRoot: "C:\\Windows" };
    const reading = (code: number | null, stdout: string) =>
      platformCredentialStore({ platform, env, run: async () => ({ code, stdout }) });
    // Locked store, missing tool, timeout, unexpected output.
    await failure(reading(36, "").get(name));
    await failure(reading(null, "").get(name));
    await failure(reading(0, "not a secret").get(name));
    await failure(reading(0, secret + "\n" + secret).get(name));
    await failure(reading(1, "").delete(name));
    await failure(platformCredentialStore({ platform, env, run: async () => { throw Error(secret); } }).get(name));

    // A write that the store does not hand back did not happen.
    await failure(reading(44, "").set(name, secret));
    await failure(reading(0, other).set(name, secret));
    await failure(reading(36, "").set(name, secret));
  }
});

test("a damaged entry is told apart from a store that does not answer", async () => {
  const env = { SystemRoot: "C:\\Windows" };
  for (const platform of ["darwin", "win32"] as const) {
    const state = async (code: number | null, stdout: string) => {
      const store = platformCredentialStore({ platform, env, run: async () => ({ code, stdout }) });
      const error = await store.get(name).then(() => assert.fail("no error"), (caught: unknown) => caught);
      assert.ok(error instanceof CredentialFailure);
      return error.damaged;
    };
    assert.equal(await state(0, "torn"), true);
    assert.equal(await state(45, ""), true);
    for (const code of [1, 36, null]) assert.equal(await state(code, ""), false);
  }
  assert.match(scripts.read, /try\{\$plain=.*Unprotect\(.*\)\}catch\{exit 45\};/);
});

test("the owner check keeps its entries under its own label, away from real pairings", async () => {
  const seen: string[] = [];
  const run: Run = async (_, args, input) => { seen.push([...args, input].join(" ")); return { code: 44, stdout: "" }; };
  const mac = platformCredentialStore({ platform: "darwin", run, label: "k3x9" });
  await failure(mac.set(name, secret));
  await mac.delete(name);
  assert.equal(seen.length, 3);
  for (const call of seen) assert.match(call, /-s agentrelay\.devices\.check-k3x9( |$)/);
  seen.length = 0;
  const windows = platformCredentialStore({ platform: "win32", run, label: "k3x9", env: { SystemRoot: "C:\\Windows" } });
  await failure(windows.set(name, secret));
  await windows.delete(name);
  for (const call of seen) {
    assert.match(call, /'AgentRelay','credentials-check-k3x9'/);
    assert.doesNotMatch(call, /'credentials'/);
  }
  for (const label of ["", "abc", "a b c", "../../x", "ABCD", "a".repeat(21), "abcd'"]) {
    assert.throws(() => platformCredentialStore({ platform: "darwin", run, label }), /Invalid check label/);
  }
});

test("names and secrets that could add a command or an option never reach a tool", async () => {
  for (const platform of ["darwin", "win32"] as const) {
    const { calls, run } = recorder(() => ({ code: 0, stdout: secret }));
    const store = platformCredentialStore({ platform, run, env: { SystemRoot: "C:\\Windows" } });
    for (const bad of ["", "a b", "a\nb", "a\rb", "-w", "a'b", "a\"b", "a;b", "$(a)", "..\\a", "../a", "A", "a".repeat(81)]) {
      await failure(store.get(bad));
      await failure(store.set(bad, secret));
      await failure(store.delete(bad));
    }
    for (const bad of ["", "abc", secret + "\n", secret.toUpperCase(), secret + " -A", "5e ".repeat(32)]) {
      await failure(store.set(name, bad));
    }
    assert.equal(calls.length, 0);
  }
});

test("a platform without a supported store has no credential store at all", async () => {
  for (const platform of ["linux", "freebsd", "aix"] as const) {
    const { calls, run } = recorder(() => ({ code: 0, stdout: secret }));
    const store = platformCredentialStore({ platform, run });
    const capability = store.capability();
    assert.equal(capability.available, false);
    assert.match((capability as { reason: string }).reason, /Keychain or Windows data protection/);
    await failure(store.get(name));
    await failure(store.set(name, secret));
    await failure(store.delete(name));
    assert.equal(calls.length, 0);
  }
  // Without a full path to Windows there is no trusted PowerShell to run.
  for (const env of [{}, { SystemRoot: "" }, { SystemRoot: "Windows" }]) {
    const store = platformCredentialStore({ platform: "win32", env, run: async () => ({ code: 0, stdout: secret }) });
    assert.equal(store.capability().available, false);
    await failure(store.get(name));
  }
});

test("the process runner sends input on stdin, bounds output and reports a missing program", async () => {
  const echo = await spawnRun(process.execPath, ["-e", "process.stdin.pipe(process.stdout)"], "line one\n");
  assert.deepEqual(echo, { code: 0, stdout: "line one\n" });
  const coded = await spawnRun(process.execPath, ["-e", "process.exit(44)"], "");
  assert.equal(coded.code, 44);
  const loud = await spawnRun(process.execPath, ["-e", "process.stdout.write('x'.repeat(100000))"], "");
  assert.equal(loud.stdout.length, 4096);
  // Arguments and environment of the child hold only what the caller named.
  const seen = await spawnRun(process.execPath, ["-e",
    "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>process.stdout.write(String(" +
    "process.argv.join(' ').includes(s.trim())||Object.values(process.env).join(' ').includes(s.trim()))))"], secret + "\n");
  assert.equal(seen.stdout, "false");
  assert.deepEqual(await spawnRun("/nonexistent/agentrelay-tool", [], ""), { code: null, stdout: "" });
});
