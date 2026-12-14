import { Schema, model } from "mongoose";

const schema = new Schema({
  organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true, immutable: true },
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
  currency: { type: String, required: true, uppercase: true, match: /^[A-Z]{3}$/ },
  accountReference: { type: String, trim: true, maxlength: 80, default: "" },
  status: { type: String, enum: ["active", "inactive"], default: "active", index: true },
  createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
}, { timestamps: true, optimisticConcurrency: true, strict: "throw" });

schema.index({ organizationId: 1, name: 1 }, { unique: true });
schema.index({ organizationId: 1, status: 1, currency: 1 });

export const BankAccount = model("BankAccount", schema);
