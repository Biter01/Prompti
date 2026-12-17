/**
 * MCP server for coding agents.
 *
 * It reads the spec on every call (the `.plang` file is the only state), so agents always get
 * prompts that match what the user modelled in the app. Agents report progress with
 * `report_status`; the app shows it from the state file next to the spec.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  analyzeSpec, basename, componentInfo, formatDiagnostic, readState, reportStatus, TASK_STATUSES, taskOverview, VERSION,
} from "@prompti/core";
import type { Analysis, ProjectFs } from "@prompti/core";
import { nodeFs } from "@prompti/cli";
import { z } from "zod";

export const INSTRUCTIONS = `Prompti serves the implementation tasks of a software plan written in PromptLang.
Each task comes with a generated prompt that says what to build, which interfaces and existing code it uses and when it is done.
Workflow: call next_task (or list_tasks and get_prompt), report_status "in_progress", implement the prompt, then report_status "done" (or "blocked" with a note).
Do a task only when every task it depends on is done.`;

const text = (value: unknown): CallToolResult => ({
  content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
});

const failure = (message: string): CallToolResult => ({ content: [{ type: "text", text: message }], isError: true });

export interface ServerOptions {
  readonly fs?: ProjectFs;
  readonly now?: () => Date;
}

export function createServer(specPath: string, options: ServerOptions = {}): McpServer {
  const fs = options.fs ?? nodeFs;
  const now = options.now ?? (() => new Date());
  const server = new McpServer({ name: "prompti", version: VERSION }, { instructions: INSTRUCTIONS });

  /** Reads and analyzes the spec; returns an error result when it cannot be used. */
  const load = async (): Promise<Analysis | CallToolResult> => {
    const source = await fs.readText(specPath);
    if (source === undefined) return failure(`The spec ${specPath} does not exist.`);
    const analysis = analyzeSpec(specPath, source);
    if (!analysis.ok) {
      const lines = analysis.diagnostics.map((d) => formatDiagnostic(d, basename(specPath)));
      return failure(`The spec has errors; fix them in Prompti first:\n${lines.join("\n")}`);
    }
    return analysis;
  };
  const isResult = (x: Analysis | CallToolResult): x is CallToolResult => "content" in x;

  const overview = async (analysis: Analysis) =>
    taskOverview(analysis.program!, analysis.files, await readState(fs, specPath));

  server.registerTool(
    "list_tasks",
    {
      title: "List tasks",
      description: "All tasks of the plan in implementation order, with status, dependencies and whether they are ready.",
      annotations: { readOnlyHint: true },
    },
    async () => {
      const analysis = await load();
      if (isResult(analysis)) return analysis;
      const tasks = await overview(analysis);
      return text({ spec: basename(specPath), name: analysis.program!.config.name, tasks });
    },
  );

  server.registerTool(
    "next_task",
    {
      title: "Next task",
      description: "The first task that is not done and whose dependencies are done, together with its prompt.",
      annotations: { readOnlyHint: true },
    },
    async () => {
      const analysis = await load();
      if (isResult(analysis)) return analysis;
      const tasks = await overview(analysis);
      const index = tasks.findIndex((t) => t.ready && t.status !== "blocked");
      if (index < 0) {
        const open = tasks.filter((t) => t.status !== "done");
        return text(open.length === 0 ? "All tasks are done." : `No task is ready. Open: ${open.map((t) => `${t.name} (${t.status})`).join(", ")}`);
      }
      const task = tasks[index]!;
      return text(`Task: ${task.name}\n\n${analysis.files[index]!.content}`);
    },
  );

  server.registerTool(
    "get_prompt",
    {
      title: "Get prompt",
      description: "The generated prompt of one task (Markdown or plain text, as configured in the spec).",
      inputSchema: { task: z.string().describe("Task name as returned by list_tasks") },
      annotations: { readOnlyHint: true },
    },
    async ({ task }) => {
      const analysis = await load();
      if (isResult(analysis)) return analysis;
      const tasks = await overview(analysis);
      const index = tasks.findIndex((t) => t.name === task);
      if (index < 0) return failure(`Unknown task '${task}'. Tasks: ${tasks.map((t) => t.name).join(", ")}`);
      return text(analysis.files[index]!.content);
    },
  );

  server.registerTool(
    "get_component",
    {
      title: "Get component",
      description: "Details of one component: its fields (with inherited ones), children and connections.",
      inputSchema: { path: z.string().describe("Dotted component path, e.g. Backend.restapi") },
      annotations: { readOnlyHint: true },
    },
    async ({ path }) => {
      const analysis = await load();
      if (isResult(analysis)) return analysis;
      const info = componentInfo(analysis.program!, path);
      if (info === undefined) {
        return failure(`Unknown component '${path}'. Components: ${[...analysis.program!.components.keys()].join(", ")}`);
      }
      return text(info);
    },
  );

  server.registerTool(
    "report_status",
    {
      title: "Report status",
      description: "Records the progress of a task. Use in_progress when starting, done when the done criteria are met, blocked with a note when stuck.",
      inputSchema: {
        task: z.string().describe("Task name"),
        status: z.enum(TASK_STATUSES),
        note: z.string().optional().describe("Short note for the user, e.g. what blocks the task"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ task, status, note }) => {
      const analysis = await load();
      if (isResult(analysis)) return analysis;
      const tasks = await overview(analysis);
      if (!tasks.some((t) => t.name === task)) return failure(`Unknown task '${task}'. Tasks: ${tasks.map((t) => t.name).join(", ")}`);
      await reportStatus(fs, specPath, task, status, note, now());
      return text(`Recorded: ${task} is ${status}.`);
    },
  );

  return server;
}
