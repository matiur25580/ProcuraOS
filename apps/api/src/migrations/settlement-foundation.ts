import mongoose from "mongoose";
import { connectToDatabase } from "../database/connection.js";
import { BankAccount } from "../models/bank-account.model.js";
import { BankStatementLine } from "../models/bank-statement-line.model.js";
import { FxQuoteSnapshot } from "../models/fx-quote-snapshot.model.js";
import { SettlementAllocation } from "../models/settlement-allocation.model.js";
import { SettlementBatch } from "../models/settlement-batch.model.js";
import { SettlementBatchLine } from "../models/settlement-batch-line.model.js";
import { SettlementFeeComponent } from "../models/settlement-fee-component.model.js";

async function migrate(): Promise<void> {
  await connectToDatabase();
  try {
    // Additive index reconciliation only. Existing imported statement and
    // payment records are not rewritten, backfilled, or deleted.
    await BankAccount.createIndexes();
    await BankStatementLine.createIndexes();
    await FxQuoteSnapshot.createIndexes();
    await SettlementBatch.createIndexes();
    await SettlementAllocation.createIndexes();
    await SettlementBatchLine.createIndexes();
    await SettlementFeeComponent.createIndexes();
    console.info("Settlement and bank statement reconciliation indexes are ready");
  } finally {
    await mongoose.disconnect();
  }
}

migrate().catch(error => {
  console.error("Settlement foundation migration failed:", error);
  process.exitCode = 1;
});
