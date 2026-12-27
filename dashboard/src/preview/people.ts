// Sessions, roles, routes and devices. Every authority change raises the
// policy version, which also ends approvals given under the old rules. Moving
// tasks alone is not an authority change.
import { capability, readsAsOperator, sessionPresets, type Agent, type Client, type IntentBody, type Machine, type Role, type Tier, type TaskView } from "../contracts";
import { elsewhere, noTasks, onlySupporting, ownerChecks, primaryBar, taskBar } from "../shared/elsewhere";
import { held } from "../shared/held";
import { noEndBar, onlyOwn } from "../shared/no-end";
import { operatorName } from "../shared/own";
import { closedNote, heldTasks, removal, removalBar } from "../shared/removal";
import { wakeSetting } from "./chats";
import { followRole, refreshWaiting } from "./messages";
import { checkHome, clearMark, mark } from "./own";
import { activeAgent, derive, findAgent, holderOf, isActive, isAway, isClosed, primaryOf } from "./rules";
import { advance, checkVersion, findTask, keepQuestions, record } from "./tasks";
import { need, type State } from "./types";

type Body<K extends IntentBody["kind"]> = Extract<IntentBody, { kind: K }>;

const length = (ms: number) => ms < 3_600_000 ? `${ms / 60_000} minutes`
  : ms < 172_800_000 ? `${ms / 3_600_000} hours` : `${ms / 86_400_000} days`;

export function authority(state: State, action: string, summary: string, evidence: string | null = null, actor = "operator") {
  state.view.policyVersion++;
  return recordAuthority(state, action, summary, evidence, actor);
}

export function recordAuthority(state: State, action: string, summary: string, evidence: string | null, actor = "operator") {
  return record(state, { actor, category: "authority", action, summary, evidence, important: true });
}

function makePrimary({ view, revokedHolders }: State, agent: Agent) {
  delete revokedHolders[agent.role];
  for (const other of view.agents) if (other.role === agent.role) other.primary = false;
  agent.primary = true;
}

// Ends the confirmation with the waiting role messages that a new primary took over.
function withMessages(state: State, agent: Agent, summary: string) {
  const moved = followRole(state, agent);
  return !moved ? summary : `${summary} ${moved} waiting ${moved === 1 ? "message" : "messages"} for the ` +
    `${agent.role} role now ${moved === 1 ? "goes" : "go"} to ${agent.name}.`;
}

function session(state: State, id: string) {
  const agent = findAgent(state.view, id);
  need(agent, "unknown_target", "That agent is not in this workspace.");
  need(agent.session, "unknown_target", `${agent.name} no longer has access. Start a new working session for it instead.`);
  return { agent, session: agent.session };
}

function checkDuration({ view }: State, ms: number | null, chat: Pick<Agent | Client, "kind" | "machine">) {
  const bar = ms === null ? noEndBar(view, chat) : null;
  need(!bar, bar === onlyOwn ? "forbidden" : "unavailable", bar!);
  need(ms === null || (sessionPresets as readonly number[]).includes(ms), "invalid", "Choose one of the listed working session lengths.");
}

function checkTierC(tier: Tier, noEnd: boolean, name: string, body: { noEndConfirmed?: true }) {
  need(tier !== "C" || !noEnd || body.noEndConfirmed, "confirmation_required", `Confirm that ${name} may work at tier C without an end.`);
}

// A session that lost access can no longer report, so its work is unknown. It
// is never shown as primary, but its role stays open for whoever replaces it.
// Revoking was a decision of the operator, so the interrupts are too.
function endSession(state: State, agent: Agent) {
  keepQuestions(state, () => { agent.session = null; });
  // Nothing is known of its chat any more, and it stands in the way of no other.
  for (const key of ["claims", "reach", "wake", "wakes", "wakeShared", "fingerprint", "awaySince"] as const) delete agent[key];
  if (state.away[agent.id]) agent.messaging = { available: false, reason: held.over };
  delete state.away[agent.id];
  delete agent.unlisted;
  delete agent.home;
  delete agent.keptHere;
  state.unlisted = state.unlisted.filter(id => id !== agent.id);
  if (agent.primary) state.revokedHolders[agent.role] = agent.id;
  agent.primary = false;
  return interruptRunning(state, agent, "operator");
}

// The waiting clients of the machine go too. Returns how many sessions ended.
function endSessionsOn(state: State, machineId: string) {
  const { view } = state;
  view.clients = view.clients.filter(client => client.machine !== machineId);
  const holders = view.agents.filter(agent => agent.machine === machineId && agent.session);
  for (const agent of holders) endSession(state, agent);
  return holders.length;
}

// The conversation of this chat is closed, and another one joins with its name. By
// the rule it has another key, so it is a client without a session. Six minutes pass
// in between, because the page offers nothing while the old chat may still come back.
export function comeBack(state: State, id: string) {
  const { view } = state;
  const agent = findAgent(view, id);
  if (agent?.kind !== "client" || !agent.claims || !agent.session) return;
  const claims = { ...agent.claims, name: agent.claims.name ?? agent.name.toLowerCase() };
  interruptRunning(state, agent, "service", `The chat of ${agent.name} was closed during the work.`);
  agent.claims = null;
  agent.awaySince = view.now;
  view.now += 6 * 60_000;
  view.clients.push({ id: `client-${id}-${state.sequence}`, kind: "client", ...agent.keptHere && { keptBefore: true as const }, machine: agent.machine, claims, connectedAt: view.now,
    fingerprint: `${(Math.imul(state.sequence + 7, 2_654_435_761) >>> 0).toString(16).padStart(8, "0").replace(/^(....)/, "$1-")}-8e02` });
  view.version++;
  derive(state);
  refreshWaiting(state);
}

// Returns how many tasks have an unknown outcome now.
function interruptRunning(state: State, agent: Agent, actor: "operator" | "service", why = "") {
  state.following = state.following.filter(id => findTask(state, id).owner !== agent.id);
  const running = state.view.tasks.filter(task => task.owner === agent.id && task.phase === "running");
  for (const task of running) advance(state, actor, "interrupt", task.id, task.version, { text: why });
  return running.length;
}

export function freeze(state: State, { enabled }: Body<"freeze">) {
  state.view.frozen = enabled;
  const running = state.view.tasks.filter(task => task.phase === "running").length;
  return authority(state, enabled ? "freeze" : "resume", enabled
    ? `Froze all new work. ${running} running ${running === 1 ? "task" : "tasks"} can still report.`
    : "Resumed work. Earlier approvals must be given again.");
}

export function grant(state: State, body: Body<"grant">) {
  const { view } = state;
  const client = view.clients.find(item => item.id === body.clientId);
  need(client, "unknown_target", "That client is not waiting any more.");
  checkDuration(state, body.durationMs, client);
  const wake = body.wake && wakeSetting(state, body.wake);
  const machine = view.machines.find(item => item.id === client.machine);
  need(!machine || machine.trust === "paired", "unavailable", `Trust ${machine?.name} before you start a working session on it.`);
  need(body.tier !== "C" || body.confirmed, "confirmation_required", "Confirm that this agent may work with few questions.");
  const name = body.name.trim();
  checkTierC(body.tier, body.durationMs === null, name, body);
  need(!readsAsOperator(name), "invalid", operatorName);
  // Without a choice the last one goes on.
  const keepHere = body.keepHere ?? client.keptBefore;
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "agent";
  const taken = (id: string) => ["operator", "service"].includes(id) || !!findAgent(view, id) || !!view.past?.some(item => item.id === id);
  let id = base;
  for (let count = 2; taken(id); count++) id = `${base}-${count}`;
  const remote = client.kind === "remote";
  const agent: Agent = {
    id, name, machine: client.machine, role: body.role, primary: false, tier: body.tier, state: "waiting",
    provider: null, model: null, usage: null, reportsTo: null,
    session: { expires: body.durationMs && view.now + body.durationMs, paused: false }, messaging: { available: true },
    // A chat keeps saying who it is. It starts with the choice of the operator or the start values.
    ...client.kind && { kind: client.kind }, ...client.kind === "client" && { fingerprint: client.fingerprint }, ...client.claims && { claims: client.claims },
    ...client.claims && !remote && view.waking && { wake: wake ?? { enabled: true, perHour: view.waking.perHour },
      wakes: { lastHour: 0, days: [] } },
    ...keepHere && { keptHere: true as const }
  };
  // Copies go to the primary orchestrator and tasks to the primary builder. Neither leaves this computer.
  const first = !primaryOf(view, body.role) && !(remote && onlySupporting[body.role]);
  if (remote) state.away[id] = client.claims!;
  view.agents.push(agent);
  view.clients = view.clients.filter(item => item !== client);
  if (first) makePrimary(state, agent);
  return withMessages(state, agent, authority(state, "grant",
    `Started a working session for ${name} as ${first ? "primary " : ""}${body.role}, tier ${body.tier}, ${body.durationMs === null ? "without an end" : `for ${length(body.durationMs)}`}.` +
    (keepHere ? " No other computer is told of it." : "")));
}

function checkPrimary(state: State, role: Role, agent: Agent) {
  const bar = state.away[agent.id] ? primaryBar(state.view, agent, role) : null;
  need(!bar, bar === onlySupporting[role] ? "forbidden" : "unavailable", bar!);
}

// A chat on another computer takes a task only where the operator owns both.
export function checkTaker(state: State, agent: Agent, task?: TaskView) {
  const bar = state.away[agent.id] ? taskBar(state.view, agent, task) : null;
  need(!bar, bar === noTasks || bar === ownerChecks ? "forbidden" : "unavailable", bar!);
}

export function changeRole(state: State, body: Body<"role">) {
  const { view } = state;
  const agent = activeAgent(view, body.agentId);
  checkHome(view, agent, body);
  if (body.primary) checkPrimary(state, body.role, agent);
  const before = agent.role;
  const wasPrimary = agent.primary;
  // Tier C was confirmed for the old role, so it never follows into another one.
  const lowered = agent.role !== body.role && agent.tier === "C";
  keepQuestions(state, () => {
    if (lowered) agent.tier = "B";
    agent.role = body.role;
  });
  agent.primary = false;
  if (body.primary) makePrimary(state, agent);
  const kept = view.tasks.filter(task => task.owner === agent.id && !isClosed(task)).length;
  const gap = wasPrimary && !primaryOf(view, before) ? ` There is no primary ${before} now.` : "";
  return withMessages(state, agent, authority(state, "role",
    `${agent.name} is now ${body.primary ? "primary" : "supporting"} ${body.role}.` +
    (kept ? ` It keeps ${kept} open ${kept === 1 ? "task" : "tasks"}.` : "") +
    (lowered ? " Its tier went from C to B. Confirm C again if you want it." : "") + gap));
}

export function replace(state: State, body: Body<"replace">) {
  const { view } = state;
  const agent = findAgent(view, body.agentId);
  const name = agent?.name ?? "That agent";
  need(new Set(body.tasks.map(item => item.taskId)).size === body.tasks.length, "invalid", "A task is listed twice.");
  need(body.replacementId !== body.agentId, "invalid", "Choose a different agent as the replacement.");
  const next = activeAgent(view, body.replacementId);
  // An agent that changed role still holds tasks from its old one. Each listed
  // task is checked below, so only an empty list needs the match.
  need(!isActive(view, agent) || agent.role === next.role || body.tasks.length, "forbidden",
    `${next.name} is not ${agent?.role === "orchestrator" ? "an" : "a"} ${agent?.role}.`);
  // Primary moves only from the session that holds it, never by accident. A
  // revoked one still holds its role until somebody takes it.
  const takesOver = holderOf(state, next.role) === body.agentId;
  need(takesOver || body.tasks.length, "invalid",
    `There is nothing to move. ${name} is not primary and no task is listed.`);
  need(next.role !== "reviewer" || !body.tasks.length, "forbidden", "A reviewer cannot take over tasks.");
  // The role of the replacement decides what it takes over, because the
  // replaced agent may have left the role that these tasks came from.
  const directs = next.role === "orchestrator";
  if (takesOver) checkPrimary(state, next.role, next);
  if (body.tasks.length) checkTaker(state, next);
  need(!body.tasks.length || !directs || !state.away[next.id], "forbidden", "A chat on another computer cannot direct tasks here.");
  // The caller drops this draft when any task is refused, so nothing moves alone.
  for (const { taskId, taskVersion } of body.tasks) {
    const task = findTask(state, taskId);
    checkVersion(task, taskVersion);
    need((directs ? task.origin : task.owner) === body.agentId, "forbidden",
      `${name} does not ${directs ? "direct" : "own"} “${task.title}”, so it cannot move.`);
    checkTaker(state, next, task);
    advance(state, "operator", directs ? "transferOrigin" : "handoff", taskId, taskVersion,
      { target: next.id, text: body.evidence });
  }
  const count = body.tasks.length;
  const summary = `${next.name} replaced ${name}${takesOver ? ` as primary ${next.role}` : ""} and took over ` +
    `${count} ${count === 1 ? "task" : "tasks"}. It keeps tier ${next.tier}.` +
    (directs || !count ? "" : " It must take each task on before work continues.");
  if (!takesOver) return recordAuthority(state, "replace", summary, body.evidence);
  makePrimary(state, next);
  return withMessages(state, next, authority(state, "replace", summary, body.evidence));
}

// The words of src/dashboard/actions/authority.ts.
const stillAsks = " A task that waits for your approval, or needed it when it was sent, still asks.";

export function changeTier(state: State, body: Body<"tier">) {
  const { agent, session: { expires } } = session(state, body.agentId);
  checkHome(state.view, agent, body);
  need(body.tier !== "C" || body.confirmed, "confirmation_required",
    `Confirm that ${agent.name} may work with few questions.`);
  checkTierC(body.tier, expires === null, agent.name, body);
  const raised = body.tier > agent.tier;
  keepQuestions(state, () => { agent.tier = body.tier; });
  return authority(state, "tier", `${agent.name} now works at tier ${body.tier}.${raised ? stillAsks : ""} Earlier approvals must be given again.`);
}

export function changeRoute(state: State, { from, to, tier }: Body<"route">) {
  const { view } = state;
  const rest = view.routes.filter(rule => rule.from !== from || rule.to !== to);
  need(tier || rest.length < view.routes.length, "invalid", "There is no such role communication limit.");
  const before = view.routes.find(rule => rule.from === from && rule.to === to)?.tier;
  keepQuestions(state, () => { view.routes = tier ? [...rest, { from, to, tier }] : rest; });
  return authority(state, "route", (tier ? `The role communication limit from ${from} to ${to} is tier ${tier} now.`
    : `Removed the role communication limit from ${from} to ${to}.`) + (before && (tier ?? "C") > before ? stillAsks : ""));
}

export function pause(state: State, { agentId, paused }: Body<"pause">) {
  const target = session(state, agentId);
  target.session.paused = paused;
  const reports = elsewhere(state.view, target.agent) !== null ? "It takes no new work, and it cannot report before you resume it."
    : state.view.machines.some(item => item.own?.agreed)
      ? "It takes no new work. It can still report on tasks of this computer, but not on tasks of another computer of yours before you resume it."
      : "It takes no new work, but it can report.";
  return authority(state, paused ? "pause" : "unpause", paused
    ? `Paused ${target.agent.name}. ${reports}` : `${target.agent.name} can take work again.`);
}

// No scenario has text between agents yet, so only the limit can change. Like
// the service, this leaves the policy version as it is.
export function extend(state: State, body: Body<"session">) {
  const { agentId, durationMs, confirmed } = body;
  checkHome(state.view, findAgent(state.view, agentId), body);
  const target = session(state, agentId);
  checkDuration(state, durationMs, target.agent);
  // An ended session gave its authority back. Tier C returns only when asked for.
  need(target.agent.tier !== "C" || isActive(state.view, target.agent) || confirmed, "confirmation_required",
    `The working session of ${target.agent.name} has ended. Confirm that it may work with few questions again.`);
  checkTierC(target.agent.tier, durationMs === null, target.agent.name, body);
  target.session.expires = durationMs && state.view.now + durationMs;
  return authority(state, "session", `The working session of ${target.agent.name} now ${durationMs === null ? "has no end" : `ends in ${length(durationMs)}`}.`);
}

export function revoke(state: State, { agentId }: Body<"revoke">) {
  const { agent } = session(state, agentId);
  const gap = agent.primary ? ` There is no primary ${agent.role} now.` : "";
  // A chat that its own computer does not list is no waiting client either.
  const { claims, kind, keptHere } = agent;
  const gone = agent.unlisted || isAway(agent);
  const lost = endSession(state, agent);
  const machine = state.view.machines.find(item => item.id === agent.machine);
  // The program still runs. It is a client without a session again.
  if (machine?.connected && !gone) state.view.clients.push({ id: `client-${agent.id}-${state.sequence}`, machine: machine.id,
    fingerprint: `${agent.id.slice(0, 4).padEnd(4, "0")}-client`, connectedAt: state.view.now,
    ...claims && { claims }, ...kind && kind !== "guest" && { kind }, ...keptHere && { keptBefore: true as const } });
  return authority(state, "revoke", `Revoked access of ${agent.name}. Its tasks stay assigned until you move them.` +
    (lost ? ` The outcome of ${lost} running ${lost === 1 ? "task" : "tasks"} is unknown now.` +
      " Settle it before the work is repeated." : "") + gap);
}

// As src/dashboard/actions/remove.ts. leaveList() then drops the chat.
export function remove(state: State, { agentId, tasks, failing }: Body<"remove">) {
  const { view } = state;
  const agent = findAgent(view, agentId);
  need(agent, "unknown_target", removal.none);
  const bar = removalBar(view, agent);
  const open = heldTasks(view, agentId), named = new Map(tasks.map(item => [item.taskId, item.taskVersion]));
  const same = named.size === open.length && open.every(task => named.get(task.id) === task.version);
  // What the operator saw comes before what the tasks do not allow, as in the service.
  need(same || (bar && ![removal.unsettled, removal.shared].includes(bar[1])), "stale", removal.changed);
  if (bar) need(false, ...bar);
  const lost = agent.textsEnding ?? 0;
  need(lost <= failing, "stale", removal.fails(lost));
  for (const { id, version } of open) advance(state, "operator", "supersede", id, version, { text: closedNote });
  if (agent.session) endSession(state, agent);
  return authority(state, "remove", `Removed ${agent.name} from the list. ${removal.done(open.length, lost)}`);
}

export function device(state: State, { machineId, action, fingerprint, warning }: Body<"device">) {
  const { view } = state;
  const machine = view.machines.find(item => item.id === machineId);
  need(machine, "unknown_target", "That machine is not in this workspace.");
  need(!machine.host, "forbidden", `${machine.name} runs this workspace, so its trust cannot change here.`);
  const agents = view.agents.filter(agent => agent.machine === machineId);
  const done = (summary: string) => record(state,
    { actor: "operator", category: "device", action, summary, important: true });
  if (action === "own") return done(mark(state, machine, fingerprint));
  if (action === "disown") {
    need(machine.own?.here, "unavailable", `${machine.name} is not marked as your own computer.`);
    clearMark(state, machine);
    for (const agent of agents) if (agent.kind === "remote" && agent.session) endSession(state, agent);
    view.policyVersion++;
    return done(`${machine.name} is not marked as your own computer any more. The rules for any paired machine hold again.`);
  }
  if (action === "trust" || action === "accept_change") {
    // The order and the words of src/dashboard/devices.
    const open = action === "accept_change" ? machine.identityWarning : null;
    need(action !== "accept_change" || !fingerprint || !state.replacedKeys[machineId]?.includes(fingerprint), "stale",
      `${machine.name} no longer uses that key. You replaced it, so it cannot be accepted again. ` +
      "Nothing changed. To go back to it, remove trust, forget the machine and pair it again.");
    // A decision names the warning that it answers, so an older display settles nothing.
    need(open ? warning?.firstAt === open.firstAt && warning.fingerprint === open.fingerprint
      : !warning && (action === "trust" || machine.trust !== "paired"), "stale",
      `The identity of ${machine.name} was decided on or changed in the meantime. ` +
      "Nothing changed. Look at the machine and decide again.");
    need(action === "trust" ? machine.trust === "unpaired" : open || machine.trust === "changed", "unavailable",
      action === "trust" ? `${machine.name} is not waiting to be trusted.` : `The identity of ${machine.name} did not change.`);
    const same = action === "accept_change" && fingerprint !== null && fingerprint === machine.fingerprint;
    if (open && same) {
      // The trusted key that shows and still cannot connect has an approval
      // that was not confirmed. Only the warning ends then.
      recordWarning(state, machine, "kept");
      if (machine.trust === "changed" && machine.presentedFingerprint === fingerprint) {
        machine.identityWarning = null;
        return done(`Kept the recorded identity of ${machine.name}. The other key stays refused. ` +
          "It still has to be approved again before it can connect.");
      }
      Object.assign(machine, { trust: "paired", presentedFingerprint: null, identityWarning: null });
      return done(`Kept the approved identity of ${machine.name}. The other key stays refused.`);
    }
    const able = capability(view, "device");
    need(able.available, "unavailable", able.available ? "" : able.reason);
    need(machine.presentedFingerprint, "unavailable", `${machine.name} does not show a fingerprint now.`);
    need(fingerprint, "confirmation_required", `Compare the fingerprint of ${machine.name} on both screens first.`);
    need(fingerprint === machine.presentedFingerprint, "conflict",
      `The fingerprint does not match what ${machine.name} shows. Do not trust it.`);
    // Sessions belong to the approved key, and another one never takes them
    // over. The open connection was made with the key that this replaces.
    let ended = 0;
    if (action === "accept_change") {
      recordWarning(state, machine, "accepted");
      clearMark(state, machine);
      ended = endSessionsOn(state, machineId);
      if (ended) view.policyVersion++;
      if (machine.connected) setConnected(state, machineId, false);
      if (machine.fingerprint && !same) (state.replacedKeys[machineId] ??= []).push(machine.fingerprint);
    }
    Object.assign(machine, { trust: "paired", fingerprint, presentedFingerprint: null, identityWarning: null, connected: true,
      route: machine.route ?? "Local network", lastContact: view.now });
    return done((action === "trust" ? `Trusted ${machine.name}. ` : same ? `Approved ${machine.name} again. `
      : `Accepted the new identity of ${machine.name}. `) +
      "Its agents still need a working session." +
      (ended ? ` ${ended} working ${ended === 1 ? "session" : "sessions"} ended.` : ""));
  }
  if (action === "revoke") {
    need(machine.trust === "paired" || machine.trust === "changed", "unavailable", `${machine.name} is not trusted.`);
    recordWarning(state, machine, "removed");
    clearMark(state, machine);
    Object.assign(machine, { trust: "revoked", connected: false, presentedFingerprint: null, identityWarning: null });
    endSessionsOn(state, machineId);
    view.policyVersion++;
    return done(`Removed trust in ${machine.name} and ended every working session on it.`);
  }
  need(machine.trust === "revoked" || machine.trust === "unpaired", "conflict", `Remove trust in ${machine.name} before you forget it.`);
  for (const agent of agents) agent.machine = null;
  view.clients = view.clients.filter(client => client.machine !== machineId);
  view.machines = view.machines.filter(item => item !== machine);
  delete state.replacedKeys[machineId];
  return done(machine.trust === "revoked" ? `Forgot ${machine.name}. The block on its key ends. ` +
    "The same key can ask again under any name and could then be approved again."
    : `Forgot ${machine.name}. It must be paired again to return.`);
}

// Being connected never renews a session and never restarts work.
export function setConnected(state: State, machineId: string, connected: boolean) {
  const { view } = state;
  const machine = view.machines.find(item => item.id === machineId);
  // An open warning does not end the approval, so the approved key still connects.
  if (!machine || machine.host || machine.connected === connected) return;
  if (machine.trust !== "paired" && !machine.identityWarning) return;
  machine.connected = connected;
  // Only a working link with the approved key contradicts the other one.
  machine.trust = machine.identityWarning && !connected ? "changed" : "paired";
  machine.lastContact = view.now;
  if (!connected) {
    for (const agent of view.agents) {
      if (agent.machine === machineId) interruptRunning(state, agent, "service", `${machine.name} went offline during the work.`);
    }
  }
  record(state, { actor: "service", category: "device", action: connected ? "connect" : "disconnect", important: true,
    summary: connected ? `${machine.name} is connected again. No work was restarted.` : `${machine.name} went offline.` });
}

// The life of a warning in the history, in the words of
// src/dashboard/devices/warnings.ts. Fingerprints and counts only.
function recordWarning(state: State, { name, fingerprint, identityWarning }: Machine,
  event: "opened" | "repeated" | "kept" | "accepted" | "removed") {
  if (!identityWarning) return;
  const { attempts, fingerprint: other } = identityWarning;
  const tries = `${attempts} ${attempts === 1 ? "attempt" : "attempts"}`;
  const ended = `The identity warning of ${name}`;
  record(state, { actor: event === "opened" || event === "repeated" ? "service" : "operator", category: "device",
    action: "identity_warning", important: true, summary: {
      opened: `Another key (${other}) claims to be ${name}. The recorded key is ${fingerprint}. It was not let in.`,
      repeated: `Another key claimed to be ${name} again, ${tries} so far, last with ${other}. It was not let in.`,
      kept: `${ended} ended after ${tries}. The recorded key ${fingerprint} was kept, not ${other}.`,
      accepted: `${ended} ended after ${tries}. The key ${other} was accepted instead of ${fingerprint}.`,
      removed: `${ended} about ${other} ended after ${tries}, because its trust was removed.`
    }[event] });
}

// Another device shows its own key for a trusted machine. It is refused, and the
// operator is asked. Every call shows a new key, so a warning can also change
// while a decision about it is open.
export function presentOtherKey(state: State, machineId: string) {
  const { view } = state;
  const machine = view.machines.find(item => item.id === machineId);
  if (!machine || machine.host || (machine.trust !== "paired" && !machine.identityWarning)) return;
  const before = machine.identityWarning?.attempts ?? 0;
  const seed = state.sequence + before;
  const digits = (Math.imul(seed + 1, 2_654_435_761) >>> 0).toString(16).padStart(8, "0");
  machine.presentedFingerprint = `${digits.slice(0, 4)}-${digits.slice(4)}-${String(seed % 10_000).padStart(4, "0")}`;
  machine.identityWarning = { fingerprint: machine.presentedFingerprint, attempts: before + 1,
    firstAt: machine.identityWarning?.firstAt ?? view.now, lastAt: view.now };
  if (!machine.connected) machine.trust = "changed";
  // A flood of attempts adds a few entries, at 10, 100 and so on.
  if (!before) recordWarning(state, machine, "opened");
  else if (/^10+$/.test(String(before + 1))) recordWarning(state, machine, "repeated");
  else view.version++;
}
