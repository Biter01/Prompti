/** `ProjectFs` on top of Node's file system (for the CLI and the MCP server). */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import type { ProjectFs } from "@prompti/core";

export const nodeFs: ProjectFs = {
  async readText(path) {
    try {
      return await readFile(path, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw e;
    }
  },
  async writeText(path, text) {
    await writeFile(path, text, "utf8");
  },
  async remove(path) {
    await rm(path, { force: true });
  },
  async mkdirp(path) {
    await mkdir(path, { recursive: true });
  },
};
