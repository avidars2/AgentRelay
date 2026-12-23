// The native adapters are checked by what they would run. No test here
// reaches a real Keychain or the Windows data protection of this machine.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CredentialFailure, dpapiScripts, platformCredentialStore, spawnRun, type Run
} from "../src/dashboard/devices/credentials.js";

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
    if (script === dpapiScripts.write) files.set(entry!, value!);
    else if (script === dpapiScripts.remove) files.delete(entry!);
    else if (!files.has(entry!)) return { code: 44, stdout: "" };
    return { code: 0, stdout: script === dpapiScripts.read ? files.get(entry!)! : "" };
  });
  const store = platformCredentialStore({ platform: "win32", run, env: { SystemRoot: "C:\\Windows" } });
  assert.deepEqual(store.capability(), { available: true });

  assert.equal(await store.get(name), null);
  await store.set(name, secret);
  assert.equal(await store.get(name), secret);
  await store.delete(name);
  assert.equal(await store.get(name), null);

  const shell = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
  const scripts = [dpapiScripts.read, dpapiScripts.write, dpapiScripts.read, dpapiScripts.read,
    dpapiScripts.remove, dpapiScripts.read];
  assert.equal(calls.length, scripts.length);
  for (const [index, call] of calls.entries()) {
    assert.equal(call.file, shell);
    assert.deepEqual(call.args, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", scripts[index]]);
    assert.equal(call.input, scripts[index] === dpapiScripts.write ? `${name}\n${secret}\n` : `${name}\n`);
  }
  for (const script of Object.values(dpapiScripts)) {
    // Node quotes arguments for Windows. A script without double quotes needs no escaping.
    assert.doesNotMatch(script, /"/);
    assert.match(script, /^\$ErrorActionPreference='Stop';/);
    // The file sits in the profile that Windows reports, under a name the script checks again.
    assert.match(script, /\$name=\[Console\]::In\.ReadLine\(\);if\(\$name -cnotmatch '\^\[a-z0-9\.\]\{1,80\}\$'\)\{exit 1\};/);
    assert.match(script, /GetFolderPath\('LocalApplicationData'\),'AgentRelay','credentials',\$name\+'\.bin'\)/);
  }
  assert.match(dpapiScripts.write, /ProtectedData\]::Protect\(.*\$scope\)/);
  assert.match(dpapiScripts.write, /DataProtectionScope\]::CurrentUser/);
  assert.match(dpapiScripts.read, /ProtectedData\]::Unprotect\(/);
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
