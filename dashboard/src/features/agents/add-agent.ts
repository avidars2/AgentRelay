// The steps behind "Add an agent". Every command, file and line to paste is in
// this file only. They follow docs/ar12/connector.md, the guide of the
// connector. Correct them here when the guide changes.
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
const server = { command: "<node>", args: [program] };
const json = (value: object) => JSON.stringify(value, null, 2);

const prepare: SetupStep = {
  text: "Build the connector in your checkout of AgentRelay, and find the path of Node. Below, replace <node> with the " +
    "path that the last command shows, and <checkout> with the full path of the checkout.",
  snippets: [{ label: "Build", into: "In a terminal, in the checkout",
    text: "npm ci\nnpm run build\nnode -p process.execPath" }]
};
const restart = "Open a new chat, or restart an open one, so that its client starts the connector.";
const join = (more = ""): SetupStep => ({
  text: "Paste this line into the chat. Replace <name> with 1 to 40 small letters, digits or dots, and use one name for one chat.",
  snippets: [{ label: "Join line", into: "In the chat",
    text: `Join AgentRelay with the name <name> and show me the fingerprint.${more}` }]
});
const listen = " When I say that the session has started, call listen and end your turn. Each time listen says that a " +
  "message waits, call inbox once, call listen again, and end your turn.";
const start: SetupStep = {
  text: "The chat then stands under “Connected without a working session”. Compare its fingerprint with the one in " +
    "the chat, and start a working session for it."
};
const routes: SetupStep = {
  text: "For two chats to write to each other, add a route for each direction under Approvals, with tier B or C. " +
    "Without a route, no text between them is sent."
};
const allow = (tools: string): SetupStep =>
  ({ text: `Allow ${tools} in the settings of the client. Otherwise a chat that is woken stops to ask you.` });

export const setups: Record<SetupClient, Setup> = {
  "claude-code": {
    name: "Claude Code",
    steps: [prepare, {
      text: "Add the connector for all your folders, or for one folder only.",
      snippets: [
        { label: "For all folders", into: "In a terminal",
          text: `claude mcp add --transport stdio --scope user agentrelay -- <node> ${program}` },
        { label: "For one folder", into: "In .mcp.json in that folder",
          text: json({ mcpServers: { agentrelay: { type: "stdio", ...server } } }) }
      ]
    }, { text: restart }, join(), start, allow("the tool inbox"), routes],
    limits: ["Only the connector is added here. Waking a Claude Code chat also needs the AgentRelay plugin. Without it, " +
      "the chat reads what waits when you ask it to look."]
  },
  codex: {
    name: "Codex",
    steps: [prepare, {
      text: "Add the connector for all your folders, or for one folder only. Codex reads the file of a folder only when " +
        "it trusts that folder.",
      snippets: [
        { label: "For all folders", into: "In a terminal", text: `codex mcp add agentrelay -- <node> ${program}` },
        { label: "For one folder", into: "In .codex/config.toml in that folder",
          text: `[mcp_servers.agentrelay]\ncommand = "<node>"\nargs = ["${program}"]` }
      ]
    }, { text: restart }, join(), start, allow("the tool inbox"), routes],
    limits: ["The notice that wakes a Codex chat appears in that chat as if you had typed it. It is always the same " +
      "notice and never holds the text of an agent."]
  },
  antigravity: {
    name: "Antigravity",
    steps: [prepare, {
      text: "Add the connector to the folder that you open. This client needs the marks of the tools, so there is no " +
        "command for it.",
      snippets: [{ label: "For one folder", into: "In .agents/mcp_config.json in that folder",
        text: json({ mcpServers: { agentrelay: { ...server, timeoutSeconds: -1, tools: {
          join: { eager: true }, inbox: { eager: true }, listen: { eager: true, background: "always" } } } } }) }]
    }, { text: restart }, join(listen), start,
    { text: "Tell the chat that the session has started. From then on it listens." },
    allow("the tools inbox and listen"), routes],
    limits: ["An Antigravity chat is woken only while it keeps listening. A restart of the chat ends that, until you ask " +
      "it to listen again.",
    "AgentRelay never starts a shared Antigravity server. Do not start one for this."]
  }
};
export const setupClients = Object.keys(setups) as SetupClient[];
