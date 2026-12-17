import type { ProjectFs } from "@prompti/core";
import { dirname } from "@prompti/core";
import type { Host } from "./host";

/**
 * Host that keeps files in memory. Used for tests and when the app runs in a plain browser
 * (`pnpm dev` without Tauri), so the UI can be developed and tried without the desktop shell.
 */
export class MemoryHost implements Host {
  readonly kind = "memory" as const;
  readonly files = new Map<string, string>();
  private readonly listeners = new Map<string, Set<() => void>>();

  constructor(initial: Record<string, string> = {}, private readonly folder = "/demo") {
    for (const [path, text] of Object.entries(initial)) this.files.set(path, text);
  }

  readonly fs: ProjectFs = {
    readText: (path) => Promise.resolve(this.files.get(path)),
    writeText: (path, text) => {
      this.files.set(path, text);
      return Promise.resolve();
    },
    remove: (path) => {
      this.files.delete(path);
      return Promise.resolve();
    },
    mkdirp: () => Promise.resolve(),
  };

  pickFolder(): Promise<string | undefined> {
    return Promise.resolve(this.folder);
  }

  pickSpec(): Promise<string | undefined> {
    return Promise.resolve([...this.files.keys()].find((p) => p.endsWith(".plang")));
  }

  listSpecs(folder: string): Promise<string[]> {
    return Promise.resolve([...this.files.keys()].filter((p) => p.endsWith(".plang") && dirname(p) === folder).sort());
  }

  watch(folder: string, onChange: () => void): Promise<() => void> {
    const set = this.listeners.get(folder) ?? new Set();
    set.add(onChange);
    this.listeners.set(folder, set);
    return Promise.resolve(() => set.delete(onChange));
  }

  /** A change made by someone else, e.g. an agent reporting status or a text editor. */
  externalWrite(path: string, text: string): void {
    this.files.set(path, text);
    for (const listener of this.listeners.get(dirname(path)) ?? []) listener();
  }
}
