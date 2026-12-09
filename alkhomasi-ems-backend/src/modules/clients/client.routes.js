import { Router } from 'express';
import * as controller from './client.controller.js';
import * as schemas from './client.validation.js';
import { validate } from '../../middleware/validate.middleware.js';
import { requirePermissions, requireAnyPermission } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';

const router = Router();

const canView = requireAnyPermission(PERMISSIONS.CLIENTS_VIEW, PERMISSIONS.CLIENTS_MANAGE);
const canManage = requirePermissions(PERMISSIONS.CLIENTS_MANAGE);
// The project form's client picker: whoever can create or edit a project.
const canPick = requireAnyPermission(
  PERMISSIONS.CLIENTS_VIEW, PERMISSIONS.CLIENTS_MANAGE, PERMISSIONS.PROJECTS_MANAGE, PERMISSIONS.PROJECTS_MANAGE_ALL
);

router.get('/options', canPick, controller.options);
router.get('/', canView, validate(schemas.listSchema), controller.list);
router.post('/', canManage, validate(schemas.createSchema), controller.create);
router.get('/:id', canView, validate(schemas.idParamSchema), controller.getById);
router.put('/:id', canManage, validate(schemas.updateSchema), controller.update);
router.patch('/:id/status', canManage, validate(schemas.statusSchema), controller.setStatus);

export default router;
