/** The outline of a spec for the tree view, built from the (possibly partial) document. */
import type { Analysis, Component, Diagnostic, Document, NodeRef, Relation, Span, Task } from "@prompti/core";
import { componentPath, dotted, prop, viaText } from "@prompti/core";

export type TreeKind = "settings" | "task" | "component" | "existing" | "relation";

export interface TreeNode {
  /** Stable within one version of the text: kind and name or path. */
  readonly id: string;
  readonly kind: TreeKind;
  readonly label: string;
  readonly desc: string | undefined;
  readonly ref: NodeRef;
  readonly span: Span;
  readonly children: readonly TreeNode[];
  /** Diagnostics inside this node but not inside one of its children. */
  readonly diagnostics: readonly Diagnostic[];
}

function descOf(node: Task | Component | Relation): string | undefined {
  const d = prop(node, "desc");
  return d?.value.kind === "string" ? d.value.value : undefined;
}

function componentNode(comp: Component, kind: TreeKind): TreeNode {
  const path = componentPath(comp);
  return {
    id: `component:${path}`,
    kind,
    label: comp.name,
    desc: descOf(comp),
    ref: { kind: "component", path },
    span: comp.span,
    children: comp.children.map((c) => componentNode(c, "component")),
    diagnostics: [],
  };
}

/** Builds the outline; diagnostics are attached to the innermost node that contains them. */
export function buildTree(doc: Document, diagnostics: readonly Diagnostic[] = []): TreeNode[] {
  const roots: TreeNode[] = [];
  if (doc.settings !== undefined) {
    roots.push({ id: "settings", kind: "settings", label: "settings", desc: undefined, ref: { kind: "settings" }, span: doc.settings.span, children: [], diagnostics: [] });
  }
  let relationIndex = 0;
  for (const item of doc.items) {
    if (item.kind === "task") {
      roots.push({
        id: `task:${item.name}`,
        kind: "task",
        label: item.name,
        desc: descOf(item),
        ref: { kind: "task", name: item.name },
        span: item.span,
        children: item.components.map((c) => componentNode(c, "component")),
        diagnostics: [],
      });
    } else if (item.kind === "component") {
      roots.push(componentNode(item, item.existing ? "existing" : "component"));
    } else {
      const index = relationIndex++;
      roots.push({
        id: `relation:${index}`,
        kind: "relation",
        label: `${dotted(item.source)} → ${dotted(item.target)}`,
        desc: viaText(item),
        ref: { kind: "relation", index },
        span: item.span,
        children: [],
        diagnostics: [],
      });
    }
  }
  return attach(roots, diagnostics, doc.source);
}

/** UTF-16 offset of a 1-based line and code-point column. */
export function offsetOf(source: string, line: number, col: number): number {
  let offset = 0;
  for (let l = 1; l < line; l++) {
    const nl = source.indexOf("\n", offset);
    if (nl < 0) return source.length;
    offset = nl + 1;
  }
  let c = 1;
  while (c < col && offset < source.length) {
    offset += (source.codePointAt(offset) ?? 0) > 0xffff ? 2 : 1;
    c++;
  }
  return offset;
}

function attach(nodes: TreeNode[], diagnostics: readonly Diagnostic[], source: string): TreeNode[] {
  const located = diagnostics.map((d) => ({ d, at: d.span?.start ?? (d.pos ? offsetOf(source, d.pos.line, d.pos.col) : -1) }));
  const place = (list: readonly TreeNode[], items: typeof located): TreeNode[] =>
    list.map((node) => {
      const inside = items.filter((x) => x.at >= node.span.start && x.at < node.span.end);
      const children = place(node.children, inside);
      const inChild = (at: number) => node.children.some((c) => at >= c.span.start && at < c.span.end);
      return { ...node, children, diagnostics: inside.filter((x) => !inChild(x.at)).map((x) => x.d) };
    });
  return place(nodes, located);
}

/** Error and warning counts of a node and everything below it. */
export function countDiagnostics(node: TreeNode): { errors: number; warnings: number } {
  let errors = node.diagnostics.filter((d) => d.level === "error").length;
  let warnings = node.diagnostics.length - errors;
  for (const child of node.children) {
    const c = countDiagnostics(child);
    errors += c.errors;
    warnings += c.warnings;
  }
  return { errors, warnings };
}

export function findNode(nodes: readonly TreeNode[], id: string): TreeNode | undefined {
  for (const n of nodes) {
    if (n.id === id) return n;
    const found = findNode(n.children, id);
    if (found) return found;
  }
  return undefined;
}

/** The innermost node at a source offset (for clicking on a diagnostic). */
export function nodeAt(nodes: readonly TreeNode[], offset: number): TreeNode | undefined {
  for (const n of nodes) {
    if (offset >= n.span.start && offset < n.span.end) return nodeAt(n.children, offset) ?? n;
  }
  return undefined;
}

/** Name of the task a tree node belongs to, for showing its prompt. */
export function taskOf(analysis: Analysis | undefined, node: TreeNode | undefined): string | undefined {
  if (analysis?.program === undefined || node === undefined) return undefined;
  if (node.ref.kind === "task") return node.ref.name;
  if (node.ref.kind === "component") {
    const comp = analysis.program.components.get(node.ref.path);
    const task = comp?.task;
    if (task === undefined) return undefined;
    return task.implicit ? analysis.program.config.name : task.name;
  }
  return undefined;
}
