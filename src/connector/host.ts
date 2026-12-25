// Which chat uses this process, and what the connector says about it. All of
// it comes from the client and is a claim: it can restrict this process to one
// conversation, and it never grants anything.
import { homedir } from "node:os";
import { win32 } from "node:path";
import { Problem } from "./problem.js";

type Environment = Record<string, string | undefined>;
type Meta = Record<string, unknown> | undefined;
export type Wake = { route: "none" } | { route: "listen" } |
  { route: "claude-code"; session: string } | { route: "codex"; thread: string };
// The fields of the call hello.
export type About = {
  client: "claude-code" | "codex" | "antigravity" | "other"; version?: string; folder?: string; wake: Wake;
};
// conversation: absent when the client names none.
export type Chatter = { conversation?: string; about: About };
export type Caller = { meta: Meta; client: { name: string; version: string } | undefined };

// How Claude Code names itself in the MCP handshake. Seen in a terminal session,
// not in the VS Code panel. If the panel gives another name, a chat there is
// listed as "other" and is not woken.
export const claudeCodeName = "claude-code";
const claim = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
// Codex takes the name of a thread where its id goes, and a name is no proof of one.
const codexThread = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// A broken half of a character pair would make two ids give one key.
const broken = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const named = (value: unknown) => typeof value === "string" && !broken.test(value) && value.trim() ? value : undefined;

// Only these variables are read, each by its name. The environment of a client
// can hold tokens, so it is never listed, logged or passed on as a whole.
function fromEnvironment(env: Environment) {
  return { session: named(env.CLAUDE_CODE_SESSION_ID), folder: named(env.CLAUDE_PROJECT_DIR) };
}

// The top of the disk with the home folder says nothing about where a chat works, and as
// its folder it would keep every program in the home folder from being started. The top of
// another drive is a folder like any other.
function isTop(folder: string, platform: NodeJS.Platform, home: string) {
  if (folder === "/") return true;
  if (platform !== "win32") return false;
  // C:\\ and C:\. and \\?\C:\ are one folder, and none of it depends on where this runs.
  const plain = (path: string) => win32.normalize(path.replace(/^\\\\\?\\(?=[a-z]:\\)/i, "")).toLowerCase();
  const { root } = win32.parse(plain(home));
  return root !== "" && plain(folder) === root;
}

function describe({ meta, client }: Caller, env: Environment, workingFolder: string, platform: NodeJS.Platform, home: string): Chatter {
  const thread = named(meta?.threadId);
  const conversation = named(meta?.["antigravity.google/conversation_id"]);
  const { session, folder: project } = fromEnvironment(env);
  const version = client && /^[\x20-\x7e]{1,64}$/.test(client.version) ? { version: client.version } : {};
  const place = (folder: string) =>
    !isTop(folder, platform, home) && /^[^\p{Cc}\p{Cs}]{1,1024}$/u.test(folder) && folder.length <= 1024 ? { folder } : {};
  if (thread) {
    return { conversation: "codex " + thread, about: { client: "codex", ...version, ...place(workingFolder),
      wake: codexThread.test(thread) ? { route: "codex", thread } : { route: "none" } } };
  }
  if (conversation) {
    // The version in its handshake is not that of Antigravity, so none is shown.
    return { conversation: "antigravity " + conversation,
      about: { client: "antigravity", ...place(workingFolder), wake: { route: "listen" } } };
  }
  // Any program that was started from a terminal of Claude Code inherits its
  // variables. Taken for that chat, it would have the wrong one woken.
  if (session && client?.name === claudeCodeName) {
    return { conversation: "claude-code " + session, about: { client: "claude-code", ...version, ...place(project ?? workingFolder),
      wake: claim.test(session) ? { route: "claude-code", session } : { route: "none" } } };
  }
  return { about: { client: "other", ...version, ...place(workingFolder), wake: { route: "none" } } };
}

// Binds this process to the first conversation that calls it, as the AR1
// adapter does. The conversation comes from the client alone, never from an
// argument of a tool, because the key of the chat depends on it. Without a name from the client, the process itself is what
// separates two chats: the client starts one for each.
export function binding(env: Environment = process.env, workingFolder = process.cwd(), platform = process.platform, home = homedir()) {
  let owner: Chatter | undefined;
  return (caller: Caller) => {
    const seen = describe(caller, env, workingFolder, platform, home);
    owner ??= seen;
    if (owner.conversation !== seen.conversation) {
      throw new Problem("conversation_mismatch",
        "This connector belongs to another conversation. One connector serves one chat. Nothing was done.");
    }
    return owner;
  };
}
