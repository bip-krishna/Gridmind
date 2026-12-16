import { NextResponse } from "next/server";
import { z } from "zod";
import { checkpointFields, checkpointScope, saveCheckpoint } from "@/lib/checkpoints";
import { agentMemoryScopes, authenticateAgent } from "@/lib/internal-auth";

export const runtime = "nodejs";

const schema = z.strictObject({
  ...checkpointFields,
  scope: z.enum(["project_shared", "task", "agent_private"]).optional(),
});

export async function POST(req: Request) {
  const auth = authenticateAgent(req, "memory.write");
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid checkpoint", fields: parsed.error.flatten().fieldErrors }, { status: 400 });
  const { session } = auth;
  const { scope = checkpointScope(session) ?? "agent_private", ...input } = parsed.data;
  if (!agentMemoryScopes(session).includes(scope) || (scope === "task" && !session.task_id)) {
    return NextResponse.json({ error: "Checkpoint scope unavailable for this session" }, { status: 403 });
  }
  // All identity and task fields come from the authenticated session. Decisions
  // in a milestone are notes only and never write the project decision log.
  const capture = saveCheckpoint({
    projectId: session.project_id, sessionId: session.id, taskId: session.task_id,
    agent: session.agent_name || session.agent_type, scope, origin: "agent",
  }, input);
  return NextResponse.json({ ...capture, scope }, { status: capture.captured ? 200 : 202 });
}
