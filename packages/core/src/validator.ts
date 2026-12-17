/**
 * Validator: checks the meaning of the AST and builds a `Program` from it.
 *
 * All problems are collected (validation does not stop at the first error), so that a spec
 * can be fixed in one pass.
 */
import type {
  Component, Document, KeywordDecl, PathValue, Property, Relation, SectionDecl, Settings, Task, Value,
} from "./ast.js";
import { componentPath, dotted, linkParents, prop, viaText, walk, walkTask } from "./ast.js";
import type { Diagnostic, Position, Span } from "./diagnostics.js";
import { getCloseMatches } from "./difflib.js";
import * as spec from "./spec.js";
import { isBlank } from "./text.js";
import type { Config, KeywordDef, Language, SectionName, SettingsValues, ValueKind } from "./spec.js";

/** Target of a `needs` reference. */
export type Resolved =
  | { readonly kind: "component"; readonly component: Component }
  | { readonly kind: "task"; readonly task: Task };

/** A communicates statement with resolved end points. */
export interface ResolvedRelation {
  readonly relation: Relation;
  readonly source: Component;
  readonly target: Component;
}

export class Program {
  /** Tasks in output order (sorted by needs). */
  tasks: Task[];
  readonly needs = new Map<Task | Component, Resolved[]>();
  /** Task name -> names of tasks it depends on. */
  readonly taskDeps = new Map<string, string[]>();
  /** Task name -> existing components it may change. */
  readonly changes = new Map<string, Component[]>();
  /** In source order. */
  readonly relations: ResolvedRelation[] = [];

  constructor(
    readonly doc: Document,
    readonly config: Config,
    tasks: Task[],
    /** Path -> component. */
    readonly components: Map<string, Component>,
    readonly taskByName: Map<string, Task>,
  ) {
    this.tasks = tasks;
  }

  /**
   * Value of a keyword for a component, with its origin.
   *
   * Inherited keywords are looked up upwards: component, parents, …, finally the properties
   * of the task. The origin is the component path or `task:<name>`.
   */
  effective(comp: Component, keyword: string): [Property, string] | undefined {
    const kw = this.config.keywords.get(keyword);
    const own = prop(comp, keyword);
    if (own !== undefined) return [own, componentPath(comp)];
    if (kw === undefined || !kw.inherit) return undefined;
    let node = comp.parent;
    while (node !== undefined) {
      const p = prop(node, keyword);
      if (p !== undefined) return [p, componentPath(node)];
      node = node.parent;
    }
    if (comp.task !== undefined && !comp.task.implicit) {
      const p = prop(comp.task, keyword);
      if (p !== undefined) return [p, `task:${comp.task.name}`];
    }
    return undefined;
  }
}

function listItems(v: Value): readonly Value[] {
  return v.kind === "list" ? v.items : [v];
}

class Validator {
  readonly diags: Diagnostic[] = [];
  private configName = "";

  constructor(private readonly doc: Document, private readonly defaultName: string) {}

  // -------------------------------------------------- messages
  private error(message: string, pos: Position | undefined, span?: Span): void {
    this.diags.push(span ? { level: "error", message, pos, span } : { level: "error", message, pos });
  }

  private warn(message: string, pos: Position | undefined, span?: Span): void {
    this.diags.push(span ? { level: "warning", message, pos, span } : { level: "warning", message, pos });
  }

  private suggest(name: string, candidates: Iterable<string>): string {
    const match = getCloseMatches(name, [...candidates].sort(), 1, 0.6);
    return match.length > 0 ? ` Did you mean '${match[0]}'?` : "";
  }

  // -------------------------------------------------- entry point
  run(): [Program | undefined, Diagnostic[]] {
    const doc = this.doc;
    const config = this.buildConfig(doc.settings);
    const tasks = this.collectTasks();

    const components = new Map<string, Component>();
    const taskByName = new Map<string, Task>();
    this.checkNames(tasks, components, taskByName);

    const program = new Program(doc, config, tasks, components, taskByName);

    for (const task of tasks) {
      this.checkTaskProps(task, config);
      for (const comp of walkTask(task)) this.checkComponent(comp, config, program);
    }
    for (const block of doc.existing) {
      for (const comp of walk(block)) this.checkComponent(comp, config, program);
    }

    this.resolveNeeds(program);
    this.resolveChanges(program);
    this.resolveRelations(program, config);
    this.checkUnusedExisting(program);
    this.checkUnusedKeywords(config, tasks);
    const order = this.orderTasks(program);
    if (order !== undefined) program.tasks = order;

    this.diags.sort((x, y) => {
      const [xl, xc] = x.pos ? [x.pos.line, x.pos.col] : [0, 0];
      const [yl, yc] = y.pos ? [y.pos.line, y.pos.col] : [0, 0];
      return xl - yl || xc - yc || (x.message < y.message ? -1 : x.message > y.message ? 1 : 0);
    });
    const hasErrors = this.diags.some((d) => d.level === "error");
    return [hasErrors ? undefined : program, this.diags];
  }

  // -------------------------------------------------- mode & tasks
  private collectTasks(): Task[] {
    const doc = this.doc;
    if (doc.tasks.length > 0 && doc.components.length > 0) {
      this.error(
        "Mixed mode: either all components are inside task blocks or none are " +
          `(first task in line ${doc.firstTaskPos?.line})`,
        doc.firstComponentPos,
      );
    }
    if (doc.tasks.length === 0 && doc.components.length === 0) {
      if (doc.existing.length > 0) {
        this.error(
          "The file only contains existing code (existing). A task or a component " +
            "to generate a prompt from is missing",
          undefined,
        );
      } else {
        this.error("The file contains no components", undefined);
      }
    }
    for (const task of doc.tasks) {
      if (task.components.length === 0 && prop(task, "changes") === undefined) {
        this.error(`Task '${task.name}' contains no component`, task.pos, task.nameSpan);
      }
    }
    if (doc.tasks.length > 0) return [...doc.tasks];
    // Mode without tasks: the whole file is a single prompt
    const implicit: Task = {
      kind: "task", name: this.configName, properties: [], components: [...doc.components],
      pos: { line: 1, col: 1 }, nameSpan: { start: 0, end: 0 }, span: { start: 0, end: 0 },
      bodySpan: { start: 0, end: 0 }, implicit: true,
    };
    for (const comp of doc.components) for (const c of walk(comp)) c.task = implicit;
    return [implicit];
  }

  // -------------------------------------------------- settings
  private checkValue(p: Property, kind: ValueKind, allowed?: readonly string[]): string | boolean | undefined {
    const v = p.value;
    if (kind === "string" && v.kind === "string") return v.value;
    if (kind === "bool" && v.kind === "bool") return v.value;
    if (kind === "ident" && v.kind === "path" && v.parts.length === 1) {
      const word = v.parts[0] as string;
      if (allowed && !allowed.includes(word)) {
        this.error(
          `Invalid value '${word}' for '${p.name}', allowed: ${allowed.join(", ")}`,
          v.pos, v.span,
        );
        return undefined;
      }
      return word;
    }
    if (kind === "string_or_ident") {
      if (v.kind === "string") return v.value;
      if (v.kind === "path" && v.parts.length === 1) return v.parts[0];
    }
    const expected = {
      string: 'a string ("...")',
      bool: "true or false",
      ident: `one of: ${(allowed ?? []).join(", ")}`,
      string_or_ident: "a name or a string",
    }[kind];
    this.error(`'${p.name}' expects ${expected}`, v.pos, v.span);
    return undefined;
  }

  private dupProps(props: readonly Property[], where: string): void {
    const seen = new Map<string, Property>();
    for (const p of props) {
      const first = seen.get(p.name);
      if (first !== undefined) {
        this.error(
          `Property '${p.name}' appears twice in ${where} (first in line ${first.pos.line})`,
          p.pos, p.nameSpan,
        );
      } else {
        seen.set(p.name, p);
      }
    }
  }

  private buildConfig(settings: Settings | undefined): Config {
    const values: SettingsValues = { ...spec.SETTINGS_DEFAULTS };
    let keywordDecls: KeywordDecl[] = [];
    let sectionDecls: SectionDecl[] = [];
    if (settings !== undefined) {
      this.dupProps(settings.properties, "settings");
      for (const p of settings.properties) {
        const schema = spec.SETTINGS_SCHEMA[p.name];
        if (schema === undefined) {
          this.error(
            `Unknown setting '${p.name}'.` + this.suggest(p.name, spec.SETTINGS_NAMES),
            p.pos, p.nameSpan,
          );
          continue;
        }
        const [kind, allowed] = schema;
        const val = this.checkValue(p, kind, allowed);
        if (val !== undefined) (values as unknown as Record<string, unknown>)[p.name] = val;
      }
      keywordDecls = settings.keywords;
      sectionDecls = settings.sections;
    }

    const lang: Language = values.output_language;
    this.configName = values.name ?? this.defaultName;

    // Keywords: built-in ones first, then custom ones in declaration order
    const keywords = new Map<string, KeywordDef>();
    for (const [name, inherit, required] of spec.BUILTIN_KEYWORDS) {
      keywords.set(name, {
        name, label: spec.BUILTIN_LABELS[lang][name] as string, inherit, required, hint: "",
        builtin: true, declPos: undefined,
      });
    }
    const seenDecl = new Map<string, KeywordDecl>();
    for (const decl of keywordDecls) {
      const first = seenDecl.get(decl.name);
      if (first !== undefined) {
        this.error(
          `Keyword '${decl.name}' is declared twice (first in line ${first.pos.line})`, decl.pos,
        );
        continue;
      }
      seenDecl.set(decl.name, decl);
      if (decl.name in spec.SETTINGS_SCHEMA) {
        this.error(`'${decl.name}' is a setting and cannot be declared as a keyword`, decl.pos);
        continue;
      }
      this.dupProps(decl.properties, `keyword ${decl.name}`);
      const builtin = spec.BUILTIN_KEYWORD_NAMES.has(decl.name);
      let kw: KeywordDef;
      if (builtin) {
        kw = keywords.get(decl.name) as KeywordDef;
        kw.declPos = decl.pos;
      } else {
        kw = {
          name: decl.name, label: decl.name, inherit: false, required: false, hint: "",
          builtin: false, declPos: decl.pos,
        };
        keywords.set(decl.name, kw);
      }
      for (const p of decl.properties) {
        const propKind = spec.KEYWORD_DECL_PROPS[p.name];
        if (propKind === undefined) {
          this.error(
            `Unknown entry '${p.name}' in keyword ${decl.name}, allowed: ` +
              Object.keys(spec.KEYWORD_DECL_PROPS).join(", "),
            p.pos, p.nameSpan,
          );
          continue;
        }
        if (builtin && !spec.BUILTIN_OVERRIDABLE.includes(p.name)) {
          this.error(
            `For the built-in keyword '${decl.name}' only ` + spec.BUILTIN_OVERRIDABLE.join(" and ") +
              ` may be changed, not '${p.name}'`,
            p.pos, p.nameSpan,
          );
          continue;
        }
        const val = this.checkValue(p, propKind);
        if (val !== undefined) (kw as unknown as Record<string, unknown>)[p.name] = val;
      }
    }

    const titles = { ...spec.SECTION_TITLES[lang] };
    const texts = Object.fromEntries(spec.SECTION_ORDER.map((s) => [s, ""])) as Record<SectionName, string>;
    texts.rules = spec.RULES_TEXT[lang];
    const seenSec = new Set<string>();
    for (const decl of sectionDecls) {
      if (!(spec.SECTION_ORDER as readonly string[]).includes(decl.name)) {
        this.error(
          `Unknown section '${decl.name}', allowed: ${spec.SECTION_ORDER.join(", ")}.` +
            this.suggest(decl.name, spec.SECTION_ORDER),
          decl.pos,
        );
        continue;
      }
      if (seenSec.has(decl.name)) {
        this.error(`Section '${decl.name}' is declared twice`, decl.pos);
        continue;
      }
      seenSec.add(decl.name);
      const name = decl.name as SectionName;
      this.dupProps(decl.properties, `section ${decl.name}`);
      for (const p of decl.properties) {
        if (!(p.name in spec.SECTION_DECL_PROPS)) {
          this.error(
            `Unknown entry '${p.name}' in section ${decl.name}, allowed: title, text`, p.pos, p.nameSpan,
          );
          continue;
        }
        const val = this.checkValue(p, "string");
        if (val === undefined) continue;
        if (p.name === "title") titles[name] = val as string;
        else texts[name] = val as string;
      }
    }

    return {
      name: this.configName,
      model: values.model,
      output: values.output,
      outputDir: values.output_dir,
      language: lang,
      strict: values.strict,
      numbering: values.numbering,
      keywords,
      sectionTitles: titles,
      sectionTexts: texts,
    };
  }

  // -------------------------------------------------- names & paths
  private checkNames(tasks: Task[], components: Map<string, Component>, taskByName: Map<string, Task>): void {
    for (const task of tasks) {
      if (task.implicit) continue;
      const first = taskByName.get(task.name);
      if (first !== undefined) {
        this.error(
          `Task '${task.name}' is defined twice (first in line ${first.pos.line})`, task.pos, task.nameSpan,
        );
      } else {
        taskByName.set(task.name, task);
      }
    }

    const register = (comp: Component): void => {
      const path = componentPath(comp);
      const other = components.get(path);
      if (other !== undefined) {
        this.error(
          `Component '${path}' is defined twice (first in line ${other.pos.line})`, comp.pos, comp.nameSpan,
        );
      } else {
        components.set(path, comp);
      }
      for (const child of comp.children) register(child);
    };

    for (const task of tasks) for (const comp of task.components) register(comp);
    for (const block of this.doc.existing) register(block);

    for (const [name, task] of taskByName) {
      const comp = components.get(name);
      if (comp !== undefined) {
        this.error(
          `Task '${name}' has the same name as the component in line ${comp.pos.line}; ` +
            "needs references would be ambiguous",
          task.pos, task.nameSpan,
        );
      }
    }
  }

  // -------------------------------------------------- properties
  private checkKeywordValue(p: Property, kwName: string): void {
    const v = p.value;
    if (kwName === "desc") {
      if (v.kind !== "string") this.error("'desc' must be a string", v.pos, v.span);
      else if (isBlank(v.value)) this.error("'desc' must not be empty", v.pos, v.span);
    } else if (["context", "logic", "done", "files"].includes(kwName)) {
      const ok = v.kind === "string" || (v.kind === "list" && v.items.every((i) => i.kind === "string"));
      if (!ok) this.error(`'${kwName}' must be a string or a list of strings`, v.pos, v.span);
    } else if (kwName === "needs") {
      const items = listItems(v);
      if (items.length === 0) this.error("'needs' must not be empty", v.pos, v.span);
      for (const item of items) {
        if (item.kind !== "path") {
          this.error(
            "'needs' expects component paths or task names without quotes, " +
              "e.g. needs: Backend.restapi",
            item.pos, item.span,
          );
        }
      }
    }
  }

  private checkFreeProperty(p: Property, config: Config): void {
    const known = [...config.keywords.keys()];
    if (config.strict) {
      this.error(
        `'${p.name}' is not declared (strict: true). Declare it in settings ` +
          "as a keyword." + this.suggest(p.name, known),
        p.pos, p.nameSpan,
      );
      return;
    }
    const lower = new Map(known.map((k) => [k.toLowerCase(), k]));
    const sameIgnoringCase = lower.get(p.name.toLowerCase());
    if (sameIgnoringCase !== undefined) {
      this.warn(
        `'${p.name}' differs from keyword '${sameIgnoringCase}' only in upper/lower case`,
        p.pos, p.nameSpan,
      );
      return;
    }
    const match = getCloseMatches(p.name, known, 1, 0.75);
    if (match.length > 0) {
      this.warn(
        `'${p.name}' is not a keyword and is passed through as a free property. ` +
          `Typo for '${match[0]}'?`,
        p.pos, p.nameSpan,
      );
    }
  }

  private checkTaskProps(task: Task, config: Config): void {
    if (task.implicit) return;
    this.dupProps(task.properties, `task ${task.name}`);
    const allowed = [
      ...new Set([
        ...spec.TASK_OVERRIDES, ...spec.TASK_KEYWORDS, ...spec.TASK_ONLY,
        ...[...config.keywords.values()].filter((k) => k.inherit).map((k) => k.name),
      ]),
    ].sort();
    for (const p of task.properties) {
      if (spec.TASK_OVERRIDES.includes(p.name)) {
        this.checkValue(p, (spec.SETTINGS_SCHEMA[p.name] as readonly [ValueKind, unknown])[0]);
      } else if (p.name === "changes") {
        this.checkPathList(p, "changes: Auth.Session");
      } else if (config.keywords.has(p.name) && allowed.includes(p.name)) {
        this.checkKeywordValue(p, p.name);
      } else {
        this.error(
          `'${p.name}' is not allowed in a task. Allowed are: ${allowed.join(", ")}`, p.pos, p.nameSpan,
        );
      }
    }
  }

  private checkPathList(p: Property, example: string): void {
    const items = listItems(p.value);
    if (items.length === 0) this.error(`'${p.name}' must not be empty`, p.value.pos, p.value.span);
    for (const item of items) {
      if (item.kind !== "path") {
        this.error(
          `'${p.name}' expects component paths without quotes, e.g. ${example}`, item.pos, item.span,
        );
      }
    }
  }

  private checkComponent(comp: Component, config: Config, program: Program): void {
    const path = componentPath(comp);
    this.dupProps(comp.properties, `component ${path}`);
    const done = prop(comp, "done");
    if (comp.existing && done !== undefined) {
      this.error(
        `'done' is not allowed in the existing component '${path}': existing code is already done`,
        done.pos, done.nameSpan,
      );
    }
    if (prop(comp, "desc") === undefined) {
      this.error(`Component '${path}' has no 'desc' (required)`, comp.pos, comp.nameSpan);
    }
    for (const p of comp.properties) {
      if (p.name in spec.SETTINGS_SCHEMA) {
        this.error(
          `'${p.name}' is a setting and belongs in settings` +
            (spec.TASK_OVERRIDES.includes(p.name) ? " or in the task" : ""),
          p.pos, p.nameSpan,
        );
      } else if (config.keywords.has(p.name)) {
        this.checkKeywordValue(p, p.name);
      } else {
        this.checkFreeProperty(p, config);
      }
    }
    for (const kw of spec.customKeywords(config)) {
      if (kw.required && program.effective(comp, kw.name) === undefined) {
        const how = kw.inherit ? " (not even inherited)" : "";
        this.error(
          `Component '${path}' is missing the required keyword '${kw.name}'${how}`, comp.pos, comp.nameSpan,
        );
      }
    }
  }

  // -------------------------------------------------- needs
  private resolveNeeds(program: Program): void {
    const candidates = new Set([...program.components.keys(), ...program.taskByName.keys()]);

    const resolve = (owner: Task | Component, task: Task | undefined): void => {
      const p = prop(owner, "needs");
      if (p === undefined) return;
      const targets: Resolved[] = [];
      const seen = new Set<string>();
      for (const item of listItems(p.value)) {
        if (item.kind !== "path") continue; // already reported
        const name = dotted(item);
        if (seen.has(name)) {
          this.warn(`'${name}' appears twice in needs`, item.pos, item.span);
          continue;
        }
        seen.add(name);
        let dep: Task | undefined;
        const target = program.components.get(name);
        const targetTask = program.taskByName.get(name);
        if (target !== undefined) {
          if (target === owner) {
            this.error(`'${name}' cannot depend on itself`, item.pos, item.span);
            continue;
          }
          if (task === undefined && !target.existing) {
            this.error(
              `Existing component '${componentPath(owner as Component)}' cannot depend on '${name}', ` +
                "which has not been built yet",
              item.pos, item.span,
            );
            continue;
          }
          targets.push({ kind: "component", component: target });
          dep = target.task;
        } else if (targetTask !== undefined && task === undefined) {
          this.error(
            `Existing component '${componentPath(owner as Component)}' cannot depend on task '${name}'`,
            item.pos, item.span,
          );
          continue;
        } else if (targetTask !== undefined) {
          dep = targetTask;
          if (dep === task) {
            this.error(`Task '${name}' cannot depend on itself`, item.pos, item.span);
            continue;
          }
          targets.push({ kind: "task", task: dep });
        } else {
          this.error(`needs: '${name}' does not exist.` + this.suggest(name, candidates), item.pos, item.span);
          continue;
        }
        if (task !== undefined && dep !== undefined && dep !== task && !task.implicit) {
          const deps = program.taskDeps.get(task.name) ?? [];
          program.taskDeps.set(task.name, deps);
          if (!deps.includes(dep.name)) deps.push(dep.name);
        }
      }
      program.needs.set(owner, targets);
    };

    for (const task of program.tasks) {
      if (!task.implicit) resolve(task, task);
      for (const comp of walkTask(task)) resolve(comp, task);
    }
    for (const block of this.doc.existing) for (const comp of walk(block)) resolve(comp, undefined);
  }

  // -------------------------------------------------- existing code & connections
  private existingPaths(program: Program): string[] {
    return [...program.components].filter(([, c]) => c.existing).map(([p]) => p);
  }

  private resolveChanges(program: Program): void {
    for (const task of program.tasks) {
      const p = task.implicit ? undefined : prop(task, "changes");
      if (p === undefined) continue;
      const found: Component[] = [];
      for (const item of listItems(p.value)) {
        if (item.kind !== "path") continue; // already reported
        const name = dotted(item);
        const comp = program.components.get(name);
        if (comp === undefined) {
          this.error(
            `changes: '${name}' does not exist.` + this.suggest(name, this.existingPaths(program)),
            item.pos, item.span,
          );
        } else if (!comp.existing) {
          this.error(
            `changes: '${name}' is not existing code. changes only refers to ` +
              "components from existing blocks",
            item.pos, item.span,
          );
        } else if (found.includes(comp)) {
          this.warn(`'${name}' appears twice in changes`, item.pos, item.span);
        } else {
          found.push(comp);
        }
      }
      program.changes.set(task.name, found);
    }
  }

  private resolveRelations(program: Program, config: Config): void {
    const candidates = [...program.components.keys()];
    const seen = new Map<string, Relation>();

    const endpoint = (path: PathValue): Component | undefined => {
      const name = dotted(path);
      const comp = program.components.get(name);
      if (comp !== undefined) return comp;
      if (program.taskByName.has(name)) {
        this.error(
          `communicates: '${name}' is a task. communicates connects components`, path.pos, path.span,
        );
      } else {
        this.error(
          `communicates: '${name}' does not exist.` + this.suggest(name, candidates), path.pos, path.span,
        );
      }
      return undefined;
    };

    for (const rel of this.doc.relations) {
      const where = `communicates ${dotted(rel.source)} -> ${dotted(rel.target)}`;
      this.dupProps(rel.properties, where);
      for (const p of rel.properties) {
        if (p.name in spec.SETTINGS_SCHEMA) {
          this.error(`'${p.name}' is a setting and belongs in settings`, p.pos, p.nameSpan);
        } else if (spec.RELATION_FORBIDDEN.includes(p.name)) {
          this.error(`'${p.name}' is not allowed in communicates`, p.pos, p.nameSpan);
        } else if (config.keywords.has(p.name)) {
          this.checkKeywordValue(p, p.name);
        } else {
          this.checkFreeProperty(p, config);
        }
      }
      const via = viaText(rel);
      if (isBlank(via)) {
        this.error("The kind of connection after 'via' must not be empty", rel.via.pos, rel.via.span);
      }
      const src = endpoint(rel.source);
      const tgt = endpoint(rel.target);
      if (src === undefined || tgt === undefined) continue;
      const srcPath = componentPath(src);
      const tgtPath = componentPath(tgt);
      if (src === tgt) {
        this.error(`'${srcPath}' cannot communicate with itself`, rel.target.pos, rel.target.span);
        continue;
      }
      const key = JSON.stringify([srcPath, tgtPath, via]);
      const first = seen.get(key);
      if (first !== undefined) {
        this.error(
          `Connection ${srcPath} -> ${tgtPath} via ${via} appears twice (first in line ${first.pos.line})`,
          rel.pos,
        );
        continue;
      }
      seen.set(key, rel);
      program.relations.push({ relation: rel, source: src, target: tgt });
    }
  }

  private checkUnusedExisting(program: Program): void {
    const used = new Set<Component>();
    for (const targets of program.needs.values()) {
      for (const t of targets) if (t.kind === "component") used.add(t.component);
    }
    for (const comps of program.changes.values()) for (const c of comps) used.add(c);
    for (const r of program.relations) {
      used.add(r.source);
      used.add(r.target);
    }
    for (const block of this.doc.existing) {
      if (![...walk(block)].some((c) => used.has(c))) {
        this.warn(
          `Existing component '${block.name}' is not used anywhere (neither needs, changes ` +
            "nor communicates) and appears in no prompt",
          block.pos, block.nameSpan,
        );
      }
    }
  }

  /** Topological sort; ties keep the source order. */
  private orderTasks(program: Program): Task[] | undefined {
    const tasks = program.tasks;
    if (tasks.length <= 1 || (tasks[0] as Task).implicit) return tasks;
    const index = new Set(tasks.map((t) => t.name));
    const deps = new Map(
      tasks.map((t) => [t.name, (program.taskDeps.get(t.name) ?? []).filter((d) => index.has(d))]),
    );

    // Find cycles (for an understandable message)
    const state = new Map<string, number>();
    const stack: string[] = [];
    const reported = new Set<string>();

    const dfs = (name: string): void => {
      state.set(name, 1);
      stack.push(name);
      for (const d of deps.get(name) ?? []) {
        if (state.get(d) === 1) {
          const cycle = [...stack.slice(stack.indexOf(d)), d];
          const key = [...new Set(cycle)].sort().join("\u0000");
          if (!reported.has(key)) {
            reported.add(key);
            const t = program.taskByName.get(d) as Task;
            this.error("Cyclic dependency between tasks: " + cycle.join(" → "), t.pos, t.nameSpan);
          }
        } else if (state.get(d) === undefined) {
          dfs(d);
        }
      }
      stack.pop();
      state.set(name, 2);
    };

    for (const t of tasks) if (!state.has(t.name)) dfs(t.name);
    if (reported.size > 0) return undefined;

    const done = new Set<string>();
    const order: Task[] = [];
    while (order.length < tasks.length) {
      for (const t of tasks) {
        // first ready task in source order
        if (!done.has(t.name) && (deps.get(t.name) ?? []).every((d) => done.has(d))) {
          order.push(t);
          done.add(t.name);
          break;
        }
      }
    }
    return order;
  }

  // -------------------------------------------------- unused keywords
  private checkUnusedKeywords(config: Config, tasks: Task[]): void {
    const used = new Set<string>();
    for (const task of tasks) {
      for (const p of task.properties) used.add(p.name);
      for (const comp of walkTask(task)) for (const p of comp.properties) used.add(p.name);
    }
    for (const block of this.doc.existing) {
      for (const comp of walk(block)) for (const p of comp.properties) used.add(p.name);
    }
    for (const rel of this.doc.relations) for (const p of rel.properties) used.add(p.name);
    for (const kw of spec.customKeywords(config)) {
      if (!used.has(kw.name)) {
        this.error(`Keyword '${kw.name}' is declared but never used`, kw.declPos);
      }
    }
  }
}



/** Validates a parsed document. Returns the program, or `undefined` if there are errors. */
export function validate(doc: Document, defaultName = "prompt"): [Program | undefined, Diagnostic[]] {
  linkParents(doc);
  return new Validator(doc, defaultName).run();
}
