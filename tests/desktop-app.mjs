import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { _electron as electron } from "playwright-core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const mac = process.platform === "darwin";
const dir = path.resolve(process.env.GRIDMIND_STAGE_DIR || ".test-build/desktop", mac ? "Gridmind-darwin-arm64" : "Gridmind-win32-x64");
const executablePath = path.join(dir, mac ? "Gridmind.app/Contents/MacOS/Gridmind" : "Gridmind.exe");
const resources = path.join(dir, mac ? "Gridmind.app/Contents/Resources" : "resources");
const node = path.join(resources, "runtime", mac ? "node" : "node.exe");
if (!fs.existsSync(executablePath)) throw new Error("Package the desktop app for this machine first.");
const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gridmind desktop ")));
const project = path.join(temp, "Sample project");
const profile = path.join(temp, "profile");
const env = { ...process.env, HOME: temp, USERPROFILE: temp, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1" };
if (mac) env.PATH = "/usr/bin:/bin:/usr/sbin:/sbin";
delete env.ELECTRON_RUN_AS_NODE;
const launch = async () => {
  const desktop = await electron.launch({ executablePath, args: ["--user-data-dir=" + profile], env, timeout: 30000 });
  desktop.process().stderr.on("data", data => {
    if (/Error|Unhandled|Exception/.test(data)) console.error(String(data).slice(-600));
  });
  return desktop;
};
let desktop;
let wizard;
try {
  execFileSync("git", ["init", "-q", project], { env });
  desktop = await launch();
  wizard = await desktop.firstWindow({ timeout: 15000 });
  wizard.setDefaultTimeout(7000);
  await wizard.locator("#choose").waitFor();
  assert.equal(await wizard.evaluate(() => typeof window.require), "undefined");
  assert.equal(await desktop.evaluate(({ app }) => app.getPath("userData")), profile);
  // Substitute only the native OS dialog, leaving the real preload, IPC,
  // bundled Node runtime, config writers and dashboard intact.
  await desktop.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, project);
  await wizard.locator("#choose").click();
  await wizard.locator("#clients input").first().waitFor();
  if (await wizard.locator("#clients input:checked").count()) await wizard.locator("#toggle").click();
  await wizard.locator("#preview").click();
  await wizard.locator("#apply").waitFor();
  assert.match(await wizard.locator("#plan").innerText(), /without configuring any apps/);
  assert.doesNotMatch(await wizard.locator("#preview-files").innerText(), /mcp\.json|config\.toml|opencode\.json/);
  await wizard.locator("#back-apps").click();
  await wizard.locator('#clients input[value="claude"]').check();
  await wizard.screenshot({ path: ".test-build/desktop-setup.png", scale: "css" });
  await wizard.locator("#preview").click();
  await wizard.locator("#apply").waitFor();
  assert.match(await wizard.locator("#preview-files").innerText(), /\.mcp.json/);
  assert.deepEqual(fs.readdirSync(project), [".git"]);
  await wizard.locator("#apply").click();
  await wizard.locator("#open").waitFor();
  const config = JSON.parse(fs.readFileSync(path.join(project, ".mcp.json"))).mcpServers.gridmind;
  assert.equal(config.command, node);
  assert.ok(config.args[0].startsWith(resources));
  assert.ok(!fs.existsSync(path.join(project, ".cursor")));
  const id = JSON.parse(fs.readFileSync(path.join(project, ".gridmind/project.json"))).id;
  const ready = desktop.waitForEvent("window", { timeout: 20000 });
  await wizard.locator("#open").click();
  const dashboard = await ready;
  await dashboard.getByText("Open memory", { exact: true }).first().waitFor({ timeout: 12000 });
  assert.ok(dashboard.url().endsWith("/projects/" + id));
  assert.equal(await dashboard.evaluate(() => typeof window.gridmind), "undefined");
  const url = new URL(dashboard.url());
  assert.equal((await fetch(url.origin + "/api/projects")).status, 403);
  assert.equal(await dashboard.evaluate(async () => (await fetch("/api/projects")).status), 200);
  console.log("Native setup preview, selected client, project identity and dashboard access checks passed.");
  await dashboard.close();
  await wizard.locator("#recent-list .recent").waitFor();
  await desktop.close();
  desktop = null;
  const client = new Client({ name: "desktop-test", version: "1" });
  try {
    await client.connect(new StdioClientTransport({ command: config.command, args: config.args }));
    const saved = await client.callTool({ name: "gridmind_checkpoint", arguments: { summary: "Saved while Gridmind was closed" } });
    assert.ok(!saved.isError);
  } finally { await client.close(); }
  desktop = await launch();
  wizard = await desktop.firstWindow({ timeout: 15000 });
  const reopened = desktop.waitForEvent("window", { timeout: 20000 });
  await wizard.getByRole("button", { name: /Open Sample project/ }).click({ timeout: 8000 });
  const page = await reopened;
  await page.getByText("Open memory", { exact: true }).first().click({ timeout: 12000 });
  await page.getByText("Saved while Gridmind was closed", { exact: true }).first().waitFor({ timeout: 8000 });
  console.log("Independent MCP checkpoint and native relaunch from recent project passed.");
} catch (error) {
  if (wizard && !wizard.isClosed()) console.error((await wizard.locator("body").innerText({ timeout: 1000 }).catch(() => "")).slice(0, 700));
  throw error;
} finally {
  await desktop?.close();
  fs.rmSync(temp, { recursive: true, force: true });
}
