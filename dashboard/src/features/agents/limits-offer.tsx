// Optional part of starting a session: the limits that let a chat write to a role
// and hear from it. They are added with the same action as “Add limit” in Approvals,
// one for each direction. A limit that exists already is never changed here.
import { roles, type Role, type WorkspaceView } from "../../contracts";
import type { After } from "../../components/action-dialog";
import { directions, limitOf, textRule, type Direction } from "../../shared/limits";
import { useWorkspace } from "../../shared/workspace";
import { capital } from "./model";

const added = "B";
const between = ({ from, to }: Direction) => `from ${from} to ${to}`;
const missing = (seen: WorkspaceView, role: Role, others: readonly Role[]) =>
  directions(role, others).filter(way => limitOf(seen, way) === null);

export function LimitsOffer({ seen, role, others, change, ownTierA }: {
  seen: WorkspaceView; role: Role; others: readonly Role[]; change: (next: Role[]) => void; ownTierA: boolean;
}) {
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
        <ul className="agent-plain" aria-label="Limits between roles">{directions(role, others).map(way => {
          const now = limitOf(seen, way);
          return <li key={way.from + way.to}>{now === null
            ? <><strong>Adds a limit {between(way)} with tier {added}.</strong> {textRule(way.from, way.to, added)}</>
            : <><strong>There is already a limit {between(way)} with tier {now}. It stays as it is.</strong>{" "}
              {textRule(way.from, way.to, now)}{now === "A" && " Tier A refuses text. You can change it in Approvals."}</>}</li>;
        })}</ul>
        {missing(seen, role, others).length > 0 && <p>A limit is for the roles and not for this chat alone. It counts for every
          agent of the two roles, stays after this session, and also caps the work that one sends the other at
          tier {added}. Approvals you gave for work that has not started end.</p>}
        {ownTierA && <p className="agent-why">This session starts at tier A, so it can hear from others but write no text itself.</p>}
      </>}
  </fieldset>;
}

// The page learns the new version of the rules from the service, a moment after
// the answer. Without it the next action would be refused as out of date.
const patience = 3_000, look = 25;

// What is left to do once the session has started. Null when nothing was chosen.
export function useLimits(role: Role, others: readonly Role[]): After | undefined {
  const { latest, submit } = useWorkspace();
  if (!others.length) return undefined;
  return {
    lost: "No limit between roles was added. If the session has started, add them in Approvals.",
    async run(seen, version) {
      const left: string[] = [];
      let reached = version;
      for (const way of missing(seen, role, others)) {
        for (let waited = 0; latest().version < reached && waited < patience; waited += look) {
          await new Promise(done => setTimeout(done, look));
        }
        const view = latest();
        const now = limitOf(view, way);
        // Somebody else was faster. What they chose stays.
        if (now !== null) {
          left.push(`The limit ${between(way)} was not added. There is one with tier ${now} now, and it stays as it is.`);
          continue;
        }
        const outcome = await submit({ kind: "route", ...way, tier: added, policyVersion: view.policyVersion });
        if (outcome.status === "confirmed") reached = outcome.version;
        else left.push(outcome.status === "denied" ? `The limit ${between(way)} was not added. ${outcome.message}`
          : `No answer about the limit ${between(way)}. It may have been added. Check it in Approvals.`);
      }
      return left;
    }
  };
}
