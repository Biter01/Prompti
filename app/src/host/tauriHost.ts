import type { ProjectFs } from "@prompti/core";
import { joinPath } from "@prompti/core";
import { invoke } from "@tauri-apps/api/core";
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
  async pickSpec() {
    // picked in Rust, which also opens the file's folder to the file system scope
    return (await invoke<string | null>("pick_spec")) ?? undefined;
  },
  async listSpecs(folder) {
    const entries = await readDir(folder);
    return entries
      .filter((e) => e.isFile && isSpecFile(e.name))
      .map((e) => joinPath(folder, e.name))
      .sort();
  },
  async watch(folder, onChange) {
    return watch(folder, () => onChange(), { recursive: false, delayMs: 300 });
  },
};

const isSpecFile = (name: string): boolean => name.toLowerCase().endsWith(".plang");

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}
