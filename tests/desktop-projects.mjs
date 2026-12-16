import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configureProject, gitAvailable, inspectProject } from "../desktop/projects.mjs";
import { launcher } from "../cli/setup.mjs";

const helper = path.resolve(import.meta.dirname, "../desktop/projects.mjs");

function fixture(t) {
  const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gridmind-desktop-")));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const root = path.join(temp, "My local project");
  fs.mkdirSync(root);
  const git = (...args) => execFileSync("git", args, {
    cwd: root, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1" },
  });
  git("init", "-q");
  return { root, temp, git };
}

function run(args, env = process.env) {
  const result = spawnSync(process.execPath, [helper, ...args], { encoding: "utf8", env, timeout: 15000 });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test("desktop setup previews and applies an optional dashboard-only install in the selected Git root", t => {
  const { root } = fixture(t);
  assert.ok(gitAvailable());
  assert.equal(run(["git"]), true);
  const nested = path.join(root, "nested");
  fs.mkdirSync(nested);
  const inspected = run(["inspect", nested]);
  assert.equal(inspected.path, root);
  assert.equal(inspected.name, path.basename(root));
  assert.equal(inspected.initialized, false);
  assert.deepEqual(inspected.clients.map(c => c.id), ["codex", "claude", "cursor", "opencode"]);
  assert.ok(inspected.clients.every(c => c.label && !c.configured && typeof c.detected === "boolean"));
  const preview = run(["preview", root, "[]"]);
  assert.deepEqual(preview, { changed: [".gridmind/project.json", ".gitignore"], skipped: [] });
  assert.deepEqual(fs.readdirSync(root).sort(), [".git", "nested"]);
  assert.deepEqual(run(["apply", root, "[]"]), preview);
  assert.deepEqual(fs.readdirSync(root).sort(), [".git", ".gitignore", ".gridmind", "nested"]);
  assert.deepEqual(fs.readdirSync(path.join(root, ".gridmind")), ["project.json"]);
  assert.match(fs.readFileSync(path.join(root, ".gitignore"), "utf8"), /^\.gridmind\//);
  assert.equal(inspectProject(nested).initialized, true);
  assert.deepEqual(configureProject(root, [], false), { changed: [], skipped: [] });
});

test("selected clients use the running Node executable and installed launcher, with no PATH lookup at connection time", t => {
  const { root } = fixture(t);
  const before = '{ "mcpServers": { "other": { "command": "leave-me" } } }';
  const config = path.join(root, ".mcp.json");
  fs.writeFileSync(config, before);
  const ids = JSON.stringify(["claude"]);
  const preview = run(["preview", root, ids]);
  assert.deepEqual(preview.changed, [".gridmind/project.json", ".mcp.json", "CLAUDE.md", ".gitignore"]);
  assert.equal(fs.readFileSync(config, "utf8"), before);
  assert.deepEqual(run(["apply", root, ids]), preview);
  const { mcpServers } = JSON.parse(fs.readFileSync(config, "utf8"));
  assert.equal(mcpServers.other.command, "leave-me");
  assert.deepEqual(mcpServers.gridmind, { type: "stdio", command: process.execPath, args: [launcher, "mcp", "--project", root] });
  assert.deepEqual(inspectProject(root).clients.filter(c => c.configured).map(c => c.id), ["claude"]);
  assert.deepEqual(run(["apply", root, ids]).changed, []);
  assert.deepEqual(configureProject(root, ["codex"], false).changed, [".codex/config.toml", "AGENTS.md"]);
  assert.ok(!fs.existsSync(path.join(root, ".cursor")));
  assert.equal(fs.existsSync(path.join(root, "opencode.jsonc")), false);
});

test("detection finds an installed CLI without running the agent or configuring any files", t => {
  const { root, temp } = fixture(t);
  const executable = path.join(temp, process.platform === "win32" ? "claude.CMD" : "claude");
  fs.writeFileSync(executable, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const state = run(["inspect", root], { ...process.env, PATH: temp + path.delimiter + process.env.PATH });
  const claude = state.clients.find(client => client.id === "claude");
  assert.equal(claude.detected, true);
  assert.equal(claude.configured, false);
  assert.deepEqual(fs.readdirSync(root), [".git"]);
});

test("Claude Desktop alone does not enable Claude Code settings on macOS", { skip: process.platform !== "darwin" }, t => {
  const { root, temp } = fixture(t);
  for (const app of ["Claude", "Cursor"]) fs.mkdirSync(path.join(temp, "Applications", app + ".app"), { recursive: true });
  const state = run(["inspect", root], { ...process.env, HOME: temp, PATH: "/usr/bin:/bin" });
  assert.equal(state.clients.find(client => client.id === "claude").detected, false);
  assert.equal(state.clients.find(client => client.id === "cursor").detected, true);
});

test("desktop setup keeps customized MCP connections and reports conflicts in preview", t => {
  const { root } = fixture(t);
  const config = path.join(root, ".mcp.json");
  const original = JSON.stringify({ mcpServers: { gridmind: { command: "manual", args: ["--read-only"] } } });
  fs.writeFileSync(config, original);
  const preview = configureProject(root, ["claude"], true);
  assert.deepEqual(preview.skipped.map(item => item.file), [".mcp.json"]);
  assert.deepEqual(configureProject(root, ["claude"], false), preview);
  assert.equal(fs.readFileSync(config, "utf8"), original);
});

test("invalid projects, client IDs and commands fail before configuration changes", t => {
  const { root, temp } = fixture(t);
  assert.throws(() => configureProject(temp, [], false), /Git repository/);
  assert.throws(() => configureProject(root, ["wrong"], false), /clients/);
  assert.throws(() => configureProject(root, undefined, false), /Invalid/);
  const invalid = spawnSync(process.execPath, [helper, "apply", root, "null"], { encoding: "utf8" });
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stdout, "");
  assert.match(invalid.stderr, /Invalid/);
  const noGit = run(["git"], { ...process.env, PATH: temp });
  assert.equal(noGit, false);
  assert.deepEqual(fs.readdirSync(root), [".git"]);
  assert.ok(!fs.existsSync(path.join(temp, ".gridmind")));
});

test("unregistered Git pointers cannot redirect setup into another checkout", t => {
  const { root, temp } = fixture(t);
  const alias = path.join(temp, "other");
  fs.mkdirSync(alias);
  fs.writeFileSync(path.join(alias, ".git"), "gitdir: " + path.join(root, ".git").replaceAll("\\", "/") + "\n");
  assert.throws(() => configureProject(alias, [], false), /worktree|Git repository/);
  assert.ok(!fs.existsSync(path.join(root, ".gridmind")));
  assert.deepEqual(fs.readdirSync(alias), [".git"]);
});

test("a repository configured to redirect Git to another checkout cannot silently change the target", t => {
  const { root, temp, git } = fixture(t);
  const other = path.join(temp, "redirected");
  fs.mkdirSync(other);
  execFileSync("git", ["init", "-q"], { cwd: other });
  git("config", "core.worktree", other);
  assert.throws(() => configureProject(root, [], false), /elsewhere|Git repository/);
  assert.deepEqual(fs.readdirSync(other), [".git"]);
});

test("a linked Git worktree shares the main store and keeps client settings in its own folder", t => {
  const { root, temp, git } = fixture(t);
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "--allow-empty", "-qm", "initial");
  const workspace = path.join(temp, "linked checkout");
  git("worktree", "add", "-qb", "desktop-fixture", workspace);
  const result = configureProject(workspace, ["codex"], false);
  assert.ok(result.changed.includes(path.join(root, ".gridmind", "project.json")));
  assert.ok(fs.existsSync(path.join(workspace, ".codex", "config.toml")));
  assert.equal(fs.existsSync(path.join(root, ".codex")), false);
  assert.equal(inspectProject(root).initialized, true);
  assert.equal(inspectProject(workspace).initialized, true);
});

test("project data and client configuration do not follow redirected paths", { skip: process.platform === "win32" }, t => {
  const { root, temp } = fixture(t);
  const outside = path.join(temp, "outside");
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(root, ".gridmind"));
  assert.throws(() => configureProject(root, [], false), /symlink/);
  fs.unlinkSync(path.join(root, ".gridmind"));
  fs.symlinkSync(outside, path.join(root, ".codex"));
  const applied = configureProject(root, ["codex"], false);
  assert.deepEqual(applied.skipped.map(item => item.file), [".codex/config.toml"]);
  assert.deepEqual(fs.readdirSync(outside), []);
});
