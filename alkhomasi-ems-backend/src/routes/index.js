import { Router } from 'express';
import { authenticate } from '../middleware/auth.middleware.js';
import { maintenanceMode } from '../middleware/maintenance.middleware.js';

import authRoutes from '../modules/auth/auth.routes.js';
import employeeRoutes from '../modules/employees/employee.routes.js';
import departmentRoutes from '../modules/departments/department.routes.js';
import designationRoutes from '../modules/designations/designation.module.js';
import attendanceRoutes from '../modules/attendance/attendance.routes.js';
import leaveRoutes from '../modules/leave/leave.routes.js';
import payrollRoutes from '../modules/payroll/payroll.routes.js';
import fnfRoutes from '../modules/fnf/fnf.routes.js';
import clientRoutes from '../modules/clients/client.routes.js';
import projectRoutes from '../modules/projects/project.routes.js';
import timesheetRoutes from '../modules/timesheets/timesheet.routes.js';
import { invoiceRouter, creditNoteRouter } from '../modules/invoices/invoice.routes.js';
import performanceRoutes from '../modules/performance/performance.routes.js';
import notificationRoutes from '../modules/notifications/notification.module.js';
import settingsRoutes, { publicSettingsHandler } from '../modules/settings/settings.module.js';
import roleRoutes from '../modules/roles/role.module.js';
import userRoutes from '../modules/users/user.module.js';
import profileRoutes from '../modules/profile/profile.module.js';
import reportRoutes from '../modules/reports/report.module.js';
import dashboardRoutes from '../modules/dashboard/dashboard.module.js';
import auditRoutes from '../modules/audit/audit.module.js';
import traineeRoutes from '../modules/trainees/trainee.module.js';
import certificateRoutes from '../modules/certificates/certificate.module.js';
import verificationRoutes from '../modules/certificates/verification.public.js';
import { createMetaRoutes } from '../modules/meta/meta.module.js';

const router = Router();

/**
 * Public surface. Everything below `authenticate` requires a valid access token,
 * so no individual route can accidentally be left unguarded.
 */
router.use('/auth', authRoutes);
router.get('/config', publicSettingsHandler);
// Which build is running, and which client endpoints it lacks (see the module).
router.use('/meta', createMetaRoutes(() => router));

/*
 * Credential verification, unauthenticated by design — the QR code on a
 * certificate is scanned by someone outside the organisation who has no account
 * and never will. It sits here, above `authenticate` AND above
 * `maintenanceMode`, on purpose: a credential somebody is checking during a
 * hiring process should not stop verifying because an administrator put the
 * HR system into maintenance.
 *
 * It carries its own rate limiter. See the module.
 */
router.use('/verify', verificationRoutes);

router.use(authenticate);

/*
 * Maintenance mode sits immediately AFTER authentication and BEFORE every
 * feature route. Authentication first, so the Super Admin exemption can be
 * applied and an administrator retains a path back; `/auth/*` and `/config`
 * above are unaffected, so signing in still works while maintenance is on.
 */
router.use(maintenanceMode);

router.use('/dashboard', dashboardRoutes);
router.use('/profile', profileRoutes);
router.use('/employees', employeeRoutes);
router.use('/departments', departmentRoutes);
router.use('/designations', designationRoutes);
router.use('/attendance', attendanceRoutes);
router.use('/leave', leaveRoutes);
router.use('/payroll', payrollRoutes);
router.use('/fnf', fnfRoutes);
router.use('/clients', clientRoutes);
router.use('/projects', projectRoutes);
router.use('/timesheets', timesheetRoutes);
router.use('/invoices', invoiceRouter);
router.use('/credit-notes', creditNoteRouter);
router.use('/performance', performanceRoutes);
router.use('/notifications', notificationRoutes);
router.use('/settings', settingsRoutes);
router.use('/roles', roleRoutes);
router.use('/users', userRoutes);
router.use('/reports', reportRoutes);
router.use('/audit-logs', auditRoutes);
router.use('/trainees', traineeRoutes);
router.use('/certificates', certificateRoutes);

export default router;
