// Asks Codex to start a turn in one thread. The only thing that is passed on
// is the fixed notice. That the program ran proves nothing about the chat.
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { notice } from "../../connector/chat.js";
import { codexThread } from "../text/client-frames.js";

const timeLimitMs = 15_000;
// What the program needs to find itself, its home and its sign-in. The rest of
// the environment, which can hold tokens, stays here.
const passed = ["PATH", "HOME", "USER", "LOGNAME", "TMPDIR", "LANG", "LC_ALL", "CODEX_HOME",
  "SystemRoot", "ComSpec", "PATHEXT", "TEMP", "TMP", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA"];

// Starts the program and returns how to end it early. notStarted is called
// when it never ran, so nothing was asked. failed: when it ran and ended by itself with
// a failure, or by a signal from elsewhere. Not when it was ended here.
export type AskCodex = (id: string, notStarted: () => void, failed?: () => void) => () => void;

export function codexQueue(program: string, env: NodeJS.ProcessEnv = process.env, limitMs = timeLimitMs,
  // The folders where the program looks for others.
  path = env.PATH): AskCodex {
  return (id, notStarted, failed) => {
    // Checked when the chat named it, and again where it becomes an argument.
    if (!codexThread.test(id)) throw Error("Not a thread id");
    // An installed "codex" can be a launcher with the real program as its child,
    // so it gets a process group of its own that ends as a whole.
    const group = process.platform !== "win32";
    const child = spawn(program, ["queue", "--thread", id, "--message", notice], {
      shell: false, stdio: "ignore", windowsHide: true, cwd: homedir(), detached: group,
      env: { ...Object.fromEntries(passed.flatMap(name => env[name] === undefined ? [] : [[name, env[name]]])),
        ...path === undefined ? {} : { PATH: path } }
    });
    let over = child.pid === undefined;
    function end() {
      // Once it has ended, its number may belong to another program.
      if (over) return;
      over = true;
      clearTimeout(limit);
      try {
        if (group) process.kill(-child.pid!, "SIGKILL");
        else child.kill("SIGKILL");
      } catch { /* It ended just now. */ }
    }
    const limit = setTimeout(end, limitMs);
    limit.unref();
    child.on("exit", code => {
      const ended = over;
      over = true;
      clearTimeout(limit);
      // The code is null after a signal.
      if (!ended && code !== 0) failed?.();
    });
    child.on("error", () => { if (child.pid === undefined) { clearTimeout(limit); notStarted(); } });
    child.unref();
    return end;
  };
}
