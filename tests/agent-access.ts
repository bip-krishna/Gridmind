import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  createDecision, createHandoff, createMemory, createProject, createSession, createTask, dataDir,
  getTask, listContext, listDecisions, listMemories, setContext, updateProject, updateSession, updateTask,
} from "../src/lib/db";
import type { AgentPolicy } from "../src/lib/agent-policy";
import { GET as identity } from "../src/app/api/internal/session/route";
import { GET as task } from "../src/app/api/internal/tasks/[id]/route";
import { GET as taskStatus, POST as updateStatus } from "../src/app/api/internal/tasks/[id]/status/route";
import { POST as event } from "../src/app/api/internal/events/route";
import { POST as checkpoint } from "../src/app/api/internal/checkpoints/route";
import { listSharedCheckpoints } from "../src/lib/checkpoints";
import { POST as result } from "../src/app/api/internal/sessions/[id]/result/route";
import { POST as decision } from "../src/app/api/internal/decisions/route";
import { GET as context, POST as writeContext } from "../src/app/api/internal/context/route";
import { GET as memory, POST as writeMemory } from "../src/app/api/internal/memory/route";
import { PATCH as patchMemory } from "../src/app/api/internal/memory/[id]/route";
import { POST as archive } from "../src/app/api/internal/memory/[id]/archive/route";
import { GET as search, POST as query } from "../src/app/api/internal/memory/retrieve/route";
import { GET as dashboard } from "../src/app/api/projects/[id]/memory/context/route";
import { GET as handoffs, POST as handoff } from "../src/app/api/internal/handoffs/route";
import { GET as readHandoff } from "../src/app/api/internal/handoffs/[id]/route";
import { POST as accept } from "../src/app/api/internal/handoffs/[id]/accept/route";
import { GET as branches } from "../src/app/api/internal/git/branches/route";
import { GET as history } from "../src/app/api/internal/git/log/route";
import { GET as gitStatus } from "../src/app/api/internal/git/status/route";
import { POST as diff } from "../src/app/api/internal/git/diff/route";
import { POST as commit } from "../src/app/api/internal/git/commit/route";
import { GET as issues } from "../src/app/api/internal/github/issues/route";
import { POST as importIssue } from "../src/app/api/internal/github/issue-to-task/route";
import { POST as pr } from "../src/app/api/internal/github/pr/route";

type Handler = (req: Request, route: { params: Promise<{ id: string }> }) => Promise<Response>;

function fixture(project: string) {
  assert.ok(process.env.GRIDMIND_DATA_DIR, "Run via tests/run-unit.mjs using a disposable database");
  const repo = path.join(dataDir(), project);
  const assigned = project + "-task", other = project + "-other";
  createProject({ id: project, name: "Hidden project", repo_path: repo });
  createTask(project, { id: assigned, title: "My task" });
  createTask(project, { id: other, title: "Hidden source task" });
  const session = (name: string, policy: AgentPolicy | null, taskId = assigned) => {
    const id = project + "-" + name;
    return createSession(project, {
      id, policy, task_id: taskId, agent_config_id: policy ? "profile" : undefined,
      agent_type: "codex", role: "worker", title: "My task", prompt: "Fixture", token: "fixture-token-" + id,
    }).id;
  };
  return { repo, assigned, other, session };
}

async function call(handler: Handler, session: string, options: {
  id?: string; query?: string; body?: unknown; status?: number;
} = {}) {
  const req = new Request("http://localhost/api/internal/test" + (options.query ?? ""), {
    method: options.body === undefined ? "GET" : handler === patchMemory ? "PATCH" : "POST",
    headers: { Authorization: "Bearer fixture-token-" + session, "Content-Type": "application/json" },
    body: JSON.stringify(options.body),
  });
  const response = await handler(req, { params: Promise.resolve({ id: options.id ?? session }) });
  const body = await response.json();
  assert.equal(response.status, options.status ?? 200, JSON.stringify(body));
  assert.doesNotMatch(JSON.stringify(body), /fixture-token-/);
  return body;
}

test("prompt-only sessions can report work without receiving task or project data", async () => {
  const project = "prompt";
  const { assigned, session } = fixture(project);
  const agent = session("worker", { context_level: "prompt", permissions: [] });
  const info = await call(identity, agent);
  assert.equal(info.agent_config_id, "profile");
  assert.equal(info.policy.context_level, "prompt");
  assert.equal(info.task, null);
  assert.equal(info.project, null);
  assert.equal(info.title, null);
  for (const handler of [task, taskStatus, context, memory, search, handoffs, readHandoff]) {
    await call(handler, agent, { id: assigned, status: 403 });
  }
  await call(query, agent, { body: {}, status: 403 });
  await call(dashboard, agent, { id: project, status: 403 });
  await call(event, agent, { body: { type: "agent:progress" } });
  const body = { summary: "Session summary", decisions: ["Session decision"] };
  await call(result, agent, { body, id: "different-session", status: 403 });
  const response = await call(result, agent, { body });
  assert.equal(response.session.result_summary, body.summary);
  assert.deepEqual(response.session.result_decisions, body.decisions);
  assert.deepEqual(listDecisions(project), []);
  assert.deepEqual(listMemories(project), []);
});

test("task context excludes other task titles, decisions, shared memory and other private notes across all reads", async () => {
  const project = "visibility";
  const { assigned, other, session } = fixture(project);
  const agent = session("worker", { context_level: "task", permissions: ["memory.write"] });
  const source = session("sender", null, other);
  setContext(project, "architecture", "Hidden setting");
  createDecision(project, { id: "rule", title: "Hidden decision", body: "Hidden body" });
  createHandoff(project, {
    id: "inbound", source_session_id: source, source_task_id: other, target_task_id: assigned,
    summary: "Incoming work", completed_work: "Done",
  });
  const note = { source: "agent", type: "note" } as const;
  createMemory(project, { ...note, id: "a", scope: "task", task_id: assigned, content: "My task memory" });
  createMemory(project, { ...note, id: "b", scope: "agent_private", session_id: agent, content: "My notes" });
  createMemory(project, { ...note, id: "c", scope: "task", task_id: other, content: "Hidden task memory" });
  createMemory(project, { ...note, id: "d", scope: "agent_private", session_id: source, content: "Hidden notes" });
  createMemory(project, { ...note, id: "e", scope: "project_shared", content: "Hidden shared memory" });

  const details = await call(context, agent);
  assert.match(details.handoffsBrief, /Incoming work/);
  assert.deepEqual(details.context, []);
  assert.deepEqual(details.decisions, []);
  for (const response of [
    details, await call(memory, agent), await call(search, agent),
    await call(query, agent, { body: { query: "Hidden" } }), await call(dashboard, agent, { id: project }),
  ]) {
    assert.doesNotMatch(JSON.stringify(response), /Hidden/);
    assert.deepEqual(response.memories.map((m: { id: string }) => m.id).sort(), ["a", "b"]);
  }
  await call(task, agent, { id: other, status: 403 });
  await call(search, agent, { query: "?scope=project_shared", status: 403 });
  await call(query, agent, { body: { scopes: ["task", "project_shared"] }, status: 403 });
  await call(query, agent, { body: { task_id: other }, status: 403 });
  for (const id of ["c", "d", "e"]) {
    await call(patchMemory, agent, { id, body: { content: "edit" }, status: 403 });
    await call(archive, agent, { id, body: {}, status: 403 });
  }
  await call(writeMemory, agent, { body: { ...note, scope: "project_shared", content: "deny" }, status: 403 });
  await call(writeMemory, agent, { body: { ...note, scope: "task", task_id: assigned, content: "allow" }, status: 201 });
  await call(patchMemory, agent, { id: "b", body: { content: "edit" } });
  await call(archive, agent, { id: "b", body: {} });
});

test("project visibility grants no write, Git or GitHub operations by itself", async () => {
  const project = "access";
  const { assigned, session } = fixture(project);
  const agent = session("viewer", { context_level: "project", permissions: [] });
  const writer = session("writer", { context_level: "project", permissions: ["decisions.write", "memory.write"] });
  for (const handler of [updateStatus, decision, writeContext, writeMemory, patchMemory, archive, accept, handoff, diff, commit, importIssue, pr]) {
    await call(handler, agent, { id: assigned, body: {}, status: 403 });
  }
  for (const handler of [branches, history, gitStatus, issues]) await call(handler, agent, { status: 403 });
  await call(result, writer, { body: { summary: "Published", decisions: ["Shared decision"] } });
  const details = await call(context, agent);
  assert.match(details.contextBrief, /Published/);
  assert.match(details.contextBrief, /Shared decision/);
  await call(writeContext, writer, { body: { key: "k", value: "v" }, status: 403 });
});

test("task status, handoffs and Git commits cannot implicitly publish shared context or memories", async () => {
  const project = "actions";
  const { assigned, other, session, repo } = fixture(project);
  const agent = session("worker", { context_level: "task", permissions: ["task.update", "handoffs.write", "git.commit"] });
  fs.mkdirSync(repo);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo });
  git("init", "-q");
  git("config", "user.email", "fixture@example.test");
  git("config", "user.name", "Fixture");
  git("config", "commit.gpgSign", "false");
  fs.writeFileSync(path.join(repo, "fixture.txt"), "Test\n");
  updateTask(project, assigned, { session_id: agent, worktree_path: repo, status: "in_progress" });
  await call(gitStatus, agent, { status: 403 });
  await call(commit, agent, { body: { message: "Test commit" }, status: 201 });
  await call(handoff, agent, { body: { target_task_id: other, summary: "Test", completed_work: "Done" }, status: 201 });
  await call(updateStatus, agent, { id: assigned, body: { status: "done" } });
  assert.deepEqual(listMemories(project), []);
  assert.deepEqual(listContext(project), []);
});

test("importing an issue without GitHub read access returns only a receipt", async () => {
  const project = "import";
  const { session } = fixture(project);
  const agent = session("importer", { context_level: "prompt", permissions: ["github.import"] });
  updateProject(project, { github_repo: "fixture/repo" });
  const originalFetch = globalThis.fetch, token = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = "fixture-only";
  globalThis.fetch = async (url) => {
    assert.equal(String(url), "https://api.github.com/repos/fixture/repo/issues/9");
    return Response.json({ number: 9, title: "Hidden issue", html_url: "https://example.test/9", labels: [] });
  };
  try {
    await call(issues, agent, { status: 403 });
    const receipt = await call(importIssue, agent, { body: { issue_number: 9 }, status: 201 });
    assert.deepEqual(receipt.task, { id: receipt.task.id, issue_number: 9 });
    assert.equal(getTask(project, receipt.task.id)?.title, "GH-9: Hidden issue");
  } finally {
    globalThis.fetch = originalFetch;
    if (token === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = token;
  }
});

test("scoped tokens expire at session end without falling back to the public dashboard", async () => {
  const project = "expiry";
  const { session } = fixture(project);
  const agent = session("restricted", { context_level: "project", permissions: [] });
  const legacy = session("legacy", null);
  for (const id of [agent, legacy]) updateSession(project, id, { status: "done", ended_at: Date.now() });
  await call(identity, agent, { status: 401 });
  await call(dashboard, agent, { id: project, status: 401 });
  await call(identity, legacy);
  await call(dashboard, legacy, { id: project });
});

test("checkpoints enforce grants, task visibility, session privacy and authenticated attribution", async () => {
  const project = "checkpoint-scopes";
  const { assigned, other, session } = fixture(project);
  const policy: AgentPolicy = { context_level: "task", permissions: ["memory.write"] };
  const author = session("author", policy);
  const reviewer = session("reviewer", { context_level: "task", permissions: [] });
  const unrelated = session("unrelated", policy, other);
  const body = { summary: "Redirect disabled in staging", blockers: ["Awaiting DNS"] };
  await call(checkpoint, reviewer, { body, status: 403 });
  await call(checkpoint, author, { body: { ...body, scope: "project_shared" }, status: 403 });
  for (const invalid of [{ task_id: other }, { origin: "automatic" }, { findings: [""] }, { summary: "x".repeat(1201) }]) {
    await call(checkpoint, author, { body: { ...body, ...invalid }, status: 400 });
  }
  const saved = await call(checkpoint, author, { body });
  assert.equal(saved.scope, "task");
  assert.equal(saved.id, (await call(checkpoint, author, { body })).id);
  await call(checkpoint, author, { body: { summary: "Private scratch note", scope: "agent_private" } });
  await call(result, author, { body: { summary: "DNS verified", findings: ["Lookup works"], status: "done" } });
  const taskBrief = (await call(context, reviewer)).contextBrief;
  assert.match(taskBrief, /Awaiting DNS/);
  assert.match(taskBrief, /Lookup works/);
  assert.doesNotMatch(taskBrief, /Private scratch note/);
  assert.doesNotMatch(JSON.stringify(await call(context, unrelated)), /Awaiting DNS|Private scratch note|Lookup works/);
  assert.equal(listMemories(project, { scope: "task", task_id: assigned }).length, 2);
  assert.equal(listSharedCheckpoints(project).size, 0);
  updateSession(project, author, { status: "done", ended_at: Date.now() });
  await call(checkpoint, author, { body, status: 401 });
});

test("result checkpoints preserve supporting fields, redact common credentials and deduplicate retries", async () => {
  const project = "checkpoint-result";
  const { session } = fixture(project);
  const author = session("author", { context_level: "project", permissions: ["memory.write", "decisions.write"] });
  const body = { summary: "Validated refresh", status: "blocked", findings: ["Passed", "Passed"],
    decisions: ["Keep sessions short"], blockers: ["Missing callback"], next_steps: ["Set redirect"],
    commits: [{ sha: "abc1234", message: "Update tests" }], files: ["test.ts"], };
  await call(result, author, { body: { ...body, files: [3] }, status: 400 });
  const one = await call(result, author, { body });
  const two = await call(result, author, { body });
  assert.deepEqual(two.session.result_findings, ["Passed"]);
  assert.equal(one.memory_capture.id, two.memory_capture.id);
  assert.equal(listDecisions(project).length, 1);
  const shared = listSharedCheckpoints(project);
  assert.equal(shared.size, 1);
  assert.deepEqual(shared.get(one.memory_capture.id), {
    ...body, findings: ["Passed"], commits: ["abc1234"], agent: "codex", origin: "agent",
  });
  await call(checkpoint, author, { body: { summary: "Tested API_KEY=example-secret-value", findings: ["Bearer example-secret-value"] } });
  const publicData = JSON.stringify([...listSharedCheckpoints(project).values(), ...listMemories(project)]);
  assert.doesNotMatch(publicData, /example-secret-value/);
  assert.match(publicData, /redacted/);
});

test("automatic Git and task checkpoints capture committed paths and real status changes only", async () => {
  const project = "checkpoint-git";
  const { assigned, session, repo } = fixture(project);
  const agent = session("worker", { context_level: "project", permissions: ["task.update", "git.commit", "git.read", "memory.write"] });
  fs.mkdirSync(repo);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo });
  git("init", "-q");
  git("config", "user.email", "fixture@example.test");
  git("config", "user.name", "Fixture");
  git("config", "commit.gpgSign", "false");
  fs.writeFileSync(path.join(repo, "callback test.ts"), "DO_NOT_COPY_FILE_CONTENTS\n");
  fs.writeFileSync(path.join(repo, "private-key.pem"), "Not a real key\n");
  updateTask(project, assigned, { session_id: agent, worktree_path: repo, status: "in_progress" });
  const committed = await call(commit, agent, { status: 201, body: { message: "Add callback test\n\nDO_NOT_COPY_COMMIT_BODY" } });
  assert.equal(committed.memory_capture.captured, true);
  const snapshot = listSharedCheckpoints(project).get(committed.memory_capture.id);
  assert.equal(snapshot?.origin, "automatic");
  assert.deepEqual(snapshot?.files, ["callback test.ts"]);
  assert.deepEqual(snapshot?.commits, [committed.commit_sha]);
  assert.doesNotMatch(JSON.stringify(snapshot), /DO_NOT_COPY|private-key/);
  await call(commit, agent, { status: 400, body: { message: "Empty commit" } });
  const body = { status: "blocked" };
  await call(updateStatus, agent, { id: assigned, body });
  await call(updateStatus, agent, { id: assigned, body });
  const checkpoints = [...listSharedCheckpoints(project).values()];
  assert.equal(checkpoints.length, 2);
  const blocked = checkpoints.find(c => c.status === "blocked");
  assert.deepEqual(blocked?.commits, [committed.commit_sha]);
  assert.match(blocked?.summary ?? "", /Task blocked/);
});
