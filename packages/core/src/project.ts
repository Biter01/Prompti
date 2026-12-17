/**
 * Project files around a spec: writing the prompts, the manifest of generated files, and the
 * task status file that agents update.
 *
 * File access goes through `ProjectFs`, so the same logic runs in Node (CLI, MCP server) and in
 * the desktop app (Tauri file system).
 */
import type { Component } from "./ast.js";
import { componentPath, prop, walk } from "./ast.js";
import { valueStrings } from "./generator.js";
import type { Analysis } from "./analyze.js";
import { analyze } from "./analyze.js";
import type { Program } from "./validator.js";

// ---------------------------------------------------------------- paths

/** Minimal path helpers that work for POSIX and Windows paths alike. */
export function separatorOf(path: string): "/" | "\\" {
  return path.includes("\\") && !path.includes("/") ? "\\" : "/";
}

export function dirname(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (i < 0) return ".";
  if (i === 0) return path.slice(0, 1);
  return path.slice(0, i);
}

export function basename(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return path.slice(i + 1);
}

/** File name without the last extension: `shop.plang` -> `shop`. */
export function stem(path: string): string {
  const base = basename(path);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}

export function isAbsolute(path: string): boolean {
  return path.startsWith("/") || path.startsWith("\\") || /^[A-Za-z]:[\\/]/.test(path);
}

export function joinPath(dir: string, rel: string): string {
  if (isAbsolute(rel)) return rel;
  const sep = separatorOf(dir);
  const parts = rel.split(/[\\/]+/).filter((p) => p !== "" && p !== ".");
  let base = dir.replace(/[\\/]+$/, "");
  for (const part of parts) base = base === "" ? part : `${base}${sep}${part}`;
  return base || ".";
}

// ---------------------------------------------------------------- file system

export interface ProjectFs {
  /** Text of a file, or undefined when it does not exist. */
  readText(path: string): Promise<string | undefined>;
  /** Writes UTF-8 text exactly as given (no line ending conversion). */
  writeText(path: string, text: string): Promise<void>;
  /** Removes a file; a missing file is not an error. */
  remove(path: string): Promise<void>;
  /** Creates a directory and its parents. */
  mkdirp(path: string): Promise<void>;
}

// ---------------------------------------------------------------- building prompts

export const MANIFEST_NAME = ".promptlang-manifest.json";

export interface Manifest {
  readonly generator: "prompti";
  readonly version: 1;
  /** File name of the spec the prompts were generated from. */
  readonly spec: string;
  /** Generated files in output order. */
  readonly files: readonly string[];
}

export function parseManifest(text: string | undefined): Manifest | undefined {
  if (text === undefined) return undefined;
  try {
    const data = JSON.parse(text) as Partial<Manifest>;
    if (!Array.isArray(data.files)) return undefined;
    return {
      generator: "prompti",
      version: 1,
      spec: typeof data.spec === "string" ? data.spec : "",
      files: data.files.filter((f): f is string => typeof f === "string"),
    };
  } catch {
    return undefined;
  }
}

export function serializeManifest(manifest: Manifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/** A plain file name inside the output directory (never a path that could leave it). */
function isPlainFileName(name: string): boolean {
  return name !== "" && name !== "." && name !== ".." && !/[\\/:]/.test(name);
}

/** Output directory of a spec: the override, or `output_dir` relative to the spec file. */
export function outputDir(specPath: string, program: Program, override?: string): string {
  if (override !== undefined) return override;
  return joinPath(dirname(specPath), program.config.outputDir);
}

export interface BuildResult {
  readonly analysis: Analysis;
  /** Undefined when the spec has errors; nothing is written then. */
  readonly outDir: string | undefined;
  readonly written: readonly string[];
  /** Prompts from an earlier build that the spec no longer produces. */
  readonly deleted: readonly string[];
}

/** Analyzes a spec text without touching the disk. */
export function analyzeSpec(specPath: string, source: string): Analysis {
  return analyze(source, stem(specPath));
}

/**
 * Generates the prompts of a spec into its output directory, deletes prompts of an earlier
 * build that are no longer produced (only files listed in the manifest), and updates the
 * manifest. Nothing is written when the spec has errors.
 */
export async function buildPrompts(fs: ProjectFs, specPath: string, options: { outDir?: string } = {}): Promise<BuildResult> {
  const source = await fs.readText(specPath);
  if (source === undefined) throw new Error(`File not found: ${specPath}`);
  const analysis = analyzeSpec(specPath, source);
  if (analysis.program === undefined) return { analysis, outDir: undefined, written: [], deleted: [] };

  const outDir = outputDir(specPath, analysis.program, options.outDir);
  const manifestPath = joinPath(outDir, MANIFEST_NAME);
  const previous = parseManifest(await fs.readText(manifestPath));
  const names = analysis.files.map((f) => f.name);
  const stale = (previous?.files ?? []).filter((f) => isPlainFileName(f) && !names.includes(f));

  await fs.mkdirp(outDir);
  for (const name of stale) await fs.remove(joinPath(outDir, name));
  const written: string[] = [];
  for (const file of analysis.files) {
    const path = joinPath(outDir, file.name);
    await fs.writeText(path, file.content);
    written.push(path);
  }
  const manifest: Manifest = { generator: "prompti", version: 1, spec: basename(specPath), files: names };
  await fs.writeText(manifestPath, serializeManifest(manifest));
  return { analysis, outDir, written, deleted: stale.map((n) => joinPath(outDir, n)) };
}

// ---------------------------------------------------------------- task status

export const TASK_STATUSES = ["todo", "in_progress", "blocked", "done"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export interface TaskState {
  readonly status: TaskStatus;
  readonly note?: string;
  /** ISO time of the last report. */
  readonly updatedAt: string;
}

export interface ProjectState {
  readonly version: 1;
  readonly tasks: Readonly<Record<string, TaskState>>;
}

export const EMPTY_STATE: ProjectState = { version: 1, tasks: {} };

/** `shop.plang` -> `shop.plang.state.json`, next to the spec. */
export function statePath(specPath: string): string {
  return `${specPath}.state.json`;
}

export function parseState(text: string | undefined): ProjectState {
  if (text === undefined) return EMPTY_STATE;
  try {
    const data = JSON.parse(text) as { tasks?: Record<string, Partial<TaskState>> };
    const tasks: Record<string, TaskState> = {};
    for (const [name, s] of Object.entries(data.tasks ?? {})) {
      if (!TASK_STATUSES.includes(s.status as TaskStatus)) continue;
      tasks[name] = {
        status: s.status as TaskStatus,
        ...(typeof s.note === "string" ? { note: s.note } : {}),
        updatedAt: typeof s.updatedAt === "string" ? s.updatedAt : "",
      };
    }
    return { version: 1, tasks };
  } catch {
    return EMPTY_STATE;
  }
}

export function serializeState(state: ProjectState): string {
  const tasks = Object.fromEntries(Object.entries(state.tasks).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return `${JSON.stringify({ version: 1, tasks }, null, 2)}\n`;
}

export function withStatus(state: ProjectState, task: string, status: TaskStatus, note: string | undefined, now: Date): ProjectState {
  const entry: TaskState = { status, ...(note ? { note } : {}), updatedAt: now.toISOString() };
  return { version: 1, tasks: { ...state.tasks, [task]: entry } };
}

export async function readState(fs: ProjectFs, specPath: string): Promise<ProjectState> {
  return parseState(await fs.readText(statePath(specPath)));
}

export async function reportStatus(
  fs: ProjectFs, specPath: string, task: string, status: TaskStatus, note?: string, now = new Date(),
): Promise<ProjectState> {
  const next = withStatus(await readState(fs, specPath), task, status, note, now);
  await fs.writeText(statePath(specPath), serializeState(next));
  return next;
}

// ---------------------------------------------------------------- overviews for agents and the app

export interface TaskOverview {
  readonly name: string;
  /** File name of the prompt. */
  readonly file: string;
  readonly desc: string | undefined;
  readonly dependsOn: readonly string[];
  readonly components: readonly string[];
  readonly status: TaskStatus;
  readonly note: string | undefined;
  /** Not done yet, and every task it depends on is done. */
  readonly ready: boolean;
}

/** Tasks in output order with their status. */
export function taskOverview(program: Program, files: Analysis["files"], state: ProjectState): TaskOverview[] {
  const statusOf = (name: string): TaskStatus => state.tasks[name]?.status ?? "todo";
  return program.tasks.map((task, i) => {
    const name = task.implicit ? program.config.name : task.name;
    const dependsOn = task.implicit ? [] : (program.taskDeps.get(task.name) ?? []);
    const desc = prop(task, "desc");
    const status = statusOf(name);
    return {
      name,
      file: files[i]?.name ?? "",
      desc: desc?.value.kind === "string" ? desc.value.value : undefined,
      dependsOn,
      components: task.components.flatMap((c) => [...walk(c)].map(componentPath)),
      status,
      note: state.tasks[name]?.note,
      ready: status !== "done" && dependsOn.every((d) => statusOf(d) === "done"),
    };
  });
}

export interface ComponentField {
  readonly name: string;
  readonly label: string;
  readonly values: readonly string[];
  /** Where an inherited value comes from (component path or `task:<name>`). */
  readonly origin: string | undefined;
}

export interface ComponentInfo {
  readonly path: string;
  readonly task: string | undefined;
  readonly existing: boolean;
  readonly fields: readonly ComponentField[];
  readonly children: readonly string[];
  readonly connections: readonly string[];
}

/** Everything known about one component, including inherited fields. */
export function componentInfo(program: Program, path: string): ComponentInfo | undefined {
  const comp: Component | undefined = program.components.get(path);
  if (comp === undefined) return undefined;
  const cfg = program.config;
  const lang = cfg.language;
  const fields: ComponentField[] = [];
  for (const kw of cfg.keywords.values()) {
    const found = program.effective(comp, kw.name);
    if (found === undefined) continue;
    const [p, origin] = found;
    fields.push({ name: kw.name, label: kw.label, values: valueStrings(p.value, lang), origin: origin === path ? undefined : origin });
  }
  for (const p of comp.properties) {
    if (!cfg.keywords.has(p.name)) fields.push({ name: p.name, label: p.name, values: valueStrings(p.value, lang), origin: undefined });
  }
  const connections = program.relations
    .filter((r) => r.source === comp || r.target === comp)
    .map((r) => {
      const via = r.relation.via.kind === "string" ? r.relation.via.value : r.relation.via.parts.join(".");
      return `${componentPath(r.source)} -> ${componentPath(r.target)} via ${via}`;
    });
  return {
    path,
    task: comp.task === undefined ? undefined : comp.task.implicit ? cfg.name : comp.task.name,
    existing: comp.existing,
    fields,
    children: comp.children.map(componentPath),
    connections,
  };
}
