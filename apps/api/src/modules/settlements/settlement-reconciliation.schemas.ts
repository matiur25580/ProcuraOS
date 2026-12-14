import { z } from "zod";

export const matchStatementToSettlementSchema = z.object({
  settlementBatchId: z.string().regex(/^[a-f0-9]{24}$/i),
  note: z.string().trim().min(10).max(500).optional(),
}).strict();
export type MatchStatementToSettlementInput = z.infer<typeof matchStatementToSettlementSchema>;
