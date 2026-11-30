import { z } from "zod";

export const updateOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(140),
}).strict();

export const createInvitationSchema = z.object({
  email: z.string().trim().email().max(254),
  role: z.enum(["admin", "procurement_manager", "procurement_officer", "finance_manager", "auditor"]),
}).strict();

export const acceptInvitationSchema = z.object({
  token: z.string().min(32).max(128),
}).strict();

export const updateMemberSchema = z.object({
  role: z.enum(["admin", "procurement_manager", "procurement_officer", "finance_manager", "auditor"]).optional(),
  status: z.enum(["active", "suspended"]).optional(),
}).strict().refine((value) => value.role !== undefined || value.status !== undefined, {
  message: "Provide a role or status change",
});

export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;


export const auditQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  cursor: z.string().max(500).optional(),
  action: z.string().trim().max(100).optional(),
  targetType: z.string().trim().max(80).optional(),
  outcome: z.enum(["success", "failure"]).optional(),
    actorId: z.string().regex(/^[a-f0-9]{24}$/i).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
}).strict().refine(value => !value.from || !value.to || value.from <= value.to, {
  message: "The from date must be earlier than or equal to the to date",
});
export type AuditQuery = z.infer<typeof auditQuerySchema>;
