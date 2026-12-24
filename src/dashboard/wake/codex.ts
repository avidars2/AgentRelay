// Asks Codex to start a turn in one thread. The only thing that is passed on
// is the fixed notice. That the program ran proves nothing about the chat.
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { notice } from "../../connector/chat.js";

const thread = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const timeLimitMs = 15_000;
// What the program needs to find itself, its home and its sign-in. The rest of
// the environment, which can hold tokens, stays here.
const passed = ["PATH", "HOME", "USER", "LOGNAME", "TMPDIR", "LANG", "LC_ALL", "CODEX_HOME",
  "SystemRoot", "ComSpec", "PATHEXT", "TEMP", "TMP", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA"];

// Starts the program and returns how to end it early. notStarted is called
// when it never ran, so nothing was asked.
export type AskCodex = (id: string, notStarted: () => void) => () => void;

export function codexQueue(program: string, env: NodeJS.ProcessEnv = process.env): AskCodex {
  return (id, notStarted) => {
    // Checked when the chat named it, and again where it becomes an argument.
    if (!thread.test(id)) throw Error("Not a thread id");
    const child = spawn(program, ["queue", "--thread", id, "--message", notice], {
      shell: false, stdio: "ignore", windowsHide: true, cwd: homedir(), timeout: timeLimitMs, killSignal: "SIGKILL",
      env: Object.fromEntries(passed.flatMap(name => env[name] === undefined ? [] : [[name, env[name]]]))
    });
    child.on("error", () => { if (child.pid === undefined) notStarted(); });
    child.unref();
    return () => { child.kill("SIGKILL"); };
  };
}
