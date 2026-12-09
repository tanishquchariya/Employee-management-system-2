import mongoose from 'mongoose';
import { ZodError } from 'zod';
import { ApiError } from '../utils/ApiError.js';
import { issueMessage } from './validate.middleware.js';
import { logger } from '../config/logger.js';
import { env } from '../config/env.js';
import { recordDeniedError } from './authorizationAudit.js';
import { PayrollRefusal } from '../engines/payroll.engine.js';

/**
 * Translates any thrown value into the standard error envelope. Framework and
 * driver errors (Mongoose validation, duplicate keys, bad ObjectIds, malformed
 * JSON) are mapped to sensible 4xx codes; everything else becomes a 500 whose
 * internals are never leaked to the client in production.
 */
function normaliseError(err) {
  if (err instanceof ApiError) return err;

  if (err instanceof ZodError) {
    const errors = err.issues.map((issue) => ({
      field: issue.path.join('.') || '_root',
      message: issueMessage(issue),
    }));
    return ApiError.unprocessable('Request validation failed.', errors);
  }

  /*
   * The payroll engine declining to compute a figure it cannot justify is a
   * business-rule refusal, not a crash: 422 with the reason, on every path.
   */
  if (err instanceof PayrollRefusal) {
    return new ApiError(422, err.reason || err.message, {
      code: 'PAYROLL_REFUSED',
      errors: [{ field: err.field || '_root', message: err.reason || err.message }],
    });
  }

  if (err instanceof mongoose.Error.ValidationError) {
    const errors = Object.values(err.errors).map((e) => ({ field: e.path, message: e.message }));
    return ApiError.unprocessable('Validation failed while saving the record.', errors);
  }

  if (err instanceof mongoose.Error.CastError) {
    return ApiError.badRequest(`Invalid value "${err.value}" supplied for field "${err.path}".`);
  }

  // Duplicate key violation on a unique index.
  if (err?.code === 11000) {
    const field = Object.keys(err.keyPattern || err.keyValue || {})[0] || 'field';
    const value = err.keyValue?.[field];
    return ApiError.conflict(`A record with ${field} "${value}" already exists.`);
  }

  if (err?.type === 'entity.parse.failed') {
    return ApiError.badRequest('Request body contains malformed JSON.');
  }

  if (err?.type === 'entity.too.large') {
    return new ApiError(413, 'Request payload is too large.');
  }

  return new ApiError(err.statusCode || 500, err.message || 'Internal server error', {
    isOperational: false,
  });
}

/**
 * Note that this handler is `async`.
 *
 * Express 4 does not await an error handler, so the response is not held for
 * the audit write — the row is written on its own microtask while the reply
 * goes out. That is the right trade: `audit.record` never throws, so a logging
 * failure cannot affect the response, and a refusal has nothing pending to
 * roll back. It does mean the row and the 403 are not atomic; under a process
 * crash between the two, the reply is sent and the row is lost, which
 * under-records. Stated rather than implied.
 */
export async function errorHandler(err, req, res, _next) {
  const apiError = normaliseError(err);

  /*
   * The single recorder for every authorisation refusal.
   *
   * `scope.js` and `rbac.middleware.js` tag their 403s with `auditDenial`;
   * this reads the tag. An untagged error writes nothing, which is what keeps
   * the 28 business-rule `ApiError.forbidden` throws elsewhere in src/ out of
   * the authorisation trail — they are refusals, but not authorisation events.
   *
   * Recorded BEFORE the response is built, so a row exists for every refusal
   * the caller actually observes.
   */
  try {
    await recordDeniedError(req, err);
  } catch (auditError) {
    /*
     * Belt and braces, and measured as such.
     *
     * `audit.record` already swallows its own failures, so this is unreachable
     * by any realistic path — removing EITHER guard alone still returns a
     * correct 403. Removing BOTH breaks it: the response is never sent at all.
     * So the pair is load-bearing and each half is redundant, which is the
     * intended shape for something that runs after the response path has
     * started.
     *
     * Verified in verify-audit-record.mjs, including the both-removed case, so
     * the redundancy is demonstrated rather than assumed.
     */
    logger.error('Failed to record an authorisation denial', { error: auditError.message });
  }

  const logPayload = {
    method: req.method,
    path: req.originalUrl,
    status: apiError.statusCode,
    requestId: req.id,
    userId: req.user?.id || null,
  };

  if (apiError.statusCode >= 500 || !apiError.isOperational) {
    logger.error(apiError.message, { ...logPayload, stack: err.stack });
  } else {
    logger.warn(apiError.message, logPayload);
  }

  const body = {
    success: false,
    message:
      apiError.statusCode >= 500 && env.isProduction
        ? 'An unexpected error occurred. Please try again later.'
        : apiError.message,
    code: apiError.code || 'ERROR',
    timestamp: new Date().toISOString(),
  };

  if (apiError.errors) body.errors = apiError.errors;
  if (!env.isProduction && apiError.statusCode >= 500) body.stack = err.stack;

  res.status(apiError.statusCode).json(body);
}

export function notFoundHandler(req, _res, next) {
  next(ApiError.notFound(`Route ${req.method} ${req.originalUrl} does not exist on this API.`));
}

export default errorHandler;
