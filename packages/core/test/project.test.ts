import { describe, expect, it } from "vitest";
import {
  buildPrompts, componentInfo, dirname, joinPath, parseState, readState, reportStatus, serializeState, stem,
  taskOverview, analyzeSpec,
} from "../src/index.js";
import { MemoryFs } from "./memoryFs.js";

const SPEC = `settings {
    output_dir: "prompts"
}

task backend {
    component Api {
        desc: "API"
        language: "Go"
    }
}

task frontend {
    needs: backend
    component Ui {
        desc: "UI"
    }
}

communicates Ui -> Api via HTTP
`;

describe("paths", () => {
  it("works with POSIX and Windows paths", () => {
    expect(joinPath("/repo", "prompts")).toBe("/repo/prompts");
    expect(joinPath("C:\\repo\\specs", "../prompts")).toBe("C:\\repo\\specs\\..\\prompts");
    expect(joinPath("C:\\repo", "D:\\out")).toBe("D:\\out");
    expect(dirname("C:\\repo\\shop.plang")).toBe("C:\\repo");
    expect(dirname("shop.plang")).toBe(".");
    expect(stem("/a/b/shop.plang")).toBe("shop");
  });
});

describe("buildPrompts", () => {
  it("writes prompts and a manifest next to the spec", async () => {
    const fs = new MemoryFs({ "/repo/shop.plang": SPEC });
    const result = await buildPrompts(fs, "/repo/shop.plang");
    expect(result.outDir).toBe("/repo/prompts");
    expect(result.written).toEqual(["/repo/prompts/01-backend.md", "/repo/prompts/02-frontend.md"]);
    expect(JSON.parse(fs.files.get("/repo/prompts/.promptlang-manifest.json") ?? "")).toEqual({
      generator: "prompti", version: 1, spec: "shop.plang", files: ["01-backend.md", "02-frontend.md"],
    });
  });

  it("deletes prompts the spec no longer produces, and nothing else", async () => {
    const fs = new MemoryFs({ "/repo/shop.plang": SPEC, "/repo/prompts/notes.md": "mine" });
    await buildPrompts(fs, "/repo/shop.plang");
    fs.files.set("/repo/shop.plang", SPEC.replaceAll("backend", "server"));
    const result = await buildPrompts(fs, "/repo/shop.plang");
    expect(result.deleted).toEqual(["/repo/prompts/01-backend.md"]);
    expect([...fs.files.keys()].sort()).toEqual([
      "/repo/prompts/.promptlang-manifest.json",
      "/repo/prompts/01-server.md",
      "/repo/prompts/02-frontend.md",
      "/repo/prompts/notes.md",
      "/repo/shop.plang",
    ]);
  });

  it("never deletes paths outside the output directory", async () => {
    const manifest = JSON.stringify({ files: ["../shop.plang", "/etc/passwd", "01-backend.md"] });
    const fs = new MemoryFs({ "/repo/shop.plang": SPEC, "/repo/prompts/.promptlang-manifest.json": manifest });
    const result = await buildPrompts(fs, "/repo/shop.plang");
    expect(result.deleted).toEqual([]);
    expect(fs.files.has("/repo/shop.plang")).toBe(true);
  });

  it("writes nothing when the spec has errors", async () => {
    const fs = new MemoryFs({ "/repo/shop.plang": "task a {" });
    const result = await buildPrompts(fs, "/repo/shop.plang");
    expect(result.outDir).toBeUndefined();
    expect(fs.files.size).toBe(1);
  });
});

describe("task status", () => {
  it("stores reports in the state file and derives readiness", async () => {
    const fs = new MemoryFs({ "/repo/shop.plang": SPEC });
    const analysis = analyzeSpec("/repo/shop.plang", SPEC);
    const program = analysis.program!;
    let tasks = taskOverview(program, analysis.files, await readState(fs, "/repo/shop.plang"));
    expect(tasks.map((t) => [t.name, t.status, t.ready])).toEqual([["backend", "todo", true], ["frontend", "todo", false]]);

    await reportStatus(fs, "/repo/shop.plang", "backend", "done", "all green", new Date("2026-01-02T03:04:05Z"));
    const text = fs.files.get("/repo/shop.plang.state.json") ?? "";
    expect(JSON.parse(text)).toEqual({
      version: 1, tasks: { backend: { status: "done", note: "all green", updatedAt: "2026-01-02T03:04:05.000Z" } },
    });
    tasks = taskOverview(program, analysis.files, await readState(fs, "/repo/shop.plang"));
    expect(tasks.map((t) => [t.name, t.status, t.ready])).toEqual([["backend", "done", false], ["frontend", "todo", true]]);
    expect(tasks[1]?.file).toBe("02-frontend.md");
    expect(tasks[0]?.components).toEqual(["Api"]);
  });

  it("ignores broken state files and sorts tasks when writing", () => {
    expect(parseState("{oops")).toEqual({ version: 1, tasks: {} });
    expect(parseState('{"tasks": {"a": {"status": "weird"}}}').tasks).toEqual({});
    const text = serializeState({ version: 1, tasks: { b: { status: "todo", updatedAt: "" }, a: { status: "done", updatedAt: "" } } });
    expect(text.indexOf('"a"')).toBeLessThan(text.indexOf('"b"'));
  });
});

describe("componentInfo", () => {
  it("lists own, inherited and free fields and connections", () => {
    const program = analyzeSpec("shop.plang", SPEC).program!;
    const info = componentInfo(program, "Api");
    expect(info?.task).toBe("backend");
    expect(info?.fields.map((f) => [f.name, f.values])).toEqual([["desc", ["API"]], ["language", ["Go"]]]);
    expect(info?.connections).toEqual(["Ui -> Api via HTTP"]);
    expect(componentInfo(program, "Nope")).toBeUndefined();
  });
});
