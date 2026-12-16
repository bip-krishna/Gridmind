import { NextResponse } from "next/server";
import { agentMemoryScopes, authenticateAgent } from "@/lib/internal-auth";
import { getProject, getTask, type Session } from "@/lib/db";
import { retrieveMemories } from "@/lib/memory";
import { retrievalInput } from "@/lib/retrieval-input";

export const runtime = "nodejs";

function retrieve(session: Session, input: unknown) {
  const projectId = session.project_id;
  if (!getProject(projectId)) return NextResponse.json({ error: "project not found" }, { status: 404 });

  const parsed = retrievalInput.safeParse(input);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.message }, { status: 400 });
  const body = parsed.data;

  const scopes = agentMemoryScopes(session);
  if (body.scopes?.some((scope) => !scopes.includes(scope))) {
    return NextResponse.json({ error: "memory outside session scope" }, { status: 403 });
  }

  const requestedTaskId = body.task_id || body.taskId;
  let effectiveTaskId = session.task_id;
  if (requestedTaskId && requestedTaskId !== session.task_id) {
    if (session.role !== "master") {
      return NextResponse.json(
        { error: "forbidden — worker cannot retrieve another task's memory" },
        { status: 403 }
      );
    }
    if (!getTask(projectId, requestedTaskId)) {
      return NextResponse.json({ error: "task not found in this project" }, { status: 404 });
    }
    effectiveTaskId = requestedTaskId;
  }

  const result = retrieveMemories({
    projectId,
    sessionId: session.id,
    taskId: effectiveTaskId,
    query: body.query,
    maxTokens: body.max_tokens,
    scopes: body.scopes ?? scopes,
    types: body.types,
  });
  return NextResponse.json({ ok: true, ...result });
}

export async function POST(req: Request) {
  const auth = authenticateAgent(req, "context.read");
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  let input: unknown;
  try {
    const text = await req.text();
    input = text.trim() ? JSON.parse(text) : {};
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }
  return retrieve(auth.session, input);
}

export async function GET(req: Request) {
  const auth = authenticateAgent(req, "context.read");
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const params = new URL(req.url).searchParams;
  return retrieve(auth.session, {
    query: params.get("query") || undefined,
    max_tokens: params.has("max_tokens") ? Number(params.get("max_tokens")) : undefined,
    scopes: params.has("scope") ? [params.get("scope")] : undefined,
    types: params.has("type") ? [params.get("type")] : undefined,
    task_id: params.get("task_id") || params.get("taskId") || undefined,
  });
}
