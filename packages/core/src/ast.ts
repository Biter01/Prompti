/**
 * AST nodes of PromptLang.
 *
 * The parser only builds these data structures. Meaning (inheritance, required fields,
 * references) is evaluated by the validator and the generator. Every node carries the
 * position of its first token (`pos`, used in messages) and its `span` in the source.
 */
import type { Position, Span } from "./diagnostics.js";

// ---------------------------------------------------------------- values

export interface StringValue {
  readonly kind: "string";
  readonly value: string;
  readonly pos: Position;
  readonly span: Span;
}

export interface NumberValue {
  readonly kind: "number";
  readonly value: number;
  /** Source text of the number, used to print it exactly like the reference implementation. */
  readonly text: string;
  readonly isFloat: boolean;
  readonly pos: Position;
  readonly span: Span;
}

export interface BoolValue {
  readonly kind: "bool";
  readonly value: boolean;
  readonly pos: Position;
  readonly span: Span;
}

/** Identifier or dotted path such as `md` or `Backend.restapi`. */
export interface PathValue {
  readonly kind: "path";
  readonly parts: readonly string[];
  readonly pos: Position;
  readonly span: Span;
}

export interface ListValue {
  readonly kind: "list";
  readonly items: readonly Value[];
  readonly pos: Position;
  readonly span: Span;
}

export type Value = StringValue | NumberValue | BoolValue | PathValue | ListValue;

export function dotted(path: PathValue): string {
  return path.parts.join(".");
}

// ---------------------------------------------------------------- structure

export interface Property {
  readonly kind: "property";
  readonly name: string;
  readonly value: Value;
  readonly pos: Position;
  readonly nameSpan: Span;
  readonly span: Span;
}

interface HasProperties {
  readonly properties: Property[];
}

export interface Component extends HasProperties {
  readonly kind: "component";
  readonly name: string;
  readonly children: Component[];
  readonly pos: Position;
  readonly nameSpan: Span;
  readonly span: Span;
  /** Span of the block body between `{` and `}` (exclusive). */
  readonly bodySpan: Span;
  /** True for components inside an `existing` block. */
  readonly existing: boolean;
  /** Set by `linkParents`. */
  parent: Component | undefined;
  /** Set by `linkParents` (or by the validator for the implicit task). */
  task: Task | undefined;
}

export interface Task extends HasProperties {
  readonly kind: "task";
  readonly name: string;
  readonly components: Component[];
  readonly pos: Position;
  readonly nameSpan: Span;
  readonly span: Span;
  readonly bodySpan: Span;
  /** True in the mode without task blocks, where the whole file is one prompt. */
  readonly implicit: boolean;
}

/** `communicates <source> -> <target> via <kind> { … }` */
export interface Relation extends HasProperties {
  readonly kind: "relation";
  readonly source: PathValue;
  readonly target: PathValue;
  readonly via: StringValue | PathValue;
  readonly pos: Position;
  readonly span: Span;
  /** Span of the block body, or undefined when the relation has no block. */
  readonly bodySpan: Span | undefined;
}

export interface KeywordDecl extends HasProperties {
  readonly kind: "keywordDecl";
  readonly name: string;
  readonly pos: Position;
  readonly span: Span;
}

export interface SectionDecl extends HasProperties {
  readonly kind: "sectionDecl";
  readonly name: string;
  readonly pos: Position;
  readonly span: Span;
}

export interface Settings extends HasProperties {
  readonly kind: "settings";
  readonly keywords: KeywordDecl[];
  readonly sections: SectionDecl[];
  readonly pos: Position;
  readonly span: Span;
  readonly bodySpan: Span;
}

/** A `#` or `//` comment, kept so that tools can move it with the node that follows it. */
export interface Comment {
  readonly text: string;
  readonly pos: Position;
  readonly span: Span;
}

export interface Document {
  /** The normalized source the spans refer to (LF line endings, no BOM). */
  readonly source: string;
  readonly settings: Settings | undefined;
  /** Empty in the mode without tasks. */
  readonly tasks: Task[];
  /** Top-level components in the mode without tasks. */
  readonly components: Component[];
  readonly firstTaskPos: Position | undefined;
  readonly firstComponentPos: Position | undefined;
  /** Top-level `existing` blocks. */
  readonly existing: Component[];
  readonly relations: Relation[];
  readonly comments: Comment[];
  /** Top-level items in source order (for tools that need the original layout). */
  readonly items: (Task | Component | Relation)[];
}

export function prop(node: HasProperties, name: string): Property | undefined {
  return node.properties.find((p) => p.name === name);
}

export function componentPath(comp: Component): string {
  const names: string[] = [];
  let node: Component | undefined = comp;
  while (node !== undefined) {
    names.push(node.name);
    node = node.parent;
  }
  return names.reverse().join(".");
}

/** Depth-first walk in source order (deterministic). */
export function* walk(comp: Component): Generator<Component> {
  yield comp;
  for (const child of comp.children) yield* walk(child);
}

export function* walkTask(task: Task): Generator<Component> {
  for (const comp of task.components) yield* walk(comp);
}

export function viaText(rel: Relation): string {
  return rel.via.kind === "string" ? rel.via.value : dotted(rel.via);
}

/** Sets `parent` and `task` on every component. */
export function linkParents(doc: Document): void {
  const visit = (comp: Component, parent: Component | undefined, task: Task | undefined): void => {
    comp.parent = parent;
    comp.task = task;
    for (const child of comp.children) visit(child, comp, task);
  };
  for (const task of doc.tasks) for (const comp of task.components) visit(comp, undefined, task);
  for (const comp of doc.components) visit(comp, undefined, undefined);
  for (const comp of doc.existing) visit(comp, undefined, undefined);
}
