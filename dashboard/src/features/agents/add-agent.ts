// The steps behind "Add an agent". Every command, file and line to paste is in
// this file only. They follow docs/ar12/connector.md, the guide of the
// connector, and docs/ar12/wake.md. Correct them here when a guide changes.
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
export type Setup = {
  name: string;
  // How the chat is woken, and what has to be known before the first step.
  limits: string[];
  once: SetupStep[];
  each: SetupStep[];
  know: SetupStep[];
};
export const parts = [["once", "Once on this computer"], ["each", "For each chat"], ["know", "Good to know"]] as const;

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
  text: "Paste this line into the chat. Replace <name> with 1 to 40 small letters, digits or dots. A join with a " +
    "name keeps its key in the Keychain, or in the data protection of Windows. That has not been tried with a real client yet.",
  snippets: [{ label: "Join line", into: "In the chat",
    text: `Join AgentRelay with the name <name> and show me the fingerprint.${more}` }]
});
const listen = " When I say that the session has started, call listen and end your turn. Each time listen says that a " +
  "message waits, call inbox once, call listen again, and end your turn.";
const start: SetupStep = {
  text: "The chat then stands under “Connected without a working session”. Compare its fingerprint with the one in " +
    "the chat, and start a working session for it."
};
// What was seen on 2026-12-24 in terminal sessions, without a name. The VS Code
// panel, a window reload and a join with a name were not tried.
const again = (clear: string): SetupStep => ({
  text: "After you close and resume a chat, ask it to join with the same name. The key belongs to the name and the " +
    "conversation together, and in terminal sessions the conversation kept its id, so it should be the same agent again. " +
    `The same name in another chat is another agent, without a session. ${clear} A reload of the VS Code window has not been tried.`
});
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
    once: [prepare, run, {
      text: "To have the chat woken, add the plugin to the folder that you open. It brings the connector. Replace <folder> " +
        "with the full path of that folder. Then reload the window and trust the folder. The plugin holds paths of your " +
        "computer, so do not commit it. After an update of AgentRelay, run the command again.",
      snippets: [{ label: "Plugin for one folder", into: "In a terminal",
        text: 'node "<checkout>/plugins/install.mjs" --out "<folder>/.claude/skills/agentrelay"' }]
    }, {
      text: "Or add only the connector, for all your folders or for one folder. A chat that joins this way is not woken. " +
        "Use this or the plugin, not both: otherwise the chat has two connectors, and only an agent that joined through " +
        "the one of the plugin is woken." + beside,
      snippets: [
        { label: "For all folders", into: "In a terminal",
          text: `claude mcp add --transport stdio --scope user agentrelay -- ${quoted}` },
        { label: "For one folder", into: "In .mcp.json in that folder",
          text: json({ mcpServers: { agentrelay: { type: "stdio", ...server } } }) }
      ]
    }],
    each: [{ text: restart }, join(), start],
    know: [allow("the tool inbox"), routes, again("After /clear, or /resume to another chat in the same window, Claude Code " +
      "keeps the old agent. The other conversation then has its session and its tier, and is the one that is woken.")],
    limits: ["The AgentRelay plugin wakes a Claude Code chat. With the connector alone, the chat reads what waits when you " +
      "ask it to look."]
  },
  codex: {
    name: "Codex",
    once: [prepare, run, {
      text: "Add the connector for all your folders, or for one folder only. Codex reads the file of a folder only when " +
        "it trusts that folder." + beside,
      snippets: [
        { label: "For all folders", into: "In a terminal", text: `codex mcp add agentrelay -- ${quoted}` },
        { label: "For one folder", into: "In .codex/config.toml in that folder",
          text: `[mcp_servers.agentrelay]\ncommand = "<node>"\nargs = ["${program}"]` }
      ]
    }],
    each: [{ text: restart }, join(), start],
    know: [{
      text: "When codex is only inside the VS Code extension, start the dashboard with its full path. On Windows name " +
        "the .exe.",
      snippets: [{ label: "Dashboard with the path of Codex", into: "In a terminal, in the checkout",
        text: 'npm run dashboard -- --codex "<absolute path>"' }]
    }, allow("the tool inbox"), routes, again("After /clear, Codex starts a new agent, which needs a new session.")],
    limits: ["The service wakes a Codex chat itself, with the command codex queue. You set up nothing for it when a " +
      "terminal finds the command codex.",
    "The notice that wakes the chat appears in it as if you had typed it. It is always the same notice and never holds " +
      "the text of an agent.",
    "A Codex chat should not call listen. The end of that call starts no turn there."]
  },
  antigravity: {
    name: "Antigravity",
    once: [prepare, run, {
      text: "Add the connector to the folder that you open. This client needs the marks of the tools, so there is no " +
        "command for it." + beside,
      snippets: [{ label: "For one folder", into: "In .agents/mcp_config.json in that folder",
        text: json({ mcpServers: { agentrelay: { ...server, timeoutSeconds: -1, tools: {
          join: { eager: true }, inbox: { eager: true }, listen: { eager: true, background: "always" } } } } }) }]
    }],
    each: [{ text: restart }, join(listen), start,
      { text: "Tell the chat that the session has started. From then on it listens." }],
    know: [allow("the tools inbox and listen"), routes, again("After /clear, the connector refuses the new conversation until " +
      "you restart Antigravity. The old one goes on being woken, without you seeing it, until the new one is asked to join. " +
      "That join is refused, but it ends the listening of the old one.")],
    limits: ["An Antigravity chat is woken only while it keeps listening. A restart of the chat ends " +
      "that, until you ask it to listen again.",
    "AgentRelay never starts a shared Antigravity server. Do not start one for this."]
  }
};
// For a chat that joined on another computer, by part 3 of docs/ar12/frames.md.
export const paired = [
  "Pair the other computer with this one in Machines. Its dashboard has to run too.",
  "The chat joins there, with the steps above on that computer, and its operator starts a session for it there. Only then " +
    "does it appear here, under “Connected without a working session”, and you start a session for it here as well.",
  "In the same way your own chat appears there after it has a session here, and the operator there starts one for it.",
  "Text goes only where both computers allow it: each needs a limit for that direction with tier B or C.",
  "If both computers are yours alone, open each one in Machines on the other’s dashboard and mark it as your own. Then a session " +
    "on its own computer is enough for a chat, and a limit on either one.",
  "Tasks never go to such a chat, only its own computer wakes it, and it can be primary here only as reviewer."
];
export const setupClients = Object.keys(setups) as SetupClient[];
