import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

// Only stage runtime files. Packing the checkout directly can include Next's
// local build cache, traces, developer paths and local configuration.
const root = path.resolve(import.meta.dirname, "..");
const output = path.join(root, "releases");
const stage = fs.mkdtempSync(path.join(os.tmpdir(), "gridmind-package-"));
const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json")));
const lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json")));
const runtime = ["better-sqlite3", "jsonc-parser", "next", "react", "react-dom", "smol-toml"];

function copy(relative) {
  const from = path.join(root, relative);
  const to = path.join(stage, relative);
  if (fs.lstatSync(from).isSymbolicLink()) throw new Error(`Unexpected symlink in ${relative}`);
  if (fs.statSync(from).isDirectory()) {
    for (const file of fs.readdirSync(from)) {
      if (!file.startsWith(".") && !file.endsWith(".nft.json") && !file.endsWith(".map")) copy(path.join(relative, file));
    }
    return;
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  if (relative.startsWith(".next") && /\.(?:json|js|html|rsc)$/.test(relative)) {
    let text = fs.readFileSync(from, "utf8");
    for (const base of [JSON.stringify(root).slice(1, -1), root.replaceAll("\\", "/"), root]) {
      text = text.replaceAll(base, ".");
    }
    fs.writeFileSync(to, text);
  } else fs.copyFileSync(from, to);
}

try {
  const { name, version, engines, bin, optionalDependencies } = manifest;
  const dependencies = Object.fromEntries(runtime.map(key => [key, lock.packages[`node_modules/${key}`].version]));
  fs.writeFileSync(path.join(stage, "package.json"), JSON.stringify({
    name, version, private: true, engines, bin, dependencies, optionalDependencies,
    scripts: { postinstall: manifest.scripts.postinstall },
  }, null, 2));
  for (const file of ["bin", "cli", "dist/memory", "dist/mcp", "scripts/fix-pty-permissions.mjs",
    "next.config.mjs", "public", "README.md", "docs/gui-mcp-integration.md", "docs/subagents.md",
    "docs/agent-bottlenecks.md", "docs/desktop.md", "docs/images", ".next/BUILD_ID", ".next/server", ".next/static"]) copy(file);
  for (const file of fs.readdirSync(path.join(root, ".next"))) {
    if (file.endsWith(".json") && !file.endsWith(".nft.json")) copy(path.join(".next", file));
  }
  fs.mkdirSync(output, { recursive: true });
  const packed = execFileSync(process.execPath, [process.env.npm_execpath, "pack", "--ignore-scripts",
    "--json", "--pack-destination", output], { cwd: stage, encoding: "utf8" });
  const [result] = JSON.parse(packed);
  const files = new Set(result.files.map(file => file.path));
  for (const required of ["bin/gridmind.mjs", "dist/memory/project-mcp.mjs", ".next/BUILD_ID", ".next/server/app/page.js"]) {
    if (!files.has(required)) throw new Error(`Missing from package: ${required}`);
  }
  console.log(`Created ${path.join(output, result.filename)} (${(result.size / 1e6).toFixed(1)} MB)`);
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
