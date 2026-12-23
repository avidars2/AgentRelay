import { expect, test } from "vitest";
import { scenarios, type Agent, type WorkspaceView } from "../../contracts";
import { fixture } from "../../fixtures";
import { neighbour, overlaps, place, type Box, type Layout } from "./layout";
import { pillText } from "./map";
import { chart, markerOf, reachOf } from "./model";

const draw = (view: WorkspaceView) => place(chart(view), pillText);
const strips = (layout: Layout) => layout.links.flatMap(({ link, points }) => points.slice(1).map((end, index) => {
  const start = points[index]!;
  return { link, flat: start.y === end.y, box: { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
    width: Math.abs(start.x - end.x), height: Math.abs(start.y - end.y) } };
}));
const agent = (view: WorkspaceView, id: string) => view.agents.find(item => item.id === id)!;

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

for (const [name, view] of views) {
  test(`${name}: nothing on the map covers an agent or another pill`, () => {
    const layout = draw(view);
    expect(layout.agents).toHaveLength(view.agents.length);
    const solid: Box[] = [...layout.agents, ...layout.links.map(link => link.label)];
    solid.forEach((box, index) => {
      for (const other of solid.slice(index + 1)) expect(overlaps(box, other)).toBe(false);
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

  test(`${name}: no line runs behind an agent or on top of another line`, () => {
    const layout = draw(view);
    const all = strips(layout);
    for (const { box } of all) {
      // Touching the edge is where a line starts and ends.
      for (const mark of layout.agents) {
        expect(overlaps(box, { x: mark.x + 1, y: mark.y + 1, width: mark.width - 2, height: mark.height - 2 })).toBe(false);
      }
    }
    all.forEach((one, index) => {
      for (const two of all.slice(index + 1)) {
        if (one.link !== two.link && one.flat === two.flat) expect(overlaps(one.box, two.box, 2)).toBe(false);
      }
    });
  });

  test(`${name}: the arrow keys reach every place from the first one`, () => {
    const layout = draw(view);
    const places = [...layout.regions.filter(item => item.region.machine).map(item => ({ key: `machine:${item.region.id}`,
      x: item.x, y: item.y, width: item.width, height: 40 })),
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
  expect(line("iris>flint").tasks.find(task => task.id === "export-guide")).toMatchObject({ owner: null });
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
