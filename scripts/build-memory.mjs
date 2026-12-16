import { build } from "esbuild";
const shared = {
  bundle: true, platform: "node", format: "esm",
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
};
await build(process.argv.includes("--dashboard") ? {
  ...shared, entryPoints: ["src/mcp/cli.ts"], outfile: "dist/mcp/cli.mjs", target: "node18",
} : {
  ...shared, target: "node22",
  entryPoints: { "project-mcp": "src/mcp/project-memory.ts", "project-http": "src/mcp/project-http.ts" }, outdir: "dist/memory", outExtension: { ".js": ".mjs" },
  external: ["better-sqlite3"],
});
