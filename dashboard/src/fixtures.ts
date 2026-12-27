import { intentKinds } from "./preview/kinds";
import { addWake } from "./preview/chats";
import { leaveList, refreshWaiting, send } from "./preview/messages";
import { changeRole, changeTier, freeze, setConnected } from "./preview/people";
import { derive, findAgent } from "./preview/rules";
import { filesAt, noFiles } from "./preview/files";
import { noReceiving, receivedAt } from "./preview/received";
import { agents, machines, noChats, seedTime, sharedEvents, stories, tasks, type Event } from "./preview/seeds";
import { advance, createTask, findTask } from "./preview/tasks";
import { noRecord, transfersAt } from "./preview/transfers";
import type { State } from "./preview/types";
import type { Address, Role, Scenario, WorkspaceView } from "./contracts";
import { defaultRolePrompts, rolePromptBounds } from "./shared/role-prompts";

// "@builder" is a role, "iris+rowan" a group and "iris" one agent.
const address = (to: string): Address => to.startsWith("@") ? { kind: "role", role: to.slice(1) as Role }
  : to.includes("+") ? { kind: "group", ids: to.split("+") } : { kind: "agent", id: to };

function play(state: State, event: Event) {
  const { view } = state;
  const [ago, actor, op] = event;
  view.now = seedTime - ago * 60_000;
  const { policyVersion } = view;
  switch (op) {
    case "say": {
      const [, , , kind, to, text, sent = {}] = event;
      const told = send(state, actor, { kind, to: address(to), text, taskId: sent.task ?? null, ackRequested: !!sent.ack,
        replyTo: view.messages.findLast(item => item.sender === sent.answers)?.id ?? null }, sent.got);
      if (told && sent.on) view.messages.at(-1)!.writtenOn = state.history.at(-1)!.writtenOn = sent.on;
      break;
    }
    case "wake": addWake(state, findAgent(view, event[3])!, event[4]); break;
    case "create": createTask(state, actor, tasks[event[3]]!, event[3]); break;
    case "primary": changeRole(state, { kind: "role", agentId: event[3], role: event[4], primary: true, policyVersion }); break;
    case "tier": changeTier(state, { kind: "tier", agentId: event[3], tier: event[4], confirmed: false, policyVersion }); break;
    case "freeze": case "resume": freeze(state, { kind: "freeze", enabled: op === "freeze", policyVersion }); break;
    case "offline": setConnected(state, event[3], false); break;
    default: advance(state, actor, op, event[3], findTask(state, event[3]).version, { text: event[4], ...event[5] });
  }
}

// Of the keys that the chats have.
const prints: Record<string, string> = { iris: "91b7-3c05-e2d8", rowan: "0f6a-d714-95be", flint: "b83e-6129-47fc", sable: "5d20-af9b-1c63",
  moss: "e74c-08d1-b35a", wren: "27fe-5b90-6ad4" };

// A complete synthetic starting point. No live store, provider or clock.
export function seed(scenario: Scenario): State {
  const story = stories[scenario], moving = story.transfers ? transfersAt(seedTime) : null;
  const state: State = {
    view: {
      id: "studio-demo", name: "Example Game Studio", version: 1, policyVersion: 7, mode: "preview", now: seedTime,
      frozen: false, machines: structuredClone([...machines, story.extraMachine]),
      clients: [{ id: story.client, machine: story.clientOn ?? "remote", fingerprint: "c62e-0f94-ab71", connectedAt: seedTime - 11 * 60_000,
        ...story.claims && { claims: { ...story.claims }, kind: story.clientOn === "studio" ? "client" : "remote" } }],
      agents: structuredClone(agents), tasks: [], approvals: [], messages: [], omitted: { tasks: 0, messages: 0 },
      routes: [{ from: "orchestrator", to: "builder", tier: "B" }, { from: "builder", to: "reviewer", tier: "A" },
        ...story.routes ?? []],
      ...story.joined && structuredClone(story.joined), ...story.own && { own: structuredClone(story.own.settings) },
      rolePrompts: { prompts: defaultRolePrompts(), bounds: { ...rolePromptBounds } },
      ...story.files && { ...filesAt(seedTime), ...receivedAt(seedTime), transfers: moving?.transfers ?? [], recordVersion: moving?.recordVersion ?? 0 },
      noEnd: { available: true },
      runsFrom: { node: "/opt/node/bin/node", checkout: "/work/agentrelay" },
      capabilities: { ...Object.fromEntries(intentKinds.map(kind => [kind, { available: true }])),
        ...story.joined ? {} : noChats, ...story.files ? {} : { ...noFiles, ...noReceiving }, ...story.unavailable }
    },
    meta: {}, history: [], receipts: {}, sequence: 0, revokedHolders: {}, replacedKeys: {}, threads: {}, away: {}, unlisted: [], marked: [...story.own?.marked ?? []], homes: { ...story.homes }, woken: {}, ignored: {}, looked: {},
    depths: {}, handed: {}, written: {}, answered: {}, copies: {}, moving: [], following: [], record: moving?.record ?? noRecord()
  };
  // Where the page has transfers, the one without its final name would need a line of its own there.
  if (moving) state.view.received!.unnamed = [];
  // Every other agent is a guest. Only Heron has not said how it takes text.
  for (const agent of state.view.agents) if (agent.messaging.available) agent.kind = "guest";
  // Chats join before anything happens, so their wakes are counted like later ones.
  for (const [id, { thread, perHour = 30, ...claims }] of Object.entries(story.chats ?? {})) {
    Object.assign(findAgent(state.view, id)!, { kind: "client", machine: "studio", claims: { ...claims, name: id }, fingerprint: prints[id], wake: { enabled: true, perHour }, wakes: { lastHour: 0, days: [] } });
    if (thread) state.threads[id] = thread;
  }
  for (const [id, { machine, unlisted, ...claims }] of Object.entries(story.away ?? {})) {
    Object.assign(findAgent(state.view, id)!, { kind: "remote", machine });
    if (unlisted) state.unlisted.push(id);
    state.away[id] = claims;
  }
  for (const id of story.own?.here ?? []) state.view.machines.find(item => item.id === id)!.own = { here: true, there: true, counts: true, agreed: true };
  for (const id of story.own?.kept ?? []) findAgent(state.view, id)!.keptHere = true;
  const events = [...sharedEvents, ...story.events]
    .filter(event => event[2] === "say" || !story.without?.includes(event[3] ?? ""))
    // A text about a task never goes to another computer.
    .filter(event => event[2] !== "say" || !event[6]?.task || !story.away?.[event[4]])
    .map((event): Event => event[2] === "create" && story.recent?.includes(event[3])
      ? [110 - story.recent.indexOf(event[3]), event[1], "create", event[3]] : event)
    .sort((a, b) => b[0] - a[0]);
  for (const event of events) play(state, event);
  const { view } = state;
  view.now = seedTime;
  for (const agent of view.agents) Object.assign(agent, structuredClone(story.agents?.[agent.id]));
  for (const machine of view.machines) Object.assign(machine, structuredClone(story.machines?.[machine.id]));
  derive(state);
  leaveList(state);
  refreshWaiting(state);
  return state;
}

export const fixture = (scenario: Scenario): WorkspaceView => seed(scenario).view;
