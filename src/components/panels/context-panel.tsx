"use client";

import { useEffect, useState } from "react";
import { Badge, Button, Card, CardHeader, Confirmation, CopyButton, Empty, Field, Input, Textarea, TabBar, Tab } from "@/components/ui";
import { fmtDate, fmtTime } from "@/lib/utils";
import type { Checkpoint } from "@/lib/checkpoint-fields";

type ContextEntry = { key: string; value: string };
type Decision = { id: string; title: string; body: string; status: string; created_at: number };
type MemoryEntry = {
  id: string;
  scope: "project_shared" | "agent_private" | "task";
  type: "fact" | "discovery" | "constraint" | "note";
  content: string;
  importance: number;
  source: string;
  created_at: number;
  checkpoint?: Checkpoint;
};

const memoryFilters = {
  all: "All Memories", checkpoint: "Checkpoints", fact: "Facts",
  constraint: "Constraints", discovery: "Discoveries", note: "Notes",
};
const checkpointSections = [
  ["blockers", "Blockers"], ["next_steps", "Next steps"], ["decisions", "Decisions"],
  ["findings", "Findings"], ["files", "Files"], ["commits", "Commits"],
] as const;

function CheckpointCard({ checkpoint, createdAt }: { checkpoint: Checkpoint; createdAt: number }) {
  const { origin, agent, status, summary } = checkpoint;
  const sections = checkpointSections.filter(([field]) => checkpoint[field]?.length);
  const tone = status === "done" ? "green" : status === "blocked" ? "amber" : status === "failed" ? "red" : "dim";
  return (
    <article className="rounded-md border border-border bg-bg-elevated p-3 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
        <h4 className="font-medium text-fg">{origin === "automatic" ? "Automatic checkpoint" : "Agent-written checkpoint"}</h4>
        <Badge tone={tone} className="capitalize">{status.replaceAll("_", " ")}</Badge>
        <time className="ml-auto text-[10px] tabular-nums text-fg-dim" dateTime={new Date(createdAt).toISOString()}>
          {fmtDate(createdAt)} · {fmtTime(createdAt)}
        </time>
      </div>
      <p className="mt-1 text-[11px] text-fg-muted"><bdi>{agent}</bdi></p>
      <p className="mt-1.5 whitespace-pre-wrap text-[12px] leading-relaxed text-fg">{summary}</p>
      {sections.length > 0 && (
        <details className="mt-2 border-t border-border text-[11px] text-fg-muted">
          <summary className="cursor-pointer pt-2 font-medium hover:text-fg">
            Checkpoint details
            <span className="sr-only"> for {agent} at {fmtTime(createdAt)}</span>
          </summary>
          {sections.map(([field, label]) => (
            <div key={field} className="mt-2">
              <h5 className={field === "blockers" ? "font-medium text-amber" : "font-medium text-fg"}>{label}</h5>
              <ul className="mt-1 list-disc space-y-1 pl-4 leading-relaxed">
                {checkpoint[field]?.map((value, index) => (
                  <li key={index} className="whitespace-pre-wrap">
                    {field === "files" || field === "commits" ? <code>{value}</code> : value}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </details>
      )}
    </article>
  );
}

export function ContextPanel({ projectId, refreshKey }: { projectId: string; refreshKey: number }) {
  const [entries, setEntries] = useState<ContextEntry[]>([]);
  const [brief, setBrief] = useState("");
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [memories, setMemories] = useState<MemoryEntry[]>([]);
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [dTitle, setDTitle] = useState("");
  const [dBody, setDBody] = useState("");
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusFilter, setStatusFilter] = useState("all");
  const [memFilter, setMemFilter] = useState("all");

  const [error, setError] = useState<string | null>(null);

  async function request<T>(url: string, options?: RequestInit): Promise<T> {
    const response = await fetch(url, options);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
    return data as T;
  }

  async function load() {
    try {
      const [c, d] = await Promise.all([
        request<{ context: ContextEntry[]; brief: string; memories: MemoryEntry[] }>(`/api/projects/${projectId}/context`),
        request<{ decisions: Decision[] }>(`/api/projects/${projectId}/decisions`),
      ]);
      setEntries(c.context);
      setBrief(c.brief);
      setMemories(c.memories);
      setDecisions(d.decisions);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  useEffect(() => { void load(); }, [projectId, refreshKey]);

  async function mutate(url: string, options: RequestInit, onSaved: () => void) {
    setBusy(true);
    try {
      await request(url, options);
      onSaved();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function addContext() {
    if (!key.trim()) return;
    await mutate(`/api/projects/${projectId}/context`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: key.trim(), value }),
    }, () => { setKey(""); setValue(""); });
  }

  async function removeContext(k: string) {
    await mutate(`/api/projects/${projectId}/context?key=${encodeURIComponent(k)}`,
      { method: "DELETE" }, () => setConfirmDel(null));
  }

  async function addDecision() {
    if (!dTitle.trim()) return;
    await mutate(`/api/projects/${projectId}/decisions`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: dTitle.trim(), body: dBody }),
    }, () => { setDTitle(""); setDBody(""); });
  }

  const filteredDecisions = statusFilter === "all" ? decisions : decisions.filter((d) => d.status === statusFilter);
  const checkpoints = memories.filter((m) => m.checkpoint).sort((a, b) => b.created_at - a.created_at);
  const filteredMemories = memFilter === "all" ? memories
    : memFilter === "checkpoint" ? checkpoints : memories.filter((m) => m.type === memFilter);

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      {error && <div role="alert" className="col-span-full rounded-md border border-red p-3 text-sm text-red">
        {error} <button onClick={() => void load()} className="underline">Retry</button>
      </div>}
      {/* Left Column: Key-Value Context + Decisions */}
      <div className="flex flex-col gap-4">
        {/* Project context */}
        <Card>
          <CardHeader
            title="Project Context"
            subtitle="Scoped key-value knowledge injected into agent prompts"
            right={
              entries.length > 0 ? (
                <CopyButton text={brief} label="copy brief" />
              ) : undefined
            }
          />
          <div className="border-b border-border p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end">
              <Field label="Key">
                <Input value={key} onChange={(e) => setKey(e.target.value)} placeholder="stack, conventions…" className="font-mono" />
              </Field>
              <Field label="Value">
                <Input value={value} onChange={(e) => setValue(e.target.value)} placeholder="e.g. Next.js 15 + Tailwind" />
              </Field>
              <Button onClick={addContext} disabled={busy || !key.trim()}>
                Add
              </Button>
            </div>
          </div>
          <div className="p-2">
            {entries.length === 0 ? (
              <Empty title="No context set" hint="Context key-values are automatically injected into agent prompts." />
            ) : (
              <div className="flex flex-col">
                {entries.map((e) => (
                  <div key={e.key} className="group flex items-start gap-3 rounded-md border border-transparent px-3 py-2 hover:border-border hover:bg-bg-subtle/50 transition-colors">
                    <span className="w-36 shrink-0 truncate font-mono text-[11px] text-fg font-medium">{e.key}</span>
                    <span className="flex-1 text-[11px] text-fg-muted font-mono">{e.value}</span>
                    {confirmDel === e.key ? (
                      <Confirmation onConfirm={() => removeContext(e.key)} onCancel={() => setConfirmDel(null)} />
                    ) : (
                      <button
                        onClick={() => setConfirmDel(e.key)}
                        className="hidden rounded p-1 text-fg-dim hover:text-red cursor-pointer group-hover:block"
                        aria-label={`Delete context key ${e.key}`}
                      >
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                          <path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m3 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6" />
                        </svg>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>

        {/* Decisions */}
        <Card>
          <CardHeader
            title="Decisions"
            subtitle="Recorded engineering decisions that the team follows"
            right={<Badge tone="dim">{decisions.length} recorded</Badge>}
          />
          <div className="border-b border-border p-4">
            <div className="flex flex-col gap-3">
              <Field label="Decision">
                <Input value={dTitle} onChange={(e) => setDTitle(e.target.value)} placeholder="Prefer Server Components for data views" />
              </Field>
              <Field label="Rationale / notes">
                <Textarea rows={2} value={dBody} onChange={(e) => setDBody(e.target.value)} placeholder="Why this decision was made…" />
              </Field>
              <div>
                <Button onClick={addDecision} disabled={busy || !dTitle.trim()}>
                  Record decision
                </Button>
              </div>
            </div>
          </div>
          <TabBar>
            {(["all", "open", "superseded", "accepted"] as const).map((s) => (
              <Tab key={s} active={statusFilter === s} onClick={() => setStatusFilter(s)}>
                {s}
              </Tab>
            ))}
          </TabBar>
          <div className="p-2">
            {filteredDecisions.length === 0 ? (
              <Empty title="No decisions yet" hint="Record rationale so agents and teammates follow the same direction." />
            ) : (
              <div className="flex flex-col">
                {filteredDecisions.map((d) => (
                  <div key={d.id} className="rounded-md border border-transparent px-3 py-2 hover:border-border hover:bg-bg-subtle/40 transition-colors">
                    <div className="flex items-center gap-2">
                      <span className="flex-1 text-[12px] font-medium text-fg">{d.title}</span>
                      <Badge tone={d.status === "open" ? "amber" : d.status === "accepted" ? "green" : "dim"}>{d.status}</Badge>
                      <span className="text-[10px] text-fg-dim">{fmtDate(d.created_at)}</span>
                    </div>
                    {d.body && <p className="mt-1 text-[11px] leading-relaxed text-fg-dim">{d.body}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>
      </div>

      {/* Right Column: Project Memories & Auto-Captured Context */}
      <div className="flex min-w-0 flex-col gap-4">
        <Card>
          <CardHeader
            title="Project Memory & Learned Context"
            subtitle="Shared notes and checkpoints from agents and Gridmind"
            right={<Badge tone="green">{memories.length} {memories.length === 1 ? "memory" : "memories"}</Badge>}
          />
          <TabBar>
            {Object.entries(memoryFilters).map(([filter, label]) => (
              <Tab key={filter} active={memFilter === filter} onClick={() => setMemFilter(filter)}
                count={filter === "checkpoint" ? checkpoints.length : undefined}>
                {label}
              </Tab>
            ))}
          </TabBar>
          <div className="p-2">
            {filteredMemories.length === 0 ? (
              <Empty
                title={memFilter === "checkpoint" ? "No shared checkpoints yet" : "No memories in this view"}
                hint={memFilter === "checkpoint"
                  ? "Ask a connected agent to save a shared checkpoint at its next milestone."
                  : "Shared findings, decisions and work updates appear here."}
              />
            ) : (
              <div className="flex flex-col gap-1.5 max-h-[720px] overflow-y-auto">
                {filteredMemories.map((m) => {
                  if (m.checkpoint) return <CheckpointCard key={m.id} checkpoint={m.checkpoint} createdAt={m.created_at} />;
                  const isCommit = m.content.startsWith("Git commit");
                  const isTask = m.content.startsWith("Task completed");
                  return (
                    <div
                      key={m.id}
                      className="flex flex-col gap-1 rounded-md border border-border bg-bg-elevated p-3 transition-colors hover:border-border-strong"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <Badge tone={m.type === "constraint" ? "amber" : m.type === "discovery" ? "green" : "dim"}>
                            {m.type}
                          </Badge>
                          <span className="text-[10px] font-mono text-fg-dim uppercase">
                            {m.source}
                          </span>
                          {m.importance > 1 && (
                            <span className="text-[10px] font-mono text-amber">
                              {"★".repeat(m.importance)}
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] font-mono text-fg-dim">
                          {fmtDate(m.created_at)}
                        </span>
                      </div>
                      <p className={`text-[12px] leading-relaxed text-fg ${isCommit || isTask ? "font-mono text-[11px]" : ""}`}>
                        {m.content}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
