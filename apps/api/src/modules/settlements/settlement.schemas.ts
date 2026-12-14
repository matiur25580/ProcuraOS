import { z } from "zod";

const objectId = z.string().regex(/^[a-f\\d]{24}$/i);
const minorAmount = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

const allocationSchema = z.object({
  supplierPaymentId: objectId,
  paymentPrincipalMinor: minorAmount,
  bankPrincipalMinor: minorAmount,
  fxQuoteSnapshotId: objectId.optional(),
  idempotencyKey: z.string().trim().min(8).max(120),
}).strict();

const feeSchema = z.object({
  feeType: z.enum(["bank_fee", "intermediary_fee", "lifting_fee", "other"]),
  amountMinor: minorAmount,
  payer: z.enum(["buyer", "supplier"]),
  sourceStatementLineId: objectId.optional(),
  reference: z.string().trim().max(160).optional(),
  evidenceReference: z.string().trim().max(500).optional(),
}).strict();

export const createSettlementDraftSchema = z.object({
  batchNumber: z.string().trim().min(2).max(80),
  bankAccountId: objectId,
  bankCurrency: z.string().regex(/^[A-Za-z]{3}$/).transform(value => value.toUpperCase()),
  bankValueDate: z.string().datetime({ offset: true }),
  bankReference: z.string().trim().max(160).optional(),
  bankDebitMinor: minorAmount,
  allocations: z.array(allocationSchema).min(1).max(250),
  fees: z.array(feeSchema).max(100).default([]),
}).strict().superRefine((value, context) => {
  const keys = new Set<string>();
  for (const [index, allocation] of value.allocations.entries()) {
    if (keys.has(allocation.idempotencyKey)) {
      context.addIssue({ code: "custom", path: ["allocations", index, "idempotencyKey"], message: "Allocation idempotency keys must be unique within the batch" });
    }
    keys.add(allocation.idempotencyKey);
    if (allocation.fxQuoteSnapshotId === undefined && value.bankCurrency !== value.bankCurrency) {
      context.addIssue({ code: "custom", path: ["allocations", index, "fxQuoteSnapshotId"], message: "FX quote snapshot is required for cross-currency allocations" });
    }
  }
});

export type CreateSettlementDraftInput = z.infer<typeof createSettlementDraftSchema>;
