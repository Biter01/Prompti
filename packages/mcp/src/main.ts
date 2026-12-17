#!/usr/bin/env node
/**
 * Starts the Prompti MCP server on stdio.
 *
 *   prompti-mcp <path/to/spec.plang>      (or set PROMPTI_SPEC)
 */
import { resolve } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";

const spec = process.argv[2] ?? process.env.PROMPTI_SPEC;
if (spec === undefined || spec === "") {
  process.stderr.write("Usage: prompti-mcp <path/to/spec.plang>  (or set PROMPTI_SPEC)\n");
  process.exit(2);
}
const server = createServer(resolve(spec));
await server.connect(new StdioServerTransport());
