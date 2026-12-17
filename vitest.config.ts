import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = (pkg: string): string => fileURLToPath(new URL(`./packages/${pkg}/src/index.ts`, import.meta.url));

export default defineConfig({
  resolve: {
    // Tests run against the sources of the workspace packages, not their build output.
    alias: [
      { find: /^@prompti\/core$/, replacement: src("core") },
      { find: /^@prompti\/cli$/, replacement: src("cli") },
    ],
  },
  test: {
    include: ["packages/*/test/**/*.test.ts", "app/src/**/*.test.ts"],
  },
});
