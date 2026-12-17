import { describe, expect, it } from "vitest";
import { getCloseMatches, ratio } from "../src/difflib.js";
import { numberText, pythonFloatRepr, safeFilename } from "../src/generator.js";
import { dedent, isBlank } from "../src/text.js";

describe("Python compatibility helpers", () => {
  it("prints floats like Python repr", () => {
    expect(pythonFloatRepr(3)).toBe("3.0");
    expect(pythonFloatRepr(3.5)).toBe("3.5");
    expect(pythonFloatRepr(0.1)).toBe("0.1");
    expect(pythonFloatRepr(0.0001)).toBe("0.0001");
    expect(pythonFloatRepr(0.00001)).toBe("1e-05");
    expect(pythonFloatRepr(1e16)).toBe("1e+16");
    expect(pythonFloatRepr(123456789012345.6)).toBe("123456789012345.6");
    expect(pythonFloatRepr(-2.25)).toBe("-2.25");
  });

  it("prints integers without losing digits", () => {
    expect(numberText("007", false)).toBe("7");
    expect(numberText("-12", false)).toBe("-12");
    expect(numberText("123456789012345678901234567890", false)).toBe("123456789012345678901234567890");
    expect(numberText("1.50", true)).toBe("1.5");
    expect(numberText("١٢", false)).toBe("12");
  });

  it("builds safe file names like the reference", () => {
    expect(safeFilename("Login & Session")).toBe("Login_Session");
    expect(safeFilename("..hidden..")).toBe("hidden");
    expect(safeFilename("Überblick")).toBe("Überblick");
    expect(safeFilename("!!!")).toBe("prompt");
  });

  it("finds close matches like difflib", () => {
    expect(ratio("abcd", "bcde")).toBeCloseTo(0.75);
    expect(getCloseMatches("contex", ["context", "logic", "desc"], 1, 0.6)).toEqual(["context"]);
    expect(getCloseMatches("zzz", ["context"], 1, 0.6)).toEqual([]);
  });

  it("dedents and detects blank text like Python", () => {
    expect(dedent("    a\n      b\n    c")).toBe("a\n  b\nc");
    expect(isBlank(" \t\n\u3000")).toBe(true);
    expect(isBlank("\uFEFF")).toBe(false);
  });
});
