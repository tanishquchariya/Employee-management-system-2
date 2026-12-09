import { Router } from 'express';
import * as controller from './project.controller.js';
import * as schemas from './project.validation.js';
import { validate } from '../../middleware/validate.middleware.js';
import { requireAnyPermission } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';

const router = Router();

/* Route gates admit the permission families; which projects a caller reaches is decided per project by the service. */
const canView = requireAnyPermission(
  PERMISSIONS.PROJECTS_VIEW, PERMISSIONS.PROJECTS_VIEW_OWN, PERMISSIONS.PROJECTS_VIEW_DEPT,
  PERMISSIONS.PROJECTS_MANAGE, PERMISSIONS.PROJECTS_MANAGE_ALL
);
const canManage = requireAnyPermission(PERMISSIONS.PROJECTS_MANAGE, PERMISSIONS.PROJECTS_MANAGE_ALL);
const canSeeEmployeeProjects = requireAnyPermission(
  PERMISSIONS.PROJECTS_VIEW, PERMISSIONS.PROJECTS_VIEW_OWN, PERMISSIONS.PROJECTS_VIEW_DEPT,
  PERMISSIONS.PROJECTS_MANAGE, PERMISSIONS.PROJECTS_MANAGE_ALL, PERMISSIONS.EMPLOYEES_VIEW_FULL
);

router.get('/summary', canView, controller.summary);
router.get('/manager-options', canManage, controller.managerOptions);
router.get('/by-employee/:employeeId', canSeeEmployeeProjects, validate(schemas.employeeParamSchema), controller.forEmployee);
router.get('/', canView, validate(schemas.listSchema), controller.list);
router.post('/', canManage, validate(schemas.createSchema), controller.create);
router.get('/:id', canView, validate(schemas.idParamSchema), controller.getById);
router.put('/:id', canManage, validate(schemas.updateSchema), controller.update);
router.post('/:id/status', canManage, validate(schemas.statusSchema), controller.changeStatus);

router.get('/:id/assignments', canView, validate(schemas.idParamSchema), controller.listAssignments);
router.post('/:id/assignments', canManage, validate(schemas.createAssignmentSchema), controller.addAssignment);
router.put('/:id/assignments/:assignmentId', canManage, validate(schemas.updateAssignmentSchema), controller.updateAssignment);
router.delete('/:id/assignments/:assignmentId', canManage, validate(schemas.assignmentParamSchema), controller.removeAssignment);

router.post('/:id/milestones', canManage, validate(schemas.createMilestoneSchema), controller.addMilestone);
router.put('/:id/milestones/:milestoneId', canManage, validate(schemas.updateMilestoneSchema), controller.updateMilestone);
router.post('/:id/milestones/:milestoneId/status', canManage, validate(schemas.milestoneStatusSchema), controller.setMilestoneStatus);
router.delete('/:id/milestones/:milestoneId', canManage, validate(schemas.milestoneParamSchema), controller.removeMilestone);

router.get('/:id/hours', canView, validate(schemas.idParamSchema), controller.hours);
router.get('/:id/activity', canView, validate(schemas.idParamSchema), controller.activity);

export default router;
