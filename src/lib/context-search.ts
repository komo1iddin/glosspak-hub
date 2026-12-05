import { z } from "zod";

const month = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
  .optional()
  .catch(undefined);

const text = z.string().trim().min(1).max(200).optional().catch(undefined);

export const contextSearchSchema = z.object({
  org: z.array(z.string().min(1).max(100)).max(20).optional().catch(undefined),
  dan: month,
  gacha: month,
  tkat: text,
  tkod: text,
  sol: z.enum(["yil"]).optional().catch(undefined),
});

export type ContextSearch = z.infer<typeof contextSearchSchema>;

export const CONTEXT_KEYS = ["org", "dan", "gacha", "tkat", "tkod", "sol"] as const;
