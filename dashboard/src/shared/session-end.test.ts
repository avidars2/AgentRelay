import { expect, test } from "vitest";
import { fixture } from "../fixtures";
import { endsSoon, hasActiveSession, sessionGate, takeoverGate } from "../features/agents/model";
import { sessionClock, sessionState } from "../features/machines/status";
import { barrier } from "../features/messages/model";
import { deriveAlerts } from "../features/notifications/alerts";
import { sessionLine } from "../variants/a/model";
import { team } from "../variants/b/model";
import { builderAtSend } from "./asks";
import { sessionLeft } from "./format";
import { runs, timerEnd } from "./session-end";

const year = 365 * 86_400_000;
// "Normal day", in which every working session that runs has no end. `later` moves its clock.
function endless(later = 0) {
  const view = fixture("Normal day");
  const ids = view.agents.filter(agent => hasActiveSession(view, agent)).map(agent => agent.id);
  for (const agent of view.agents) if (ids.includes(agent.id)) agent.session!.expires = null;
  view.now += later;
  return { view, agents: view.agents.filter(agent => ids.includes(agent.id)) };
}

test("a session without an end always runs, and one that ended for every clock never does", () => {
  for (const now of [0, 1, Date.now(), 1e15]) {
    expect(runs(null, now)).toBe(true);
    expect(runs(0, now)).toBe(false);
  }
  expect([runs(5, 4), runs(5, 5)]).toEqual([true, false]);
  expect([timerEnd(null), timerEnd(5), timerEnd(0)]).toEqual([Infinity, 5, 0]);
});

test("ten years later the page still takes such a session as running, and never as ending", () => {
  const { view, agents } = endless(10 * year);
  expect(agents.length).toBeGreaterThan(3);
  for (const agent of agents) {
    expect([hasActiveSession(view, agent), endsSoon(view, agent)]).toEqual([true, false]);
    expect(sessionState(view, agent.session)).toBe("active");
    expect(sessionGate(view, agent)).toEqual(sessionGate(endless().view, agent));
    expect(takeoverGate(view, agent)).toEqual(takeoverGate(endless().view, agent));
    expect(barrier(view, agent)).toEqual(barrier(endless().view, agent));
    expect(builderAtSend(view, agent)).toBe(agent);
  }
  const names = agents.map(agent => agent.name);
  for (const { title, detail } of deriveAlerts(view))
    if (/session/i.test(title + detail)) expect(names.filter(name => title.includes(name))).toEqual([]);
});

test("where a time would stand it reads \"No end\", in the lists and in both designs that print it", () => {
  const { view, agents } = endless(), agent = agents[0]!;
  expect(sessionLeft(view, null)).toBe("No end");
  expect(sessionClock(view, agent.session)).toEqual({ label: "No end", tone: "neutral" });
  expect(sessionLine(view, agent)).toBe("No end");
  agent.session!.paused = true;
  agent.state = "paused";
  expect(sessionClock(view, agent.session)).toEqual({ label: "Paused, no end", tone: "warn" });
  expect(team(view).shown.find(person => person.agent.id === agent.id)!.text).toContain("Working session has no end");
  expect(sessionClock(view, null).label).not.toContain("No end");
});
