// Where everything stands on the map. Computed from the chart alone, without
// measuring, chance or time, so the same view always gives the same picture.
//
// Machines are columns and the depth in the hierarchy is the row. Lines run
// only in the channels between rows and the gutters between columns, each in
// its own lane, so no line passes behind an agent or lies on another line.
import type { Chart, Link, Mark, Region } from "./model";

export const agentSize = { width: 224, height: 104 };
const headHeight = 52, idleHeight = 40, pillHeight = 24;
const lane = 28, gap = 26, margin = 14, port = 28;

export type Point = { x: number; y: number };
export type Box = Point & { width: number; height: number };
export type PlacedLink = { link: Link; points: Point[]; label: Box };
export type Layout = {
  width: number; height: number;
  regions: (Box & { region: Region; idle: boolean })[];
  agents: (Box & { mark: Mark })[];
  links: PlacedLink[];
};

// Room for the text of a pill. Too wide is safe, too narrow would clip.
export const pillWidth = (text: string) => text ? Math.ceil(text.length * 7.6) + 40 : pillHeight;
export const overlaps = (a: Box, b: Box, space = 0) => a.x < b.x + b.width + space && b.x < a.x + a.width + space &&
  a.y < b.y + b.height + space && b.y < a.y + a.height + space;

type Cell = { mark: Mark; row: number; column: number };
type Route = { link: Link; from: Cell; to: Cell; straight: boolean; gutter: number | null; exit: number; enter: number };
type Run = { route: Route; end: "exit" | "enter"; from: number; to: number; outer: number };

// The first gets the middle, the next ones stand right and left of it.
const centred = <T,>(items: T[]) => items.reduce<T[]>((row, item, index) => index % 2 ? [...row, item] : [item, ...row], []);

export function place(chart: Chart, pillText: (link: Link) => string): Layout {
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
      const room = Math.max(gap, inGutter(column).length * lane + 12);
      gutterX[column] = width + room / 2;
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
  // side they come from. The two kinds never share an x.
  const middle = (cell: Cell) => x[cell.column]! + agentSize.width / 2;
  const side = (at: Cell, other: Cell, route: Route) =>
    Math.sign((route.gutter === null ? middle(other) : gutterLane(route)) - middle(at)) || 1;
  const ports = new Map<string, number>();
  for (const cell of cells.values()) {
    for (const end of ["exit", "enter"] as const) {
      const here = routes.filter(route => !route.straight && (end === "exit" ? route.from : route.to) === cell);
      for (const direction of [-1, 1]) {
        const same = here.filter(route => side(cell, end === "exit" ? route.to : route.from, route) === direction);
        const step = Math.min(port, (agentSize.width / 2 - 12) / (same.length + .5));
        same.forEach((route, index) => ports.set(`${end} ${route.link.id}`,
          middle(cell) + direction * step * (index + (end === "exit" ? 1 : .5))));
      }
    }
  }
  const portOf = (end: "exit" | "enter", route: Route) =>
    ports.get(`${end} ${route.link.id}`) ?? middle(end === "exit" ? route.from : route.to);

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
    channelHeight[channel + 1] = taken.length ? taken.length * lane + (inside ? 22 : 14) : inside ? 58 : channel < 0 ? 0 : 16;
  }
  const rowY: number[] = [];
  let height = margin + headHeight + channelHeight[0]!;
  for (let row = 0; row < rows; row++) {
    rowY[row] = height;
    height += agentSize.height + channelHeight[row + 1]!;
  }
  const bottom = height;
  const laneY = (channel: number, end: string, route: Route) =>
    (channel < 0 ? margin + headHeight : rowY[channel]! + agentSize.height) + 2 + lane / 2 +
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
    chart.idle.forEach((region, index) => regions.push({ region, idle: true, width: Math.min(wide, 460), height: idleHeight,
      x: margin + (index % across) * (wide + gap), y: bottom + 16 + Math.floor(index / across) * (idleHeight + 12) }));
    height = bottom + 16 + Math.ceil(chart.idle.length / across) * (idleHeight + 12) - 12;
  }

  // A pill may not hide an arrow either. The arrow is the direction.
  const solid: Box[] = [...agents, ...lines.map(line => ({ x: line.at(-1)!.x - 9, y: line.at(-1)!.y - 14, width: 18, height: 14 }))];
  return {
    width: full, height: height + margin, regions, agents,
    links: routes.map((route, index) => {
      const label = labelBox(lines[index]!, pillWidth(pillText(route.link)), solid, lines.filter((_, other) => other !== index));
      solid.push(label);
      return { link: route.link, points: lines[index]!, label };
    })
  };
}

// The place on the line that hides least. Never on an agent, an arrow or another pill.
function labelBox(points: Point[], width: number, solid: Box[], others: Point[][]): Box {
  let best: Box | undefined, least = Infinity;
  points.slice(1).forEach((end, index) => {
    const start = points[index]!;
    const flat = start.y === end.y;
    const length = Math.abs(end.x - start.x) + Math.abs(end.y - start.y);
    [.5, .4, .6, .3, .7, .2, .8, .1, .9].forEach((share, turn) => {
      const box = { width, height: pillHeight, x: start.x + (end.x - start.x) * share - width / 2,
        y: start.y + (end.y - start.y) * share - pillHeight / 2 };
      const hidden = others.reduce((sum, line) => sum + line.slice(1).filter((point, at) => overlaps(box, segment(line[at]!, point))).length, 0);
      const cost = (solid.some(item => overlaps(box, item, 3)) ? 1000 : 0) + hidden * 10 + turn +
        (flat ? 0 : 6) + (flat && length < width + 12 ? 15 : 0);
      if (cost < least) { best = box; least = cost; }
    });
  });
  return best!;
}
const segment = (a: Point, b: Point): Box => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y),
  width: Math.abs(a.x - b.x) + 1, height: Math.abs(a.y - b.y) + 1 });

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
// The nearest place in the pressed direction. Drift to the side counts double.
export function neighbour(places: (Box & { key: string })[], from: string, direction: Direction) {
  const centre = (box: Box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  const start = places.find(item => item.key === from);
  if (!start) return undefined;
  const at = centre(start);
  const vertical = direction === "ArrowUp" || direction === "ArrowDown";
  const sign = direction === "ArrowUp" || direction === "ArrowLeft" ? -1 : 1;
  let best: string | undefined, least = Infinity;
  for (const item of places) {
    const to = centre(item);
    const ahead = (vertical ? to.y - at.y : to.x - at.x) * sign;
    if (ahead < 4) continue;
    const score = ahead + 2 * Math.abs(vertical ? to.x - at.x : to.y - at.y);
    if (score < least) { best = item.key; least = score; }
  }
  return best;
}
