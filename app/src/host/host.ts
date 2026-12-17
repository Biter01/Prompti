import type { ProjectFs } from "@prompti/core";

/** What the app needs from its surroundings: the desktop (Tauri) or a browser demo. */
export interface Host {
  readonly kind: "tauri" | "memory";
  readonly fs: ProjectFs;
  /** Lets the user pick a project folder (usually the code repository). */
  pickFolder(): Promise<string | undefined>;
  /** Lets the user pick a `.plang` file; its folder becomes the project folder. */
  pickSpec(): Promise<string | undefined>;
  /** Full paths of the `.plang` files directly in a folder, sorted. */
  listSpecs(folder: string): Promise<string[]>;
  /** Calls `onChange` (debounced) when files in the folder change. Returns a function that stops watching. */
  watch(folder: string, onChange: () => void): Promise<() => void>;
}
