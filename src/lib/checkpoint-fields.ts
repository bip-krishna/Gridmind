import { z } from "zod";

// Keep the bridge schema free of SQLite and server-only dependencies.
const details = z.array(z.string().trim().min(1).max(400)).max(8).optional();
export const checkpointFields = {
  summary: z.string().trim().min(1).max(1200).describe("What changed and what was verified, in a few sentences."),
  status: z.enum(["milestone", "done", "blocked", "failed"]).optional(),
  findings: details,
  decisions: details,
  blockers: details,
  next_steps: details,
  files: z.array(z.string().trim().min(1).max(250)).max(20).optional(),
  commits: z.array(z.string().trim().min(1).max(160)).max(10).optional(),
};
export const checkpointSchema = z.strictObject(checkpointFields);
export type CheckpointInput = z.infer<typeof checkpointSchema>;
export type Checkpoint = CheckpointInput & {
  status: NonNullable<CheckpointInput["status"]>;
  origin: "agent" | "automatic";
  agent: string;
};
