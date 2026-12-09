import { Router } from 'express';
import * as controller from './department.controller.js';
import * as schemas from './department.validation.js';
import { validate } from '../../middleware/validate.middleware.js';
import { requirePermissions } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';

const router = Router();

router.get('/', requirePermissions(PERMISSIONS.DEPARTMENTS_VIEW), validate(schemas.listDepartmentsSchema), controller.list);
router.post('/', requirePermissions(PERMISSIONS.DEPARTMENTS_MANAGE), validate(schemas.createDepartmentSchema), controller.create);

router.get('/:id', requirePermissions(PERMISSIONS.DEPARTMENTS_VIEW), validate(schemas.idParamSchema), controller.getById);
// A roster names people, so it needs the employee directory, not just departments.
router.get('/:id/employees', requirePermissions(PERMISSIONS.DEPARTMENTS_VIEW, PERMISSIONS.EMPLOYEES_VIEW), validate(schemas.idParamSchema), controller.employees);
router.get('/:id/analytics', requirePermissions(PERMISSIONS.DEPARTMENTS_VIEW), validate(schemas.idParamSchema), controller.analytics);

router.put('/:id', requirePermissions(PERMISSIONS.DEPARTMENTS_MANAGE), validate(schemas.updateDepartmentSchema), controller.update);
router.patch('/:id', requirePermissions(PERMISSIONS.DEPARTMENTS_MANAGE), validate(schemas.updateDepartmentSchema), controller.update);
router.delete('/:id', requirePermissions(PERMISSIONS.DEPARTMENTS_MANAGE), validate(schemas.deleteDepartmentSchema), controller.remove);

export default router;
