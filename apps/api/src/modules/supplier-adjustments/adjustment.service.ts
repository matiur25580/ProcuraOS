import mongoose, { Types } from "mongoose";
import { AuditEvent } from "../../models/audit-event.model.js";
import { SupplierAdjustment } from "../../models/supplier-adjustment.model.js";
import { SupplierInvoice } from "../../models/supplier-invoice.model.js";
import { SupplierPayment } from "../../models/supplier-payment.model.js";
import type { ApplyAdjustmentInput } from "./adjustment.schemas.js";
type Meta = { ipAddress?: string; userAgent?: string };
export class AdjustmentError extends Error {
 constructor(message: string, readonly statusCode = 400) { super(message); this.name = "AdjustmentError"; }
}
export async function listSupplierAdjustments(org: string) {
 return SupplierAdjustment.find({ organizationId: org }).sort({ createdAt: -1 }).limit(200).populate("invoiceId", "invoiceNumber status totalMinor currency").lean();
}
export async function applySupplierAdjustment(org: string, actor: string, input: ApplyAdjustmentInput, meta: Meta) {
 if (!Types.ObjectId.isValid(input.invoiceId)) throw new AdjustmentError("Invalid supplier invoice identifier");
 const session = await mongoose.startSession();
 let result: InstanceType<typeof SupplierAdjustment> | undefined;
 try {
  await session.withTransaction(async () => {
   if (await SupplierAdjustment.exists({ organizationId: org, adjustmentNumber: input.adjustmentNumber }).session(session)) {
    throw new AdjustmentError("An adjustment with this number already exists in this organization", 409);
   }
   const invoice = await SupplierInvoice.findOne({ _id: input.invoiceId, organizationId: org, status: "approved" }).session(session);
   if (!invoice) throw new AdjustmentError("Only an approved invoice in this organization can be adjusted", 409);
   const payments = await SupplierPayment.find({ organizationId: org, invoiceId: invoice._id, status: { $in: ["scheduled", "paid"] } }).select("amountMinor").session(session).lean();
   const committed = payments.reduce((sum, payment) => sum + payment.amountMinor, 0);
   if (!Number.isSafeInteger(committed)) throw new AdjustmentError("Existing payment allocations exceed safe monetary precision", 409);
   const delta = input.kind === "credit_note" ? -input.amountMinor : input.amountMinor;
   const nextTotal = invoice.totalMinor + delta;
   if (!Number.isSafeInteger(nextTotal) || nextTotal < committed || nextTotal < 0) {
    throw new AdjustmentError("Adjustment would reduce the invoice below already scheduled or paid allocations", 409);
   }
   const updated = await SupplierInvoice.findOneAndUpdate(
    { _id: invoice._id, organizationId: org, status: "approved", paymentAllocationVersion: invoice.paymentAllocationVersion },
    { $inc: { totalMinor: delta, paymentAllocationVersion: 1 } },
    { new: true, session, runValidators: true },
   );
   if (!updated) throw new AdjustmentError("Invoice changed concurrently; retry the adjustment", 409);
   const docs = await SupplierAdjustment.create([{
    organizationId: org, invoiceId: invoice._id, invoiceNumber: invoice.invoiceNumber,
    supplierId: invoice.supplierId, adjustmentNumber: input.adjustmentNumber, kind: input.kind,
    amountMinor: input.amountMinor, reason: input.reason, reference: input.reference, appliedBy: actor,
   }], { session });
   const adjustment = docs[0];
   if (!adjustment) throw new Error("Adjustment creation returned no document");
   await AuditEvent.create([{
    organizationId: org, actorUserId: actor, action: "supplier_invoice.adjusted",
    targetType: "supplier_invoice", targetId: invoice.id,
    metadata: { adjustmentId: adjustment.id, adjustmentNumber: adjustment.adjustmentNumber, kind: adjustment.kind, amountMinor: adjustment.amountMinor, previousTotalMinor: invoice.totalMinor, adjustedTotalMinor: nextTotal, currency: invoice.currency, reason: adjustment.reason },
    ...(meta.ipAddress ? { ipAddress: meta.ipAddress } : {}),
    ...(meta.userAgent ? { userAgent: meta.userAgent } : {}),
   }], { session });
   result = adjustment;
  });
 } catch (error) {
  if (error && typeof error === "object" && "code" in error && error.code === 11000) throw new AdjustmentError("An adjustment with this number already exists in this organization", 409);
  throw error;
 } finally { await session.endSession(); }
 if (!result) throw new Error("Adjustment transaction completed without a record");
 return result;
}
