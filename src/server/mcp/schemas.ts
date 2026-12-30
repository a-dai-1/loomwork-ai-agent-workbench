import { z } from 'zod';
import { LIMITS } from '../../shared/constants';

export const mcpTransportSchema = z.enum(['stdio', 'streamable-http', 'sse']);

const keyValueMapSchema = z.record(z.string(), z.string().max(8_000));

export const mcpServerInputSchema = z
  .object({
    name: z.string().trim().min(1).max(LIMITS.mcpServerNameChars),
    description: z.string().max(LIMITS.mcpDescriptionChars).optional(),
    transport: mcpTransportSchema,
    command: z.string().max(LIMITS.mcpCommandChars).optional(),
    args: z.array(z.string().max(LIMITS.mcpArgChars)).max(LIMITS.mcpArgs).optional(),
    env: keyValueMapSchema.optional(),
    url: z.string().max(LIMITS.mcpUrlChars).optional(),
    headers: keyValueMapSchema.optional(),
    enabled: z.boolean().optional(),
    autoApprove: z.boolean().optional(),
  })
  .strict();

export const mcpServerPatchSchema = z
  .object({
    enabled: z.boolean().optional(),
    autoApprove: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'At least one field must be provided.');

export const builtinToolApprovalSchema = z
  .object({
    requiresApproval: z.boolean(),
  })
  .strict();

export const mcpTestSchema = mcpServerInputSchema.extend({
  id: z.string().uuid().optional(),
});

export type McpServerInput = z.infer<typeof mcpServerInputSchema>;
export type McpServerPatch = z.infer<typeof mcpServerPatchSchema>;
export type McpTestInput = z.infer<typeof mcpTestSchema>;
