import { Router } from 'express';
import * as controller from './timesheet.controller.js';
import * as schemas from './timesheet.validation.js';
import { validate } from '../../middleware/validate.middleware.js';
import { requirePermissions } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';

const router = Router();

const canSubmit = requirePermissions(PERMISSIONS.TIMESHEETS_SUBMIT);
const canApprove = requirePermissions(PERMISSIONS.TIMESHEETS_APPROVE);

router.get('/mine', canSubmit, validate(schemas.weekQuerySchema), controller.mine);
router.get('/mine/status', canSubmit, controller.myStatus);
router.put('/mine/:weekStart', canSubmit, validate(schemas.saveSchema), controller.save);
router.post('/mine/:weekStart/submit', canSubmit, validate(schemas.submitSchema), controller.submit);

router.get('/approvals', canApprove, validate(schemas.approvalsSchema), controller.approvals);
router.post('/:id/lines/:lineId/approve', canApprove, validate(schemas.approveSchema), controller.approve);
router.post('/:id/lines/:lineId/reject', canApprove, validate(schemas.rejectSchema), controller.reject);
router.post('/:id/lines/:lineId/reopen', canApprove, validate(schemas.reopenSchema), controller.reopen);

export default router;
