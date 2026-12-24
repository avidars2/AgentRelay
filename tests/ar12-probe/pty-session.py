#!/usr/bin/env python3
"""Runs one terminal client in a pseudo terminal that this program owns.

  pty-session.py <state-dir> -- <command> [args]
  pty-session.py <state-dir> --send <text>   types text into that session
  pty-session.py <state-dir> --key enter|esc|ctrl-c
  pty-session.py <state-dir> --screen        prints the last output as text

Every typed byte is recorded with its time in typed.jsonl, so that a wake can
be shown to have happened without typing. Only for clients started here.
One running session for each state folder.
"""
import fcntl, json, os, pty, re, select, shutil, signal, stat, struct, sys, termios, time
from datetime import datetime, timezone

KEYS = {"enter": "\r", "esc": "\x1b", "ctrl-c": "\x03"}
state = os.path.abspath(sys.argv[1])
fifo, raw = os.path.join(state, "keys"), os.path.join(state, "screen.raw")


def put(text):
    fd = os.open(fifo, os.O_WRONLY | os.O_NONBLOCK)  # fails when no session runs
    os.write(fd, text.encode())
    os.close(fd)


def screen():
    text = open(raw, "rb").read()[-60000:].decode("utf8", "replace")
    text = re.sub(r"\x1b\][^\x07\x1b]*(\x07|\x1b\\)", "", text)
    text = re.sub(r"\x1b\[\d*(;\d*)?[Hf]", "\n", text)
    text = re.sub(r"\x1b\[\d*C", " ", text)
    text = re.sub(r"\x1b\[[0-9;?<>=]*[ -/]*[@-~]|\x1b[()][A-Z0-9]|\x1b[=>78M]", "", text)
    lines = [line.rstrip() for line in text.replace("\r", "\n").split("\n")]
    return "\n".join(line for line in lines if line.strip())


def check(command):
    """Guards against mistakes. A wrapper script can still get past it."""
    def is_agy(word):  # by its own name, or by that of the program behind a link
        return "agy" in [os.path.basename(path).lower() for path in (word, os.path.realpath(shutil.which(word) or word))]
    at = next((n for n, word in enumerate(command) if is_agy(word)), None)
    if at is not None:
        options = [word.split("=")[0] for word in command[at + 1:]]
        if "--no-server" not in command or any(o in ("server", "agentview", "--server") or o.startswith("--hub") for o in options) \
                or any(word.startswith("--no-server=") for word in command):
            sys.exit("Refused. agy runs here only with --no-server: a shared server resumes the user's own conversations.")
    pid = os.path.join(state, "pid")
    if os.path.lexists(pid):
        try:
            os.kill(int(open(pid).read()), 0)
        except ProcessLookupError:
            pass  # that session ended
        except (ValueError, OSError):
            sys.exit(f"Refused. {pid} is not the file of an ended session.")
        else:
            sys.exit(f"Refused. The process in {pid} still runs. Use another state folder.")
    if os.path.lexists(fifo) and not stat.S_ISFIFO(os.lstat(fifo).st_mode):
        sys.exit(f"Refused. {fifo} is not a key channel of this program.")


def run(command):
    check(command)
    os.makedirs(state, mode=0o700, exist_ok=True)
    if os.path.lexists(fifo):
        os.remove(fifo)
    os.mkfifo(fifo, 0o600)
    # The client must not think that it runs inside another agent.
    env = {k: v for k, v in os.environ.items() if not re.match(r"(CLAUDE|CODEX|ANTIGRAVITY|AGY|VSCODE|AI_AGENT)", k)}
    env["TERM"] = "xterm-256color"
    pid, fd = pty.fork()
    if pid == 0:
        os.execvpe(command[0], command, env)
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", 45, 150, 0, 0))
    with open(os.path.join(state, "pid"), "w") as f:
        f.write(f"{pid}\n")
    signal.signal(signal.SIGTERM, lambda *_: os.kill(pid, signal.SIGTERM))
    keys = os.open(fifo, os.O_RDWR | os.O_NONBLOCK)
    out, typed = open(raw, "wb", buffering=0), open(os.path.join(state, "typed.jsonl"), "a", buffering=1)
    while True:
        ready, _, _ = select.select([fd, keys], [], [])
        if fd in ready:
            try:
                data = os.read(fd, 65536)
            except OSError:
                data = b""
            if not data:
                break
            out.write(data)
            # Answers that a real terminal gives by itself. Not typed input.
            if b"\x1b[6n" in data:
                os.write(fd, b"\x1b[1;1R")
            if b"\x1b[c" in data:
                os.write(fd, b"\x1b[?62;22c")
            if b"\x1b]11;?" in data:
                os.write(fd, b"\x1b]11;rgb:0000/0000/0000\x1b\\")
            if b"\x1b]10;?" in data:
                os.write(fd, b"\x1b]10;rgb:ffff/ffff/ffff\x1b\\")
        if keys in ready:
            data = os.read(keys, 4096)
            typed.write(json.dumps({"t": datetime.now(timezone.utc).isoformat(), "typed": data.decode("utf8", "replace")}) + "\n")
            os.write(fd, data)
    _, status = os.waitpid(pid, 0)
    os.remove(fifo)
    os.remove(os.path.join(state, "pid"))
    print(f"exit {os.waitstatus_to_exitcode(status)}")


if sys.argv[2] == "--":
    run(sys.argv[3:])
elif sys.argv[2] == "--send":
    put(sys.argv[3])
elif sys.argv[2] == "--key":
    put(KEYS[sys.argv[3]])
elif sys.argv[2] == "--screen":
    print(screen())
else:
    sys.exit(__doc__)
