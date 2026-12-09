import { Router } from 'express';
import * as controller from './fnf.controller.js';
import * as schemas from './fnf.validation.js';
import { validate } from '../../middleware/validate.middleware.js';
import { requirePermissions, requireAnyPermission } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';

const router = Router();

const canView = requirePermissions(PERMISSIONS.FNF_VIEW);
const canPrepare = requirePermissions(PERMISSIONS.FNF_PREPARE);
const canApprove = requirePermissions(PERMISSIONS.FNF_APPROVE);

router.get('/summary', canView, controller.summary);
router.get('/eligible', canView, controller.eligible);
router.get('/config-status', canView, controller.configStatus);
router.get('/', canView, validate(schemas.listSchema), controller.list);
router.post('/', canPrepare, validate(schemas.createSchema), controller.create);
router.get('/:id', canView, validate(schemas.idParamSchema), controller.getById);

router.post('/:id/recompute', canPrepare, validate(schemas.idParamSchema), controller.recompute);
router.post('/:id/lines', canPrepare, validate(schemas.addLineSchema), controller.addLine);
router.delete('/:id/lines/:lineId', canPrepare, validate(schemas.lineParamSchema), controller.removeLine);
router.post('/:id/waive-notice', canPrepare, validate(schemas.reasonSchema), controller.waiveNotice);
router.post('/:id/forfeit-gratuity', canPrepare, validate(schemas.reasonSchema), controller.forfeitGratuity);
router.post('/:id/revoke-waiver', canPrepare, validate(schemas.reasonSchema), controller.revokeWaiver);
router.post('/:id/revoke-forfeiture', canPrepare, validate(schemas.reasonSchema), controller.revokeForfeiture);
router.post('/:id/release-hold', canPrepare, validate(schemas.reasonSchema), controller.releaseHold);
router.post('/:id/submit', canPrepare, validate(schemas.noteSchema), controller.submit);
router.post('/:id/cancel', canPrepare, validate(schemas.reasonSchema), controller.cancel);

router.post('/:id/approve', canApprove, validate(schemas.noteSchema), controller.approve);
router.post('/:id/mark-paid', canApprove, validate(schemas.markPaidSchema), controller.markPaid);
router.post(
  '/:id/return-to-draft',
  requireAnyPermission(PERMISSIONS.FNF_PREPARE, PERMISSIONS.FNF_APPROVE),
  validate(schemas.reasonSchema),
  controller.returnToDraft
);

export default router;
