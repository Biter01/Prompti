/** Reads the block model back from a Blockly workspace. */
import type * as Blockly from "blockly/core";
import type { BlockModel, MField, MNode, NodeKind } from "./model";
import type { FieldData, NodeData } from "./state";

const KIND_OF: Record<string, NodeKind> = {
  pl_settings: "settings",
  pl_keyword: "keyword",
  pl_task: "task",
  pl_component: "component",
  pl_existing: "existing",
  pl_relation: "relation",
};

const FIELD_TYPES = new Set(["pl_field", "pl_ref", "pl_free", "pl_setting"]);

function parseData<T>(block: Blockly.Block): Partial<T> {
  try {
    return block.data ? (JSON.parse(block.data) as Partial<T>) : {};
  } catch {
    return {};
  }
}

function stack(first: Blockly.Block | null): Blockly.Block[] {
  const out: Blockly.Block[] = [];
  for (let b = first; b !== null; b = b.getNextBlock()) out.push(b);
  return out;
}

const text = (block: Blockly.Block, field: string): string => String(block.getFieldValue(field) ?? "");

function readField(block: Blockly.Block): MField {
  const data = parseData<FieldData>(block);
  const origin = data.origin ?? undefined;
  const lines = data.lines === true;
  const list = data.list === true;
  switch (block.type) {
    case "pl_ref":
      return { id: block.id, origin, key: data.key ?? "needs", label: text(block, "LABEL"), kind: "ref", value: text(block, "REF"), lines, list };
    case "pl_free":
      return { id: block.id, origin, key: text(block, "KEY").trim(), label: text(block, "KEY"), kind: "free", value: text(block, "VALUE"), lines, list };
    case "pl_setting":
      return { id: block.id, origin, key: data.key ?? text(block, "KEY"), label: text(block, "KEY"), kind: data.kind ?? "text", value: text(block, "VALUE"), lines, list };
    default:
      return { id: block.id, origin, key: data.key ?? "desc", label: text(block, "LABEL"), kind: data.kind ?? "text", value: text(block, "VALUE"), lines, list };
  }
}

function readKeyword(block: Blockly.Block): MNode {
  const data = parseData<NodeData>(block);
  const present = new Set(data.present ?? []);
  const fields: MField[] = [];
  const add = (key: string, value: string, kind: MField["kind"]) =>
    fields.push({ id: `${block.id}:${key}`, origin: data.origin ? { owner: data.origin, key } : undefined, key, label: key, kind, value, lines: false });
  const label = text(block, "LABEL");
  const hint = text(block, "HINT");
  const inherit = block.getFieldValue("INHERIT") === "TRUE";
  const required = block.getFieldValue("REQUIRED") === "TRUE";
  if (label !== "" || present.has("label")) add("label", label, "text");
  if (inherit || present.has("inherit")) add("inherit", String(inherit), "bool");
  if (required || present.has("required")) add("required", String(required), "bool");
  if (hint !== "" || present.has("hint")) add("hint", hint, "text");
  return { id: block.id, kind: "keyword", origin: data.origin ?? undefined, name: text(block, "NAME").trim(), fields, children: [] };
}

function readNode(block: Blockly.Block): MNode {
  const kind = KIND_OF[block.type] as NodeKind;
  if (kind === "keyword") return readKeyword(block);
  const data = parseData<NodeData>(block);
  const fields = stack(block.getInputTargetBlock("FIELDS")).filter((b) => FIELD_TYPES.has(b.type)).map(readField);
  const childInput = kind === "task" ? "COMPONENTS" : kind === "settings" ? "KEYWORDS" : "CHILDREN";
  const children = block.getInput(childInput) ? stack(block.getInputTargetBlock(childInput)).filter((b) => b.type in KIND_OF).map(readNode) : [];
  const node: MNode = {
    id: block.id,
    kind,
    origin: data.origin ?? undefined,
    name: kind === "settings" || kind === "relation" ? kind : text(block, "NAME").trim(),
    fields,
    children,
  };
  if (kind !== "relation") return node;
  return { ...node, name: "", source: text(block, "SOURCE"), target: text(block, "TARGET"), via: text(block, "VIA") };
}

function origins(node: MNode, into: Set<string>): void {
  if (node.origin !== undefined) into.add(node.origin);
  for (const c of node.children) origins(c, into);
}

/**
 * Reads the workspace. Blocks that were dragged where they cannot live in the spec (a component
 * or field on the empty canvas) count as unchanged: the next render puts them back.
 *
 * @param loose whether loose top-level components are allowed (a spec without tasks)
 */
export function readModel(ws: Blockly.Workspace, loose: boolean): BlockModel {
  const nodes: MNode[] = [];
  const detached = new Set<string>();
  const strayFields: MField[] = [];
  for (const block of ws.getTopBlocks(true)) {
    if (block.isInsertionMarker()) continue;
    if (FIELD_TYPES.has(block.type)) {
      for (const b of stack(block)) strayFields.push(readField(b));
      continue;
    }
    if (!(block.type in KIND_OF)) continue;
    const node = readNode(block);
    if (node.kind === "component" && node.origin !== undefined && !loose) {
      origins(node, detached);
      continue;
    }
    nodes.push(node);
  }
  // a field dragged onto the canvas stays with its owner
  if (strayFields.length > 0) {
    const attach = (list: MNode[]): MNode[] =>
      list.map((n) => {
        const mine = strayFields.filter((f) => f.origin !== undefined && f.origin.owner === n.origin);
        return { ...n, fields: mine.length > 0 ? [...n.fields, ...mine] : n.fields, children: attach([...n.children]) };
      });
    return { nodes: attach(nodes), detached };
  }
  return { nodes, detached };
}
