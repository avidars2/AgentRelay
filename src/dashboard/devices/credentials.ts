import { spawn } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import { win32 } from "node:path";
import type { Capability } from "../../../dashboard/src/contracts.js";

// The only place a device secret may live. A missing entry reads as null.
// Any other trouble throws CredentialFailure and the caller fails closed.
export interface CredentialStore {
  capability(): Capability;
  get(name: string): Promise<string | null>;
  set(name: string, secret: string): Promise<void>;
  delete(name: string): Promise<void>;
}

// Carries no detail on purpose. Tool output could hold a secret.
export class CredentialFailure extends Error {
  constructor() { super("Credential store unavailable"); }
}

// Runs one fixed program without a shell. Variable data goes through stdin
// only, so a secret never reaches an argument list or the environment.
export type Run = (file: string, args: readonly string[], input: string) =>
  Promise<{ code: number | null; stdout: string }>;

export const spawnRun: Run = (file, args, input) => new Promise(resolve => {
  const child = spawn(file, args, { stdio: ["pipe", "pipe", "ignore"], windowsHide: true, timeout: 10_000 });
  let stdout = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    stdout = (stdout + chunk).slice(0, 4096);
  });
  child.once("error", () => resolve({ code: null, stdout: "" }));
  child.once("close", code => resolve({ code, stdout }));
  child.stdin.on("error", () => {});
  child.stdin.end(input);
});

// Names and secrets are written into one stdin line each. These shapes keep
// a name from a network peer from adding a line or an option.
const nameShape = /^[a-z0-9.]{1,80}$/;
const secretShape = /^[a-f0-9]{64}$/;
const service = "agentrelay.devices";
const notFound = 44;

type Tool = {
  read(name: string): ReturnType<Run>;
  write(name: string, secret: string): ReturnType<Run>;
  remove(name: string): ReturnType<Run>;
};

function native(tool: Tool): CredentialStore {
  async function get(name: string) {
    if (!nameShape.test(name)) throw new CredentialFailure();
    const { code, stdout } = await tool.read(name).catch(() => ({ code: null, stdout: "" }));
    if (code === notFound) return null;
    const secret = stdout.trim();
    if (code !== 0 || !secretShape.test(secret)) throw new CredentialFailure();
    return secret;
  }
  return {
    capability: () => ({ available: true }),
    get,
    async set(name, secret) {
      if (!nameShape.test(name) || !secretShape.test(secret)) throw new CredentialFailure();
      await tool.write(name, secret).catch(() => undefined);
      // The exit status of the writer is not trusted. Only the value read back is.
      const stored = await get(name);
      if (!stored || !timingSafeEqual(Buffer.from(stored), Buffer.from(secret))) throw new CredentialFailure();
    },
    async delete(name) {
      if (!nameShape.test(name)) throw new CredentialFailure();
      const { code } = await tool.remove(name).catch(() => ({ code: null }));
      if (code !== 0 && code !== notFound) throw new CredentialFailure();
    }
  };
}

// macOS login keychain. The interactive mode of the tool reads the command
// from stdin, which keeps the secret out of the process list.
export function keychainStore(run: Run): CredentialStore {
  const tool = "/usr/bin/security";
  return native({
    read: name => run(tool, ["find-generic-password", "-a", name, "-s", service, "-w"], ""),
    write: (name, secret) => run(tool, ["-i"], `add-generic-password -U -a ${name} -s ${service} -w ${secret}\n`),
    remove: name => run(tool, ["delete-generic-password", "-a", name, "-s", service], "")
  });
}

// Windows data protection for the signed-in user. Each script is a constant
// without double quotes. The entry name and the secret arrive on stdin, both
// plain ASCII. Windows itself says where the profile of the user is.
const prelude = "$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;" +
  "$scope=[Security.Cryptography.DataProtectionScope]::CurrentUser;" +
  `$salt=[Text.Encoding]::UTF8.GetBytes('${service}');$name=[Console]::In.ReadLine();` +
  "if($name -cnotmatch '^[a-z0-9.]{1,80}$'){exit 1};" +
  "$path=[IO.Path]::Combine([Environment]::GetFolderPath('LocalApplicationData'),'AgentRelay','credentials',$name+'.bin');";
export const dpapiScripts = {
  read: prelude + `if(-not [IO.File]::Exists($path)){exit ${notFound}};` +
    "$plain=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($path),$salt,$scope);" +
    "[Console]::Out.Write([Text.Encoding]::UTF8.GetString($plain))",
  write: prelude + "$secret=[Console]::In.ReadLine();" +
    "[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path));" +
    "$blob=[Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($secret),$salt,$scope);" +
    "[IO.File]::WriteAllBytes($path,$blob)",
  remove: prelude + "if([IO.File]::Exists($path)){[IO.File]::Delete($path)}"
} as const;

export function dpapiStore(run: Run, systemRoot: string): CredentialStore {
  const shell = win32.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const call = (script: string, input: string) =>
    run(shell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], input);
  return native({
    read: name => call(dpapiScripts.read, name + "\n"),
    write: (name, secret) => call(dpapiScripts.write, `${name}\n${secret}\n`),
    remove: name => call(dpapiScripts.remove, name + "\n")
  });
}

function unavailable(reason: string): CredentialStore {
  const refuse = async () => { throw new CredentialFailure(); };
  return { capability: () => ({ available: false, reason }), get: refuse, set: refuse, delete: refuse };
}

// The only store a normal launch can get. No setting selects another one,
// and a platform without a supported store has no durable pairing.
export function platformCredentialStore(host: {
  platform?: NodeJS.Platform;
  env?: Record<string, string | undefined>;
  run?: Run;
} = {}): CredentialStore {
  const { platform = process.platform, env = process.env, run = spawnRun } = host;
  if (platform === "darwin") return keychainStore(run);
  if (platform === "win32") {
    const { SystemRoot } = env;
    if (!SystemRoot || !win32.isAbsolute(SystemRoot)) {
      return unavailable("Windows did not report where it is installed, so pairing secrets cannot be kept safely here.");
    }
    return dpapiStore(run, SystemRoot);
  }
  return unavailable("Durable pairing needs the macOS Keychain or Windows data protection. " +
    "This computer has neither, so machines cannot be paired here.");
}
