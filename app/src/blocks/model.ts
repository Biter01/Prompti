/**
 * The block model: what the block editor shows, as plain data.
 *
 * `modelFromDocument` derives it from the spec; the block editor turns it into Blockly blocks
 * and reads it back from the workspace after the user changed something. `sync.ts` compares
 * the two and turns the differences into edit operations on the text. This module does not
 * depend on Blockly, so all of it is tested without a browser.
 */
import type { Analysis, Component, Diagnostic, Document, Property, Span, Value } from "@prompti/core";
import { componentPath, dotted, spec, valueStrings, viaText } from "@prompti/core";

export type NodeKind = "settings" | "keyword" | "task" | "component" | "existing" | "relation";

/**
 * How a field is edited:
 * - text: free text; `lines` means one list entry per line
 * - ref: one reference (needs, changes); several blocks make a list
 * - bool: true or false
 * - free: a property that is not a keyword; its name is editable too
 */
export type FieldKind = "text" | "ref" | "bool" | "free";

export interface MField {
  /** Block id. */
  readonly id: string;
  /** Owner and key the block was created from; undefined for a new block. */
  readonly origin: { readonly owner: string; readonly key: string } | undefined;
  readonly key: string;
  readonly label: string;
  readonly kind: FieldKind;
  readonly value: string;
  /** Text field edited as one entry per line. */
  readonly lines: boolean;
  /** The value in the spec is a list (kept as a list even with one entry). */
  readonly list?: boolean;
  readonly span?: Span;
}

export interface MNode {
  /** Block id. */
  readonly id: string;
  readonly kind: NodeKind;
  /** Id of the spec node the block was created from; undefined for a new block. */
  readonly origin: string | undefined;
  readonly name: string;
  readonly fields: readonly MField[];
  readonly children: readonly MNode[];
  /** Only for relations. */
  readonly source?: string;
  readonly target?: string;
  readonly via?: string;
  readonly span?: Span;
}

export interface BlockModel {
  readonly nodes: readonly MNode[];
  /** Spec nodes whose blocks were dragged somewhere they cannot live; they stay unchanged. */
  readonly detached: ReadonlySet<string>;
}

/** Keys whose text is a list with one entry per line. */
export const LINE_KEYS: ReadonlySet<string> = new Set(["done", "files"]);
/** Keys whose values are references to components or tasks. */
export const REF_KEYS: ReadonlySet<string> = new Set(["needs", "changes"]);

export const nodeId = {
  settings: () => "settings",
  keyword: (name: string) => `keyword:${name}`,
  task: (name: string) => `task:${name}`,
  component: (path: string) => `component:${path}`,
  relation: (index: number) => `relation:${index}`,
};

function valueText(v: Value, lang: spec.Language, lines: boolean): string {
  const values = valueStrings(v, lang);
  return lines || v.kind === "list" ? values.join("\n") : (values[0] ?? "");
}

/** Raw text for settings and keyword declarations, which are not shown in a prompt language. */
function rawText(v: Value): string {
  switch (v.kind) {
    case "string":
      return v.value;
    case "bool":
      return v.value ? "true" : "false";
    case "number":
      return v.text;
    case "path":
      return dotted(v);
    case "list":
      return v.items.map(rawText).join("\n");
  }
}

interface Context {
  readonly keywords: ReadonlyMap<string, { label: string }>;
  readonly lang: spec.Language;
}

function fieldsOf(owner: string, props: readonly Property[], ctx: Context): MField[] {
  const out: MField[] = [];
  for (const p of props) {
    const known = ctx.keywords.get(p.name);
    const label = known?.label ?? p.name;
    if (REF_KEYS.has(p.name)) {
      const items = p.value.kind === "list" ? p.value.items : [p.value];
      if (items.length === 0) {
        // `needs: []`: an empty reference block, so the field stays visible and editable
        out.push({ id: `field:${owner}:${p.name}:0`, origin: { owner, key: p.name }, key: p.name, label, kind: "ref", value: "", lines: false, span: p.span });
        continue;
      }
      items.forEach((item, i) => {
        out.push({
          id: `field:${owner}:${p.name}:${i}`,
          origin: { owner, key: p.name },
          key: p.name,
          label,
          kind: "ref",
          value: item.kind === "path" ? dotted(item) : rawText(item),
          lines: false,
          span: item.span,
        });
      });
      continue;
    }
    const lines = LINE_KEYS.has(p.name) || p.value.kind === "list";
    out.push({
      id: `field:${owner}:${p.name}`,
      origin: { owner, key: p.name },
      key: p.name,
      label,
      kind: known || p.name === "model" ? "text" : "free",
      value: valueText(p.value, ctx.lang, lines),
      lines,
      list: p.value.kind === "list",
      span: p.span,
    });
  }
  return out;
}

function componentNode(comp: Component, ctx: Context, kind: "component" | "existing"): MNode {
  const id = nodeId.component(componentPath(comp));
  return {
    id,
    kind,
    origin: id,
    name: comp.name,
    fields: fieldsOf(id, comp.properties, ctx),
    children: comp.children.map((c) => componentNode(c, ctx, "component")),
    span: comp.span,
  };
}

function languageOf(doc: Document): spec.Language {
  const p = doc.settings?.properties.find((x) => x.name === "output_language");
  return p?.value.kind === "path" && dotted(p.value) === "en" ? "en" : "de";
}

/**
 * Labels of the keywords as the prompts show them (built-in ones by language, custom ones as
 * declared). Read from the settings directly, so they stay while the spec has errors.
 */
export function keywordLabels(doc: Document, analysis?: Analysis): Map<string, { label: string }> {
  const cfg = analysis?.program?.config;
  if (cfg) return new Map([...cfg.keywords].map(([name, kw]) => [name, { label: kw.label }]));
  const settings = doc.settings;
  const lang = languageOf(doc);
  const map = new Map<string, { label: string }>();
  for (const [name] of spec.BUILTIN_KEYWORDS) map.set(name, { label: spec.BUILTIN_LABELS[lang][name] ?? name });
  for (const kw of settings?.keywords ?? []) {
    const label = kw.properties.find((p) => p.name === "label");
    const text = label?.value.kind === "string" ? label.value.value : undefined;
    map.set(kw.name, { label: text ?? map.get(kw.name)?.label ?? kw.name });
  }
  return map;
}

export function modelFromDocument(doc: Document, analysis?: Analysis): BlockModel {
  const ctx: Context = {
    keywords: keywordLabels(doc, analysis),
    lang: analysis?.program?.config.language ?? languageOf(doc),
  };
  const nodes: MNode[] = [];
  if (doc.settings) {
    const s = doc.settings;
    const settingFields: MField[] = s.properties.map((p) => ({
      id: `field:settings:${p.name}`,
      origin: { owner: "settings", key: p.name },
      key: p.name,
      label: p.name,
      kind: spec.SETTINGS_SCHEMA[p.name]?.[0] === "bool" ? "bool" : "text",
      value: rawText(p.value),
      lines: false,
      span: p.span,
    }));
    const keywords: MNode[] = s.keywords.map((k) => {
      const id = nodeId.keyword(k.name);
      return {
        id,
        kind: "keyword",
        origin: id,
        name: k.name,
        fields: k.properties.map((p) => ({
          id: `field:${id}:${p.name}`,
          origin: { owner: id, key: p.name },
          key: p.name,
          label: p.name,
          kind: spec.KEYWORD_DECL_PROPS[p.name] === "bool" ? "bool" : "text",
          value: rawText(p.value),
          lines: false,
          span: p.span,
        })),
        children: [],
        span: k.span,
      };
    });
    nodes.push({ id: "settings", kind: "settings", origin: "settings", name: "settings", fields: settingFields, children: keywords, span: s.span });
  }
  let relationIndex = 0;
  for (const item of doc.items) {
    if (item.kind === "task") {
      const id = nodeId.task(item.name);
      nodes.push({
        id,
        kind: "task",
        origin: id,
        name: item.name,
        fields: fieldsOf(id, item.properties, ctx),
        children: item.components.map((c) => componentNode(c, ctx, "component")),
        span: item.span,
      });
    } else if (item.kind === "component") {
      nodes.push(componentNode(item, ctx, item.existing ? "existing" : "component"));
    } else {
      const id = nodeId.relation(relationIndex++);
      nodes.push({
        id,
        kind: "relation",
        origin: id,
        name: "",
        source: dotted(item.source),
        target: dotted(item.target),
        via: viaText(item),
        fields: fieldsOf(id, item.properties, ctx),
        children: [],
        span: item.span,
      });
    }
  }
  return { nodes: uniqueIds(nodes), detached: new Set() };
}

/**
 * A spec with duplicate names (an error the validator reports) would give two blocks the same
 * id. The later ones get a `#n` suffix; `sync.ts` leaves them unchanged, so edits always act on
 * the first one, and renaming it resolves the conflict.
 */
function uniqueIds(nodes: MNode[]): MNode[] {
  const seen = new Map<string, number>();
  const visit = (list: readonly MNode[]): MNode[] =>
    list.map((n) => {
      const count = (seen.get(n.id) ?? 0) + 1;
      seen.set(n.id, count);
      const id = count === 1 ? n.id : `${n.id}#${count}`;
      const fields = count === 1 ? n.fields : n.fields.map((f) => ({ ...f, id: `${f.id}#${count}`, origin: f.origin ? { ...f.origin, owner: id } : undefined }));
      return { ...n, id, origin: id, fields, children: visit(n.children) };
    });
  return visit(nodes);
}

/** Blocks of a duplicate name, which edits leave alone. */
export const isDuplicate = (id: string | undefined): boolean => id !== undefined && id.includes("#");

// ---------------------------------------------------------------- walking

export function* allNodes(nodes: readonly MNode[]): Generator<MNode> {
  for (const n of nodes) {
    yield n;
    yield* allNodes(n.children);
  }
}

/** Block id -> messages of the diagnostics that belong to it (innermost block wins). */
export function diagnosticsByBlock(model: BlockModel, diagnostics: readonly Diagnostic[], offsetOf: (d: Diagnostic) => number): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const d of diagnostics) {
    const at = offsetOf(d);
    let best: { id: string; size: number } | undefined;
    const consider = (id: string, span: Span | undefined) => {
      if (span === undefined || at < span.start || at >= span.end) return;
      const size = span.end - span.start;
      if (best === undefined || size <= best.size) best = { id, size };
    };
    for (const n of allNodes(model.nodes)) {
      consider(n.id, n.span);
      for (const f of n.fields) consider(f.id, f.span);
    }
    if (best !== undefined) {
      const list = out.get(best.id) ?? [];
      list.push(`${d.level === "error" ? "Error" : "Warning"}: ${d.message}`);
      out.set(best.id, list);
    }
  }
  return out;
}

/** All references a needs/changes/communicates dropdown may offer, current values included. */
export function referenceOptions(model: BlockModel): string[] {
  const set = new Set<string>();
  for (const n of allNodes(model.nodes)) {
    if (n.kind === "task") set.add(n.name);
    if (n.kind === "component" || n.kind === "existing") set.add(n.origin?.slice("component:".length) ?? n.name);
    if (n.source) set.add(n.source);
    if (n.target) set.add(n.target);
    for (const f of n.fields) if (f.kind === "ref") set.add(f.value);
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

/** Component paths only (for connection end points). */
export function componentOptions(model: BlockModel): string[] {
  const set = new Set<string>();
  for (const n of allNodes(model.nodes)) {
    if ((n.kind === "component" || n.kind === "existing") && n.origin) set.add(n.origin.slice("component:".length));
    if (n.source) set.add(n.source);
    if (n.target) set.add(n.target);
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}
