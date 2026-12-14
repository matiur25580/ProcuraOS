import { Schema, model } from "mongoose";

const safePositiveInteger = {
  validator: (value: number) => Number.isSafeInteger(value) && value > 0,
  message: "Amount must be a positive safe integer in minor units",
};

const schema = new Schema({
  organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true, immutable: true },
  settlementBatchId: { type: Schema.Types.ObjectId, ref: "SettlementBatch", required: true, immutable: true },
  supplierPaymentId: { type: Schema.Types.ObjectId, ref: "SupplierPayment", required: true, immutable: true },
  paymentCurrency: { type: String, required: true, uppercase: true, match: /^[A-Z]{3}$/, immutable: true },
  paymentPrincipalMinor: { type: Number, required: true, validate: safePositiveInteger, immutable: true },
  bankCurrency: { type: String, required: true, uppercase: true, match: /^[A-Z]{3}$/, immutable: true },
  bankPrincipalMinor: { type: Number, required: true, validate: safePositiveInteger, immutable: true },
  fxQuoteSnapshotId: { type: Schema.Types.ObjectId, ref: "FxQuoteSnapshot", default: null, immutable: true },
  allocationSequence: { type: Number, required: true, min: 1, max: Number.MAX_SAFE_INTEGER, validate: Number.isSafeInteger, immutable: true },
  idempotencyKey: { type: String, required: true, trim: true, minlength: 8, maxlength: 120, immutable: true },
  createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
}, { timestamps: true, strict: "throw", versionKey: false });

schema.path("fxQuoteSnapshotId").validate(function (value: unknown) {
  return this.paymentCurrency === this.bankCurrency ? value == null : value != null;
}, "An FX quote snapshot is required only when payment and bank currencies differ");

schema.index({ organizationId: 1, settlementBatchId: 1, allocationSequence: 1 }, { unique: true });
schema.index({ organizationId: 1, idempotencyKey: 1 }, { unique: true });
schema.index({ organizationId: 1, supplierPaymentId: 1, createdAt: -1 });
schema.index({ organizationId: 1, settlementBatchId: 1, supplierPaymentId: 1 });

export const SettlementAllocation = model("SettlementAllocation", schema);
