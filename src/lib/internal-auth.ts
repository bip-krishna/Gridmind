import { AGENT_PERMISSIONS, hasPermission, type AgentPermission } from "./agent-policy";
import { getSessionByToken, type Memory, type MemoryScope, type Session } from "./db";

export type AuthResult =
  | { ok: true; session: Session }
  | { ok: false; error: string; status: number };

type AgentAction = AgentPermission | "session.read" | "events.publish" | "session.result" | "context.read";

// The route chooses the action, never the caller. Unknown actions are denied.
function allowsAgentAction(session: Session, action: AgentAction): boolean {
  const { policy } = session;
  switch (action) {
    case "session.read":
    case "events.publish":
    case "session.result":
      return true;
    case "context.read":
      return policy === null || policy.context_level === "task" || policy.context_level === "project";
    default:
      return AGENT_PERMISSIONS.includes(action) && hasPermission(policy, action);
  }
}

/** Apply before ranking so hidden memories cannot appear in briefs or candidate counts. */
export function agentMemoryScopes(session: Session): MemoryScope[] {
  if (!allowsAgentAction(session, "context.read")) return [];
  return session.policy?.context_level === "task"
    ? ["task", "agent_private"]
    : ["project_shared", "task", "agent_private"];
}

/** Raw records require the same scope, task and session checks on lists and mutations. */
export function canAccessMemory(session: Session, memory: Memory): boolean {
  if (memory.project_id !== session.project_id || !allowsAgentAction(session, "context.read")) return false;
  switch (memory.scope) {
    case "agent_private": return memory.session_id === session.id;
    case "task": return session.role === "master" || (!!session.task_id && memory.task_id === session.task_id);
    case "project_shared": return session.policy === null || session.policy.context_level === "project";
    default: return false;
  }
}

/**
 * Authenticate an agent request via Bearer token.
 * The token is unique per session and generated at spawn time.
 */
export function authenticateAgent(req: Request, action: AgentAction): AuthResult {
  const auth = req.headers.get("authorization");
  if (!auth) {
    return { ok: false, error: "missing Authorization header", status: 401 };
  }

  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return { ok: false, error: "invalid Authorization format (expected Bearer <token>)", status: 401 };
  }

  const token = match[1].trim();
  if (!token) {
    return { ok: false, error: "empty token", status: 401 };
  }

  const session = getSessionByToken(token);
  if (!session) {
    return { ok: false, error: "invalid token", status: 401 };
  }
  if (session.policy !== null && (session.status !== "running" || session.ended_at !== null)) {
    return { ok: false, error: "session has ended", status: 401 };
  }
  if (!allowsAgentAction(session, action)) {
    return { ok: false, error: `agent policy does not allow ${action}`, status: 403 };
  }

  return { ok: true, session };
}

/** Validate that a request targets the same project as the authenticated session. */
export function validateProject(session: Session, projectId: string): AuthResult {
  if (session.project_id !== projectId) {
    return { ok: false, error: "project mismatch — agent does not belong to this project", status: 403 };
  }
  return { ok: true, session };
}
