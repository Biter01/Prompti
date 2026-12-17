import type { ProjectFs } from "../src/index.js";

/** In-memory `ProjectFs` for tests. */
export class MemoryFs implements ProjectFs {
  readonly files = new Map<string, string>();
  readonly dirs = new Set<string>();

  constructor(initial: Record<string, string> = {}) {
    for (const [k, v] of Object.entries(initial)) this.files.set(k, v);
  }

  readText(path: string): Promise<string | undefined> {
    return Promise.resolve(this.files.get(path));
  }

  writeText(path: string, text: string): Promise<void> {
    this.files.set(path, text);
    return Promise.resolve();
  }

  remove(path: string): Promise<void> {
    this.files.delete(path);
    return Promise.resolve();
  }

  mkdirp(path: string): Promise<void> {
    this.dirs.add(path);
    return Promise.resolve();
  }
}
