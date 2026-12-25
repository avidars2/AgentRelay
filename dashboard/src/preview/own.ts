// Other computers of the operator in the preview: the marks of both sides, and
// what follows from them. The words are those of src/dashboard/devices and
// src/dashboard/actions/own.ts.
import type { Agent, IntentBody, Machine, WorkspaceView } from "../contracts";
import { extendThere, roleThere, tierThere } from "../shared/own";
import { need, type State } from "./types";

type Body<K extends IntentBody["kind"]> = Extract<IntentBody, { kind: K }>;

export const agreed = ({ view }: State, id: string | null) => !!view.machines.find(item => item.id === id)?.own?.agreed;

// What each computer says about its mark is known only while it is connected.
export function reportOwn(state: State) {
  const { view, marked } = state;
  for (const machine of view.machines) {
    if (machine.host) continue;
    const here = !!machine.own?.here;
    const before = machine.own?.counts;
    const there = machine.connected && machine.trust === "paired" ? marked.includes(machine.id) : null;
    machine.own = { here, there, counts: here && there === true, ...here && there === true && { tasks: true as const },
      agreed: here && (there ?? !!machine.own?.agreed) };
    if (!before && machine.own.counts) join(state, machine);
  }
  // Work there is known only while that computer says it.
  for (const agent of view.agents) {
    const works = agent.worksAt?.filter(item => view.machines.find(machine => machine.id === item.machine)?.own?.counts);
    if (!works?.length || !agent.session) delete agent.worksAt; else agent.worksAt = works;
  }
}

export function clearMark(state: State, machine: Machine) {
  if (machine.own) machine.own.here = false;
  state.marked = state.marked.filter(id => id !== machine.id);
  const { own } = state.view;
  if (own) own.routes = own.routes.filter(rule => rule.machine !== machine.id);
}

export function mark(state: State, machine: Machine, fingerprint: string | null) {
  const { name } = machine;
  need(machine.trust === "paired", "unavailable", `${name} is not trusted now. Pair it first.`);
  need(!machine.identityWarning, "conflict", `Another key claims to be ${name}. Decide about that first.`);
  need(fingerprint, "confirmation_required", `Compare the fingerprint of ${name} on both screens first.`);
  need(fingerprint === machine.fingerprint, "conflict", `The fingerprint does not match the approved one of ${name}. Nothing changed.`);
  need(!machine.own?.here, "unavailable", `${name} is already marked as your own computer.`);
  machine.own = { here: true, there: null, counts: false, agreed: false };
  return `Marked ${name} as your own computer. It counts once ${name} has the same mark for this one.`;
}

// Its chats that have a session there and waited here get one, never as primary.
function join(state: State, machine: Machine) {
  const { view } = state;
  for (const client of view.clients.filter(item => item.machine === machine.id && state.homes[item.id])) {
    const { name, role, tier, leftMs } = state.homes[client.id]!;
    const id = name.toLowerCase();
    if (view.agents.some(agent => agent.id === id)) continue;
    view.agents.push({ id, name, kind: "remote", home: { tier, paused: false }, machine: machine.id, role, primary: false,
      tier: tier === "A" ? "A" : "B", state: "waiting", provider: null, model: null, usage: null, reportsTo: null,
      session: { expires: view.now + leftMs, paused: false }, messaging: { available: true } });
    state.away[id] = client.claims!;
    delete state.homes[client.id];
    view.clients = view.clients.filter(item => item !== client);
    view.policyVersion++;
  }
}

export function setRestarts(state: State, { perHour }: Body<"own_restarts">) {
  const { own } = state.view;
  need(own, "unavailable", "Other computers of yours are not connected to this workspace service.");
  need(perHour === null || (Number.isInteger(perHour) && perHour >= 1 && perHour <= own.mostRestarts), "invalid",
    `Choose at most ${own.mostRestarts} an hour, or no limit.`);
  own.restarts = perHour;
  return perHour === null ? "Your messages from another computer of yours let stopped chains here go on, and wake chats past the limits on wake-ups, every time."
    : `Your messages from another computer of yours let stopped chains here go on, or wake chats past the limits on wake-ups, ${perHour === 1 ? "once" : `${perHour} times`} an hour at most.`;
}

// Home decides about these. The service refuses them here.
export function checkHome(view: WorkspaceView, agent: Agent | undefined, body: Body<"role"> | Body<"tier"> | Body<"session">) {
  if (!agent?.home) return;
  const place = view.machines.find(item => item.id === agent.machine)?.name ?? "another computer";
  need(body.kind !== "session", "forbidden", extendThere(place));
  need(body.kind !== "role" || body.role === agent.role, "forbidden", roleThere(place));
  need(body.kind !== "tier" || body.tier <= agent.home.tier, "forbidden", tierThere(agent.home, place));
}

// The limit for a text between two agents. For one that goes to another computer
// of the operator or comes from there, the limit of that computer counts as well.
export function textTier(view: WorkspaceView, from: Agent, to: Agent) {
  const fits = (rule: { from: string; to: string }) => rule.from === from.role && rule.to === to.role;
  const here = view.routes.find(fits)?.tier;
  const away = [from, to].filter(agent => agent.kind === "remote");
  const there = away.length === 1 ? view.own?.routes.find(rule => fits(rule) && rule.machine === away[0]!.machine)?.tier : undefined;
  return here && there ? (here < there ? here : there) : here ?? there ?? null;
}
