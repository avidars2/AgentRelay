// Onboarding steps as text the operator can copy and pass on. It names the
// workspace and its machines and nothing else: no fingerprint, address, key
// or token ever belongs here. A step that cannot be done now says why.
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
  const host = view.machines.find(machine => machine.host)?.name ?? "the machine that hosts this workspace";
  const ready = view.machines.filter(machine => machine.trust === "paired" && machine.connected).map(machine => machine.name);
  const step = (text: string, kind?: IntentKind): Step => {
    const able = kind ? can(kind) : undefined;
    return able && !able.available ? { text, unavailable: able.reason } : { text };
  };
  return [
    { title: `Add a machine to ${view.name}`, steps: [
      step(`Start AgentRelay on the new machine, on the same local network as ${host}.`),
      step("Open Machines in this dashboard. The new machine is listed as discovered. Discovery alone grants no access."),
      step("Compare the fingerprint on the screen of the new machine with the one shown in Machines. " +
        "Trust it only when both match.", "device"),
      step("Trust lets the machine connect. It never starts or renews a working session. Continue with the agent steps.")
    ] },
    { title: `Add an agent to ${view.name}`, steps: [
      step("Start the client of the agent on a paired machine that is connected. " + (ready.length
        ? `Paired and connected now: ${ready.join(", ")}.` : "No paired machine is connected now. Add or reconnect one first.")),
      step("The client is listed in Machines as connected without a working session. It has no role, tier or work yet."),
      step(`In Agents, grant it a working session. Choose a name, a role, a tier and a length of ${presetList()}.`, "grant"),
      step("The session ends on time. Reconnecting or trusting a machine never renews it. Extend it in Machines when needed.", "session")
    ] }
  ];
}

export const guideText = (guide: Guide, preview: boolean) => [
  guide.title,
  ...preview ? ["This workspace is a preview with synthetic data. These steps reach no real machine or agent."] : [],
  ...guide.steps.map((step, index) =>
    `${index + 1}. ${step.text}${step.unavailable ? ` Unavailable now: ${step.unavailable}` : ""}`)
].join("\n");
