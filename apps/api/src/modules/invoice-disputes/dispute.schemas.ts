import { z } from "zod";
const objectId = z.string().regex(/^[a-f\\d]{24}$/i);
const evidenceSchema = z.object({
 reference: z.string().trim().min(1).max(500),
 label: z.string().trim().max(160).optional().default(""),
 mediaType: z.string().trim().max(100).optional().default(""),
}).strict();
export const openDisputeSchema = z.object({
 invoiceId: objectId,
 disputeNumber: z.string().trim().min(1).max(80),
 category: z.enum(["quantity", "pricing", "quality", "delivery", "tax", "documentation", "other"]),
 reason: z.string().trim().min(10).max(2000),
 requestedResolution: z.string().trim().min(5).max(1000),
 evidence: z.array(evidenceSchema).max(10).optional().default([]),
}).strict();
export const supplierResponseSchema = z.object({
 message: z.string().trim().min(5).max(2000),
 evidence: z.array(evidenceSchema).max(10).optional().default([]),
}).strict();
export const resolveDisputeSchema = z.object({
 outcome: z.enum(["upheld", "dismissed"]),
 resolutionNote: z.string().trim().min(10).max(2000),
}).strict();
export type OpenDisputeInput = z.infer<typeof openDisputeSchema>;
export type SupplierResponseInput = z.infer<typeof supplierResponseSchema>;
export type ResolveDisputeInput = z.infer<typeof resolveDisputeSchema>;
