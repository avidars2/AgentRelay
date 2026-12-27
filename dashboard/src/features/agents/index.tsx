// Agents, hierarchy and controlled handoffs (#28).
//
// The shell finds `sections` and shows `Agents` as the Agents section. A design
// can also place the parts below in its own overview:
//
//   AgentHierarchy  directed delegation tree, built from reportsTo
//   AgentList       every agent with machine, provider, model, usage and work
//   AgentDetail     everything reported about selection.agent, its current
//                   work with links to verification evidence, and its actions
//   AgentRoles      who is primary and supporting per role, and the places to
//                   drop an agent on
//   AgentClients    connected clients without a working session, with the
//                   flow that starts one
//   AgentWaking     waking and the limits for texts of the whole workspace
//   RolePrompts     what the service tells the chats of each role, with the dialogs
//                   that change it
//   RolePromptLink  leads there from another place
//   AgentChats      short list of the chats that joined, for an overview: how
//                   text reaches each one and what waits
//   LetGoOn         button and dialog that let the agents go on that a limit stopped
//   AddAgent        button that opens the steps for joining a chat. Their text
//                   is in add-agent.ts
//   AgentActions    optional wrapper. Parts inside the same wrapper share one
//                   dialog and one drag, so an agent can be dragged from the
//                   list onto the roles. A part outside any wrapper works alone.
//
// Every part reads the workspace through useWorkspace, selects with
// select({ agent }) and takes no required props. Role change and replacement
// start from a drag or from the actions menu of an agent. Both open the same
// ActionDialog with the same preview, and nothing is sent before the operator
// confirms it. This feature owns the intents grant, role, replace, pause, wake,
// wake_all, chain, chain_resume, unattended, write_limit, text_wait, role_prompt, role_reminder and the agent side of handoff. Tier and routes are in Approvals, session
// extension and revoke are in Machines. The detail view links to both.
//
// Styles are in agents.css, in the components layer, and use only the theme
// tokens of styles/tokens.css. A design restyles the parts through the
// classes that start with "agent".
import "./agents.css";
import type { FeatureModule } from "../../shared/registry";
import { Agents } from "./section";

export { AgentActions } from "./actions";
export { AddAgent } from "./add-agent-dialog";
export { AgentChats, AgentWaking, EndedChains } from "./chats";
export { AgentDetail } from "./detail";
export { GoOnFromAfar, LetGoOn } from "./go-on";
export { RolePromptLink, RolePrompts } from "./role-prompts";
export { AgentClients, AgentHierarchy, AgentList, AgentRoles } from "./views";

export const sections: FeatureModule["sections"] = { Agents };
