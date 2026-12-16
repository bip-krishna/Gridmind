import { NextResponse } from "next/server";
import { getProject, getAgent, getTask, listTasks, createTask, updateTask, deleteTask } from "@/lib/db";
import { captureTaskState } from "@/lib/checkpoints";
import { publish } from "@/lib/events";
import { newId } from "@/lib/agents";

export const runtime = "nodejs";

function invalidAssignment(projectId: string, assignment: unknown) {
  if (assignment == null) return false;
  if (typeof assignment !== "string") return true;
  if (!assignment.startsWith("agent:")) return false;
  const profile = getAgent(projectId, assignment.slice(6));
  return !profile || profile.role === "master";
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const project = getProject(id);
  if (!project) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ tasks: listTasks(id) });
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const project = getProject(id);
  if (!project) return NextResponse.json({ error: "not found" }, { status: 404 });

  const body = (await req.json()) as {
    title?: string;
    description?: string;
    priority?: string;
    assigned_agent?: string | null;
    issue_number?: number | null;
  };
  if (!body.title?.trim()) return NextResponse.json({ error: "title is required" }, { status: 400 });

  if (invalidAssignment(id, body.assigned_agent)) {
    return NextResponse.json({ error: "Choose a subagent from this project." }, { status: 400 });
  }
  const task = createTask(id, {
    id: newId(),
    title: body.title.trim(),
    description: body.description,
    priority: body.priority,
    assigned_agent: body.assigned_agent,
    issue_number: body.issue_number ?? null,
  });
  publish(id, "task:created", { id: task.id, title: task.title });
  return NextResponse.json({ task }, { status: 201 });
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const project = getProject(id);
  if (!project) return NextResponse.json({ error: "not found" }, { status: 404 });

  const body = (await req.json()) as {
    taskId?: string;
    title?: string;
    description?: string;
    status?: string;
    priority?: string;
    assigned_agent?: string | null;
    session_id?: string | null;
    issue_number?: number | null;
  };
  const taskId = body.taskId;
  if (!taskId) return NextResponse.json({ error: "taskId required" }, { status: 400 });
  // Operators can move a card directly between any of the board's columns.
  if (body.status !== undefined && !["todo", "queued", "in_progress", "blocked", "done", "failed"].includes(body.status)) {
    return NextResponse.json({ error: "Invalid task status." }, { status: 400 });
  }

  if (invalidAssignment(id, body.assigned_agent)) {
    return NextResponse.json({ error: "Choose a subagent from this project." }, { status: 400 });
  }
  const patch: Parameters<typeof updateTask>[2] = {};
  if ("title" in body) patch.title = body.title;
  if ("description" in body) patch.description = body.description;
  if ("status" in body) patch.status = body.status;
  if ("priority" in body) patch.priority = body.priority;
  if ("assigned_agent" in body) patch.assigned_agent = body.assigned_agent;
  if ("session_id" in body) patch.session_id = body.session_id;

  const previous = patch.status ? getTask(id, taskId) : null;
  const updated = updateTask(id, taskId, patch);
  if (!updated) return NextResponse.json({ error: "task not found" }, { status: 404 });

  publish(id, "task:updated", { id: updated.id, status: updated.status });
  if (previous && previous.status !== updated.status) {
    try {
      // This action came from the operator, regardless of the task's assigned agent.
      const memoryCapture = captureTaskState(updated);
      return NextResponse.json({ task: updated, memory_capture: memoryCapture });
    } catch {
      return NextResponse.json({ error: "Task updated, but its checkpoint could not be saved.", task: updated }, { status: 500 });
    }
  }
  return NextResponse.json({ task: updated });
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const project = getProject(id);
  if (!project) return NextResponse.json({ error: "not found" }, { status: 404 });
  const url = new URL(req.url);
  const taskId = url.searchParams.get("taskId");
  if (!taskId) return NextResponse.json({ error: "taskId required" }, { status: 400 });
  deleteTask(id, taskId);
  publish(id, "task:deleted", { id: taskId });
  return NextResponse.json({ ok: true });
}
