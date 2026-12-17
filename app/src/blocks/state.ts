/**
 * Block model -> Blockly workspace JSON, toolbox and default layout. Plain data, no Blockly import.
 */
import type { BlockModel, MField, MNode } from "./model";
import { LINE_KEYS, REF_KEYS } from "./model";

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Positions of top-level blocks by node id, saved in `<spec>.layout.json`. */
export type Layout = Readonly<Record<string, Point>>;

/** Blockly serialization state of one block (the subset we use). */
export interface BlockState {
  type: string;
  id?: string;
  x?: number;
  y?: number;
  data?: string;
  fields?: Record<string, string | boolean>;
  inputs?: Record<string, { block: BlockState }>;
  next?: { block: BlockState };
}

/** What a field block remembers about where it came from. */
export interface FieldData {
  readonly origin: MField["origin"] | null;
  readonly key: string;
  readonly kind: MField["kind"];
  readonly lines: boolean;
  readonly list: boolean;
}

/** What a structural block remembers. `present`: keyword properties written in the spec. */
export interface NodeData {
  readonly origin: string | null;
  readonly present?: readonly string[];
}

const TYPES: Record<MNode["kind"], string> = {
  settings: "pl_settings",
  keyword: "pl_keyword",
  task: "pl_task",
  component: "pl_component",
  existing: "pl_existing",
  relation: "pl_relation",
};

function chain(blocks: BlockState[]): { block: BlockState } | undefined {
  let next: { block: BlockState } | undefined;
  for (let i = blocks.length - 1; i >= 0; i--) {
    const block = blocks[i] as BlockState;
    if (next) block.next = next;
    next = { block };
  }
  return next;
}

function fieldData(f: MField): string {
  const data: FieldData = { origin: f.origin ?? null, key: f.key, kind: f.kind, lines: f.lines, list: f.list === true };
  return JSON.stringify(data);
}

export function fieldState(f: MField, owner: MNode["kind"]): BlockState {
  const base = { id: f.id, data: fieldData(f) };
  if (owner === "settings") return { ...base, type: "pl_setting", fields: { KEY: f.key, VALUE: f.value } };
  if (f.kind === "ref") return { ...base, type: "pl_ref", fields: { LABEL: f.label, REF: f.value } };
  if (f.kind === "free") return { ...base, type: "pl_free", fields: { KEY: f.key, VALUE: f.value } };
  return { ...base, type: "pl_field", fields: { LABEL: f.label, VALUE: f.value } };
}

export function nodeState(n: MNode): BlockState {
  const data: NodeData = { origin: n.origin ?? null };
  const state: BlockState = { type: TYPES[n.kind], id: n.id, data: JSON.stringify(data), fields: {}, inputs: {} };
  const inputs = state.inputs as Record<string, { block: BlockState }>;
  const fields = state.fields as Record<string, string | boolean>;
  if (n.kind === "keyword") {
    const value = (key: string) => n.fields.find((f) => f.key === key)?.value;
    fields.NAME = n.name;
    fields.LABEL = value("label") ?? "";
    fields.HINT = value("hint") ?? "";
    fields.INHERIT = value("inherit") === "true";
    fields.REQUIRED = value("required") === "true";
    state.data = JSON.stringify({ origin: n.origin ?? null, present: n.fields.map((f) => f.key) } satisfies NodeData);
    return state;
  }
  if (n.kind === "relation") {
    fields.SOURCE = n.source ?? "";
    fields.TARGET = n.target ?? "";
    fields.VIA = n.via ?? "";
  } else if (n.kind !== "settings") {
    fields.NAME = n.name;
  }
  const fieldChain = chain(n.fields.map((f) => fieldState(f, n.kind)));
  if (fieldChain) inputs.FIELDS = fieldChain;
  const childInput = n.kind === "task" ? "COMPONENTS" : n.kind === "settings" ? "KEYWORDS" : "CHILDREN";
  const childChain = chain(n.children.map(nodeState));
  if (childChain) inputs[childInput] = childChain;
  return state;
}

/** Rough height of a block in workspace units, for the default layout. */
export function estimateHeight(n: MNode): number {
  const fields = n.fields.reduce((h, f) => h + 40 + Math.max(0, f.value.split("\n").length - 1) * 18, 0);
  const children = n.children.reduce((h, c) => h + estimateHeight(c), 0);
  return 64 + fields + children + (n.kind === "task" || n.kind === "settings" ? 40 : 16);
}

const COLUMN_WIDTH = 520;
const GAP = 40;

/**
 * Default positions: settings and existing code in the first column, each task in a column of
 * its own, connections in the last column.
 */
export function defaultLayout(model: BlockModel): Map<string, Point> {
  const out = new Map<string, Point>();
  const columns: MNode[][] = [[]];
  const relations: MNode[] = [];
  for (const n of model.nodes) {
    if (n.kind === "settings" || n.kind === "existing") (columns[0] as MNode[]).push(n);
    else if (n.kind === "relation") relations.push(n);
    else columns.push([n]);
  }
  if (relations.length > 0) columns.push(relations);
  let col = 0;
  for (const column of columns) {
    if (column.length === 0) continue;
    let y = 40;
    for (const n of column) {
      out.set(n.id, { x: 40 + col * COLUMN_WIDTH, y });
      y += estimateHeight(n) + GAP;
    }
    col++;
  }
  return out;
}

export interface WorkspaceState {
  blocks: { languageVersion: 0; blocks: BlockState[] };
}

export function workspaceState(model: BlockModel, layout: Layout): WorkspaceState {
  const defaults = defaultLayout(model);
  const blocks = model.nodes.map((n) => {
    const pos = layout[n.id] ?? defaults.get(n.id) ?? { x: 40, y: 40 };
    return { ...nodeState(n), x: pos.x, y: pos.y };
  });
  return { blocks: { languageVersion: 0, blocks } };
}

// ---------------------------------------------------------------- toolbox

interface ToolboxBlock {
  kind: "block";
  type: string;
  data?: string;
  fields?: Record<string, string>;
}

export interface Toolbox {
  kind: "categoryToolbox";
  contents: { kind: "category"; name: string; colour: string; contents: ToolboxBlock[] }[];
}

const newFieldData = (key: string, kind: MField["kind"]): string =>
  JSON.stringify({ origin: null, key, kind, lines: LINE_KEYS.has(key), list: false } satisfies FieldData);

/**
 * The palette. Field blocks are generated from the keywords of the spec, so keywords the user
 * declares appear here too.
 */
export function toolbox(labels: ReadonlyMap<string, { label: string }>, colours: Record<string, string>): Toolbox {
  const label = (key: string) => labels.get(key)?.label ?? key;
  const fieldBlocks: ToolboxBlock[] = [];
  for (const key of labels.keys()) {
    if (REF_KEYS.has(key)) fieldBlocks.push({ kind: "block", type: "pl_ref", data: newFieldData(key, "ref"), fields: { LABEL: label(key) } });
    else fieldBlocks.push({ kind: "block", type: "pl_field", data: newFieldData(key, "text"), fields: { LABEL: label(key) } });
  }
  fieldBlocks.push({ kind: "block", type: "pl_ref", data: newFieldData("changes", "ref"), fields: { LABEL: "changes" } });
  fieldBlocks.push({ kind: "block", type: "pl_field", data: newFieldData("model", "text"), fields: { LABEL: "model" } });
  fieldBlocks.push({ kind: "block", type: "pl_free", data: newFieldData("field", "free") });
  return {
    kind: "categoryToolbox",
    contents: [
      {
        kind: "category",
        name: "Structure",
        colour: colours.component as string,
        contents: [
          { kind: "block", type: "pl_task", fields: { NAME: "new_task" } },
          { kind: "block", type: "pl_component", fields: { NAME: "NewComponent" } },
          { kind: "block", type: "pl_existing", fields: { NAME: "ExistingCode" } },
          { kind: "block", type: "pl_relation" },
        ],
      },
      { kind: "category", name: "Fields", colour: colours.field as string, contents: fieldBlocks },
      {
        kind: "category",
        name: "Keywords",
        colour: colours.keyword as string,
        contents: [{ kind: "block", type: "pl_keyword", fields: { NAME: "my_keyword" } }],
      },
    ],
  };
}
