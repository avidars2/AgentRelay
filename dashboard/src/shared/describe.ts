import type { Intent, WorkspaceView } from "../contracts";
import { plainLine, plainText } from "./plain-text";
import { secretMessage, secretsIn } from "./secret";

const short = (text: string) => plainLine(text, 60);

// The action and its target in a few words, to tell one request from another.
export function describeIntent(view: WorkspaceView, intent: Intent): string {
  const agent = (id: string) => view.agents.find(item => item.id === id)?.name ?? view.past?.find(item => item.id === id)?.name ?? id;
  const task = (id: string) => `“${short(view.tasks.find(item => item.id === id)?.title ?? id)}”`;
  switch (intent.kind) {
    case "freeze": return intent.enabled ? "Freeze all" : "Resume all";
    case "decide": return `${intent.approved ? "Approve" : "Reject"} ${task(intent.taskId)}`;
    case "message": return `${secretsIn(intent.text).length ? `${secretMessage},` : `Message “${short(intent.text)}”`} to ${intent.to.kind === "agent" ? agent(intent.to.id)
      : intent.to.kind === "role" ? `the ${intent.to.role} role` : intent.to.ids.map(agent).join(", ")}`;
    case "create": return `Create task “${short(intent.task.title)}”`;
    case "grant": return `Start a working session for ${plainText(intent.name)}`;
    case "role": return `Change the role of ${agent(intent.agentId)} to ${intent.primary ? "primary " : ""}${intent.role}`;
    case "replace": return `Replace ${agent(intent.agentId)} with ${agent(intent.replacementId)}`;
    case "tier": return `Set tier ${intent.tier} for ${agent(intent.agentId)}`;
    case "route": return `Set the role communication limit from ${intent.from} to ${intent.to}`;
    case "pause": return `${intent.paused ? "Pause" : "Resume"} ${agent(intent.agentId)}`;
    case "session": return `Extend the working session of ${agent(intent.agentId)}`;
    case "revoke": return `Revoke the working session of ${agent(intent.agentId)}`;
    case "remove": return `Remove ${agent(intent.agentId)} from the list`;
    case "wake": return intent.enabled ? `Allow up to ${intent.perHour} wake-ups an hour for ${agent(intent.agentId)}`
      : `Turn waking off for ${agent(intent.agentId)}`;
    case "wake_all": return `Turn waking ${intent.enabled ? "on" : "off"} in the whole workspace`;
    case "wake_total": return `Allow up to ${intent.perHour} wake-ups an hour in the whole workspace`;
    case "inbox_hold": return `Let a look at the inbox get messages once in ${intent.minutes} minutes at a limit`;
    case "forget_folder": return "Remove a remembered folder of a chat";
    case "chain": return `Set the limit of a chain to ${intent.limit}`;
    case "chain_resume": return "Let agents go on writing to each other";
    case "own_restarts": return intent.perHour === null ? "Let your messages from your other computers always lift a limit here"
      : `Let your messages from your other computers lift a limit here up to ${intent.perHour} ${intent.perHour === 1 ? "time" : "times"} an hour`;
    case "unattended": return intent.hours === null ? "Stop chains at their limit again"
      : `Let agents work without you for ${intent.hours} ${intent.hours === 1 ? "hour" : "hours"}`;
    case "write_limit": return `Set the number of messages of one agent to ${intent.limit}`;
    case "text_wait": return `Let a message wait up to ${intent.hours} ${intent.hours === 1 ? "hour" : "hours"}`;
    case "role_prompt": return `${intent.prompt === null ? "Restore the default" : "Change the"} role prompt of the ${intent.role}`;
    case "role_reminder": return `Change the reminder of the ${intent.role}`;
    // No path and no name of a file, because this line can stay on the page (M20).
    case "folder_look": return "Look at a folder that may be approved";
    case "folder_add": return "Add an approved folder";
    case "folder_users": return "Change who may send from an approved folder";
    case "folder_secrets": return `Turn the secret check of an approved folder ${intent.enabled ? "on" : "off"}`;
    case "folder_remove": return "Remove an approved folder";
    case "transfer_allow": return intent.add === null ? "Allow a transfer once" : "Allow a transfer once and approve its folder";
    case "transfer_refuse": return intent.silence ? "Refuse a transfer and all further questions about files from this chat" : "Refuse a transfer";
    case "transfer_cancel": return "Cancel a transfer";
    case "record_clear": return "Clear the record of transfers";
    case "receive_from": return `${intent.enabled ? "Take files from" : "Take no files from"} ${view.machines.find(item => item.id === intent.machineId)?.name ?? intent.machineId}`;
    case "received_look": return "Look at a folder that may become the received folder";
    case "received_choose": return "Change the received folder";
    case "received_check": return "Test the received folder again";
    case "received_reserve": return `Keep ${Math.round(intent.bytes / 100_000_000) / 10} GB free on the drive of the received folder`;
    case "received_name": return "Give a received transfer its final name";
    case "received_delete": return "Delete a received transfer that has no final name";
    case "folder_check": return "Look at an approved folder again";
    case "transfer_limit": return `Set the limit of transfers in a row to ${intent.limit}`;
    case "device": return `${{ own: "Mark as your own computer:", disown: "Remove the mark as your own computer of", trust: "Trust", accept_change: "Accept the change of", revoke: "Revoke trust in",
      forget: "Forget" }[intent.action]} ${view.machines.find(item => item.id === intent.machineId)?.name ?? intent.machineId}`;
    case "handoff": return `Hand ${task(intent.taskId)} to ${agent(intent.target)}`;
    case "deliver": case "correct": case "cancel": case "interrupt": case "verify": case "resolve":
    case "reconcile": case "retire":
      return `${{ deliver: "Send", correct: "Correct", cancel: "Cancel", interrupt: "Interrupt", verify: "Confirm the result of",
        resolve: "Resolve the hold of", reconcile: "Settle the outcome of", retire: "Close" }[intent.kind]} ${task(intent.taskId)}`;
  }
}
