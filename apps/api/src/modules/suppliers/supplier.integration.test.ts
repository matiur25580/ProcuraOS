import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose, { Types } from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { AuditEvent } from "../../models/audit-event.model.js";
import { Organization } from "../../models/organization.model.js";
import { Quotation } from "../../models/quotation.model.js";
import { Rfq } from "../../models/rfq.model.js";
import { Supplier } from "../../models/supplier.model.js";
import { User } from "../../models/user.model.js";
import { SupplierWorkflowError, updateQuotationStatus } from "./supplier.service.js";

let replicaSet: MongoMemoryReplSet;
const metadata = { ipAddress: "127.0.0.1", userAgent: "ProcuraOS supplier workflow integration test" };

async function createFixture(suffix: string) {
  const actor = await User.create({
    name: "Procurement Manager",
    email: `procurement-${suffix}@example.test`,
    passwordHash: "test-only-password-hash",
    emailVerifiedAt: new Date(),
  });
  const organization = await Organization.create({
    name: `Tenant ${suffix}`,
    slug: `tenant-${suffix}`,
    createdBy: actor._id,
  });
  const firstSupplier = await Supplier.create({
    organizationId: organization._id,
    legalName: `First Supplier ${suffix} Ltd`,
    displayName: `First Supplier ${suffix}`,
    taxId: `FIRST-TAX-${suffix}`,
    contactName: "Sales Contact",
    email: `first-${suffix}@supplier.example.test`,
    country: "IN",
  });
  const secondSupplier = await Supplier.create({
    organizationId: organization._id,
    legalName: `Second Supplier ${suffix} Ltd`,
    displayName: `Second Supplier ${suffix}`,
    taxId: `SECOND-TAX-${suffix}`,
    contactName: "Sales Contact",
    email: `second-${suffix}@supplier.example.test`,
    country: "IN",
  });
  const rfq = await Rfq.create({
    organizationId: organization._id,
    rfqNumber: `RFQ-${suffix}`,
    title: "Clinical equipment sourcing",
    description: "Source approved clinical equipment for the central facility.",
    currency: "INR",
    submissionDeadline: new Date(Date.now() + 86_400_000),
    status: "closed",
    items: [{ description: "Patient monitor", quantity: 2, unit: "unit", specification: "Standard configuration" }],
    supplierIds: [firstSupplier._id, secondSupplier._id],
    createdBy: actor._id,
  });
  const rfqItemId = rfq.items[0]!._id;
  const firstQuote = await Quotation.create({
    organizationId: organization._id,
    rfqId: rfq._id,
    supplierId: firstSupplier._id,
    currency: "INR",
    items: [{ rfqItemId, unitPriceMinor: 50000, leadTimeDays: 10 }],
    totalMinor: 100000,
    validUntil: new Date(Date.now() + 7 * 86_400_000),
    deliveryDays: 10,
    status: "submitted",
  });
  const secondQuote = await Quotation.create({
    organizationId: organization._id,
    rfqId: rfq._id,
    supplierId: secondSupplier._id,
    currency: "INR",
    items: [{ rfqItemId, unitPriceMinor: 55000, leadTimeDays: 8 }],
    totalMinor: 110000,
    validUntil: new Date(Date.now() + 7 * 86_400_000),
    deliveryDays: 8,
    status: "submitted",
  });
  return { actor, organization, rfq, firstQuote, secondQuote };
}

beforeAll(async () => {
  replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(replicaSet.getUri("procuraos_supplier_workflow_integration"));
  await Promise.all([User.init(), Organization.init(), Supplier.init(), Rfq.init(), Quotation.init(), AuditEvent.init()]);
}, 120_000);

beforeEach(async () => {
  vi.restoreAllMocks();
  await Promise.all([
    AuditEvent.deleteMany({}), Quotation.deleteMany({}), Rfq.deleteMany({}),
    Supplier.deleteMany({}), Organization.deleteMany({}), User.deleteMany({}),
  ]);
});

afterAll(async () => {
  await mongoose.disconnect();
  await replicaSet.stop();
});

describe("supplier quotation award integration", () => {
  it("awards the selected quotation, rejects competing quotes and writes one audit event", async () => {
    const fixture = await createFixture("award");
    const awarded = await updateQuotationStatus(
      fixture.organization.id, fixture.actor.id, fixture.rfq.id, fixture.firstQuote.id, "awarded", metadata,
    );

    expect(awarded.status).toBe("awarded");
    expect((await Rfq.findById(fixture.rfq.id))?.status).toBe("awarded");
    expect((await Quotation.findById(fixture.secondQuote.id))?.status).toBe("rejected");
    expect(await Quotation.countDocuments({ organizationId: fixture.organization._id, rfqId: fixture.rfq._id, status: "awarded" })).toBe(1);
    expect(await AuditEvent.countDocuments({
      organizationId: fixture.organization._id, action: "quotation.awarded", targetId: fixture.firstQuote.id,
    })).toBe(1);
  });

  it("rolls back RFQ and quotation changes when the audit write fails", async () => {
    const fixture = await createFixture("audit-rollback");
    vi.spyOn(AuditEvent, "create").mockRejectedValueOnce(new Error("audit store unavailable"));

    await expect(updateQuotationStatus(
      fixture.organization.id, fixture.actor.id, fixture.rfq.id, fixture.firstQuote.id, "awarded", metadata,
    )).rejects.toThrow("audit store unavailable");

    expect((await Rfq.findById(fixture.rfq.id))?.status).toBe("closed");
    expect((await Quotation.findById(fixture.firstQuote.id))?.status).toBe("submitted");
    expect((await Quotation.findById(fixture.secondQuote.id))?.status).toBe("submitted");
    expect(await AuditEvent.countDocuments({ organizationId: fixture.organization._id, action: "quotation.awarded" })).toBe(0);
  });

  it("allows only one quotation to win concurrent award attempts", async () => {
    const fixture = await createFixture("concurrent-award");
    const results = await Promise.allSettled([
      updateQuotationStatus(fixture.organization.id, fixture.actor.id, fixture.rfq.id, fixture.firstQuote.id, "awarded", metadata),
      updateQuotationStatus(fixture.organization.id, fixture.actor.id, fixture.rfq.id, fixture.secondQuote.id, "awarded", metadata),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect(await Quotation.countDocuments({ organizationId: fixture.organization._id, rfqId: fixture.rfq._id, status: "awarded" })).toBe(1);
    expect((await Rfq.findById(fixture.rfq.id))?.status).toBe("awarded");
    expect(await AuditEvent.countDocuments({ organizationId: fixture.organization._id, action: "quotation.awarded" })).toBe(1);
  });

  it("does not permit a rejected quotation to be shortlisted or awarded", async () => {
    const fixture = await createFixture("terminal");
    await Quotation.updateOne({ _id: fixture.firstQuote._id }, { $set: { status: "rejected" } });
    await expect(updateQuotationStatus(
      fixture.organization.id, fixture.actor.id, fixture.rfq.id, fixture.firstQuote.id, "shortlisted", metadata,
    )).rejects.toBeInstanceOf(SupplierWorkflowError);
    await expect(updateQuotationStatus(
      fixture.organization.id, fixture.actor.id, fixture.rfq.id, fixture.firstQuote.id, "awarded", metadata,
    )).rejects.toBeInstanceOf(SupplierWorkflowError);
    expect((await Rfq.findById(fixture.rfq.id))?.status).toBe("closed");
  });
});
