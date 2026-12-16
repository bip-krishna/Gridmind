import { NextResponse } from "next/server";
import { z } from "zod";
import { getProject, getOrchestration, setMasterAgent, createAgent, updateAgent, deleteAgent, getAgent } from "@/lib/db";
import { adaptersStatus, AGENT_TYPES, getAdapter, newId } from "@/lib/agents";
import { policySchema } from "@/lib/agent-schema";
import { publish } from "@/lib/events";

export const runtime = "nodejs";

const profile = z.strictObject({
  agent_type: z.string().toLowerCase().pipe(z.enum(AGENT_TYPES)),
  role: z.string().toLowerCase().pipe(z.enum(["master", "worker", "reviewer"])),
  name: z.string().trim().max(100).optional(),
  policy: policySchema.optional(),
});
const patch = profile.partial().extend({ agentId: z.string().min(1) });
type Route = { params: Promise<{ id: string }> };
const error = (message: string, status = 400) => NextResponse.json({ error: message }, { status });

export async function GET(_req: Request, { params }: Route) {
  const { id } = await params;
  if (!getProject(id)) return error("Project not found.", 404);
  const orchestration = getOrchestration(id);
  const { master, subagents } = orchestration;
  return NextResponse.json({
    orchestration, agents: master ? [master, ...subagents] : subagents, adapters: await adaptersStatus(),
  });
}

export async function POST(req: Request, { params }: Route) {
  const { id } = await params;
  if (!getProject(id)) return error("Project not found.", 404);
  const parsed = profile.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return error(parsed.error.issues[0].message);
  const { agent_type, role, name, policy } = parsed.data;
  if (role === "master" && policy) return error("Access profiles apply only to workers and reviewers.");
  const displayedName = name || (role === "master" && getOrchestration(id).master?.name) || getAdapter(agent_type).label;
  const agent = role === "master"
    ? setMasterAgent(id, { agent_type, name: displayedName })
    : createAgent(id, { id: newId(), name: displayedName, agent_type, role, policy });
  publish(id, role === "master" ? "agentsetup:master" : "agentsetup:change",
    { agentId: agent.id, role, agentType: agent_type, name: agent.name });
  return NextResponse.json({ agent, orchestration: getOrchestration(id) }, { status: 201 });
}

export async function PATCH(req: Request, { params }: Route) {
  const { id } = await params;
  if (!getProject(id)) return error("Project not found.", 404);
  const parsed = patch.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return error(parsed.error.issues[0].message);
  const { agentId, name, role, agent_type, policy } = parsed.data;
  const existing = getAgent(id, agentId);
  if (!existing) return error("Agent not found.", 404);
  const nextRole = role ?? existing.role;
  if ((nextRole === "master") !== (existing.role === "master") || (nextRole === "master" && policy)) {
    return error("Configure the lead agent separately from subagent profiles.");
  }
  const agent = updateAgent(id, {
    ...existing, name: name || existing.name, role: nextRole,
    agent_type: agent_type ?? existing.agent_type, policy: policy ?? existing.policy,
  });
  publish(id, "agentsetup:change", { agentId, name: agent.name, role: agent.role });
  return NextResponse.json({ agent, orchestration: getOrchestration(id) });
}

export async function DELETE(req: Request, { params }: Route) {
  const { id } = await params;
  if (!getProject(id)) return error("Project not found.", 404);
  const agentId = new URL(req.url).searchParams.get("agentId");
  if (!agentId) return error("agentId is required");
  const existing = getAgent(id, agentId);
  if (!existing) return error("Agent not found.", 404);
  deleteAgent(id, agentId);
  publish(id, "agentsetup:change", { removed: agentId, role: existing.role, agentType: existing.agent_type });
  return NextResponse.json({ orchestration: getOrchestration(id) });
}
