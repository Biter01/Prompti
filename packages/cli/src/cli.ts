/**
 * Command line.
 *
 *   prompti check <file.plang>
 *   prompti build <file.plang> [-o DIR] [--stdout]
 *   prompti status <file.plang>
 */
import { parseArgs } from "node:util";
import { analyzeSpec, basename, buildPrompts, formatDiagnostic, readState, taskOverview } from "@prompti/core";
import type { Analysis, ProjectFs } from "@prompti/core";
import { nodeFs } from "./nodeFs.js";

export interface Io {
  out(line: string): void;
  err(line: string): void;
}

const consoleIo: Io = {
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
};

const USAGE = `Usage:
  prompti check  <file.plang>                  check the spec only
  prompti build  <file.plang> [-o DIR] [--stdout]
                                               check and write the prompts
  prompti status <file.plang>                  show the tasks and their status`;

function report(analysis: Analysis, file: string, io: Io): boolean {
  for (const d of analysis.diagnostics) io.err(formatDiagnostic(d, file));
  if (!analysis.ok) {
    const errors = analysis.diagnostics.filter((d) => d.level === "error").length;
    io.err(`\n${errors} error(s), nothing generated.`);
  }
  return analysis.ok;
}

/** Runs the CLI and returns the exit code (0 ok, 1 errors in the spec, 2 usage or file problems). */
export async function runCli(argv: readonly string[], io: Io = consoleIo, fs: ProjectFs = nodeFs): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        out: { type: "string", short: "o" },
        stdout: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (e) {
    io.err((e as Error).message);
    io.err(USAGE);
    return 2;
  }
  const [command, file, ...rest] = parsed.positionals;
  if (parsed.values.help) {
    io.out(USAGE);
    return 0;
  }
  if (command === undefined || file === undefined || rest.length > 0 || !["check", "build", "status"].includes(command)) {
    io.err(USAGE);
    return 2;
  }
  const source = await fs.readText(file);
  if (source === undefined) {
    io.err(`File not found: ${file}`);
    return 2;
  }
  const name = basename(file);

  if (command === "check") {
    const analysis = analyzeSpec(file, source);
    if (!report(analysis, name, io)) return 1;
    io.out(`OK: ${analysis.files.length} prompt(s) would be generated: ${analysis.files.map((f) => f.name).join(", ")}`);
    return 0;
  }

  if (command === "status") {
    const analysis = analyzeSpec(file, source);
    if (!report(analysis, name, io) || analysis.program === undefined) return 1;
    const state = await readState(fs, file);
    for (const t of taskOverview(analysis.program, analysis.files, state)) {
      const deps = t.dependsOn.length > 0 ? `  (after ${t.dependsOn.join(", ")})` : "";
      const ready = t.ready ? "  ready" : "";
      io.out(`${t.status.padEnd(11)} ${t.name}${deps}${ready}${t.note ? `  - ${t.note}` : ""}`);
    }
    return 0;
  }

  if (parsed.values.stdout) {
    const analysis = analyzeSpec(file, source);
    if (!report(analysis, name, io)) return 1;
    analysis.files.forEach((f, i) => {
      if (i > 0) io.out("");
      io.out(`===== ${f.name} =====`);
      io.out(f.content.replace(/\n$/, ""));
    });
    return 0;
  }

  const result = await buildPrompts(fs, file, parsed.values.out === undefined ? {} : { outDir: parsed.values.out });
  if (!report(result.analysis, name, io)) return 1;
  for (const path of result.deleted) io.out(`deleted: ${path}`);
  for (const path of result.written) io.out(`written: ${path}`);
  return 0;
}
