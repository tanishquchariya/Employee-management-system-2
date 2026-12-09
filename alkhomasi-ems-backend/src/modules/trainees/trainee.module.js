import { z } from 'zod';
import { patchOf } from '../../utils/zodPatch.js';
import { Router } from 'express';
import mongoose from 'mongoose';
import { Trainee, TraineeBatch } from '../../models/trainee.model.js';
import { Employee, EMPLOYMENT_TYPES } from '../../models/employee.model.js';
import { Department } from '../../models/department.model.js';
import { nextEmployeeCode, recalculateHeadcount } from '../employees/employee.service.js';
import { todayKey } from '../../utils/dates.js';
import { recomputeAllocation } from '../projects/allocation.js';
import { ApiError } from '../../utils/ApiError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess, sendCreated, sendPaginated } from '../../utils/ApiResponse.js';
import { getPaginationParams, buildPaginationMeta, buildSearchFilter } from '../../utils/pagination.js';
import { validate } from '../../middleware/validate.middleware.js';
import { requirePermissions, requireAnyPermission } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';
import * as audit from '../audit/audit.service.js';
import { normaliseIndianPhone, isIndianMobile, toAadhaarLast4, PAN_PATTERN, IFSC_PATTERN } from '../../utils/indianIdentifiers.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Must be a valid 24-character resource id.');
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format.');

/**
  * Same rule the employee endpoints enforce, and normalised before validation
  * so every written form is accepted — see the note in employee.validation.js.
  */
const indianMobile = z
  .string()
  .trim()
  .transform(normaliseIndianPhone)
  .refine(isIndianMobile, 'Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9.');

/*
 * Accepts the full twelve digits, stores only the last four.
 *
 * The transform is what makes that guarantee structural rather than a habit:
 * the full number cannot reach the service layer, because it does not survive
 * validation. Mirrors `aadhaarToLast4` in employee.validation.js.
 */
/**
 * Renames the validated `aadhaar` key to the field the model actually stores.
 *
 * Validation emits `aadhaar` (the last four, after the transform) while the
 * schema path is `aadhaarLast4`. Mongoose runs with `strict: true`, so an
 * undeclared path is DROPPED WITHOUT ERROR — the write returns 200 and the
 * value is simply gone. That exact mismatch was shipped on the employee
 * endpoints and cost a statutory field; it is bridged here rather than left to
 * be rediscovered.
 */
function mapAadhaarToStoredField(payload) {
  if (!payload || !Object.hasOwn(payload, 'aadhaar')) return payload;
  const { aadhaar, ...rest } = payload;
  return { ...rest, aadhaarLast4: aadhaar ?? '' };
}

function aadhaarToLast4(value, ctx) {
  const result = toAadhaarLast4(value);
  if (!result.ok) {
    ctx.addIssue({ code: 'custom', message: result.error });
    return z.NEVER;
  }
  return result.last4;
}

const listSchema = {
  query: z.object({
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
    search: z.string().max(200).optional(),
    batchId: objectId.optional(),
    status: z.string().max(40).optional(),
  }),
};

const traineeSchema = {
  body: z.object({
    fullName: z.string().trim().min(2, 'Name must be at least 2 characters.').max(120),
    email: z.string().trim().toLowerCase().email('Please supply a valid email address.'),
    // Required on registration, per the trainee module requirements.
    phone: indianMobile,
    aadhaar: z.string().trim().min(4, 'An Aadhaar number is required.').transform(aadhaarToLast4),
    batchId: objectId.nullable().optional(),
    departmentId: objectId.nullable().optional(),
    college: z.string().max(200).optional().default(''),
    qualification: z.string().max(200).optional().default(''),
    track: z.string().max(120).optional().default(''),
    joinDate: dateKey.optional(),
    endDate: dateKey.optional().or(z.literal('')),
    mentorName: z.string().max(120).optional().default(''),
    stipend: z.coerce.number().min(0).max(1_000_000).optional().default(0),
    status: z.enum(['Registered', 'In Training', 'Completed', 'Absorbed', 'Dropped']).optional(),
    notes: z.string().max(2000).optional().default(''),
  }),
};

const updateTraineeSchema = {
  params: z.object({ id: objectId }),
  body: patchOf(traineeSchema.body).omit({ email: true }).refine(
    (d) => Object.keys(d).length > 0,
    { message: 'Supply at least one field to update.' }
  ),
};

const batchFields = z.object({
    name: z.string().trim().min(2, 'Batch name must be at least 2 characters.').max(120),
    code: z.string().max(20).optional().default(''),
    startDate: dateKey,
    endDate: dateKey,
    mentorName: z.string().max(120).optional().default(''),
    departmentId: objectId.nullable().optional(),
    capacity: z.coerce.number().int().min(1).max(500).optional().default(20),
    status: z.enum(['Upcoming', 'Ongoing', 'Completed', 'Cancelled']).optional(),
    description: z.string().max(1000).optional().default(''),
  });

const batchSchema = {
  body: batchFields.refine((d) => d.endDate >= d.startDate, {
    message: 'The batch end date cannot fall before its start date.',
    path: ['endDate'],
  }),
};

/* An edit sends any subset; unknown keys are stripped, so nothing else on the batch can be written. */
const updateBatchSchema = {
  params: z.object({ id: objectId }),
  body: patchOf(batchFields).refine((d) => Object.keys(d).length > 0, { message: 'Supply at least one field to update.' }),
};

const convertSchema = {
  params: z.object({ id: objectId }),
  body: z.object({
    designation: z.string().trim().min(1, 'A designation is required.').max(120),
    departmentId: objectId,
    // Must match EMPLOYMENT_TYPES on the Employee model exactly; the casing
    // differs from the profile view model, and a mismatch here would be
    // accepted by validation and then rejected by the schema mid-transaction.
    // Required, as on a direct hire: these were defaulted to Full-Time and a salary of 0.
    employmentType: z.enum(EMPLOYMENT_TYPES, {
      error: `Employment type must be one of: ${EMPLOYMENT_TYPES.join(', ')}.`,
    }),
    baseSalary: z.coerce.number({ error: 'Base salary is required (a number).' })
      .min(0, 'Base salary cannot be negative.').max(100_000_000),
    joinDate: dateKey.optional(),
    // A single-word name has no surname to split off; it is asked for, not copied from the first name.
    lastName: z.string().trim().min(1).max(60).optional(),
    pan: z.string().trim().toUpperCase().regex(PAN_PATTERN, 'PAN is required for a new employee (5 letters, 4 digits, a letter).'),
    ifsc: z.string().trim().toUpperCase().regex(IFSC_PATTERN, 'IFSC is required so salary can be paid (e.g. SBIN0001234).'),
  }),
};

const idParamSchema = { params: z.object({ id: objectId }) };

function present(doc) {
  const record = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  const shaped = {
    ...record,
    id: String(record._id ?? record.id),
    batchId: record.batch ? String(record.batch._id ?? record.batch) : null,
    batchName: record.batch?.name ?? '',
    departmentId: record.department ? String(record.department._id ?? record.department) : null,
    departmentName: record.department?.name ?? '',
  };
  delete shaped._id;
  delete shaped.__v;
  delete shaped.batch;
  delete shaped.department;
  return shaped;
}

const controller = {
  list: asyncHandler(async (req, res) => {
    const { page, limit, skip } = getPaginationParams(req.query, { defaultLimit: 50 });

    const filter = {};
    if (req.query.batchId) filter.batch = req.query.batchId;
    if (req.query.status) filter.status = req.query.status;
    const search = buildSearchFilter(req.query.search, ['fullName', 'email', 'college', 'mentorName']);
    const finalFilter = search ? { $and: [filter, search] } : filter;

    const [docs, totalItems] = await Promise.all([
      Trainee.find(finalFilter)
        .populate('batch', 'name')
        .populate('department', 'name')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Trainee.countDocuments(finalFilter),
    ]);

    return sendPaginated(res, {
      data: docs.map(present),
      meta: buildPaginationMeta({ page, limit, totalItems }),
      message: 'Trainees retrieved.',
    });
  }),

  create: asyncHandler(async (req, res) => {
    const taken = await Trainee.findOne({ email: req.body.email });
    if (taken) throw ApiError.conflict(`A trainee is already registered with "${req.body.email}".`);

    if (req.body.batchId) {
      const batch = await TraineeBatch.findById(req.body.batchId);
      if (!batch) throw ApiError.badRequest('The selected batch could not be found.');

      // Refuse to over-fill a batch rather than silently exceeding capacity.
      const enrolled = await Trainee.countDocuments({ batch: req.body.batchId, status: { $nin: ['Dropped'] } });
      if (enrolled >= batch.capacity) {
        throw ApiError.conflict(`"${batch.name}" is already at its capacity of ${batch.capacity} trainee(s).`);
      }
    }

    const { batchId, departmentId, ...rest } = mapAadhaarToStoredField(req.body);
    const created = await Trainee.create({ ...rest, batch: batchId || null, department: departmentId || null });

    await audit.record(req, {
      action: 'trainee.create',
      module: 'Trainees',
      entityType: 'Trainee',
      entityId: String(created._id),
      description: `Registered trainee ${created.fullName}.`,
    });

    return sendCreated(res, present(created), 'Trainee registered successfully.');
  }),

  update: asyncHandler(async (req, res) => {
    const trainee = await Trainee.findById(req.params.id);
    if (!trainee) throw ApiError.notFound('That trainee could not be found.');
    if (trainee.status === 'Absorbed') {
      throw ApiError.conflict('This trainee has already been converted to an employee. Edit the employee record instead.');
    }

    const mapped = mapAadhaarToStoredField(req.body);
    const { batchId, departmentId, ...rest } = mapped;

    // Snapshot through the SAME presenter the response uses, before mutating.
    const before = present(trainee);

    Object.assign(trainee, rest);
    if (batchId !== undefined) trainee.batch = batchId || null;
    if (departmentId !== undefined) trainee.department = departmentId || null;
    await trainee.save();

    const after = present(trainee);

    /*
     * The field list is taken from the MAPPED request, not the raw one.
     *
     * `mapAadhaarToStoredField` renames `aadhaar` to `aadhaarLast4` on the way
     * in, and `present()` emits `aadhaarLast4`. A list built from
     * `Object.keys(req.body)` would carry `aadhaar`, which exists on neither
     * presented object, so the intersection would drop it — and a change to an
     * Aadhaar fragment would go unrecorded. Same class as the
     * department/manager loss in the employee diff, this time on a sensitive
     * field, where a missing row is worse.
     *
     * The rule generalises: the field list has to be translated by whatever
     * translates the write.
     */
    await audit.record(req, {
      action: 'trainee.update',
      module: 'Trainees',
      entityType: 'Trainee',
      entityId: String(trainee._id),
      description: `Updated the trainee record for ${trainee.fullName}.`,
      changes: audit.diff(before, after, Object.keys(mapped)),
    });

    return sendSuccess(res, { message: 'Trainee updated successfully.', data: after });
  }),

  /**
   * Converts a trainee into a full employee record inside a transaction, so a
   * partial conversion can never leave a trainee marked Absorbed with no
   * corresponding employee.
   */
  convert: asyncHandler(async (req, res) => {
    const trainee = await Trainee.findById(req.params.id);
    if (!trainee) throw ApiError.notFound('That trainee could not be found.');
    if (trainee.convertedEmployee) {
      throw ApiError.conflict(`${trainee.fullName} has already been converted to an employee.`);
    }

    const emailTaken = await Employee.findOne({ email: trainee.email, status: { $ne: 'Separated' } });
    if (emailTaken) {
      throw ApiError.conflict(`An employee record already exists for "${trainee.email}".`);
    }

    const department = await Department.findById(req.body.departmentId);
    if (!department) throw ApiError.badRequest(`No department exists with id "${req.body.departmentId}".`);

    const [firstName, ...restName] = trainee.fullName.trim().split(/\s+/);
    const lastName = req.body.lastName || restName.join(' ');
    if (!lastName) {
      throw ApiError.unprocessable(`${trainee.fullName} has a single name on record; enter the surname to use on the employee record.`,
        [{ field: 'lastName', message: 'Surname is required.' }]);
    }
    const joinDate = req.body.joinDate || todayKey();
    const session = await mongoose.startSession();
    let employee;

    try {
      await session.withTransaction(async () => {
        // Same counter as every other create, so codes never collide.
        const employeeCode = await nextEmployeeCode({ session });
        const [created] = await Employee.create(
          [{
            employeeCode,
            firstName,
            lastName,
            pan: req.body.pan,
            ifsc: req.body.ifsc,
            email: trainee.email,
            phone: trainee.phone,
            aadhaarLast4: trainee.aadhaarLast4 ?? '',
            designation: req.body.designation,
            department: department._id,
            employmentType: req.body.employmentType,
            baseSalary: req.body.baseSalary,
            joinDate,
            status: 'Active',
            timeline: [{
              id: `tl-${Date.now()}`,
              title: 'Employee Onboarded',
              date: joinDate,
              category: 'onboarding',
              description: `Converted from trainee. Joined ${department.name} as ${req.body.designation}.`,
              author: req.user.name,
            }],
          }],
          { session }
        );
        employee = created;

        trainee.status = 'Absorbed';
        trainee.convertedEmployee = created._id;
        await trainee.save({ session });
      });
    } finally {
      await session.endSession();
    }

    await recalculateHeadcount(department._id);
    // A new employee has no assignments: derived as Bench.
    await recomputeAllocation({ employeeIds: [employee._id] });

    await audit.record(req, {
      action: 'trainee.convert',
      module: 'Trainees',
      entityType: 'Trainee',
      entityId: String(trainee._id),
      description: `Converted trainee ${trainee.fullName} into employee ${employee.employeeCode}.`,
      severity: 'warning',
    });

    return sendCreated(
      res,
      { trainee: present(trainee), employee: employee.toJSON() },
      `${trainee.fullName} has been onboarded as an employee.`
    );
  }),

  remove: asyncHandler(async (req, res) => {
    const trainee = await Trainee.findById(req.params.id);
    if (!trainee) throw ApiError.notFound('That trainee could not be found.');
    if (trainee.convertedEmployee) {
      throw ApiError.conflict('This trainee has an employee record attached and cannot be deleted.');
    }
    await Trainee.deleteOne({ _id: req.params.id });

    await audit.record(req, {
      action: 'trainee.delete',
      module: 'Trainees',
      entityType: 'Trainee',
      entityId: req.params.id,
      // Only deletable while unconverted, so the row can say that plainly.
      description: `Deleted the unconverted trainee record for ${trainee.fullName}`
        + `${trainee.batch ? ' (enrolled in a batch)' : ''}.`,
      severity: 'warning',
    });

    return sendSuccess(res, { message: 'Trainee record deleted.', data: { id: req.params.id } });
  }),

  // ---- Batches

  listBatches: asyncHandler(async (_req, res) => {
    const docs = await TraineeBatch.find().populate('department', 'name').sort({ startDate: -1 }).lean();
    const counts = await Trainee.aggregate([
      { $match: { batch: { $ne: null } } },
      { $group: { _id: '$batch', count: { $sum: 1 } } },
    ]);
    const countByBatch = counts.reduce((acc, row) => ({ ...acc, [String(row._id)]: row.count }), {});

    return sendSuccess(res, {
      message: 'Training batches retrieved.',
      data: docs.map((doc) => ({
        ...present(doc),
        enrolledCount: countByBatch[String(doc._id)] ?? 0,
        seatsRemaining: Math.max(0, (doc.capacity ?? 0) - (countByBatch[String(doc._id)] ?? 0)),
      })),
    });
  }),

  createBatch: asyncHandler(async (req, res) => {
    const taken = await TraineeBatch.findOne({ name: req.body.name });
    if (taken) throw ApiError.conflict(`A batch named "${req.body.name}" already exists.`);

    const { departmentId, ...rest } = req.body;
    const created = await TraineeBatch.create({ ...rest, department: departmentId || null });

    await audit.record(req, {
      action: 'trainee.batch_create',
      module: 'Trainees',
      page: '/trainees/batches',
      entityType: 'TraineeBatch',
      entityId: String(created._id),
      description: `Created training batch "${created.name}" with ${created.capacity ?? 0} seat(s).`,
    });

    return sendCreated(res, present(created), 'Training batch created successfully.');
  }),

  updateBatch: asyncHandler(async (req, res) => {
    const batch = await TraineeBatch.findById(req.params.id);
    if (!batch) throw ApiError.notFound('That batch could not be found.');

    const { departmentId, ...rest } = req.body;
    const startDate = rest.startDate ?? batch.startDate;
    const endDate = rest.endDate ?? batch.endDate;
    if (startDate && endDate && endDate < startDate) {
      throw ApiError.unprocessable('The batch end date cannot fall before its start date.', [{ field: 'endDate', message: 'The batch end date cannot fall before its start date.' }]);
    }
    if (rest.capacity !== undefined) {
      const enrolled = await Trainee.countDocuments({ batch: batch._id, status: { $nin: ['Dropped'] } });
      if (rest.capacity < enrolled) {
        throw ApiError.badRequest(`Capacity cannot be reduced below the ${enrolled} trainee(s) already enrolled.`);
      }
    }

    const before = present(batch);
    Object.assign(batch, rest);
    if (departmentId !== undefined) batch.department = departmentId || null;
    await batch.save();
    const after = present(batch);

    await audit.record(req, {
      action: 'trainee.batch_update',
      module: 'Trainees',
      page: '/trainees/batches',
      entityType: 'TraineeBatch',
      entityId: String(batch._id),
      description: `Updated training batch "${batch.name}".`,
      // A capacity change is gated above against the enrolled count, so it
      // cannot orphan a trainee — but it does decide who can still be enrolled.
      severity: rest.capacity !== undefined ? 'warning' : 'info',
      changes: audit.diff(before, after, Object.keys(req.body)),
    });

    return sendSuccess(res, { message: 'Training batch updated.', data: after });
  }),

  deleteBatch: asyncHandler(async (req, res) => {
    const batch = await TraineeBatch.findById(req.params.id);
    if (!batch) throw ApiError.notFound('That batch could not be found.');

    const enrolled = await Trainee.countDocuments({ batch: batch._id });
    if (enrolled > 0) {
      throw ApiError.conflict(
        `"${batch.name}" has ${enrolled} trainee(s) enrolled and cannot be deleted. Reassign them first.`
      );
    }

    await TraineeBatch.deleteOne({ _id: req.params.id });

    await audit.record(req, {
      action: 'trainee.batch_delete',
      module: 'Trainees',
      page: '/trainees/batches',
      entityType: 'TraineeBatch',
      entityId: req.params.id,
      description: `Deleted the empty training batch "${batch.name}".`,
      severity: 'warning',
    });

    return sendSuccess(res, { message: 'Training batch deleted.', data: { id: req.params.id } });
  }),
};

const router = Router();

// Trainee records are HR data: the plain directory permission (held by every
// Employee) is not enough. Issuers (certificate generation) and full-record
// viewers keep read access.
const canReadTrainees = requireAnyPermission(
  PERMISSIONS.EMPLOYEES_VIEW_FULL,
  PERMISSIONS.EMPLOYEES_EDIT,
  PERMISSIONS.EMPLOYEES_CREATE,
);

router.get('/batches', canReadTrainees, controller.listBatches);
router.post('/batches', requirePermissions(PERMISSIONS.EMPLOYEES_CREATE), validate(batchSchema), controller.createBatch);
router.patch('/batches/:id', requirePermissions(PERMISSIONS.EMPLOYEES_EDIT), validate(updateBatchSchema), controller.updateBatch);
router.delete('/batches/:id', requirePermissions(PERMISSIONS.EMPLOYEES_DELETE), validate(idParamSchema), controller.deleteBatch);

router.get('/', canReadTrainees, validate(listSchema), controller.list);
router.post('/', requirePermissions(PERMISSIONS.EMPLOYEES_CREATE), validate(traineeSchema), controller.create);
router.patch('/:id', requirePermissions(PERMISSIONS.EMPLOYEES_EDIT), validate(updateTraineeSchema), controller.update);
router.post('/:id/convert', requirePermissions(PERMISSIONS.EMPLOYEES_CREATE), validate(convertSchema), controller.convert);
router.delete('/:id', requirePermissions(PERMISSIONS.EMPLOYEES_DELETE), validate(idParamSchema), controller.remove);

export default router;
