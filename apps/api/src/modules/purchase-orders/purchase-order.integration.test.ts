import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose, { Types } from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { AuditEvent } from "../../models/audit-event.model.js";
import { Organization } from "../../models/organization.model.js";
import { PurchaseOrder } from "../../models/purchase-order.model.js";
import { Rfq } from "../../models/rfq.model.js";
import { Quotation } from "../../models/quotation.model.js";
import { Supplier } from "../../models/supplier.model.js";
import { User } from "../../models/user.model.js";
import {
  createPurchaseOrderFromAward,
  approvePurchaseOrder,
  issuePurchaseOrder,
  PurchaseOrderError,
  receiveGoods,
  recordPurchaseOrderRevision,
} from "./purchase-order.service.js";

let replicaSet: MongoMemoryReplSet;
const metadata = { ipAddress: "127.0.0.1", userAgent: "ProcuraOS purchase order integration test" };

async function createFixture(suffix: string) {
  const actor = await User.create({
    name: "Procurement Operator",
    email: `po-operator-${suffix}@example.test`,
    passwordHash: "test-only-password-hash",
  });
  const organization = await Organization.create({
    name: `PO Tenant ${suffix}`,
    slug: `po-tenant-${suffix}`,
    createdBy: actor._id,
  });
  const supplier = await Supplier.create({
    organizationId: organization._id,
    legalName: `Supplier ${suffix} Ltd`,
    displayName: `Supplier ${suffix}`,
    taxId: `PO-TAX-${suffix}`,
    contactName: "Receiving Desk",
    email: `receiving-${suffix}@supplier.example.test`,
    country: "IN",
    status: "approved",
  });
  const order = await PurchaseOrder.create({
    organizationId: organization._id,
    poNumber: `PO-TEST-${suffix}`,
    supplierId: supplier._id,
    rfqId: new Types.ObjectId(),
    quotationId: new Types.ObjectId(),
    currency: "INR",
    items: [{
      rfqItemId: new Types.ObjectId(),
      description: "Industrial replacement parts",
      quantity: 10,
      unit: "piece",
      unitPriceMinor: 4500,
      receivedQuantity: 0,
    }],
    totalMinor: 45000,
    status: "pending_approval",
    createdBy: actor._id,
  });
  return { actor, organization, supplier, order, itemId: order.items[0]!._id };
}
async function createAwardFixture(suffix: string) {
  const fixture = await createFixture(suffix);
  const rfq = await Rfq.create({
    organizationId: fixture.organization._id,
    rfqNumber: `RFQ-${suffix}`,
    title: "Industrial replacement parts",
    description: "Replacement parts for production equipment.",
    currency: "INR",
    submissionDeadline: new Date("2027-05-01T00:00:00.000Z"),
    status: "awarded",
    items: [{ description: "Industrial replacement parts", quantity: 10, unit: "piece" }],
    supplierIds: [fixture.supplier._id],
    createdBy: fixture.actor._id,
  });
  const rfqItem = rfq.items[0]!;
  const quotation = await Quotation.create({
    organizationId: fixture.organization._id,
    rfqId: rfq._id,
    supplierId: fixture.supplier._id,
    currency: "INR",
    items: [{ rfqItemId: rfqItem._id, unitPriceMinor: 4500, leadTimeDays: 14 }],
    totalMinor: 45000,
    validUntil: new Date("2027-06-01T00:00:00.000Z"),
    deliveryDays: 14,
    status: "awarded",
  });
  return { ...fixture, rfq, quotation };
}


const receiptInput = (itemId: Types.ObjectId, quantity: number) => ({
  notes: "Dock receipt",
  items: [{ orderItemId: itemId.toString(), quantity, notes: "Count verified" }],
});

beforeAll(async () => {
  replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(replicaSet.getUri("procuraos_purchase_order_integration"));
  await Promise.all([User.init(), Organization.init(), Supplier.init(), PurchaseOrder.init(), Rfq.init(), Quotation.init(), AuditEvent.init()]);
}, 120_000);

beforeEach(async () => {
  vi.restoreAllMocks();
  await Promise.all([
    AuditEvent.deleteMany({}), PurchaseOrder.deleteMany({}), Quotation.deleteMany({}), Rfq.deleteMany({}), Supplier.deleteMany({}),
    Organization.deleteMany({}), User.deleteMany({}),
  ]);
});

afterAll(async () => {
  await mongoose.disconnect();
  await replicaSet.stop();
});

  it("creates a purchase order and its audit event in the same transaction", async () => {
    const fixture = await createAwardFixture("award-atomic-success");
    const order = await createPurchaseOrderFromAward(
      fixture.organization.id,
      fixture.actor.id,
      { rfqId: fixture.rfq.id, quotationId: fixture.quotation.id },
      metadata,
    );

    expect(order.status).toBe("pending_approval");
    expect(order.totalMinor).toBe(45000);
    expect(await AuditEvent.countDocuments({
      organizationId: fixture.organization._id,
      action: "purchase_order.created_from_award",
      targetId: order.id,
    })).toBe(1);
  });

  it("rolls back purchase order creation when its audit write fails", async () => {
    const fixture = await createAwardFixture("award-atomic-rollback");
    vi.spyOn(AuditEvent, "create").mockRejectedValueOnce(new Error("audit storage unavailable"));

    await expect(createPurchaseOrderFromAward(
      fixture.organization.id,
      fixture.actor.id,
      { rfqId: fixture.rfq.id, quotationId: fixture.quotation.id },
      metadata,
    )).rejects.toThrow("audit storage unavailable");

    expect(await PurchaseOrder.findOne({
      organizationId: fixture.organization._id,
      quotationId: fixture.quotation._id,
    })).toBeNull();
    expect(await AuditEvent.countDocuments({
      organizationId: fixture.organization._id,
      action: "purchase_order.created_from_award",
    })).toBe(0);
  });

  it("returns the existing order without duplicating its audit event", async () => {
    const fixture = await createAwardFixture("award-idempotent");
    const input = { rfqId: fixture.rfq.id, quotationId: fixture.quotation.id };
    const first = await createPurchaseOrderFromAward(fixture.organization.id, fixture.actor.id, input, metadata);
    const second = await createPurchaseOrderFromAward(fixture.organization.id, fixture.actor.id, input, metadata);

    expect(second.id).toBe(first.id);
    expect(await PurchaseOrder.countDocuments({
      organizationId: fixture.organization._id,
      quotationId: fixture.quotation._id,
    })).toBe(1);
    expect(await AuditEvent.countDocuments({
      organizationId: fixture.organization._id,
      action: "purchase_order.created_from_award",
      targetId: first.id,
    })).toBe(1);
  });

describe("purchase order approval, revision and goods receipt transactions", () => {
  it("commits approval and its audit event together", async () => {
    const fixture = await createFixture("approve-success");
    const approved = await approvePurchaseOrder(
      fixture.organization.id, fixture.actor.id, fixture.order.id, metadata,
    );

    expect(approved?.status).toBe("approved");
    expect(await AuditEvent.countDocuments({
      organizationId: fixture.organization._id,
      action: "purchase_order.approved",
      targetId: fixture.order.id,
    })).toBe(1);
  });

  it("rolls back approval when its audit write fails", async () => {
    const fixture = await createFixture("approve-rollback");
    vi.spyOn(AuditEvent, "create").mockRejectedValueOnce(new Error("audit storage unavailable"));

    await expect(approvePurchaseOrder(
      fixture.organization.id, fixture.actor.id, fixture.order.id, metadata,
    )).rejects.toThrow("audit storage unavailable");

    expect((await PurchaseOrder.findById(fixture.order.id))?.status).toBe("pending_approval");
    expect(await AuditEvent.countDocuments({ organizationId: fixture.organization._id })).toBe(0);
  });

  it("rolls back the receipt and received quantities when its audit write fails", async () => {
    const fixture = await createFixture("receipt-rollback");
    await approvePurchaseOrder(fixture.organization.id, fixture.actor.id, fixture.order.id, metadata);
    await issuePurchaseOrder(fixture.organization.id, fixture.actor.id, fixture.order.id, metadata);
    await AuditEvent.deleteMany({});
    vi.spyOn(AuditEvent, "create").mockRejectedValueOnce(new Error("audit storage unavailable"));

    await expect(receiveGoods(
      fixture.organization.id, fixture.actor.id, fixture.order.id,
      receiptInput(fixture.itemId, 4), metadata,
    )).rejects.toThrow("audit storage unavailable");

    const unchanged = await PurchaseOrder.findById(fixture.order.id);
    expect(unchanged?.status).toBe("issued");
    expect(unchanged?.items[0]?.receivedQuantity).toBe(0);
    expect(unchanged?.receipts).toHaveLength(0);
    expect(await AuditEvent.countDocuments({ organizationId: fixture.organization._id, action: "goods_receipt.recorded" })).toBe(0);
  });

  it("rejects cumulative over-receiving and preserves the last valid receipt", async () => {
    const fixture = await createFixture("over-receipt");
    await approvePurchaseOrder(fixture.organization.id, fixture.actor.id, fixture.order.id, metadata);
    await issuePurchaseOrder(fixture.organization.id, fixture.actor.id, fixture.order.id, metadata);
    await receiveGoods(fixture.organization.id, fixture.actor.id, fixture.order.id, receiptInput(fixture.itemId, 7), metadata);

    await expect(receiveGoods(
      fixture.organization.id, fixture.actor.id, fixture.order.id,
      receiptInput(fixture.itemId, 4), metadata,
    )).rejects.toBeInstanceOf(PurchaseOrderError);

    const order = await PurchaseOrder.findById(fixture.order.id);
    expect(order?.status).toBe("partially_received");
    expect(order?.items[0]?.receivedQuantity).toBe(7);
    expect(order?.receipts).toHaveLength(1);
    expect(await AuditEvent.countDocuments({ organizationId: fixture.organization._id, action: "goods_receipt.recorded" })).toBe(1);
  });

  it("serializes concurrent receipts so two requests cannot over-receive a line", async () => {
    const fixture = await createFixture("receipt-race");
    await approvePurchaseOrder(fixture.organization.id, fixture.actor.id, fixture.order.id, metadata);
    await issuePurchaseOrder(fixture.organization.id, fixture.actor.id, fixture.order.id, metadata);

    const results = await Promise.allSettled([
      receiveGoods(fixture.organization.id, fixture.actor.id, fixture.order.id, receiptInput(fixture.itemId, 6), metadata),
      receiveGoods(fixture.organization.id, fixture.actor.id, fixture.order.id, receiptInput(fixture.itemId, 6), metadata),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    const order = await PurchaseOrder.findById(fixture.order.id);
    expect(order?.items[0]?.receivedQuantity).toBe(6);
    expect(order?.receipts).toHaveLength(1);
    expect(await AuditEvent.countDocuments({ organizationId: fixture.organization._id, action: "goods_receipt.recorded" })).toBe(1);
  });

  it("rolls back a purchase order revision and its approval reset when audit fails", async () => {
    const fixture = await createFixture("revision-rollback");
    await approvePurchaseOrder(fixture.organization.id, fixture.actor.id, fixture.order.id, metadata);
    await AuditEvent.deleteMany({});
    vi.spyOn(AuditEvent, "create").mockRejectedValueOnce(new Error("audit storage unavailable"));

    await expect(recordPurchaseOrderRevision(
      fixture.organization.id, fixture.actor.id, fixture.order.id, "Supplier terms require revalidation", metadata,
    )).rejects.toThrow("audit storage unavailable");

    const unchanged = await PurchaseOrder.findById(fixture.order.id);
    expect(unchanged?.status).toBe("approved");
    expect(unchanged?.revision).toBe(1);
    expect(unchanged?.revisions).toHaveLength(0);
    expect(await AuditEvent.countDocuments({ organizationId: fixture.organization._id })).toBe(0);
  });
});
