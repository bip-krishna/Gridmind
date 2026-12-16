"use client";

import { useEffect, useMemo, useState } from "react";
import { Badge, Button, Card, CardHeader, Confirmation, Dot, Field, Input, Select, Spinner } from "@/components/ui";
import dynamic from "next/dynamic";
import { MiniChain } from "@/components/topology";
import {
  AGENT_PERMISSIONS, CONTEXT_LABELS, CONTEXT_LEVELS, PERMISSION_LABELS, defaultPolicy, permissionAvailable, profileLabel,
  type AgentPolicy, type ContextLevel,
} from "@/lib/agent-policy";

const TeamGraph = dynamic(
  () => import("@/components/topology").then((m) => m.TeamGraph),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[320px] w-full items-center justify-center rounded-lg border border-border bg-bg-elevated text-[11px] text-fg-dim animate-pulse">
        Initializing canvas…
      </div>
    ),
  }
);
import { composeTopologyCards, AGENT_ROLE_LABEL, type AgentCardInfo } from "@/lib/topology";
import { cn, agentTone } from "@/lib/utils";
import type { AgentRole } from "@/lib/db";

type SetupAgent = {
  id: string;
  name: string;
  agent_type: string;
  role: AgentRole;
};

type Adapters = Record<string, { available: boolean; label: string }>;
type Subagent = SetupAgent & { policy: AgentPolicy };
type Orchestration = { master: SetupAgent | null; subagents: Subagent[] };
type Editor = "new" | Subagent;

export function AgentSetupPanel({
  projectId,
  refreshKey,
  onOpenSession,
}: {
  projectId: string;
  refreshKey: number;
  onOpenSession?: (sessionId: string) => void;
}) {
  const [orchestration, setOrchestration] = useState<Orchestration | null>(null);
  const [adapters, setAdapters] = useState<Adapters>({});
  const [sessions, setSessions] = useState<Array<{ id: string; agent_config_id: string | null; agent_type: string; role: string; active: boolean; status: string; started_at: number }>>([]);
  const [tasks, setTasks] = useState<Array<{ id: string; title: string; status: string; assigned_agent: string | null }>>([]);
  const [branch, setBranch] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [error, setError] = useState<{ section: "master" | "subagent"; message: string } | null>(null);

  // master form
  const [selectedMaster, setSelectedMaster] = useState<string | null>(null);
  const [masterName, setMasterName] = useState<string>("");

  const [editor, setEditor] = useState<Editor | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const setupUrl = `/api/projects/${projectId}/agentsetup`;

  async function loadContext() {
    const [a, t, g] = await Promise.all([
      fetch(`/api/projects/${projectId}/agents?summary=1`).then((r) => r.json()).catch(() => ({})),
      fetch(`/api/projects/${projectId}/tasks`).then((r) => r.json()).catch(() => ({})),
      fetch(`/api/projects/${projectId}/git`).then((r) => r.json()).catch(() => ({})),
    ]);
    setSessions((a as { sessions?: typeof sessions }).sessions ?? []);
    setTasks((t as { tasks?: typeof tasks }).tasks ?? []);
    setBranch((g as { current?: string }).current || null);
  }

  useEffect(() => {
    let ignore = false;
    fetch(setupUrl).then(async (res) => {
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (ignore) return;
      setOrchestration(data.orchestration);
      setAdapters(data.adapters);
      setLoadError(false);
    }).catch(() => {
      if (!ignore) setLoadError(true);
    });
    loadContext();
    return () => { ignore = true; };
  }, [projectId, refreshKey]);

  const cards = useMemo<AgentCardInfo[]>(
    () =>
      composeTopologyCards({
        orchestration: orchestration ?? { master: null, subagents: [] },
        sessions,
        tasks,
        branch,
        adapters,
      }),
    [orchestration, sessions, tasks, branch, adapters]
  );

  function openEditor(next: Editor | null) {
    setEditor(next);
    setRemoving(null);
    setError(null);
    setNotice(null);
  }

  async function saveTeam(
    method: "POST" | "PATCH" | "DELETE",
    body: { agentId?: string; role?: string; name?: string; agent_type?: string; policy?: AgentPolicy }
  ) {
    const isMaster = body.role === "master";
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(method === "DELETE" ? `${setupUrl}?agentId=${body.agentId}` : setupUrl, {
        method,
        headers: { "Content-Type": "application/json" },
        body: method === "DELETE" ? undefined : JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.orchestration) {
        setError({ section: isMaster ? "master" : "subagent", message: data.error || "Could not save changes. Try again." });
        return;
      }
      setOrchestration(data.orchestration);
      if (isMaster) {
        setMasterName("");
        setNotice(`Master set to ${data.agent.name}.`);
      } else {
        openEditor(null);
      }
    } catch {
      setError({ section: isMaster ? "master" : "subagent", message: "Could not reach Gridmind. Check the server and try again." });
    } finally {
      setBusy(false);
    }
  }

  const master = orchestration?.master ?? null;
  const masterType = selectedMaster ?? master?.agent_type ?? Object.keys(adapters).find((key) => adapters[key].available) ?? "opencode";
  const masterCard = cards.find((c) => c.role === "master") ?? null;
  const teamReady = cards.every((c) => c.connected);
  const subCards = cards.filter((c) => c.role !== "master");

  const autoTasks = tasks.filter((t) => t.assigned_agent === "auto" || t.assigned_agent === "master");

  return (
    <div className="flex flex-col gap-4">
      {loadError && <p role="alert" className="text-xs text-red">Could not refresh the team. Check the Gridmind server.</p>}
      {notice && (
        <div className="flex items-center justify-between rounded-lg border border-green/25 bg-green-soft px-3 py-2 text-[11px] text-green">
          <span>{notice}</span>
          <Button size="xs" variant="ghost" onClick={() => setNotice(null)}>
            dismiss
          </Button>
        </div>
      )}

      {orchestration && !master && (
        <div className="flex flex-col gap-3 rounded-xl border border-amber/25 bg-amber-soft px-4 py-3.5 md:flex-row md:items-center md:justify-between">
          <div>
            <div className="flex items-center gap-2 text-[13px] font-semibold text-amber">
              <span aria-hidden>⚠</span> No Master Agent configured
            </div>
            <p className="mt-0.5 text-[11px] text-fg-muted">
              Choose a master to coordinate work, or run a subagent directly from Agents.
            </p>
          </div>
          <a
            href="#master-config"
            className="inline-flex h-7.5 items-center rounded-md bg-accent px-3 text-xs font-semibold text-accent-on hover:opacity-95 transition-opacity cursor-pointer"
          >
            Configure Master
          </a>
        </div>
      )}

      <Card>
        <CardHeader
          title="Agent topology"
          subtitle={
            master
              ? `${master.name} coordinates ${subCards.length} subagent${subCards.length === 1 ? "" : "s"}`
              : "No orchestration configured"
          }
          right={
            master ? <Badge tone={teamReady ? "green" : "amber"}>{teamReady ? "team ready" : "some agents offline"}</Badge> : <Badge tone="amber">no master</Badge>
          }
        />
        <div className="p-4">
          <TeamGraph
            cards={cards}
            height={master ? 380 : 160}
            onSelect={(c) => c.sessionId && onOpenSession?.(c.sessionId)}
            emptyHint="Add a worker or reviewer in Subagents below."
          />
        </div>
      </Card>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div id="master-config" className="min-w-0">
        <Card>
          <CardHeader
            title="Master / Orchestrator"
            subtitle="Plans work across the team."
            right={master ? <Badge tone="accent">{master.agent_type}</Badge> : <Badge tone="amber">not set</Badge>}
          />
          <div className="flex flex-col gap-4 p-4">
            {master && masterCard && (
              <div className="flex items-center gap-3 rounded-lg border border-border-strong bg-bg-subtle px-3 py-2.5">
                <Dot tone={masterCard.statusTone} pulse={masterCard.working} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[12px] font-semibold text-fg">{master.name}</span>
                    <Badge tone={agentTone(master.agent_type)}>{master.agent_type}</Badge>
                  </div>
                  <div className="text-[10px] text-fg-dim">
                    {masterCard.connected
                      ? "connected · ready to orchestrate"
                      : "disconnected · CLI not found on PATH"}
                  </div>
                </div>
                <span className="text-[10px] font-medium uppercase tracking-wide text-fg-dim">
                  {masterCard.statusLabel}
                </span>
              </div>
            )}

            <div className="flex flex-col gap-2">
              <fieldset>
                <legend className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-fg-dim">Available agents</legend>
                <div className="grid grid-cols-2 gap-2">
                  {Object.entries(adapters).map(([k, v]) => (
                    <button
                      key={k}
                      onClick={() => setSelectedMaster(k)}
                      aria-pressed={masterType === k}
                      className={cn(
                        "flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 rounded-md border px-3 py-2 text-xs font-medium transition-colors cursor-pointer",
                        masterType === k
                          ? "border-accent bg-accent-soft text-fg"
                          : "border-border-strong bg-bg text-fg-muted hover:border-fg-dim"
                      )}
                    >
                      <span className={cn("size-1.5 rounded-full", v.available ? "bg-green" : "bg-fg-dim")} />
                      {v.label}
                      {!v.available && <span className="text-[9px] font-normal text-fg-dim">not installed</span>}
                    </button>
                  ))}
                </div>
              </fieldset>
              <Field label="Display name">
                <Input
                  value={masterName}
                  maxLength={100}
                  onChange={(e) => setMasterName(e.target.value)}
                  placeholder={master ? `${master.name} (keeps current)` : "e.g. Lead Orchestrator"}
                />
              </Field>
              {error?.section === "master" && <p role="alert" className="text-xs text-red">{error.message}</p>}
              <Button
                onClick={() => saveTeam("POST", { agent_type: masterType, role: "master", name: masterName.trim() })}
                disabled={busy || !orchestration}
              >
                {busy ? <Spinner /> : null}
                {master ? "Replace master agent" : "Set as master"}
              </Button>
            </div>
          </div>
        </Card>
        </div>

        <Card>
          <CardHeader
            title={editor ? (editor === "new" ? "New subagent" : "Edit subagent") : "Subagents"}
            subtitle={editor ? "Settings apply to future runs." : "Run a saved profile from Agents."}
            right={!editor && (
              <Button variant="outline" disabled={busy || !orchestration} onClick={() => openEditor("new")}>
                + Add subagent
              </Button>
            )}
          />
          <div className="flex flex-col gap-2 p-3">
            {editor ? (
              <SubagentEditor
                editor={editor}
                adapters={adapters}
                busy={busy}
                error={error?.section === "subagent" ? error.message : null}
                onCancel={() => openEditor(null)}
                onSave={(draft) => saveTeam(editor === "new" ? "POST" : "PATCH", {
                  agentId: editor === "new" ? undefined : editor.id,
                  ...draft,
                })}
              />
            ) : (
              <>
                {error?.section === "subagent" && <p role="alert" className="text-xs text-red">{error.message}</p>}
                {orchestration?.subagents.length === 0 && (
                  <div className="rounded-lg border border-dashed border-border-strong px-4 py-8 text-center">
                    <div className="text-xs font-medium text-fg-muted">No subagents yet</div>
                    <p className="mt-1 text-[11px] text-fg-dim">Add a worker or reviewer and choose what it can see and do in Gridmind.</p>
                  </div>
                )}
                {orchestration?.subagents.map((agent) => {
                  const card = subCards.find((c) => c.id === agent.id);
                  const label = profileLabel(agent, orchestration.subagents);
                  const { context_level, permissions } = agent.policy;
                  return (
                    <div key={agent.id} className="rounded-lg border border-border px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <Dot tone={card?.statusTone} pulse={card?.working} />
                        <span className="min-w-0 flex-1 truncate text-xs font-semibold text-fg" title={label}>{label}</span>
                        <Button size="xs" variant="outline" aria-label={`Edit ${label}`} disabled={busy} onClick={() => openEditor(agent)}>Edit</Button>
                        <Button size="xs" variant="ghost" aria-label={`Remove ${label}`} disabled={busy} onClick={() => { setRemoving(agent.id); setError(null); }}>Remove</Button>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-fg-dim">
                        <Badge>{AGENT_ROLE_LABEL[agent.role]}</Badge>
                        <span>{adapters[agent.agent_type]?.label ?? agent.agent_type}</span>
                        <span>{card?.statusLabel}</span>
                        {card?.taskTitle && <span className="truncate">· {card.taskTitle}</span>}
                      </div>
                      <p className="mt-2 text-[11px] leading-relaxed text-fg-muted">
                        <span className="font-medium text-accent">{CONTEXT_LABELS[context_level]}</span>
                        {" · "}{permissions.length ? permissions.map((key) => PERMISSION_LABELS[key]).join(" · ") : "No extra API permissions"}
                      </p>
                      {removing === agent.id && (
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 text-[11px] text-fg">
                          Remove this profile and clear its task assignments?
                          {busy ? <Spinner /> : <Confirmation
                            onConfirm={() => saveTeam("DELETE", { agentId: agent.id })}
                            onCancel={() => openEditor(null)}
                          />}
                        </div>
                      )}
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Master assignments"
          subtitle="Select a task in Agents when starting a run."
          right={autoTasks.length > 0 ? <Badge tone="accent">{autoTasks.length} assigned</Badge> : undefined}
        />
        <div className="grid grid-cols-1 gap-4 p-4 md:grid-cols-2">
          {autoTasks.length === 0 ? (
            <div className="text-[11px] leading-relaxed text-fg-dim">
              No auto-assigned tasks yet. On the{" "}
              <span className="text-fg-muted">Tasks</span> tab, assign a task to <span className="text-fg-muted">Auto / Master</span>{" "}
              to see it here alongside the team.
            </div>
          ) : (
            autoTasks.map((t) => (
              <div key={t.id} className="rounded-lg border border-border bg-bg-subtle p-3">
                <MiniChain taskTitle={t.title} master={masterCard} subs={subCards} />
              </div>
            ))
          )}
        </div>
      </Card>
    </div>
  );
}

const CONTEXT_HINTS: Record<ContextLevel, string> = {
  prompt: "Only your prompt. Gridmind withholds task details, memory, handoffs and project context.",
  task: "The linked task, its handoffs and memory, plus this session’s private memory. Link a task when launching for task details.",
  project: "Adds shared project memory, project context and decisions to the assigned task and session context.",
};

function SubagentEditor({
  editor, adapters, busy, error, onCancel, onSave,
}: {
  editor: Editor;
  adapters: Adapters;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (draft: Omit<Subagent, "id">) => void;
}) {
  const existing = editor === "new" ? null : editor;
  const [name, setName] = useState(existing?.name ?? "");
  const [agentType, setAgentType] = useState(
    existing?.agent_type ?? Object.keys(adapters).find((key) => adapters[key].available) ?? "opencode"
  );
  const [role, setRole] = useState<AgentRole>(existing?.role ?? "worker");
  const [customPolicy, setCustomPolicy] = useState<AgentPolicy | null>(existing?.policy ?? null);
  const policy = customPolicy ?? defaultPolicy(role);
  const { context_level: level, permissions } = policy;

  function changeContext(next: ContextLevel) {
    setCustomPolicy({
      context_level: next,
      permissions: permissions.filter((key) => permissionAvailable(next, key)),
    });
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSave({ name: name.trim(), agent_type: agentType, role, policy });
      }}
    >
      <fieldset disabled={busy} className="@container flex min-w-0 flex-col gap-4">
        <div className="grid grid-cols-2 gap-3 @lg:grid-cols-[1.3fr_1fr_1fr]">
          <Field label={existing ? "Name" : "Name (optional)"} className="col-span-2 min-w-0 @lg:col-span-1">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={100}
              required={!!existing}
              placeholder={adapters[agentType]?.label ?? agentType}
              autoFocus
            />
          </Field>
          <Field label="Agent" className="min-w-0">
            <Select value={agentType} onChange={(e) => setAgentType(e.target.value)}>
              {Object.entries(adapters).map(([key, adapter]) => (
                <option key={key} value={key}>{adapter.label}{adapter.available ? "" : " (not installed)"}</option>
              ))}
            </Select>
          </Field>
          <Field label="Role" className="min-w-0">
            <Select value={role} onChange={(e) => setRole(e.target.value as AgentRole)}>
              <option value="worker">Worker</option>
              <option value="reviewer">Reviewer</option>
            </Select>
          </Field>
        </div>

        <fieldset aria-describedby="agent-context-hint">
          <legend className="mb-2 text-xs font-medium text-fg">Context level</legend>
          <div className="grid gap-1.5 @sm:grid-cols-3">
            {CONTEXT_LEVELS.map((key) => (
              <label key={key} className={cn(
                "flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-2 text-[11px] font-medium transition-colors",
                level === key ? "border-accent bg-accent-soft text-accent" : "text-fg-muted hover:border-border-strong"
              )}>
                <input
                  type="radio"
                  name="context_level"
                  value={key}
                  checked={level === key}
                  onChange={() => changeContext(key)}
                  className="accent-accent"
                />
                {CONTEXT_LABELS[key]}
              </label>
            ))}
          </div>
          <p id="agent-context-hint" className="mt-1.5 text-[11px] leading-relaxed text-fg-muted">{CONTEXT_HINTS[level]}</p>
        </fieldset>

        <fieldset className="border-t border-border pt-3">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-1">
            <h4 id="agent-permissions" className="text-xs font-medium text-fg">Gridmind API permissions</h4>
            <Button type="button" variant="ghost" size="xs" onClick={() => setCustomPolicy(null)}>Reset to {role} defaults</Button>
          </div>
          <div role="group" aria-labelledby="agent-permissions" className="grid gap-x-3 @sm:grid-cols-2 @sm:grid-flow-col @sm:grid-rows-5">
            {AGENT_PERMISSIONS.map((key) => {
              const allowed = permissionAvailable(level, key);
              return (
                <label
                  key={key}
                  className={cn(
                    "flex items-center gap-2 rounded py-1.5 text-[11px]",
                    allowed ? "cursor-pointer text-fg hover:text-accent" : "cursor-not-allowed text-fg-dim"
                  )}
                >
                  <input
                    type="checkbox"
                    disabled={!allowed}
                    checked={permissions.includes(key)}
                    onChange={(event) => setCustomPolicy({
                      context_level: level,
                      permissions: event.target.checked ? [...permissions, key] : permissions.filter((item) => item !== key),
                    })}
                    className="size-3.5 shrink-0 accent-accent"
                  />
                  {PERMISSION_LABELS[key]}
                </label>
              );
            })}
          </div>
          {level !== "project" && (
            <p className="mt-1 text-[11px] text-fg-dim">Disabled actions require more context. Reducing context clears incompatible permissions.</p>
          )}
        </fieldset>

        <p className="rounded-md bg-bg-subtle px-3 py-2.5 text-[11px] leading-relaxed text-fg-muted">
          Every subagent can report progress and results. These controls apply to the Gridmind agent API. The CLI keeps your local account’s file and shell access.
        </p>
        {error && <p role="alert" className="text-xs text-red">{error}</p>}
        {name.length > 100 && <p role="alert" className="text-xs text-red">Shorten the name to 100 characters or fewer.</p>}
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
          <Button type="submit" disabled={busy || (!!existing && !name.trim()) || name.length > 100}>
            {busy && <Spinner />}
            {existing ? "Save changes" : "Add subagent"}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
