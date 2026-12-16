import { buildContextBrief } from "./db";
import { estimateTokens, retrieveMemoryContext, sanitizeMemoryContent, type RetrieveMemoryOptions } from "./memory";

/** The project entries and ranked memory share one estimated token budget. */
export function retrieveProjectContext(options: RetrieveMemoryOptions) {
  const requested = options.maxTokens ?? 1000;
  const budget = Number.isFinite(requested) ? Math.max(1, Math.min(10000, Math.floor(requested))) : 1000;
  const shared = !options.scopes || options.scopes.includes("project_shared");
  const entries = shared ? buildContextBrief(options.projectId) : "(no project context set)";
  const full = entries === "(no project context set)" ? "" : `[PROJECT CONTEXT]\n${sanitizeMemoryContent(entries)}`;
  // Reserve half the budget for ranked records when project settings are long.
  const limit = Math.floor(budget / 2) * 4;
  const suffix = "… [truncated]";
  const prefix = full.length <= limit ? full
    : limit >= 40 ? full.slice(0, limit - suffix.length) + suffix : "";
  const remaining = budget - (prefix ? estimateTokens(prefix + "\n\n") : 0);
  const { result, decisions, capture } = retrieveMemoryContext({ ...options, maxTokens: remaining });
  const contextBrief = !result.contextBrief && full.length <= budget * 4
    ? full : [prefix, result.contextBrief].filter(Boolean).join("\n\n");
  return {
    ...result, capture, decisions,
    memoryTokensUsed: result.tokensUsed,
    tokensUsed: estimateTokens(contextBrief),
    contextBrief,
  };
}
