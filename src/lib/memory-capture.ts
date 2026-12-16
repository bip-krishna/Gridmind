import { db, createMemory, getMemory, type Memory } from "./db";
import { publish } from "./events";
import { createHash } from "node:crypto";
import type { Checkpoint } from "./checkpoint-fields";

type Capture = Omit<Parameters<typeof createMemory>[1], "id">;

export function captureCheckpoint(projectId: string, input: Capture, checkpoint: Checkpoint) {
  const id = "checkpoint_" + createHash("sha256").update(JSON.stringify([
    projectId, input.scope, input.session_id, input.task_id, checkpoint,
  ])).digest("hex");
  enqueue(projectId, id, input, checkpoint);
  flushMemoryCaptures(projectId);
  // Report only this write, never pending counts from other sessions or tasks.
  const captured = !!getMemory(projectId, id);
  return { id, captured, pending: captured ? 0 : 1 };
}

function enqueue(projectId: string, id: string, input: Capture, checkpoint?: Checkpoint) {
  if (getMemory(projectId, id)) return;
  db().prepare("INSERT OR IGNORE INTO memory_capture_queue (id, project_id, payload, created_at) VALUES (?, ?, ?, ?)")
    .run(id, projectId, JSON.stringify({ ...input, id, checkpoint }), Date.now());
}

/** Durable retry queue: a successful engineering action must not silently lose memory. */
export function captureMemory(projectId: string, input: Capture) {
  const id = "capture_" + createHash("sha256").update(JSON.stringify([
    projectId, input.scope, input.type, input.content, input.importance ?? 1,
    input.source, input.session_id ?? null, input.task_id ?? null,
  ])).digest("hex");
  enqueue(projectId, id, input);
  return flushMemoryCaptures(projectId);
}

export function flushMemoryCaptures(projectId: string): { captured: boolean; pending: number } {
  const rows = db().prepare("SELECT id, payload FROM memory_capture_queue WHERE project_id = ? ORDER BY created_at, id")
    .all(projectId) as { id: string; payload: string }[];
  for (const row of rows) {
    let memory: Memory;
    try {
      memory = db().transaction(() => {
        const { checkpoint, ...input } = JSON.parse(row.payload);
        let result = getMemory(projectId, row.id);
        if (!result) {
          result = createMemory(projectId, input);
          if (checkpoint) db().prepare("INSERT INTO memory_checkpoints (memory_id, payload) VALUES (?, ?)")
            .run(row.id, JSON.stringify(checkpoint));
        }
        db().prepare("DELETE FROM memory_capture_queue WHERE id = ?").run(row.id);
        return result;
      })();
    } catch (error) {
      // Do not log the content or raw database error, which can contain private data.
      db().prepare("UPDATE memory_capture_queue SET attempts = attempts + 1 WHERE id = ?").run(row.id);
      console.error("[GridMind] Memory capture pending retry", { projectId, captureId: row.id, errorType: error instanceof Error ? error.name : "Error" });
      continue;
    }
    if (memory.scope !== "project_shared") continue;
    try {
      publish(projectId, "memory:created", { id: memory.id, scope: memory.scope, type: memory.type, source: memory.source });
    } catch {
      console.error("[GridMind] Memory saved; event notification failed", { projectId, memoryId: memory.id });
    }
  }
  const pending = (db().prepare("SELECT count(*) AS count FROM memory_capture_queue WHERE project_id = ? AND json_extract(payload, '$.scope') = 'project_shared'").get(projectId) as { count: number }).count;
  if (pending > 0) {
    try { publish(projectId, "memory:capture-pending", { pending }); }
    catch { console.error("[GridMind] Pending memory notification failed", { projectId }); }
  }
  return { captured: pending === 0, pending };
}
