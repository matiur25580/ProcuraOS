import { z } from "zod";
const objectId = z.string().regex(/^[a-f\d]{24}$/i);
export const schedulePaymentSchema = z.object({
 invoiceId: objectId,
 amountMinor: z.number().int().positive().max(100000000000),
 idempotencyKey: z.string().trim().min(8).max(120),
 paymentMethod: z.enum(["bank_transfer", "cash", "card", "other"]),
 dueDate: z.string().datetime({ offset: true }).optional(),
}).strict();
export const settlePaymentSchema = z.object({
 externalReference: z.string().trim().min(3).max(120),
 paidAt: z.string().datetime({ offset: true }).optional().refine(value => !value || new Date(value).getTime() <= Date.now(), "Settlement date cannot be in the future"),
}).strict();
export const failPaymentSchema = z.object({
 reason: z.string().trim().min(5).max(500),
}).strict();
export type SchedulePaymentInput = z.infer<typeof schedulePaymentSchema>;
