/**
 * Operational error carrying an HTTP status. Anything thrown that is NOT an
 * ApiError is treated by the error handler as an unexpected bug: it is logged
 * with a stack trace and reported to the client as a generic 500.
 */
export class ApiError extends Error {
  constructor(statusCode, message, { errors = null, code = null, isOperational = true } = {}) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.errors = errors;
    this.code = code;
    this.isOperational = isOperational;
    Error.captureStackTrace(this, this.constructor);
  }

  static badRequest(message = 'Bad request', errors = null) {
    return new ApiError(400, message, { errors, code: 'BAD_REQUEST' });
  }

  static unauthorized(message = 'Authentication required') {
    return new ApiError(401, message, { code: 'UNAUTHORIZED' });
  }

  static forbidden(message = 'You do not have permission to perform this action') {
    return new ApiError(403, message, { code: 'FORBIDDEN' });
  }

  static notFound(message = 'Resource not found') {
    return new ApiError(404, message, { code: 'NOT_FOUND' });
  }

  static conflict(message = 'Resource conflict') {
    return new ApiError(409, message, { code: 'CONFLICT' });
  }

  static unprocessable(message = 'Validation failed', errors = null) {
    return new ApiError(422, message, { errors, code: 'VALIDATION_ERROR' });
  }

  static tooManyRequests(message = 'Too many requests') {
    return new ApiError(429, message, { code: 'RATE_LIMITED' });
  }

  static internal(message = 'Internal server error') {
    return new ApiError(500, message, { code: 'INTERNAL_ERROR', isOperational: false });
  }
}

export default ApiError;
