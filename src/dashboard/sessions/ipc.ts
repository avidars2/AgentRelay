import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, lstatSync, readdirSync } from "node:fs";
import { join, win32 } from "node:path";
import { checkDirectory } from "../../paths.js";

// Where the task service listens on this computer. Both checks throw when
// the protection is not proven, so nothing is served or sent without it. The code of the
// error is ENOENT when there is nothing there, so the service is not running.
export type Endpoint = {
  address: string;
  // Before the state is used. create makes a missing directory private.
  directory(create: boolean): void;
  // The service calls this once it listens and before it accepts anybody. A
  // client calls it before it connects.
  channel(role: "service" | "client"): void;
};

// Runs one fixed program without a shell. Variable data goes through stdin.
export type Run = (file: string, args: readonly string[], input: string) => { code: number | null; stdout: string };
// pipes: the names of all pipes of the computer.
export type Host = { platform?: NodeJS.Platform; env?: Record<string, string | undefined>; run?: Run; pipes?: () => string[] };

const system: Run = (file, args, input) => {
  const { status, stdout } = spawnSync(file, args,
    { input, encoding: "utf8", timeout: 15_000, maxBuffer: 4096, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  return { code: status, stdout: stdout ?? "" };
};

// Reads the folder of the pipes and opens none of them. A test of Node does the same on
// Windows. Whether every pipe is always in it was not tried.
const listed = () => readdirSync("\\\\.\\pipe\\");

// Constant scripts without double quotes. The path or pipe name arrives on
// stdin as base64, so that no code page can change it. Only this user, the
// system and administrators count as private. Anyone else ends the script
// with an error, and only the last line prints the answer that is expected.
const prelude = "$ErrorActionPreference='Stop';" +
  "$value=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadLine()));" +
  "$sid=[Security.Principal.SecurityIdentifier];$me=[Security.Principal.WindowsIdentity]::GetCurrent().User;" +
  "$trusted=@($me.Value,'S-1-5-18','S-1-5-32-544');";
const verified = "[Console]::Out.Write('private')";
// A mapped network drive has a letter too, so the kind of drive is asked.
const local = "if((New-Object IO.DriveInfo $value.Substring(0,2)).DriveType -ne [IO.DriveType]::Fixed){exit 3};";
const inspect = prelude + local +
  "$folder=New-Object IO.DirectoryInfo $value;" +
  "if(-not $folder.Exists -or ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint)){exit 3};" +
  "$acl=$folder.GetAccessControl();" +
  "if($trusted -notcontains $acl.GetOwner($sid).Value){exit 3};" +
  "foreach($rule in $acl.GetAccessRules($true,$true,$sid)){" +
  "if($rule.AccessControlType -eq 'Allow' -and $trusted -notcontains $rule.IdentityReference.Value){exit 3}};" + verified;
export const windowsScripts = {
  inspect,
  // The access list is part of the creation, so the directory is never open.
  create: prelude + local +
    "if(-not [IO.Directory]::Exists($value)){" +
    "$own=New-Object Security.AccessControl.DirectorySecurity;$own.SetOwner($me);$own.SetAccessRuleProtection($true,$false);" +
    "$own.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule(" +
    "$me,'FullControl','ContainerInherit,ObjectInherit','None','Allow')));" +
    "[void][IO.Directory]::CreateDirectory($value,$own)};" + inspect.slice((prelude + local).length),
  // Windows lets everyone open a new pipe for reading. Writing, or another
  // owner, means that somebody else could send commands or pose as the service.
  pipe: prelude +
    "$pipe=New-Object IO.Pipes.NamedPipeClientStream('.',$value,[IO.Pipes.PipeDirection]::InOut);$pipe.Connect(3000);" +
    "$acl=$pipe.GetAccessControl();$pipe.Dispose();" +
    "if($trusted -notcontains $acl.GetOwner($sid).Value){exit 3};" +
    "$more=[int][IO.Pipes.PipeAccessRights]'WriteData,WriteAttributes,WriteExtendedAttributes,CreateNewInstance," +
    "Delete,ChangePermissions,TakeOwnership';" +
    "foreach($rule in $acl.GetAccessRules($true,$true,$sid)){" +
    "if($rule.AccessControlType -eq 'Allow' -and $trusted -notcontains $rule.IdentityReference.Value -and " +
    "([int]$rule.PipeAccessRights -band $more)){exit 3}};" + verified
} as const;

function windows(directory: string, env: NonNullable<Host["env"]>, run: Run, pipes: () => string[]): Endpoint {
  const root = env.SystemRoot;
  if (!root || !win32.isAbsolute(root)) throw Error("Windows did not report where it is installed");
  const shell = win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  // One name for one directory, so a second service cannot listen beside the first.
  const name = "agentrelay-" + createHash("sha256")
    .update(win32.normalize(directory).toLowerCase()).digest("hex").slice(0, 32);
  // missing: asked only after the check has failed, and only for the words and the code of
  // the error. Whatever it says, the place stays refused.
  function prove(script: string, value: string, problem: string, missing = () => false) {
    const { code, stdout } = run(shell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
      Buffer.from(value).toString("base64") + "\n");
    if (code === 0 && stdout === "private") return;
    let none = false;
    try { none = missing(); } catch { /* It cannot be told. */ }
    throw none ? Object.assign(Error(`${problem}. There is none, so the service is not running`), { code: "ENOENT" }) : Error(problem);
  }
  // A link that leads nowhere is there. One that may not be looked at gives another code.
  function noDirectory() {
    try { lstatSync(directory); return false; } catch (error) { return (error as NodeJS.ErrnoException).code === "ENOENT"; }
  }
  // Windows always has pipes of its own, so an empty list says nothing. As far as is known
  // it opens a pipe whatever the case of its name, so one in other case is there too.
  function noPipe() {
    const names = pipes();
    return names.length > 0 && !names.some(item => item.toLowerCase() === name);
  }
  return {
    address: `\\\\.\\pipe\\${name}`,
    directory: create => prove(create ? windowsScripts.create : windowsScripts.inspect, directory,
      "Private user-owned directory required", create ? undefined : noDirectory),
    channel: role => prove(windowsScripts.pipe, name, "Private user-owned pipe required", role === "client" ? noPipe : undefined)
  };
}

export function taskEndpoint(directory: string, host: Host = {}): Endpoint {
  const { platform = process.platform, env = process.env, run = system, pipes = listed } = host;
  if (platform === "win32") return windows(directory, env, run, pipes);
  const address = join(directory, "tasks.sock");
  if (Buffer.byteLength(address) > 103) throw Error("Socket path too long");
  return {
    address,
    directory(create) {
      checkDirectory(directory, create);
      // Listening follows a link, which could lead out of the directory.
      if (lstatSync(address, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error("Socket path must not be a link");
    },
    // The private directory already keeps other users away from the socket.
    channel(role) { if (role === "service") chmodSync(address, 0o600); }
  };
}
