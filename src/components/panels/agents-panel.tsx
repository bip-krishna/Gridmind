"use client";

import { useEffect, useMemo, useState } from "react";
import { Badge, Button, Card, CardHeader, Dot, Empty, CopyButton, SplitView, TerminalViewer, SectionLabel } from "@/components/ui";
import { agentTone, cn, fmtTime, sessionStatusTone, timeAgo } from "@/lib/utils";
import { useFetch } from "@/lib/hooks";
import type { Session as StoredSession } from "@/lib/db";
import { AccessSummary, AgentLaunch } from "./agent-launch";

type Session = Pick<StoredSession, "id" | "agent_name" | "agent_type" | "parent_session_id" | "role" | "title" | "status" | "exit_code"> & {
  active: boolean;
  started_at: number;
};

export function AgentsPanel({
  projectId, refreshKey, compact = false, onOpenFull, onOpenSession, onOpenSetup, focusSessionId, onFocusConsumed,
}: {
  projectId: string;
  refreshKey: number;
  compact?: boolean;
  onOpenFull?: () => void;
  onOpenSession?: (id: string) => void;
  onOpenSetup?: () => void;
  focusSessionId?: string | null;
  onFocusConsumed?: () => void;
}) {
  const base = `/api/projects/${projectId}/agents`;
  const [revision, setRevision] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const [form, setForm] = useState<{ parent: Session | null } | null>(null);
  const { data, loading, error } = useFetch<{ sessions: Session[] }>(`${base}?summary=1`, refreshKey + revision);
  const sessions = useMemo(() => data?.sessions ?? [], [data]);
  const selected = sessions.find((s) => s.id === selectedId) ?? sessions[0] ?? null;

  useEffect(() => {
    if (focusSessionId && !compact && sessions.some((s) => s.id === focusSessionId)) {
      setSelectedId(focusSessionId);
      onFocusConsumed?.();
    }
  }, [focusSessionId, sessions, compact, onFocusConsumed]);

  const running = sessions.filter((s) => s.status === "running" || s.active).length;
  const sessionsByStatus = useMemo(() => {
    const out: Record<string, Session[]> = { running: [], done: [], error: [], stopped: [] };
    for (const s of sessions) out[s.status]?.push(s);
    return out;
  }, [sessions]);

  const heading = (
    <CardHeader
      title={form?.parent ? "Delegate to a subagent" : "Agent sessions"}
      subtitle={running ? `${running} active` : "Idle"}
      right={compact ? <Button onClick={onOpenFull} variant="outline" size="xs">View all</Button> :
        <Button onClick={() => setForm(form ? null : { parent: null })} variant="outline">
          {form ? "Close" : "Run agent"}
        </Button>}
    />
  );
  const empty = !data && loading
    ? <p className="p-4 text-xs text-fg-muted">Loading sessions…</p>
    : error ? <p className="p-4 text-xs text-red" role="alert">Could not load sessions. Try refreshing.</p>
    : <Empty title="No sessions yet" hint="Launch a saved subagent or start a basic run." />;

  if (compact) {
    return <Card>{heading}<div className="p-2">
      {!sessions.length ? empty : sessions.slice(0, 5).map((s) => (
        <SessionRow key={s.id} s={s} selected={false} onSelect={() => onOpenSession?.(s.id)} />
      ))}
    </div></Card>;
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        {heading}
        {form && <AgentLaunch
          key={form.parent?.id ?? "direct"}
          projectId={projectId}
          refreshKey={refreshKey}
          parent={form.parent}
          onOpenSetup={onOpenSetup}
          onLaunched={(id) => {
            setSelectedId(id);
            setForm(null);
            setRevision((n) => n + 1);
          }}
        />}
      </Card>
      {!selected ? <Card>{empty}</Card> : (
        <SplitView
          list={<Card><div className="p-2">
            <ColumnOfSessions sessions={sessionsByStatus} selected={selected} onSelect={(s) => setSelectedId(s.id)} />
          </div></Card>}
          detail={<SessionDetail
            key={selected.id} base={base} selected={selected} sessions={sessions}
            refreshKey={refreshKey + revision} onSelect={setSelectedId}
            onDelegate={() => setForm({ parent: selected })}
          />}
        />
      )}
    </div>
  );
}

function SessionDetail({ base, selected, sessions, refreshKey, onSelect, onDelegate }: {
  base: string;
  selected: Session;
  sessions: Session[];
  refreshKey: number;
  onSelect: (id: string) => void;
  onDelegate: () => void;
}) {
  const { data, error } = useFetch<{ session: Omit<StoredSession, "token"> }>(`${base}?sessionId=${encodeURIComponent(selected.id)}`, refreshKey);
  const session = data?.session;
  const parent = sessions.find((s) => s.id === selected.parent_session_id);
  const children = sessions.filter((s) => s.parent_session_id === selected.id);
  const lead = selected.role === "master";
  return (
    <Card className="lg:sticky lg:top-16">
      <CardHeader
        title={selected.title || "Untitled session"}
        subtitle={[selected.agent_name, selected.agent_type, selected.role, timeAgo(selected.started_at)].filter(Boolean).join(" · ")}
        right={<Badge tone={sessionStatusTone(selected.status)}>{selected.status}</Badge>}
      />
      {(lead || parent || session?.policy) && (
        <div className="space-y-2 border-b border-border px-4 py-3">
          {lead && <Button variant="outline" onClick={onDelegate}>Delegate to subagent</Button>}
          {parent && <button onClick={() => onSelect(parent.id)} className="block max-w-full cursor-pointer truncate text-xs text-accent hover:underline">Lead session · {parent.title}</button>}
          {children.map((child) => (
            <button key={child.id} className="block max-w-full cursor-pointer truncate text-xs text-accent hover:underline" onClick={() => onSelect(child.id)}>
              {child.agent_name} · {child.title} · {child.status}
            </button>
          ))}
          {session?.policy && <AccessSummary policy={session.policy} />}
        </div>
      )}
      {session ? <>
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 text-[11px] text-fg-dim">
          <Dot tone={selected.active ? "amber" : "dim"} pulse={selected.active} />
          <span className="font-mono uppercase">{session.current_step}</span>
          <span className="ml-auto">started {fmtTime(selected.started_at)}</span>
          <CopyButton text={session.prompt} label="copy prompt" />
        </div>
        {session.result_summary && <p className="break-words px-4 py-3 text-xs text-fg">{session.result_summary}</p>}
        <TerminalViewer output={session.output} maxHeight="420px" />
      </> : <p className="p-4 text-xs text-fg-muted">{error ? "Could not load output." : "Loading output…"}</p>}
    </Card>
  );
}

function ColumnOfSessions({
  sessions,
  selected,
  onSelect,
}: {
  sessions: Record<string, Session[]>;
  selected: Session | null;
  onSelect: (s: Session) => void;
}) {
  const order = ["running", "done", "error", "stopped"];
  const labels: Record<string, string> = { running: "Running", done: "Completed", error: "Failed", stopped: "Stopped" };

  return (
    <div className="flex flex-col gap-3">
      {order.map((bucket) => {
        const list = sessions[bucket] ?? [];
        if (list.length === 0) return null;
        return (
          <div key={bucket}>
            <SectionLabel className="px-2 pb-1">
              {labels[bucket]} · {list.length}
            </SectionLabel>
            <div className="flex flex-col">
              {list.map((s) => (
                <SessionRow key={s.id} s={s} selected={selected?.id === s.id} onSelect={() => onSelect(s)} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function SessionRow({ s, selected, onSelect }: { s: Session; selected: boolean; onSelect: () => void }) {
  return (
    <button
      onClick={onSelect}
      className={cn(
        "flex items-center gap-3 rounded-md px-2.5 py-2 text-left transition-colors duration-100 cursor-pointer w-full",
        selected ? "bg-bg-subtle border border-border-strong" : "border border-transparent hover:bg-bg-subtle/60"
      )}
    >
      <Dot tone={agentTone(s.agent_type)} pulse={s.active} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-[12px] font-medium text-fg">{s.title || "Untitled"}</span>
          <Badge tone={s.role === "master" ? "accent" : "dim"} className="normal-case capitalize">
            {s.role}
          </Badge>
        </div>
        <div className="truncate text-[10px] text-fg-dim">
          {s.agent_name ? s.agent_name + " · " : ""}{s.agent_type} · {s.status}
          {s.exit_code !== null && s.status === "error" ? ` (exit ${s.exit_code})` : ""}
        </div>
      </div>
      <span className="shrink-0 text-[10px] text-fg-dim">{timeAgo(s.started_at)}</span>
    </button>
  );
}
