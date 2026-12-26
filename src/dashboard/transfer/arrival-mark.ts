// Node cannot set the mark of macOS for a file that came from elsewhere (M43), so tools of the
// system do it, for a part with all that is in it. The service starts them, because the child that
// writes may start nothing. Only folders and plain files with one name are marked, because a second name
// can be that of a file elsewhere. No link is followed.
import { execFile } from "node:child_process";

// It goes to the part, looks whether it is there and is the right folder, and marks from there. So a
// link or another folder in its place gets no mark. The text is fixed. What differs comes as an
// argument: $1 the path of the part, $2 the number of its folder, $3 the mark.
const script = `cd -P -- "$1" || exit 3
[ "$(pwd -P)" = "$1" ] || exit 3
[ "$(/usr/bin/stat -f %i .)" = "$2" ] || exit 3
exec /usr/bin/find -x . "(" -type d -o -type f -links 1 ")" -exec /usr/bin/xattr -w -s com.apple.quarantine "$3" {} +`;

export function markPart(path: string, number: string, at: number, limit: number, signal?: AbortSignal, tool = "/bin/sh"): Promise<boolean> {
  // 0081: it was downloaded, and the system has not looked at it yet.
  const value = `0081;${Math.floor(at / 1000).toString(16)};AgentRelay;`;
  return new Promise(done => {
    execFile(tool, ["-c", script, "mark", path, number, value], { env: {}, cwd: "/", timeout: limit, killSignal: "SIGKILL", signal }, error => done(!error));
  });
}
