// Client-safe policy vocabulary shared by Team setup and the runner.
export const CONTEXT_LEVELS = ["prompt", "task", "project"] as const;
export type ContextLevel = (typeof CONTEXT_LEVELS)[number];
export const CONTEXT_LABELS: Record<ContextLevel, string> = {
  prompt: "Prompt only",
  task: "Assigned task",
  project: "Project",
};

export const AGENT_PERMISSIONS = [
  "task.update", "memory.write", "context.write", "decisions.write", "handoffs.write",
  "git.read", "git.commit", "github.read", "github.import", "github.pr",
] as const;
export type AgentPermission = (typeof AGENT_PERMISSIONS)[number];
export const PERMISSION_LABELS: Record<AgentPermission, string> = {
  "task.update": "Update task status and description",
  "memory.write": "Write and archive memory",
  "context.write": "Edit project context",
  "decisions.write": "Record project decisions",
  "handoffs.write": "Create and accept handoffs",
  "git.read": "Inspect Git changes and history",
  "git.commit": "Commit worktree changes",
  "github.read": "Read GitHub issues",
  "github.import": "Import issues as tasks",
  "github.pr": "Open pull requests",
};

export type AgentPolicy = { context_level: ContextLevel; permissions: AgentPermission[] };

export function permissionAvailable(level: ContextLevel, key: AgentPermission): boolean {
  switch (key) {
    case "task.update":
    case "memory.write":
    case "handoffs.write":
      return level !== "prompt";
    case "context.write":
    case "decisions.write":
      return level === "project";
    default:
      return true;
  }
}

export function defaultPolicy(role: string): AgentPolicy {
  return {
    context_level: "task",
    permissions: role === "worker" ? ["task.update", "git.read"] : ["git.read"],
  };
}

// A null policy denotes an unprofiled or lead session with the existing role rules.
export function hasPermission(policy: AgentPolicy | null, key: AgentPermission): boolean {
  return policy === null || (permissionAvailable(policy.context_level, key) && policy.permissions.includes(key));
}

export function canShareMemory(policy: AgentPolicy | null): boolean {
  return policy === null || (policy.context_level === "project" && hasPermission(policy, "memory.write"));
}

export function profileAssignment(id: string) {
  return `agent:${id}`;
}

type NamedProfile = { id: string; name: string };

export function profileLabel(agent: NamedProfile, team: readonly NamedProfile[]): string {
  return team.some((other) => other.id !== agent.id && other.name === agent.name)
    ? `${agent.name} · ${agent.id.slice(0, 6)}`
    : agent.name;
}
