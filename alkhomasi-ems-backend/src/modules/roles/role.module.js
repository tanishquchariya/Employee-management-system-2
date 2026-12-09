import { z } from 'zod';
import { Router } from 'express';
import { Role } from '../../models/role.model.js';
import { User } from '../../models/user.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/ApiResponse.js';
import { validate } from '../../middleware/validate.middleware.js';
import { requirePermissions } from '../../middleware/rbac.middleware.js';
import { getPermissionsForRole } from '../../middleware/auth.middleware.js';
import {
  PERMISSIONS, PERMISSION_CATALOG, ALL_ROLES, ROLES,
  DEFAULT_ROLE_PERMISSIONS, ROLE_METADATA, ALL_PERMISSION_KEYS,
} from '../../config/permissions.js';
import * as audit from '../audit/audit.service.js';

const updatePermissionsSchema = {
  params: z.object({ name: z.enum(ALL_ROLES) }),
  body: z.object({
    permissions: z
      .array(z.string().max(80))
      .max(100)
      .refine((keys) => keys.every((key) => ALL_PERMISSION_KEYS.includes(key)), {
        message: 'One or more of the supplied permission keys is not recognised.',
      }),
  }),
};

/*
 * ─────────────────────────────────────────────────────────────────────────
 * THE MATRIX VALIDATED NO PERMISSION KEYS. THE SINGLE-ROLE ROUTE DOES.
 *
 * `PUT /roles/:name/permissions` refines every key against
 * `ALL_PERMISSION_KEYS` and rejects an unrecognised one.
 * `PUT /roles/matrix` — the route the permissions SCREEN uses, so the one
 * an administrator actually saves through — accepted any string up to 80
 * characters, a hundred per role, and stored them: `Role.permissions` is a
 * bare `[String]` with no enum.
 *
 * The consequence is not an escalation. A stored key that matches nothing
 * grants nothing. It is worse in a quieter way: a typo — `employees.veiw`
 * — is REVOKING a permission while the screen displays it as granted,
 * because the screen renders the stored list. The administrator sees the
 * checkbox they ticked and the user gets a 403, and nothing anywhere
 * connects the two.
 *
 * Same refinement as the single-role route, so the two agree.
 * ─────────────────────────────────────────────────────────────────────────
 */
const matrixSchema = {
  body: z.object({
    matrix: z.partialRecord(
      z.enum(ALL_ROLES),
      z
        .array(z.string().max(80))
        .max(100)
        .refine((keys) => keys.every((key) => ALL_PERMISSION_KEYS.includes(key)), {
          message: 'One or more of the supplied permission keys is not recognised.',
        })
    ),
  }),
};

/**
 * Privilege ceiling: below Super Admin, an editor can grant only permissions
 * they hold themselves, so `roles.manage` cannot be used to escalate.
 */
async function assertCanGrant(req, granted) {
  if (req.user.role === ROLES.SUPER_ADMIN || !granted.length) return;
  const own = await getPermissionsForRole(req.user.role);
  const beyond = [...new Set(granted.filter((p) => !own.includes(p)))];
  if (beyond.length) {
    throw ApiError.forbidden(`You cannot grant permissions you do not hold yourself: ${beyond.join(', ')}.`);
  }
}

async function listRoles() {
  const roles = await Role.find().lean();
  const counts = await User.aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }]);
  const countByRole = counts.reduce((acc, row) => ({ ...acc, [row._id]: row.count }), {});

  // Present every known role, even one that has not been persisted yet, so the
  // governance screens never show a partial matrix.
  return ALL_ROLES.map((name) => {
    const stored = roles.find((role) => role.name === name);
    return {
      id: stored ? String(stored._id) : name,
      name,
      description: stored?.description ?? ROLE_METADATA[name]?.description ?? '',
      permissions: stored?.permissions ?? DEFAULT_ROLE_PERMISSIONS[name] ?? [],
      isSystem: stored?.isSystem ?? true,
      userCount: countByRole[name] ?? 0,
    };
  });
}

const controller = {
  list: asyncHandler(async (_req, res) => {
    const data = await listRoles();
    return sendSuccess(res, { message: 'Roles retrieved.', data });
  }),

  getOne: asyncHandler(async (req, res) => {
    const roles = await listRoles();
    const role = roles.find((r) => r.name === req.params.name || r.id === req.params.name);
    if (!role) throw ApiError.notFound(`No role named "${req.params.name}" exists.`);
    return sendSuccess(res, { message: 'Role retrieved.', data: role });
  }),

  catalog: asyncHandler(async (_req, res) =>
    sendSuccess(res, {
      message: 'Permission catalogue retrieved.',
      data: { permissions: PERMISSION_CATALOG, roles: ALL_ROLES },
    })
  ),

  matrix: asyncHandler(async (_req, res) => {
    const roles = await listRoles();
    const matrix = roles.reduce((acc, role) => ({ ...acc, [role.name]: role.permissions }), {});
    return sendSuccess(res, { message: 'Role permission matrix retrieved.', data: matrix });
  }),

  updatePermissions: asyncHandler(async (req, res) => {
    const { name } = req.params;
    // Super Admin's permission set is fixed; allowing it to be edited creates a
    // trivial route to locking every administrator out of the system.
    if (name === ROLES.SUPER_ADMIN) {
      throw ApiError.forbidden('The Super Admin role always holds every permission and cannot be modified.');
    }

    const before = await Role.findOne({ name }).lean();
    const held = before?.permissions ?? DEFAULT_ROLE_PERMISSIONS[name] ?? [];
    await assertCanGrant(req, req.body.permissions.filter((p) => !held.includes(p)));

    const updated = await Role.findOneAndUpdate(
      { name },
      {
        $set: { permissions: req.body.permissions },
        $setOnInsert: { name, description: ROLE_METADATA[name]?.description ?? '', isSystem: true },
      },
      { new: true, upsert: true, runValidators: true }
    ).lean();

    const previous = before?.permissions ?? DEFAULT_ROLE_PERMISSIONS[name] ?? [];
    const granted = req.body.permissions.filter((p) => !previous.includes(p));
    const revoked = previous.filter((p) => !req.body.permissions.includes(p));

    await audit.record(req, {
      action: 'rbac.update_role',
      module: 'Governance',
      // 'Governance' spans two screens, so the page is explicit here.
      page: '/roles',
      entityType: 'Role',
      entityId: name,
      description: `Permissions updated for "${name}". Granted: ${granted.join(', ') || 'none'}. Revoked: ${revoked.join(', ') || 'none'}.`,
      severity: 'critical',
      /*
       * Normalised to the `{ field: { from, to } }` shape every other row uses.
       *
       * This was `{ granted, revoked }` — more readable in isolation, but a
       * third shape in a collection that already had two, and Phase 3 renders
       * one change viewer over all of them. The granted/revoked breakdown is
       * not lost: it is in the description, computed above, which is where a
       * human reads it.
       */
      changes: { permissions: { from: previous, to: req.body.permissions } },
    });

    return sendSuccess(res, {
      message: `Permissions updated for the "${name}" role.`,
      data: { ...updated, id: String(updated._id) },
    });
  }),

  saveMatrix: asyncHandler(async (req, res) => {
    const entries = Object.entries(req.body.matrix).filter(([name]) => name !== ROLES.SUPER_ADMIN);

    /*
     * Read before write, so the row can say WHAT changed.
     *
     * The single-role route records `{ permissions: { from, to } }` and names
     * the grants and revocations in its description. This route recorded
     * "Saved the full permission matrix for N role(s)" and nothing else — on
     * a `critical` row, on the screen that actually edits authorisation. A
     * trail that records that authorisation changed, without recording how,
     * cannot answer the question it exists for.
     */
    const before = await Role.find({ name: { $in: entries.map(([name]) => name) } }).lean();
    const previousByRole = new Map(before.map((role) => [role.name, role.permissions ?? []]));
    await assertCanGrant(req, entries.flatMap(([name, permissions]) => {
      const previous = previousByRole.get(name) ?? DEFAULT_ROLE_PERMISSIONS[name] ?? [];
      return permissions.filter((p) => !previous.includes(p));
    }));

    await Promise.all(
      entries.map(([name, permissions]) =>
        Role.findOneAndUpdate(
          { name },
          { $set: { permissions }, $setOnInsert: { name, description: ROLE_METADATA[name]?.description ?? '', isSystem: true } },
          { upsert: true, runValidators: true }
        )
      )
    );

    const changes = {};
    const touched = [];
    for (const [name, permissions] of entries) {
      const previous = previousByRole.get(name) ?? DEFAULT_ROLE_PERMISSIONS[name] ?? [];
      const granted = permissions.filter((p) => !previous.includes(p));
      const revoked = previous.filter((p) => !permissions.includes(p));
      if (!granted.length && !revoked.length) continue;
      changes[name] = { from: previous, to: permissions };
      touched.push(`${name} (+${granted.length}/-${revoked.length})`);
    }

    await audit.record(req, {
      action: 'rbac.save_matrix',
      module: 'Governance',
      page: '/permissions',
      description: touched.length
        ? `Saved the permission matrix. Changed: ${touched.join(', ')}.`
        : `Saved the permission matrix for ${entries.length} role(s) with no effective change.`,
      severity: 'critical',
      changes: Object.keys(changes).length ? changes : null,
    });

    const data = await listRoles();
    return sendSuccess(res, { message: 'Role permission matrix saved.', data });
  }),

  reset: asyncHandler(async (req, res) => {
    // A reset can re-grant anything the defaults hold, so it sits above the ceiling.
    if (req.user.role !== ROLES.SUPER_ADMIN) {
      throw ApiError.forbidden('Only a Super Admin can reset the permission matrix to defaults.');
    }
    await Promise.all(
      ALL_ROLES.map((name) =>
        Role.findOneAndUpdate(
          { name },
          {
            $set: {
              permissions: DEFAULT_ROLE_PERMISSIONS[name] ?? [],
              description: ROLE_METADATA[name]?.description ?? '',
              isSystem: true,
            },
          },
          { upsert: true }
        )
      )
    );

    await audit.record(req, {
      action: 'rbac.reset',
      module: 'Governance',
      page: '/permissions',
      description: 'The role permission matrix was reset to system defaults.',
      severity: 'critical',
    });

    const data = await listRoles();
    return sendSuccess(res, { message: 'Role permissions reset to defaults.', data });
  }),
};

const router = Router();

router.get('/catalog', requirePermissions(PERMISSIONS.ROLES_VIEW), controller.catalog);
router.get('/matrix', requirePermissions(PERMISSIONS.ROLES_VIEW), controller.matrix);
router.put('/matrix', requirePermissions(PERMISSIONS.ROLES_MANAGE), validate(matrixSchema), controller.saveMatrix);
router.post('/reset', requirePermissions(PERMISSIONS.ROLES_MANAGE), controller.reset);
router.get('/', requirePermissions(PERMISSIONS.ROLES_VIEW), controller.list);
router.get('/:name', requirePermissions(PERMISSIONS.ROLES_VIEW), controller.getOne);
router.put('/:name/permissions', requirePermissions(PERMISSIONS.ROLES_MANAGE), validate(updatePermissionsSchema), controller.updatePermissions);

export default router;
