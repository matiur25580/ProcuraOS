import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { requirePermission } from "../../middleware/authorize.js";
import { requireStepUp } from "../../middleware/require-step-up.js";
import { validateBody } from "../../middleware/validate.js";
import { confirmSettlementController, proposeSettlementController, reverseSettlementController } from "./settlement-lifecycle.controller.js";
import { reverseSettlementSchema } from "./settlement-lifecycle.schemas.js";
import { createSettlementDraftController, settlementPreviewController } from "./settlement.controller.js";
import { createSettlementDraftSchema } from "./settlement.schemas.js";

export const settlementRouter = Router();
settlementRouter.use(authenticate);
settlementRouter.post("/drafts", requirePermission("finance:pay"), validateBody(createSettlementDraftSchema), createSettlementDraftController);
settlementRouter.get("/:settlementId/preview", requirePermission("finance:read"), settlementPreviewController);
settlementRouter.post("/:settlementId/propose", requirePermission("finance:pay"), proposeSettlementController);
settlementRouter.post("/:settlementId/confirm", requirePermission("finance:approve"), requireStepUp, confirmSettlementController);
settlementRouter.post("/:settlementId/reverse", requirePermission("finance:approve"), requireStepUp, validateBody(reverseSettlementSchema), reverseSettlementController);
