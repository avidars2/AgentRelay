// Onboarding steps as text the operator can copy and pass on. The text is
// the same for every workspace: it names no workspace and no machine, and
// no fingerprint, address, key or token ever belongs here. A step that
// cannot be done now is marked. The reason comes from the service and may
// name a machine, so it is shown in the page but never copied.
import {
  defaultSession, sessionPresets, type Capability, type IntentKind, type WorkspaceView
} from "../../contracts";
import { presetLabel } from "../machines/status";

export type Step = { text: string; unavailable?: string };
export type Guide = { title: string; steps: Step[] };

export const presetList = () => sessionPresets
  .map(ms => presetLabel(ms) + (ms === defaultSession ? " (default)" : ""))
  .join(", ").replace(/, ([^,]+)$/, " or $1");

export function onboarding(view: WorkspaceView, can: (kind: IntentKind) => Capability): Guide[] {
  const ready = view.machines.some(machine => machine.trust === "paired" && machine.connected);
  const step = (text: string, kind?: IntentKind): Step => {
    const able = kind ? can(kind) : undefined;
    return able && !able.available ? { text, unavailable: able.reason } : { text };
  };
  return [
    { title: "Add a machine to this workspace", steps: [
      step("Start AgentRelay on the new machine, on the same local network as the machine that hosts this workspace."),
      step("Open Machines in the dashboard. The new machine is listed as discovered. Discovery alone grants no access."),
      step("Compare the fingerprint on the screen of the new machine with the one shown in Machines. " +
        "Trust it only when both match.", "device"),
      step("Trust lets the machine connect. It never starts or renews a working session. Continue with the agent steps.")
    ] },
    { title: "Add an agent to this workspace", steps: [
      step("In Agents, choose Add an agent. It has the steps for Claude Code, Codex and Antigravity. AgentRelay starts no chat by itself."),
      step("Open the chat on a paired machine that is connected, and let it join." +
        (ready ? "" : " No paired machine is connected now. Add or reconnect one first.")),
      step("The client is listed in Agents and Machines as connected without a working session. It has no role, tier or work yet."),
      step(`In Agents, grant it a working session. Choose a name, a role, a tier and a length of ${presetList()}.`, "grant"),
      step("The working session ends by its time, unless you chose No end, which only a chat on this computer or on one marked as your own on both sides can have. Reconnecting or trusting a machine never renews it. Extend it in Machines when needed.", "session")
    ] }
  ];
}

export const guideText = (guide: Guide, preview: boolean) => [
  guide.title,
  ...preview ? ["This workspace is a preview with synthetic data. These steps reach no real machine or agent."] : [],
  ...guide.steps.map((step, index) =>
    `${index + 1}. ${step.text}${step.unavailable ? " This step is unavailable now. The dashboard shows why." : ""}`)
].join("\n");
