import type { Request, Response } from "express";
import { applySupplierAdjustment, listSupplierAdjustments } from "./adjustment.service.js";
function meta(req: Request) { return { ...(req.ip ? { ipAddress: req.ip } : {}), ...(req.get("user-agent") ? { userAgent: req.get("user-agent")! } : {}) }; }
export async function listAdjustmentsController(req: Request, res: Response) {
 res.status(200).json({ success: true, data: { adjustments: await listSupplierAdjustments(req.auth!.organizationId) } });
}
export async function applyAdjustmentController(req: Request, res: Response) {
 const adjustment = await applySupplierAdjustment(req.auth!.organizationId, req.auth!.userId, req.body, meta(req));
 res.status(201).json({ success: true, data: { adjustment } });
}
