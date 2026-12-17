/**
 * The open project: one spec file in a folder.
 *
 * The spec text is the only state. Every change is written to disk right away; the analysis
 * (AST, diagnostics, prompts) is derived from the text. Changes made by others (an agent
 * reporting status, a text editor) are picked up through the folder watcher.
 */
import type { Analysis, BuildResult, ProjectState } from "@prompti/core";
import { analyzeSpec, basename, buildPrompts, dirname, EditError, EMPTY_STATE, joinPath, readState } from "@prompti/core";
import type { Layout } from "../blocks/state";
import type { Host } from "../host/host";
import { isValidSpecName, newSpecTemplate } from "./template";

export interface BuildSummary {
  readonly ok: boolean;
  readonly outDir: string | undefined;
  readonly written: readonly string[];
  readonly deleted: readonly string[];
  readonly at: Date;
}

export interface SessionState {
  readonly folder: string | undefined;
  /** `.plang` files in the folder. */
  readonly specs: readonly string[];
  readonly specPath: string | undefined;
  readonly source: string;
  readonly analysis: Analysis | undefined;
  readonly status: ProjectState;
  readonly lastBuild: BuildSummary | undefined;
  /** Message for the user about the last action that failed. */
  readonly message: string | undefined;
  /** Positions of the top-level blocks (`<spec>.layout.json`). */
  readonly layout: Layout;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

const INITIAL: SessionState = {
  folder: undefined,
  specs: [],
  specPath: undefined,
  source: "",
  analysis: undefined,
  status: EMPTY_STATE,
  lastBuild: undefined,
  message: undefined,
  layout: {},
  canUndo: false,
  canRedo: false,
};

/** `shop.plang` -> `shop.plang.layout.json`, next to the spec. */
export function layoutPath(specPath: string): string {
  return `${specPath}.layout.json`;
}

function parseLayout(text: string | undefined): Layout {
  if (text === undefined) return {};
  try {
    const data = JSON.parse(text) as { positions?: Record<string, { x?: unknown; y?: unknown }> };
    const out: Record<string, { x: number; y: number }> = {};
    for (const [id, p] of Object.entries(data.positions ?? {})) {
      if (typeof p.x === "number" && typeof p.y === "number") out[id] = { x: Math.round(p.x), y: Math.round(p.y) };
    }
    return out;
  } catch {
    return {};
  }
}

const HISTORY = 100;

export class Session {
  private current: SessionState = INITIAL;
  private readonly listeners = new Set<() => void>();
  private unwatch: (() => void) | undefined;
  private past: string[] = [];
  private future: string[] = [];

  constructor(readonly host: Host) {}

  get state(): SessionState {
    return this.current;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): SessionState => this.current;

  private set(patch: Partial<SessionState>): void {
    this.current = { ...this.current, ...patch };
    for (const l of this.listeners) l();
  }

  private fail(e: unknown): void {
    this.set({ message: e instanceof Error ? e.message : String(e) });
  }

  dismissMessage(): void {
    this.set({ message: undefined });
  }

  /** Shows a message to the user (e.g. why a block could not be placed). */
  notify(message: string): void {
    this.set({ message });
  }

  private history(): Pick<SessionState, "canUndo" | "canRedo"> {
    return { canUndo: this.past.length > 0, canRedo: this.future.length > 0 };
  }

  /** Lets the user pick a folder and opens it. */
  async pickFolder(): Promise<void> {
    try {
      const folder = await this.host.pickFolder();
      if (folder !== undefined) await this.openFolder(folder);
    } catch (e) {
      this.fail(e);
    }
  }

  /** Lets the user pick a `.plang` file and opens it, with its folder as the project folder. */
  async pickSpec(): Promise<void> {
    try {
      const spec = await this.host.pickSpec();
      if (spec !== undefined) await this.openFolder(dirname(spec), spec);
    } catch (e) {
      this.fail(e);
    }
  }

  /** Opens a folder and the given spec in it, or else its first spec (if it has one). */
  async openFolder(folder: string, spec?: string): Promise<void> {
    this.unwatch?.();
    this.unwatch = undefined;
    const specs = await this.host.listSpecs(folder);
    this.set({ ...INITIAL, folder, specs: spec !== undefined && !specs.includes(spec) ? [...specs, spec].sort() : specs });
    this.unwatch = await this.host.watch(folder, () => void this.refresh());
    const open = spec ?? specs[0];
    if (open !== undefined) await this.openSpec(open);
  }

  async openSpec(specPath: string): Promise<void> {
    const source = (await this.host.fs.readText(specPath)) ?? "";
    const status = await readState(this.host.fs, specPath);
    const layout = parseLayout(await this.host.fs.readText(layoutPath(specPath)));
    this.past = [];
    this.future = [];
    this.set({ specPath, source, analysis: analyzeSpec(specPath, source), status, layout, lastBuild: undefined, message: undefined, ...this.history() });
  }

  /** Creates `<folder>/<name>.plang` from the template and opens it. */
  async createSpec(name: string): Promise<void> {
    const folder = this.current.folder;
    if (folder === undefined) return this.fail(new Error("Open a project folder first."));
    if (!isValidSpecName(name)) return this.fail(new Error(`'${name}' is not a valid file name.`));
    const path = joinPath(folder, `${name}.plang`);
    if ((await this.host.fs.readText(path)) !== undefined) return this.fail(new Error(`${basename(path)} already exists.`));
    await this.host.fs.writeText(path, newSpecTemplate(name));
    this.set({ specs: await this.host.listSpecs(folder) });
    await this.openSpec(path);
  }

  /**
   * Applies an edit operation (a function from old to new text) and saves the result.
   * Edit errors are shown to the user; the file stays unchanged then.
   */
  async edit(operation: (source: string) => string): Promise<boolean> {
    const specPath = this.current.specPath;
    if (specPath === undefined) return false;
    let next: string;
    try {
      next = operation(this.current.source);
    } catch (e) {
      if (e instanceof EditError) {
        this.fail(e);
        return false;
      }
      throw e;
    }
    if (next === this.current.source) return true;
    this.past = [...this.past.slice(-HISTORY + 1), this.current.source];
    this.future = [];
    return this.write(next);
  }

  private async write(next: string): Promise<boolean> {
    const specPath = this.current.specPath;
    if (specPath === undefined) return false;
    this.set({ source: next, analysis: analyzeSpec(specPath, next), message: undefined, ...this.history() });
    try {
      await this.host.fs.writeText(specPath, next);
    } catch (e) {
      this.fail(e);
      return false;
    }
    return true;
  }

  async undo(): Promise<void> {
    const previous = this.past.pop();
    if (previous === undefined) return;
    this.future.push(this.current.source);
    await this.write(previous);
  }

  async redo(): Promise<void> {
    const next = this.future.pop();
    if (next === undefined) return;
    this.past.push(this.current.source);
    await this.write(next);
  }

  /** Stores the positions of the top-level blocks next to the spec. */
  async saveLayout(layout: Layout): Promise<void> {
    const specPath = this.current.specPath;
    if (specPath === undefined) return;
    this.set({ layout });
    const positions = Object.fromEntries(Object.entries(layout).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    try {
      await this.host.fs.writeText(layoutPath(specPath), `${JSON.stringify({ version: 1, positions }, null, 2)}\n`);
    } catch (e) {
      this.fail(e);
    }
  }

  /** Writes the prompts into the output directory (the Play button). */
  async play(): Promise<BuildSummary | undefined> {
    const specPath = this.current.specPath;
    if (specPath === undefined) return undefined;
    try {
      const result: BuildResult = await buildPrompts(this.host.fs, specPath);
      const summary: BuildSummary = {
        ok: result.analysis.ok,
        outDir: result.outDir,
        written: result.written,
        deleted: result.deleted,
        at: new Date(),
      };
      this.set({ lastBuild: summary, analysis: result.analysis });
      return summary;
    } catch (e) {
      this.fail(e);
      return undefined;
    }
  }

  /** Re-reads the spec, the status file and the list of specs after a change on disk. */
  async refresh(): Promise<void> {
    const { folder, specPath } = this.current;
    if (folder === undefined) return;
    try {
      const specs = await this.host.listSpecs(folder);
      if (specPath === undefined) {
        this.set({ specs });
        return;
      }
      const source = (await this.host.fs.readText(specPath)) ?? "";
      const status = await readState(this.host.fs, specPath);
      const patch: Partial<SessionState> = { specs, status };
      if (source !== this.current.source) {
        // changed by someone else: the history no longer fits the text
        this.past = [];
        this.future = [];
        Object.assign(patch, { source, analysis: analyzeSpec(specPath, source), ...this.history() });
      }
      this.set(patch);
    } catch (e) {
      this.fail(e);
    }
  }

  close(): void {
    this.unwatch?.();
    this.unwatch = undefined;
  }
}
