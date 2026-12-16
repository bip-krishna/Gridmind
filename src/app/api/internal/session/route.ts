import { NextResponse } from "next/server";
import { authenticateAgent } from "@/lib/internal-auth";
import { getProject, getTask } from "@/lib/db";

export const runtime = "nodejs";

/**
 * Returns authenticated session identity for the caller.
 * Used by MCP and internal agents to discover their project, session, role, and task.
 */
export async function GET(req: Request) {
  const auth = authenticateAgent(req, "session.read");
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const session = auth.session;
  const level = session.policy?.context_level ?? "project";
  const project = level === "project" ? getProject(session.project_id) : null;
  const task = session.task_id && level !== "prompt" ? getTask(session.project_id, session.task_id) : null;

  return NextResponse.json({
    ok: true,
    session_id: session.id,
    agent_config_id: session.agent_config_id,
    policy: session.policy,
    project_id: session.project_id,
    task_id: session.task_id,
    role: session.role,
    agent_type: session.agent_type,
    title: level === "prompt" ? null : session.title,
    status: session.status,
    project: project ? { id: project.id, name: project.name } : null,
    task: task ? {
      id: task.id,
      title: task.title,
      status: task.status,
      branch: task.branch,
      worktree_path: task.worktree_path,
    } : null,
  });
}
