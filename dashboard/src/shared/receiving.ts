// The received folder and the switch for receiving (AR7), in words. The page and the bell say the same.
import type { ReceivedView, ReceivesFrom, WorkspaceView } from "../contracts";
import { clockOn, type Tone } from "./format";
import { sizeText } from "./questions";
import { receivedLimits, receivedRefusals, type NearCode, type ReceivedStateName } from "./received";
import type { Selection } from "./workspace";

// Every link to the received folder. A transfer that was chosen before would keep its place on the page.
export const toReceived: Partial<Selection> = { transfer: null, filesPart: "received" };

// The computer whose folder this is. Not reported counts as a Mac where a sentence says "may".
const platformOf = (view: WorkspaceView) => view.machines.find(machine => machine.host)?.platform ?? null;
export const mayBeMac = (view: WorkspaceView) => { const platform = platformOf(view); return platform === null || platform === "macOS"; };

const tones: Record<ReceivedStateName, Tone> = { ready: "ok", off: "neutral", waiting: "warn", blocked: "danger", missing: "danger", space: "danger" };
const words: Record<ReceivedStateName, (view: WorkspaceView, received: ReceivedView) => (string | false)[]> = {
  ready: (view, { testedAt }) => [`Ready.${testedAt === null ? "" : ` The last test worked at ${clockOn(view, testedAt)}.`}`],
  off: (_, { path, proposed }) => path !== null ? ["This folder is not in use now."]
    : ["No folder is in use yet.", proposed !== null ? "AgentRelay makes this one when you switch receiving on." : "Choose one below before you switch receiving on."],
  waiting: view => ["The folder does not answer.", mayBeMac(view) && "macOS may be asking on this screen whether AgentRelay may use it."],
  blocked: (view, { problem }) => [problem ? receivedRefusals[problem.code] : "The folder cannot be used.",
    problem?.code === "denied" && platformOf(view) === "macOS" && "Look at System Settings, Privacy & Security, Files and Folders."],
  missing: () => [receivedRefusals.missing],
  space: (_, { problem, reserve }) => [
    ...problem?.needed === undefined || problem.missing === undefined ? [receivedRefusals.space, `${sizeText(reserve)} have to stay free.`]
      : [`${problem.needed > 0 ? `${sizeText(problem.needed)} are still to come, and ` : ""}${sizeText(problem.reserve ?? reserve)} have to stay free.`, `${sizeText(problem.missing)} are missing.`],
    reserve > receivedLimits.leastReserve ? "Free some space, or lower the reserve." : "Free some space."]
};
export const receivedTone = ({ state }: ReceivedView) => tones[state];
export const receivedText = (view: WorkspaceView, received: ReceivedView) => words[received.state](view, received).filter(Boolean).join(" ");
// Nothing can be written there now. A folder that was never chosen is no trouble.
export const cannotReceive = ({ state }: ReceivedView) => state !== "ready" && state !== "off";

export const nearText: Record<NearCode, string> = { approved: receivedRefusals.approved, chats: receivedRefusals.chats, project: receivedRefusals.project };
export const cloudText = "This looks like a cloud folder. What arrives could be uploaded from there. AgentRelay does not know every cloud program.";

export const barText: Record<NonNullable<ReceivesFrom["bar"]>, (name: string) => string> = {
  pairing: name => `${name} is not paired now. Pair it first.`,
  not_own: () => "Both computers have to be marked as your own first.",
  not_connected: name => `${name} is not connected now. It has to be when you switch this on.`
};
// The full path that a switch-on names: the folder in use, or the one that it makes.
export const receivingPath = ({ received }: WorkspaceView) => received?.path ?? received?.proposed ?? null;
