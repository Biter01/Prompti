import type { Program } from "@prompti/core";
import { useMemo } from "react";
import type { GraphNode } from "../lib/graph";
import { buildGraph, NODE_HEIGHT, NODE_WIDTH } from "../lib/graph";

interface Props {
  readonly program: Program | undefined;
  readonly onSelect: (path: string) => void;
}

/** A small overview of who talks to whom. */
export function ConnectionsGraph({ program, onSelect }: Props) {
  const graph = useMemo(() => (program ? buildGraph(program) : undefined), [program]);
  if (graph === undefined) return <p className="empty">The overview appears when the spec has no errors.</p>;
  if (graph.edges.length === 0 && graph.nodes.length === 0) return <p className="empty">No components yet.</p>;
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const path = (a: GraphNode, b: GraphNode): string => {
    if (a.lane === b.lane) {
      const x = a.x + NODE_WIDTH;
      const bend = x + 40 + Math.abs(b.y - a.y) / 4;
      return `M ${x} ${a.y + NODE_HEIGHT / 2} C ${bend} ${a.y + NODE_HEIGHT / 2}, ${bend} ${b.y + NODE_HEIGHT / 2}, ${x} ${b.y + NODE_HEIGHT / 2}`;
    }
    const forward = b.x > a.x;
    const x1 = forward ? a.x + NODE_WIDTH : a.x;
    const x2 = forward ? b.x : b.x + NODE_WIDTH;
    const mid = (x1 + x2) / 2;
    return `M ${x1} ${a.y + NODE_HEIGHT / 2} C ${mid} ${a.y + NODE_HEIGHT / 2}, ${mid} ${b.y + NODE_HEIGHT / 2}, ${x2} ${b.y + NODE_HEIGHT / 2}`;
  };
  return (
    <svg className="graph" width={graph.width} height={graph.height} role="img" aria-label="Connections overview">
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#59c059" />
        </marker>
      </defs>
      {graph.lanes.map((lane) => (
        <g key={lane.title}>
          <rect x={lane.x - 10} y={8} width={NODE_WIDTH + 20} height={graph.height - 16} rx={10} className="lane" />
          <text x={lane.x} y={32} className="lane-title">
            {lane.title}
          </text>
        </g>
      ))}
      {graph.edges.map((e, i) => {
        const a = byId.get(e.from);
        const b = byId.get(e.to);
        if (!a || !b) return null;
        const d = path(a, b);
        const lx = (a.x + b.x) / 2 + NODE_WIDTH / 2 + (a.lane === b.lane ? 40 : 0);
        const ly = (a.y + b.y) / 2 + NODE_HEIGHT / 2 - 6;
        return (
          <g key={i}>
            <path d={d} className="edge" markerEnd="url(#arrow)" />
            <text x={lx} y={ly} className="edge-label" textAnchor="middle">
              {e.via}
            </text>
          </g>
        );
      })}
      {graph.nodes.map((n) => (
        <g key={n.id} className={`node${n.existing ? " existing" : ""}`} onClick={() => onSelect(n.id)}>
          <rect x={n.x} y={n.y} width={NODE_WIDTH} height={NODE_HEIGHT} rx={8} />
          <text x={n.x + NODE_WIDTH / 2} y={n.y + NODE_HEIGHT / 2 + 4} textAnchor="middle">
            {n.label}
          </text>
        </g>
      ))}
    </svg>
  );
}
