import { Schema, model } from "mongoose";

const safeMinorAmount = {
  validator: (value: number) => Number.isSafeInteger(value) && value >= 0,
  message: "Amount must be a non-negative safe integer in minor units",
};

const schema = new Schema({
  organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true, immutable: true },
  batchNumber: { type: String, required: true, trim: true, maxlength: 80, immutable: true },
  // Draft batch details remain editable. The service layer freezes them atomically
  // when the batch transitions to confirmed.
  bankAccountId: { type: Schema.Types.ObjectId, ref: "BankAccount", required: true },
  bankCurrency: { type: String, required: true, uppercase: true, match: /^[A-Z]{3}$/ },
  bankValueDate: { type: Date, required: true },
  bankReference: { type: String, trim: true, maxlength: 160, default: "" },
  bankDebitMinor: { type: Number, required: true, min: 1, max: Number.MAX_SAFE_INTEGER, validate: safeMinorAmount },
  bankFeeMinor: { type: Number, required: true, min: 0, max: Number.MAX_SAFE_INTEGER, default: 0, validate: safeMinorAmount },
  status: { type: String, enum: ["draft", "proposed", "confirmed", "reversed"], default: "draft", index: true },
  source: { type: String, enum: ["manual", "statement_import", "legacy_import"], default: "manual", immutable: true },
  createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  proposedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  proposedAt: { type: Date, default: null },
  confirmedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  confirmedAt: { type: Date, default: null },
  reversedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  reversedAt: { type: Date, default: null },
  reversalOfBatchId: { type: Schema.Types.ObjectId, ref: "SettlementBatch", default: null, immutable: true },
  reversalReason: { type: String, trim: true, maxlength: 1000, default: "" },
  version: { type: Number, required: true, default: 0, min: 0 },
}, { timestamps: true, optimisticConcurrency: true, strict: "throw" });

schema.index({ organizationId: 1, batchNumber: 1 }, { unique: true });
schema.index({ organizationId: 1, status: 1, bankValueDate: -1 });
schema.index({ organizationId: 1, bankAccountId: 1, bankValueDate: -1 });
schema.index({ organizationId: 1, reversalOfBatchId: 1 }, {
  unique: true,
  partialFilterExpression: { reversalOfBatchId: { $type: "objectId" } },
});

export const SettlementBatch = model("SettlementBatch", schema);
