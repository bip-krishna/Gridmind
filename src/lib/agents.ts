import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { nanoid } from "nanoid";

export type AgentStatus = "starting" | "running" | "thinking" | "done" | "error" | "stopped";

export type AgentMessage = {
  type: "status" | "output" | "final";
  step: string;
  text: string;
  sessionID?: string;
};

export type SpawnOptions = {
  repoPath: string;
  prompt: string;
  title: string;
  cwd?: string;
  scoped?: boolean;
  env?: Record<string, string>;
};

export type SpawnedAgent = {
  proc: ChildProcess;
  ready: Promise<void>;
};

/**
 * AgentAdapter: the single seam between GridMind and a coding agent.
 * Each adapter knows how to launch its CLI in headless mode and how to
 * translate raw output into AgentMessage events consumed by the runner.
 */
export interface AgentAdapter {
  readonly type: string;
  readonly label: string;
  isAvailable(): Promise<boolean>;
  spawn(options: SpawnOptions): SpawnedAgent;
  /** Map an output line / chunk to zero or more AgentMessages. */
  onLine(line: string, emit: (m: AgentMessage) => void): void;
}

export const AGENT_TYPES = ["opencode", "codex", "hermes"] as const;
export type AgentType = (typeof AGENT_TYPES)[number];

const execFileAsync = promisify(execFile);
const PROBE_TTL_MS = 15_000;
type Probe = { path: string | undefined; expiresAt: number; available: Promise<boolean> };
// Next can bundle routes separately. Share in-flight checks and their results
// across route handlers, keeping only the latest PATH for each adapter.
const processState = globalThis as typeof globalThis & {
  __gridmindAdapterProbes?: Map<AgentType, Probe>;
};
const probes = processState.__gridmindAdapterProbes ??= new Map<AgentType, Probe>();

function checkAvailability(type: AgentType): Promise<boolean> {
  const path = process.env.PATH;
  const cached = probes.get(type);
  if (cached && cached.path === path && cached.expiresAt > Date.now()) return cached.available;

  const available = execFileAsync(type, ["--version"], {
    timeout: 2_500, killSignal: "SIGKILL", windowsHide: true,
  }).then(() => true, () => false);
  probes.set(type, { path, expiresAt: Date.now() + PROBE_TTL_MS, available });
  return available;
}

function agentEnvironment(options: SpawnOptions) {
  const env = { ...process.env, ...options.env };
  // Scoped sessions use Gridmind's permission-checked integration, without
  // forwarding the dashboard's GitHub credential to the CLI.
  if (options.scoped) {
    delete env.GITHUB_TOKEN;
    delete env.GH_TOKEN;
  }
  return env;
}

export function byteLen(s: string): number {
  return Buffer.byteLength(s);
}

/** OpenCode adapter: `opencode run --format json`. */
export class OpenCodeAdapter implements AgentAdapter {
  readonly type = "opencode";
  readonly label = "OpenCode";

  isAvailable(): Promise<boolean> {
    return checkAvailability(this.type);
  }

  spawn(options: SpawnOptions): SpawnedAgent {
    const bin = this.type;
    const cwd = options.cwd ?? options.repoPath;
    const args = ["run", "--format", "json", "--title", options.title, options.prompt];
    const proc = spawn(bin, args, {
      cwd,
      env: agentEnvironment(options),
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { proc, ready: Promise.resolve() };
  }

  onLine(line: string, emit: (m: AgentMessage) => void): void {
    if (line.trim().length === 0) return;
    let data: unknown;
    try {
      data = JSON.parse(line);
    } catch {
      emit({ type: "output", step: "output", text: line });
      return;
    }
    const obj = data as {
      type?: string;
      part?: { type?: string; text?: string };
    };
    const t = obj.type ?? obj.part?.type;
    switch (t) {
      case "step_start":
        emit({ type: "status", step: "working", text: "Agent is working…" });
        break;
      case "text": {
        const text = obj.part?.text ?? "";
        if (text.trim().length > 0) emit({ type: "output", step: "responding", text });
        break;
      }
      case "step_finish":
        emit({ type: "status", step: "working", text: "Step finished; waiting for agent exit." });
        break;
      default:
        break;
    }
  }
}

/** Codex adapter: `codex exec --json`. */
export class CodexAdapter implements AgentAdapter {
  readonly type = "codex";
  readonly label = "Codex";

  isAvailable(): Promise<boolean> {
    return checkAvailability(this.type);
  }

  spawn(options: SpawnOptions): SpawnedAgent {
    const bin = this.type;
    const cwd = options.cwd ?? options.repoPath;
    const args = ["exec", "--json", "--skip-git-repo-check", options.prompt];
    const proc = spawn(bin, args, {
      cwd,
      env: agentEnvironment(options),
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { proc, ready: Promise.resolve() };
  }

  onLine(line: string, emit: (m: AgentMessage) => void): void {
    if (line.trim().length === 0) return;
    let data: unknown;
    try {
      data = JSON.parse(line);
    } catch {
      emit({ type: "output", step: "output", text: line });
      return;
    }
    const obj = data as {
      type?: string;
      message?: { content?: { text?: string }[]; role?: string };
      step?: string;
    };
    const t = obj.type;
    switch (t) {
      case "result":
        emit({ type: "final", step: "done", text: "" });
        break;
      case "message": {
        const text = obj.message?.content?.[0]?.text ?? "";
        if (text.trim().length > 0) emit({ type: "output", step: "responding", text });
        break;
      }
      default:
        break;
    }
  }
}

/** Hermes keeps its approval checks for scoped runs. */
export class HermesAdapter implements AgentAdapter {
  readonly type = "hermes";
  readonly label = "Hermes";

  isAvailable(): Promise<boolean> {
    return checkAvailability(this.type);
  }

  spawn(options: SpawnOptions): SpawnedAgent {
    const bin = this.type;
    const cwd = options.cwd ?? options.repoPath;
    const args = ["chat", "-q", options.prompt, "--oneshot"];
    if (!options.scoped) args.push("--yolo");
    const proc = spawn(bin, args, {
      cwd,
      env: agentEnvironment(options),
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { proc, ready: Promise.resolve() };
  }

  onLine(line: string, emit: (m: AgentMessage) => void): void {
    if (line.trim().length === 0) return;
    emit({ type: "output", step: "output", text: line });
  }
}

export function getAdapter(type: string): AgentAdapter {
  switch (type) {
    case "opencode":
      return new OpenCodeAdapter();
    case "codex":
      return new CodexAdapter();
    case "hermes":
      return new HermesAdapter();
    default:
      throw new Error(`unknown agent type: ${type}`);
  }
}

type AdapterStatuses = Record<AgentType, { available: boolean; label: string }>;

export async function adaptersStatus(): Promise<AdapterStatuses> {
  const entries = await Promise.all(AGENT_TYPES.map(async (type) => {
    const adapter = getAdapter(type);
    return [type, { available: await adapter.isAvailable(), label: adapter.label }] as const;
  }));
  return Object.fromEntries(entries) as AdapterStatuses;
}

export function newId(): string {
  return nanoid(14);
}
