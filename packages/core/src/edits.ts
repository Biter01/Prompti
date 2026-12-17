/**
 * Edit operations on PromptLang source.
 *
 * The `.plang` text is the only state. Every operation parses the text, finds the nodes it
 * needs through their spans, and changes only those characters. Everything else (formatting,
 * comments, blank lines) stays as the user wrote it. After the change the text is parsed again;
 * an operation that would turn a syntactically valid file into an invalid one is rejected.
 *
 * All operations take and return text with LF line endings (the input is normalized).
 */
import type {
  Comment, Component, Document, KeywordDecl, PathValue, Property, Relation, SectionDecl, Task, Value,
} from "./ast.js";
import { componentPath, dotted, prop, walk } from "./ast.js";
import type { Span } from "./diagnostics.js";
import { tokenize } from "./lexer.js";
import { parse, RESERVED } from "./parser.js";
import { isAlnum, isAlpha } from "./text.js";

// ---------------------------------------------------------------- public types

/** Replace `[start, end)` of the source with `text`. */
export interface TextEdit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** A node that an operation changes. */
export type NodeRef =
  | { readonly kind: "settings" }
  | { readonly kind: "task"; readonly name: string }
  | { readonly kind: "component"; readonly path: string }
  | { readonly kind: "relation"; readonly index: number }
  | { readonly kind: "keyword"; readonly name: string }
  | { readonly kind: "section"; readonly name: string };

/** Where a component goes. */
export type ParentRef =
  | { readonly kind: "task"; readonly name: string }
  | { readonly kind: "component"; readonly path: string }
  /** Top level, in the mode without tasks. */
  | { readonly kind: "root" }
  /** A new top-level `existing` block. */
  | { readonly kind: "existing" };

/** A value as the editor provides it. */
export type FieldValue =
  | { readonly kind: "string"; readonly value: string }
  /** Identifier or dotted path, e.g. `Backend.Db`. */
  | { readonly kind: "path"; readonly value: string }
  | { readonly kind: "bool"; readonly value: boolean }
  | { readonly kind: "number"; readonly value: number }
  | { readonly kind: "list"; readonly items: readonly FieldValue[] };

export interface FieldInput {
  readonly name: string;
  readonly value: FieldValue;
}

export class EditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EditError";
  }
}

// ---------------------------------------------------------------- values

/** Keywords whose values are references or identifiers rather than text. */
const PATH_KEYWORDS: ReadonlySet<string> = new Set(["needs", "changes"]);

export const str = (value: string): FieldValue => ({ kind: "string", value });
export const path = (value: string): FieldValue => ({ kind: "path", value });

/**
 * Turns plain editor input into a value: path keywords (`needs`, `changes`) become identifier
 * paths, everything else text. Several entries become a list.
 */
export function fieldValue(keyword: string, input: string | readonly string[]): FieldValue {
  const make = PATH_KEYWORDS.has(keyword) ? path : str;
  if (typeof input === "string") return make(input);
  if (input.length === 1) return make(input[0] as string);
  return { kind: "list", items: input.map(make) };
}

/** Is `name` usable as a name of a task, component, keyword or property? */
export function isIdentifier(name: string): boolean {
  const chars = [...name];
  if (chars.length === 0 || RESERVED.has(name)) return false;
  const [first, ...rest] = chars as [string, ...string[]];
  return (isAlpha(first) || first === "_") && rest.every((ch) => isAlnum(ch) || ch === "_");
}

function checkIdentifier(name: string, what: string): void {
  if (!isIdentifier(name)) throw new EditError(`'${name}' is not a valid ${what} name`);
}

function quoted(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\t/g, "\\t")}"`;
}

/** Does `literal` read back as exactly `value`? */
function readsBackAs(literal: string, value: string): boolean {
  const lexed = tokenize(literal);
  const tok = lexed.tokens[0];
  return lexed.errors.length === 0 && lexed.tokens.length === 2 && tok?.kind === "STRING" && tok.value === value;
}

/** Multi-line text becomes a `"""` block indented below the property, when it reads back exactly. */
function formatString(value: string, indent: string, unit: string): string {
  if (value.includes("\n")) {
    const inner = indent + unit;
    const body = value
      .replace(/\\/g, "\\\\")
      .split("\n")
      .map((line) => (line ? inner + line : ""))
      .join("\n");
    const literal = `"""\n${body}\n${inner}"""`;
    if (readsBackAs(literal, value)) return literal;
  }
  return quoted(value);
}

export function formatValue(value: FieldValue, indent = "", unit = "    "): string {
  switch (value.kind) {
    case "string":
      return formatString(value.value, indent, unit);
    case "path": {
      const parts = value.value.split(".").map((p) => p.trim());
      for (const part of parts) checkIdentifier(part, "reference");
      return parts.join(".");
    }
    case "bool":
      return value.value ? "true" : "false";
    case "number":
    {
      const text = String(value.value);
      if (!/^-?\d+(\.\d+)?$/.test(text)) throw new EditError(`${text} cannot be written as a PromptLang number`);
      return text;
    }
    case "list":
      return `[${value.items.map((v) => formatValue(v, indent, unit)).join(", ")}]`;
  }
}

// ---------------------------------------------------------------- text helpers

export function applyEdits(source: string, edits: readonly TextEdit[]): string {
  const sorted = [...edits].sort((a, b) => b.start - a.start || b.end - a.end);
  let out = source;
  let limit = Infinity;
  for (const e of sorted) {
    if (e.end > limit) throw new Error("Overlapping text edits");
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
    limit = e.start;
  }
  return out;
}

function lineStart(src: string, offset: number): number {
  return src.lastIndexOf("\n", offset - 1) + 1;
}

/** Offset after the line break that ends the line containing `offset` (or end of text). */
function lineEnd(src: string, offset: number): number {
  const nl = src.indexOf("\n", offset);
  return nl === -1 ? src.length : nl + 1;
}

const onlySpaces = (text: string): boolean => /^[ \t]*$/.test(text);

/** Indentation of the line where `offset` is, when only whitespace precedes it. */
function indentAt(src: string, offset: number): string | undefined {
  const before = src.slice(lineStart(src, offset), offset);
  return onlySpaces(before) ? before : undefined;
}

/** The indentation step used in the file (first indented line), default four spaces. */
export function indentUnit(src: string): string {
  const m = /^([ \t]+)\S/m.exec(src);
  return m?.[1] ?? "    ";
}

function isBlankLine(src: string, start: number): boolean {
  return start < src.length && onlySpaces(src.slice(start, lineEnd(src, start)).replace(/\n$/, ""));
}

// ---------------------------------------------------------------- document helpers

/** All components of a document in source order (tasks, loose and existing blocks as they appear). */
export function allComponents(doc: Document): Component[] {
  const out: Component[] = [];
  for (const item of doc.items) {
    if (item.kind === "task") for (const c of item.components) out.push(...walk(c));
    else if (item.kind === "component") out.push(...walk(item));
  }
  return out;
}

class Doc {
  readonly src: string;
  readonly doc: Document;
  readonly unit: string;

  constructor(source: string) {
    const parsed = parse(source);
    this.doc = parsed.document;
    this.src = parsed.document.source;
    this.unit = indentUnit(this.src);
    this.errors = parsed.errors.length;
  }

  readonly errors: number;

  /** All components in source order. */
  allComponents(): Component[] {
    return allComponents(this.doc);
  }

  component(path: string): Component {
    const found = this.allComponents().find((c) => componentPath(c) === path);
    if (found === undefined) throw new EditError(`Component '${path}' does not exist`);
    return found;
  }

  task(name: string): Task {
    const found = this.doc.tasks.find((t) => t.name === name);
    if (found === undefined) throw new EditError(`Task '${name}' does not exist`);
    return found;
  }

  relation(index: number): Relation {
    const found = this.doc.relations[index];
    if (found === undefined) throw new EditError(`Connection ${index} does not exist`);
    return found;
  }

  keyword(name: string): KeywordDecl {
    const found = this.doc.settings?.keywords.find((k) => k.name === name);
    if (found === undefined) throw new EditError(`Keyword '${name}' is not declared`);
    return found;
  }

  section(name: string): SectionDecl {
    const found = this.doc.settings?.sections.find((k) => k.name === name);
    if (found === undefined) throw new EditError(`Section '${name}' is not declared`);
    return found;
  }

  node(ref: NodeRef): Task | Component | Relation | KeywordDecl | SectionDecl | NonNullable<Document["settings"]> {
    switch (ref.kind) {
      case "settings":
        if (this.doc.settings === undefined) throw new EditError("The file has no settings block");
        return this.doc.settings;
      case "task":
        return this.task(ref.name);
      case "component":
        return this.component(ref.path);
      case "relation":
        return this.relation(ref.index);
      case "keyword":
        return this.keyword(ref.name);
      case "section":
        return this.section(ref.name);
    }
  }

  /** Indentation of a node's first line. */
  indentOf(span: Span): string {
    return indentAt(this.src, span.start) ?? "";
  }

  /** Comments on the lines directly above a node, which belong to it. */
  leadingComments(span: Span): Comment[] {
    const byEnd = new Map<number, Comment>();
    for (const c of this.doc.comments) byEnd.set(lineStart(this.src, c.span.start), c);
    const out: Comment[] = [];
    let start = lineStart(this.src, span.start);
    while (start > 0) {
      const prev = lineStart(this.src, start - 1);
      const c = byEnd.get(prev);
      if (c === undefined || indentAt(this.src, c.span.start) === undefined) break;
      out.unshift(c);
      start = prev;
    }
    return out;
  }

  /**
   * Whole lines of a node including its leading comments, when the node stands on lines of its
   * own; otherwise just its span.
   */
  blockRange(span: Span): Span {
    const first = this.leadingComments(span)[0]?.span ?? span;
    const start = lineStart(this.src, first.start);
    const end = lineEnd(this.src, span.end);
    const ownLines =
      onlySpaces(this.src.slice(start, first.start)) && onlySpaces(this.src.slice(span.end, end).replace(/\n$/, ""));
    return ownLines ? { start, end } : span;
  }

  /** Edits that remove a node, its comments and one surrounding blank line. */
  removal(span: Span): TextEdit {
    const range = this.blockRange(span);
    let { start, end } = range;
    const prevLine = start === 0 ? "" : this.src.slice(lineStart(this.src, start - 1), start - 1);
    const blankBefore = start === 0 || onlySpaces(prevLine);
    const opensBefore = /\{[ \t]*$/.test(prevLine);
    const closesNext = end >= this.src.length || /^[ \t]*\}/.test(this.src.slice(end));
    if ((blankBefore || opensBefore) && isBlankLine(this.src, end)) end = lineEnd(this.src, end);
    else if (start > 0 && blankBefore && closesNext) start = lineStart(this.src, start - 1);
    return { start, end, text: "" };
  }
}

/** Checks the result and ends the file with exactly one line break. */
function reparseOk(before: Doc, result: string): string {
  const trimmed = result.replace(/\s+$/, "");
  const source = trimmed.length === 0 ? "" : `${trimmed}\n`;
  if (before.errors === 0 && parse(source).errors.length > 0) {
    throw new EditError("The change would produce invalid PromptLang syntax");
  }
  return source;
}

function indentBlock(text: string, indent: string): string {
  return text
    .split("\n")
    .map((line) => (line ? indent + line : ""))
    .join("\n");
}

/** Removes up to `indent` from every line, keeping the relative indentation of all lines. */
function removeIndent(text: string, indent: string): string {
  const lines = text.split("\n");
  let common = indent;
  for (const line of lines) {
    if (line.trim() === "") continue;
    let k = 0;
    while (k < common.length && line[k] === common[k]) k++;
    common = common.slice(0, k);
  }
  return lines.map((line) => (line.trim() === "" ? "" : line.slice(common.length))).join("\n");
}

function blockText(head: string, fields: readonly FieldInput[], unit: string, children: readonly string[] = []): string {
  const lines = fields.map((f) => `${unit}${f.name}: ${formatValue(f.value, unit, unit)}`);
  for (const child of children) lines.push(indentBlock(child, unit));
  return lines.length === 0 ? `${head} {\n}` : `${head} {\n${lines.join("\n")}\n}`;
}

/**
 * Inserts lines (already indented) as the new body item at `at`, which is either the start of
 * a sibling or the closing brace of the body.
 */
function insertLines(d: Doc, at: number, lines: string, closingIndent: string): TextEdit {
  const before = d.src.slice(lineStart(d.src, at), at);
  if (onlySpaces(before)) return { start: lineStart(d.src, at), end: lineStart(d.src, at), text: `${lines}\n` };
  return { start: at, end: at, text: `\n${lines}\n${closingIndent}` };
}

/** Offset where the closing `}` of a block starts. */
function closingBrace(span: Span): number {
  return span.end - 1;
}

// ---------------------------------------------------------------- references

interface Reference {
  readonly path: PathValue;
  /** The property holding it; undefined for connection end points. */
  readonly property: Property | undefined;
  readonly relation: Relation | undefined;
  readonly kind: "needs" | "changes" | "source" | "target";
}

function pathsIn(v: Value): PathValue[] {
  if (v.kind === "path") return [v];
  if (v.kind === "list") return v.items.filter((i): i is PathValue => i.kind === "path");
  return [];
}

function references(d: Doc): Reference[] {
  const out: Reference[] = [];
  const fromProps = (props: readonly Property[]): void => {
    for (const p of props) {
      if (p.name === "needs" || p.name === "changes") {
        for (const v of pathsIn(p.value)) out.push({ path: v, property: p, relation: undefined, kind: p.name });
      }
    }
  };
  for (const t of d.doc.tasks) fromProps(t.properties);
  for (const c of d.allComponents()) fromProps(c.properties);
  for (const r of d.doc.relations) {
    out.push({ path: r.source, property: undefined, relation: r, kind: "source" });
    out.push({ path: r.target, property: undefined, relation: r, kind: "target" });
  }
  return out;
}

const startsWith = (parts: readonly string[], prefix: readonly string[]): boolean =>
  prefix.length <= parts.length && prefix.every((p, i) => parts[i] === p);

/** Rewrites every reference to `oldPath` (or below it) so it points to `newPath`. */
function rewriteReferences(d: Doc, oldPath: string, newPath: string, inside?: Span): TextEdit[] {
  const oldParts = oldPath.split(".");
  const edits: TextEdit[] = [];
  for (const ref of references(d)) {
    if (inside && ref.path.span.start >= inside.start && ref.path.span.end <= inside.end) continue;
    if (!startsWith(ref.path.parts, oldParts)) continue;
    const rest = ref.path.parts.slice(oldParts.length);
    edits.push({ ...ref.path.span, text: [newPath, ...rest].join(".") });
  }
  return edits;
}

/** Text of a property after dropping some of its values; undefined when nothing is left. */
function withoutItems(d: Doc, p: Property, drop: ReadonlySet<Value>): string | undefined {
  const items = p.value.kind === "list" ? p.value.items : [p.value];
  const kept = items.filter((i) => !drop.has(i));
  if (kept.length === 0) return undefined;
  const texts = kept.map((i) => d.src.slice(i.span.start, i.span.end));
  return p.value.kind === "list" || texts.length > 1 ? `[${texts.join(", ")}]` : (texts[0] as string);
}

// ---------------------------------------------------------------- operations

export interface AddComponentOptions {
  readonly fields?: readonly FieldInput[];
  /** Position among the parent's components; default: last. */
  readonly index?: number;
}

function siblings(d: Doc, parent: ParentRef): Component[] {
  switch (parent.kind) {
    case "task":
      return d.task(parent.name).components;
    case "component":
      return d.component(parent.path).children;
    case "root":
      return d.doc.components;
    case "existing":
      return d.doc.existing;
  }
}

/** Offset of a new top-level item placed before `next` or at the end of its group. */
function topLevelInsert(d: Doc, text: string, before: Span | undefined, after: Span | undefined): TextEdit {
  const src = d.src;
  if (before !== undefined) {
    const at = d.blockRange(before).start;
    return { start: at, end: at, text: `${text}\n\n` };
  }
  if (after !== undefined) {
    const at = lineEnd(src, after.end);
    const needNl = at === src.length && !src.endsWith("\n") ? "\n" : "";
    const tail = at < src.length && !isBlankLine(src, at) ? "\n" : "";
    return { start: at, end: at, text: `${needNl}\n${text}\n${tail}` };
  }
  // empty group: at the end of the file
  const trimmed = src.replace(/\s+$/, "");
  return { start: trimmed.length, end: src.length, text: trimmed.length === 0 ? `${text}\n` : `\n\n${text}\n` };
}

/** Inserts the text of a component (unindented, starting with its keyword). */
function insertComponentText(d: Doc, parent: ParentRef, text: string, index: number | undefined): TextEdit {
  const sibs = siblings(d, parent);
  const pos = index === undefined ? sibs.length : Math.max(0, Math.min(index, sibs.length));
  const next = sibs[pos];
  const prev = sibs[pos - 1];
  if (parent.kind === "root" || parent.kind === "existing") {
    if (next !== undefined) return topLevelInsert(d, text, next.span, undefined);
    if (prev !== undefined) return topLevelInsert(d, text, undefined, prev.span);
    if (parent.kind === "root") {
      const anchor = d.doc.tasks.at(-1)?.span ?? d.doc.settings?.span;
      const first = d.doc.existing[0] ?? d.doc.relations[0];
      if (anchor !== undefined) return topLevelInsert(d, text, undefined, anchor);
      if (first !== undefined) return topLevelInsert(d, text, first.span, undefined);
    } else {
      const first = d.doc.relations[0];
      if (first !== undefined) return topLevelInsert(d, text, first.span, undefined);
    }
    return topLevelInsert(d, text, undefined, undefined);
  }
  const owner = parent.kind === "task" ? d.task(parent.name) : d.component(parent.path);
  const ownerIndent = d.indentOf(owner.span);
  const lines = indentBlock(text, ownerIndent + d.unit);
  const at = next !== undefined ? d.blockRange(next.span).start : closingBrace(owner.span);
  const insert = insertLines(d, at, lines, ownerIndent);
  if (onlySpaces(d.src.slice(lineStart(d.src, at), at))) {
    // line-based insert: keep a blank line between the new block and its neighbours
    if (next !== undefined) return { ...insert, text: `${insert.text}\n` };
    const hasContent = owner.properties.length > 0 || sibs.length > 0;
    const blankAbove = insert.start > 0 && isBlankLine(d.src, lineStart(d.src, insert.start - 1));
    return hasContent && !blankAbove ? { ...insert, text: `\n${insert.text}` } : insert;
  }
  return insert;
}

export function addComponent(source: string, parent: ParentRef, name: string, options: AddComponentOptions = {}): string {
  checkIdentifier(name, "component");
  const d = new Doc(source);
  const parentPath = parent.kind === "component" ? `${parent.path}.` : "";
  if (d.allComponents().some((c) => componentPath(c) === parentPath + name)) {
    throw new EditError(`Component '${parentPath + name}' already exists`);
  }
  const head = `${parent.kind === "existing" ? "existing" : "component"} ${name}`;
  const text = blockText(head, options.fields ?? [], d.unit);
  return reparseOk(d, applyEdits(d.src, [insertComponentText(d, parent, text, options.index)]));
}

export function addTask(source: string, name: string, options: AddComponentOptions = {}): string {
  checkIdentifier(name, "task");
  const d = new Doc(source);
  if (d.doc.tasks.some((t) => t.name === name)) throw new EditError(`Task '${name}' already exists`);
  const text = blockText(`task ${name}`, options.fields ?? [], d.unit);
  const tasks = d.doc.tasks;
  const pos = options.index === undefined ? tasks.length : Math.max(0, Math.min(options.index, tasks.length));
  let edit: TextEdit;
  const next = tasks[pos];
  const prev = tasks[pos - 1];
  if (next !== undefined) edit = topLevelInsert(d, text, next.span, undefined);
  else if (prev !== undefined) edit = topLevelInsert(d, text, undefined, prev.span);
  else {
    const first = d.doc.components[0] ?? d.doc.existing[0] ?? d.doc.relations[0];
    if (first !== undefined) edit = topLevelInsert(d, text, first.span, undefined);
    else edit = topLevelInsert(d, text, undefined, d.doc.settings?.span);
  }
  return reparseOk(d, applyEdits(d.src, [edit]));
}

export interface AddRelationInput {
  readonly source: string;
  readonly target: string;
  /** Kind of connection, e.g. `HTTP` or `"SQL via psycopg"`. */
  readonly via: string;
  readonly fields?: readonly FieldInput[];
}

export function addRelation(source: string, input: AddRelationInput): string {
  const d = new Doc(source);
  const via = isIdentifier(input.via) ? input.via : quoted(input.via);
  const head = `communicates ${formatValue(path(input.source))} -> ${formatValue(path(input.target))} via ${via}`;
  const text = input.fields?.length ? blockText(head, input.fields, d.unit) : head;
  const last = d.doc.relations.at(-1);
  const edit = topLevelInsert(d, text, undefined, last?.span);
  return reparseOk(d, applyEdits(d.src, [edit]));
}

export interface RemoveOptions {
  /** Also drop needs/changes entries and connections that refer to the removed node. Default true. */
  readonly references?: boolean;
}

export function remove(source: string, ref: NodeRef, options: RemoveOptions = {}): string {
  const d = new Doc(source);
  const node = d.node(ref);
  const removed = d.removal(node.span);
  const edits: TextEdit[] = [removed];
  if (options.references !== false && (ref.kind === "component" || ref.kind === "task")) {
    const target = ref.kind === "component" ? ref.path.split(".") : [ref.name];
    const inside = (s: Span): boolean => s.start >= removed.start && s.end <= removed.end;
    const dropByProperty = new Map<Property, Set<Value>>();
    const relations = new Set<Relation>();
    // a removed task takes its components with it
    const roots = ref.kind === "task" ? d.task(ref.name).components.map((c) => [c.name]) : [target];
    for (const r of references(d)) {
      if (inside(r.path.span)) continue;
      const hit =
        roots.some((root) => startsWith(r.path.parts, root)) ||
        (ref.kind === "task" && r.kind === "needs" && dotted(r.path) === ref.name);
      if (!hit) continue;
      if (r.relation !== undefined) relations.add(r.relation);
      else if (r.property !== undefined) {
        const set = dropByProperty.get(r.property) ?? new Set<Value>();
        set.add(r.path);
        dropByProperty.set(r.property, set);
      }
    }
    for (const r of relations) edits.push(d.removal(r.span));
    for (const [p, drop] of dropByProperty) {
      if (inside(p.span)) continue;
      const text = withoutItems(d, p, drop);
      edits.push(text === undefined ? d.removal(p.span) : { ...p.value.span, text });
    }
  }
  return reparseOk(d, applyEdits(d.src, edits));
}

export function rename(source: string, ref: NodeRef, newName: string): string {
  const d = new Doc(source);
  if (ref.kind === "component") {
    checkIdentifier(newName, "component");
    const comp = d.component(ref.path);
    const parentPath = comp.parent ? `${componentPath(comp.parent)}.` : "";
    const newPath = parentPath + newName;
    if (newPath === ref.path) return d.src;
    if (d.allComponents().some((c) => componentPath(c) === newPath)) {
      throw new EditError(`Component '${newPath}' already exists`);
    }
    const edits = [{ ...comp.nameSpan, text: newName }, ...rewriteReferences(d, ref.path, newPath)];
    return reparseOk(d, applyEdits(d.src, edits));
  }
  if (ref.kind === "task") {
    checkIdentifier(newName, "task");
    const task = d.task(ref.name);
    if (newName === ref.name) return d.src;
    if (d.doc.tasks.some((t) => t.name === newName)) throw new EditError(`Task '${newName}' already exists`);
    const compNames = new Set(d.allComponents().map(componentPath));
    const edits: TextEdit[] = [{ ...task.nameSpan, text: newName }];
    for (const r of references(d)) {
      if (r.kind === "needs" && dotted(r.path) === ref.name && !compNames.has(ref.name)) {
        edits.push({ ...r.path.span, text: newName });
      }
    }
    return reparseOk(d, applyEdits(d.src, edits));
  }
  if (ref.kind === "keyword") {
    checkIdentifier(newName, "keyword");
    const decl = d.keyword(ref.name);
    const nameStart = d.src.indexOf(ref.name, decl.span.start + "keyword".length);
    const edits: TextEdit[] = [{ start: nameStart, end: nameStart + ref.name.length, text: newName }];
    const usesOf = (props: readonly Property[]): void => {
      for (const p of props) if (p.name === ref.name) edits.push({ ...p.nameSpan, text: newName });
    };
    for (const t of d.doc.tasks) usesOf(t.properties);
    for (const c of d.allComponents()) usesOf(c.properties);
    for (const r of d.doc.relations) usesOf(r.properties);
    return reparseOk(d, applyEdits(d.src, edits));
  }
  throw new EditError(`A ${ref.kind} cannot be renamed`);
}

/**
 * Sets, replaces or (with `value` undefined) removes a property of a task, component,
 * connection, keyword declaration, section declaration or the settings.
 */
export function setField(source: string, ref: NodeRef, name: string, value: FieldValue | undefined): string {
  checkIdentifier(name, "property");
  const d = new Doc(source);
  const node = d.node(ref);
  const existing = prop(node, name);
  if (value === undefined) {
    if (existing === undefined) return d.src;
    return reparseOk(d, applyEdits(d.src, [d.removal(existing.span)]));
  }
  if (existing !== undefined) {
    const indent = d.indentOf(existing.span);
    const text = formatValue(value, indent, d.unit);
    return reparseOk(d, applyEdits(d.src, [{ ...existing.value.span, text }]));
  }
  const nodeIndent = d.indentOf(node.span);
  const indent = nodeIndent + d.unit;
  const line = `${indent}${name}: ${formatValue(value, indent, d.unit)}`;
  if (node.kind === "relation" && node.bodySpan === undefined) {
    const text = ` {\n${line}\n${nodeIndent}}`;
    return reparseOk(d, applyEdits(d.src, [{ start: node.span.end, end: node.span.end, text }]));
  }
  // after the last property, or before the first child block, or before the closing brace
  const lastProp = node.properties.at(-1);
  let edit: TextEdit;
  if (lastProp !== undefined) {
    const range = d.blockRange(lastProp.span);
    edit = range.end > lastProp.span.end
      ? { start: range.end, end: range.end, text: `${line}\n` }
      : { start: lastProp.span.end, end: lastProp.span.end, text: `\n${line}` };
  } else {
    const firstChild = firstChildSpan(node);
    const at = firstChild !== undefined ? d.blockRange(firstChild).start : closingBrace(node.span);
    edit = insertLines(d, at, line, nodeIndent);
    if (firstChild !== undefined && edit.start === lineStart(d.src, at) && edit.text.endsWith("\n")) {
      edit = { ...edit, text: `${edit.text}\n` };
    }
  }
  return reparseOk(d, applyEdits(d.src, [edit]));
}

function firstChildSpan(node: { kind: string }): Span | undefined {
  if (node.kind === "task") return (node as Task).components[0]?.span;
  if (node.kind === "component") return (node as Component).children[0]?.span;
  if (node.kind === "settings") {
    const s = node as NonNullable<Document["settings"]>;
    const first = [...s.keywords, ...s.sections].sort((a, b) => a.span.start - b.span.start)[0];
    return first?.span;
  }
  return undefined;
}

/**
 * Moves a component to another parent (or another position under the same parent).
 * References to it and to its children are updated to the new path.
 */
export function moveComponent(source: string, from: string, to: ParentRef, index?: number): string {
  let d = new Doc(source);
  const comp = d.component(from);
  const targetPath =
    to.kind === "component" ? to.path : undefined;
  if (targetPath !== undefined && (targetPath === from || targetPath.startsWith(`${from}.`))) {
    throw new EditError("A component cannot be moved into itself");
  }
  const newPath = targetPath !== undefined ? `${targetPath}.${comp.name}` : comp.name;
  const samePlace = newPath === from;
  if (!samePlace && d.allComponents().some((c) => componentPath(c) === newPath)) {
    throw new EditError(`Component '${newPath}' already exists`);
  }

  // 1. references to the new path (the moved block keeps its own until it is cut out below)
  let src = samePlace ? d.src : applyEdits(d.src, rewriteReferences(d, from, newPath));
  d = new Doc(src);
  const moving = d.component(from);
  const sibs = siblings(d, to);
  let insertAt = index;
  if (samePlace && insertAt !== undefined && sibs.indexOf(moving) < insertAt) insertAt -= 1;

  // 2. cut the block (with its comments) and normalize its indentation
  const range = d.blockRange(moving.span);
  const oldIndent = d.indentOf(moving.span);
  const lines = removeIndent(d.src.slice(range.start, range.end).replace(/\n$/, ""), oldIndent).split("\n");
  // the block's own keyword: `existing` only for a top-level existing block
  const keyword = to.kind === "existing" ? "existing" : "component";
  const oldKeyword = moving.existing && moving.parent === undefined ? "existing" : "component";
  const headLine = d.src.slice(range.start, moving.span.start).split("\n").length - 1;
  const head = lines[headLine];
  if (oldKeyword !== keyword && head !== undefined) {
    lines[headLine] = head.replace(oldKeyword, keyword);
  }
  const text = lines.join("\n");
  src = applyEdits(d.src, [d.removal(moving.span)]);

  // 3. insert it at the destination
  d = new Doc(src);
  src = applyEdits(d.src, [insertComponentText(d, to, text, insertAt)]);
  return reparseOk(new Doc(source), src);
}

/** Moves a task to another position in the file (and thus in the output order of equal rank). */
export function moveTask(source: string, name: string, index: number): string {
  const d = new Doc(source);
  const task = d.task(name);
  const tasks = d.doc.tasks;
  const from = tasks.indexOf(task);
  if (index === from) return d.src;
  const range = d.blockRange(task.span);
  const text = d.src.slice(range.start, range.end).replace(/\n$/, "");
  const cut = new Doc(applyEdits(d.src, [d.removal(task.span)]));
  const rest = cut.doc.tasks;
  const pos = Math.max(0, Math.min(index, rest.length));
  const next = rest[pos];
  const prev = rest[pos - 1];
  const edit = next !== undefined
    ? topLevelInsert(cut, text, next.span, undefined)
    : topLevelInsert(cut, text, undefined, prev?.span);
  return reparseOk(d, applyEdits(cut.src, [edit]));
}

export interface KeywordInput {
  readonly name: string;
  readonly label?: string;
  readonly inherit?: boolean;
  readonly required?: boolean;
  readonly hint?: string;
}

/** Declares a custom keyword in the settings (creating the settings block when needed). */
export function addKeyword(source: string, input: KeywordInput): string {
  checkIdentifier(input.name, "keyword");
  let d = new Doc(source);
  if (d.doc.settings?.keywords.some((k) => k.name === input.name)) {
    throw new EditError(`Keyword '${input.name}' is already declared`);
  }
  const fields: FieldInput[] = [];
  if (input.label !== undefined) fields.push({ name: "label", value: str(input.label) });
  if (input.inherit !== undefined) fields.push({ name: "inherit", value: { kind: "bool", value: input.inherit } });
  if (input.required !== undefined) fields.push({ name: "required", value: { kind: "bool", value: input.required } });
  if (input.hint !== undefined) fields.push({ name: "hint", value: str(input.hint) });
  let src = d.src;
  if (d.doc.settings === undefined) {
    // below leading file comments, above the first item
    const first = d.doc.items[0];
    const at = first !== undefined ? d.blockRange(first.span).start : src.length;
    const tail = first !== undefined ? "\n\n" : "\n";
    if (first === undefined && src.length > 0 && !src.endsWith("\n")) src += "\n";
    src = applyEdits(src, [{ start: at, end: at, text: `settings {\n}${tail}` }]);
    d = new Doc(src);
  }
  const settings = d.doc.settings as NonNullable<Document["settings"]>;
  const indent = d.indentOf(settings.span) + d.unit;
  const text = indentBlock(blockText(`keyword ${input.name}`, fields, d.unit), indent);
  const last = [...settings.keywords, ...settings.sections].sort((a, b) => a.span.end - b.span.end).at(-1);
  const edit = last !== undefined
    ? { start: lineEnd(d.src, last.span.end), end: lineEnd(d.src, last.span.end), text: `${text}\n` }
    : insertLines(d, closingBrace(settings.span), text, d.indentOf(settings.span));
  return reparseOk(new Doc(source), applyEdits(d.src, [edit]));
}

export interface RelationChange {
  readonly source?: string;
  readonly target?: string;
  /** Kind of connection; written as an identifier when possible, else quoted. */
  readonly via?: string;
}

/** Changes the end points or the kind of a connection (`communicates A -> B via X`). */
export function updateRelation(source: string, index: number, change: RelationChange): string {
  const d = new Doc(source);
  const rel = d.relation(index);
  const edits: TextEdit[] = [];
  if (change.source !== undefined && change.source !== dotted(rel.source)) {
    edits.push({ ...rel.source.span, text: formatValue(path(change.source)) });
  }
  if (change.target !== undefined && change.target !== dotted(rel.target)) {
    edits.push({ ...rel.target.span, text: formatValue(path(change.target)) });
  }
  const currentVia = rel.via.kind === "string" ? rel.via.value : dotted(rel.via);
  if (change.via !== undefined && change.via !== currentVia) {
    if (change.via.trim() === "") throw new EditError("The kind of connection must not be empty");
    edits.push({ ...rel.via.span, text: isIdentifier(change.via) ? change.via : quoted(change.via) });
  }
  return edits.length === 0 ? d.src : reparseOk(d, applyEdits(d.src, edits));
}
