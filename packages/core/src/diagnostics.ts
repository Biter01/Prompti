/** Positions, spans and diagnostics. */

/** 1-based line and column (columns count Unicode code points). */
export interface Position {
  readonly line: number;
  readonly col: number;
}

/**
 * Half-open range `[start, end)` of UTF-16 offsets into the normalized source text
 * (LF line endings, no byte order mark). Text edits are expressed against these offsets.
 */
export interface Span {
  readonly start: number;
  readonly end: number;
}

export type Level = "error" | "warning";

export interface Diagnostic {
  readonly level: Level;
  readonly message: string;
  /** Start position, or `undefined` for file-level diagnostics. */
  readonly pos: Position | undefined;
  /** Range the diagnostic refers to, when known. */
  readonly span?: Span;
}

export function formatPosition(pos: Position): string {
  return `${pos.line}:${pos.col}`;
}

export function formatDiagnostic(d: Diagnostic, filename = "<input>"): string {
  const where = d.pos ? `${filename}:${formatPosition(d.pos)}` : filename;
  const label = d.level === "error" ? "error" : "warning";
  return `${where}: ${label}: ${d.message}`;
}

/** Thrown by `compileSource` when the source has errors. */
export class CompileError extends Error {
  constructor(readonly diagnostics: readonly Diagnostic[]) {
    const count = diagnostics.filter((d) => d.level === "error").length;
    super(`${count} error(s) found`);
    this.name = "CompileError";
  }
}
