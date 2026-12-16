import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { clientNames, initialize, doctor, launcher } from "../cli/setup.mjs";

function project(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gridmind client setup ")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function configured(root) {
  return doctor(root).clients.filter((client) => client.configured).map((client) => client.name);
}

test("client selection limits both settings and guidance, then adds later selections without duplicates", (t) => {
  const root = project(t);
  const preview = initialize(root, true, ["cursor"]);
  assert.deepEqual(preview.changed, [".cursor/mcp.json", ".cursor/rules/gridmind.mdc", ".gitignore"]);
  assert.equal(preview.opencode_version, null);
  assert.deepEqual(fs.readdirSync(root), []);
  const first = initialize(root, false, ["cursor", "cursor"]);
  assert.deepEqual(first.changed, preview.changed);
  assert.deepEqual(fs.readdirSync(root).sort(), [".cursor", ".gitignore", ".gridmind"]);
  assert.deepEqual(configured(root), ["cursor"]);
  assert.deepEqual(initialize(root, false, ["claude"]).changed, [".mcp.json", "CLAUDE.md"]);
  assert.deepEqual(initialize(root, false, ["codex"]).changed, [".codex/config.toml", "AGENTS.md"]);
  assert.deepEqual(initialize(root, false, ["opencode"]).changed, ["opencode.jsonc"]);
  assert.deepEqual(configured(root), clientNames);
  const again = initialize(root);
  assert.deepEqual(again.changed, []);
  assert.deepEqual(again.skipped, []);
  assert.equal(again.project_id, first.project_id);
});

test("invalid or empty selections stop before creating project state", (t) => {
  const root = project(t);
  for (const clients of [[], ["codex", "unknown"], ["cursor", ""], "claude", null]) {
    assert.throws(() => initialize(root, false, clients), /Select one or more clients/);
    assert.deepEqual(fs.readdirSync(root), []);
  }
});

test("setup repairs generated entries copied across devices and doctor reads escaped paths", (t) => {
  const root = project(t);
  const old = ["C:\\Program Files\\nodejs\\node.exe", "C:\\Gridmind\\bin\\gridmind.mjs", "mcp", "--project", "C:\\project"];
  const claude = path.join(root, ".mcp.json");
  const opencode = path.join(root, "opencode.jsonc");
  const original = JSON.stringify({ mcpServers: { gridmind: { type: "stdio", command: old[0], args: old.slice(1) } } });
  fs.writeFileSync(claude, original);
  fs.writeFileSync(opencode, JSON.stringify({ mcp: { servers: { gridmind: { type: "local", command: old } } } }));
  assert.deepEqual(configured(root), []);
  const result = initialize(root, false, ["claude", "opencode"]);
  assert.deepEqual(result.skipped, []);
  assert.deepEqual(configured(root), ["claude", "opencode"]);
  const backups = path.join(root, ".gridmind", "backups");
  assert.equal(fs.readFileSync(path.join(backups, fs.readdirSync(backups)[0], ".mcp.json"), "utf8"), original);
  const escaped = (text) => text.replaceAll("/", "\\/").replaceAll("g", "\\u0067");
  fs.writeFileSync(claude, escaped(fs.readFileSync(claude, "utf8")));
  assert.deepEqual(configured(root), ["claude", "opencode"]);
  assert.deepEqual(initialize(root, false, ["claude", "opencode"]).changed, []);
});

test("setup preserves custom commands, restricted flags and incomplete configurations", (t) => {
  const root = project(t);
  const file = path.join(root, ".mcp.json");
  const stdio = { type: "stdio", command: process.execPath, args: [launcher, "mcp", "--project", root] };
  for (const server of [
    { ...stdio, command: "other" }, { ...stdio, args: [...stdio.args, "--read-only"] },
    { ...stdio, args: [launcher, "mcp"] }, { ...stdio, env: { EXTRA: "keep" } }, null,
  ]) {
    const config = JSON.stringify({ mcpServers: { gridmind: server } });
    fs.writeFileSync(file, config);
    const result = initialize(root, false, ["claude"]);
    assert.deepEqual(result.skipped.map((item) => item.file), [".mcp.json"]);
    assert.equal(fs.readFileSync(file, "utf8"), config);
  }
  fs.writeFileSync(file, JSON.stringify({ comment: launcher }));
  assert.deepEqual(configured(root), []);
});

test("a restricted Codex server stays restricted on subsequent setup", (t) => {
  const root = project(t);
  initialize(root, false, ["codex"]);
  const file = path.join(root, ".codex", "config.toml");
  const restricted = fs.readFileSync(file, "utf8").replace(/^(args = .*)\]$/m, '$1,"--read-only"]');
  fs.writeFileSync(file, restricted);
  const result = initialize(root, false, ["codex"]);
  assert.deepEqual(result.skipped.map((item) => item.file), [".codex/config.toml"]);
  assert.equal(fs.readFileSync(file, "utf8"), restricted);
  assert.deepEqual(configured(root), ["codex"]);
});

test("OpenCode alone gets shared guidance and respects an existing V1 setup", (t) => {
  const root = project(t);
  fs.writeFileSync(path.join(root, "opencode.json"), '{"mcp":{"other":{"type":"local","command":["other"]}}}');
  const result = initialize(root, false, ["opencode"]);
  assert.deepEqual(result.changed, ["opencode.json", "AGENTS.md", ".gitignore"]);
  assert.equal(result.opencode_version, 1);
  assert.deepEqual(configured(root), ["opencode"]);
});
