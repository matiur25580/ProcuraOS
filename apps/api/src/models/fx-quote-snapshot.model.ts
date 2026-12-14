import { Schema, model } from "mongoose";

const safePositiveInteger = {
  validator: (value: number) => Number.isSafeInteger(value) && value > 0,
  message: "Value must be a positive safe integer",
};

const schema = new Schema({
  organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true, immutable: true },
  baseCurrency: { type: String, required: true, uppercase: true, match: /^[A-Z]{3}$/, immutable: true },
  quoteCurrency: { type: String, required: true, uppercase: true, match: /^[A-Z]{3}$/, immutable: true },
  rateNumerator: { type: Number, required: true, validate: safePositiveInteger, immutable: true },
  rateDenominator: { type: Number, required: true, validate: safePositiveInteger, immutable: true },
  baseMinor: { type: Number, required: true, validate: safePositiveInteger, immutable: true },
  quoteMinor: { type: Number, required: true, validate: safePositiveInteger, immutable: true },
  roundingMode: { type: String, enum: ["down", "up", "half_up", "half_even"], required: true, immutable: true },
  rateSource: { type: String, enum: ["manual", "provider", "imported"], required: true, immutable: true },
  quotedAt: { type: Date, required: true, immutable: true },
  validUntil: { type: Date, required: true, immutable: true },
  capturedBy: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  providerQuoteId: { type: String, trim: true, maxlength: 160, default: "", immutable: true },
  evidenceReference: { type: String, trim: true, maxlength: 500, default: "", immutable: true },
}, { timestamps: true, strict: "throw", versionKey: false });

schema.path("quoteCurrency").validate(function (value: string) {
  return value !== this.baseCurrency;
}, "FX quote currencies must be different");
schema.path("validUntil").validate(function (value: Date) {
  return value.getTime() > this.quotedAt.getTime();
}, "FX quote expiry must be later than quote time");

schema.index({ organizationId: 1, baseCurrency: 1, quoteCurrency: 1, quotedAt: -1 });
schema.index({ organizationId: 1, validUntil: 1 });

export const FxQuoteSnapshot = model("FxQuoteSnapshot", schema);
