import { defineConfig } from "tsdown";

// ESM and CommonJS builds with types and source maps. "neutral" keeps Node
// built-ins out, so the same build runs in Node, edge runtimes, Deno and Bun.
export default defineConfig({
	entry: { index: "./src/index.ts" },
	format: ["esm", "cjs"],
	platform: "neutral",
	unbundle: true,
	sourcemap: true,
	dts: true,
	clean: true,
});
