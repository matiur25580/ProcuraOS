import type { Request, Response } from "express";
import { listInvoiceDisputes, openInvoiceDispute, recordSupplierResponse, resolveInvoiceDispute } from "./dispute.service.js";
function meta(req: Request) { return { ...(req.ip ? { ipAddress: req.ip } : {}), ...(req.get("user-agent") ? { userAgent: req.get("user-agent")! } : {}) }; }
export async function listDisputesController(req: Request, res: Response) { res.status(200).json({ success: true, data: { disputes: await listInvoiceDisputes(req.auth!.organizationId) } }); }
export async function openDisputeController(req: Request, res: Response) { const dispute = await openInvoiceDispute(req.auth!.organizationId, req.auth!.userId, req.body, meta(req)); res.status(201).json({ success: true, data: { dispute } }); }
export async function supplierResponseController(req: Request, res: Response) { const dispute = await recordSupplierResponse(req.auth!.organizationId, req.auth!.userId, String(req.params.disputeId ?? ""), req.body, meta(req)); res.status(200).json({ success: true, data: { dispute } }); }
export async function resolveDisputeController(req: Request, res: Response) { const dispute = await resolveInvoiceDispute(req.auth!.organizationId, req.auth!.userId, String(req.params.disputeId ?? ""), req.body, meta(req)); res.status(200).json({ success: true, data: { dispute } }); }
