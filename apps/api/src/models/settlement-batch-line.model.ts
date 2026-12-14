import { Schema, model } from "mongoose";

const schema = new Schema({
  organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true, immutable: true },
  settlementBatchId: { type: Schema.Types.ObjectId, ref: "SettlementBatch", required: true, immutable: true },
  bankStatementLineId: { type: Schema.Types.ObjectId, ref: "BankStatementLine", required: true, immutable: true },
  direction: { type: String, enum: ["debit", "credit"], required: true, immutable: true },
  amountMinor: {
    type: Number, required: true, min: 1, max: Number.MAX_SAFE_INTEGER,
    validate: { validator: Number.isSafeInteger, message: "Amount must be a safe integer in minor units" },
    immutable: true,
  },
  matchNote: { type: String, trim: true, maxlength: 500, default: "", immutable: true },
  createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
}, { timestamps: true, strict: "throw", versionKey: false });

schema.index({ organizationId: 1, bankStatementLineId: 1 }, { unique: true });
schema.index({ organizationId: 1, settlementBatchId: 1 }, { unique: true });
schema.index({ organizationId: 1, settlementBatchId: 1, createdAt: 1 });

export const SettlementBatchLine = model("SettlementBatchLine", schema);
