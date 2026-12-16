"use client";

import { useState } from "react";
import { Button, Field, Input, Select, Spinner, Textarea } from "@/components/ui";
import { useFetch } from "@/lib/hooks";
import { CONTEXT_LABELS, PERMISSION_LABELS, profileAssignment, profileLabel, type AgentPolicy } from "@/lib/agent-policy";
import type { Orchestration, Task } from "@/lib/db";

export function AccessSummary({ policy }: { policy: AgentPolicy }) {
  return (
    <p className="break-words text-xs leading-relaxed text-fg-muted">
      <span className="font-semibold text-accent">{CONTEXT_LABELS[policy.context_level]}</span>
      {" · "}{policy.permissions.length ? policy.permissions.map((key) => PERMISSION_LABELS[key]).join(" · ") : "Progress and results only"}
    </p>
  );
}

export function AgentLaunch({
  projectId, refreshKey, parent, onLaunched, onOpenSetup,
}: {
  projectId: string;
  refreshKey: number;
  parent: { id: string; title: string } | null;
  onLaunched: (id: string) => void;
  onOpenSetup?: () => void;
}) {
  const base = `/api/projects/${projectId}`;
  const team = useFetch<{
    orchestration: Orchestration;
    adapters: Record<string, { label: string; available: boolean }>;
  }>(`${base}/agentsetup`, refreshKey);
  const tasks = useFetch<{ tasks: Task[] }>(`${base}/tasks`, refreshKey);
  const [choice, setChoice] = useState("");
  const [taskId, setTaskId] = useState("");
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const { master, subagents = [] } = team.data?.orchestration ?? {};
  const adapters = team.data?.adapters ?? {};
  const ready = (tasks.data?.tasks ?? []).filter((task) =>
    task.status === "todo" || (task.status === "queued" && !task.session_id));
  const task = ready.find((item) => item.id === taskId);
  const profile = subagents.find((agent) => profileAssignment(agent.id) === choice);
  const lead = choice === "master" || choice.startsWith("lead:");
  const type = lead ? master?.agent_type ?? choice.slice(5) : profile?.agent_type ?? choice;
  const adapter = type ? adapters[type] : undefined;
  const missing = choice && !adapter;
  const changed = !!taskId && (!task || (task.assigned_agent?.startsWith("agent:") && task.assigned_agent !== choice));

  function selectTask(id: string) {
    setTaskId(id);
    setError("");
    const assigned = ready.find((item) => item.id === id)?.assigned_agent;
    if (assigned?.startsWith("agent:")) setChoice(assigned);
    else if (assigned && !parent && !profile) {
      if (assigned === "auto" || assigned === "master") setChoice(master ? "master" : "");
      else if (adapters[assigned]) setChoice(assigned);
    }
  }

  async function launch() {
    if (!prompt.trim() || !adapter?.available || changed || busy || (parent && !profile)) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`${base}/agents`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(profile ? { agentConfigId: profile.id } : { agentType: type, role: lead ? "master" : "worker" }),
          prompt: prompt.trim(), title: title.trim(), taskId: taskId || undefined, parentSessionId: parent?.id,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not start the session.");
      onLaunched(result.session.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not reach Gridmind.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="space-y-4 p-4" onSubmit={(event) => { event.preventDefault(); void launch(); }}>
      {parent && (
        <p className="break-words text-xs text-fg-muted">
          Delegating from <strong className="text-fg">{parent.title}</strong>. The lead session’s transcript stays separate.
        </p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        <Field label={parent ? "Subagent" : "Run as"} className="min-w-0">
          <Select value={choice} autoFocus required onChange={(e) => {
            setChoice(e.target.value);
            setError("");
            if (task?.assigned_agent?.startsWith("agent:") && task.assigned_agent !== e.target.value) setTaskId("");
          }}>
            <option value="">Choose {parent ? "a subagent" : "an agent"}</option>
            {missing && <option value={choice} disabled>Profile unavailable</option>}
            {subagents.length > 0 && (
              <optgroup label="Saved subagents">
                {subagents.map((a) => <option key={a.id} value={profileAssignment(a.id)}>{profileLabel(a, subagents)} · {a.role} · {a.agent_type}</option>)}
              </optgroup>
            )}
            {!parent && master && <option value="master">{master.name} · lead · {master.agent_type}</option>}
            {!parent && !master && (
              <optgroup label="One-time lead">
                {Object.entries(adapters).map(([id, item]) => (
                  <option key={id} value={`lead:${id}`}>{item.label} · lead{item.available ? "" : " (not installed)"}</option>
                ))}
              </optgroup>
            )}
            {!parent && (
              <optgroup label="Basic workers">
                {Object.entries(adapters).map(([id, item]) => (
                  <option key={id} value={id}>{item.label}{item.available ? "" : " (not installed)"}</option>
                ))}
              </optgroup>
            )}
          </Select>
        </Field>
        <Field label="Task (optional)" className="min-w-0">
          <Select value={taskId} onChange={(e) => selectTask(e.target.value)}>
            <option value="">No task · use project folder</option>
            {taskId && !task && <option value={taskId} disabled>Task no longer available</option>}
            {ready.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
          </Select>
        </Field>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-bg-subtle px-3 py-2.5">
        <div className="min-w-0 flex-1 basis-56 text-xs leading-relaxed text-fg-muted">
          {profile?.policy ? <AccessSummary policy={profile.policy} /> : choice && adapter
            ? "Standard Gridmind access. Select a saved subagent to limit context and permissions."
            : "Create a worker or reviewer with its own context and permissions in Team setup."}
          {profile && !taskId && <p>Link a task to use a separate worktree. Git tools also require a task.</p>}
          {task && <p>This run uses a task worktree. Gridmind tracks the task through completion.</p>}
        </div>
        <Button variant="outline" type="button" onClick={onOpenSetup}>Team setup</Button>
      </div>
      <Field label="Title (optional)">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={profile?.name || "Name this run"} />
      </Field>
      <Field label="Prompt">
        <Textarea rows={4} required value={prompt} onChange={(e) => setPrompt(e.target.value)}
          placeholder={lead ? "Describe what the lead should plan or coordinate." : "Describe the work and the result you want back."} />
      </Field>
      {(error || team.error || tasks.error || missing || changed) && (
        <p role="alert" className="text-xs text-red">
          {error || (missing || changed ? "The assignment changed. Select the task and agent again." : "Could not load the team or tasks. Try refreshing.")}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy || !prompt.trim() || !adapter?.available || !!changed}>
          {busy && <Spinner />} {busy ? "Starting…" : parent ? "Launch subagent" : "Launch session"}
        </Button>
        {adapter && <span className="text-xs text-fg-muted">{adapter.label} {adapter.available ? "CLI detected" : "CLI unavailable. Install it before launching."}</span>}
      </div>
    </form>
  );
}
