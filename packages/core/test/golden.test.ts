/**
 * Compares the TypeScript core with the Python reference implementation.
 *
 * The prompts must be byte-identical. Diagnostics are now written in English, so they are
 * compared by level and position only.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { analyze } from "../src/index.js";

const GOLDEN = join(import.meta.dirname, "../../../fixtures/golden");

interface Expected {
  name: string;
  parseError?: { line: number; col: number; messageDe: string };
  diagnostics?: { level: string; line: number | null; col: number | null; messageDe: string }[];
  files?: string[];
}

const key = (level: string, line: number | null | undefined, col: number | null | undefined): string =>
  `${level}@${line ?? "-"}:${col ?? "-"}`;

describe("golden files from the Python reference", () => {
  const cases = readdirSync(GOLDEN).sort();

  it.each(cases)("%s", (id) => {
    const dir = join(GOLDEN, id);
    const source = readFileSync(join(dir, "input.plang"), "utf8");
    const expected = JSON.parse(readFileSync(join(dir, "expected.json"), "utf8")) as Expected;
    const result = analyze(source, expected.name);

    if (expected.parseError) {
      expect(result.ok).toBe(false);
      const first = result.diagnostics[0];
      expect(first?.level).toBe("error");
      expect(first?.pos).toEqual({ line: expected.parseError.line, col: expected.parseError.col });
      return;
    }

    const actual = result.diagnostics.map((d) => key(d.level, d.pos?.line, d.pos?.col)).sort();
    const wanted = (expected.diagnostics ?? []).map((d) => key(d.level, d.line, d.col)).sort();
    expect(actual, result.diagnostics.map((d) => d.message).join("\n")).toEqual(wanted);

    const files = expected.files ?? [];
    expect(result.files.map((f) => f.name)).toEqual(files);
    for (const [i, name] of files.entries()) {
      const want = readFileSync(join(dir, "out", name), "utf8");
      expect(result.files[i]?.content, name).toBe(want);
    }
  });
});
