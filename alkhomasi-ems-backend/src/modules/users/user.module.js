import { z } from 'zod';
import { Router } from 'express';
import { User } from '../../models/user.model.js';
import { Employee, SEPARATED } from '../../models/employee.model.js';
import { Session } from '../../models/session.model.js';
import { LoginAttempt } from '../../models/loginAttempt.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess, sendCreated, sendPaginated } from '../../utils/ApiResponse.js';
import { getPaginationParams, buildPaginationMeta, buildSearchFilter } from '../../utils/pagination.js';
import { validate } from '../../middleware/validate.middleware.js';
import { requirePermissions } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS, ALL_ROLES, ROLES } from '../../config/permissions.js';
import { passwordSchema } from '../auth/auth.validation.js';
import * as audit from '../audit/audit.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Must be a valid 24-character resource id.');

const listSchema = {
  query: z.object({
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
    search: z.string().max(200).optional(),
    role: z.union([z.enum(ALL_ROLES), z.literal('All')]).optional(),
    isActive: z.enum(['true', 'false']).optional(),
  }),
};

const createSchema = {
  body: z.object({
    name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(120),
    email: z.string().trim().toLowerCase().email('Please supply a valid email address.'),
    password: passwordSchema,
    role: z.enum(ALL_ROLES),
    employeeId: objectId.nullable().optional(),
    title: z.string().max(120).optional(),
    department: z.string().max(120).optional(),
    mustChangePassword: z.boolean().optional().default(true),
  }),
};

const updateSchema = {
  params: z.object({ id: objectId }),
  body: z.object({
    name: z.string().trim().min(2).max(120).optional(),
    role: z.enum(ALL_ROLES).optional(),
    employeeId: objectId.nullable().optional(),
    title: z.string().max(120).optional(),
    department: z.string().max(120).optional(),
    isActive: z.boolean().optional(),
  }).refine((d) => Object.keys(d).length > 0, { message: 'Supply at least one field to update.' }),
};

const resetPasswordSchema = {
  params: z.object({ id: objectId }),
  body: z.object({
    newPassword: passwordSchema,
    mustChangePassword: z.boolean().optional().default(true),
  }),
};

const idParamSchema = { params: z.object({ id: objectId }) };

/**
 * Privilege ceiling: `roles.manage` can be granted to other roles, so holding
 * it must not be enough to mint, edit, reset or deactivate a Super Admin.
 */
function assertMaySuperAdmin(req, ...roles) {
  if (req.user.role === ROLES.SUPER_ADMIN) return;
  if (roles.includes(ROLES.SUPER_ADMIN)) {
    throw ApiError.forbidden('Only a Super Admin can create, change, reset or deactivate a Super Admin account.');
  }
}

/** A login for a Separated employee would reopen access their separation closed. */
async function assertEmployeeLinkable(employeeId) {
  const employee = await Employee.findById(employeeId).select('status employeeCode').lean();
  if (!employee) throw ApiError.badRequest('The employee record to link does not exist.');
  if (employee.status === SEPARATED) {
    throw ApiError.conflict(`Employee ${employee.employeeCode} is Separated; their login cannot be created or reactivated.`);
  }
  return employee;
}

function present(doc) {
  const record = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  const shaped = {
    ...record,
    id: String(record._id ?? record.id),
    employeeId: record.employeeId ? String(record.employeeId) : null,
  };
  delete shaped._id;
  delete shaped.__v;
  delete shaped.password;
  delete shaped.tokenVersion;
  return shaped;
}

const controller = {
  list: asyncHandler(async (req, res) => {
    const { page, limit, skip } = getPaginationParams(req.query, { defaultLimit: 50 });

    const filter = {};
    if (req.query.role && req.query.role !== 'All') filter.role = req.query.role;
    if (req.query.isActive !== undefined) filter.isActive = req.query.isActive === 'true';
    const search = buildSearchFilter(req.query.search, ['name', 'email', 'title', 'department']);
    const finalFilter = search ? { $and: [filter, search] } : filter;

    const [docs, totalItems] = await Promise.all([
      User.find(finalFilter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      User.countDocuments(finalFilter),
    ]);

    return sendPaginated(res, {
      data: docs.map(present),
      meta: buildPaginationMeta({ page, limit, totalItems }),
      message: 'User accounts retrieved.',
    });
  }),

  getById: asyncHandler(async (req, res) => {
    const user = await User.findById(req.params.id).lean();
    if (!user) throw ApiError.notFound('That user account could not be found.');
    return sendSuccess(res, { message: 'User account retrieved.', data: present(user) });
  }),

  create: asyncHandler(async (req, res) => {
    assertMaySuperAdmin(req, req.body.role);
    const existing = await User.findOne({ email: req.body.email });
    if (existing) throw ApiError.conflict(`A user account already exists for "${req.body.email}".`);

    if (req.body.employeeId) {
      await assertEmployeeLinkable(req.body.employeeId);

      const linked = await User.findOne({ employeeId: req.body.employeeId });
      if (linked) throw ApiError.conflict('That employee record is already linked to another user account.');
    }

    const created = await User.create(req.body);

    await audit.record(req, {
      action: 'user.create',
      module: 'Governance',
      page: '/users',
      entityType: 'User',
      entityId: String(created._id),
      description: `Created a "${created.role}" account for ${created.email}.`,
      severity: 'warning',
    });

    return sendCreated(res, present(created), 'User account created successfully.');
  }),

  update: asyncHandler(async (req, res) => {
    const user = await User.findById(req.params.id);
    if (!user) throw ApiError.notFound('That user account could not be found.');
    assertMaySuperAdmin(req, user.role, req.body.role);

    // Guard rails that stop an administrator locking the platform out of itself.
    if (String(user._id) === String(req.user.id)) {
      if (req.body.role && req.body.role !== user.role) {
        throw ApiError.forbidden('You cannot change your own role. Ask another administrator to do it.');
      }
      if (req.body.isActive === false) {
        throw ApiError.forbidden('You cannot deactivate your own account.');
      }
    }

    if (user.role === ROLES.SUPER_ADMIN && req.body.role && req.body.role !== ROLES.SUPER_ADMIN) {
      const remaining = await User.countDocuments({ role: ROLES.SUPER_ADMIN, isActive: true, _id: { $ne: user._id } });
      if (remaining === 0) {
        throw ApiError.conflict('This is the last active Super Admin account. Promote another user before changing this one.');
      }
    }

    const linkedEmployee = req.body.employeeId !== undefined ? req.body.employeeId : user.employeeId;
    const reactivating = req.body.isActive === true && user.isActive === false;
    if (linkedEmployee && (reactivating || (req.body.employeeId && String(req.body.employeeId) !== String(user.employeeId)))) {
      await assertEmployeeLinkable(linkedEmployee);
    }

    if (req.body.employeeId) {
      const linked = await User.findOne({ employeeId: req.body.employeeId, _id: { $ne: user._id } });
      if (linked) throw ApiError.conflict('That employee record is already linked to another user account.');
    }

    const previousRole = user.role;
    // Snapshotted before Object.assign: `user` is the live document, so a diff
    // taken afterwards would compare it with itself.
    const before = user.toObject();
    Object.assign(user, req.body);

    // A role change or deactivation must take effect immediately, so every
    // existing session for that user is revoked.
    if ((req.body.role && req.body.role !== previousRole) || req.body.isActive === false) {
      user.tokenVersion += 1;
      await Session.updateMany({ user: user._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
    }

    await user.save();

    await audit.record(req, {
      action: 'user.update',
      module: 'Governance',
      page: '/users',
      entityType: 'User',
      entityId: String(user._id),
      description: `Updated the account for ${user.email}.` +
        (req.body.role && req.body.role !== previousRole ? ` Role changed from ${previousRole} to ${req.body.role}.` : ''),
      // A role change revokes every session for that user, so it is the one
      // account edit with an immediate security effect beyond the record.
      severity: req.body.role && req.body.role !== previousRole ? 'critical' : 'warning',
      // `password` is among the request keys on a credential change and is
      // reduced to `{ changed: true }` by record() — the fact of a password
      // change is exactly what an audit needs, and the value is exactly what it
      // must not hold.
      changes: audit.diff(before, user.toObject(), Object.keys(req.body)),
    });

    return sendSuccess(res, { message: 'User account updated successfully.', data: present(user) });
  }),

  resetPassword: asyncHandler(async (req, res) => {
    const user = await User.findById(req.params.id).select('+password');
    if (!user) throw ApiError.notFound('That user account could not be found.');
    assertMaySuperAdmin(req, user.role);

    user.password = req.body.newPassword;
    user.mustChangePassword = req.body.mustChangePassword;
    user.tokenVersion += 1;
    user.failedLoginAttempts = 0;
    user.lockedUntil = null;
    await user.save();

    await Session.updateMany({ user: user._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
    await LoginAttempt.deleteMany({ user: user._id });

    await audit.record(req, {
      action: 'user.reset_password',
      module: 'Governance',
      page: '/users',
      entityType: 'User',
      entityId: String(user._id),
      description: `An administrator reset the password for ${user.email}. All sessions were revoked.`,
      severity: 'critical',
    });

    return sendSuccess(res, {
      message: 'Password reset. The user has been signed out of all devices.',
      data: { id: String(user._id) },
    });
  }),

  deactivate: asyncHandler(async (req, res) => {
    const user = await User.findById(req.params.id);
    if (!user) throw ApiError.notFound('That user account could not be found.');
    if (String(user._id) === String(req.user.id)) {
      throw ApiError.forbidden('You cannot deactivate your own account.');
    }
    assertMaySuperAdmin(req, user.role);

    if (user.role === ROLES.SUPER_ADMIN) {
      const remaining = await User.countDocuments({ role: ROLES.SUPER_ADMIN, isActive: true, _id: { $ne: user._id } });
      if (remaining === 0) {
        throw ApiError.conflict('This is the last active Super Admin account and cannot be deactivated.');
      }
    }

    user.isActive = false;
    user.tokenVersion += 1;
    await user.save();
    await Session.updateMany({ user: user._id, revokedAt: null }, { $set: { revokedAt: new Date() } });

    await audit.record(req, {
      action: 'user.deactivate',
      module: 'Governance',
      page: '/users',
      entityType: 'User',
      entityId: String(user._id),
      description: `Deactivated the account for ${user.email}.`,
      severity: 'critical',
    });

    return sendSuccess(res, { message: 'User account deactivated and all sessions revoked.', data: { id: String(user._id) } });
  }),
};

const router = Router();

router.get('/', requirePermissions(PERMISSIONS.ROLES_VIEW), validate(listSchema), controller.list);
router.post('/', requirePermissions(PERMISSIONS.ROLES_MANAGE), validate(createSchema), controller.create);
router.get('/:id', requirePermissions(PERMISSIONS.ROLES_VIEW), validate(idParamSchema), controller.getById);
router.patch('/:id', requirePermissions(PERMISSIONS.ROLES_MANAGE), validate(updateSchema), controller.update);
router.post('/:id/reset-password', requirePermissions(PERMISSIONS.ROLES_MANAGE), validate(resetPasswordSchema), controller.resetPassword);
router.delete('/:id', requirePermissions(PERMISSIONS.ROLES_MANAGE), validate(idParamSchema), controller.deactivate);

export default router;
