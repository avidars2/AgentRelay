// Which chat uses this process, and what the connector says about it. All of
// it comes from the client and is a claim: it can restrict this process to one
// conversation, and it never grants anything.
import { Problem } from "./problem.js";

type Environment = Record<string, string | undefined>;
type Meta = Record<string, unknown> | undefined;
export type Wake = { route: "none" } | { route: "listen" } |
  { route: "claude-code"; session: string } | { route: "codex"; thread: string };
// The fields of the call hello.
export type About = {
  client: "claude-code" | "codex" | "antigravity" | "other"; version?: string; folder?: string; wake: Wake;
};
export type Caller = { meta: Meta; client: { name: string; version: string } | undefined };

const claim = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const named = (value: unknown) => typeof value === "string" && value.trim() ? value : undefined;

// Only these variables are read, each by its name. The environment of a client
// can hold tokens, so it is never listed, logged or passed on as a whole.
function fromEnvironment(env: Environment) {
  return { session: named(env.CLAUDE_CODE_SESSION_ID), folder: named(env.CLAUDE_PROJECT_DIR) };
}

function describe({ meta, client }: Caller, env: Environment, workingFolder: string): { conversation?: string; about: About } {
  const thread = named(meta?.threadId);
  const conversation = named(meta?.["antigravity.google/conversation_id"]);
  const { session, folder: project } = fromEnvironment(env);
  const version = client && /^[\x20-\x7e]{1,64}$/.test(client.version) ? { version: client.version } : {};
  const place = (folder: string) =>
    folder !== "/" && /^[^\p{Cc}]{1,1024}$/u.test(folder) && folder.length <= 1024 ? { folder } : {};
  if (thread) {
    return { conversation: "codex " + thread, about: { client: "codex", ...version, ...place(workingFolder),
      wake: claim.test(thread) ? { route: "codex", thread } : { route: "none" } } };
  }
  if (conversation) {
    return { conversation: "antigravity " + conversation,
      about: { client: "antigravity", ...version, ...place(workingFolder), wake: { route: "listen" } } };
  }
  // A client that was started from a terminal of Claude Code can inherit its
  // variables. One that gives another name for itself is not taken for it.
  if (session && !/codex|antigravity|gemini/i.test(client?.name ?? "")) {
    return { about: { client: "claude-code", ...version, ...place(project ?? workingFolder),
      wake: claim.test(session) ? { route: "claude-code", session } : { route: "none" } } };
  }
  return { about: { client: "other", ...version, ...place(workingFolder), wake: { route: "none" } } };
}

// Binds this process to the first conversation that calls it, as the AR1
// adapter does. Without a name from the client, the process itself is what
// separates two chats: the client starts one for each.
export function binding(env: Environment = process.env, workingFolder = process.cwd()) {
  let owner: { conversation?: string; about: About } | undefined;
  return (caller: Caller): About => {
    const seen = describe(caller, env, workingFolder);
    owner ??= seen;
    if (owner.conversation !== seen.conversation) {
      throw new Problem("conversation_mismatch",
        "This connector belongs to another conversation. One connector serves one chat. Nothing was done.");
    }
    return owner.about;
  };
}
