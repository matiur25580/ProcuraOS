import { z } from "zod";
const objectId = z.string().regex(/^[a-f\\d]{24}$/i);
export const applyAdjustmentSchema = z.object({
 invoiceId: objectId,
 adjustmentNumber: z.string().trim().min(1).max(80),
 kind: z.enum(["credit_note", "debit_adjustment"]),
 amountMinor: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
 reason: z.string().trim().min(5).max(1000),
 reference: z.string().trim().max(120).optional().default(""),
}).strict();
export type ApplyAdjustmentInput = z.infer<typeof applyAdjustmentSchema>;
