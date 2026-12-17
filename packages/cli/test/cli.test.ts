import { describe, expect, it } from "vitest";
import { MemoryFs } from "../../core/test/memoryFs.js";
import { runCli } from "../src/cli.js";

const SPEC = 'task backend {\n    component Api {\n        desc: "API"\n    }\n}\n';

async function run(args: string[], fs: MemoryFs) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(args, { out: (l) => out.push(l), err: (l) => err.push(l) }, fs);
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("cli", () => {
  it("checks a spec", async () => {
    const r = await run(["check", "/r/app.plang"], new MemoryFs({ "/r/app.plang": SPEC }));
    expect(r).toEqual({ code: 0, out: "OK: 1 prompt(s) would be generated: 01-backend.md", err: "" });
  });

  it("reports errors with file positions", async () => {
    const r = await run(["check", "/r/app.plang"], new MemoryFs({ "/r/app.plang": "task a {" }));
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/^app\.plang:1:8: error: /);
    expect(r.err).toContain("1 error(s), nothing generated.");
  });

  it("builds into output_dir or the -o directory", async () => {
    const fs = new MemoryFs({ "/r/app.plang": SPEC });
    expect((await run(["build", "/r/app.plang"], fs)).out).toBe("written: /r/prompts/01-backend.md");
    expect((await run(["build", "/r/app.plang", "-o", "/tmp/x"], fs)).out).toBe("written: /tmp/x/01-backend.md");
  });

  it("prints prompts with --stdout", async () => {
    const r = await run(["build", "/r/app.plang", "--stdout"], new MemoryFs({ "/r/app.plang": SPEC }));
    expect(r.out.startsWith('===== 01-backend.md =====\n---\ntask: "backend"')).toBe(true);
  });

  it("shows the status", async () => {
    const fs = new MemoryFs({ "/r/app.plang": SPEC, "/r/app.plang.state.json": '{"tasks":{"backend":{"status":"in_progress","note":"half"}}}' });
    expect((await run(["status", "/r/app.plang"], fs)).out).toBe("in_progress backend  ready  - half");
  });

  it("explains the usage", async () => {
    expect((await run([], new MemoryFs())).code).toBe(2);
    expect((await run(["check", "/missing.plang"], new MemoryFs())).err).toBe("File not found: /missing.plang");
  });
});
