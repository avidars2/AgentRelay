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

// For a secret that several processes may want to make at the same time.
export interface SharedStore extends CredentialStore {
  // Keeps the secret only when the entry is missing. The answer is what is
  // stored afterwards, so everyone who asks gets the same one.
  add(name: string, secret: string): Promise<string>;
}

// The secret of a paired machine. Any other entry, such as the identity of this
// computer or the name of a chat, has another form.
export const pinName = (self: string, machine: string) => `peer.${self}.${machine}`;
const pinShape = /^peer\.[a-f0-9]{32}\.[a-f0-9]{32}$/;

// What a service without pairing gets: it can delete the secret of a paired machine,
// when there is a store for that, and nothing else.
export function removalStore(reason: string, store?: Pick<CredentialStore, "delete">): CredentialStore {
  const refuse = () => Promise.reject(new CredentialFailure());
  return { capability: () => ({ available: false, reason }), get: refuse, set: refuse,
    delete: name => store && pinShape.test(name) ? store.delete(name) : refuse() };
}

// Carries no detail on purpose. Tool output could hold a secret.
export class CredentialFailure extends Error {
  // Damaged: the entry is there and unusable. Trying again cannot help.
  constructor(readonly damaged = false) {
    super(damaged ? "Credential entry damaged" : "Credential store unavailable");
  }
}

// Runs one fixed program without a shell. Variable data goes through stdin
// only, so a secret never reaches an argument list or the environment.
export type Run = (file: string, args: readonly string[], input: string) =>
  Promise<{ code: number | null; stdout: string }>;

export const spawnRun: Run = (file, args, input) => new Promise(resolve => {
  const child = spawn(file, args, { stdio: ["pipe", "pipe", "ignore"], windowsHide: true,
    timeout: 10_000, killSignal: "SIGKILL" });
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
const product = { service: "agentrelay.devices", folder: "credentials" };
const notFound = 44;
const damaged = 45;

type Tool = {
  read(name: string): ReturnType<Run>;
  write(name: string, secret: string): ReturnType<Run>;
  // Must leave an entry that exists as it is, in one step.
  add(name: string, secret: string): ReturnType<Run>;
  remove(name: string): ReturnType<Run>;
};

function native(tool: Tool): SharedStore {
  async function get(name: string) {
    if (!nameShape.test(name)) throw new CredentialFailure();
    const { code, stdout } = await tool.read(name).catch(() => ({ code: null, stdout: "" }));
    if (code === notFound) return null;
    const secret = stdout.trim();
    if (code !== 0) throw new CredentialFailure(code === damaged);
    if (!secretShape.test(secret)) throw new CredentialFailure(true);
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
    async add(name, secret) {
      if (!nameShape.test(name) || !secretShape.test(secret)) throw new CredentialFailure();
      await tool.add(name, secret).catch(() => undefined);
      const stored = await get(name);
      if (!stored) throw new CredentialFailure();
      return stored;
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
export function keychainStore(run: Run, service: string): SharedStore {
  const tool = "/usr/bin/security";
  return native({
    read: name => run(tool, ["find-generic-password", "-a", name, "-s", service, "-w"], ""),
    write: (name, secret) => run(tool, ["-i"], `add-generic-password -U -a ${name} -s ${service} -w ${secret}\n`),
    // Without -U the tool refuses an entry that exists.
    add: (name, secret) => run(tool, ["-i"], `add-generic-password -a ${name} -s ${service} -w ${secret}\n`),
    remove: name => run(tool, ["delete-generic-password", "-a", name, "-s", service], "")
  });
}

// Windows data protection for the signed-in user. Each script is a constant
// without double quotes. The entry name and the secret arrive on stdin, both
// plain ASCII, one per line. With -Command PowerShell itself reads redirected
// stdin into $input, so that is the only place these scripts take it from.
// Reading the console as well would race with PowerShell for the same lines.
// Lines that did not arrive end the script before it looks for a file, so a
// lost name never reads as a missing entry.
export function dpapiScripts(service = product.service, folder = product.folder) {
  const prelude = (lines: number) => "$lines=@($input);$ErrorActionPreference='Stop';" +
    `if($lines.Count -ne ${lines}){exit 1};$name=[string]$lines[0];` +
    "if($name -cnotmatch '^[a-z0-9.]{1,80}\\z'){exit 1};" +
    "Add-Type -AssemblyName System.Security;" +
    "$scope=[Security.Cryptography.DataProtectionScope]::CurrentUser;" +
    `$salt=[Text.Encoding]::UTF8.GetBytes('${service}');` +
    `$path=[IO.Path]::Combine([Environment]::GetFolderPath('LocalApplicationData'),'AgentRelay','${folder}',$name+'.bin');`;
  return {
    read: prelude(1) + `if(-not [IO.File]::Exists($path)){exit ${notFound}};` +
      "$blob=[IO.File]::ReadAllBytes($path);" +
      `try{$plain=[Security.Cryptography.ProtectedData]::Unprotect($blob,$salt,$scope)}catch{exit ${damaged}};` +
      "[Console]::Out.Write([Text.Encoding]::UTF8.GetString($plain))",
    // The old entry stays whole until the new one is completely on disk.
    write: prelude(2) + "$secret=[string]$lines[1];if($secret -cnotmatch '^[a-f0-9]{64}\\z'){exit 1};" +
      "[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path));" +
      "$blob=[Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($secret),$salt,$scope);" +
      "$new=$path+'.new';$file=[IO.File]::Create($new);" +
      "try{$file.Write($blob,0,$blob.Length);$file.Flush($true)}finally{$file.Dispose()};" +
      "if([IO.File]::Exists($path)){[IO.File]::Replace($new,$path,[NullString]::Value)}else{[IO.File]::Move($new,$path)}",
    // A file of its own for each writer. Move refuses a target that exists.
    add: prelude(2) + "$secret=[string]$lines[1];if($secret -cnotmatch '^[a-f0-9]{64}\\z'){exit 1};" +
      "[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path));" +
      "$blob=[Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($secret),$salt,$scope);" +
      "$new=$path+'.'+[Guid]::NewGuid().ToString('N')+'.new';" +
      "try{$file=[IO.File]::Create($new);try{$file.Write($blob,0,$blob.Length);$file.Flush($true)}finally{$file.Dispose()};" +
      "[IO.File]::Move($new,$path)}finally{[IO.File]::Delete($new)}",
    remove: prelude(1) + "foreach($file in @($path,($path+'.new'))){if([IO.File]::Exists($file)){[IO.File]::Delete($file)}}"
  };
}

export function dpapiStore(run: Run, systemRoot: string, scripts: ReturnType<typeof dpapiScripts>): SharedStore {
  const shell = win32.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const call = (script: string, input: string) =>
    run(shell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], input);
  return native({
    read: name => call(scripts.read, name + "\n"),
    write: (name, secret) => call(scripts.write, `${name}\n${secret}\n`),
    add: (name, secret) => call(scripts.add, `${name}\n${secret}\n`),
    remove: name => call(scripts.remove, name + "\n")
  });
}

function unavailable(reason: string): SharedStore {
  const refuse = async () => { throw new CredentialFailure(); };
  return { capability: () => ({ available: false, reason }), get: refuse, set: refuse, add: refuse, delete: refuse };
}

// The only store a normal launch can get. No setting selects another one,
// and a platform without a supported store has no durable pairing. label is
// for the owner check and for the practice workspace of try/. It keeps their
// entries apart, so removing them can never reach a real pairing.
export function platformCredentialStore(host: {
  platform?: NodeJS.Platform;
  env?: Record<string, string | undefined>;
  run?: Run;
  label?: string;
} = {}): SharedStore {
  const { platform = process.platform, env = process.env, run = spawnRun, label } = host;
  if (label !== undefined && !/^[a-z0-9]{4,20}$/.test(label)) throw Error("Invalid check label");
  const { service, folder } = label === undefined ? product
    : { service: `${product.service}.check-${label}`, folder: "credentials-check-" + label };
  if (platform === "darwin") return keychainStore(run, service);
  if (platform === "win32") {
    const { SystemRoot } = env;
    if (!SystemRoot || !win32.isAbsolute(SystemRoot)) {
      return unavailable("Windows did not report where it is installed, so pairing secrets cannot be kept safely here.");
    }
    return dpapiStore(run, SystemRoot, dpapiScripts(service, folder));
  }
  return unavailable("Durable pairing needs the macOS Keychain or Windows data protection. " +
    "This computer has neither, so machines cannot be paired here.");
}
