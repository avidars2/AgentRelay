import { expect, test } from "vitest";
import { scenarios, type Agent, type TaskView, type WorkspaceView } from "../../contracts";
import { fixture } from "../../fixtures";
import { clear, neighbour, overlaps, place, stub, tip, type Box, type Layout } from "./layout";
import { pillText } from "./map";
import { chart, markerOf, reachOf, regionFacts, shownFacts } from "./model";

const draw = (view: WorkspaceView) => place(chart(view), pillText);
const strips = (layout: Layout) => layout.links.flatMap(({ link, points }) => points.slice(1).map((end, index) => {
  const start = points[index]!;
  return { link, flat: start.y === end.y, box: { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
    width: Math.abs(start.x - end.x), height: Math.abs(start.y - end.y) } };
}));
const agent = (view: WorkspaceView, id: string) => view.agents.find(item => item.id === id)!;
const heads = (layout: Layout): Box[] => layout.regions.map(item =>
  ({ x: item.x, y: item.y, width: item.width, height: item.idle ? item.height : layout.headHeight }));

// The seeded scenarios, and changes that an operator can cause.
const views: [string, WorkspaceView][] = scenarios.map(name => [name, fixture(name)]);
const crowded = fixture("Normal day");
for (const item of crowded.agents) Object.assign(item, { machine: "studio", reportsTo: item.id === "iris" ? null : "iris" });
views.push(["everyone on one machine", crowded]);
const upward = fixture("Approvals pending");
upward.tasks.forEach((task, index) => Object.assign(task, { phase: "running", hold: null, pending: null,
  origin: upward.agents[index % 7]!.id, owner: upward.agents[(index * 3 + 1) % 7]!.id }));
views.push(["work in every direction", upward]);
const lost = fixture("Laptop offline");
Object.assign(agent(lost, "flint"), { machine: null, state: "unknown" });
views.push(["an agent without a machine", lost]);
const named = fixture("Conflicting instructions");
for (const item of [...named.agents, ...named.machines]) item.name = `${item.name} of the canyon release department`.slice(0, 40);
views.push(["names at the limit of the form", named]);
// The longest words a pill can hold, on every line at once.
const wordy = fixture("Normal day");
wordy.tasks = wordy.agents.flatMap(to => to.reportsTo === null ? [] : [1, 2].map((part): TaskView => ({
  ...wordy.tasks.find(task => task.id === "demo-1")!, id: `${to.id}-${part}`, origin: to.reportsTo, owner: to.id, phase: "uncertain" })));
views.push(["the longest pill on every line", wordy]);
const many = fixture("Normal day");
many.agents = Array.from({ length: 30 }, (_, index): Agent => ({ ...agent(many, "moss"), id: `a${index}`, name: `Agent ${index}`,
  role: index ? "builder" : "orchestrator", primary: !index, machine: ["studio", "mobile", "remote"][index % 3]!,
  reportsTo: index ? `a${Math.floor((index - 1) / 4)}` : null }));
many.tasks = many.tasks.map((task, index) => ({ ...task, phase: "running", hold: null, pending: null,
  origin: `a${index}`, owner: `a${index * 2 + 3}` }));
views.push(["thirty agents", many]);

for (const [name, view] of views) {
  test(`${name}: nothing on the map covers an agent, a heading or another pill`, () => {
    const layout = draw(view);
    expect(layout.agents).toHaveLength(view.agents.length);
    const solid: Box[] = [...layout.agents, ...layout.links.map(link => link.label)];
    solid.forEach((box, index) => {
      for (const other of solid.slice(index + 1)) expect(overlaps(box, other, 3)).toBe(false);
      for (const head of heads(layout)) expect(overlaps(box, head)).toBe(false);
      expect(box.x >= 0 && box.y >= 0 && box.x + box.width <= layout.width && box.y + box.height <= layout.height).toBe(true);
    });
    for (const mark of layout.agents) {
      const home = layout.regions.filter(region => overlaps(mark, region));
      expect(home).toHaveLength(1);
      expect(home[0]!.region.marks).toContain(mark.mark);
    }
    layout.regions.forEach((box, index) => {
      for (const other of layout.regions.slice(index + 1)) expect(overlaps(box, other)).toBe(false);
    });
  });

  test(`${name}: every line can be followed from its sender to its receiver`, () => {
    const layout = draw(view);
    const all = strips(layout);
    const at = (id: string) => layout.agents.find(item => item.mark.agent.id === id)!;
    for (const { link, points } of layout.links) {
      const [from, to, start, end] = [at(link.from.id), at(link.to.id), points[0]!, points.at(-1)!];
      expect([start.y, end.y]).toEqual([from.y + from.height, to.y]);
      expect(start.x > from.x && start.x < from.x + from.width && end.x > to.x && end.x < to.x + to.width).toBe(true);
      // Out at the bottom, in at the top, with room for the arrow and its sign.
      expect(points[1]!.y - start.y).toBeGreaterThanOrEqual(stub);
      expect(end.y - points.at(-2)!.y).toBeGreaterThanOrEqual(tip);
    }
    for (const { box } of all) {
      // Touching the edge is where a line starts and ends.
      for (const mark of layout.agents) {
        expect(overlaps(box, { x: mark.x + 1, y: mark.y + 1, width: mark.width - 2, height: mark.height - 2 })).toBe(false);
      }
      for (const head of heads(layout)) expect(overlaps(box, head)).toBe(false);
    }
    // Lines cross, but never run on or close beside each other. On one lane there is a clear break between two.
    all.forEach((one, index) => {
      for (const two of all.slice(index + 1)) {
        if (one.link !== two.link && one.flat === two.flat) expect(overlaps(one.box, two.box, 5)).toBe(false);
      }
    });
  });

  test(`${name}: a pill shows its own line on both sides and stays off every other line`, () => {
    const layout = draw(view);
    for (const { link, points, label } of layout.links) {
      for (const strip of strips(layout)) {
        if (strip.link !== link) expect(overlaps(label, strip.box, clear - 1), `${link.id} on ${strip.link.id}`).toBe(false);
      }
      const on = points.slice(1).flatMap((end, index) => {
        const start = points[index]!;
        const flat = start.y === end.y;
        const middle = { x: label.x + label.width / 2, y: label.y + label.height / 2 };
        if (Math.abs(flat ? middle.y - start.y : middle.x - start.x) > .01) return [];
        const [a, b, low, high] = flat ? [start.x, end.x, label.x, label.x + label.width] : [start.y, end.y, label.y, label.y + label.height];
        return [{ sides: a < b ? [low - a, b - high] : [a - high, low - b], last: index === points.length - 2 }];
      });
      expect(on.some(({ sides, last }) => sides[0]! >= stub - .01 && sides[1]! >= (last ? tip : stub) - .01), link.id).toBe(true);
    }
  });

  test(`${name}: the arrow keys reach every place from the first one`, () => {
    const layout = draw(view);
    const places = [...layout.regions.filter(item => item.region.machine).map(item => ({ key: `machine:${item.region.id}`,
      x: item.x, y: item.y, width: item.width, height: item.idle ? item.height : layout.headHeight })),
    ...layout.agents.map(item => ({ ...item, key: `agent:${item.mark.agent.id}` })),
    ...layout.links.map(item => ({ ...item.label, key: `link:${item.link.id}` }))];
    const reached = new Set([`agent:${layout.agents[0]!.mark.agent.id}`]);
    for (const key of reached) {
      for (const direction of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"] as const) {
        const next = neighbour(places, key, direction);
        if (next) reached.add(next);
      }
    }
    expect(places.map(item => item.key).filter(key => !reached.has(key))).toEqual([]);
  });
}

test.each(scenarios)("%s: every pill has room for its words", scenario => {
  expect(draw(fixture(scenario)).links.filter(item => item.short).map(item => item.link.id)).toEqual([]);
});

test("the same view gives the same picture, whatever the order of its rows", () => {
  const view = fixture("Normal day");
  const again = structuredClone(view);
  for (const rows of [again.agents, again.machines, again.tasks] as unknown[][]) rows.reverse();
  expect(draw(again)).toEqual(draw(view));
});

test("lines follow the reporting line and the work, and unknown outcomes are not running work", () => {
  const { links } = chart(fixture("Laptop offline"));
  const line = (id: string) => links.find(link => link.id === id)!;
  expect(line("iris>flint")).toMatchObject({ directs: true, reach: "down" });
  expect(line("iris>flint").tasks.map(markerOf)[0]).toBe("unknown");
  // Rowan leads Sable, but Iris sent the lighting.
  expect(line("iris>sable")).toMatchObject({ directs: false, reach: "ok" });
  expect(line("iris>sable").tasks.map(markerOf)).toEqual(["running"]);
  // Offered work flows to the primary builder and is still nobody's.
  const offered = line("iris>flint").tasks.find(task => task.id === "export-guide")!;
  expect(offered).toMatchObject({ owner: null });
  expect(markerOf(offered)).toBe("unassigned");
  expect(markerOf({ ...offered, owner: "flint", phase: "accepted" })).toBe("waiting");
});

test("an agent that is silent, revoked or on an unknown machine never counts as reachable", () => {
  const view = fixture("Normal day");
  const with_ = (change: Partial<Agent>) => reachOf(view, { ...agent(view, "flint"), ...change });
  expect(with_({})).toBe("ok");
  expect(with_({ state: "unresponsive" })).toBe("down");
  expect(with_({ state: "expired", session: null })).toBe("down");
  expect(with_({ state: "unknown" })).toBe("unknown");
  expect(with_({ machine: null })).toBe("unknown");
});

test("tasks whose agents left the view are still counted", () => {
  const view = fixture("Normal day");
  view.tasks.find(task => task.id === "demo-1")!.owner = "gone";
  expect(chart(view).loose.map(task => task.id)).toEqual(["demo-1"]);
});

test("a heading gets a second line for facts that do not fit beside each other", () => {
  const view = fixture("Normal day");
  const usual = draw(view).headHeight;
  const laptop = view.machines.find(item => item.id === "mobile")!;
  Object.assign(laptop, { trust: "changed", connected: false, presentedFingerprint: laptop.fingerprint,
    identityWarning: { fingerprint: "5b07-fe19-d6a2", firstAt: view.now, lastAt: view.now, attempts: 1 } });
  const layout = draw(view);
  const { region } = layout.regions.find(item => item.region.machine?.id === "mobile")!;
  expect(regionFacts(region).map(fact => fact.text)).toEqual(["Windows", "Needs approval again", "Another key was shown"]);
  expect(shownFacts(region).map(fact => fact.text)).toEqual(["Needs approval again", "Another key was shown"]);
  expect(layout.headHeight).toBeGreaterThan(usual);
});
