import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import mongoose, { Types } from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { AuditEvent } from "../../models/audit-event.model.js";
import { Organization } from "../../models/organization.model.js";
import { Supplier } from "../../models/supplier.model.js";
import { SupplierInvoice } from "../../models/supplier-invoice.model.js";
import { SupplierInvoiceDispute } from "../../models/supplier-invoice-dispute.model.js";
import { User } from "../../models/user.model.js";
import { listInvoiceDisputes, openInvoiceDispute, recordSupplierResponse, resolveInvoiceDispute } from "./dispute.service.js";
let repl: MongoMemoryReplSet;
let org: Types.ObjectId, actor: Types.ObjectId, invoice: Types.ObjectId;
const meta = { ipAddress: "127.0.0.1", userAgent: "dispute integration test" };
beforeAll(async () => {
 repl = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
 await mongoose.connect(repl.getUri("procuraos_disputes"));
 await Promise.all([User.init(), Organization.init(), Supplier.init(), SupplierInvoice.init(), SupplierInvoiceDispute.init(), AuditEvent.init()]);
}, 120000);
beforeEach(async () => {
 await Promise.all([SupplierInvoiceDispute.deleteMany({}), SupplierInvoice.deleteMany({}), AuditEvent.deleteMany({}), Supplier.deleteMany({}), Organization.deleteMany({}), User.deleteMany({})]);
 const user = await User.create({ name: "Finance", email: "finance-dispute@example.test", passwordHash: "test", emailVerifiedAt: new Date() });
 const organization = await Organization.create({ name: "Dispute tenant", slug: "dispute-tenant", createdBy: user._id });
 const supplier = await Supplier.create({ organizationId: organization._id, legalName: "Dispute Supplier", displayName: "Dispute Supplier", taxId: "DSP-1", contactName: "AP", email: "ap@dispute.test", country: "IN" });
 const inv = await SupplierInvoice.create({ organizationId: organization._id, invoiceNumber: "INV-DSP", supplierId: supplier._id, purchaseOrderId: new Types.ObjectId(), purchaseOrderNumber: "PO-DSP", currency: "INR", invoiceDate: new Date(), items: [{ purchaseOrderItemId: new Types.ObjectId(), description: "Goods", quantity: 1, unitPriceMinor: 10000, lineTotalMinor: 10000 }], subtotalMinor: 10000, taxMinor: 0, totalMinor: 10000, status: "approved", submittedBy: user._id });
 org = organization._id; actor = user._id; invoice = inv._id;
});
afterAll(async () => { await mongoose.disconnect(); await repl.stop(); });
const openInput = (disputeNumber: string) => ({ invoiceId: invoice.toString(), disputeNumber, category: "pricing" as const, reason: "The invoiced unit price differs from the agreed purchase order price.", requestedResolution: "Please correct the invoice pricing and provide a revised statement.", evidence: [{ reference: "vault://tenant/evidence/po-123", label: "Purchase order", mediaType: "application/pdf" }] });
describe("supplier invoice dispute lifecycle", () => {
 it("opens a dispute with evidence metadata and records the audit event", async () => {
  const dispute = await openInvoiceDispute(org.toString(), actor.toString(), openInput("DSP-001"), meta);
  expect(dispute.status).toBe("open");
  expect(dispute.events[0]?.type).toBe("opened");
  expect(dispute.events[0]?.evidence).toHaveLength(1);
  expect(await AuditEvent.exists({ organizationId: org, action: "supplier_invoice_dispute.opened", targetId: dispute.id })).not.toBeNull();
 });
 it("records a supplier response and a final reviewer decision in the timeline", async () => {
  const dispute = await openInvoiceDispute(org.toString(), actor.toString(), openInput("DSP-002"), meta);
  const responded = await recordSupplierResponse(org.toString(), actor.toString(), dispute.id, { message: "We reviewed the pricing and will issue a corrected invoice.", evidence: [] }, meta);
  expect(responded.status).toBe("supplier_responded");
  const resolved = await resolveInvoiceDispute(org.toString(), actor.toString(), dispute.id, { outcome: "upheld", resolutionNote: "The submitted purchase order confirms the disputed price." }, meta);
  expect(resolved.status).toBe("resolved");
  expect(resolved.resolutionOutcome).toBe("upheld");
  expect(resolved.events.map(event => event.type)).toEqual(["opened", "supplier_response", "resolved"]);
  expect(await AuditEvent.countDocuments({ organizationId: org, action: { $in: ["supplier_invoice_dispute.opened", "supplier_invoice_dispute.supplier_responded", "supplier_invoice_dispute.resolved"] } })).toBe(3);
 });
 it("prevents duplicate active disputes and modifications after resolution", async () => {
  const dispute = await openInvoiceDispute(org.toString(), actor.toString(), openInput("DSP-003"), meta);
  await expect(openInvoiceDispute(org.toString(), actor.toString(), openInput("DSP-004"), meta)).rejects.toMatchObject({ statusCode: 409 });
  await resolveInvoiceDispute(org.toString(), actor.toString(), dispute.id, { outcome: "dismissed", resolutionNote: "The supplier response adequately resolves this discrepancy." }, meta);
  await expect(recordSupplierResponse(org.toString(), actor.toString(), dispute.id, { message: "Late supplier response after resolution.", evidence: [] }, meta)).rejects.toMatchObject({ statusCode: 409 });
 });
 it("isolates dispute listings and rejects invoices outside the tenant or not eligible", async () => {
  await openInvoiceDispute(org.toString(), actor.toString(), openInput("DSP-005"), meta);
  expect(await listInvoiceDisputes(org.toString())).toHaveLength(1);
  expect(await listInvoiceDisputes(new Types.ObjectId().toString())).toHaveLength(0);
  const other = await SupplierInvoice.create({ organizationId: new Types.ObjectId(), invoiceNumber: "INV-OTHER", supplierId: new Types.ObjectId(), purchaseOrderId: new Types.ObjectId(), purchaseOrderNumber: "PO-OTHER", currency: "INR", invoiceDate: new Date(), items: [{ purchaseOrderItemId: new Types.ObjectId(), description: "Goods", quantity: 1, unitPriceMinor: 100, lineTotalMinor: 100 }], subtotalMinor: 100, taxMinor: 0, totalMinor: 100, status: "rejected", submittedBy: actor });
  await expect(openInvoiceDispute(org.toString(), actor.toString(), { ...openInput("DSP-006"), invoiceId: other.id }, meta)).rejects.toMatchObject({ statusCode: 409 });
 });
});
