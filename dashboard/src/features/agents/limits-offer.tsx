// Optional part of starting a session: the limits that let a chat write to a role
// and hear from it. They are added with the same action as “Add limit” in Approvals,
// one for each direction. A limit that exists already is never changed here.
import { roles, type Role, type Tier, type WorkspaceView } from "../../contracts";
import { elsewhere } from "../../shared/elsewhere";
import { useFollowUps, type After } from "../../shared/follow-up";
import { directions, limitOf, textRule, type Direction } from "../../shared/limits";
import { useWorkspace } from "../../shared/workspace";
import { capital, hasActiveSession } from "./model";

const added = "B";
// The session that starts. place: the other computer that its chat joined on, or null.
// mine: that one is his own as well. Two computers can have one name.
export type Self = { name: string; role: Role; tier: Tier; place: string | null; mine: boolean };
const between = ({ from, to }: Direction) => `from ${from} to ${to}`;
const missing = (seen: WorkspaceView, role: Role, others: readonly Role[]) =>
  directions(role, others).filter(way => limitOf(seen, way) === null);

export function LimitsOffer({ seen, self, others, change }: {
  seen: WorkspaceView; self: Self; others: readonly Role[]; change: (next: Role[]) => void;
}) {
  const { role, tier, place, mine } = self;
  const { can } = useWorkspace();
  const able = can("route");
  return <fieldset className="agent-limits-offer">
    <legend>Let it write to and hear from (optional)</legend>
    <div className="agent-row">{roles.map(item => <label key={item} className="check">
      <input type="checkbox" checked={others.includes(item)} disabled={!able.available && !others.includes(item)}
        onChange={event => change(roles.filter(known => known === item ? event.target.checked : others.includes(known)))} />
      {capital(item)}s</label>)}</div>
    {!able.available && <p className="agent-why">{able.reason}</p>}
    {others.length === 0 ? <p className="agent-hint">Nothing is added unless you choose a role. You can add limits later in Approvals.</p>
      : <>
        <ul className="agent-plain" aria-label="Role communication limits">{others.map(other =>
          <PairLimits key={other} seen={seen} self={self} other={other} />)}</ul>
        {missing(seen, role, others).length > 0 && <p>A limit is for the roles and not for this chat alone. It counts for every
          agent of the two roles and stays after this working session.</p>}
        {place !== null && mine && <p><strong>These limits are enough for messages between {place} and this computer.</strong> Where {place} has
          a limit for the same roles, the stricter one counts.</p>}
        {place !== null && !mine && <p><strong>These limits count on this computer only.</strong> The operator of {place} has to add them
          there as well.</p>}
        {tier === "A" && <p className="agent-why">This working session starts at tier A, so it can hear from others but write no messages itself.</p>}
      </>}
  </fieldset>;
}

// The two directions between the role of the session and another one. When both have a
// limit or both get one, that is one line. Two would read like the same line twice.
function PairLimits({ seen, self, other }: { seen: WorkspaceView; self: Self; other: Role }) {
  const { role } = self;
  const ways = directions(role, [other]).map(way => ({ ...way, now: limitOf(seen, way) }));
  const tiers = new Set(ways.map(way => way.now));
  const tasks = ways.some(way => way.now === null && way.from === "orchestrator" && way.to === "builder")
    ? ` ${taskNote(heldBack(seen, self))}` : "";
  const pair = `in both directions between ${role} and ${other}`;
  if (ways.length === 1 || (tiers.size > 1 && tiers.has(null))) return ways.map(({ now, ...way }) => <li key={way.from}>{now === null
    ? <><strong>Adds a limit {between(way)} with tier {added}.</strong> {textRule(way.from, way.to, added)}
      {way.from === "orchestrator" && way.to === "builder" && tasks}</>
    : <><strong>There is already a limit {between(way)} with tier {now}. It stays as it is.</strong>{" "}
      {textRule(way.from, way.to, now)}{now === "A" && refusesText}</>}</li>);
  if (tiers.size > 1) return <li><strong>There are already role communication limits {pair}. They stay as they are.</strong>
    <ul className="agent-plain">{ways.map(({ now, from, to }) => <li key={from}>{capital(between({ from, to }))}, tier {now}:{" "}
      {textRule(from, to, now)}{now === "A" && refusesText}</li>)}</ul></li>;
  const [tier] = tiers;
  return <li><strong>{tier === null ? `Adds role communication limits ${pair}, with tier ${added}.`
    : `There are already role communication limits ${pair}, with tier ${tier}. They stay as they are.`}</strong>{" "}
    {tier === "A" ? `No agent of one role may write a message to the other.${refusesText}`
      : "An agent of either role may write messages to the other, unless its own tier is A."}{tasks}</li>;
}
const refusesText = " Tier A refuses messages. You can change it in Approvals.";

// Agents that a limit from orchestrator to builder holds back: without it a task
// between two of tier C does not ask before a push. Empty while one side has none.
// A chat on another computer gets no task.
function heldBack(seen: WorkspaceView, self: Self) {
  const all = [...seen.agents.filter(agent => hasActiveSession(seen, agent) && elsewhere(seen, agent) === null), ...self.place === null ? [self] : []]
    .filter(agent => agent.tier === "C");
  const of = (role: Role) => all.filter(agent => agent.role === role).map(agent => agent.name);
  const sides = [of("orchestrator"), of("builder")];
  return sides.every(names => names.length) ? sides.flat() : [];
}

// What the new limit does to tasks. It changes them only for those agents.
const taskNote = (held: string[]) => held.length
  ? "Tasks from orchestrators to builders then ask you before push and merge too. " +
    `Now they do not where both agents are at tier C: ${held.join(", ")}.`
  : "Tasks from orchestrators to builders ask you before push and merge. Now they ask already, " +
    "because no orchestrator and builder are both at tier C.";

// What is left to do once the session has started. Undefined when nothing was chosen.
export function useLimits(role: Role, others: readonly Role[]): After | undefined {
  const follow = useFollowUps();
  if (!others.length) return undefined;
  return {
    pending: "If you close this, the limits are still added.",
    lost: "No role communication limit was added. If the working session has started, add them in Approvals.",
    run: (seen, version) => follow(missing(seen, role, others).map(way => ({
      undone: `The limit ${between(way)} was not added.`,
      unsure: `No answer about the limit ${between(way)}. It may have been added. Check it in Approvals.`,
      body(view) {
        // Somebody else was faster. What they chose stays.
        const now = limitOf(view, way);
        return now !== null ? `There is one with tier ${now} now, and it stays as it is.`
          : { kind: "route", ...way, tier: added, policyVersion: view.policyVersion };
      }
    })), version)
  };
}
