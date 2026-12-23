import {
  Background, BackgroundVariant, EdgeLabelRenderer, getViewportForBounds, Handle, Position, ReactFlow, ReactFlowProvider,
  useReactFlow, useViewport, useViewportStore, type Edge, type EdgeProps, type Node, type NodeProps
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Minus, Plus, Scan } from "lucide-react";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { AgentChip, Button } from "../../components/ui";
import { count } from "../../features/agents/model";
import { useWorkspace } from "../../shared/workspace";
import { keyOf, type Focus, type Place } from "./focus";
import { neighbour, pathOf, place as arrange, type Box, type Direction, type Layout, type PlacedLink } from "./layout";
import { MarkIcon, Marks } from "./marks";
import {
  clientText, markers, markerText, regionFacts, roleLine, tally, tallyText, verb, type Chart, type Link, type Mark, type Region
} from "./model";

const zoomLimits = { min: .35, max: 1.8 };
// Small text gets no larger than this when a big window has room to spare.
const fitLimit = 1.25;

// One tab stop for the whole map. The arrow keys move it between the marks.
type Pointer = { current: string | null; shown: string | null; open(place: Place): void; enter(key: string): void };
const PointerContext = createContext<Pointer | null>(null);
function useMark(place: Place) {
  const pointer = useContext(PointerContext)!;
  const key = keyOf(place);
  return {
    type: "button", "data-place": key, tabIndex: pointer.current === key ? 0 : -1,
    "aria-current": pointer.shown === key ? "true" : undefined,
    onClick: () => pointer.open(place), onFocus: () => pointer.enter(key)
  } as const;
}

type RegionNode = Node<{ region: Region; idle: boolean }, "region">;
type AgentNode = Node<{ mark: Mark }, "agent">;
type Line = Edge<PlacedLink, "line">;

const RegionView = ({ data: { region, idle } }: NodeProps<RegionNode>) => {
  const mark = useMark({ kind: "machine", id: region.id });
  const { machine } = region;
  const state = !machine || machine.connected === null ? "unknown" : machine.connected ? "ok" : "down";
  const clients = clientText(region);
  const text = <><span className="c-region-top"><span className="c-region-name">{region.name}</span>
      {clients && <span className="c-region-clients">{clients}</span>}</span>
    <span className="c-region-facts">{regionFacts(region).map(fact =>
      <span key={fact.text} data-tone={fact.tone}>{fact.text}</span>)}</span></>;
  return <div className="c-region" data-state={idle ? "idle" : state}>
    {/* Without a machine there is nothing to open. */}
    {machine ? <button {...mark} className="c-region-head nopan">{text}</button>
      : <div className="c-region-head">{text}</div>}
  </div>;
};

export function AgentText({ mark }: { mark: Mark }) {
  const { agent, tasks } = mark;
  return <>
    <span className="c-agent-top"><span className="c-agent-name">{agent.name}</span><AgentChip agent={agent} /></span>
    <span className="c-agent-line">{roleLine(agent)}</span>
    <span className="c-agent-line" data-work={tasks.length > 0 || undefined} title={tasks[0]?.title}>
      {tasks[0]?.title ?? "No open work"}</span>
    <Marks items={tally(tasks)} />
  </>;
}
const AgentView = ({ data: { mark } }: NodeProps<AgentNode>) => {
  const { agent } = mark;
  const button = useMark({ kind: "agent", id: agent.id });
  return <>
    <Handle type="target" position={Position.Top} isConnectable={false} />
    <button {...button} className="c-agent nopan" data-state={agent.state} data-lead={agent.primary || undefined}>
      <AgentText mark={mark} /></button>
    <Handle type="source" position={Position.Bottom} isConnectable={false} />
  </>;
};

// What the pill on a line says. The worst state first, then how much work.
export function pillText(link: Link) {
  const [worst] = tally(link.tasks);
  if (!worst) return "";
  const only = link.tasks.length === 1 ? link.tasks[0]! : null;
  const label = only && worst.marker === "running" && only.progress !== null ? `Running ${only.progress}%`
    : markerText[worst.marker].label;
  return link.tasks.length > 1 ? `${label} · ${count(link.tasks.length, "task")}` : label;
}
const toneOf = (link: Link) => {
  const [worst] = tally(link.tasks);
  return worst ? markerText[worst.marker].tone : "neutral";
};

function LineView({ data }: EdgeProps<Line>) {
  const { link, points, label } = data!;
  const mark = useMark({ kind: "link", id: link.id });
  const { shown } = useContext(PointerContext)!;
  const end = points.at(-1)!;
  const path = pathOf(points.map((point, index) => index === points.length - 1 ? { ...point, y: point.y - 7 } : point));
  const worst = tally(link.tasks)[0];
  const running = link.reach === "ok" && link.tasks.some(task => task.phase === "running" && !task.hold);
  const near = shown === `link:${link.id}` || shown === `agent:${link.from.id}` || shown === `agent:${link.to.id}`;
  return <>
    <g className="c-line" data-tone={toneOf(link)} data-reach={link.reach} data-directs={link.directs || undefined}
      data-near={near || undefined} data-moving={running || undefined}>
      {/* A wide target for the pointer. The pill is the same control for the keyboard. */}
      <path className="c-line-target" d={path} onClick={mark.onClick} />
      <path className="c-line-halo" d={path} />
      <path className="c-line-path" d={path} />
      {running && <path className="c-line-flow" d={path} />}
      <path className="c-line-arrow" d={`M${end.x - 6},${end.y - 11} h12 L${end.x},${end.y - 1} z`} />
    </g>
    <EdgeLabelRenderer>
      <button {...mark} className="c-pill nopan" data-tone={toneOf(link)}
        style={{ transform: `translate(${label.x}px, ${label.y}px)`, width: label.width, height: label.height }}
        title={`${link.from.name} ${verb(link)} ${link.to.name}`}>
        {worst ? <><MarkIcon marker={worst.marker} /><span aria-hidden="true">{pillText(link)}</span></>
          : <ArrowDown aria-hidden="true" size={13} />}
        <span className="sr-only">{`${link.from.name} ${verb(link)} ${link.to.name}. ` +
          (worst ? `${pillText(link)} (${tallyText(tally(link.tasks))})` : "No open work")}</span>
      </button>
    </EdgeLabelRenderer>
  </>;
}

const nodeTypes = { region: RegionView, agent: AgentView };
const edgeTypes = { line: LineView };

function flow(layout: Layout) {
  const box = ({ x, y, width, height }: Box) => ({ position: { x, y }, width, height, style: { width, height } });
  const nodes: (RegionNode | AgentNode)[] = [
    ...layout.regions.map((item): RegionNode => ({ id: `machine:${item.region.id}`, type: "region", zIndex: 0,
      ...box(item), data: { region: item.region, idle: item.idle } })),
    ...layout.agents.map((item): AgentNode => ({ id: `agent:${item.mark.agent.id}`, type: "agent", zIndex: 2,
      ...box(item), data: { mark: item.mark },
      // Known in advance, so the lines never wait for a measurement.
      handles: [{ type: "target", position: Position.Top, x: item.width / 2, y: 0 },
        { type: "source", position: Position.Bottom, x: item.width / 2, y: item.height }] }))
  ];
  const edges = layout.links.map((item): Line => ({ id: `link:${item.link.id}`, type: "line", zIndex: 1,
    source: `agent:${item.link.from.id}`, target: `agent:${item.link.to.id}`, data: { ...item } }));
  const places = [
    ...layout.regions.filter(item => item.region.machine).map(item =>
      ({ key: `machine:${item.region.id}`, x: item.x, y: item.y, width: item.width, height: 40 })),
    ...layout.agents.map(item => ({ ...item, key: `agent:${item.mark.agent.id}` })),
    ...layout.links.map(item => ({ ...item.label, key: `link:${item.link.id}` }))
  ];
  return { nodes, edges, places };
}

function Canvas({ data, focus }: { data: Chart; focus: Focus }) {
  const { scenario, connection } = useWorkspace();
  const layout = useMemo(() => arrange(data, pillText), [data]);
  const { nodes, edges, places } = useMemo(() => flow(layout), [layout]);
  const { setViewport, getViewport } = useReactFlow();
  const { zoom } = useViewport();
  const width = useViewportStore(state => state.width), height = useViewportStore(state => state.height);
  const root = useRef<HTMLDivElement>(null);
  // Once the operator moved the map, a new view does not move it again.
  const moved = useRef(false);

  const fit = () => {
    moved.current = false;
    if (!width || !height) return;
    void setViewport(getViewportForBounds({ x: 0, y: 0, width: layout.width, height: layout.height },
      width, height, zoomLimits.min, fitLimit, "6px"));
  };
  useEffect(() => { moved.current = false; }, [scenario]);
  useEffect(() => { if (!moved.current) fit(); }, [width, height, layout.width, layout.height, scenario]);

  const zoomBy = (factor: number) => {
    const now = getViewport();
    const next = Math.min(zoomLimits.max, Math.max(zoomLimits.min, now.zoom * factor));
    moved.current = true;
    // Keeps the middle of the map in the middle.
    void setViewport({ zoom: next, x: width / 2 - (width / 2 - now.x) * next / now.zoom,
      y: height / 2 - (height / 2 - now.y) * next / now.zoom });
  };
  const pan = (x: number, y: number) => {
    const now = getViewport();
    moved.current = true;
    void setViewport({ ...now, x: now.x + x * 120, y: now.y + y * 120 });
  };

  const [last, setLast] = useState<string | null>(null);
  const shown = focus.place && keyOf(focus.place);
  const known = (key: string | null) => places.some(item => item.key === key);
  const current = known(last) ? last : known(shown) ? shown
    : places.find(item => item.key.startsWith("agent:"))?.key ?? places[0]?.key ?? null;
  // The keyboard must see where it is, also after the map was moved.
  const reveal = (key: string) => {
    const box = places.find(item => item.key === key);
    const { x, y, zoom: scale } = getViewport();
    if (!box || !width || !height) return;
    const shift = (from: number, size: number, room: number) => from < 8 ? 8 - from
      : from + size > room - 8 ? Math.max(8 - from, room - 8 - from - size) : 0;
    const left = shift(box.x * scale + x, box.width * scale, width), up = shift(box.y * scale + y, box.height * scale, height);
    if (left || up) { moved.current = true; void setViewport({ x: x + left, y: y + up, zoom: scale }); }
  };
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const from = event.target instanceof HTMLElement ? event.target.dataset.place : undefined;
    if (!from || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const next = event.key.startsWith("Arrow") ? neighbour(places, from, event.key as Direction)
      : event.key === "Home" ? places.find(item => item.key.startsWith("agent:"))?.key : undefined;
    if (!next) return;
    event.preventDefault();
    [...root.current!.querySelectorAll<HTMLElement>("[data-place]")].find(item => item.dataset.place === next)
      ?.focus({ preventScroll: true });
  };

  const tool = (label: string, icon: React.ReactNode, onClick: () => void) =>
    <Button aria-label={label} title={label} onClick={onClick}>{icon}</Button>;
  return <>
    <div className="c-tools" role="group" aria-label="Move and zoom the map">
      {tool("Move left", <ArrowLeft aria-hidden="true" size={15} />, () => pan(1, 0))}
      {tool("Move up", <ArrowUp aria-hidden="true" size={15} />, () => pan(0, 1))}
      {tool("Move down", <ArrowDown aria-hidden="true" size={15} />, () => pan(0, -1))}
      {tool("Move right", <ArrowRight aria-hidden="true" size={15} />, () => pan(-1, 0))}
      {tool("Zoom out", <Minus aria-hidden="true" size={15} />, () => zoomBy(1 / 1.25))}
      <output className="c-zoom" aria-label="Zoom">{Math.round(zoom * 100)}%</output>
      {tool("Zoom in", <Plus aria-hidden="true" size={15} />, () => zoomBy(1.25))}
      <Button onClick={fit}><Scan aria-hidden="true" size={15} /> Fit</Button>
    </div>
    <div className="c-frame" ref={root} onKeyDown={move} data-still={connection.state !== "online" || undefined}>
      <PointerContext value={{ current, shown, open: focus.open, enter: key => { setLast(key); reveal(key); } }}>
        <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
          aria-label="Map of delegation. Arrow keys move between agents, machines and lines. Enter opens details."
          minZoom={zoomLimits.min} maxZoom={zoomLimits.max} forceColorMode="light"
          onMoveStart={event => { if (event) moved.current = true; }}
          // The wheel stays with the page. Pinch, drag and the buttons move the map.
          zoomOnScroll={false} preventScrolling={false} zoomOnDoubleClick={false}
          nodesDraggable={false} nodesConnectable={false} nodesFocusable={false} edgesFocusable={false}
          elementsSelectable={false} disableKeyboardA11y panActivationKeyCode={null} selectionKeyCode={null}
          deleteKeyCode={null} multiSelectionKeyCode={null} zoomActivationKeyCode={null}>
          <Background variant={BackgroundVariant.Lines} gap={96} />
        </ReactFlow>
      </PointerContext>
    </div>
    <Legend />
  </>;
}

function Legend() {
  return <div className="c-legend">
    <ul aria-label="Marks on the map">{markers.map(marker =>
      <li key={marker} className="c-mark" data-tone={markerText[marker].tone}>
        <MarkIcon marker={marker} /><span>{markerText[marker].label}</span></li>)}</ul>
    <ul aria-label="Lines on the map">
      <li><svg aria-hidden="true" width="30" height="8"><path className="c-key" d="M1 4H29" /></svg>Directs its work</li>
      <li><svg aria-hidden="true" width="30" height="8"><path className="c-key" data-line="work" d="M2 4H29" /></svg>
        Work from another lead</li>
      <li><svg aria-hidden="true" width="30" height="8"><path className="c-key" data-line="running" d="M1 4H29" />
        <path className="c-key" data-line="beads" d="M4 4H29" /></svg>Work running</li>
      <li><svg aria-hidden="true" width="30" height="8"><path className="c-key" data-line="down" d="M1 4H29" /></svg>
        Cannot be reached, or not known</li>
    </ul>
  </div>;
}

export const DelegationMap = ({ data, focus }: { data: Chart; focus: Focus }) =>
  <ReactFlowProvider><Canvas data={data} focus={focus} /></ReactFlowProvider>;
