/**
 * Turns what the user did in the block editor into edit operations on the spec text.
 *
 * The block editor reads its workspace back into a `BlockModel` after every finished gesture.
 * `syncModel` compares it with the model derived from the current text and applies the
 * difference with the core edit operations, in an order that keeps references valid:
 * fields, connections, deletions, renames, moves, additions.
 */
import type { FieldInput, FieldValue, NodeRef, ParentRef } from "@prompti/core";
import {
  addComponent, addKeyword, addRelation, addTask, allComponents, analyze, componentPath, EditError, moveComponent, parse, path,
  remove, rename, setField, spec, str, updateRelation,
} from "@prompti/core";
import type { BlockModel, MField, MNode } from "./model";
import { allNodes, isDuplicate, modelFromDocument } from "./model";

export interface SyncResult {
  readonly source: string;
  /** Top-level node ids that changed (old id -> new id), to carry layout positions over. */
  readonly renamed: ReadonlyMap<string, string>;
  /** Operations that could not be applied, for the user. */
  readonly messages: readonly string[];
}

// ---------------------------------------------------------------- ids and refs

function refOf(id: string): NodeRef {
  if (id === "settings") return { kind: "settings" };
  const [kind, ...rest] = id.split(":");
  const name = rest.join(":");
  switch (kind) {
    case "task":
      return { kind: "task", name };
    case "component":
      return { kind: "component", path: name };
    case "keyword":
      return { kind: "keyword", name };
    case "relation":
      return { kind: "relation", index: Number(name) };
    default:
      throw new Error(`Unknown node id ${id}`);
  }
}

/** Old path prefixes and their replacements, applied in order (renames and moves). */
class PathMap {
  private readonly steps: [string, string][] = [];

  add(from: string, to: string): void {
    if (from !== to) this.steps.push([from, to]);
  }

  map(p: string): string {
    let out = p;
    for (const [from, to] of this.steps) {
      if (out === from) out = to;
      else if (out.startsWith(`${from}.`)) out = to + out.slice(from.length);
    }
    return out;
  }
}

// ---------------------------------------------------------------- field values

interface Group {
  readonly kind: MField["kind"];
  readonly values: string[];
  readonly lines: boolean;
}

function groups(fields: readonly MField[]): Map<string, Group> {
  const out = new Map<string, Group>();
  for (const f of fields) {
    const existing = out.get(f.key);
    if (existing === undefined) out.set(f.key, { kind: f.kind, values: [f.value], lines: f.lines });
    else if (f.kind === "ref") existing.values.push(f.value);
    // a second text block with the same key is ignored; the next render drops it
  }
  return out;
}

const signature = (g: Group | undefined): string => (g === undefined ? "" : `${g.kind}\u0000${g.values.join("\u0001")}`);

/**
 * The value a field block writes. A block that is there always writes a value, even when its
 * text is still empty (`desc: ""`), so a block that was just dropped in stays where it is; only
 * removing the block removes the field. Settings are the exception: an empty setting is removed.
 */
function toFieldValue(ownerKind: string, key: string, g: Group, wasList: boolean): FieldValue | undefined {
  if (g.kind === "ref") {
    const refs = g.values.map((v) => v.trim()).filter((v) => v !== "");
    if (refs.length === 1) return path(refs[0] as string);
    return { kind: "list", items: refs.map(path) };
  }
  const value = g.values[0] ?? "";
  if (g.kind === "bool") return { kind: "bool", value: value.trim() === "true" };
  if (ownerKind === "settings") {
    const schema = spec.SETTINGS_SCHEMA[key]?.[0];
    if (value.trim() === "") return undefined;
    if (schema === "ident") return path(value.trim());
  }
  if (g.lines) {
    const entries = value.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim() !== "");
    if (entries.length === 1 && !wasList) return str(entries[0] as string);
    if (entries.length === 0 && !wasList) return str("");
    return { kind: "list", items: entries.map(str) };
  }
  const text = value.replace(/\s+$/, "");
  return str(text.trim() === "" ? "" : text);
}

function fieldInputs(ownerKind: string, fields: readonly MField[]): FieldInput[] {
  const out: FieldInput[] = [];
  for (const [key, g] of groups(fields)) {
    const value = toFieldValue(ownerKind, key, g, false);
    if (value !== undefined) out.push({ name: key, value });
  }
  return out;
}

// ---------------------------------------------------------------- main

export function syncModel(source: string, model: BlockModel): SyncResult {
  const parsed = parse(source);
  const base = modelFromDocument(parsed.document, analyze(source));
  let text = parsed.document.source;
  const messages: string[] = [];
  const renamed = new Map<string, string>();
  const paths = new PathMap();

  const apply = (op: (s: string) => string): boolean => {
    try {
      text = op(text);
      return true;
    } catch (e) {
      if (e instanceof EditError) {
        messages.push(e.message);
        return false;
      }
      throw e;
    }
  };

  const baseById = new Map<string, MNode>();
  for (const n of allNodes(base.nodes)) baseById.set(n.id, n);
  // blocks of duplicate names stay as they are (with everything inside them)
  const frozen = new Set<string>();
  const freeze = (n: MNode, inside: boolean): void => {
    const f = inside || isDuplicate(n.origin);
    if (f && n.origin !== undefined) frozen.add(n.origin);
    for (const c of n.children) freeze(c, f);
  };
  for (const n of base.nodes) freeze(n, false);
  for (const n of model.nodes) freeze(n, false);
  if (frozen.size > 0) {
    model = { ...model, detached: new Set([...model.detached, ...frozen]) };
  }
  const current = [...allNodes(model.nodes)].filter((n) => n.origin === undefined || !frozen.has(n.origin));
  const present = new Set(current.map((n) => n.origin).filter((o): o is string => o !== undefined));

  // 1. fields of nodes that existed before (addressed by their original ids)
  for (const node of current) {
    if (node.origin === undefined) continue;
    const before = baseById.get(node.origin);
    if (before === undefined) continue;
    const want = groups(node.fields);
    const had = groups(before.fields);
    const owner = refOf(node.origin);
    for (const key of new Set([...had.keys(), ...want.keys()])) {
      const w = want.get(key);
      const h = had.get(key);
      if (signature(w) === signature(h)) continue;
      const wasList = before.fields.some((f) => f.key === key && f.list === true);
      const value = w === undefined ? undefined : toFieldValue(before.kind, key, w, wasList);
      apply((s) => setField(s, owner, key, value));
    }
  }

  // 2. connections (by index, before anything changes the number of connections)
  for (const node of current) {
    if (node.kind !== "relation" || node.origin === undefined) continue;
    const before = baseById.get(node.origin);
    if (before === undefined) continue;
    if (before.source === node.source && before.target === node.target && before.via === node.via) continue;
    const index = Number(node.origin.slice("relation:".length));
    apply((s) => updateRelation(s, index, { source: node.source, target: node.target, via: node.via }));
  }

  // 3. deletions: connections from the back, then everything else from the top
  const deleted = [...allNodes(base.nodes)].filter((n) => !present.has(n.id) && !model.detached.has(n.id));
  const deletedIds = new Set(deleted.map((n) => n.id));
  const parentOf = new Map<string, string>();
  for (const n of allNodes(base.nodes)) for (const c of n.children) parentOf.set(c.id, n.id);
  const hasDeletedAncestor = (id: string): boolean => {
    for (let p = parentOf.get(id); p !== undefined; p = parentOf.get(p)) if (deletedIds.has(p)) return true;
    return false;
  };
  const relationIndex = (id: string) => Number(id.slice("relation:".length));
  for (const n of deleted.filter((d) => d.kind === "relation").sort((a, b) => relationIndex(b.id) - relationIndex(a.id))) {
    apply((s) => remove(s, refOf(n.id)));
  }
  for (const n of deleted) {
    if (n.kind === "relation" || hasDeletedAncestor(n.id)) continue;
    apply((s) => remove(s, refOf(n.id)));
  }

  // 4. renames, parents first
  for (const node of current) {
    if (node.origin === undefined || node.kind === "relation" || node.kind === "settings") continue;
    const before = baseById.get(node.origin);
    if (before === undefined || before.name === node.name) continue;
    if (node.kind === "task") {
      if (apply((s) => rename(s, { kind: "task", name: before.name }, node.name))) renamed.set(node.origin, `task:${node.name}`);
    } else if (node.kind === "keyword") {
      apply((s) => rename(s, { kind: "keyword", name: before.name }, node.name));
    } else {
      const oldPath = paths.map(node.origin.slice("component:".length));
      const newPath = oldPath.includes(".") ? `${oldPath.slice(0, oldPath.lastIndexOf("."))}.${node.name}` : node.name;
      if (apply((s) => rename(s, { kind: "component", path: oldPath }, node.name))) {
        paths.add(oldPath, newPath);
        if (!oldPath.includes(".")) renamed.set(node.origin, `component:${newPath}`);
      }
    }
  }

  // 5. moves: make the components of every container match the blocks, in order
  const containerRef = (node: MNode): ParentRef | undefined => {
    if (node.origin === undefined) return undefined;
    if (node.kind === "task") return { kind: "task", name: node.name };
    if (node.kind === "component" || node.kind === "existing") return { kind: "component", path: paths.map(node.origin.slice("component:".length)) };
    return undefined;
  };
  const actualChildren = (ref: ParentRef): string[] => {
    const doc = parse(text).document;
    if (ref.kind === "task") return doc.tasks.find((t) => t.name === ref.name)?.components.map(componentPath) ?? [];
    if (ref.kind === "component") {
      return allComponents(doc).find((c) => componentPath(c) === ref.path)?.children.map(componentPath) ?? [];
    }
    return [];
  };
  const childPath = (parent: ParentRef, name: string) => (parent.kind === "component" ? `${parent.path}.${name}` : name);
  for (const node of current) {
    const parent = containerRef(node);
    if (parent === undefined) continue;
    const wanted = node.children.filter((c) => c.origin !== undefined && !deletedIds.has(c.origin));
    for (let i = 0; i < wanted.length; i++) {
      const child = wanted[i] as MNode;
      const from = paths.map((child.origin as string).slice("component:".length));
      const target = parent;
      if (actualChildren(target)[i] === from) continue;
      const to = childPath(target, child.name);
      if (apply((s) => moveComponent(s, from, target, i))) paths.add(from, to);
    }
  }

  // 6. additions, parents first
  const usedNames = () => {
    const doc = parse(text).document;
    return new Set([
      ...doc.tasks.map((t) => t.name),
      ...allComponents(doc).map(componentPath),
    ]);
  };
  const unique = (prefix: string, name: string): string => {
    const used = usedNames();
    if (!used.has(prefix + name)) return name;
    for (let n = 2; ; n++) if (!used.has(`${prefix}${name}${n}`)) return `${name}${n}`;
  };
  const addChildren = (parent: ParentRef, children: readonly MNode[]) => {
    children.forEach((child, index) => {
      if (child.origin !== undefined) return;
      const prefix = parent.kind === "component" ? `${parent.path}.` : "";
      const name = unique(prefix, child.name);
      if (apply((s) => addComponent(s, parent, name, { fields: fieldInputs("component", child.fields), index }))) {
        addChildren({ kind: "component", path: prefix + name }, child.children);
      }
    });
  };
  const hasTasks = () => parse(text).document.tasks.length > 0;
  for (const node of current) {
    const parent = containerRef(node);
    if (parent !== undefined) addChildren(parent, node.children);
  }
  for (const node of model.nodes) {
    if (node.origin !== undefined) {
      if (node.kind === "settings") {
        for (const kw of node.children) {
          if (kw.origin !== undefined) continue;
          const f = new Map(kw.fields.map((x) => [x.key, x.value]));
          apply((s) =>
            addKeyword(s, {
              name: kw.name,
              ...(f.get("label") ? { label: f.get("label") as string } : {}),
              ...(f.has("inherit") ? { inherit: f.get("inherit") === "true" } : {}),
              ...(f.has("required") ? { required: f.get("required") === "true" } : {}),
              ...(f.get("hint") ? { hint: f.get("hint") as string } : {}),
            }),
          );
        }
      }
      continue;
    }
    if (node.kind === "task") {
      const name = unique("", node.name);
      if (apply((s) => addTask(s, name, { fields: fieldInputs("task", node.fields) }))) addChildren({ kind: "task", name }, node.children);
    } else if (node.kind === "existing") {
      const name = unique("", node.name);
      if (apply((s) => addComponent(s, { kind: "existing" }, name, { fields: fieldInputs("component", node.fields) }))) {
        addChildren({ kind: "component", path: name }, node.children);
      }
    } else if (node.kind === "component") {
      if (hasTasks()) {
        messages.push("Components belong into a task: drop the block into a task.");
        continue;
      }
      const name = unique("", node.name);
      if (apply((s) => addComponent(s, { kind: "root" }, name, { fields: fieldInputs("component", node.fields) }))) {
        addChildren({ kind: "component", path: name }, node.children);
      }
    } else if (node.kind === "relation") {
      if (!node.source || !node.target) {
        messages.push("Choose both ends of the connection.");
        continue;
      }
      const relation = { source: node.source, target: node.target, via: node.via?.trim() || "HTTP" };
      apply((s) => addRelation(s, { ...relation, fields: fieldInputs("relation", node.fields) }));
    } else if (node.kind === "keyword") {
      apply((s) => addKeyword(s, { name: node.name }));
    }
  }

  return { source: text, renamed, messages };
}
