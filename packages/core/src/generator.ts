/**
 * Generator: builds the prompt files from a validated `Program`.
 *
 * Deterministic: the same input always yields byte-identical output. There are no
 * timestamps, no random values and no unordered sets. The order always follows the source
 * or the needs-sorting of tasks.
 *
 * Flow: Program -> blocks (heading, paragraph, fields) -> md or txt.
 */
import type { Component, Task, Value } from "./ast.js";
import { componentPath, prop, viaText, walk, walkTask } from "./ast.js";
import * as spec from "./spec.js";
import type { Language, SectionName } from "./spec.js";
import { codePointLength, stripChars } from "./text.js";
import type { Program, ResolvedRelation } from "./validator.js";

// ---------------------------------------------------------------- block model

export interface Heading {
  readonly kind: "heading";
  readonly level: number;
  readonly text: string;
}

export interface Paragraph {
  readonly kind: "paragraph";
  readonly text: string;
}

export interface Field {
  /** undefined = plain bullet point. */
  readonly label: string | undefined;
  readonly values: readonly string[];
  /** Origin of inherited values. */
  readonly origin?: string | undefined;
  /** Format values as identifiers. */
  readonly code?: boolean;
}

export interface FieldList {
  readonly kind: "fields";
  readonly fields: Field[];
}

/** A connection `source -> target` via `via`, with details below it. */
export interface RelationItem {
  readonly kind: "relation";
  readonly source: string;
  readonly target: string;
  readonly via: string;
  readonly viaWord: string;
  readonly desc: string | undefined;
  readonly fields: Field[];
}

export type Block = Heading | Paragraph | FieldList | RelationItem;

export type MetaValue = string | readonly string[];
export type Metadata = ReadonlyArray<readonly [string, MetaValue]>;

const heading = (level: number, text: string): Heading => ({ kind: "heading", level, text });
const paragraph = (text: string): Paragraph => ({ kind: "paragraph", text });
const fieldList = (fields: Field[] = []): FieldList => ({ kind: "fields", fields });

// ---------------------------------------------------------------- values -> text

/** `repr()` of a Python float, which `str()` uses as well. */
export function pythonFloatRepr(x: number): string {
  if (Number.isNaN(x)) return "nan";
  if (!Number.isFinite(x)) return x > 0 ? "inf" : "-inf";
  if (x === 0) return Object.is(x, -0) ? "-0.0" : "0.0";
  // Shortest round-tripping digits, as both Python and JavaScript use.
  const [mantissa, expText] = x.toExponential().split("e") as [string, string];
  const exp = Number(expText);
  const negative = mantissa.startsWith("-");
  const digits = mantissa.replace("-", "").replace(".", "");
  const sign = negative ? "-" : "";
  if (exp < -4 || exp >= 16) {
    const m = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
    const e = Math.abs(exp).toString().padStart(2, "0");
    return `${sign}${m}e${exp < 0 ? "-" : "+"}${e}`;
  }
  if (exp < 0) return `${sign}0.${"0".repeat(-exp - 1)}${digits}`;
  if (digits.length <= exp + 1) return `${sign}${digits}${"0".repeat(exp + 1 - digits.length)}.0`;
  return `${sign}${digits.slice(0, exp + 1)}.${digits.slice(exp + 1)}`;
}

/** Value of a decimal digit in any script (`\p{Nd}` comes in contiguous runs of ten). */
function digitValue(ch: string): number {
  const code = ch.codePointAt(0) as number;
  for (let base = code; base > code - 10; base--) {
    const prev = String.fromCodePoint(base - 1);
    if (!/\p{Nd}/u.test(prev)) return code - base;
  }
  return 0;
}

/** Normalizes number text to ASCII digits (Python's int() and float() accept any script). */
function asciiDigits(text: string): string {
  return [...text].map((ch) => (/\p{Nd}/u.test(ch) && !/[0-9]/.test(ch) ? String(digitValue(ch)) : ch)).join("");
}

/** `str()` of the number exactly as the reference implementation prints it. */
export function numberText(text: string, isFloat: boolean): string {
  const ascii = asciiDigits(text);
  if (isFloat) return pythonFloatRepr(Number(ascii));
  return BigInt(ascii).toString();
}

function scalar(v: Value, lang: Language): string {
  switch (v.kind) {
    case "string":
      return v.value;
    case "number":
      return numberText(v.text, v.isFloat);
    case "bool":
      return spec.BOOL_WORDS[lang][v.value ? 0 : 1];
    case "path":
      return v.parts.join(".");
    case "list":
      return v.items.map((i) => scalar(i, lang)).join(", ");
  }
}

/** The values of a property as text (a list gives one entry per item). */
export function valueStrings(v: Value, lang: Language): string[] {
  return v.kind === "list" ? v.items.map((i) => scalar(i, lang)) : [scalar(v, lang)];
}

// ---------------------------------------------------------------- building a prompt

export class PromptBuilder {
  private readonly cfg;
  private readonly lang: Language;
  private readonly changedRoots: Component[];
  private readonly changed: Set<Component>;
  private readonly taskComps: Component[];
  private readonly taskCompSet: Set<Component>;
  /** Components of the task and their ancestors: connections there concern the task. */
  private readonly scope = new Set<Component>();

  constructor(private readonly p: Program, private readonly task: Task) {
    this.cfg = p.config;
    this.lang = this.cfg.language;
    const own = [...walkTask(task)];
    const ownSet = new Set(own);
    // Existing components the task may adapt according to `changes` (with children)
    this.changedRoots = [...(p.changes.get(task.name) ?? [])];
    const changed: Component[] = [];
    for (const root of this.changedRoots) {
      for (const c of walk(root)) {
        if (!ownSet.has(c) && !changed.includes(c)) changed.push(c);
      }
    }
    this.changed = new Set(changed);
    this.taskComps = [...own, ...changed];
    this.taskCompSet = new Set(this.taskComps);
    for (const c of this.taskComps) {
      let node: Component | undefined = c;
      while (node !== undefined) {
        this.scope.add(node);
        node = node.parent;
      }
    }
  }

  // -------------------------------------------------- helpers
  private origin(origin: string): string {
    if (origin.startsWith("task:")) return `${spec.TASK_WORD[this.lang]} ${origin.slice(5)}`;
    return origin;
  }

  private label(keyword: string): string {
    return this.cfg.keywords.get(keyword)?.label ?? keyword;
  }

  private section(key: SectionName, blocks: Block[]): void {
    blocks.push(heading(2, this.cfg.sectionTitles[key]));
    const text = this.cfg.sectionTexts[key];
    if (text && key !== "rules") blocks.push(paragraph(text));
  }

  private keywordField(comp: Component, keyword: string): Field | undefined {
    const found = this.p.effective(comp, keyword);
    if (found === undefined) return undefined;
    const [property, origin] = found;
    return {
      label: this.label(keyword),
      values: valueStrings(property.value, this.lang),
      origin: origin === componentPath(comp) ? undefined : this.origin(origin),
      code: keyword === "needs" || keyword === "files",
    };
  }

  private freeFields(comp: Component): Field[] {
    return comp.properties
      .filter((p) => !this.cfg.keywords.has(p.name))
      .map((p) => ({ label: p.name, values: valueStrings(p.value, this.lang) }));
  }

  private customFields(comp: Component): Field[] {
    const out: Field[] = [];
    for (const kw of spec.customKeywords(this.cfg)) {
      const f = this.keywordField(comp, kw.name);
      if (f !== undefined) out.push(f);
    }
    return out;
  }

  private compHeading(comp: Component): Heading {
    const desc = prop(comp, "desc");
    const descText = desc !== undefined && desc.value.kind === "string" ? desc.value.value : "";
    let text = `${componentPath(comp)} — ${descText}`;
    if (this.changed.has(comp)) text += ` (${spec.CHANGED_MARK[this.lang]})`;
    return heading(3, text);
  }

  // -------------------------------------------------- interfaces & existing code
  /** Connections where one end lies in the task or is an ancestor of it. */
  relations(): ResolvedRelation[] {
    return this.p.relations.filter((r) => this.scope.has(r.source) || this.scope.has(r.target));
  }

  /**
   * Components outside the task that it refers to via needs or communicates.
   *
   * Order: needs in source order first, then the other ends of connections.
   */
  externalTargets(): Component[] {
    const result: Component[] = [];
    const seen = new Set<Component>();
    const add = (c: Component): void => {
      if (!this.taskCompSet.has(c) && !seen.has(c)) {
        seen.add(c);
        result.push(c);
      }
    };
    const owners: (Task | Component)[] = [this.task, ...this.taskComps];
    for (const owner of owners) {
      for (const target of this.p.needs.get(owner) ?? []) {
        const comps = target.kind === "component" ? [target.component] : target.task.components;
        for (const c of comps) add(c);
      }
    }
    for (const r of this.relations()) {
      for (const end of [r.source, r.target]) {
        if (!this.scope.has(end)) add(end);
      }
    }
    return result;
  }

  interfaceTargets(): Component[] {
    return this.externalTargets().filter((c) => !c.existing);
  }

  existingTargets(): Component[] {
    return this.externalTargets().filter((c) => c.existing);
  }

  /** Fields of a component that is shown for information only (without done). */
  private referenceFields(comp: Component): FieldList {
    const fl = fieldList();
    fl.fields.push(...this.contextChain(comp));
    for (const kw of ["files", "logic"]) {
      const f = this.keywordField(comp, kw);
      if (f !== undefined) fl.fields.push(f);
    }
    fl.fields.push(...this.customFields(comp));
    fl.fields.push(...this.freeFields(comp));
    return fl;
  }

  private relationItem(r: ResolvedRelation): RelationItem {
    const rel = r.relation;
    const desc = prop(rel, "desc");
    const fields: Field[] = [];
    for (const name of ["context", "logic"]) {
      const p = prop(rel, name);
      if (p !== undefined) fields.push({ label: this.label(name), values: valueStrings(p.value, this.lang) });
    }
    for (const kw of spec.customKeywords(this.cfg)) {
      const p = prop(rel, kw.name);
      if (p !== undefined) fields.push({ label: kw.label, values: valueStrings(p.value, this.lang) });
    }
    for (const p of rel.properties) {
      if (!this.cfg.keywords.has(p.name)) fields.push({ label: p.name, values: valueStrings(p.value, this.lang) });
    }
    return {
      kind: "relation",
      source: componentPath(r.source),
      target: componentPath(r.target),
      via: viaText(rel),
      viaWord: spec.VIA_WORD[this.lang],
      desc: desc !== undefined && desc.value.kind === "string" ? desc.value.value : undefined,
      fields,
    };
  }

  /** All context values from the component up to the root (root first). */
  private contextChain(comp: Component): Field[] {
    const chain: Field[] = [];
    let node: Component | undefined = comp;
    while (node !== undefined) {
      const p = prop(node, "context");
      if (p !== undefined) {
        chain.push({
          label: this.label("context"),
          values: valueStrings(p.value, this.lang),
          origin: node === comp ? undefined : componentPath(node),
        });
      }
      node = node.parent;
    }
    const task = comp.task;
    const taskContext = task !== undefined && !task.implicit ? prop(task, "context") : undefined;
    if (task !== undefined && taskContext !== undefined) {
      chain.push({
        label: this.label("context"),
        values: valueStrings(taskContext.value, this.lang),
        origin: this.origin(`task:${task.name}`),
      });
    }
    return chain.reverse();
  }

  // -------------------------------------------------- main part
  blocks(): Block[] {
    const cfg = this.cfg;
    const lang = this.lang;
    const task = this.task;
    const out: Block[] = [];
    const titleName = task.implicit ? cfg.name : task.name;
    out.push(heading(1, `${cfg.sectionTitles.task}: ${titleName}`));
    const intro = cfg.sectionTexts.task;
    if (intro) out.push(paragraph(intro));
    const taskDesc = prop(task, "desc");
    if (taskDesc !== undefined && taskDesc.value.kind === "string") out.push(paragraph(taskDesc.value.value));
    const taskFiles = task.implicit ? undefined : prop(task, "files");
    if (taskFiles !== undefined) {
      out.push(fieldList([{ label: this.label("files"), values: valueStrings(taskFiles.value, lang), code: true }]));
    }

    // Constraints: all context values in the task, with origin
    const ctx = fieldList();
    const taskContext = task.implicit ? undefined : prop(task, "context");
    if (taskContext !== undefined) {
      for (const v of valueStrings(taskContext.value, lang)) {
        ctx.fields.push({ label: undefined, values: [v], origin: this.origin(`task:${task.name}`) });
      }
    }
    // Context of ancestors of adapted existing code that are not in the task themselves
    const ctxNodes: Component[] = [];
    for (const root of this.changedRoots) {
      const chain: Component[] = [];
      let node = root.parent;
      while (node !== undefined) {
        chain.push(node);
        node = node.parent;
      }
      for (const n of chain.reverse()) {
        if (!this.taskCompSet.has(n) && !ctxNodes.includes(n)) ctxNodes.push(n);
      }
    }
    for (const comp of [...ctxNodes, ...this.taskComps]) {
      const p = prop(comp, "context");
      if (p !== undefined) {
        for (const v of valueStrings(p.value, lang)) {
          ctx.fields.push({ label: undefined, values: [v], origin: componentPath(comp) });
        }
      }
    }
    if (ctx.fields.length > 0) {
      this.section("context", out);
      out.push(ctx);
    }

    // To implement
    this.section("implement", out);
    for (const comp of this.taskComps) {
      out.push(this.compHeading(comp));
      const fl = fieldList();
      for (const kw of spec.FIELD_ORDER) {
        const f = this.keywordField(comp, kw);
        if (f !== undefined) fl.fields.push(f);
      }
      fl.fields.push(...this.customFields(comp));
      fl.fields.push(...this.freeFields(comp));
      if (fl.fields.length > 0) out.push(fl);
    }

    // Interfaces (other tasks) and existing code
    const interfaces = this.interfaceTargets();
    const existing = this.existingTargets();
    const targets = [...interfaces, ...existing];
    for (const [key, comps] of [["interfaces", interfaces], ["existing", existing]] as const) {
      if (comps.length === 0) continue;
      this.section(key, out);
      for (const comp of comps) {
        out.push(this.compHeading(comp));
        const fl = this.referenceFields(comp);
        if (fl.fields.length > 0) out.push(fl);
      }
    }

    // Connections
    const relations = this.relations();
    if (relations.length > 0) {
      this.section("connections", out);
      for (const r of relations) out.push(this.relationItem(r));
    }

    // Glossary: only keywords with a hint that occur in this prompt
    const used = new Set<string>();
    for (const comp of [...this.taskComps, ...targets]) {
      for (const kw of cfg.keywords.values()) {
        if (this.p.effective(comp, kw.name) !== undefined) used.add(kw.name);
      }
    }
    for (const r of relations) for (const p of r.relation.properties) used.add(p.name);
    const glossary = fieldList(
      [...cfg.keywords.values()]
        .filter((kw) => kw.hint && used.has(kw.name))
        .map((kw) => ({ label: kw.label, values: [kw.hint] })),
    );
    if (glossary.fields.length > 0) {
      this.section("glossary", out);
      out.push(glossary);
    }

    // Rules: lines with placeholders for sections missing in this prompt are dropped
    const hasDone = this.taskComps.some((c) => prop(c, "done") !== undefined);
    let rules = stripChars(
      (cfg.sectionTexts.rules ?? "")
        .split("\n")
        .filter(
          (line) =>
            !(line.includes("{interfaces}") && interfaces.length === 0) &&
            !(line.includes("{existing}") && existing.length === 0) &&
            !(line.includes("{changed}") && this.changed.size === 0) &&
            !(line.includes("{done}") && !hasDone),
        )
        .join("\n"),
      "\n",
    );
    if (rules) {
      rules = rules
        .replaceAll("{implement}", cfg.sectionTitles.implement)
        .replaceAll("{interfaces}", cfg.sectionTitles.interfaces)
        .replaceAll("{existing}", cfg.sectionTitles.existing)
        .replaceAll("{changed}", spec.CHANGED_MARK[lang])
        .replaceAll("{done}", this.label("done"));
      this.section("rules", out);
      out.push(paragraph(rules));
    }
    return out;
  }

  metadata(): Metadata {
    const task = this.task;
    const modelProp = task.implicit ? undefined : prop(task, "model");
    let model: string | undefined = this.cfg.model;
    if (modelProp !== undefined) {
      const v = modelProp.value;
      model = v.kind === "string" ? v.value : v.kind === "path" ? v.parts.join(".") : scalar(v, this.lang);
    }
    const meta: [string, MetaValue][] = [["task", task.implicit ? this.cfg.name : task.name]];
    if (model) meta.push(["model", model]);
    const deps = task.implicit ? [] : (this.p.taskDeps.get(task.name) ?? []);
    if (deps.length > 0) meta.push(["depends_on", deps]);
    const ext = this.interfaceTargets().map(componentPath);
    if (ext.length > 0) meta.push(["needs", ext]);
    const buildsOn = this.existingTargets().map(componentPath);
    if (buildsOn.length > 0) meta.push(["builds_on", buildsOn]);
    if (this.changedRoots.length > 0) meta.push(["changes", this.changedRoots.map(componentPath)]);
    const conns = this.relations().map(
      (r) => `${componentPath(r.source)} -> ${componentPath(r.target)} via ${viaText(r.relation)}`,
    );
    if (conns.length > 0) meta.push(["connections", conns]);
    return meta;
  }
}

// ---------------------------------------------------------------- renderers

/** `json.dumps(value, ensure_ascii=False)` for a string. */
function jsonString(s: string): string {
  let out = '"';
  for (const ch of s) {
    const code = ch.codePointAt(0) as number;
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (ch === "\b") out += "\\b";
    else if (ch === "\f") out += "\\f";
    else if (code < 0x20) out += `\\u${code.toString(16).padStart(4, "0")}`;
    else out += ch;
  }
  return `${out}"`;
}

function yamlValue(value: MetaValue): string {
  if (typeof value === "string") return jsonString(value);
  return `[${value.map(jsonString).join(", ")}]`;
}

function finish(lines: string[]): string {
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return `${lines.join("\n")}\n`;
}

function nextIsRelation(blocks: readonly Block[], i: number): boolean {
  return i + 1 < blocks.length && blocks[i + 1]?.kind === "relation";
}

export function renderMd(meta: Metadata, blocks: readonly Block[], originWord: string): string {
  const lines: string[] = ["---"];
  for (const [k, v] of meta) lines.push(`${k}: ${yamlValue(v)}`);
  lines.push("---", "");

  const fmt = (value: string, code: boolean | undefined): string => (code ? `\`${value}\`` : value);

  const fieldLines = (f: Field, ind = ""): string[] => {
    const out: string[] = [];
    const origin = f.origin ? ` _(${originWord}: ${f.origin})_` : "";
    const prefix = f.label ? `${ind}- **${f.label}:**` : `${ind}-`;
    const first = f.values[0] ?? "";
    if (f.values.length === 1 && !first.includes("\n")) {
      out.push(`${prefix} ${fmt(first, f.code)}${origin}`);
    } else if (f.values.length === 1) {
      out.push(`${prefix}${origin}`);
      for (const ln of first.split("\n")) out.push(ln ? `${ind}  ${ln}` : "");
    } else {
      out.push(`${prefix}${origin}`);
      for (const v of f.values) {
        const [head = "", ...rest] = v.split("\n");
        out.push(`${ind}  - ${fmt(head, f.code)}`);
        for (const ln of rest) out.push(ln ? `${ind}    ${ln}` : "");
      }
    }
    return out;
  };

  blocks.forEach((b, i) => {
    switch (b.kind) {
      case "heading":
        lines.push(`${"#".repeat(b.level)} ${b.text}`, "");
        break;
      case "paragraph":
        lines.push(b.text, "");
        break;
      case "fields":
        for (const f of b.fields) lines.push(...fieldLines(f));
        lines.push("");
        break;
      case "relation": {
        const head = `- \`${b.source}\` → \`${b.target}\` ${b.viaWord} **${b.via}**`;
        if (b.desc) {
          const [first = "", ...rest] = b.desc.split("\n");
          lines.push(`${head}: ${first}`);
          for (const ln of rest) lines.push(ln ? `  ${ln}` : "");
        } else {
          lines.push(head);
        }
        for (const f of b.fields) lines.push(...fieldLines(f, "  "));
        if (!nextIsRelation(blocks, i)) lines.push("");
        break;
      }
    }
  });
  return finish(lines);
}

export function renderTxt(meta: Metadata, blocks: readonly Block[], originWord: string): string {
  const lines: string[] = [];

  const fieldLines = (f: Field, ind = ""): string[] => {
    const out: string[] = [];
    const origin = f.origin ? ` (${originWord}: ${f.origin})` : "";
    const prefix = f.label ? `${ind}- ${f.label}:` : `${ind}-`;
    const first = f.values[0] ?? "";
    if (f.values.length === 1 && !first.includes("\n")) {
      out.push(`${prefix} ${first}${origin}`);
    } else {
      out.push(`${prefix}${origin}`);
      for (const v of f.values) {
        v.split("\n").forEach((ln, i) => {
          const bullet = i === 0 && f.values.length > 1 ? "  * " : "    ";
          out.push(ln ? ind + bullet + ln : "");
        });
      }
    }
    return out;
  };

  for (const [k, v] of meta) lines.push(`${k}: ${typeof v === "string" ? v : v.join(", ")}`);
  lines.push("");
  blocks.forEach((b, i) => {
    switch (b.kind) {
      case "heading": {
        const width = codePointLength(b.text);
        if (b.level === 1) lines.push(pythonUpper(b.text), "=".repeat(width), "");
        else if (b.level === 2) lines.push(b.text, "-".repeat(width), "");
        else lines.push(b.text, "");
        break;
      }
      case "paragraph":
        lines.push(b.text, "");
        break;
      case "fields":
        for (const f of b.fields) lines.push(...fieldLines(f));
        lines.push("");
        break;
      case "relation": {
        const head = `- ${b.source} -> ${b.target} ${b.viaWord} ${b.via}`;
        if (b.desc) {
          const [first = "", ...rest] = b.desc.split("\n");
          lines.push(`${head}: ${first}`);
          for (const ln of rest) lines.push(ln ? `  ${ln}` : "");
        } else {
          lines.push(head);
        }
        for (const f of b.fields) lines.push(...fieldLines(f, "  "));
        if (!nextIsRelation(blocks, i)) lines.push("");
        break;
      }
    }
  });
  return finish(lines);
}

/** `str.upper()`; JavaScript and Python agree on full case mapping (ß -> SS). */
function pythonUpper(s: string): string {
  return s.toUpperCase();
}

// ---------------------------------------------------------------- entry point

/** Python: `re.sub(r"[^\w.-]+", "_", name).strip("._") or "prompt"`. */
export function safeFilename(name: string): string {
  const cleaned = stripChars(name.replace(/[^\p{L}\p{N}_.-]+/gu, "_"), "._");
  return cleaned || "prompt";
}

export interface OutputFile {
  readonly name: string;
  readonly content: string;
  /** Task the file belongs to (the spec name in the mode without tasks). */
  readonly task: string;
}

/** Returns the prompt files in output order. */
export function generate(program: Program): OutputFile[] {
  const cfg = program.config;
  const originWord = spec.ORIGIN_WORD[cfg.language];
  const render = cfg.output === "md" ? renderMd : renderTxt;
  return program.tasks.map((task, index) => {
    const builder = new PromptBuilder(program, task);
    const content = render(builder.metadata(), builder.blocks(), originWord);
    const taskName = task.implicit ? cfg.name : task.name;
    let base = safeFilename(taskName);
    if (cfg.numbering && !task.implicit) base = `${String(index + 1).padStart(2, "0")}-${base}`;
    return { name: `${base}.${cfg.output}`, content, task: taskName };
  });
}
