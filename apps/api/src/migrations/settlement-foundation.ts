import mongoose from "mongoose";
import { connectToDatabase } from "../database/connection.js";
import { BankAccount } from "../models/bank-account.model.js";
import { FxQuoteSnapshot } from "../models/fx-quote-snapshot.model.js";
import { SettlementAllocation } from "../models/settlement-allocation.model.js";
import { SettlementBatch } from "../models/settlement-batch.model.js";
import { SettlementBatchLine } from "../models/settlement-batch-line.model.js";
import { SettlementFeeComponent } from "../models/settlement-fee-component.model.js";

async function migrate(): Promise<void> {
  await connectToDatabase();
  try {
    // These collections are additive. No existing payment or statement-line
    // documents are rewritten, backfilled, or deleted by this migration.
    await BankAccount.createIndexes();
    await FxQuoteSnapshot.createIndexes();
    await SettlementBatch.createIndexes();
    await SettlementAllocation.createIndexes();
    await SettlementBatchLine.createIndexes();
    await SettlementFeeComponent.createIndexes();
    console.info("Settlement foundation indexes are ready");
  } finally {
    await mongoose.disconnect();
  }
}

migrate().catch(error => {
  console.error("Settlement foundation migration failed:", error);
  process.exitCode = 1;
});
