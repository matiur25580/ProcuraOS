import { Schema, model } from "mongoose";
const schema = new Schema({
 organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
 invoiceId: { type: Schema.Types.ObjectId, ref: "SupplierInvoice", required: true },
 invoiceNumber: { type: String, required: true, maxlength: 80 },
 supplierId: { type: Schema.Types.ObjectId, ref: "Supplier", required: true },
 adjustmentNumber: { type: String, required: true, trim: true, maxlength: 80 },
 kind: { type: String, enum: ["credit_note", "debit_adjustment"], required: true },
 amountMinor: { type: Number, required: true, min: 1, max: Number.MAX_SAFE_INTEGER },
 reason: { type: String, required: true, trim: true, minlength: 5, maxlength: 1000 },
 reference: { type: String, trim: true, maxlength: 120, default: "" },
 appliedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
 appliedAt: { type: Date, required: true, default: Date.now },
}, { timestamps: true });
schema.index({ organizationId: 1, adjustmentNumber: 1 }, { unique: true });
schema.index({ organizationId: 1, invoiceId: 1, createdAt: -1 });
export const SupplierAdjustment = model("SupplierAdjustment", schema);
