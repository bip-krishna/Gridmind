// Run with the bundled Node executable. Project MCP files must refer to this
// runtime even if the user closes Gridmind or has no system Node installation.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { projectInfo } from "../cli/project.mjs";
import { doctor, initialize } from "../cli/setup.mjs";

const labels = { codex: "Codex", claude: "Claude Code", cursor: "Cursor", opencode: "OpenCode" };

function git(...args) {
  return execFileSync("git", args, {
    stdio: ["ignore", "pipe", "ignore"], encoding: "utf8", timeout: 3000, windowsHide: true,
  });
}

export function gitAvailable() {
  try { return git("--version").startsWith("git version "); }
  catch { return false; }
}

function desktopAppFound(id) {
  // Claude Desktop uses separate app-level settings. It is not Claude Code.
  if (id === "claude") return false;
  const name = labels[id];
  if (process.platform === "darwin") {
    return ["/Applications", path.join(os.homedir(), "Applications")]
      .some(dir => fs.existsSync(path.join(dir, name + ".app")));
  }
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA;
    const folders = [local, local && path.join(local, "Programs"), process.env.ProgramFiles, process.env["ProgramFiles(x86)"]];
    return folders.some(dir => dir && fs.existsSync(path.join(dir, name, name + ".exe")));
  }
  return false;
}

function selectedProject(directory) {
  if (typeof directory !== "string" || !path.isAbsolute(directory) || !fs.statSync(directory, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error("Choose an existing project folder.");
  }
  let root;
  try {
    root = fs.realpathSync(git("-C", directory, "rev-parse", "--show-toplevel").replace(/\r?\n$/, ""));
  } catch {
    if (!gitAvailable()) throw new Error("Install Git and restart Gridmind to open a project.");
    throw new Error("Choose a Git repository that you can open on this computer.");
  }
  const relative = path.relative(root, fs.realpathSync(directory));
  if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
    throw new Error("The selected folder points to a Git workspace elsewhere. Choose that workspace directly.");
  }
  const marker = fs.lstatSync(path.join(root, ".git"), { throwIfNoEntry: false });
  if (!marker || marker.isSymbolicLink()) throw new Error("Choose a checkout with its own Git directory or worktree file.");
  const info = projectInfo(root);
  const home = fs.realpathSync(os.homedir());
  for (const folder of [root, info.root]) {
    if (folder === path.dirname(folder) || path.relative(home, folder) === "") {
      throw new Error("Choose a project folder within your drive or home directory.");
    }
  }
  // Only a registered linked worktree may use a store outside the selected
  // repository. An arbitrary .git pointer must not redirect setup writes.
  if (root !== info.root) {
    const worktrees = git("-C", info.root, "worktree", "list", "--porcelain", "-z").split("\0");
    if (!worktrees.some(entry => entry.startsWith("worktree ") && path.relative(root, entry.slice(9)) === "")) {
      throw new Error("This folder is not a registered worktree of its main repository.");
    }
  }
  for (const name of ["backups", "gridmind.db-shm", "gridmind.db-wal", "gridmind.db-journal"]) {
    if (fs.lstatSync(path.join(info.directory, name), { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error("Gridmind data and backup files must not be symlinks.");
    }
  }
  return { root, info };
}

export function inspectProject(directory) {
  const { root, info } = selectedProject(directory);
  const { clients } = doctor(root);
  return {
    path: root, name: path.basename(root), initialized: !!info.id,
    clients: clients.map(({ name, cliFound, configured }) => ({
      id: name, label: labels[name], detected: cliFound || desktopAppFound(name), configured,
    })),
  };
}

export function configureProject(directory, clientIds, dryRun) {
  if (!Array.isArray(clientIds) || typeof dryRun !== "boolean") throw new Error("Invalid project setup request.");
  const { root, info } = selectedProject(directory);
  const { changed, skipped } = initialize(root, dryRun, clientIds, { allowNoClients: true });
  if (!info.id) changed.unshift(info.root === root ? ".gridmind/project.json" : path.join(info.directory, "project.json"));
  return { changed, skipped };
}

function main([action, directory, selection, ...extra]) {
  if (!extra.length) {
    if (action === "git" && directory === undefined) return gitAvailable();
    if (action === "inspect" && selection === undefined) return inspectProject(directory);
    if ((action === "preview" || action === "apply") && selection !== undefined) {
      return configureProject(directory, JSON.parse(selection), action === "preview");
    }
  }
  throw new Error("Expected git, inspect, preview or apply.");
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(main(process.argv.slice(2)))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
