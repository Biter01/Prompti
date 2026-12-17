import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const GOLDEN = join(import.meta.dirname, "../../../fixtures/golden");

describe("golden fixtures", () => {
  const cases = readdirSync(GOLDEN);

  it("contain the examples and the harvested test cases", () => {
    expect(cases).toContain("example-shop");
    expect(cases).toContain("example-notizen");
    expect(cases.length).toBeGreaterThan(50);
  });

  it.each(cases)("%s is complete", (id) => {
    const dir = join(GOLDEN, id);
    expect(existsSync(join(dir, "input.plang"))).toBe(true);
    const expected = JSON.parse(readFileSync(join(dir, "expected.json"), "utf8")) as {
      files?: string[];
    };
    for (const file of expected.files ?? []) {
      expect(existsSync(join(dir, "out", file))).toBe(true);
    }
  });
});
