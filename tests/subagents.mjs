// Production HTTP routes and the isolated CLI stubs from tests/run-integration.mjs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import Database from "better-sqlite3";

const { GRIDMIND_TEST_SERVER_PID, GRIDMIND_DATA_DIR, GRIDMIND_API, GRIDMIND_TEST_PID_FILE } = process.env;
assert.ok(GRIDMIND_TEST_SERVER_PID && GRIDMIND_TEST_PID_FILE, "Use npm run test:integration -- --suite subagents");
const db = new Database(path.join(GRIDMIND_DATA_DIR, "gridmind.db"), { readonly: true });
const tokenFor = (id) => db.prepare("SELECT token FROM sessions WHERE id = ?").get(id).token;

async function call(url, body, status = 200, method = body ? "POST" : "GET", token) {
  const res = await fetch(GRIDMIND_API + url, {
    method, headers: { "Content-Type": "application/json", ...(token && { Authorization: "Bearer " + token }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  assert.equal(res.status, status, method + " " + url + " returned " + res.status);
  return res.json();
}
async function delivered(session) {
  const file = GRIDMIND_TEST_PID_FILE + "." + session.id;
  for (let i = 0; i < 100; i++) {
    if (fs.existsSync(file) && fs.statSync(file).size) return fs.readFileSync(file, "utf8");
    await delay(20);
  }
  throw new Error("Fixture CLI did not receive a prompt");
}
async function project(name) {
  const repo = fs.mkdtempSync(path.join(process.env.TMPDIR, "subagent-"));
  execFileSync("git", ["init", "-q"], { cwd: repo });
  execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=test@example.test", "commit", "--allow-empty", "-qm", "initial"], { cwd: repo });
  const { project } = await call("/api/projects", { name, repo_path: repo }, 201);
  return "/api/projects/" + project.id;
}
const base = await project("Profiles");
const other = await project("Unrelated");
const setup = base + "/agentsetup", runs = base + "/agents", tasks = base + "/tasks";
const profile = { name: "Reviewer", agent_type: "codex", role: "reviewer" };
const taskPolicy = { context_level: "task", permissions: ["git.read"] };
const projectPolicy = { context_level: "project", permissions: ["memory.write", "context.write"] };
const promptPolicy = { context_level: "prompt", permissions: [] };
for (const policy of [
  null, { ...taskPolicy, context_level: "unlimited" }, { ...taskPolicy, permissions: ["git.push"] },
  { ...taskPolicy, permissions: ["git.read", "git.read"] }, { ...promptPolicy, permissions: ["task.update"] },
  { ...taskPolicy, permissions: ["context.write"] },
]) await call(setup, { ...profile, policy }, 400);
const { agent } = await call(setup, profile, 201);
assert.deepEqual(agent.policy, taskPolicy);
const assigned_agent = "agent:" + agent.id;
await call(other + "/tasks", { title: "Foreign assignment", assigned_agent }, 400);
await call(other + "/agents", { agentConfigId: agent.id, prompt: "foreign" }, 404);
await call(setup, { agentId: agent.id, role: "master" }, 400, "PATCH");
await call(runs, { agentConfigId: agent.id, role: "master", prompt: "escalate" }, 400);
await call(runs, { agentConfigId: agent.id, policy: projectPolicy, prompt: "escalate" }, 400);
await call(setup, { ...profile, name: "Lead", role: "master" }, 201);
const { session: parent } = await call(runs, { role: "master", prompt: "PARENT_ONLY" }, 201);
assert.match(await delivered(parent), /Reviewer.*reviewer.*task context/);
const asLead = (endpoint, body, status) => call("/api/internal/" + endpoint, body, status, "POST", parent.token);
await asLead("context", { key: "example", value: "PROJECT_SETTING" }, 200);
await asLead("memory", { scope: "project_shared", type: "fact", source: "agent", content: "SHARED_NOTE" }, 201);
await asLead("decisions", { title: "DESIGN_CHOICE", body: "Example" }, 201);
const { task } = await call(tasks, { title: "ASSIGNED_TITLE", description: "TASK_DETAILS", assigned_agent }, 201);
await asLead("memory", { scope: "task", task_id: task.id, type: "fact", source: "agent", content: "ASSIGNED_NOTE" }, 201);
const input = { taskId: task.id, parentSessionId: parent.id, prompt: "Review changes" };
const responses = await Promise.all([1, 2].map(() => fetch(GRIDMIND_API + runs, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
})));
assert.deepEqual(responses.map((r) => r.status).sort(), [201, 409]);
const child = (await responses.find((r) => r.ok).json()).session;
assert.equal(child.agent_config_id, agent.id);
assert.equal(child.parent_session_id, parent.id);
assert.equal(child.role, "reviewer");
assert.equal(child.agent_type, "codex");
assert.equal("token" in child, false);
assert.equal((await call(tasks)).tasks[0].assigned_agent, assigned_agent);
const taskPrompt = await delivered(child);
assert.ok(taskPrompt.startsWith(agent.id + "\n"));
assert.match(taskPrompt, /\.gridmind-worktrees/);
for (const needle of ["ASSIGNED_TITLE", "TASK_DETAILS", "ASSIGNED_NOTE", "/git/status"]) assert.ok(taskPrompt.includes(needle), needle);
assert.doesNotMatch(taskPrompt, /PROJECT_SETTING|SHARED_NOTE|DESIGN_CHOICE|PARENT_ONLY|\/git\/commit/);

const token = tokenFor(child.id);
await call(setup, undefined, 403, "GET", token);
await call(runs, { prompt: "attempt restart" }, 403, "POST", token);
await call("/api/internal/context", { key: "x", value: "y" }, 403, "POST", token);
await call(runs, { agentConfigId: agent.id, parentSessionId: child.id, prompt: "recursive" }, 400);
const next = { agentConfigId: agent.id, prompt: "Check the result" };
await call(setup, { agentId: agent.id, policy: projectPolicy, name: "Renamed" }, 200, "PATCH");
const { session: broad } = await call(runs, next, 201);
const broadPrompt = await delivered(broad);
for (const item of ["PROJECT_SETTING", "SHARED_NOTE", "DESIGN_CHOICE", "POST /context"]) assert.ok(broadPrompt.includes(item), item);
assert.doesNotMatch(broadPrompt, /ASSIGNED_NOTE|TASK_DETAILS|PARENT_ONLY/);
await call("/api/internal/context", { key: "x", value: "y" }, 200, "POST", tokenFor(broad.id));
await call(setup, { agentId: agent.id, policy: promptPolicy }, 200, "PATCH");
const { task: hidden } = await call(tasks, { title: "HIDDEN_TITLE", description: "HIDDEN_TASK" }, 201);
const { session: minimal } = await call(runs, { ...next, taskId: hidden.id }, 201);
assert.doesNotMatch(await delivered(minimal), /HIDDEN_|PROJECT_SETTING|SHARED_NOTE|DESIGN_CHOICE|\/memory|\/context|\/tasks|\/handoffs/);
await call("/api/internal/context", undefined, 403, "GET", tokenFor(minimal.id));
await call(setup + "?agentId=" + agent.id, undefined, 200, "DELETE");
await call(runs, next, 404);
const snapshot = (await call(runs + "?sessionId=" + child.id)).session;
assert.equal(snapshot.agent_name, "Reviewer");
assert.deepEqual(snapshot.policy, taskPolicy);
assert.equal("token" in snapshot, false);
await call("/api/internal/context", { key: "x", value: "y" }, 403, "POST", token);
const summary = (await call(runs + "?summary=1")).sessions;
assert.equal(summary.length, 4);
assert.ok(summary.every((item) => !("token" in item || "output" in item || "prompt" in item)));
db.close();
console.log("PASSED profile policy, assignment, launch, context isolation, lineage and duplicate claim");
