import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { clientNames, doctor, initialize } from "./setup.mjs";
import { projectInfo } from "./project.mjs";
import { prepareDashboard, startDashboard } from "./dashboard.mjs";

export const setupHelp = `  gridmind setup [--project <folder>] [--clients codex,claude,cursor,opencode]
                 [--dry-run] [--no-dashboard] [--no-open] [--port <number>]
  gridmind dashboard [--project <folder>] [--no-open] [--port <number>]

Setup prepares all four project integrations unless you choose specific clients.
Use --dry-run to preview changes or --no-dashboard for project memory alone.
Dashboard reopens an initialized Git project without changing client settings.`;

export async function onboard(command, args) {
  if (args.includes("--help")) return console.log(setupHelp);
  if (Number(process.versions.node.split(".")[0]) < 22) throw new Error("Install Node.js 22 or newer.");
  const setup = command === "setup";
  const flags = new Set(["--no-open", ...(setup ? ["--no-dashboard", "--dry-run"] : [])]);
  const fields = new Set(["--project", "--port", ...(setup ? ["--clients"] : [])]);
  const options = new Map();
  for (let index = 0; index < args.length; index++) {
    const key = args[index];
    if (options.has(key)) throw new Error(`Repeated option ${key}`);
    if (flags.has(key)) options.set(key, true);
    else if (fields.has(key)) {
      const value = args[++index];
      if (!value || value.startsWith("--")) throw new Error(`${key} requires a value`);
      options.set(key, value);
    } else throw new Error(`Unknown option ${key}. Run gridmind ${command} --help.`);
  }
  const clients = options.get("--clients")?.split(",").map(name => name.trim()) ?? clientNames;
  if (clients.some(name => !clientNames.includes(name))) throw new Error(`Choose clients from ${clientNames.join(", ")}.`);
  const value = options.get("--port");
  if (value !== undefined && (!/^\d+$/.test(value) || Number(value) > 65535)) throw new Error("--port must be an integer from 0 to 65535");
  const directory = (options.get("--project") ?? process.cwd()).replace(/^~(?=[/\\]|$)/, () => os.homedir());
  if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()) throw new Error(`Choose an existing project folder. Could not find ${directory}`);
  const info = projectInfo(directory);
  if (!setup && !info.id) throw new Error("Run gridmind setup in this project first.");
  const git = fs.existsSync(path.join(info.root, ".git"));
  const dashboard = !options.has("--no-dashboard") && git;
  if (!setup && !git) throw new Error("The dashboard needs a Git repository. Project memory is still available.");
  const preview = options.has("--dry-run");
  if (dashboard && !preview) prepareDashboard();
  if (setup) {
    const result = initialize(directory, preview, clients);
    console.log(`${preview ? "Preview" : "Project"} — ${result.root}`);
    const heading = preview ? "Would update" : "Updated";
    if (preview && !info.id) console.log(`Would create ${path.join(info.directory, "project.json")}`);
    console.log(result.changed.length ? `${heading} ${result.changed.join(", ")}` : "No client file changes needed.");
    for (const { file, reason } of result.skipped) console.warn(`Skipped ${file} — ${reason}`);
    if (preview) return console.log(`No project files changed.${dashboard ? " Setup will open the local dashboard." : ""}`);
    const configured = doctor(directory).clients.filter(c => clients.includes(c.name) && c.configured);
    if (configured.length) {
      console.log(`Configured ${configured.map(c => c.name).join(", ")}. Reopen your client and accept its project trust prompt.`);
      console.log("Ask it to call gridmind_get_context to verify the connection.");
    } else console.warn("No selected client is configured. Review the skipped files above.");
    if (!git && !options.has("--no-dashboard")) console.log("This folder has no Git repository. Only project memory was set up.");
    info.id = result.project_id;
  }
  if (dashboard) await startDashboard(info, { port: value === undefined ? undefined : Number(value), open: !options.has("--no-open") });
}
