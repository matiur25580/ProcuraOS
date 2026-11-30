import { Schema, model } from "mongoose";
const evidence = new Schema({
 reference: { type: String, required: true, trim: true, maxlength: 500 },
 label: { type: String, trim: true, maxlength: 160, default: "" },
 mediaType: { type: String, trim: true, maxlength: 100, default: "" },
}, { _id: false });
const event = new Schema({
 type: { type: String, enum: ["opened", "supplier_response", "resolved"], required: true },
 actorUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
 message: { type: String, required: true, maxlength: 2000 },
 evidence: { type: [evidence], default: [] },
 outcome: { type: String, enum: ["upheld", "dismissed"], default: undefined },
 occurredAt: { type: Date, required: true, default: Date.now },
}, { _id: true });
const schema = new Schema({
 organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
 invoiceId: { type: Schema.Types.ObjectId, ref: "SupplierInvoice", required: true },
 invoiceNumber: { type: String, required: true, maxlength: 80 },
 supplierId: { type: Schema.Types.ObjectId, ref: "Supplier", required: true },
 disputeNumber: { type: String, required: true, trim: true, maxlength: 80 },
 category: { type: String, enum: ["quantity", "pricing", "quality", "delivery", "tax", "documentation", "other"], required: true },
 reason: { type: String, required: true, trim: true, minlength: 10, maxlength: 2000 },
 requestedResolution: { type: String, required: true, trim: true, minlength: 5, maxlength: 1000 },
 status: { type: String, enum: ["open", "supplier_responded", "resolved"], default: "open", index: true },
 resolutionOutcome: { type: String, enum: ["upheld", "dismissed"], default: null },
 resolvedAt: { type: Date, default: null },
 events: { type: [event], required: true, default: [] },
 createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
}, { timestamps: true, optimisticConcurrency: true });
schema.index({ organizationId: 1, disputeNumber: 1 }, { unique: true });
schema.index({ organizationId: 1, invoiceId: 1, status: 1 });
schema.index({ organizationId: 1, status: 1, createdAt: -1 });
export const SupplierInvoiceDispute = model("SupplierInvoiceDispute", schema);
