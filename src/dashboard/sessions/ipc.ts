import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, lstatSync } from "node:fs";
import { connect } from "node:net";
import { join, win32 } from "node:path";
import { checkDirectory } from "../../paths.js";

// Where the task service listens on this computer. Both checks throw when
// the protection is not proven, so nothing is served or sent without it.
export type Endpoint = {
  address: string;
  // Before the state is used. create makes a missing directory private.
  directory(create: boolean): void;
  // The service calls this once it listens and before it accepts anybody. A
  // client calls it before it connects.
  channel(role: "service" | "client"): void;
  // Only on Windows. A client calls it after directory() and before channel(), whose check
  // takes seconds without a service and cannot say that there is none. Fails with ENOENT
  // then. It proves nothing: whatever is there still has to pass channel().
  present?(): Promise<void>;
};

// Runs one fixed program without a shell. Variable data goes through stdin.
export type Run = (file: string, args: readonly string[], input: string) => { code: number | null; stdout: string };
export type Host = { platform?: NodeJS.Platform; env?: Record<string, string | undefined>; run?: Run };

const system: Run = (file, args, input) => {
  const { status, stdout } = spawnSync(file, args,
    { input, encoding: "utf8", timeout: 15_000, maxBuffer: 4096, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  return { code: status, stdout: stdout ?? "" };
};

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

// Sends nothing and reads nothing. Only a missing pipe is a failure. All else, silence
// included, is left to the check of the pipe. Its own connection has ended by then, except
// after a silence: Windows can hold on to one for longer.
const present = (address: string) => new Promise<void>((done, failed) => {
  let missing: Error | undefined;
  const socket = connect(address);
  socket.setTimeout(2_000, () => { socket.destroy(); done(); });
  socket.once("connect", () => socket.destroy());
  socket.once("error", error => { if ((error as NodeJS.ErrnoException).code === "ENOENT") missing = error; });
  socket.once("close", () => missing ? failed(missing) : done());
});

function windows(directory: string, env: NonNullable<Host["env"]>, run: Run): Endpoint {
  const root = env.SystemRoot;
  if (!root || !win32.isAbsolute(root)) throw Error("Windows did not report where it is installed");
  const shell = win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  // One name for one directory, so a second service cannot listen beside the first.
  const name = "agentrelay-" + createHash("sha256")
    .update(win32.normalize(directory).toLowerCase()).digest("hex").slice(0, 32);
  function prove(script: string, value: string, problem: string) {
    const { code, stdout } = run(shell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
      Buffer.from(value).toString("base64") + "\n");
    if (code !== 0 || stdout !== "private") throw Error(problem);
  }
  const address = `\\\\.\\pipe\\${name}`;
  return {
    address,
    directory: create => prove(create ? windowsScripts.create : windowsScripts.inspect, directory,
      "Private user-owned directory required"),
    channel: () => prove(windowsScripts.pipe, name, "Private user-owned pipe required"),
    present: () => present(address)
  };
}

export function taskEndpoint(directory: string, host: Host = {}): Endpoint {
  const { platform = process.platform, env = process.env, run = system } = host;
  if (platform === "win32") return windows(directory, env, run);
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
