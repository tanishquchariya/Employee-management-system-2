import express from 'express';
import { Employee } from '../../models/employee.model.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import { sendSuccess } from '../../utils/ApiResponse.js';
import * as storage from '../../services/objectStorage.service.js';
import * as audit from '../audit/audit.service.js';
import { env } from '../../config/env.js';

/**
 * Employee photographs: upload through the API, read through a redirect.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHAT THIS REPLACES
 *
 * Nothing. There was no avatar upload at all. The control in
 * `EmployeeProfileDrawer.tsx` read the chosen file with `FileReader`, discarded
 * the result, and raised a toast reading **"Photo Uploaded (Placeholder)"** —
 * telling the user their photo had been uploaded when no request was ever made.
 * The same class as the "Verify Signatures" action removed in Phase 3: a
 * control that reports a success it did not perform.
 * ─────────────────────────────────────────────────────────────────────────
 */

/**
 * The body parser for an avatar upload.
 *
 * `express.raw`, not a multipart parser. One file per request, the bytes
 * arriving as a Buffer, with the size cap enforced by the parser itself before
 * the body is fully read — so an oversized upload is refused at the connection
 * rather than after it has been buffered. No new dependency, no temp file, and
 * no client-supplied filename anywhere in the path.
 *
 * The accepted types here are DERIVED from the signature table, filtered to the
 * ones this KIND accepts. Listing them again would be a second allowlist, and a
 * type accepted by the parser but not identifiable by the signatures would be
 * refused later with a confusing message — or, if the two ever drifted the other
 * way, accepted on the client's word.
 *
 * The filter matters here specifically: the first version of this used every
 * identifiable type, so this endpoint accepted a PDF as somebody's photograph.
 */
/** A page of a list, not an arbitrary set. See `getAvatarUrls`. */
export const AVATAR_URL_BATCH_LIMIT = 100;

export const avatarBodyParser = express.raw({
  type: storage.acceptedContentTypesFor('EMPLOYEE_AVATAR'),
  limit: storage.sizeLimitFor('EMPLOYEE_AVATAR'),
});

/** Only the person themselves, or someone who may edit employee records. */
async function assertMayWriteAvatar(req, employee) {
  const isOwnRecord = req.user?.employeeId && String(req.user.employeeId) === String(employee._id);
  if (isOwnRecord) return;
  const { userHasPermission } = await import('../../middleware/rbac.middleware.js');
  const { PERMISSIONS } = await import('../../config/permissions.js');
  if (await userHasPermission(req.user, PERMISSIONS.EMPLOYEES_EDIT)) return;
  throw ApiError.forbidden('You may only change your own photograph.');
}

/**
 * Stores one photograph against one employee record.
 *
 * Shared by the HR route (`POST /employees/:id/avatar`) and the self-service
 * route (`PUT /profile/avatar`). They differ only in how the employee is found
 * and who is allowed to do it; the validation, the key, the ordering of the
 * write and the delete, and the audit row are the same thing and are written
 * once. Two copies of this is how one of them ends up without the delete of the
 * previous object, or with a different size cap.
 */
export async function storePhotograph(req, employee) {
  /*
   * `express.raw` leaves `req.body` as an empty object — not a Buffer — when
   * the request's content type is not one it was told to parse. Without this,
   * sending a PDF fails with "No file was received", which is both wrong and
   * unactionable: something WAS received, and the sender needs to know what is
   * accepted instead.
   */
  if (!Buffer.isBuffer(req.body)) {
    throw ApiError.unprocessable(
      'A photograph must be sent as raw image bytes with one of these content types: '
      + `${storage.acceptedContentTypesFor('EMPLOYEE_AVATAR').join(', ')}. `
      + `This request declared "${req.headers['content-type'] || '(nothing)'}".`
    );
  }

  const { key, contentType, bytes } = await storage.storeObject({
    kind: 'EMPLOYEE_AVATAR',
    body: req.body,
    declaredContentType: req.headers['content-type'] ?? '',
  });

  const previousKey = employee.avatarKey;
  employee.avatarKey = key;
  await employee.save();

  /*
   * The old object is deleted AFTER the record points at the new one. The other
   * order leaves a window in which the record references an object that has
   * already gone, and a failure between the two would lose the photograph
   * entirely rather than leave an orphan. An orphan costs storage; a broken
   * reference costs the thing itself.
   */
  if (previousKey && previousKey !== key) {
    try {
      await storage.deleteObject(previousKey);
    } catch {
      /* Reported nowhere on purpose: the upload succeeded, and failing the
       * request now would tell the user their photo did not save when it did. */
    }
  }

  await audit.record(req, {
    action: 'employee.avatar_upload',
    module: 'Employees',
    entityType: 'Employee',
    entityId: employee.employeeCode,
    description: `Photograph updated for ${employee.firstName} ${employee.lastName} (${contentType}, ${(bytes / 1024).toFixed(0)} KB).`,
    severity: 'info',
    /* The key is a reference, not content. The image itself is never in a row. */
    changes: { avatarKey: { from: previousKey || '(none)', to: key } },
  });

  return { contentType, bytes };
}

export const uploadAvatar = asyncHandler(async (req, res) => {
  const employee = await Employee.findById(req.params.id)
    .select('_id avatarKey employeeCode firstName lastName');
  if (!employee) throw ApiError.notFound('That employee could not be found.');
  await assertMayWriteAvatar(req, employee);

  await storePhotograph(req, employee);
  return sendSuccess(res, { message: 'Photograph updated.', data: { hasPhoto: true } });
});

/**
 * Returns a short-lived presigned URL, after checking the caller may see this
 * employee.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * THIS WAS A 302 REDIRECT, AND THE REDIRECT DOES NOT WORK
 *
 * The argument for redirecting was good: the signed URL then never appears in
 * an API response body, a log of one, or a client-side cache of one. The
 * argument is also irrelevant, because of how the URL is actually used.
 *
 * An avatar is rendered with `<img src=...>`, and **an `<img>` tag cannot send
 * an Authorization header.** A permission-checked endpoint used directly as an
 * image source would reject every request. Fetching it with the token instead
 * does not rescue it either: the browser drops Authorization on a cross-origin
 * redirect, and if it did not, S3 would refuse a request carrying an
 * unexpected auth header alongside the signature.
 *
 * So the URL is returned as JSON from an endpoint the client calls WITH its
 * token, and the client sets the result as the image source. That is what the
 * requirement asks for — a short-expiry presigned URL from a permission-checked
 * endpoint, never a direct object URL — and it is the shape that works.
 * ─────────────────────────────────────────────────────────────────────────
 */
export async function issuePhotographUrl(res, employee) {
  if (!employee.avatarKey) {
    throw ApiError.notFound('No photograph has been uploaded for this employee.');
  }

  const url = await storage.createDownloadUrl(employee.avatarKey);

  /*
   * Never cached. The body contains a credential — a URL anyone holding it can
   * read the object with until it expires — and a shared proxy caching this
   * response would hand one person's signed URL to the next caller.
   */
  res.setHeader('Cache-Control', 'private, no-store');
  return sendSuccess(res, {
    message: 'Photograph URL issued.',
    data: { url, expiresInSeconds: env.storage.downloadUrlTtlSeconds },
  });
}

export const getAvatarUrl = asyncHandler(async (req, res) => {
  const employee = await Employee.findById(req.params.id).select('_id avatarKey');
  if (!employee) throw ApiError.notFound('That employee could not be found.');
  return issuePhotographUrl(res, employee);
});

/**
 * Resolves photograph URLs for a PAGE of a list, in one request.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY A BATCH ENDPOINT AND NOT A URL ON EVERY ROW
 *
 * The list presenters now send `hasPhoto`, a boolean, rather than a URL. Two
 * things follow from that, and both are the point.
 *
 * A presigned URL is a CREDENTIAL: whoever holds it can read the object until
 * it expires, without presenting a token. Putting one on every row of every
 * list response means minting a few hundred credentials per page load, almost
 * all for rows nobody looks at, into a response body that is logged, cached by
 * the client, and kept in memory by the query cache for as long as the page is
 * open. Those responses would all have to become `no-store`, which costs the
 * list its cacheability for the sake of a field most rows do not use.
 *
 * The alternative failure is worse: one request per avatar, which is a hundred
 * round trips for a hundred-row table.
 *
 * So: one bounded request per page, asking only about the rows that actually
 * claim a photograph. The cap is 100 because a page of a list is the unit this
 * is for — an unbounded array here would be a way to make the server sign
 * arbitrarily many URLs on one request.
 * ─────────────────────────────────────────────────────────────────────────
 */
export const getAvatarUrls = asyncHandler(async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : null;
  if (!ids) throw ApiError.badRequest('Supply an array of employee ids as "ids".');
  if (ids.length > AVATAR_URL_BATCH_LIMIT) {
    throw ApiError.badRequest(
      `Ask for at most ${AVATAR_URL_BATCH_LIMIT} photographs at a time; this request asked for ${ids.length}.`
    );
  }

  const employees = await Employee.find({ _id: { $in: ids } }).select('_id avatarKey').lean();

  const urls = {};
  for (const employee of employees) {
    /* Rows without a photograph are simply absent from the result. They are not
     * an error, and an empty-string entry would make the client render a broken
     * image rather than the generated tile. */
    if (!employee.avatarKey) continue;
    urls[String(employee._id)] = await storage.createDownloadUrl(employee.avatarKey);
  }

  res.setHeader('Cache-Control', 'private, no-store');
  return sendSuccess(res, {
    message: 'Photograph URLs issued.',
    data: { urls, expiresInSeconds: env.storage.downloadUrlTtlSeconds },
  });
});

export default { avatarBodyParser, uploadAvatar, getAvatarUrl, getAvatarUrls, storePhotograph, issuePhotographUrl };
