import { canShareMemory, hasPermission } from "./agent-policy";
import { checkpointSchema, type Checkpoint, type CheckpointInput } from "./checkpoint-fields";
import { db, type MemoryScope, type Session, type Task } from "./db";
import { captureCheckpoint } from "./memory-capture";

export { checkpointFields } from "./checkpoint-fields";

type Target = {
  projectId: string;
  sessionId?: string | null;
  taskId?: string | null;
  agent: string;
  origin: Checkpoint["origin"];
  scope: MemoryScope;
};

export function checkpointScope(session: Session) {
  if (canShareMemory(session.policy)) return "project_shared";
  if (session.task_id && hasPermission(session.policy, "memory.write")) return "task";
  return null;
}

// Best-effort defense against common accidentally pasted credentials. Agents
// should submit short facts only, never transcripts, environment dumps or logs.
export function checkpointText(value: string) {
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/i.test(value)) return "[redacted private key]";
  return value.replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [redacted]")
    .replace(/\b(?:sk-[\w-]{16,}|gh[pousr]_[\w]{16,}|github_pat_[\w]{16,})/g, "[redacted]")
    .replace(/\b([\w-]*(?:password|passwd|api[_-]?key|secret|token))\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, "$1=[redacted]")
    .replace(/\s+/g, " ").trim();
}

const sections = [
  ["blockers", "Blockers"], ["next_steps", "Next steps"], ["findings", "Findings"],
  ["decisions", "Decisions"], ["files", "Files"], ["commits", "Commits"],
] as const;

export function saveCheckpoint(target: Target, input: CheckpointInput) {
  if (target.scope === "task" && !target.taskId) throw new Error("A task checkpoint needs an assigned task.");
  if (target.scope === "agent_private" && !target.sessionId) throw new Error("A private checkpoint needs a session.");
  const parsed = checkpointSchema.parse(input);
  const checkpoint: Checkpoint = {
    origin: target.origin,
    agent: checkpointText(target.agent).slice(0, 80) || "Agent",
    status: parsed.status ?? "milestone",
    summary: checkpointText(parsed.summary),
  };
  // Keep structured fields for the operator. Ranked memory only needs the
  // searchable text, so metadata cannot bypass prompt budgets or scope checks.
  const lines = [`${checkpoint.summary} [${checkpoint.agent} · ${checkpoint.status}]`];
  for (const [field, label] of sections) {
    const items = [...new Set(parsed[field]?.map(checkpointText))];
    if (!items.length) continue;
    checkpoint[field] = items;
    lines.push(`${label}: ${items.join("; ")}`);
  }
  return captureCheckpoint(target.projectId, {
    scope: target.scope, task_id: target.taskId ?? null, session_id: target.sessionId ?? null,
    type: "fact", source: target.origin === "agent" ? "agent" : "task",
    importance: 2,
    content: lines.join("\n"),
  }, checkpoint);
}

export function captureTaskState(task: Task, session?: Session) {
  const scope = session ? checkpointScope(session) : "project_shared";
  const status = task.status;
  if (!scope || (status !== "done" && status !== "blocked" && status !== "failed")) {
    return { captured: false, pending: 0 };
  }
  if (session && (session.project_id !== task.project_id || (scope === "task" && session.task_id !== task.id))) {
    throw new Error("Task does not belong to the checkpoint session.");
  }
  const commit = task.latest_commit?.trim().slice(0, 160);
  return saveCheckpoint({
    projectId: task.project_id, sessionId: session?.id, taskId: task.id, scope,
    agent: session?.agent_name || session?.agent_type || "Dashboard", origin: "automatic",
  }, {
    status, summary: `Task ${status === "done" ? "completed" : status}: "${task.title.slice(0, 1000)}"`,
    commits: commit ? [commit] : [],
  });
}

export function listSharedCheckpoints(projectId: string) {
  const rows = db().prepare(`SELECT c.memory_id, c.payload FROM memory_checkpoints c
    JOIN memories m ON m.id = c.memory_id
    WHERE m.project_id = ? AND m.scope = 'project_shared' AND m.archived_at IS NULL`)
    .all(projectId) as { memory_id: string; payload: string }[];
  return new Map(rows.map(row => [row.memory_id, JSON.parse(row.payload) as Checkpoint]));
}
