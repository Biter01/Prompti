/** Layout of the connections overview: lanes for existing code and each task, arrows for communicates. */
import type { Program } from "@prompti/core";
import { componentPath, viaText } from "@prompti/core";

export interface GraphNode {
  readonly id: string;
  readonly label: string;
  readonly lane: number;
  readonly x: number;
  readonly y: number;
  readonly existing: boolean;
}

export interface GraphEdge {
  readonly from: string;
  readonly to: string;
  readonly via: string;
}

export interface Graph {
  readonly lanes: readonly { readonly title: string; readonly x: number }[];
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
  readonly width: number;
  readonly height: number;
}

export const NODE_WIDTH = 180;
export const NODE_HEIGHT = 40;
const LANE_WIDTH = 320;
const ROW = 70;
const TOP = 56;

/**
 * Every top-level component appears in the lane of its task (existing code first); nested
 * components appear only when a connection uses them.
 */
export function buildGraph(program: Program): Graph {
  const lanes: { title: string; comps: string[]; existing: boolean }[] = [];
  const used = new Set<string>();
  for (const r of program.relations) {
    used.add(componentPath(r.source));
    used.add(componentPath(r.target));
  }
  const laneOf = new Map<string, number>();
  const add = (laneIndex: number, path: string) => {
    if (laneOf.has(path)) return;
    laneOf.set(path, laneIndex);
    lanes[laneIndex]?.comps.push(path);
  };
  const existing = [...program.components.values()].filter((c) => c.existing);
  if (existing.length > 0) {
    lanes.push({ title: "existing", comps: [], existing: true });
    for (const c of existing) if (c.parent === undefined || used.has(componentPath(c))) add(0, componentPath(c));
  }
  for (const task of program.tasks) {
    const index = lanes.length;
    lanes.push({ title: task.implicit ? program.config.name : task.name, comps: [], existing: false });
    for (const c of program.components.values()) {
      if (c.task !== task || c.existing) continue;
      if (c.parent === undefined || used.has(componentPath(c))) add(index, componentPath(c));
    }
  }
  const nodes: GraphNode[] = [];
  lanes.forEach((lane, i) => {
    lane.comps.forEach((path, row) => {
      nodes.push({ id: path, label: path, lane: i, x: 20 + i * LANE_WIDTH, y: TOP + row * ROW, existing: lane.existing });
    });
  });
  const edges = program.relations.map((r) => ({ from: componentPath(r.source), to: componentPath(r.target), via: viaText(r.relation) }));
  const rows = Math.max(1, ...lanes.map((l) => l.comps.length));
  return {
    lanes: lanes.map((l, i) => ({ title: l.title, x: 20 + i * LANE_WIDTH })),
    nodes,
    edges,
    width: Math.max(1, lanes.length) * LANE_WIDTH + 40,
    height: TOP + rows * ROW + 20,
  };
}
