import { Router } from 'express';
import * as controller from './leave.controller.js';
import * as schemas from './leave.validation.js';
import { validate } from '../../middleware/validate.middleware.js';
import { requirePermissions, requireAnyPermission } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';

const router = Router();

const canViewLeave = requireAnyPermission(PERMISSIONS.LEAVE_VIEW, PERMISSIONS.LEAVE_APPLY);
const canApprove = requireAnyPermission(PERMISSIONS.LEAVE_APPROVE, PERMISSIONS.LEAVE_APPROVE_DEPT);

router.get('/balances', canViewLeave, validate(schemas.balanceSchema), controller.balances);
// Opening carry-forward balances: read as a scoped balance read; recorded by org-wide leave administrators (HR).
router.get('/opening-balances', canViewLeave, validate(schemas.openingBalancesQuerySchema), controller.openingBalances);
router.put('/opening-balances', requirePermissions(PERMISSIONS.LEAVE_APPROVE), validate(schemas.openingBalanceSchema), controller.setOpeningBalance);
router.post('/opening-balances/bulk', requirePermissions(PERMISSIONS.LEAVE_APPROVE), validate(schemas.bulkOpeningBalanceSchema), controller.bulkSetOpeningBalances);
router.delete('/opening-balances/:id', requirePermissions(PERMISSIONS.LEAVE_APPROVE), validate(schemas.idParamSchema), controller.clearOpeningBalance);
router.get('/calendar', canViewLeave, validate(schemas.calendarSchema), controller.calendar);
router.get('/notifications', canViewLeave, controller.notifications);
router.patch('/notifications/:id/read', canViewLeave, validate(schemas.idParamSchema), controller.markNotificationRead);

router.get('/', canViewLeave, validate(schemas.listLeaveSchema), controller.list);
router.post('/', requirePermissions(PERMISSIONS.LEAVE_APPLY), validate(schemas.createLeaveSchema), controller.create);

router.get('/:id', canViewLeave, validate(schemas.idParamSchema), controller.getById);
router.patch('/:id/decision', canApprove, validate(schemas.decisionSchema), controller.decide);
router.patch('/:id/cancel', canViewLeave, validate(schemas.idParamSchema), controller.cancel);
router.post('/:id/comments', canViewLeave, validate(schemas.commentSchema), controller.addComment);

export default router;
