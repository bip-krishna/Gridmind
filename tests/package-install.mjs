import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const { name, version } = JSON.parse(fs.readFileSync("package.json", "utf8"));
const archive = path.resolve("releases", `${name}-${version}.tgz`);
if (!fs.existsSync(archive)) throw new Error("Run npm run package first.");
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gridmind device ")));
let project = path.join(root, "Example repo");
const prefix = path.join(root, "test install");
const installed = path.join(prefix, process.platform === "win32" ? "" : "lib", "node_modules", name);
const launcher = path.join(installed, "bin/gridmind.mjs");
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1", CI: "1" };
const options = { cwd: project, env, encoding: "utf8" };
const read = relative => JSON.parse(fs.readFileSync(path.join(project, relative), "utf8"));

async function runDashboard(args, check) {
  const child = spawn(process.execPath, [launcher, ...args, "--no-open"], { ...options, stdio: ["ignore", "pipe", "inherit"] });
  const exited = once(child, "exit");
  const timeout = setTimeout(() => child.kill("SIGKILL"), 45000);
  try {
    let output = "";
    for await (const chunk of child.stdout) {
      output += chunk;
      const match = output.match(/Dashboard ready at (http:\/\/127\.0\.0\.1:\d+\/projects\/[\w-]+)\r?\n/);
      if (!match) continue;
      const url = new URL(match[1]);
      const id = read(".gridmind/project.json").id;
      assert.equal(url.pathname, `/projects/${id}`);
      const page = await fetch(url);
      assert.equal(page.status, 200);
      assert.match(await page.text(), /Example repo/);
      const { projects } = await (await fetch(url.origin + "/api/projects")).json();
      assert.deepEqual(projects.map(p => [p.id, p.repo_path]), [[id, project]]);
      await check(url);
      return;
    }
    assert.fail(`Dashboard did not start. ${output}`);
  } finally {
    child.kill("SIGTERM");
    await exited;
    clearTimeout(timeout);
  }
}

const busy = createServer();
try {
  fs.mkdirSync(project);
  execFileSync("git", ["init", "--quiet"], options);
  execFileSync(process.execPath, [process.env.npm_execpath, "install", "--global", "--prefix", prefix, "--prefer-offline",
    "--no-audit", "--no-fund", archive], { cwd: root, stdio: "inherit" });
  for (const file of ["src", ".env.local", "node_modules/typescript", ".gridmind", ".next/cache", ".next/trace"]) {
    assert.ok(!fs.existsSync(path.join(installed, file)), `Unexpected ${file}`);
  }
  const setup = ["setup", "--clients", "claude"];
  execFileSync(process.execPath, [launcher, ...setup, "--dry-run"], options);
  assert.deepEqual(fs.readdirSync(project), [".git"]);
  // Force automatic port fallback, or let an existing listener occupy 3000.
  busy.listen(3000, "127.0.0.1");
  await once(busy, "listening").catch(error => { if (error.code !== "EADDRINUSE") throw error; });
  const note = "Saved by the installed MCP launcher";
  const verify = async url => {
    const response = await fetch(url.origin + "/api" + url.pathname + "/context");
    const { memories } = await response.json();
    assert.ok(memories.some(item => item.content === note));
    const checkpoint = memories.find(item => item.checkpoint)?.checkpoint;
    assert.equal(checkpoint?.agent, "package-smoke");
    assert.deepEqual(checkpoint?.next_steps, ["Verify after restart"]);
  };
  await runDashboard(setup, async url => {
    assert.notEqual(url.port, "3000");
    const { command, args } = read(".mcp.json").mcpServers.gridmind;
    assert.equal(args[0], launcher);
    const client = new Client({ name: "package-smoke", version: "1.0" });
    try {
      await client.connect(new StdioClientTransport({ command, args }));
      const result = await client.callTool({ name: "gridmind_record_memory", arguments: { content: note } });
      assert.ok(!result.isError);
      const checkpoint = await client.callTool({ name: "gridmind_checkpoint",
        arguments: { summary: "Package milestone", next_steps: ["Verify after restart"] } });
      assert.ok(!checkpoint.isError);
      await verify(url);
    } finally { await client.close(); }
  });
  assert.match(execFileSync(process.execPath, [launcher, ...setup, "--no-dashboard"], options), /No client file changes/);
  const original = project;
  project = path.join(root, "Moved repo");
  fs.renameSync(original, project);
  options.cwd = project;
  execFileSync(process.execPath, [launcher, ...setup, "--no-dashboard"], options);
  assert.equal(read(".mcp.json").mcpServers.gridmind.args.at(-1), project);
  // Simulate a platform where npm couldn't build the optional terminal module.
  const terminal = path.join(installed, "node_modules", "node-pty");
  if (fs.existsSync(terminal)) fs.renameSync(terminal, path.join(root, "unavailable-pty"));
  await runDashboard(["dashboard", "--port", "0"], verify);
  console.log("Installed package passed setup, port fallback, MCP handoff, relocation and restart without node-pty.");
} finally {
  if (busy.listening) busy.close();
  fs.rmSync(root, { recursive: true, force: true });
}
