import type { ProjectFs } from "@prompti/core";
import { joinPath } from "@prompti/core";
import { open } from "@tauri-apps/plugin-dialog";
import { exists, mkdir, readDir, readTextFile, remove, watch, writeTextFile } from "@tauri-apps/plugin-fs";
import type { Host } from "./host";

const fs: ProjectFs = {
  async readText(path) {
    if (!(await exists(path))) return undefined;
    return readTextFile(path);
  },
  async writeText(path, text) {
    await writeTextFile(path, text);
  },
  async remove(path) {
    if (await exists(path)) await remove(path);
  },
  async mkdirp(path) {
    if (!(await exists(path))) await mkdir(path, { recursive: true });
  },
};

export const tauriHost: Host = {
  kind: "tauri",
  fs,
  async pickFolder() {
    // `recursive` puts the folder and everything below it into the file system scope.
    const picked = await open({ directory: true, recursive: true, title: "Open project folder" });
    return typeof picked === "string" ? picked : undefined;
  },
  async listSpecs(folder) {
    const entries = await readDir(folder);
    return entries
      .filter((e) => e.isFile && e.name.endsWith(".plang"))
      .map((e) => joinPath(folder, e.name))
      .sort();
  },
  async watch(folder, onChange) {
    return watch(folder, () => onChange(), { recursive: false, delayMs: 300 });
  },
};

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}
