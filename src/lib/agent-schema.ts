import { z } from "zod";
import { AGENT_PERMISSIONS, CONTEXT_LEVELS, permissionAvailable } from "./agent-policy";

export const policySchema = z.strictObject({
  context_level: z.enum(CONTEXT_LEVELS),
  permissions: z.array(z.enum(AGENT_PERMISSIONS)).max(AGENT_PERMISSIONS.length),
}).refine(
  ({ permissions }) => new Set(permissions).size === permissions.length,
  "Each permission must appear only once."
).refine(
  ({ context_level, permissions }) => permissions.every((key) => permissionAvailable(context_level, key)),
  "One or more permissions require a broader context level."
);
