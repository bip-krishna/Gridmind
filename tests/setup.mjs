import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { launcher } from "../cli/setup.mjs";

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gridmind setup ")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const run = (...args) => spawnSync(process.execPath, [launcher, ...args], {
    cwd: root, timeout: 15000, encoding: "utf8", env: { ...process.env, CI: "1" },
  });
  return { root, run };
}

test("setup validates every option before configuring the project", t => {
  const { root, run } = fixture(t);
  for (const params of [["--clients", "codex,unknown"], ["--port", "65536"], ["--port", "-1"], ["--dryrun"],
    ["--project"], ["--clients", "claude", "--clients", "cursor"], ["--project", path.join(root, "missing")]]) {
    const result = run("setup", ...params);
    assert.equal(result.status, 1, JSON.stringify(params));
    assert.match(result.stderr, /Gridmind:/);
  }
  assert.match(run("dashboard", "--no-open").stderr, /gridmind setup/);
  assert.deepEqual(fs.readdirSync(root), []);
});

test("preview stays read-only and setup is repeatable for a client subset", t => {
  const { root, run } = fixture(t);
  const options = ["--project", root, "--clients", "codex,cursor", "--no-dashboard"];
  const plan = run("setup", ...options, "--dry-run");
  assert.equal(plan.status, 0, plan.stderr);
  assert.match(plan.stdout, /Would create .*project.json/);
  assert.match(plan.stdout, /\.codex\/config.toml/);
  assert.doesNotMatch(plan.stdout, /CLAUDE.md/);
  assert.deepEqual(fs.readdirSync(root), []);
  const first = run("setup", ...options);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /Configured codex, cursor/);
  assert.ok(!fs.existsSync(path.join(root, ".mcp.json")));
  const manifest = path.join(root, ".gridmind", "project.json");
  const before = fs.readFileSync(manifest, "utf8");
  assert.match(run("setup", ...options).stdout, /No client file changes/);
  assert.equal(fs.readFileSync(manifest, "utf8"), before);
  assert.ok(!fs.existsSync(path.join(root, ".gridmind", "backups")));
  const status = JSON.parse(run("doctor").stdout);
  assert.deepEqual(status.clients.filter(c => c.configured).map(c => c.name), ["codex", "cursor"]);
});

test("a non-Git folder gets memory without starting a server", t => {
  const { run } = fixture(t);
  const result = run("setup", "--clients", "claude", "--no-open");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Only project memory/);
  assert.match(run("dashboard").stderr, /needs a Git repository/);
});

test("setup refuses redirected project data and backup destinations", { skip: process.platform === "win32" }, t => {
  const { root, run } = fixture(t);
  const data = path.join(root, ".gridmind");
  const other = path.join(root, "elsewhere");
  fs.mkdirSync(data);
  fs.mkdirSync(other);
  fs.symlinkSync(other, path.join(data, "backups"));
  fs.writeFileSync(path.join(root, "AGENTS.md"), "Original\n");
  const command = ["setup", "--clients", "codex", "--no-dashboard"];
  assert.match(run(...command).stderr, /Backup directory must not be a symlink/);
  assert.equal(fs.readFileSync(path.join(root, "AGENTS.md"), "utf8"), "Original\n");
  assert.deepEqual(fs.readdirSync(other), []);
  fs.symlinkSync(path.join(other, "missing"), path.join(data, "gridmind.db"));
  assert.match(run(...command).stderr, /database must not be a symlink/);
  assert.deepEqual(fs.readdirSync(other), []);
});
