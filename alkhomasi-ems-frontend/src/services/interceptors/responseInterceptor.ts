import { ApiResponse, ApiError, ApiErrorItem, RequestOptions } from '../types/api';
import { simulatorConfig } from '../api/config';
import { toast } from '../../context/ToastContext';
import { missingRouteMessage } from '../../lib/missingRoute';

interface RawResult {
  data: unknown;
  status?: number;
  message?: string;
  code?: string;
  meta?: unknown;
  fieldErrors?: Record<string, string>;
  errors?: ApiErrorItem[];
}

function codeForStatus(status: number): string {
  if (status === 400) return 'BAD_REQUEST';
  if (status === 401) return 'UNAUTHORIZED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) return 'CONFLICT';
  if (status === 422) return 'VALIDATION_ERROR';
  if (status === 429) return 'RATE_LIMIT';
  return status >= 500 ? 'INTERNAL_SERVER_ERROR' : 'BAD_REQUEST';
}

/**
 * The single place an API failure is toasted. Session expiry is signalled by
 * the client (see lib/sessionEvents), not from here, because a 401 on
 * /auth/login is a wrong password, not a dead session.
 */
function handleGlobalApiError(error: ApiError, options?: RequestOptions) {
  // A forced password change is answered by a redirect, not a toast.
  if (error.code === 'PASSWORD_CHANGE_REQUIRED') {
    error.notified = true;
    return;
  }

  if (!options?.skipToast && typeof window !== 'undefined') {
    // Marked so QueryCache/MutationCache handlers do not toast it a second time.
    error.notified = true;
    // The backend already returns a human-readable message for every error, so
    // it is shown as-is rather than replaced with a generic status string.
    toast.error(error.message || 'The request could not be completed.', {
      description:
        error.status === 401
          ? 'Your session has ended. Please sign in again.'
          : error.status === 403
          ? 'You do not have permission to perform this action.'
          : error.status === 429
          ? 'Too many requests. Please wait a moment before trying again.'
          : error.status === 0
          ? 'The server could not be reached.'
          : error.status >= 500
          ? `Server error (${error.status}).${error.isRetryable ? ' You can retry this operation.' : ''}`
          : undefined,
    });
  }
}

export function processResponseInterceptor<T>(
  rawResult: RawResult,
  path: string,
  options?: RequestOptions
): ApiResponse<T> {
  let errorToThrow: ApiError | null = null;

  if (simulatorConfig.forceNetworkOffline) {
    errorToThrow = new ApiError({
      status: 0,
      code: 'ERR_NETWORK_OFFLINE',
      message: 'Simulated network failure: the server cannot be reached.',
    });
  } else if (simulatorConfig.forceUnauthorized) {
    errorToThrow = new ApiError({
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Simulated 401: the session token is expired or invalid.',
      isRetryable: false,
    });
  } else if (simulatorConfig.forceErrorState) {
    errorToThrow = new ApiError({
      status: 500,
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Simulated 500: the server encountered an unhandled exception.',
      isRetryable: true,
    });
  } else {
    const status = rawResult.status ?? 200;
    if (status >= 400) {
      errorToThrow = new ApiError({
        status,
        code: rawResult.code || codeForStatus(status),
        message: (status === 404 && missingRouteMessage(rawResult.message))
          || rawResult.message || `The request to ${path} failed with status ${status}.`,
        fieldErrors: rawResult.fieldErrors,
        errors: rawResult.errors,
        isRetryable: status >= 500 || status === 429 || status === 0,
      });
    }
  }

  if (errorToThrow) {
    handleGlobalApiError(errorToThrow, options);
    throw errorToThrow;
  }

  return {
    data: rawResult.data as T,
    status: rawResult.status ?? 200,
    message: rawResult.message || 'Request completed successfully.',
    success: true,
    timestamp: new Date().toISOString(),
    ...(rawResult.meta ? { meta: rawResult.meta } : {}),
  } as ApiResponse<T>;
}
