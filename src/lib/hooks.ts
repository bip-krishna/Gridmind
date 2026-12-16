"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type LiveEvent = {
  id: number;
  projectId: string;
  type: string;
  payload: Record<string, unknown>;
  ts: number;
};

const REFRESH_TYPES: Set<string> = new Set([
  "agent:started",
  "agent:finished",
  "agent:error",
  "task:created",
  "task:updated",
  "task:deleted",
  "task:started",
  "task:completed",
  "task:failed",
  "task:blocked",
  "session:started",
  "session:finished",
  "git:commit",
  "git:branch-created",
  "git:branch-checkout",
  "context:set",
  "context:deleted",
  "decision:created",
  "memory:created",
  "memory:capture-pending",
  "memory:capture-failed",
  "memory:updated",
  "memory:archived",
  "issue:imported",
  "pr:created",
  "agentsetup:master",
  "agentsetup:change",
]);
export { REFRESH_TYPES };
export type { LiveEvent };

export function useSSE(projectId: string, onEvent?: (e: LiveEvent) => void) {
  const [connected, setConnected] = useState(false);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    const es = new EventSource(`/api/projects/${projectId}/stream`);
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    es.onmessage = (msg) => {
      try {
        const data = JSON.parse(msg.data) as LiveEvent;
        if (onEventRef.current) onEventRef.current(data);
      } catch {
        /* keepalive */
      }
    };
    return () => es.close();
  }, [projectId]);

  return { connected };
}

export function useProjectPoll(projectId: string, intervalMs = 9000): {
  refreshKey: number;
  bump: () => void;
  connected: boolean;
} {
  const [refreshKey, setRefreshKey] = useState(0);
  const bump = useCallback(() => setRefreshKey((k) => k + 1), []);

  // Starting a task publishes several related events. Refresh once per burst,
  // including on reconnect when the stream sends its recent history.
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { connected } = useSSE(projectId, (e) => {
    if (!REFRESH_TYPES.has(e.type) || refreshTimer.current !== null) return;
    refreshTimer.current = setTimeout(() => {
      refreshTimer.current = null;
      bump();
    }, 120);
  });

  useEffect(() => {
    const t = setInterval(bump, intervalMs);
    return () => {
      clearInterval(t);
      if (refreshTimer.current !== null) clearTimeout(refreshTimer.current);
      refreshTimer.current = null;
    };
  }, [bump, intervalMs]);

  return { refreshKey, bump, connected };
}

// Panels on the overview request the same resources in the same render.
// Share pending GETs for one refresh only. Never cache a completed response.
const reads = new Map<string, Promise<unknown>>();
export function readProjectData<T>(url: string, refreshKey: number): Promise<T> {
  const key = `${refreshKey}:${url}`;
  const pending = reads.get(key);
  if (pending) return pending as Promise<T>;
  const request = fetch(url).then((response) => {
    if (!response.ok) throw new Error("Could not load project data. Try refreshing.");
    return response.json() as Promise<T>;
  }).finally(() => reads.delete(key));
  reads.set(key, request);
  return request;
}

export type FetchState<T> = { data: T | null; error: string | null; loading: boolean };

export function useFetch<T>(url: string, refreshKey: number): FetchState<T> {
  const [state, setState] = useState<FetchState<T>>({ data: null, error: null, loading: true });

  useEffect(() => {
    let ignore = false;
    setState((s) => ({ ...s, loading: true }));
    readProjectData<T>(url, refreshKey)
      .then((data) => {
        if (!ignore) setState({ data, error: null, loading: false });
      })
      .catch((err) => {
        if (!ignore) setState({ data: null, error: String(err), loading: false });
      });
    return () => {
      ignore = true;
    };
  }, [url, refreshKey]);

  return state;
}