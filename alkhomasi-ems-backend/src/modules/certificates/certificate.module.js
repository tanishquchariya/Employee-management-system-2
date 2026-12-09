import { z } from 'zod';
import { patchOf } from '../../utils/zodPatch.js';
import { currentYear, instantToDateKey, todayKey, daysBetweenInclusive } from '../../utils/dates.js';
import express, { Router } from 'express';
import { CertificateTemplate, CertificateLog, CERTIFICATE_SUBJECT_TYPES } from '../../models/certificate.model.js';
import { Employee } from '../../models/employee.model.js';
import { Trainee } from '../../models/trainee.model.js';
import * as storage from '../../services/objectStorage.service.js';
import { ApiError } from '../../utils/ApiError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess, sendCreated, sendPaginated } from '../../utils/ApiResponse.js';
import { getPaginationParams, buildPaginationMeta, buildSearchFilter } from '../../utils/pagination.js';
import { validate } from '../../middleware/validate.middleware.js';
import crypto from 'crypto';
import { Counter } from '../../models/counter.model.js';
import { requirePermissions, requireAnyPermission, userHasPermission } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';
import { getSettings } from '../settings/settings.service.js';
import { formatCurrency, DEFAULT_CURRENCY_SYMBOL } from '../../utils/currency.js';
import { amountInWords } from '../../utils/amountInWords.js';
import * as audit from '../audit/audit.service.js';
import { env } from '../../config/env.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Must be a valid 24-character resource id.');

const CERTIFICATE_TYPES = ['Experience', 'Relieving', 'Internship', 'Internship Offer', 'Appreciation', 'Training', 'Salary', 'Employment'];

/**
 * Which subject types each template type may be issued to.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * THE SAME SHAPE AS THE PER-KIND UPLOAD FILTER, AND FOR THE SAME REASON.
 *
 * An avatar endpoint that accepted every identifiable file type accepted a PDF
 * as somebody's photograph — it passed every check and rendered as a broken
 * image everywhere. "Issuable" and "issuable TO THIS SUBJECT" are the same pair
 * of questions, and answering them with one list produces the same class of
 * result: an offer letter addressed to a serving employee, rendered from a
 * template whose every placeholder is about a trainee.
 *
 * Only 'Internship Offer' is constrained, and deliberately only that one. An
 * offer of an internship is made to somebody who is not yet an employee; that
 * is what the document is. Everything else is left open, because refusing an
 * Experience certificate to a trainee who completed a placement would be an
 * invented restriction — and a template written in the wrong vocabulary already
 * fails loudly at issue time, with every unresolved placeholder named.
 * ─────────────────────────────────────────────────────────────────────────
 */
const TEMPLATE_TYPE_SUBJECTS = Object.freeze({
  'Internship Offer': Object.freeze(['Trainee']),
});

/** Subject types a template of this type may be issued to. */
function subjectTypesFor(templateType) {
  return TEMPLATE_TYPE_SUBJECTS[templateType] ?? CERTIFICATE_SUBJECT_TYPES;
}

const templateFields = z.object({
    name: z.string().trim().min(2, 'Template name must be at least 2 characters.').max(150),
    type: z.enum(CERTIFICATE_TYPES).optional().default('Experience'),
    description: z.string().max(1000).optional().default(''),
    body: z.string().trim().min(20, 'The certificate body must be at least 20 characters.').max(20000),
    variables: z.array(z.string().max(60)).max(40).optional().default([]),
    isActive: z.boolean().optional().default(true),
  });

const templateSchema = { body: templateFields };

/* Only the template's own fields; the body was written straight into $set unvalidated. */
const updateTemplateSchema = {
  params: z.object({ id: objectId }),
  body: patchOf(templateFields).refine((d) => Object.keys(d).length > 0, { message: 'Supply at least one field to update.' }),
};

/*
 * `employeeId` is gone, replaced by an explicit `subjectType` + `subjectId`.
 *
 * Keeping `employeeId` as an alias alongside the polymorphic pair would be two
 * ways of saying the same thing, which is the second-source-of-truth mistake
 * this codebase has paid for in `ROLE_WRITE_OPS`, in memory-db, and in the
 * upload allowlist. One shape.
 */
const issueSchema = {
  body: z.object({
    templateId: objectId,
    subjectType: z.enum(['Employee', 'Trainee']),
    subjectId: objectId,
    /*
     * Validity end date, for a document that lapses. An offer letter does; a
     * completion certificate does not, and passing one for a certificate would
     * make it silently expire. Refused below when the type does not take one,
     * rather than ignored.
     */
    validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.').optional(),
    // Values for any placeholder the template cannot fill automatically.
    overrides: z.record(z.string(), z.string().max(500)).optional().default({}),
  }),
};

/**
 * One route for every status change, not one route per status.
 *
 * There was a `POST /:id/revoke` and nothing else, so `Invalid` — a status the
 * model has always declared — was unreachable through the API, and an
 * erroneously revoked certificate could only be fixed by editing the database.
 * A second route per status would be three routes that must agree about
 * reasons, audit severity and who may call them.
 *
 * A reason is required for EVERY transition, including back to Valid.
 * Reinstating a revoked credential is a statement about it just as much as
 * revoking one was, and "who un-revoked this and why" is precisely the question
 * somebody asks later.
 */
const statusSchema = {
  params: z.object({ id: objectId }),
  body: z.object({
    status: z.enum(['Valid', 'Invalid', 'Revoked']),
    reason: z.string().trim().min(5, 'Please give a reason of at least 5 characters.').max(500),
  }),
};

const listSchema = {
  query: z.object({
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
    search: z.string().max(200).optional(),
    employeeId: objectId.optional(),
    type: z.enum(CERTIFICATE_TYPES).optional(),
    status: z.enum(['Valid', 'Invalid', 'Revoked', 'Expired']).optional(),
    subjectType: z.enum(['Employee', 'Trainee']).optional(),
    subjectId: objectId.optional(),
  }),
};

const idParamSchema = { params: z.object({ id: objectId }) };

/**
 * Substitutes {{placeholders}} in a template body. Any token left unresolved is
 * reported rather than silently rendered as literal braces in a document that
 * will be handed to an employee.
 */
function renderTemplate(body, values) {
  const unresolved = new Set();
  const rendered = body.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (match, key) => {
    const value = values[key];
    if (value === undefined || value === null || value === '') {
      unresolved.add(key);
      return match;
    }
    return String(value);
  });
  return { rendered, unresolved: [...unresolved] };
}

/** Organisation values, shared by every subject type. */
function organisationValues(organisation) {
  return {
    companyName: organisation.companyName,
    companyAddress: [organisation.address, organisation.city, organisation.state, organisation.country]
      .filter(Boolean)
      .join(', '),
    issueDate: todayKey(),
    currentYear: String(currentYear()),
  };
}

function buildEmployeeValues(employee, organisation, overrides) {
  const fullName = `${employee.firstName} ${employee.lastName}`;
  return {
    employeeName: fullName,
    fullName,
    firstName: employee.firstName,
    lastName: employee.lastName,
    employeeCode: employee.employeeCode,
    designation: employee.designation,
    department: employee.department?.name ?? '',
    joinDate: employee.joinDate,
    exitDate: employee.exitDate || '',
    email: employee.email,
    employmentType: employee.employmentType,
    ...organisationValues(organisation),
    ...overrides,
  };
}

/**
 * Placeholder values for a trainee.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * A SEPARATE VOCABULARY, NOT A SUPERSET.
 *
 * The tempting shortcut is to map a trainee onto the employee names —
 * `employeeCode: trainee._id`, `designation: trainee.track` — so one template
 * serves both. That is rule 9 exactly: a control spanning two vocabularies,
 * verified against the one it was written from rather than the one it is
 * applied to. An offer letter rendering "Employee Code: 66f2a1..." is a defect
 * that reaches a person's hands, and the mapping hides it by making every
 * placeholder resolve.
 *
 * So the trainee names are the trainee's own, `employeeName` and
 * `employeeCode` are simply absent, and an employee template issued to a
 * trainee fails at issue time naming every placeholder it could not fill. Loud
 * over plausible-but-wrong.
 * ─────────────────────────────────────────────────────────────────────────
 */
function buildTraineeValues(trainee, organisation, overrides) {
  return {
    traineeName: trainee.fullName,
    fullName: trainee.fullName,
    email: trainee.email,
    college: trainee.college || '',
    qualification: trainee.qualification || '',
    /* `track` is the specialisation; `programme` is what a reader calls it. */
    track: trainee.track || '',
    programme: trainee.track || '',
    batchName: trainee.batch?.name ?? '',
    department: trainee.department?.name ?? '',
    mentorName: trainee.mentorName || '',
    startDate: trainee.joinDate || '',
    endDate: trainee.endDate || '',
    duration: describeDuration(trainee.joinDate, trainee.endDate),
    // Money in a document: ₹ with Indian grouping, and the words form beside it.
    stipend: trainee.stipend ? formatCurrency(trainee.stipend, DEFAULT_CURRENCY_SYMBOL, { maximumFractionDigits: 2 }) : '',
    stipendInWords: trainee.stipend ? amountInWords(trainee.stipend) : '',
    ...organisationValues(organisation),
    ...overrides,
  };
}

/**
 * "12 weeks", "6 months" — the span a person would say out loud.
 *
 * Returns '' rather than a guess when either end is missing, so the placeholder
 * goes unresolved and the issue is refused, rather than an offer letter going
 * out promising a duration nobody stated.
 */
function describeDuration(startKey, endKey) {
  if (!startKey || !endKey) return '';
  const days = daysBetweenInclusive(startKey, endKey);
  if (!Number.isFinite(days) || days <= 0) return '';
  if (days < 45) return `${Math.round(days / 7)} week${Math.round(days / 7) === 1 ? '' : 's'}`;
  const months = Math.round(days / 30);
  return `${months} month${months === 1 ? '' : 's'}`;
}

/**
 * Loads the subject named in the request, whichever kind it is.
 *
 * Returns the record, its display name, and the placeholder values — so no
 * caller has to remember which loader goes with which vocabulary.
 */
function assertSubjectPermitted(template, subjectType) {
  const allowed = subjectTypesFor(template.type);
  if (allowed.includes(subjectType)) return;
  throw ApiError.unprocessable(
    `A "${template.type}" document cannot be issued to ${/^[aeiou]/i.test(subjectType) ? 'an' : 'a'} ${subjectType.toLowerCase()}. `
    + `It may be issued to: ${allowed.join(', ')}.`
  );
}

/**
 * Refuses a validity date on a document that does not lapse.
 *
 * Ignoring it instead would be worse in a specific way: `Expired` is DERIVED
 * from `validUntil`, so a stray date on a completion certificate does not sit
 * inert — it makes a record of something that happened start reporting itself
 * as expired on a date nobody chose deliberately.
 */
function assertValidUntilPermitted(template, validUntil) {
  if (!validUntil) return;
  if (template.type === 'Internship Offer') return;
  throw ApiError.unprocessable(
    `A "${template.type}" document does not expire, so it cannot be given a validity date. `
    + 'Only an Internship Offer lapses.'
  );
}

async function loadSubject(subjectType, subjectId, organisation, overrides) {
  if (subjectType === 'Trainee') {
    const trainee = await Trainee.findById(subjectId)
      .populate('department', 'name')
      .populate('batch', 'name')
      .lean();
    if (!trainee) throw ApiError.notFound('That trainee could not be found.');
    return {
      record: trainee,
      name: trainee.fullName,
      values: buildTraineeValues(trainee, organisation, overrides),
      employeeRef: null,
      /* Bounded to what the public page may show. See the model. */
      publicRecord: {
        name: trainee.fullName,
        programme: trainee.track || '',
        duration: describeDuration(trainee.joinDate, trainee.endDate),
        organisation: organisation.companyName || '',
      },
    };
  }

  const employee = await Employee.findById(subjectId).populate('department', 'name').lean();
  if (!employee) throw ApiError.notFound('That employee could not be found.');
  const employeeName = `${employee.firstName} ${employee.lastName}`;
  return {
    record: employee,
    name: employeeName,
    values: buildEmployeeValues(employee, organisation, overrides),
    employeeRef: employee._id,
    /*
     * No `duration` for an employee: it is an internship-shaped field and
     * inventing a value from joinDate to exitDate would make a certificate
     * verify a claim nobody made. Empty, and the page omits the row.
     */
    publicRecord: {
      name: employeeName,
      programme: employee.designation || '',
      duration: '',
      organisation: organisation.companyName || '',
    },
  };
}

/**
 * The next human-readable certificate number, from the shared atomic counter.
 *
 * This was `countDocuments(...) + 1`, which is read-then-write with no lock:
 * two concurrent issues compute the same number, and `certificateNumber` is
 * uniquely indexed, so the second one fails with a duplicate-key error the
 * caller sees as a 500. The same defect in employee codes was fixed by
 * migration 003 and the `Counter` model; this reuses that mechanism rather than
 * introducing a second one — two counters with different implementations is how
 * one of them drifts.
 *
 * One counter per year, so numbering restarts each January as before.
 */
async function nextCertificateNumber(now = new Date()) {
  /*
   * The year in the APP ZONE, not the server's. `now.getFullYear()` on a UTC
   * container would keep issuing CERT-2026-xxxxx for the first five and a half
   * hours of 1 January 2027 — a certificate number that names the wrong year,
   * on a document that is issued to a person and kept.
   */
  const year = Number(instantToDateKey(now).slice(0, 4));
  const prefix = `CERT-${year}`;

  const counter = await Counter.findOneAndUpdate(
    { prefix },
    { $inc: { seq: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );

  if (counter.seq > 1) return `${prefix}-${String(counter.seq).padStart(5, '0')}`;

  /*
   * Counter just created. Seed it from the numeric maximum so an installation
   * that has not run migration 007 does not restart numbering at 1 and collide
   * with certificates already issued. Compares numerically, so it is correct
   * past the 99999 boundary where a lexicographic sort would not be.
   */
  const existing = await CertificateLog.find({ certificateNumber: new RegExp(`^${prefix}-\\d+$`) })
    .select('certificateNumber')
    .lean();
  const highest = existing.reduce((max, row) => {
    const n = Number.parseInt(String(row.certificateNumber).split('-')[2], 10);
    return Number.isFinite(n) && n > max ? n : max;
  }, 0);

  const seeded = await Counter.findOneAndUpdate(
    { prefix },
    { $max: { seq: highest + 1 } },
    { new: true }
  );
  return `${prefix}-${String(seeded.seq).padStart(5, '0')}`;
}

/**
 * Effective status for a `lean()` document.
 *
 * The model has an `effectiveStatus()` method, but `lean()` returns plain
 * objects with no methods — reading `doc.status` directly on a lean row is
 * exactly how a lapsed offer letter would keep reporting "Valid". Same rule,
 * applied to the plain shape.
 */
function derivedStatus(doc, today = new Date()) {
  if (!doc) return '';
  if (doc.status !== 'Valid') return doc.status;
  if (!doc.validUntil) return 'Valid';
  return doc.validUntil < today.toISOString().split('T')[0] ? 'Expired' : 'Valid';
}

/**
 * The unguessable identifier the QR code carries.
 *
 * 16 random bytes, base64url — 128 bits, so it cannot be enumerated or
 * brute-forced. Never derived from the certificate number, the subject or the
 * date: anything derivable from visible data is guessable from visible data.
 *
 * (This docstring was sitting above `derivedStatus`, describing a function two
 * definitions away. A comment attached to the wrong thing is worse than none:
 * the next reader trusts it.)
 */
/*
 * Organisation-wide certificate access is the issuing capability (HR), the same
 * pair `canIssue` gates on. `employees.view` is the directory and is held by
 * every employee, so it must not open other people's certificates.
 */
const ORG_WIDE_CERTIFICATE_PERMISSIONS = [PERMISSIONS.EMPLOYEES_EDIT, PERMISSIONS.EMPLOYEES_CREATE];

async function canViewAllCertificates(user) {
  for (const permission of ORG_WIDE_CERTIFICATE_PERMISSIONS) {
    if (await userHasPermission(user, permission)) return true;
  }
  return false;
}

/** Fails closed unless the caller is HR or the certificate's employee subject. */
async function assertCertificateVisible(user, doc) {
  if (await canViewAllCertificates(user)) return;
  const ownEmployeeId = user.employeeId ? String(user.employeeId) : null;
  const subjectEmployeeId = doc.employee?._id ?? doc.employee;
  if (!ownEmployeeId || !subjectEmployeeId || ownEmployeeId !== String(subjectEmployeeId)) {
    throw ApiError.forbidden('You may only view certificates issued to you.');
  }
}

function newVerificationToken() {
  return crypto.randomBytes(16).toString('base64url');
}

const controller = {
  listTemplates: asyncHandler(async (_req, res) => {
    const docs = await CertificateTemplate.find().sort({ name: 1 }).lean();
    const counts = await CertificateLog.aggregate([
      { $match: { template: { $ne: null } } },
      { $group: { _id: '$template', count: { $sum: 1 } } },
    ]);
    const issuedByTemplate = counts.reduce((acc, row) => ({ ...acc, [String(row._id)]: row.count }), {});

    return sendSuccess(res, {
      message: 'Certificate templates retrieved.',
      data: docs.map((doc) => ({
        ...doc,
        id: String(doc._id),
        _id: undefined,
        __v: undefined,
        issuedCount: issuedByTemplate[String(doc._id)] ?? 0,
      })),
    });
  }),

  createTemplate: asyncHandler(async (req, res) => {
    const taken = await CertificateTemplate.findOne({ name: req.body.name });
    if (taken) throw ApiError.conflict(`A template named "${req.body.name}" already exists.`);

    const created = await CertificateTemplate.create({ ...req.body, createdByName: req.user.name });

    await audit.record(req, {
      action: 'certificate.template_create',
      module: 'Certificates',
      page: '/certificates/templates',
      entityType: 'CertificateTemplate',
      entityId: String(created._id),
      description: `Created the "${created.name}" ${created.type} certificate template.`,
    });

    return sendCreated(res, created.toJSON(), 'Certificate template created successfully.');
  }),

  updateTemplate: asyncHandler(async (req, res) => {
    const before = await CertificateTemplate.findById(req.params.id).lean();
    if (!before) throw ApiError.notFound('That certificate template could not be found.');

    const template = await CertificateTemplate.findByIdAndUpdate(
      req.params.id,
      { $set: req.body },
      { new: true, runValidators: true }
    );
    if (!template) throw ApiError.notFound('That certificate template could not be found.');

    /*
     * The three template handlers had no audit rows at all, which is the wrong
     * way round: `certificate.issue` was logged, and the thing that DECIDES
     * WHAT AN ISSUED CERTIFICATE SAYS was not. Editing `body` changes the
     * wording of every certificate issued from then on, and the issued-log
     * rows carry only the rendered output, so without this there is no record
     * that the template the earlier ones were rendered from has since changed.
     *
     * `body` is diffed by name only in practice — the diff records that it
     * changed and the full before/after text is not what an auditor reads from
     * a log row. The template documents themselves are the place to read
     * wording.
     */
    await audit.record(req, {
      action: 'certificate.template_update',
      module: 'Certificates',
      page: '/certificates/templates',
      entityType: 'CertificateTemplate',
      entityId: String(template._id),
      description: `Updated the "${template.name}" certificate template.`,
      severity: 'warning',
      changes: audit.diff(before, template.toObject(), Object.keys(req.body)),
    });

    return sendSuccess(res, { message: 'Certificate template updated.', data: template.toJSON() });
  }),

  deleteTemplate: asyncHandler(async (req, res) => {
    const template = await CertificateTemplate.findById(req.params.id);
    if (!template) throw ApiError.notFound('That certificate template could not be found.');

    const issued = await CertificateLog.countDocuments({ template: template._id });
    if (issued > 0) {
      throw ApiError.conflict(
        `"${template.name}" has been used for ${issued} issued certificate(s) and cannot be deleted. Deactivate it instead.`
      );
    }

    await CertificateTemplate.deleteOne({ _id: req.params.id });

    await audit.record(req, {
      action: 'certificate.template_delete',
      module: 'Certificates',
      page: '/certificates/templates',
      entityType: 'CertificateTemplate',
      entityId: req.params.id,
      // A template is only deletable when nothing was issued from it, so the
      // row can state that without qualification.
      description: `Deleted the unused "${template.name}" ${template.type} certificate template.`,
      severity: 'warning',
    });

    return sendSuccess(res, { message: 'Certificate template deleted.', data: { id: req.params.id } });
  }),

  /** Preview renders without writing anything, so drafts can be checked safely. */
  preview: asyncHandler(async (req, res) => {
    const [template, settings] = await Promise.all([
      CertificateTemplate.findById(req.body.templateId).lean(),
      getSettings(),
    ]);
    if (!template) throw ApiError.notFound('That certificate template could not be found.');

    assertSubjectPermitted(template, req.body.subjectType);
    const subject = await loadSubject(
      req.body.subjectType, req.body.subjectId, settings.organization, req.body.overrides
    );
    const { rendered, unresolved } = renderTemplate(template.body, subject.values);

    return sendSuccess(res, {
      message: unresolved.length
        ? `Preview generated, but ${unresolved.length} placeholder(s) could not be filled automatically.`
        : 'Preview generated.',
      data: { rendered, unresolved, availableVariables: Object.keys(subject.values) },
    });
  }),

  issue: asyncHandler(async (req, res) => {
    const [template, settings] = await Promise.all([
      CertificateTemplate.findById(req.body.templateId).lean(),
      getSettings(),
    ]);

    if (!template) throw ApiError.notFound('That certificate template could not be found.');
    if (!template.isActive) throw ApiError.badRequest(`"${template.name}" is inactive and cannot be issued.`);

    assertSubjectPermitted(template, req.body.subjectType);
    assertValidUntilPermitted(template, req.body.validUntil);

    const subject = await loadSubject(
      req.body.subjectType, req.body.subjectId, settings.organization, req.body.overrides
    );
    const { rendered, unresolved } = renderTemplate(template.body, subject.values);

    // A certificate is an external-facing document; refusing to issue one with
    // visible {{placeholders}} is safer than producing a defective record.
    if (unresolved.length) {
      throw ApiError.unprocessable(
        'This certificate cannot be issued because some placeholders have no value.',
        unresolved.map((key) => ({ field: key, message: `No value is available for "${key}". Supply it as an override.` }))
      );
    }

    const certificateNumber = await nextCertificateNumber();

    const created = await CertificateLog.create({
      certificateNumber,
      verificationToken: newVerificationToken(),
      template: template._id,
      templateName: template.name,
      subjectType: req.body.subjectType,
      subjectId: subject.record._id,
      subjectName: subject.name,
      /* Populated only for an employee. A trainee is not an Employee document
       * and writing its id here would make `populate('employee')` return null
       * on a field that says it has a value. */
      employee: subject.employeeRef,
      type: template.type,
      issuedByName: req.user.name,
      renderedBody: rendered,
      validUntil: req.body.validUntil ?? '',
      publicRecord: subject.publicRecord,
    });

    await audit.record(req, {
      action: 'certificate.issue',
      module: 'Certificates',
      entityType: 'CertificateLog',
      entityId: String(created._id),
      description: `Issued ${template.type} certificate ${certificateNumber} to ${req.body.subjectType.toLowerCase()} ${subject.name}.`,
      severity: 'warning',
    });

    return sendCreated(
      res,
      { ...created.toJSON(), subjectName: subject.name },
      `Certificate ${certificateNumber} issued successfully.`
    );
  }),

  listIssued: asyncHandler(async (req, res) => {
    const { page, limit, skip } = getPaginationParams(req.query, { defaultLimit: 50 });

    const filter = {};
    if (req.query.employeeId) filter.employee = req.query.employeeId;
    if (req.query.subjectType) filter.subjectType = req.query.subjectType;
    if (req.query.subjectId) filter.subjectId = req.query.subjectId;
    if (req.query.type) filter.type = req.query.type;

    /*
     * `Expired` is derived, so it cannot be a database filter on `status`.
     * Asking for it means "Valid rows whose validUntil has passed"; asking for
     * Valid must EXCLUDE those, or a lapsed offer letter appears under both.
     */
    const today = new Date().toISOString().split('T')[0];
    if (req.query.status === 'Expired') {
      filter.status = 'Valid';
      filter.validUntil = { $ne: '', $lt: today };
    } else if (req.query.status === 'Valid') {
      filter.status = 'Valid';
      filter.$or = [{ validUntil: '' }, { validUntil: { $gte: today } }];
    } else if (req.query.status) {
      filter.status = req.query.status;
    }

    // Without HR-level access, a caller only sees certificates about themselves.
    if (!(await canViewAllCertificates(req.user))) {
      if (!req.user.employeeId) {
        return sendPaginated(res, { data: [], meta: buildPaginationMeta({ page, limit, totalItems: 0 }), message: 'No certificates found.' });
      }
      filter.employee = req.user.employeeId;
    }

    const search = buildSearchFilter(req.query.search, ['certificateNumber', 'templateName', 'issuedByName']);
    const finalFilter = search ? { $and: [filter, search] } : filter;

    const [docs, totalItems] = await Promise.all([
      CertificateLog.find(finalFilter)
        .populate('employee', 'firstName lastName employeeCode avatarKey designation')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      CertificateLog.countDocuments(finalFilter),
    ]);

    return sendPaginated(res, {
      /*
       * FIELDS NAMED, NOT SPREAD.
       *
       * `...doc` sent `renderedBody` — the full text of every certificate — on
       * every row of a two-hundred-row list, along with `verificationToken`,
       * `publicRecord` and `documentKey`. None of it is rendered by the table.
       * Naming the fields also means the next field added to the model is not
       * published to this list by default, which is the same rule the public
       * verification route follows for the same reason.
       *
       * The token in particular: staff legitimately need it to print a QR code,
       * and that is a single-record read, not a list.
       */
      data: docs.map((doc) => ({
        id: String(doc._id),
        certificateNumber: doc.certificateNumber,
        subjectType: doc.subjectType,
        subjectId: doc.subjectId ? String(doc.subjectId) : '',
        /*
         * `subjectName` is frozen on the record at issue time and is the name
         * on the document. The employee join is a live read and disagrees with
         * it after a rename — which is the whole reason the name is frozen. It
         * is also the only name a trainee row has.
         */
        subjectName: doc.subjectName || (doc.employee ? `${doc.employee.firstName} ${doc.employee.lastName}` : ''),
        employeeId: doc.employee ? String(doc.employee._id) : null,
        employeeCode: doc.employee?.employeeCode ?? '',
        templateName: doc.templateName,
        type: doc.type,
        issuedDate: doc.issuedDate,
        issuedByName: doc.issuedByName,
        status: doc.status,
        /** Derived, never stored — see the model. */
        effectiveStatus: derivedStatus(doc),
        validUntil: doc.validUntil,
        revokedReason: doc.revokedReason,
        /* A flag, not the key. The key is only useful with a signed URL, and
         * that is a separate permission-checked call. */
        documentKey: doc.documentKey ? true : '',
        createdAt: doc.createdAt,
      })),
      meta: buildPaginationMeta({ page, limit, totalItems }),
      message: 'Issued certificates retrieved.',
    });
  }),

  getIssued: asyncHandler(async (req, res) => {
    const doc = await CertificateLog.findById(req.params.id)
      .populate('employee', 'firstName lastName employeeCode')
      .lean();
    if (!doc) throw ApiError.notFound('That certificate could not be found.');

    /*
     * ─────────────────────────────────────────────────────────────────────
     * THIS GATE OPENED THE MOMENT TRAINEE CERTIFICATES BECAME POSSIBLE.
     *
     * It read:
     *
     *     if (!canViewAll && String(doc.employee?._id) !== String(req.user.employeeId))
     *
     * `String(undefined)` is the string "undefined". A trainee certificate has
     * `employee: null`, and a user account with no linked employee record has
     * `employeeId: null` — so both sides rendered as "undefined", the comparison
     * found them EQUAL, and the gate let the request through. Any authenticated
     * user without an employee record could read any trainee certificate in
     * full, including its rendered body and its verification token.
     *
     * It could not fire before this change, because `employee` was
     * `required: true` and every certificate had one. Making the subject
     * polymorphic activated it. That is the shape worth remembering: the defect
     * was already written, and a change elsewhere supplied the missing null.
     *
     * Now: a caller without the org-wide permission may see a certificate only
     * when it is about an employee AND that employee is them. Both sides must
     * be present. Fails closed.
     * ─────────────────────────────────────────────────────────────────────
     */
    await assertCertificateVisible(req.user, doc);

    return sendSuccess(res, {
      message: 'Certificate retrieved.',
      data: {
        ...doc,
        id: String(doc._id),
        _id: undefined,
        __v: undefined,
        subjectName: doc.subjectName || (doc.employee ? `${doc.employee.firstName} ${doc.employee.lastName}` : ''),
        employeeCode: doc.employee?.employeeCode ?? '',
        /* Spread is acceptable here and not on the list: this is one record,
         * fetched deliberately, by a caller who has passed the ownership gate
         * above — and `renderedBody` and `verificationToken` are precisely what
         * a single-certificate view is for. */
        effectiveStatus: derivedStatus(doc),
      },
    });
  }),

  /**
   * Certificates are never deleted — revoking preserves the record and the
   * reason, which is what an audit of issued documents actually needs.
   */
  setStatus: asyncHandler(async (req, res) => {
    const certificate = await CertificateLog.findById(req.params.id);
    if (!certificate) throw ApiError.notFound('That certificate could not be found.');

    /*
     * Captured BEFORE the write. The revoke handler this replaces recorded
     * `changes: { status: { from: 'Active', to: 'Revoked' } }` — and 'Active'
     * is not one of CERTIFICATE_STATUSES and never was, so every revocation row
     * in the trail described a transition out of a state the system cannot be
     * in. A fabricated value in an append-only record is not cosmetic: it is
     * the one kind of row nobody can go back and correct.
     */
    const previousStatus = certificate.status;
    const nextStatus = req.body.status;

    if (previousStatus === nextStatus) {
      throw ApiError.conflict(`This certificate is already ${nextStatus.toLowerCase()}.`);
    }

    certificate.status = nextStatus;
    /*
     * The reason belongs to the CURRENT state. Leaving a stale revocation
     * reason on a reinstated certificate would have the record say it is valid
     * and, underneath, still say why it was withdrawn.
     */
    certificate.revokedReason = nextStatus === 'Valid' ? '' : req.body.reason;
    await certificate.save();

    await audit.record(req, {
      action: 'certificate.status_change',
      module: 'Certificates',
      entityType: 'CertificateLog',
      entityId: String(certificate._id),
      description: `Certificate ${certificate.certificateNumber}: ${previousStatus} to ${nextStatus}. Reason: ${req.body.reason}`,
      /*
       * Reinstatement is recorded at the same severity as withdrawal. Both
       * change what a stranger scanning the QR code is told about a person's
       * credential, and only one of them being prominent in the trail is how
       * the quieter one goes unnoticed.
       */
      severity: 'critical',
      changes: { status: { from: previousStatus, to: nextStatus } },
    });

    return sendSuccess(res, {
      message: `Certificate marked ${nextStatus.toLowerCase()}.`,
      data: certificate.toJSON(),
    });
  }),

  /**
   * Attaches the SIGNED COUNTERPART of an issued document.
   *
   * ─────────────────────────────────────────────────────────────────────────
   * WHY THIS IS AN ATTACHMENT AND NOT AN ALTERNATIVE WAY TO ISSUE.
   *
   * The brief says offer letters may be "generated from the trainee record, or
   * uploaded". Only the first of those can exist, and the brief says why
   * itself: the PDF is a convenience rendering, not the authoritative artefact
   * — the source of truth is `renderedBody`, frozen at issue time, which is
   * what the verification page serves.
   *
   * A certificate whose only content is an uploaded file has nothing frozen and
   * nothing to serve. Its verification page would have to either show nothing
   * or hand out the file, and a file is exactly what the QR code points AWAY
   * from, because a file can be edited and carries no authority. So the record
   * is always issued from a template, and the upload is the counterpart that
   * came back with a signature on it.
   *
   * The accepted type is PDF, derived from the magic-byte table filtered by
   * kind — the same mechanism that stopped the photograph endpoint accepting a
   * PDF, pointed the other way. An offer letter accepting a PNG would fail
   * identically: the bytes are real, the object stores, and what comes back is
   * not a document anyone can sign.
   * ─────────────────────────────────────────────────────────────────────────
   */
  attachDocument: asyncHandler(async (req, res) => {
    const certificate = await CertificateLog.findById(req.params.id);
    if (!certificate) throw ApiError.notFound('That certificate could not be found.');
    if (certificate.status !== 'Valid') {
      throw ApiError.conflict(
        `This certificate is ${certificate.status.toLowerCase()}. A signed copy cannot be attached to it.`
      );
    }

    if (!Buffer.isBuffer(req.body)) {
      throw ApiError.unprocessable(
        'A signed copy must be sent as raw bytes with one of these content types: '
        + `${storage.acceptedContentTypesFor('INTERNSHIP_OFFER').join(', ')}. `
        + `This request declared "${req.headers['content-type'] || '(nothing)'}".`
      );
    }

    const kind = certificate.type === 'Internship Offer' ? 'INTERNSHIP_OFFER' : 'INTERNSHIP_CERTIFICATE';
    const { key, bytes } = await storage.storeObject({
      kind,
      body: req.body,
      declaredContentType: req.headers['content-type'] ?? '',
    });

    const previousKey = certificate.documentKey;
    certificate.documentKey = key;
    await certificate.save();

    /* Repoint first, delete after — see the note on the photograph upload. An
     * orphan costs storage; a broken reference costs the document. */
    if (previousKey && previousKey !== key) {
      try { await storage.deleteObject(previousKey); } catch { /* the upload succeeded */ }
    }

    await audit.record(req, {
      action: 'certificate.document_attach',
      module: 'Certificates',
      entityType: 'CertificateLog',
      entityId: String(certificate._id),
      description: `Attached a signed copy to ${certificate.certificateNumber} (${(bytes / 1024).toFixed(0)} KB).`,
      severity: 'warning',
      /* The key is a reference, not content. The file itself is never in a row. */
      changes: { documentKey: { from: previousKey || '(none)', to: key } },
    });

    return sendSuccess(res, { message: 'Signed copy attached.', data: { hasDocument: true } });
  }),

  getDocumentUrl: asyncHandler(async (req, res) => {
    const doc = await CertificateLog.findById(req.params.id).select('_id documentKey certificateNumber employee').lean();
    if (!doc) throw ApiError.notFound('That certificate could not be found.');
    await assertCertificateVisible(req.user, doc);
    if (!doc.documentKey) throw ApiError.notFound('No signed copy has been attached to this certificate.');

    const url = await storage.createDownloadUrl(doc.documentKey, { filename: `${doc.certificateNumber}.pdf` });

    /* The body carries a credential. A shared proxy caching this response would
     * hand one caller's signed URL to the next. */
    res.setHeader('Cache-Control', 'private, no-store');
    return sendSuccess(res, {
      message: 'Signed copy URL issued.',
      data: { url, expiresInSeconds: env.storage.downloadUrlTtlSeconds },
    });
  }),
};

/**
 * The body parser for a signed copy.
 *
 * Types derived from the kind, not from the whole signature table. See the note
 * on `attachDocument`, and the identical parser on the photograph route.
 */
const documentBodyParser = express.raw({
  type: storage.acceptedContentTypesFor('INTERNSHIP_OFFER'),
  limit: storage.sizeLimitFor('INTERNSHIP_OFFER'),
});

const router = Router();
const canIssue = requireAnyPermission(PERMISSIONS.EMPLOYEES_EDIT, PERMISSIONS.EMPLOYEES_CREATE);

router.get('/templates', requirePermissions(PERMISSIONS.EMPLOYEES_VIEW), controller.listTemplates);
router.post('/templates', canIssue, validate(templateSchema), controller.createTemplate);
router.patch('/templates/:id', canIssue, validate(updateTemplateSchema), controller.updateTemplate);
router.delete('/templates/:id', requirePermissions(PERMISSIONS.EMPLOYEES_DELETE), validate(idParamSchema), controller.deleteTemplate);

router.post('/preview', canIssue, validate(issueSchema), controller.preview);
router.post('/issue', canIssue, validate(issueSchema), controller.issue);

router.get('/', validate(listSchema), controller.listIssued);
router.get('/:id', validate(idParamSchema), controller.getIssued);
router.post('/:id/status', canIssue, validate(statusSchema), controller.setStatus);

router.post('/:id/document', canIssue, validate(idParamSchema), documentBodyParser, controller.attachDocument);
router.get('/:id/document-url', requirePermissions(PERMISSIONS.EMPLOYEES_VIEW), validate(idParamSchema), controller.getDocumentUrl);

export default router;
