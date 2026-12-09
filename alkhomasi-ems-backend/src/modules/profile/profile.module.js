import { z } from 'zod';
import { Router } from 'express';
import { Employee } from '../../models/employee.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/ApiResponse.js';
import { validate } from '../../middleware/validate.middleware.js';
import * as employeeService from '../employees/employee.service.js';
import * as audit from '../audit/audit.service.js';
import { normaliseIndianPhone, isIndianMobile } from '../../utils/indianIdentifiers.js';
import * as avatarController from '../employees/avatar.controller.js';
import * as documents from '../employees/employeeDocument.service.js';
import { MAX_EMPLOYEE_DOCUMENTS } from '../employees/employeeDocument.service.js';

/*
 * Self-service edits reached the record through `Object.assign` with only a
 * `max(40)` length check, so the Indian mobile rule enforced on the HR-side
 * employee endpoints could be bypassed entirely from the profile page.
 */
// Normalise first, then validate — see the note in employee.validation.js.
const indianPhone = z
  .string()
  .trim()
  .transform(normaliseIndianPhone)
  .refine(isIndianMobile, 'Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9.')
  .or(z.literal(''));

/**
 * Self-service profile endpoints.
 *
 * The editable field list is deliberately narrow: an employee may maintain
 * their own contact details, but salary, status, department, designation and
 * manager are all off-limits here. Those are HR-controlled and only reachable
 * through the permission-gated employee endpoints.
 */
const updateProfileSchema = {
  body: z.object({
    phone: indianPhone.optional(),
    address: z.string().max(400).optional(),
    location: z.string().max(200).optional(),
    dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
    gender: z.enum(['Male', 'Female', 'Other']).optional(),
    maritalStatus: z.string().max(40).optional(),
    bloodGroup: z.string().max(10).optional(),
    nationality: z.string().max(80).optional(),
    skills: z.array(z.string().max(60)).max(50).optional(),
    emergencyContact: z.object({
      name: z.string().max(120).optional(),
      relationship: z.string().max(60).optional(),
      phone: indianPhone.optional(),
      alternatePhone: indianPhone.optional(),
      address: z.string().max(300).optional(),
    }).optional(),
  }).refine((d) => Object.keys(d).length > 0, { message: 'Supply at least one field to update.' }),
};

/** The most documents one employee record may hold. */
export const MAX_PROFILE_DOCUMENTS = MAX_EMPLOYEE_DOCUMENTS;

/*
 * ─────────────────────────────────────────────────────────────────────────
 * THE AVATAR SCHEMA THAT WAS HERE ACCEPTED ANY STRING UP TO 2 MB.
 *
 * Three things arrived through it, all of them stored verbatim on the Employee
 * document AND mirrored onto the User document, and all three were wrong:
 *
 *   1. `blob:http://localhost:5173/<uuid>` — the "Upload Local Image" control
 *      in `AvatarUploadModal.tsx` called `URL.createObjectURL(file)` and sent
 *      the resulting handle. A blob URL is scoped to the document that created
 *      it. **The bytes were never uploaded anywhere.** The value is dead the
 *      moment the tab closes, in every other browser, and for every other
 *      viewer — and it was persisted as if it were a photograph. The local
 *      variable was literally named `fakeObjectUrl`.
 *
 *   2. An arbitrary remote URL, typed into "Option 2: Image URL". Every viewer
 *      of the directory then fetched it. Any employee could point their avatar
 *      at a server they control and collect the IP address, user agent and
 *      timing of every HR user who opened the employee list — from inside the
 *      application, with no warning, and it would look like a feature.
 *
 *   3. A ~500-byte `data:image/svg+xml` initials tile from `generatedAvatar()`,
 *      seeded by the letters A–H rather than the person's name, so picking a
 *      preset stored a tile bearing someone else's initial. This one is not
 *      dangerous, only pointless: the client already generates exactly this
 *      from the name when no photograph exists, so storing it put a derived
 *      value in the database and then carried it on every list query.
 *
 * Bytes, or nothing. The route now takes the same raw image body, the same
 * magic-byte identification, the same size cap and the same audit row as the
 * HR-side upload — one implementation, in avatar.controller.js.
 * ─────────────────────────────────────────────────────────────────────────
 */

function requireLinkedEmployee(req) {
  if (!req.user.employeeId) {
    throw ApiError.badRequest('Your user account is not linked to an employee record. Please contact HR.');
  }
  return req.user.employeeId;
}

const controller = {
  /*
   * DELIBERATELY NOT logged as a sensitive read, unlike the employee-directory
   * detail endpoint and the payslip.
   *
   * This is the self-service landing read: it returns the caller's own record
   * and is fetched on every visit to their own profile. "Did this person look
   * at their own profile" is not a question the trail exists to answer, and at
   * a few hundred employees it would add tens of thousands of `info` rows a
   * day that no auditor will ever filter for — burying the rows that say
   * someone looked at somebody ELSE'S salary, which is the question.
   *
   * The reads that ARE logged own-record are the ones with a dispute value: a
   * payslip and a salary structure, where "I was never shown that" is a claim
   * somebody may later make.
   */
  get: asyncHandler(async (req, res) => {
    const employeeId = requireLinkedEmployee(req);
    // Own record: compensation details are always visible to the owner.
    const employee = await employeeService.getById(employeeId, { includeSensitive: true });
    return sendSuccess(res, {
      message: 'Profile retrieved.',
      data: { ...employee, account: { id: req.user.id, email: req.user.email, role: req.user.role } },
    });
  }),

  update: asyncHandler(async (req, res) => {
    const employeeId = requireLinkedEmployee(req);
    const employee = await Employee.findById(employeeId);
    if (!employee) throw ApiError.notFound('Your employee record could not be found.');

    const before = employee.toObject();
    Object.assign(employee, req.body);
    await employee.save();

    /*
     * `req.body` here is the zod-parsed output, which strips unknown keys, so
     * the field list is bounded by `updateProfileSchema` — twelve contact and
     * personal fields, none of them salary, bank or statutory. That is why
     * `Object.assign(employee, req.body)` is not the mass assignment it looks
     * like, and why the description can safely name the fields.
     */
    const changes = audit.diff(before, employee.toObject(), Object.keys(req.body));

    await audit.record(req, {
      action: 'profile.update',
      module: 'Profile',
      entityType: 'Employee',
      entityId: String(employeeId),
      description: changes
        ? `Updated own profile fields: ${Object.keys(changes).join(', ')}.`
        : 'Submitted a profile update with no effective change.',
      changes,
    });

    const updated = await employeeService.getById(employeeId, { includeSensitive: true });
    return sendSuccess(res, { message: 'Your profile has been updated.', data: updated });
  }),

  updateAvatar: asyncHandler(async (req, res) => {
    const employeeId = requireLinkedEmployee(req);
    const employee = await Employee.findById(employeeId)
      .select('_id avatarKey employeeCode firstName lastName');
    if (!employee) throw ApiError.notFound('Your employee record could not be found.');

    await avatarController.storePhotograph(req, employee);

    /*
     * Nothing is mirrored onto the User record any more. It carried a copy of
     * the avatar string so the header could render without loading the employee
     * record; the path is gone from `user.model.js` entirely, and writing to it
     * here would be silently dropped by `strict: true` — which is precisely how
     * four intended writes have already disappeared in this codebase. The
     * photograph has one home.
     */
    return sendSuccess(res, { message: 'Profile photo updated.', data: { hasPhoto: true } });
  }),

  getAvatarUrl: asyncHandler(async (req, res) => {
    const employeeId = requireLinkedEmployee(req);
    const employee = await Employee.findById(employeeId).select('_id avatarKey');
    if (!employee) throw ApiError.notFound('Your employee record could not be found.');
    /*
     * Deliberately NOT reached through `/employees/:id/avatar-url`, which is
     * gated on `employees.view`. Seeing your own photograph is not a directory
     * permission, and most employees do not hold that one.
     */
    return avatarController.issuePhotographUrl(res, employee);
  }),

  /*
   * Own documents. Uploads are real files (raw body, metadata in headers);
   * the old JSON create of a name-only reference is gone. Legacy reference
   * records stay listable and removable, and report `hasFile: false`.
   */
  listDocuments: asyncHandler(async (req, res) => {
    const employeeId = requireLinkedEmployee(req);
    const data = await documents.listDocuments(employeeId);
    return sendSuccess(res, { message: 'Documents retrieved.', data });
  }),

  uploadDocument: asyncHandler(async (req, res) => {
    const employeeId = requireLinkedEmployee(req);
    const { document, documents: list } = await documents.uploadDocument(req, employeeId, { ownRecord: true });
    return sendSuccess(res, { statusCode: 201, message: 'Document uploaded.', data: { document, documents: list } });
  }),

  downloadDocument: asyncHandler(async (req, res) => {
    const employeeId = requireLinkedEmployee(req);
    const data = await documents.issueDownload(req, employeeId, req.params.documentId, { ownRecord: true });
    // The body carries a credential; never cached.
    res.setHeader('Cache-Control', 'private, no-store');
    return sendSuccess(res, { message: 'Download URL issued.', data });
  }),

  removeDocument: asyncHandler(async (req, res) => {
    const employeeId = requireLinkedEmployee(req);
    const data = await documents.removeDocument(req, employeeId, req.params.documentId, { ownRecord: true });
    return sendSuccess(res, { message: 'Document removed.', data });
  }),

  timeline: asyncHandler(async (req, res) => {
    const employeeId = requireLinkedEmployee(req);
    const employee = await Employee.findById(employeeId).select('timeline').lean();
    return sendSuccess(res, { message: 'Timeline retrieved.', data: employee?.timeline ?? [] });
  }),
};

const router = Router();

router.get('/', controller.get);
router.patch('/', validate(updateProfileSchema), controller.update);
router.get('/avatar-url', controller.getAvatarUrl);
router.put('/avatar', avatarController.avatarBodyParser, controller.updateAvatar);
router.get('/documents', controller.listDocuments);
router.post('/documents', documents.documentBodyParser, controller.uploadDocument);
router.get('/documents/:documentId/download', controller.downloadDocument);
router.delete('/documents/:documentId', controller.removeDocument);
router.get('/timeline', controller.timeline);

export default router;
