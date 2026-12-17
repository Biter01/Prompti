import { describe, expect, it } from "vitest";
import { analyze, compileSource, CompileError, parse, prop } from "../src/index.js";

const SPEC = `# Planning file
settings {
    name: "shop"
}

task backend {
    desc: "API"
    // the data layer
    component Db {
        desc: "Database"
        done: ["tables exist", "migrations run"]
    }
}

task frontend {
    needs: backend
    component Ui {
        desc: "Web UI"
    }
}

communicates Ui -> Db via "REST" {
    desc: "Orders"
}
`;

describe("parser", () => {
  it("records spans that cut out the exact source text", () => {
    const { document, errors } = parse(SPEC);
    expect(errors).toEqual([]);
    const backend = document.tasks[0];
    const db = backend?.components[0];
    expect(backend && SPEC.slice(backend.span.start, backend.span.end)).toMatch(/^task backend \{[\s\S]*\n\}$/);
    expect(backend && SPEC.slice(backend.nameSpan.start, backend.nameSpan.end)).toBe("backend");
    expect(db && SPEC.slice(db.span.start, db.span.end)).toMatch(/^component Db \{[\s\S]*migrations run"\]\n {4}\}$/);
    const done = db && prop(db, "done");
    expect(done && SPEC.slice(done.span.start, done.span.end)).toBe('done: ["tables exist", "migrations run"]');
    expect(done && SPEC.slice(done.value.span.start, done.value.span.end)).toBe('["tables exist", "migrations run"]');
    const body = db?.bodySpan;
    expect(body && SPEC.slice(body.start, body.end).trim()).toMatch(/^desc: "Database"/);
    const rel = document.relations[0];
    expect(rel && SPEC.slice(rel.span.start, rel.span.end)).toMatch(/^communicates Ui -> Db via "REST" \{[\s\S]*\}$/);
  });

  it("keeps comments with their positions", () => {
    const { document } = parse(SPEC);
    expect(document.comments.map((c) => c.text)).toEqual(["# Planning file", "// the data layer"]);
    const c = document.comments[1];
    expect(c?.pos).toEqual({ line: 8, col: 5 });
    expect(c && SPEC.slice(c.span.start, c.span.end)).toBe("// the data layer");
  });

  it("normalizes CRLF and BOM, spans refer to the normalized text", () => {
    const crlf = `\uFEFF${SPEC.replaceAll("\n", "\r\n")}`;
    const { document, errors } = parse(crlf);
    expect(errors).toEqual([]);
    expect(document.source).toBe(SPEC);
    expect(document.tasks.map((t) => t.name)).toEqual(["backend", "frontend"]);
  });

  it("keeps going after a syntax error and reports several errors", () => {
    const broken = SPEC.replace('desc: "Database"', "desc \"Database\"").replace('desc: "Web UI"', "desc: ");
    const { document, errors } = parse(broken);
    expect(errors.length).toBeGreaterThanOrEqual(2);
    expect(errors[0]?.pos).toEqual({ line: 10, col: 14 });
    expect(errors[0]?.message).toContain("':' expected");
    // the rest of the document is still there
    expect(document.tasks.map((t) => t.name)).toEqual(["backend", "frontend"]);
    expect(document.relations).toHaveLength(1);
  });

  it("reports an unclosed block at its opening brace", () => {
    const { errors } = parse("task a {\n  component B {\n    desc: \"x\"\n");
    expect(errors[0]?.message).toContain("'}' missing");
  });

  it("reports lexer errors before parser errors", () => {
    const { errors } = parse('task a {\n  desc: "x" @\n}\ntask {');
    expect(errors[0]?.message).toContain("Unexpected character '@'");
  });
});

describe("analyze", () => {
  it("generates prompts for a valid spec", () => {
    const result = analyze(SPEC, "fallback");
    expect(result.ok).toBe(true);
    expect(result.files.map((f) => f.name)).toEqual(["01-backend.md", "02-frontend.md"]);
    expect(result.files[1]?.content).toContain('depends_on: ["backend"]');
    expect(result.files[1]?.task).toBe("frontend");
  });

  it("returns validation errors with spans and English messages", () => {
    const result = analyze(SPEC.replace("needs: backend", "needs: backend.Dbx"));
    expect(result.ok).toBe(false);
    const err = result.diagnostics.find((d) => d.level === "error");
    expect(err?.message).toMatch(/Db/);
    expect(err?.span).toBeDefined();
  });

  it("compileSource throws CompileError", () => {
    expect(() => compileSource("task a {")).toThrow(CompileError);
  });
});
