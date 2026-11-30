import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import mongoose, { Types } from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { AuditEvent } from "../../models/audit-event.model.js";
import { Organization } from "../../models/organization.model.js";
import { Supplier } from "../../models/supplier.model.js";
import { SupplierAdjustment } from "../../models/supplier-adjustment.model.js";
import { SupplierInvoice } from "../../models/supplier-invoice.model.js";
import { SupplierPayment } from "../../models/supplier-payment.model.js";
import { User } from "../../models/user.model.js";
import { applySupplierAdjustment, AdjustmentError, listSupplierAdjustments } from "./adjustment.service.js";
let repl: MongoMemoryReplSet;
let org: Types.ObjectId, actor: Types.ObjectId, invoice: Types.ObjectId;
const meta = { ipAddress: "127.0.0.1", userAgent: "adjustment integration test" };
beforeAll(async () => {
 repl = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
 await mongoose.connect(repl.getUri("procuraos_adjustments"));
 await Promise.all([User.init(), Organization.init(), Supplier.init(), SupplierInvoice.init(), SupplierPayment.init(), SupplierAdjustment.init(), AuditEvent.init()]);
}, 120000);
beforeEach(async () => {
 await Promise.all([SupplierAdjustment.deleteMany({}), SupplierPayment.deleteMany({}), SupplierInvoice.deleteMany({}), AuditEvent.deleteMany({}), Supplier.deleteMany({}), Organization.deleteMany({}), User.deleteMany({})]);
 const user = await User.create({ name: "Finance", email: "finance-adjustment@example.test", passwordHash: "test", emailVerifiedAt: new Date() });
 const organization = await Organization.create({ name: "Adjustment tenant", slug: "adjustment-tenant", createdBy: user._id });
 const supplier = await Supplier.create({ organizationId: organization._id, legalName: "Adjustment Supplier", displayName: "Adjustment Supplier", taxId: "ADJ-1", contactName: "AP", email: "ap@adjustment.test", country: "IN" });
 const inv = await SupplierInvoice.create({ organizationId: organization._id, invoiceNumber: "INV-ADJ", supplierId: supplier._id, purchaseOrderId: new Types.ObjectId(), purchaseOrderNumber: "PO-ADJ", currency: "INR", invoiceDate: new Date(), items: [{ purchaseOrderItemId: new Types.ObjectId(), description: "Goods", quantity: 1, unitPriceMinor: 10000, lineTotalMinor: 10000 }], subtotalMinor: 10000, taxMinor: 0, totalMinor: 10000, status: "approved", submittedBy: user._id });
 org = organization._id; actor = user._id; invoice = inv._id;
});
afterAll(async () => { await mongoose.disconnect(); await repl.stop(); });
const input = (adjustmentNumber: string, kind: "credit_note" | "debit_adjustment", amountMinor: number) => ({ invoiceId: invoice.toString(), adjustmentNumber, kind, amountMinor, reason: "Supplier pricing correction", reference: "SUP-REF-01" });
describe("supplier invoice adjustments", () => {
 it("applies a credit note, updates the invoice total and writes an audit event atomically", async () => {
  const adjustment = await applySupplierAdjustment(org.toString(), actor.toString(), input("CN-001", "credit_note", 1500), meta);
  expect(adjustment.kind).toBe("credit_note");
  expect((await SupplierInvoice.findById(invoice))?.totalMinor).toBe(8500);
  expect(await AuditEvent.exists({ organizationId: org, action: "supplier_invoice.adjusted", targetId: invoice.toString() })).not.toBeNull();
 });
 it("applies a debit adjustment and keeps the invoice currency unchanged", async () => {
  await applySupplierAdjustment(org.toString(), actor.toString(), input("DN-001", "debit_adjustment", 2000), meta);
  const updated = await SupplierInvoice.findById(invoice);
  expect(updated?.totalMinor).toBe(12000);
  expect(updated?.currency).toBe("INR");
 });
 it("rejects a credit note that would undercut existing scheduled or paid allocations", async () => {
  await SupplierPayment.create({ organizationId: org, invoiceId: invoice, invoiceNumber: "INV-ADJ", supplierId: (await SupplierInvoice.findById(invoice))!.supplierId, purchaseOrderId: new Types.ObjectId(), currency: "INR", amountMinor: 9000, idempotencyKey: "adjustment-payment-01", paymentMethod: "bank_transfer", status: "scheduled", recordedBy: actor });
  await expect(applySupplierAdjustment(org.toString(), actor.toString(), input("CN-TOO-LARGE", "credit_note", 2000), meta)).rejects.toBeInstanceOf(AdjustmentError);
  expect((await SupplierInvoice.findById(invoice))?.totalMinor).toBe(10000);
 });
 it("isolates adjustment listings by tenant and rejects non-approved invoices", async () => {
  await applySupplierAdjustment(org.toString(), actor.toString(), input("CN-LIST", "credit_note", 500), meta);
  expect(await listSupplierAdjustments(org.toString())).toHaveLength(1);
  expect(await listSupplierAdjustments(new Types.ObjectId().toString())).toHaveLength(0);
  await SupplierInvoice.updateOne({ _id: invoice }, { $set: { status: "rejected" } });
  await expect(applySupplierAdjustment(org.toString(), actor.toString(), input("CN-REJECTED", "credit_note", 500), meta)).rejects.toMatchObject({ statusCode: 409 });
 });
});
