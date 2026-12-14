import { Schema, model } from "mongoose";

const schema = new Schema({
  organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true, immutable: true },
  settlementBatchId: { type: Schema.Types.ObjectId, ref: "SettlementBatch", required: true, immutable: true },
  feeType: { type: String, enum: ["bank_fee", "intermediary_fee", "lifting_fee", "other"], required: true, immutable: true },
  currency: { type: String, required: true, uppercase: true, match: /^[A-Z]{3}$/, immutable: true },
  amountMinor: {
    type: Number,
    required: true,
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
    validate: { validator: Number.isSafeInteger, message: "Fee must be a positive safe integer in minor units" },
    immutable: true,
  },
  payer: { type: String, enum: ["buyer", "supplier"], required: true, immutable: true },
  sourceStatementLineId: { type: Schema.Types.ObjectId, ref: "BankStatementLine", default: null, immutable: true },
  reference: { type: String, trim: true, maxlength: 160, default: "", immutable: true },
  evidenceReference: { type: String, trim: true, maxlength: 500, default: "", immutable: true },
  recordedBy: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
}, { timestamps: true, strict: "throw", versionKey: false });

schema.index({ organizationId: 1, settlementBatchId: 1, createdAt: 1 });
schema.index({ organizationId: 1, sourceStatementLineId: 1 });

export const SettlementFeeComponent = model("SettlementFeeComponent", schema);
