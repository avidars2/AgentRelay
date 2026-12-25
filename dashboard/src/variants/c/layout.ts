// Where everything stands on the map. Computed from the chart alone, without
// measuring, chance or time, so the same view always gives the same picture.
//
// Machines are columns and the depth in the hierarchy is the row. Lines run
// only in the channels between rows and the gutters between columns, each in
// its own lane, so no line passes behind an agent or lies on another line.
//
// A pill sits on a straight stretch of its own line, with line to see on both
// sides, and keeps a gap to every agent, arrow, other pill and other line. If
// no such place exists, the channel or the gutter grows until there is one.
import { agentStatus } from "../../shared/format";
import { shownFacts, type Chart, type Link, type Mark, type Region } from "./model";

export const agentWidth = 224;
const pillHeight = 24;
const lane = 28, gap = 26, margin = 14;
// Between a card and the first lane, and between the last lane and an arrow.
const above = 6, below = 22;
// What a pill leaves free: beside it, on its own line, and at the arrow with its sign.
export const clear = 8, stub = 10, tip = 30;

// A name that does not fit beside its state wraps, and the state goes below.
// A chart with such a name gets taller cards.
const agentHeight = (chart: Chart) => chart.regions.some(region => region.marks.some(({ agent }) =>
  agent.name.length * 10 + agentStatus(agent).label.length * 8 + 26 > agentWidth - 24)) ? 140 : 104;
// A region is at least one agent wide. Facts longer than that take a second line.
const factLine = 32, factHeight = 19;
const factText = (region: Region) => shownFacts(region).map(fact => fact.text).join(" · ");
const headHeight = (chart: Chart) => Math.max(...chart.regions.map(({ name, clients }) =>
  name.length > (clients ? 12 : 22) ? clients ? 96 : 74 : 52), 52) +
  (chart.regions.some(region => factText(region).length > factLine) ? factHeight : 0);
// The same beside the name of a machine without an agent, in a narrower row.
const idleHeight = (chart: Chart) => chart.idle.some(region => region.name.length > 18 ||
  region.name.length * 9 + factText(region).length * 7.5 + (region.clients ? 120 : 0) > 280) ? 56 : 40;

export type Point = { x: number; y: number };
export type Box = Point & { width: number; height: number };
// Short: only the sign fits. The words stay in the name of the button.
export type PlacedLink = { link: Link; points: Point[]; label: Box; short: boolean };
export type Layout = {
  headHeight: number;
  width: number; height: number;
  regions: (Box & { region: Region; idle: boolean })[];
  agents: (Box & { mark: Mark })[];
  links: PlacedLink[];
};

// Room for the text of a pill. Too wide is safe, too narrow would clip.
export const pillWidth = (text: string) => text ? Math.ceil(text.length * 8) + 40 : pillHeight;
export const overlaps = (a: Box, b: Box, space = 0) => a.x < b.x + b.width + space && b.x < a.x + a.width + space &&
  a.y < b.y + b.height + space && b.y < a.y + a.height + space;

type Cell = { mark: Mark; row: number; column: number };
type Route = { link: Link; from: Cell; to: Cell; straight: boolean; gutter: number | null; exit: number; enter: number };
type Run = { route: Route; end: "exit" | "enter"; from: number; to: number; outer: number };

// The first gets the middle, the next ones stand right and left of it.
const centred = <T,>(items: T[]) => items.reduce<T[]>((row, item, index) => index % 2 ? [...row, item] : [item, ...row], []);

// Extra room for pills: under the lanes of a channel, and left or right of the
// lanes of a gutter.
type Room = Map<string, number>;

export function place(chart: Chart, pillText: (link: Link) => string): Layout {
  const room: Room = new Map();
  for (let round = 0; ; round++) {
    const { layout, short } = attempt(chart, pillText, room);
    if (!short.length || round === 24) return layout;
    for (const key of new Set(short)) room.set(key, (room.get(key) ?? 0) + 14);
  }
}

function attempt(chart: Chart, pillText: (link: Link) => string, extra: Room): { layout: Layout; short: string[] } {
  const agentSize = { width: agentWidth, height: agentHeight(chart) };
  const head = headHeight(chart), idle = idleHeight(chart);
  const rows = Math.max(1, ...chart.regions.flatMap(region => region.marks.map(mark => mark.depth + 1)));
  // Columns of agents, with the gutters around them. Gutter n is left of column n.
  const cells = new Map<string, Cell>();
  const spans: { region: Region; first: number; last: number }[] = [];
  let columns = 0;
  for (const region of centred(chart.regions)) {
    const used = Array<number>(rows).fill(0);
    for (const mark of region.marks) {
      cells.set(mark.agent.id, { mark, row: mark.depth, column: columns + used[mark.depth]! });
      used[mark.depth]!++;
    }
    const wide = Math.max(1, ...used);
    spans.push({ region, first: columns, last: columns + wide - 1 });
    // One extra, so each region has a gutter of its own on its right side.
    columns += wide + 1;
  }

  const routes = chart.links.map((link): Route => {
    const from = cells.get(link.from.id)!, to = cells.get(link.to.id)!;
    const near = from.row === to.row - 1;
    return { link, from, to, straight: near && from.column === to.column,
      gutter: near ? null : from.column > to.column ? to.column + 1 : to.column, exit: from.row, enter: to.row - 1 };
  });

  const inGutter = (gutter: number) => routes.filter(route => route.gutter === gutter);
  const x: number[] = [];
  const gutterX: number[] = [];
  let width = margin;
  const boxes = spans.map(({ region, first, last }) => {
    const left = width;
    for (let column = first; column <= last + 1; column++) {
      const lanes = Math.max(gap, inGutter(column).length * lane + 12);
      const left = extra.get(`left ${column}`) ?? 0;
      gutterX[column] = width + left + lanes / 2;
      const room = left + lanes + (extra.get(`right ${column}`) ?? 0);
      width += room;
      if (column <= last) { x[column] = width; width += agentSize.width; }
    }
    const box = { region, x: left, width: width - left };
    width += gap;
    return box;
  });
  const gutterLane = (route: Route) => {
    const all = inGutter(route.gutter!);
    return gutterX[route.gutter!]! + (all.indexOf(route) - (all.length - 1) / 2) * lane;
  };

  // Ports: a straight line keeps the middle. Others leave and arrive on the
  // side they come from: at even steps out, at odd steps in, so the two never
  // share an x. Next to a straight line the first two steps in stay
  // free, so a short pill fits on it.
  const middle = (cell: Cell) => x[cell.column]! + agentSize.width / 2;
  const side = (at: Cell, other: Cell, route: Route) =>
    Math.sign((route.gutter === null ? middle(other) : gutterLane(route)) - middle(at)) || 1;
  const steps = new Map<string, number>();
  for (const cell of cells.values()) {
    for (const end of ["exit", "enter"] as const) {
      const here = routes.filter(route => (end === "exit" ? route.from : route.to) === cell);
      const first = end === "exit" ? 2 : here.some(route => route.straight) ? 5 : 1;
      for (const direction of [-1, 1]) {
        here.filter(route => !route.straight && side(cell, end === "exit" ? route.to : route.from, route) === direction)
          .forEach((route, index) => steps.set(`${end} ${route.link.id}`, direction * (first + index * 2)));
      }
    }
  }
  const step = Math.min(14, (agentSize.width / 2 - 10) / Math.max(1, ...[...steps.values()].map(Math.abs)));
  const portOf = (end: "exit" | "enter", route: Route) =>
    middle(end === "exit" ? route.from : route.to) + step * (steps.get(`${end} ${route.link.id}`) ?? 0);

  // Channel n is below row n. Channel -1 is above the first row.
  const lanes = new Map<string, number>();
  const channelHeight: number[] = [];
  for (let channel = -1; channel < rows; channel++) {
    const runs = routes.filter(route => !route.straight).flatMap((route): Run[] => {
      const out = portOf("exit", route), into = portOf("enter", route);
      if (route.gutter === null) {
        return route.exit === channel ? [{ route, end: "exit", from: out, to: into, outer: Math.abs(out - middle(route.from)) }] : [];
      }
      return [
        ...route.exit === channel ? [{ route, end: "exit" as const, from: out, to: gutterLane(route),
          outer: Math.abs(out - middle(route.from)) }] : [],
        ...route.enter === channel ? [{ route, end: "enter" as const, from: gutterLane(route), to: into, outer: 0 }] : []
      ];
    }).sort((a, b) => b.outer - a.outer || (a.route.link.id < b.route.link.id ? -1 : 1));
    const taken: [number, number][][] = [];
    for (const run of runs) {
      const range: [number, number] = [Math.min(run.from, run.to) - 14, Math.max(run.from, run.to) + 14];
      let free = taken.findIndex(used => used.every(([a, b]) => range[1] < a || range[0] > b));
      if (free < 0) free = taken.push([]) - 1;
      taken[free]!.push(range);
      lanes.set(`${channel} ${run.end} ${run.route.link.id}`, free);
    }
    const inside = channel >= 0 && channel < rows - 1;
    channelHeight[channel + 1] = (extra.get(`under ${channel}`) ?? 0) + (taken.length ? above + taken.length * lane +
      (inside || channel < 0 ? below : 8) : inside ? stub + pillHeight + tip : channel < 0 ? 0 : 16);
  }
  const rowY: number[] = [];
  let height = margin + head + channelHeight[0]!;
  for (let row = 0; row < rows; row++) {
    rowY[row] = height;
    height += agentSize.height + channelHeight[row + 1]!;
  }
  const bottom = height;
  const laneY = (channel: number, end: string, route: Route) =>
    (channel < 0 ? margin + head : rowY[channel]! + agentSize.height) + above + lane / 2 +
    lanes.get(`${channel} ${end} ${route.link.id}`)! * lane;

  const lines = routes.map(route => {
    const start = { x: portOf("exit", route), y: rowY[route.from.row]! + agentSize.height };
    const end = { x: portOf("enter", route), y: rowY[route.to.row]! };
    if (route.straight) return [start, end];
    const out = laneY(route.exit, "exit", route);
    if (route.gutter === null) return [start, { x: start.x, y: out }, { x: end.x, y: out }, end];
    const across = gutterLane(route), into = laneY(route.enter, "enter", route);
    return [start, { x: start.x, y: out }, { x: across, y: out }, { x: across, y: into }, { x: end.x, y: into }, end];
  });
  const agents = [...cells.values()].map(({ mark, row, column }) =>
    ({ mark, x: x[column]!, y: rowY[row]!, ...agentSize })).sort((a, b) => a.y - b.y || a.x - b.x);

  const regions: Layout["regions"] = boxes.map(box => ({ ...box, y: margin, height: bottom - margin, idle: false }));
  const full = Math.max(chart.regions.length ? width - gap + margin : 0, 640);
  // Machines without an agent stand in rows below, out of the way of the lines.
  if (chart.idle.length) {
    const across = Math.min(chart.idle.length, Math.max(1, Math.floor((full - 2 * margin + gap) / (320 + gap))));
    const wide = (full - 2 * margin - (across - 1) * gap) / across;
    chart.idle.forEach((region, index) => regions.push({ region, idle: true, width: Math.min(wide, 460), height: idle,
      x: margin + (index % across) * (wide + gap), y: bottom + 16 + Math.floor(index / across) * (idle + 12) }));
    height = bottom + 16 + Math.ceil(chart.idle.length / across) * (idle + 12) - 12;
  }

  const pills: { box: Box; short: boolean }[] = [];
  const crowded: string[] = [];
  const spots = routes.map((route, index) => {
    const others = lines.filter((_, other) => other !== index);
    const free = (width: number) => places(lines[index]!, width, agents, others, rowY[route.to.row]!);
    return { route, index, free, wide: free(pillWidth(pillText(route.link))) };
  });
  // The line with the least choice goes first.
  for (const { route, index, free, wide } of spots.sort((a, b) => a.wide.length - b.wide.length || a.index - b.index)) {
    const open = (box: Box) => pills.every(pill => !overlaps(box, pill.box, pillGap));
    const box = wide.find(open);
    pills[index] = box ? { box, short: false } : { box: free(pillHeight).find(open) ?? halfway(lines[index]!), short: true };
    if (!box) crowded.push(growth(route));
  }
  return { short: crowded, layout: {
    width: full, height: height + margin, headHeight: head, regions, agents,
    links: routes.map((route, index) => ({ link: route.link, points: lines[index]!, label: pills[index]!.box, short: pills[index]!.short }))
  } };
}

// Where a line without a place for its pill needs room.
function growth({ from, to, straight, gutter, exit }: Route) {
  if (straight) return `under ${exit}`;
  // Left of the first gutter there is only the edge, so the line moves away from it.
  if (gutter === 0) return "left 0";
  // A line that turns down in a gutter comes to it from the side of its sender.
  if (gutter !== null) return `${from.column < gutter ? "left" : "right"} ${gutter}`;
  return from.column < to.column ? `left ${to.column}` : `right ${to.column + 1}`;
}

const pillGap = 4;
// Every place a pill may take on its line, the best one first.
function places(points: Point[], width: number, agents: Box[], others: Point[][], target: number): Box[] {
  const lines = others.flatMap(line => line.slice(1).map((point, index) => segment(line[index]!, point)));
  const found: { box: Box; cost: number }[] = [];
  points.slice(1).forEach((end, index) => {
    const start = points[index]!;
    const flat = start.y === end.y;
    const length = Math.abs(end.x - start.x) + Math.abs(end.y - start.y);
    const half = (flat ? width : pillHeight) / 2;
    // Only what stands near this stretch can be in the way.
    const band = segment(start, end), reach = width / 2 + 90;
    const near = lines.filter(item => overlaps(band, item, reach));
    const first = stub + half, last = length - half - (index === points.length - 2 ? tip : stub);
    const toward = Math.sign(flat ? end.x - start.x : end.y - start.y);
    const middle = (first + last) / 2;
    for (let away = 0; middle - away >= first; away += 4) {
      for (const at of away ? [middle - away, middle + away] : [middle]) {
        const box = { width, height: pillHeight, x: start.x + (flat ? at * toward : 0) - width / 2,
          y: start.y + (flat ? 0 : at * toward) - pillHeight / 2 };
        // Beside the first column a wide pill would leave the map.
        if (box.x < clear) continue;
        if (agents.some(item => overlaps(box, item, clear - 1)) || near.some(item => overlaps(box, item, clear))) continue;
        // Right above another agent it would read as the work of that one.
        const misread = agents.some(item => item.x < box.x + width && box.x < item.x + item.width &&
          item.y > box.y && item.y - box.y < 80 && !(item.y === target && item.x < points.at(-1)!.x && points.at(-1)!.x < item.x + item.width));
        found.push({ box, cost: away / length * 9 + (flat ? 0 : 3) + (misread ? 4 : 0) });
      }
    }
  });
  return found.sort((a, b) => a.cost - b.cost).map(item => item.box);
}
// Only for a chart so dense that not even a sign finds a free place.
function halfway(points: Point[]): Box {
  const [a, b] = [points.at(-2)!, points.at(-1)!];
  return { width: pillHeight, height: pillHeight, x: b.x - pillHeight / 2, y: (a.y + b.y - pillHeight) / 2 };
}
const segment = (a: Point, b: Point): Box => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y),
  width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) });

// A line with rounded turns.
export function pathOf(points: Point[], radius = 9) {
  return points.map((point, index) => {
    const before = points[index - 1], after = points[index + 1];
    if (!before) return `M${point.x},${point.y}`;
    if (!after) return `L${point.x},${point.y}`;
    const toward = (other: Point) => {
      const length = Math.hypot(other.x - point.x, other.y - point.y);
      const cut = Math.min(radius, length / 2) / (length || 1);
      return `${point.x + (other.x - point.x) * cut},${point.y + (other.y - point.y) * cut}`;
    };
    return `L${toward(before)} Q${point.x},${point.y} ${toward(after)}`;
  }).join(" ");
}

export type Direction = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";
// Up and down go to the nearest place there. A drift to the side counts double.
// Left and right walk the map in reading order, from the end of one row to the
// start of the next, so every place can be reached however dense the map is.
export function neighbour(places: (Box & { key: string })[], from: string, direction: Direction) {
  const start = places.find(item => item.key === from);
  if (!start) return undefined;
  const centre = (box: Box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  const at = centre(start);
  if (direction === "ArrowLeft" || direction === "ArrowRight") {
    let row = -Infinity;
    const order = [...places].sort((a, b) => centre(a).y - centre(b).y || a.x - b.x).map(item => {
      const { x, y } = centre(item);
      if (y - row > 20) row = y;
      return { key: item.key, row, x };
    }).sort((a, b) => a.row - b.row || a.x - b.x);
    return order[order.findIndex(item => item.key === from) + (direction === "ArrowLeft" ? -1 : 1)]?.key;
  }
  let best: string | undefined, least = Infinity;
  for (const item of places) {
    const to = centre(item);
    const ahead = (to.y - at.y) * (direction === "ArrowUp" ? -1 : 1);
    if (ahead < 4) continue;
    const score = ahead + 2 * Math.abs(to.x - at.x);
    if (score < least) { best = item.key; least = score; }
  }
  return best;
}
