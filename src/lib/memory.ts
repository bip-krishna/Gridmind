import { flushMemoryCaptures } from "./memory-capture";
/**
 * Stage 4 Phase 2: Project-Scoped Memory Retrieval.
 *
 * Implements deterministic candidate selection, scope/visibility filtering,
 * relevance scoring, token budget packing, and context brief generation.
 */

import {
  listMemories,
  listDecisions,
  type Memory,
  type MemoryScope,
  type MemoryType,
} from "./db";

export type ScoredMemory = Memory & {
  score: number;
  relevance_reasons: string[];
  truncated?: boolean;
};

export type RetrieveMemoryOptions = {
  projectId: string;
  sessionId?: string | null;
  taskId?: string | null;
  query?: string | null;
  maxTokens?: number; // Default 1,000 tokens (~4,000 chars)
  scopes?: MemoryScope[];
  types?: MemoryType[];
};

export type RetrievalResult = {
  memories: ScoredMemory[];
  contextBrief: string;
  tokensUsed: number;
  totalCandidates: number;
  omittedCount: number;
};

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "this", "that", "from", "have", "will",
  "what", "when", "where", "which", "about", "into", "some", "them",
  "then", "there", "these", "they", "been", "more", "also", "your",
  "only", "code", "file", "make", "need", "test", "task", "work",
]);

/**
 * Extract meaningful search keywords from a query string.
 */
function extractKeywords(query: string): string[] {
  const words = query
    .toLowerCase()
    .split(/[^\w\d_./\\-]+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  return Array.from(new Set(words));
}

/**
 * Score a candidate memory against retrieval criteria.
 */
function scoreCandidate(
  memory: Memory,
  keywords: string[],
  rawQuery: string | null
): { score: number; reasons: string[] } {
  let score = 0;
  const reasons: string[] = [];

  // 1. Base score by scope and type
  if (memory.scope === "task") {
    if (memory.type === "constraint") {
      score += 50;
      reasons.push("task constraint (+50)");
    } else if (memory.type === "discovery") {
      score += 45;
      reasons.push("task discovery (+45)");
    } else {
      score += 30;
      reasons.push("task memory (+30)");
    }
  } else if (memory.scope === "project_shared") {
    if (memory.type === "constraint") {
      score += 45;
      reasons.push("project constraint (+45)");
    } else if (memory.type === "fact") {
      score += 40;
      reasons.push("project fact (+40)");
    } else if (memory.type === "discovery") {
      score += 35;
      reasons.push("project discovery (+35)");
    } else {
      score += 25;
      reasons.push("project note (+25)");
    }
  } else if (memory.scope === "agent_private") {
    score += 20;
    reasons.push("private note (+20)");
  }

  // 2. Importance multiplier
  const importanceBoost = (memory.importance || 1) * 15;
  score += importanceBoost;
  reasons.push(`importance ${memory.importance} (+${importanceBoost})`);

  // 3. Keyword / Text Relevance
  const contentLower = memory.content.toLowerCase();

  // Exact phrase match
  if (rawQuery && rawQuery.trim().length >= 4 && contentLower.includes(rawQuery.trim().toLowerCase())) {
    score += 30;
    reasons.push("exact phrase match (+30)");
  }

  // Individual keyword overlap
  let keywordPoints = 0;
  for (const kw of keywords) {
    if (contentLower.includes(kw)) {
      keywordPoints += 15;
      reasons.push(`keyword match "${kw}" (+15)`);
      if (keywordPoints >= 60) break; // cap keyword points at 60
    }
  }
  score += keywordPoints;

  // File path / extension detection
  for (const kw of keywords) {
    if ((kw.includes("/") || kw.includes(".")) && contentLower.includes(kw)) {
      score += 25;
      reasons.push(`file/path match "${kw}" (+25)`);
      break;
    }
  }

  // 4. Recency boost (up to 10 points decaying 1 pt/day)
  const ageDays = Math.floor((Date.now() - memory.created_at) / (1000 * 60 * 60 * 24));
  const recency = Math.max(0, 10 - ageDays);
  if (recency > 0) {
    score += recency;
    reasons.push(`recency (${recency}d) (+${recency})`);
  }

  return { score, reasons };
}

/**
 * Safely escape memory content to prevent prompt delimiter termination (SEC-05).
 */
export function sanitizeMemoryContent(content: string): string {
  return content.replace(/---/g, "-\\-\\-\\");
}

/**
 * Format a single memory for inclusion in context brief.
 */
function formatMemoryLine(memory: Memory): string {
  const impBadge = memory.importance > 1 ? ` [★${memory.importance}]` : "";
  const safeContent = sanitizeMemoryContent(memory.content);
  return `- [${memory.type}]${impBadge} ${safeContent}`;
}

/**
 * Estimate token count from string length (1 token ≈ 4 chars).
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Retrieve, rank, filter, and budget-compact project-scoped memories.
 */
export function retrieveMemories(options: RetrieveMemoryOptions): RetrievalResult {
  return retrieveMemoryContext(options).result;
}

export function retrieveMemoryContext(options: RetrieveMemoryOptions) {
  const { projectId, sessionId, taskId, scopes, types } = options;
  const shared = !scopes || scopes.includes("project_shared");
  // A task-only read must also be able to recover an interrupted checkpoint.
  const queue = flushMemoryCaptures(projectId);
  const capture = shared ? queue : { captured: true, pending: 0 };
  const decisions = shared ? listDecisions(projectId).filter((d) => d.status !== "superseded") : [];
  // Apply visibility before reading content or computing candidate counts.
  const allActive = listMemories(projectId, { visibleTo: { sessionId, taskId, scopes } });
  const recorded = new Set(allActive.filter((m) => m.source === "decision").map((m) => m.content));
  for (const decision of decisions) {
    if (recorded.has(`Architectural Decision: ${decision.title}`)) continue;
    allActive.push({
      id: `decision:${decision.id}`, project_id: projectId,
      scope: "project_shared", session_id: null, task_id: null,
      type: "constraint", content: `Architectural Decision: ${decision.title}\n${decision.body}`,
      importance: 3, source: "decision", created_at: decision.created_at,
      updated_at: decision.created_at, archived_at: null,
    });
  }

  const candidates = types ? allActive.filter((m) => types.includes(m.type)) : allActive;
  return { capture, decisions, result: rankMemories(candidates, options) };
}

function rankMemories(candidates: Memory[], { query, maxTokens = 1000 }: RetrieveMemoryOptions): RetrievalResult {
  const totalCandidates = candidates.length;
  if (totalCandidates === 0) {
    return {
      memories: [],
      contextBrief: "",
      tokensUsed: 0,
      totalCandidates: 0,
      omittedCount: 0,
    };
  }

  // 3. Relevance Scoring
  const keywords = query ? extractKeywords(query) : [];
  const scored: ScoredMemory[] = candidates.map((m) => {
    const { score, reasons } = scoreCandidate(m, keywords, query ?? null);
    return {
      ...m,
      score,
      relevance_reasons: reasons,
    };
  });

  // Sort descending by score, tie-break by created_at DESC
  scored.sort((a, b) => b.score - a.score || b.created_at - a.created_at);

  // Measure the complete formatted brief, including section headers and omission notice.
  // Long records receive excerpts instead of disappearing from context entirely.
  const budget = Number.isFinite(maxTokens) ? Math.max(1, Math.min(10000, Math.floor(maxTokens))) : 1000;
  const selected: ScoredMemory[] = [];
  const notice = `[... ${totalCandidates} lower-priority memories omitted for brevity]`;
  const contentBudget = Math.max(0, budget - estimateTokens("\n\n" + notice));

  // Charge headers and separators once. Rebuilding the complete brief for
  // each candidate and each possible excerpt was quadratic in the output size.
  const headers: Record<MemoryScope, string> = {
    project_shared: "[PROJECT SHARED KNOWLEDGE]",
    task: "[CURRENT TASK CONTEXT]",
    agent_private: "[YOUR PRIVATE NOTES]",
  };
  const lines: Record<MemoryScope, string[]> = { project_shared: [], task: [], agent_private: [] };
  let remaining = contentBudget * 4;
  const minPrefix = "- [note] ".length;
  for (const mem of scored) {
    if (remaining < minPrefix + 1) break;
    const group = lines[mem.scope];
    const header = headers[mem.scope];
    const separator = group.length ? 1 : header.length + 1 + (selected.length ? 2 : 0);
    const available = remaining - separator;
    if (available < minPrefix) continue;
    let item = mem;
    let line = formatMemoryLine(item);
    if (line.length > available) {
      const suffix = "… [truncated]";
      const minimum = Math.min(80, mem.content.length);
      if (available < minimum + suffix.length + minPrefix) continue;
      let low = 0;
      let high = Math.min(available, mem.content.length);
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        const content = mem.content.slice(0, mid) + suffix;
        if (formatMemoryLine({ ...mem, content }).length <= available) low = mid;
        else high = mid - 1;
      }
      if (low < minimum) continue;
      item = { ...mem, content: mem.content.slice(0, low) + suffix, truncated: true };
      line = formatMemoryLine(item);
    }
    selected.push(item);
    group.push(line);
    remaining -= separator + line.length;
  }

  const omittedCount = totalCandidates - selected.length;
  let contextBrief = (Object.keys(lines) as MemoryScope[])
    .filter((scope) => lines[scope].length)
    .map((scope) => [headers[scope], ...lines[scope]].join("\n"))
    .join("\n\n");
  if (contextBrief && omittedCount > 0) {
    contextBrief += `\n\n[... ${omittedCount} lower-priority memories omitted for brevity]`;
  }
  return {
    memories: selected, contextBrief, tokensUsed: estimateTokens(contextBrief),
    totalCandidates, omittedCount,
  };
}
