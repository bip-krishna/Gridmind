import { checkpointFields, checkpointScope, checkpointText, saveCheckpoint } from "@/lib/checkpoints";
import { z } from "zod";
import { hasPermission } from "@/lib/agent-policy";
import { NextResponse } from "next/server";
import { authenticateAgent } from "@/lib/internal-auth";
import { updateSession, db } from "@/lib/db";
import { createHash } from "node:crypto";

export const runtime = "nodejs";

// Keep partial result updates and the existing {sha, message} commit format.
const resultSchema = z.strictObject({
  ...checkpointFields,
  summary: checkpointFields.summary.optional(),
  status: z.string().trim().min(1).max(50).optional(),
  commits: z.array(z.union([z.string().trim().min(1).max(160), z.strictObject({
    sha: z.string().trim().min(1).max(160), message: z.string().max(500).optional(),
  })])).max(10).optional(),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = authenticateAgent(req, "session.result");
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: sessionId } = await params;

  // Verify the session belongs to this agent
  if (auth.session.id !== sessionId) {
    return NextResponse.json({ error: "session mismatch" }, { status: 403 });
  }

  const parsed = resultSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid result fields", fields: parsed.error.flatten().fieldErrors }, { status: 400 });
  const body = parsed.data;
  if (body.summary) body.summary = checkpointText(body.summary);
  for (const field of ["files", "findings", "decisions", "blockers", "next_steps"] as const) {
    if (body[field]) body[field] = [...new Set(body[field].map(checkpointText))];
  }
  if (body.commits) body.commits = body.commits.map(c => typeof c === "string" ? checkpointText(c)
    : { sha: checkpointText(c.sha), message: c.message && checkpointText(c.message) });

  const patch: Record<string, string | null> = {};
  if (body.summary !== undefined) patch.result_summary = body.summary;
  if (body.status !== undefined) patch.result_status = body.status;
  if (body.findings !== undefined) patch.result_findings = JSON.stringify(body.findings);
  if (body.files !== undefined) patch.result_files = JSON.stringify(body.files);
  if (body.decisions !== undefined) patch.result_decisions = JSON.stringify(body.decisions);
  if (body.blockers !== undefined) patch.result_blockers = JSON.stringify(body.blockers);
  if (body.next_steps !== undefined) patch.result_next_steps = JSON.stringify(body.next_steps);
  if (body.commits !== undefined) patch.result_commits = JSON.stringify(body.commits);

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: "no result fields provided" }, { status: 400 });
  }

  const updated = updateSession(auth.session.project_id, sessionId, patch as Record<string, string | null>);
  if (!updated) {
    return NextResponse.json({ error: "session not found" }, { status: 404 });
  }

  let memoryCapture = { captured: false, pending: 0 };

  // Reporting a result never grants permission to publish it. Use only the
  // submitted fields, never content from a prior partial update or CLI output.
  const scope = checkpointScope(auth.session);
  const publishDecisions = hasPermission(auth.session.policy, "decisions.write");
  try {
    if (scope && body.summary) {
      memoryCapture = saveCheckpoint({
        projectId: updated.project_id, sessionId, taskId: updated.task_id,
        agent: updated.agent_name || updated.agent_type, origin: "agent", scope,
      }, {
        summary: body.summary,
        status: body.status === "done" || body.status === "blocked" || body.status === "failed" ? body.status : "milestone",
        findings: body.findings, files: body.files, next_steps: body.next_steps, blockers: body.blockers,
        decisions: publishDecisions ? body.decisions : undefined,
        commits: body.commits?.map(c => typeof c === "string" ? c : c.sha),
      });
    }
    if (publishDecisions && body.decisions?.length) {
      const insert = db().prepare(`INSERT INTO decisions (id, project_id, title, body, status, created_at)
        VALUES (?, ?, ?, ?, 'open', ?) ON CONFLICT(id) DO NOTHING`);
      db().transaction(() => {
        for (const title of body.decisions ?? []) {
          const id = createHash("sha256").update(JSON.stringify([updated.project_id, sessionId, title])).digest("hex");
          insert.run(id, updated.project_id, title, `Decision recorded from agent session ${sessionId}`, Date.now());
        }
      })();
    }
  } catch {
    return NextResponse.json({ error: "Result saved, but publication failed. Retry the same result." }, { status: 500 });
  }

  return NextResponse.json({
    memory_capture: memoryCapture,
    session: {
      id: updated.id,
      result_summary: updated.result_summary,
      result_status: updated.result_status,
      result_findings: updated.result_findings ? JSON.parse(updated.result_findings) : null,
      result_files: updated.result_files ? JSON.parse(updated.result_files) : null,
      result_decisions: updated.result_decisions ? JSON.parse(updated.result_decisions) : null,
      result_blockers: updated.result_blockers ? JSON.parse(updated.result_blockers) : null,
      result_next_steps: updated.result_next_steps ? JSON.parse(updated.result_next_steps) : null,
      result_commits: updated.result_commits ? JSON.parse(updated.result_commits) : null,
    },
  });
}
