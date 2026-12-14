import { z } from "zod";

export const proposeSettlementSchema = z.object({}).strict();
export const reverseSettlementSchema = z.object({
  reason: z.string().trim().min(10).max(1000),
}).strict();
