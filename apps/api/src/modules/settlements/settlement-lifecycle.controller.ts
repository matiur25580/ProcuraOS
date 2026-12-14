import type { Request, Response } from "express";
import { confirmSettlement, proposeSettlement, reverseSettlement } from "./settlement-lifecycle.service.js";

function meta(req: Request) {
  return {
    ...(req.ip ? { ipAddress: req.ip } : {}),
    ...(req.get("user-agent") ? { userAgent: req.get("user-agent")! } : {}),
  };
}

export async function proposeSettlementController(req: Request, res: Response) {
  const result = await proposeSettlement(req.auth!.organizationId, req.auth!.userId, String(req.params.settlementId ?? ""), meta(req));
  res.status(200).json({ success: true, data: result });
}

export async function confirmSettlementController(req: Request, res: Response) {
  const result = await confirmSettlement(req.auth!.organizationId, req.auth!.userId, String(req.params.settlementId ?? ""), meta(req));
  res.status(200).json({ success: true, data: result });
}

export async function reverseSettlementController(req: Request, res: Response) {
  const result = await reverseSettlement(req.auth!.organizationId, req.auth!.userId, String(req.params.settlementId ?? ""), req.body.reason, meta(req));
  res.status(200).json({ success: true, data: result });
}
