import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline/promises";

// Keep this entry point dependency-free so it works immediately after cloning.
async function setup() {
  if (Number(process.versions.node.split(".")[0]) < 22) throw new Error("Install Node.js 22 or newer and retry.");
  const args = process.argv.slice(2);
  if (!args.includes("--project") && !args.includes("--help")) {
    if (!process.stdin.isTTY) throw new Error("Choose a project with npm run setup -- --project <folder>");
    const input = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const folder = (await input.question("Which project folder should Gridmind set up? ")).trim();
      if (!folder) throw new Error("No folder selected. Nothing was changed.");
      args.push("--project", folder);
    } finally { input.close(); }
  }
  const modules = ["next", "esbuild", "typescript", "better-sqlite3", "jsonc-parser", "smol-toml"];
  if (modules.some(name => !fs.existsSync(path.join("node_modules", name, "package.json")))) {
    console.log("Installing Gridmind dependencies…");
    execFileSync(process.execPath, [process.env.npm_execpath, "ci", "--include=dev", "--no-fund", "--no-audit"], { stdio: "inherit" });
  }
  const { main } = await import("../bin/gridmind.mjs");
  await main(["setup", ...args]);
}

setup().catch(error => { console.error(`Gridmind: ${error.message}`); process.exitCode = 1; });
