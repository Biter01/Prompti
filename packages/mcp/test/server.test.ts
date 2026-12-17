import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { MemoryFs } from "../../core/test/memoryFs.js";
import { createServer } from "../src/server.js";

const SPEC = `task backend {
    component Api {
        desc: "API"
        done: "GET /health answers 200"
    }
}

task frontend {
    needs: backend
    component Ui {
        desc: "UI"
    }
}
`;

async function connect(fs: MemoryFs) {
  const server = createServer("/repo/app.plang", { fs, now: () => new Date("2026-03-04T05:06:07Z") });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const content = result.content as { type: string; text: string }[];
    return { text: content[0]?.text ?? "", isError: result.isError === true };
  };
  return { client, call };
}

describe("MCP server", () => {
  it("offers the tools with instructions", async () => {
    const { client } = await connect(new MemoryFs({ "/repo/app.plang": SPEC }));
    const tools = await client.listTools();
    expect(tools.tools.map((t) => t.name).sort()).toEqual(["get_component", "get_prompt", "list_tasks", "next_task", "report_status"]);
    expect(client.getInstructions()).toContain("report_status");
  });

  it("walks through the tasks in order", async () => {
    const fs = new MemoryFs({ "/repo/app.plang": SPEC });
    const { call } = await connect(fs);

    const list = JSON.parse((await call("list_tasks")).text) as { tasks: { name: string; ready: boolean }[] };
    expect(list.tasks.map((t) => [t.name, t.ready])).toEqual([["backend", true], ["frontend", false]]);

    const next = await call("next_task");
    expect(next.text).toMatch(/^Task: backend\n\n---\ntask: "backend"/);

    expect((await call("report_status", { task: "backend", status: "done", note: "ok" })).text).toBe("Recorded: backend is done.");
    expect(JSON.parse(fs.files.get("/repo/app.plang.state.json") ?? "").tasks.backend).toEqual({
      status: "done", note: "ok", updatedAt: "2026-03-04T05:06:07.000Z",
    });
    expect((await call("next_task")).text).toMatch(/^Task: frontend/);

    await call("report_status", { task: "frontend", status: "done" });
    expect((await call("next_task")).text).toBe("All tasks are done.");
  });

  it("returns prompts and components", async () => {
    const { call } = await connect(new MemoryFs({ "/repo/app.plang": SPEC }));
    expect((await call("get_prompt", { task: "frontend" })).text).toContain('depends_on: ["backend"]');
    const info = JSON.parse((await call("get_component", { path: "Api" })).text) as { task: string };
    expect(info.task).toBe("backend");
    expect((await call("get_prompt", { task: "nope" })).isError).toBe(true);
    expect((await call("get_component", { path: "Nope" })).isError).toBe(true);
    expect((await call("report_status", { task: "nope", status: "done" })).isError).toBe(true);
  });

  it("explains spec errors instead of serving stale prompts", async () => {
    const { call } = await connect(new MemoryFs({ "/repo/app.plang": "task a {" }));
    const result = await call("list_tasks");
    expect(result.isError).toBe(true);
    expect(result.text).toContain("app.plang:1:8: error");
  });

  it("reports a missing spec", async () => {
    const { call } = await connect(new MemoryFs());
    expect((await call("list_tasks")).text).toContain("does not exist");
  });
});
