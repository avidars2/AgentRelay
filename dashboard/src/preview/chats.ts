// Chats that joined through a connector (AR12): waking them, the limit of a
// chain of texts, and what the Simulate menu lets happen to them.
import type { Agent, Delivery, EndedChain, IntentBody, WakeCount, WakeRoute, WakeSetting, WorkspaceView } from "../contracts";
import { reachOfYours } from "../shared/own-text";
import { expireWaiting, refreshWaiting, send, settle } from "./messages";
import { textTier } from "./own";
import { recordAuthority } from "./people";
import { derive, findAgent, hourMs, isActive, isReachable } from "./rules";
import { record } from "./tasks";
import { need, type State } from "./types";

type Body<K extends IntentBody["kind"]> = Extract<IntentBody, { kind: K }>;

const none = "No chat of this workspace has joined through a connector.";
const whole = (value: number, most: number) => Number.isInteger(value) && value >= 1 && value <= most;

// Off is never refused because of the number that goes with it.
export function wakeSetting(state: State, { enabled, perHour }: WakeSetting): WakeSetting {
  const { waking } = state.view;
  need(waking, "unavailable", none);
  need(!enabled || whole(perHour, waking.mostPerHour), "invalid", `Choose at most ${waking.mostPerHour} wake-ups an hour.`);
  return { enabled, perHour: Math.min(perHour, waking.mostPerHour) };
}

// These change no authority, so the policy version stays and approvals hold.
export function setWake(state: State, { agentId, enabled, perHour }: Body<"wake">) {
  const setting = wakeSetting(state, { enabled, perHour });
  const agent = findAgent(state.view, agentId);
  need(agent, "unknown_target", "That agent is not in this workspace.");
  need(agent.wake, "invalid", "This agent is a managed guest, or a chat on another computer. Nothing here can wake it.");
  agent.wake = setting;
  return changed(state, "wake", enabled
    ? `AgentRelay may wake this chat up to ${perHour} ${perHour === 1 ? "time" : "times"} an hour.`
    : "AgentRelay does not wake this chat any more. Its messages wait.");
}

export function setWakeAll(state: State, { enabled }: Body<"wake_all">) {
  need(state.view.waking, "unavailable", none);
  state.view.waking.enabled = enabled;
  return changed(state, "wake_all", enabled ? "AgentRelay may wake chats again, each within its own setting."
    : "AgentRelay wakes no chat any more. Messages wait.");
}

export function setWakeTotal(state: State, { perHour }: Body<"wake_total">) {
  const { waking } = state.view;
  need(waking, "unavailable", none);
  need(whole(perHour, waking.total.most), "invalid", `Choose at most ${waking.total.most} wake-ups an hour for the whole workspace.`);
  waking.total.perHour = perHour;
  return changed(state, "wake_total",
    `AgentRelay may wake the chats of this workspace up to ${perHour} ${perHour === 1 ? "time" : "times"} an hour together.`);
}

export function setInboxHold(state: State, { minutes }: Body<"inbox_hold">) {
  const { waking } = state.view;
  need(waking, "unavailable", none);
  const { least, most } = waking.inboxHold;
  need(whole(minutes, most) && minutes >= least, "invalid", `Choose ${least} to ${most} minutes between two looks at a limit.`);
  waking.inboxHold.minutes = minutes;
  return changed(state, "inbox_hold", `At a limit on wake-ups, a chat that looks at its inbox gets messages of agents once in ${minutes} minutes.`);
}

export function forgetFolder(state: State, { folder }: Body<"forget_folder">) {
  const codex = state.view.waking?.codex;
  need(codex, "unavailable", none);
  const kept = codex.folders?.find(item => item.folder === folder);
  need(!kept?.here, "conflict", "A chat works in this folder now. Its folder counts until it has gone.");
  need(kept, "unknown_target", "No chat is remembered for this folder.");
  codex.folders = codex.folders!.filter(item => item !== kept);
  for (const program of codex.programs) if (program.blockedBy) {
    program.blockedBy = program.blockedBy.filter(item => item !== folder);
    if (!program.blockedBy.length) delete program.blockedBy;
  }
  return changed(state, "forget_folder", "A folder where this chat worked no longer keeps Codex programs from being started.");
}

export function setChain(state: State, { limit }: Body<"chain">) {
  const { chains } = state.view;
  need(chains, "unavailable", none);
  need(whole(limit, chains.mostLimit), "invalid", `Choose at most ${chains.mostLimit} messages for a chain.`);
  // Whoever the lower limit had stopped may go on now.
  if (limit > chains.limit) chains.ended = chains.ended.filter(item => item.limit === "perAgent");
  chains.limit = limit;
  return recordAuthority(state, "chain", `Agents may write ${limit} ${limit === 1 ? "message" : "messages"} in a row without you.`, null);
}

export function setWriteLimit(state: State, { limit }: Body<"write_limit">) {
  const { chains } = state.view;
  need(chains, "unavailable", none);
  const most = chains.mostPerAgent!;
  need(whole(limit, most), "invalid", `Choose at most ${most} messages for one agent.`);
  if (limit > chains.perAgent!) chains.ended = chains.ended.filter(item => item.limit !== "perAgent");
  chains.perAgent = limit;
  return recordAuthority(state, "write_limit", `One agent may write ${limit} ${limit === 1 ? "message" : "messages"} to agents without you, and as many to you.`, null);
}

// For the next hours no chain is stopped. Null ends that.
export function setUnattended(state: State, { hours }: Body<"unattended">) {
  const { chains, frozen, now } = state.view;
  need(chains?.unattended, "unavailable", none);
  if (hours === null) {
    endWindow(state);
    return recordAuthority(state, "unattended", "The limit of a chain holds again. Chains count from the start.", null);
  }
  const { mostHours } = chains.unattended;
  need(whole(hours, mostHours), "invalid", `Choose at most ${mostHours} hours.`);
  need(!frozen, "frozen", "Everything is frozen. Resume before you let agents work without you.");
  letGoOn(state);
  chains.unattended.until = now + hours * hourMs;
  return recordAuthority(state, "unattended", `Agents may write to each other without the limit of a chain for ${hours} ${
    hours === 1 ? "hour" : "hours"}. All counts start again.`, null);
}
// Chains count from 0 then. What each agent has written goes on counting.
export function endWindow(state: State) {
  const window = state.view.chains?.unattended;
  if (!window || window.until === null) return;
  window.until = null;
  for (const count of ["depths", "handed"] as const) state[count] = {};
  state.view.version++;
}
export function closeWindow(state: State) {
  const until = state.view.chains?.unattended?.until ?? null;
  if (until !== null && until <= state.view.now) endWindow(state);
}

export function setTextWait(state: State, { hours, failing }: Body<"text_wait">) {
  const { textWait, now } = state.view;
  need(textWait, "unavailable", none);
  need(whole(hours, textWait.mostHours), "invalid", `Choose at most ${textWait.mostHours} hours.`);
  const old = textWait.waitingSince.filter(at => now - at > hours * hourMs).length;
  const texts = `${old} waiting ${old === 1 ? "message" : "messages"}`;
  need(old <= failing, "stale", `This limit would fail ${texts} now. Look at the latest state and decide again.`);
  textWait.hours = hours;
  expireWaiting(state);
  return recordAuthority(state, "text_wait", `A message that waits fails after ${hours} ${hours === 1 ? "hour" : "hours"}.${
    old ? ` ${texts} failed because of this.` : ""}`, null);
}

const waitingFromAfar = ({ view, afar }: State) => view.messages.filter(({ id, deliveries }) => afar.includes(id) && deliveries.some(item => item.state === "queued"));
export const countFromAfar = (state: State) => waitingFromAfar(state).length;

// waiting: how many messages from there a remote browser was told of. Those may wake their chats now.
export function chainResume(state: State, { waiting }: Body<"chain_resume">, afar: boolean) {
  need(afar === (waiting !== undefined), "invalid", "This page did not say how many messages it lets go. Load it again, then try again. Nothing changed.");
  const found = afar ? waitingFromAfar(state) : [], n = found.length;
  need(n <= (waiting ?? 0), "stale", `${n} ${n === 1 ? "message that you wrote in a remote browser waits" : "messages that you wrote in a remote browser wait"} now, more than this page said. Look at the latest state and decide again.`);
  const fresh = found.filter(({ id }) => !state.letGo.includes(id));
  state.letGo.push(...fresh.map(({ id }) => id));
  letGoOn(state);
  if (fresh.length) refreshWaiting(state);
  return recordAuthority(state, "chain_resume", `Agents may go on writing to each other. All chains start again.${fresh.length
    ? ` ${fresh.length} waiting ${fresh.length === 1 ? "message" : "messages"} that you wrote in a remote browser may pass a wake limit.` : ""}`, null);
}

function changed(state: State, action: string, summary: string) {
  recordAuthority(state, action, summary, null);
  refreshWaiting(state);
  return summary;
}

// Only three things do this: a text of the operator to an agent, a resume, and
// the action chain_resume. A text that still waits counts as a new start.
export function letGoOn(state: State) {
  for (const count of ["depths", "handed", "written", "answered"] as const) state[count] = {};
  if (state.view.chains) state.view.chains.ended = [];
}

const mayWrite = (view: WorkspaceView, from: Agent, to: Agent) => from.tier !== "A" && !(from.keptHere && to.kind === "remote") && !(to.keptHere && from.kind === "remote") &&
  (textTier(view, from, to) ?? "A") !== "A";

// A waiting text that the rules forbid now fails at once. Only where chats have
// joined: the other scenarios show guests, whose texts take another way.
export function failClosed(state: State) {
  const { view } = state;
  if (!view.chains) return;
  for (const message of view.messages) {
    const sender = findAgent(view, message.sender);
    if (!sender) continue;
    settle(state, message, message.deliveries.map(item => {
      const reader = findAgent(view, item.agent);
      return item.state !== "queued" || !reader || mayWrite(view, sender, reader) ? item
        : { ...item, state: "failed", reason: "Not sent. The access rules no longer let its sender write to this agent." };
    }));
  }
  derive(state);
}

const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);
const ways: Record<WakeCount["route"], string> = {
  "claude-code": "the Claude Code plugin", codex: "Codex", listen: "its open listen call",
  wait: "its open wait call", inbox: "its own look at the inbox"
};
const looks = {
  asked: "The chat has not looked at its inbox yet.", read: "The chat looked at its inbox.",
  unread: "The chat did not look at its inbox within an hour."
};
type Outcome = WakeCount["outcome"];

function count(agent: Agent, day: string, route: WakeCount["route"], outcome: Outcome, by: number) {
  const { days } = agent.wakes!;
  const row = days.find(item => item.day === day && item.route === route && item.outcome === outcome);
  if (row) row.count += by;
  else days.push({ day, route, outcome, count: by });
  // The order of the service.
  const place = (item: WakeCount) => `${item.route} ${item.outcome}`;
  agent.wakes!.days = days.filter(item => item.count > 0)
    .sort((x, y) => y.day.localeCompare(x.day) || place(x).localeCompare(place(y)));
}

// Counts one wake and writes it into the history, as the service does.
export function addWake(state: State, agent: Agent, outcome: Outcome, why = agent.reach?.reason) {
  const route = agent.claims?.wake;
  if (!agent.wakes || !route || route === "none") return;
  const { view } = state;
  count(agent, dayOf(view.now), route, outcome, 1);
  if (outcome !== "refused") (state.woken[agent.id] ??= []).push(view.now);
  if (outcome === "unread" && route === "codex") state.ignored[agent.id] = (state.ignored[agent.id] ?? 0) + 1;
  record(state, { actor: "service", category: "authority", action: `wake ${outcome}`,
    summary: `${agent.name}: ${outcome === "refused" ? `No wake-up through ${ways[route]}. ${why}`
      : `Asked for a turn through ${ways[route]}. ${looks[outcome]}`}`,
    important: outcome === "refused" || outcome === "unread" });
}

// A new text for a connected chat that may not be woken. Counted once for it.
export function refuseWakes(state: State, deliveries: Delivery[], sender: string | null) {
  for (const { agent: id, state: now } of deliveries) {
    const agent = findAgent(state.view, id);
    const reach = agent && (sender === "operator" ? reachOfYours(agent) : agent.reach);
    if (now === "queued" && reach?.reason && isReachable(state.view, agent!)) addWake(state, agent!, "refused", reach.reason);
  }
}

// The notice left, and the chat called its inbox in the turn that it got.
export function wakeChat(state: State, agent: Agent) {
  addWake(state, agent, "read");
  read(state, agent.id);
}

const lines = ["I finished my part. Can you check it?", "I looked at it. One file is still missing.",
  "I added the file. Please look again.", "That is right now. What is next?"];

// The service refused a text because of a limit. The first one is kept.
function stop({ view }: State, row: EndedChain) {
  const key = ({ sender, to, limit }: EndedChain) => JSON.stringify([sender, to, limit]);
  if (view.chains!.ended.some(item => key(item) === key(row))) return;
  view.chains!.ended.push(row);
  view.version++;
}

// One agent writes to another. Without a route or past a limit the service
// refuses, and nothing is sent.
export function textBetween(state: State, from: string, to: string) {
  closeWindow(state);
  const { view } = state;
  const sender = findAgent(view, from), receiver = findAgent(view, to);
  if (!isActive(view, sender) || !isActive(view, receiver) || from === to || !mayWrite(view, sender, receiver)) return;
  if (view.frozen || sender.session!.paused) return;
  const replyTo = view.messages.findLast(item => item.sender === to &&
    item.deliveries.some(delivery => delivery.agent === from && delivery.state !== "queued"))?.id ?? null;
  // A text that waits for the sender counts too, whether it was read or not.
  const depth = 1 + Math.max(state.handed[from] ?? 0, ...waitsFor(state, from).map(item => state.depths[item.id] ?? 0));
  const { chains } = view, written = state.written[from] ?? 0;
  const tooDeep = !!chains && !chains.unattended?.until && depth > chains.limit;
  if (chains && (tooDeep || written >= chains.perAgent!)) {
    return stop(state, { at: view.now, sender: from, to: { kind: "agent", id: to }, replyTo,
      limit: tooDeep ? "chain" : "perAgent" });
  }
  send(state, from, { kind: "message", to: { kind: "agent", id: to }, text: lines[(depth - 1) % lines.length]!,
    taskId: null, replyTo, ackRequested: false });
  state.depths[view.messages.at(-1)!.id] = depth;
  state.written[from] = written + 1;
  derive(state);
}

// It answers the operator again and again, until the service refuses. The
// view keeps only the newest messages, so the texts themselves are left out.
export function writeToOperator(state: State, id: string) {
  const { view } = state;
  if (!view.chains || !isActive(view, findAgent(view, id))) return;
  state.answered[id] = view.chains.perAgent!;
  stop(state, { at: view.now, sender: id, to: { kind: "agent", id: "operator" }, replyTo: null, limit: "perAgent" });
}

// The orchestrator does not look at its copies, and another agent that wants to
// write to an agent is refused.
export function fillCopies(state: State, id: string) {
  const { view } = state;
  const reader = findAgent(view, id);
  if (!view.chains || !isActive(view, reader)) return;
  const pair = view.agents.filter(item => item.id !== id && !state.away[item.id] && isActive(view, item)).flatMap(from => view.agents
    .filter(to => to.id !== id && to.id !== from.id && !state.away[to.id] && isActive(view, to) && mayWrite(view, from, to)).map(to => ({ from, to })))[0];
  if (!pair) return;
  state.copies[id] = mostCopies;
  view.chains.copiesFull = [{ at: view.now, sender: pair.from.id, to: { kind: "agent", id: pair.to.id }, replyTo: null }];
  // It was woken for them and has not looked.
  addWake(state, reader, "asked");
  derive(state);
  refreshWaiting(state);
  view.version++;
}
// Unread copies of the texts of one agent that the service keeps.
const mostCopies = 10;

const waitsFor = (state: State, id: string) =>
  state.view.messages.filter(message => message.deliveries.some(item => item.agent === id && item.state === "queued"));

// The chat has had all wakes of this hour, and another text comes for it. No
// history of the many: only the counts show them.
export function spendWakes(state: State, id: string) {
  const { view } = state;
  const agent = findAgent(view, id);
  const route = agent?.claims?.wake;
  if (!agent?.wakes || !agent.wake || !route || route === "none" || agent.reach?.reason !== null) return;
  const left = agent.wake.perHour - agent.wakes.lastHour;
  count(agent, dayOf(view.now), route, "read", left);
  (state.woken[id] ??= []).push(...Array.from({ length: left }, () => view.now));
  view.version++;
  derive(state);
  const other = view.agents.find(item => item.id !== id && item.claims && isActive(view, item) && mayWrite(view, item, agent));
  if (other) textBetween(state, other.id, id);
}

// The workspace has had all wakes of this hour. Agents that are gone since had
// what is left, which the service counts too.
export function spendTotal(state: State) {
  const { view } = state;
  if (!view.waking || view.waking.total.roomAt !== null) return;
  const { perHour, lastHour } = view.waking.total;
  (state.woken[""] ??= []).push(...Array.from({ length: perHour - lastHour }, () => view.now));
  view.version++;
  derive(state);
}

// The user asked the chat to look. When nothing could wake it for what waits, that
// counts like a wake. At a limit it gets texts of agents only once in a while.
export function readWaiting(state: State, id: string) {
  const { view } = state;
  const agent = findAgent(view, id);
  const waiting = waitsFor(state, id);
  if (!agent || !isActive(view, agent) || !(waiting.length || state.copies[id])) return;
  if (view.waking && agent.wakes && agent.reach?.reason) {
    if (agent.reach.yours && !waiting.some(item => item.sender === "operator")) {
      if ((state.looked[id] ?? -Infinity) + view.waking.inboxHold.minutes * 60_000 > view.now) return;
      state.looked[id] = view.now;
    }
    count(agent, dayOf(view.now), "inbox", "read", 1);
    (state.woken[id] ??= []).push(view.now);
    record(state, { actor: "service", category: "authority", action: "wake read", important: false,
      summary: `${agent.name}: Looked at its inbox by itself and got messages that nobody had woken it for. This counts as a wake-up.` });
  }
  read(state, id);
}
// It reads everything that waits.
function read(state: State, id: string) {
  const agent = findAgent(state.view, id);
  const waiting = waitsFor(state, id);
  if (!agent || !isActive(state.view, agent) || !(waiting.length || state.copies[id])) return;
  delete state.copies[id];
  delete state.ignored[id];
  const open = agent.wakes?.days.find(item => item.outcome === "asked");
  if (open) {
    count(agent, open.day, open.route, "read", open.count);
    count(agent, open.day, open.route, "asked", -open.count);
    const entry = state.history.findLast(item => item.action === "wake asked" && item.summary.startsWith(`${agent.name}: `));
    if (entry) Object.assign(entry, { action: "wake read", summary: entry.summary.replace(looks.asked, looks.read) });
  }
  // The copies have a place again once the orchestrator has read.
  if (state.view.chains && agent.primary && agent.role === "orchestrator") state.view.chains.copiesFull = [];
  for (const message of waiting) {
    message.deliveries = message.deliveries.map(item => item.agent === id && item.state === "queued"
      ? { ...item, state: "delivered", reason: null } : item);
    const entry = state.history.find(item => item.id === message.id);
    if (entry) entry.deliveries = structuredClone(message.deliveries);
    state.handed[id] = Math.max(state.handed[id] ?? 0, state.depths[message.id] ?? 0);
  }
  derive(state);
  state.view.version++;
}
