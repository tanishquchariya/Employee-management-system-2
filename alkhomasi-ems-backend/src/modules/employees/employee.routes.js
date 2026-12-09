import { Router } from 'express';
import * as controller from './employee.controller.js';
import * as schemas from './employee.validation.js';
import { validate } from '../../middleware/validate.middleware.js';
import { requirePermissions } from '../../middleware/rbac.middleware.js';
import * as avatar from './avatar.controller.js';
import * as documents from './employeeDocument.controller.js';
import { documentBodyParser } from './employeeDocument.service.js';
import { PERMISSIONS } from '../../config/permissions.js';

const router = Router();

router.get('/', requirePermissions(PERMISSIONS.EMPLOYEES_VIEW), validate(schemas.listEmployeesSchema), controller.list);

// Picker rows; declared before `/:id` so "options" is not read as an id.
router.get('/options', requirePermissions(PERMISSIONS.EMPLOYEES_VIEW), validate(schemas.employeeOptionsSchema), controller.options);

router.post('/', requirePermissions(PERMISSIONS.EMPLOYEES_CREATE), validate(schemas.createEmployeeSchema), controller.create);

router.post('/bulk-import', requirePermissions(PERMISSIONS.EMPLOYEES_CREATE), validate(schemas.bulkImportSchema), controller.bulkImport);

router.patch('/bulk/status', requirePermissions(PERMISSIONS.EMPLOYEES_EDIT), validate(schemas.bulkStatusSchema), controller.bulkUpdateStatus);

router.patch('/bulk/department', requirePermissions(PERMISSIONS.EMPLOYEES_EDIT), validate(schemas.bulkDepartmentSchema), controller.bulkUpdateDepartment);

router.get('/:id', requirePermissions(PERMISSIONS.EMPLOYEES_VIEW), validate(schemas.idParamSchema), controller.getById);

router.get('/:id/direct-reports', requirePermissions(PERMISSIONS.EMPLOYEES_VIEW), validate(schemas.idParamSchema), controller.directReports);

/*
 * Photographs.
 *
 * The READ is gated on `employees.view` only — a photograph is directory
 * information, and the endpoint returns a short-lived presigned URL as JSON
 * rather than handing out an object URL. (It is not a redirect: an `<img>` tag
 * cannot send a bearer token, and the browser drops Authorization across a
 * cross-origin redirect. See the note in avatar.controller.js.)
 *
 * The WRITE is gated inside the handler rather than here, because the rule is
 * "your own record, OR employees.edit" and a route-level gate can express only
 * one of those. A person may change their own photograph without being able to
 * edit employee records.
 */
router.get('/:id/avatar-url', requirePermissions(PERMISSIONS.EMPLOYEES_VIEW), validate(schemas.idParamSchema), avatar.getAvatarUrl);
router.post('/avatar-urls', requirePermissions(PERMISSIONS.EMPLOYEES_VIEW), validate(schemas.avatarUrlsSchema), avatar.getAvatarUrls);
router.post('/:id/avatar', requirePermissions(PERMISSIONS.EMPLOYEES_VIEW), validate(schemas.idParamSchema), avatar.avatarBodyParser, avatar.uploadAvatar);

/*
 * Personnel documents: HR only. Reading needs `employees.view_full`; changing
 * needs `employees.edit` as well, so a department-scoped editor gets nothing.
 */
const canReadDocuments = requirePermissions(PERMISSIONS.EMPLOYEES_VIEW_FULL);
const canWriteDocuments = requirePermissions(PERMISSIONS.EMPLOYEES_EDIT, PERMISSIONS.EMPLOYEES_VIEW_FULL);
router.get('/:id/documents', canReadDocuments, validate(schemas.idParamSchema), documents.list);
router.post('/:id/documents', canWriteDocuments, validate(schemas.idParamSchema), documentBodyParser, documents.upload);
router.get('/:id/documents/:docId/download', canReadDocuments, validate(schemas.documentParamSchema), documents.download);
router.delete('/:id/documents/:docId', canWriteDocuments, validate(schemas.documentParamSchema), documents.remove);

router.put('/:id', requirePermissions(PERMISSIONS.EMPLOYEES_EDIT), validate(schemas.updateEmployeeSchema), controller.update);
router.patch('/:id', requirePermissions(PERMISSIONS.EMPLOYEES_EDIT), validate(schemas.updateEmployeeSchema), controller.update);

router.delete('/:id', requirePermissions(PERMISSIONS.EMPLOYEES_DELETE), validate(schemas.deleteEmployeeSchema), controller.remove);

export default router;
