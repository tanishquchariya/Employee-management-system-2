import { Router } from 'express';
import { z } from 'zod';
import * as controller from './payroll.controller.js';
import * as schemas from './payroll.validation.js';
import { validate } from '../../middleware/validate.middleware.js';
import { requirePermissions, requireAnyPermission } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';

const router = Router();

const canViewPayroll = requireAnyPermission(PERMISSIONS.PAYROLL_VIEW, PERMISSIONS.PAYROLL_VIEW_OWN);
const canManagePayroll = requirePermissions(PERMISSIONS.PAYROLL_MANAGE);

// Org-wide totals; the controller additionally requires PAYROLL_VIEW.
router.get('/summary', canViewPayroll, controller.summary);
router.get('/analytics', requirePermissions(PERMISSIONS.PAYROLL_VIEW), controller.analytics);

// The basic-of-CTC policy the salary-structure form previews (settings themselves need settings.manage).
router.get('/structure-policy', requirePermissions(PERMISSIONS.PAYROLL_VIEW), controller.structurePolicy);
router.get('/salary-structures', requirePermissions(PERMISSIONS.PAYROLL_VIEW), controller.listStructures);
router.post('/salary-structures', canManagePayroll, validate(schemas.salaryStructureSchema), controller.upsertStructure);
router.get(
  '/salary-structures/:employeeId',
  canViewPayroll,
  validate({ params: z.object({ employeeId: z.string().regex(/^[0-9a-fA-F]{24}$/) }) }),
  controller.getStructure
);
router.get('/salary-history', requirePermissions(PERMISSIONS.PAYROLL_VIEW), controller.salaryHistory);

router.get('/adjustments', requirePermissions(PERMISSIONS.PAYROLL_VIEW), validate(schemas.cycleQuerySchema), controller.listAdjustments);
router.post('/adjustments', canManagePayroll, validate(schemas.bonusDeductionSchema), controller.createAdjustment);
router.patch('/adjustments/:id/approve', canManagePayroll, validate(schemas.decideAdjustmentSchema), controller.approveAdjustment);
router.patch('/adjustments/:id/reject', canManagePayroll, validate(schemas.decideAdjustmentSchema), controller.rejectAdjustment);
router.delete('/adjustments/:id', canManagePayroll, validate(schemas.idParamSchema), controller.deleteAdjustment);

router.post('/generate', canManagePayroll, validate(schemas.generateCycleSchema), controller.generateCycle);
router.post('/process', canManagePayroll, validate(schemas.processCycleSchema), controller.processCycle);
router.get('/runs/:cycle/exclusions', requirePermissions(PERMISSIONS.PAYROLL_VIEW), validate(schemas.cycleParamSchema), controller.cycleExclusions);

router.get('/', canViewPayroll, validate(schemas.listPayrollSchema), controller.list);
router.get('/:id', canViewPayroll, validate(schemas.idParamSchema), controller.getById);
router.patch('/:id/status', canManagePayroll, validate(schemas.updateStatusSchema), controller.updateStatus);
router.post('/:id/recalculate', canManagePayroll, validate(schemas.idParamSchema), controller.recalculate);

export default router;
