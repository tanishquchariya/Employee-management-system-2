import { z } from 'zod';
import { patchOf } from '../../utils/zodPatch.js';
import { Router } from 'express';
import mongoose from 'mongoose';
import { Designation } from '../../models/designation.model.js';
import { Employee } from '../../models/employee.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { exactMatchRegex } from '../../utils/pagination.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess, sendCreated } from '../../utils/ApiResponse.js';
import { validate } from '../../middleware/validate.middleware.js';
import { requirePermissions, userHasPermission } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';
import * as audit from '../audit/audit.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Must be a valid 24-character resource id.');

const baseFields = {
  title: z.string().trim().min(2, 'Designation title must be at least 2 characters.').max(100),
  code: z.string().trim().max(20).optional().default(''),
  departmentId: objectId.nullable().optional(),
  level: z.enum(['Entry', 'Junior', 'Mid', 'Senior', 'Lead', 'Executive']).optional().default('Mid'),
  description: z.string().max(1000).optional().default(''),
  minSalary: z.coerce.number().min(0).optional().default(0),
  maxSalary: z.coerce.number().min(0).optional().default(0),
  status: z.enum(['Active', 'Inactive']).optional().default('Active'),
};

const createSchema = {
  body: z.object(baseFields).refine(
    (d) => d.maxSalary === 0 || d.maxSalary >= d.minSalary,
    { message: 'The maximum salary cannot be lower than the minimum.', path: ['maxSalary'] }
  ),
};

const updateSchema = {
  params: z.object({ id: objectId }),
  body: patchOf(baseFields).refine((d) => Object.keys(d).length > 0, {
    message: 'Supply at least one field to update.',
  }),
};

const idParamSchema = { params: z.object({ id: objectId }) };

const SALARY_BAND_FIELDS = ['minSalary', 'maxSalary'];

/** Salary bands are compensation data: only `employees.view_salary` sees them. */
async function canSeeBands(req) {
  return userHasPermission(req.user, PERMISSIONS.EMPLOYEES_VIEW_SALARY);
}

function present(doc, employeeCount = 0, showBands = true) {
  const record = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  const department = record.department;
  const shaped = {
    ...record,
    id: String(record._id ?? record.id),
    departmentId: department ? String(department._id ?? department) : null,
    departmentName: department?.name ?? '',
    employeeCount,
  };
  delete shaped._id;
  delete shaped.__v;
  delete shaped.department;
  if (!showBands) for (const field of SALARY_BAND_FIELDS) delete shaped[field];
  return shaped;
}

const controller = {
  list: asyncHandler(async (req, res) => {
    const docs = await Designation.find().populate('department', 'name').sort({ title: 1 }).lean();

    // Headcount per title, computed once rather than per row.
    const counts = await Employee.aggregate([
      { $match: { status: { $ne: 'Separated' } } },
      { $group: { _id: '$designation', count: { $sum: 1 } } },
    ]);
    const countByTitle = counts.reduce((acc, row) => ({ ...acc, [row._id]: row.count }), {});
    const showBands = await canSeeBands(req);

    return sendSuccess(res, {
      message: 'Designations retrieved.',
      data: docs.map((doc) => present(doc, countByTitle[doc.title] ?? 0, showBands)),
    });
  }),

  create: asyncHandler(async (req, res) => {
    const taken = await Designation.findOne({ title: exactMatchRegex(req.body.title) });
    if (taken) throw ApiError.conflict(`A designation titled "${req.body.title}" already exists.`);

    const { departmentId, ...rest } = req.body;
    const created = await Designation.create({ ...rest, department: departmentId || null });

    await audit.record(req, {
      action: 'designation.create',
      module: 'Designations',
      entityType: 'Designation',
      entityId: created.id,
      description: `Created designation "${created.title}" (${created.level}).`,
    });

    return sendCreated(res, present(created, 0, await canSeeBands(req)), 'Designation created successfully.');
  }),

  update: asyncHandler(async (req, res) => {
    const existing = await Designation.findById(req.params.id);
    if (!existing) throw ApiError.notFound('That designation could not be found.');

    // Snapshotted before mutation: `existing` is the live document, so
    // Object.assign below would otherwise make the diff compare a value with
    // itself and report no change at all.
    const before = existing.toObject();

    // A caller who cannot see the bands cannot meaningfully edit them either:
    // their form echoes blanks, which would silently zero the stored band.
    const showBands = await canSeeBands(req);
    if (!showBands) for (const field of SALARY_BAND_FIELDS) delete req.body[field];

    let renamedFrom = null;
    let employeesRetitled = 0;
    const renaming = Boolean(req.body.title) && req.body.title !== existing.title;

    if (renaming && req.body.title.toLowerCase() !== existing.title.toLowerCase()) {
      const taken = await Designation.findOne({
        title: exactMatchRegex(req.body.title),
        _id: { $ne: req.params.id },
      });
      if (taken) throw ApiError.conflict(`A designation titled "${req.body.title}" already exists.`);
    }

    const { departmentId, ...rest } = req.body;
    const previousTitle = existing.title;
    Object.assign(existing, rest);
    if (departmentId !== undefined) existing.department = departmentId || null;

    // The designation and the current holders' titles change together or not
    // at all. Separated records keep the title they left with.
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        await existing.save({ session });
        if (renaming) {
          const cascade = await Employee.updateMany(
            { designation: previousTitle, status: { $ne: 'Separated' } },
            { $set: { designation: existing.title } },
            { session }
          );
          renamedFrom = previousTitle;
          employeesRetitled = cascade?.modifiedCount ?? 0;
        }
      });
    } finally {
      await session.endSession();
    }

    /*
     * A rename here rewrites a field on every employee holding the title, and
     * until now nothing recorded that at all: the designation document changed
     * and N employee records changed silently alongside it. The row names the
     * count, and a rename is a warning rather than info, because it is a bulk
     * write to the employee collection dressed as a single-record edit.
     */
    await audit.record(req, {
      action: 'designation.update',
      module: 'Designations',
      entityType: 'Designation',
      entityId: existing.id,
      description: renamedFrom
        ? `Renamed designation "${renamedFrom}" to "${existing.title}", retitling ${employeesRetitled} employee record(s).`
        : `Updated designation "${existing.title}".`,
      severity: renamedFrom ? 'warning' : 'info',
      // `before`/`after` are both mongoose documents here, so the namespace is
      // the schema's and `departmentId` from the request correctly finds no
      // counterpart — the department change surfaces as `department`.
      changes: audit.diff(before, existing.toObject(), [...Object.keys(req.body), 'department']),
    });

    return sendSuccess(res, { message: 'Designation updated successfully.', data: present(existing, 0, showBands) });
  }),

  remove: asyncHandler(async (req, res) => {
    const designation = await Designation.findById(req.params.id);
    if (!designation) throw ApiError.notFound('That designation could not be found.');

    const inUse = await Employee.countDocuments({ designation: designation.title, status: { $ne: 'Separated' } });
    if (inUse > 0) {
      throw ApiError.conflict(
        `"${designation.title}" is currently held by ${inUse} employee(s) and cannot be deleted. Reassign them first, or mark the designation inactive.`
      );
    }

    await Designation.deleteOne({ _id: req.params.id });

    await audit.record(req, {
      action: 'designation.delete',
      module: 'Designations',
      entityType: 'Designation',
      entityId: req.params.id,
      description: `Deleted designation "${designation.title}".`,
      severity: 'warning',
    });

    return sendSuccess(res, { message: 'Designation deleted successfully.', data: { id: req.params.id } });
  }),
};

const router = Router();

router.get('/', requirePermissions(PERMISSIONS.EMPLOYEES_VIEW), controller.list);
router.post('/', requirePermissions(PERMISSIONS.EMPLOYEES_CREATE), validate(createSchema), controller.create);
router.patch('/:id', requirePermissions(PERMISSIONS.EMPLOYEES_EDIT), validate(updateSchema), controller.update);
router.put('/:id', requirePermissions(PERMISSIONS.EMPLOYEES_EDIT), validate(updateSchema), controller.update);
router.delete('/:id', requirePermissions(PERMISSIONS.EMPLOYEES_DELETE), validate(idParamSchema), controller.remove);

export default router;
