import mongoose, { Types } from "mongoose";
import { AuditEvent } from "../../models/audit-event.model.js";
import { SupplierInvoice } from "../../models/supplier-invoice.model.js";
import { SupplierInvoiceDispute } from "../../models/supplier-invoice-dispute.model.js";
import type { OpenDisputeInput, ResolveDisputeInput, SupplierResponseInput } from "./dispute.schemas.js";
type Meta = { ipAddress?: string; userAgent?: string };
export class DisputeError extends Error {
 constructor(message: string, readonly statusCode = 400) { super(message); this.name = "DisputeError"; }
}
async function audit(org: string, actor: string, action: string, disputeId: string, metadata: Record<string, unknown>, meta: Meta, session: mongoose.ClientSession) {
 await AuditEvent.create([{ organizationId: org, actorUserId: actor, action, targetType: "supplier_invoice_dispute", targetId: disputeId, metadata, ...(meta.ipAddress ? { ipAddress: meta.ipAddress } : {}), ...(meta.userAgent ? { userAgent: meta.userAgent } : {}) }], { session });
}
export async function listInvoiceDisputes(org: string) {
 return SupplierInvoiceDispute.find({ organizationId: org }).sort({ createdAt: -1 }).limit(200).populate("invoiceId", "invoiceNumber status totalMinor currency").populate("supplierId", "displayName email").lean();
}
export async function openInvoiceDispute(org: string, actor: string, input: OpenDisputeInput, meta: Meta) {
 if (!Types.ObjectId.isValid(input.invoiceId)) throw new DisputeError("Invalid supplier invoice identifier");
 const session = await mongoose.startSession();
 let created: InstanceType<typeof SupplierInvoiceDispute> | undefined;
 try {
  await session.withTransaction(async () => {
   const invoice = await SupplierInvoice.findOne({ _id: input.invoiceId, organizationId: org, status: { $in: ["matched", "approved"] } }).session(session);
   if (!invoice) throw new DisputeError("A dispute can only be opened for a matched or approved invoice in this organization", 409);
   const existing = await SupplierInvoiceDispute.exists({ organizationId: org, invoiceId: invoice._id, status: { $in: ["open", "supplier_responded"] } }).session(session);
   if (existing) throw new DisputeError("This invoice already has an active dispute", 409);
   const docs = await SupplierInvoiceDispute.create([{
    organizationId: org, invoiceId: invoice._id, invoiceNumber: invoice.invoiceNumber, supplierId: invoice.supplierId,
    disputeNumber: input.disputeNumber, category: input.category, reason: input.reason,
    requestedResolution: input.requestedResolution, createdBy: actor,
    events: [{ type: "opened", actorUserId: actor, message: input.reason, evidence: input.evidence }],
   }], { session });
   created = docs[0];
   if (!created) throw new Error("Dispute creation returned no document");
   await audit(org, actor, "supplier_invoice_dispute.opened", created.id, { disputeNumber: created.disputeNumber, invoiceNumber: created.invoiceNumber, category: created.category }, meta, session);
  });
 } catch (error) {
  if (error && typeof error === "object" && "code" in error && error.code === 11000) throw new DisputeError("Dispute number already exists in this organization", 409);
  throw error;
 } finally { await session.endSession(); }
 const result = created as InstanceType<typeof SupplierInvoiceDispute> | undefined;
 if (!result) throw new Error("Dispute transaction completed without a record");
 return result;
}
export async function recordSupplierResponse(org: string, actor: string, id: string, input: SupplierResponseInput, meta: Meta) {
 if (!Types.ObjectId.isValid(id)) throw new DisputeError("Invalid dispute identifier");
 const session = await mongoose.startSession();
 let updated: InstanceType<typeof SupplierInvoiceDispute> | null = null;
 try {
  await session.withTransaction(async () => {
   const dispute = await SupplierInvoiceDispute.findOneAndUpdate(
    { _id: id, organizationId: org, status: "open" },
    { $set: { status: "supplier_responded" }, $push: { events: { type: "supplier_response", actorUserId: actor, message: input.message, evidence: input.evidence, occurredAt: new Date() } } },
    { new: true, session, runValidators: true },
   );
   if (!dispute) throw new DisputeError("Dispute was not found or is no longer awaiting a supplier response", 409);
   updated = dispute;
   await audit(org, actor, "supplier_invoice_dispute.supplier_responded", dispute.id, { disputeNumber: dispute.disputeNumber }, meta, session);
  });
 } finally { await session.endSession(); }
 const result = updated as InstanceType<typeof SupplierInvoiceDispute> | null;
 if (!result) throw new Error("Supplier response transaction completed without a record");
 return result;
}
export async function resolveInvoiceDispute(org: string, actor: string, id: string, input: ResolveDisputeInput, meta: Meta) {
 if (!Types.ObjectId.isValid(id)) throw new DisputeError("Invalid dispute identifier");
 const session = await mongoose.startSession();
 let updated: InstanceType<typeof SupplierInvoiceDispute> | null = null;
 try {
  await session.withTransaction(async () => {
   const dispute = await SupplierInvoiceDispute.findOneAndUpdate(
    { _id: id, organizationId: org, status: { $in: ["open", "supplier_responded"] } },
    { $set: { status: "resolved", resolutionOutcome: input.outcome, resolvedAt: new Date() }, $push: { events: { type: "resolved", actorUserId: actor, message: input.resolutionNote, outcome: input.outcome, occurredAt: new Date() } } },
    { new: true, session, runValidators: true },
   );
   if (!dispute) throw new DisputeError("Dispute was not found or has already been resolved", 409);
   updated = dispute;
   await audit(org, actor, "supplier_invoice_dispute.resolved", dispute.id, { disputeNumber: dispute.disputeNumber, outcome: input.outcome }, meta, session);
  });
 } finally { await session.endSession(); }
 const result = updated as InstanceType<typeof SupplierInvoiceDispute> | null;
 if (!result) throw new Error("Dispute resolution transaction completed without a record");
 return result;
}
