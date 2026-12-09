import { toast } from '../context/ToastContext';
import { missingRouteMessage } from './missingRoute';
import { isValidationError } from '../services/validation/assertRequired';
import { logger } from './logger';

export type ErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  // A duplicate value rejected by a unique constraint. Previously fell through
  // to UNKNOWN, so a duplicate department code — a completely ordinary,
  // correctable mistake — was reported with the same code as an unrecognised
  // failure.
  | 'CONFLICT'
  | 'NETWORK_ERROR'
  | 'SERVER_ERROR'
  | 'TIMEOUT'
  // Cancelled by the app (navigation, superseded query): nothing to report.
  | 'ABORTED'
  | 'UNKNOWN';

export interface FieldValidationError {
  field: string;
  message: string;
}

export class ApiError extends Error {
  public status: number;
  public code: ErrorCode;
  public details?: FieldValidationError[] | Record<string, string[]>;
  public isNetworkError: boolean;
  public timestamp: string;

  constructor(
    message: string,
    status: number = 500,
    code: ErrorCode = 'UNKNOWN',
    details?: FieldValidationError[] | Record<string, string[]>,
    isNetworkError: boolean = false
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.isNetworkError = isNetworkError;
    this.timestamp = new Date().toISOString();

    // Preserve prototype chain for custom Error subclassing
    Object.setPrototypeOf(this, ApiError.prototype);
  }
}

export class ValidationError extends ApiError {
  constructor(message: string = 'Validation failed', details?: FieldValidationError[] | Record<string, string[]>) {
    super(message, 422, 'VALIDATION_ERROR', details);
    this.name = 'ValidationError';
  }
}

export class UnauthorizedError extends ApiError {
  constructor(message: string = 'Your session has expired. Please log in again.') {
    super(message, 401, 'UNAUTHORIZED');
    this.name = 'UnauthorizedError';
  }
}

export class ForbiddenError extends ApiError {
  constructor(message: string = 'You do not have permission to perform this action.') {
    super(message, 403, 'FORBIDDEN');
    this.name = 'ForbiddenError';
  }
}

export class NotFoundError extends ApiError {
  constructor(message: string = 'The requested resource was not found.') {
    super(message, 404, 'NOT_FOUND');
    this.name = 'NotFoundError';
  }
}

export interface HandleErrorOptions {
  /** Custom fallback title for error toast */
  title?: string;
  /** Context description for logging */
  contextName?: string;
  /** Whether to show a toast notification (default: true) */
  showToast?: boolean;
  /** Custom retry callback to attach to toast action */
  onRetry?: () => void;
  /** Custom action callback for authorization redirect */
  onAuthExpired?: () => void;
}

/**
 * Parses any unknown caught error into a standardized ApiError object.
 */
export function parseApiError(error: unknown): ApiError {
  if (error instanceof ApiError) {
    return error;
  }

  /*
   * A client-side validation failure is not a server fault.
   *
   * These are thrown before any request is made — a leave request inside the
   * notice period, a mistyped email — and had no status, so they fell through
   * to the `status = 500` default and surfaced as "Server Error". To the user
   * that says the application broke; to anyone reading logs it says outage.
   * Recognised here so they carry VALIDATION_ERROR and read as what they are.
   */
  if (isValidationError(error)) {
    return new ApiError(error.message, 422, 'VALIDATION_ERROR');
  }

  if (error instanceof Error) {
    // Check if error object has HTTP status properties (e.g. Axios, Fetch, API responses)
    const errObj = error as unknown as { status?: number; response?: { status?: number; data?: { message?: string; error?: string; details?: FieldValidationError[] | Record<string, string[]>; errors?: FieldValidationError[] | Record<string, string[]> } }; code?: string };

    /*
     * No response at all (the API client reports status 0): a timeout, a
     * cancellation or a network failure. `status || 500` turned these into
     * "Server Error (500)", blaming a server that was never reached.
     */
    if (errObj.status === 0 || error.name === 'AbortError') {
      const kind = errObj.code === 'ERR_TIMEOUT' ? 'TIMEOUT'
        : errObj.code === 'ERR_ABORTED' || error.name === 'AbortError' ? 'ABORTED'
        : 'NETWORK_ERROR';
      const fallback = kind === 'TIMEOUT' ? 'The server took too long to respond. Please try again.'
        : kind === 'ABORTED' ? 'The request was cancelled.'
        : 'Cannot reach the server. Check your connection and try again.';
      return new ApiError(error.message || fallback, 0, kind, undefined, true);
    }

    const status = errObj.status || errObj.response?.status || 500;
    const responseData = errObj.response?.data;

    let code: ErrorCode = 'UNKNOWN';
    let message = error.message || 'An unexpected error occurred';
    let details: FieldValidationError[] | Record<string, string[]> | undefined;

    if (responseData && typeof responseData === 'object') {
      message = responseData.message || responseData.error || message;
      details = responseData.details || responseData.errors;
    }

    if (status === 401) code = 'UNAUTHORIZED';
    else if (status === 403) code = 'FORBIDDEN';
    else if (status === 404) {
      code = 'NOT_FOUND';
      message = missingRouteMessage(message) ?? message;
    }
    else if (status === 422 || status === 400) code = 'VALIDATION_ERROR';
    else if (status === 409) code = 'CONFLICT';
    else if (status >= 500) code = 'SERVER_ERROR';
    else if (error.name === 'TypeError' && error.message.toLowerCase().includes('fetch')) {
      code = 'NETWORK_ERROR';
      message = 'Network connection issue. Please check your internet connection.';
    }

    return new ApiError(message, status, code, details, code === 'NETWORK_ERROR');
  }

  if (typeof error === 'string') {
    return new ApiError(error, 500, 'UNKNOWN');
  }

  return new ApiError('An unknown error occurred', 500, 'UNKNOWN');
}

/**
 * Centralized error handler to log, format, and present errors to the user gracefully.
 */
export function handleApiError(error: unknown, options: HandleErrorOptions = {}): ApiError {
  const parsedError = parseApiError(error);
  const {
    title,
    contextName = 'Application',
    showToast = true,
    onRetry,
    onAuthExpired,
  } = options;

  // Log to application logger
  logger.error(`[${contextName}] ${parsedError.code} (${parsedError.status}): ${parsedError.message}`, parsedError, {
    status: parsedError.status,
    code: parsedError.code,
    details: parsedError.details,
  });

  // The API layer already toasted this one (see responseInterceptor); a cancellation is not news.
  const alreadyShown = (error as { notified?: boolean } | null)?.notified === true || parsedError.code === 'ABORTED';

  if (showToast && !alreadyShown) {
    let toastTitle = title;
    const toastDescription = parsedError.message;


    if (!toastTitle) {
      switch (parsedError.code) {
        case 'UNAUTHORIZED':
          toastTitle = 'Authentication Required';
          break;
        case 'FORBIDDEN':
          toastTitle = 'Access Denied';
          break;
        case 'NOT_FOUND':
          toastTitle = 'Resource Not Found';
          break;
        case 'VALIDATION_ERROR':
          toastTitle = 'Validation Failed';
          break;
        case 'CONFLICT':
          toastTitle = 'Already Exists';
          break;
        case 'NETWORK_ERROR':
          toastTitle = 'Connection Error';
          break;
        case 'TIMEOUT':
          toastTitle = 'Request Timed Out';
          break;
        case 'SERVER_ERROR':
          toastTitle = 'Server Error';
          break;
        default:
          toastTitle = 'Action Failed';
      }
    }

    // Prepare toast action based on error type
    let action: { label: string; onClick: () => void } | undefined;

    if (parsedError.code === 'UNAUTHORIZED') {
      action = {
        label: 'Sign In',
        onClick: () => {
          if (onAuthExpired) {
            onAuthExpired();
          } else if (typeof window !== 'undefined') {
            window.location.href = '/login';
          }
        },
      };
    } else if (onRetry) {
      action = {
        label: 'Retry',
        onClick: onRetry,
      };
    }

    toast.error(toastTitle, {
      description: toastDescription,
      action,
      duration: parsedError.code === 'UNAUTHORIZED' ? 6000 : 4500,
    });
  }

  return parsedError;
}

/**
 * The `message` of a caught value when it has a non-empty one, else `fallback`.
 *
 * For `catch` blocks, where the value is `unknown`: an `Error` (or an object
 * carrying a string `message`) shows its own text, anything else the fallback.
 */
export function errorMessage(error: unknown, fallback: string): string {
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const { message } = error;
    if (typeof message === 'string' && message) return message;
  }
  return fallback;
}
