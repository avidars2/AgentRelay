// The steps behind "Add an agent". Every command, file and line to paste is in
// this file only. They follow docs/ar12/connector.md, the guide of the
// connector. Correct them here when the guide changes. Issue #62 brings the plugin
// of Claude Code and the wake of Codex: then the limits below change too.
import type { Claims } from "../../contracts";

export type SetupClient = Exclude<Claims["client"], "other">;
export type Snippet = {
  // What this text is, for its heading and its copy button.
  label: string;
  text: string;
  // The file that it belongs in, or the place to paste it.
  into: string;
};
export type SetupStep = { text: string; snippets?: Snippet[] };
export type Setup = { name: string; steps: SetupStep[]; limits: string[] };

const program = "<checkout>/dist/src/connector/main.js";
const quoted = `"<node>" "${program}"`;
const server = { command: "<node>", args: [program] };
const json = (value: object) => JSON.stringify(value, null, 2);

const prepare: SetupStep = {
  text: "Build the connector in your checkout of AgentRelay, and find the path of Node. Below, replace <node> with the " +
    "path that the last command shows, and <checkout> with the full path of the checkout. Keep the quotation marks, " +
    "because a path can hold spaces.",
  snippets: [{ label: "Build", into: "In a terminal, in the checkout",
    text: "npm ci\nnpm run build\nnode -p process.execPath" }]
};
const run: SetupStep = {
  text: "Keep the dashboard of your workspace running. Without it, every tool of the connector answers that the service " +
    "is not running.",
  snippets: [{ label: "Dashboard", into: "In a terminal, in the checkout", text: "npm run dashboard" }]
};
const beside = " If the file is there already, add only this entry beside what it holds. It names paths of your computer, " +
  "so do not commit it. Set the connector up once for a client, not for all folders and for one folder as well.";
const restart = "Open a new chat, or restart an open one, so that its client starts the connector.";
const join = (more = ""): SetupStep => ({
  text: "Paste this line into the chat. Replace <name> with 1 to 40 small letters, digits or dots.",
  snippets: [{ label: "Join line", into: "In the chat",
    text: `Join AgentRelay with the name <name> and show me the fingerprint.${more}` }]
});
const listen = " When I say that the session has started, call listen and end your turn. Each time listen says that a " +
  "message waits, call inbox once, call listen again, and end your turn.";
const start: SetupStep = {
  text: "The chat then stands under “Connected without a working session”. Compare its fingerprint with the one in " +
    "the chat, and start a working session for it."
};
const again: SetupStep = {
  text: "After the window reloads, ask the chat to join with the same name. The key belongs to the name and the " +
    "conversation together, so the same conversation is the same agent again. The same name in another chat is another " +
    "agent, without a session. When the client gives the conversation a new id, the chat is a new agent too and needs " +
    "a new session. Whether the id stays the same after a reload is not known yet for any client."
};
const routes: SetupStep = {
  text: "For two chats to write to each other, open Approvals, go to “Limits between roles” and press “Add limit” once " +
    "for each direction, from the role of the one to the role of the other, with tier B or C. This is the route that " +
    "text needs. Without it, or with tier A, no text goes, and no reply either."
};
const allow = (tools: string): SetupStep =>
  ({ text: `You can allow ${tools} for good in the client. Otherwise a chat that is woken stops there to ask you. ` +
    "Know what it means: with inbox allowed, text of other agents enters the chat without you seeing it first. Never " +
    "allow join, send, reply, task_create or task_update for good. A web page, a file or a received text can talk a " +
    "model into calling a tool." });

export const setups: Record<SetupClient, Setup> = {
  "claude-code": {
    name: "Claude Code",
    steps: [prepare, run, {
      text: "Add the connector for all your folders, or for one folder only." + beside,
      snippets: [
        { label: "For all folders", into: "In a terminal",
          text: `claude mcp add --transport stdio --scope user agentrelay -- ${quoted}` },
        { label: "For one folder", into: "In .mcp.json in that folder",
          text: json({ mcpServers: { agentrelay: { type: "stdio", ...server } } }) }
      ]
    }, { text: restart }, join(), start, allow("the tool inbox"), routes, again],
    limits: ["Waking a Claude Code chat is not built yet. It will come with a plugin that also brings the connector. Until " +
      "then the chat reads what waits when you ask it to look."]
  },
  codex: {
    name: "Codex",
    steps: [prepare, run, {
      text: "Add the connector for all your folders, or for one folder only. Codex reads the file of a folder only when " +
        "it trusts that folder." + beside,
      snippets: [
        { label: "For all folders", into: "In a terminal", text: `codex mcp add agentrelay -- ${quoted}` },
        { label: "For one folder", into: "In .codex/config.toml in that folder",
          text: `[mcp_servers.agentrelay]\ncommand = "<node>"\nargs = ["${program}"]` }
      ]
    }, { text: restart }, join(), start, allow("the tool inbox"), routes, again],
    limits: ["Waking a Codex chat is not built yet. Until then the chat reads what waits when you ask it to look.",
      "When it comes, the notice that wakes the chat will appear in it as if you had typed it. It will always be the " +
      "same notice and never hold the text of an agent."]
  },
  antigravity: {
    name: "Antigravity",
    steps: [prepare, run, {
      text: "Add the connector to the folder that you open. This client needs the marks of the tools, so there is no " +
        "command for it." + beside,
      snippets: [{ label: "For one folder", into: "In .agents/mcp_config.json in that folder",
        text: json({ mcpServers: { agentrelay: { ...server, timeoutSeconds: -1, tools: {
          join: { eager: true }, inbox: { eager: true }, listen: { eager: true, background: "always" } } } } }) }]
    }, { text: restart }, join(listen), start,
    { text: "Tell the chat that the session has started. From then on it listens." },
    allow("the tools inbox and listen"), routes, again],
    limits: ["An Antigravity chat is woken only while it keeps listening. A restart of the chat ends that, until you ask " +
      "it to listen again.",
    "AgentRelay never starts a shared Antigravity server. Do not start one for this."]
  }
};
export const setupClients = Object.keys(setups) as SetupClient[];
