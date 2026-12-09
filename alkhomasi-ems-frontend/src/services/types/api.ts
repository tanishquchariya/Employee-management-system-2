export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface ApiResponse<T = unknown> {
  data: T;
  status: number;
  message: string;
  success: boolean;
  timestamp: string;
  meta?: unknown;
}

/** One entry of the server's `errors` array; `row` is set by row-level endpoints such as bulk import. */
export interface ApiErrorItem {
  row?: number;
  /** Employee code, set by bulk status when it refuses a named employee. */
  employee?: string;
  field?: string;
  message?: string;
}

export interface ApiErrorPayload {
  code: string;
  message: string;
  details?: Record<string, string[] | string>;
  fieldErrors?: Record<string, string>;
  /** The server's errors array as sent, so per-row errors are not collapsed by field. */
  errors?: ApiErrorItem[];
  status: number;
  isRetryable?: boolean;
  requestId?: string;
  timestamp?: string;
}

export class ApiError extends Error {
  status: number;
  code: string;
  details?: Record<string, string[] | string>;
  fieldErrors?: Record<string, string>;
  errors?: ApiErrorItem[];
  isRetryable: boolean;
  requestId: string;
  timestamp: string;
  /** Set once a toast has been shown for this error, so it is not shown twice. */
  notified = false;

  constructor(payload: ApiErrorPayload) {
    super(payload.message);
    this.name = 'ApiError';
    this.status = payload.status;
    this.code = payload.code;
    this.details = payload.details;
    this.fieldErrors = payload.fieldErrors;
    this.errors = payload.errors;
    this.isRetryable = payload.isRetryable ?? (payload.status >= 500 || payload.status === 429 || payload.status === 0);
    this.requestId = payload.requestId || `req_${Math.random().toString(36).substring(2, 9)}`;
    this.timestamp = payload.timestamp || new Date().toISOString();
  }
}

export interface RequestOptions {
  headers?: Record<string, string>;
  params?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  skipInterceptor?: boolean;
  skipToast?: boolean;
  simulatedLatencyMs?: number;
  /**
   * `'text'` returns the raw response body instead of parsing it as JSON, for
   * endpoints that serve a file.
   *
   * Added rather than fetching the CSV export directly, because a second fetch
   * path would need its own copy of the bearer token, the 401 refresh-and-retry
   * and the timeout — and a download that silently fails to refresh an expired
   * token is the kind of thing nobody notices until an export is empty.
   *
   * `'blob'` returns a successful body as a Blob (a PDF); a failure is still
   * read as the API's JSON error so its message reaches the caller.
   */
  responseType?: 'json' | 'text' | 'blob';
  /**
   * Raw bytes to send as the request body INSTEAD of a JSON-encoded `body`.
   *
   * The photograph endpoints take the image itself, not a description of it —
   * `express.raw` on the server, so the bytes can be identified by their magic
   * numbers before anything is stored. Passing a `File` here and its MIME type
   * as the `Content-Type` header is the whole protocol; there is no multipart
   * envelope and no filename, because a client-supplied filename is not
   * something the server has any use for.
   *
   * Added to this client rather than calling `fetch` directly so the upload
   * still gets the bearer token, the 401 refresh-and-retry, the timeout and the
   * error shaping that every other request gets.
   */
  rawBody?: Blob;
  /** Cancels the request (e.g. TanStack Query's signal); reported as ERR_ABORTED, never as a server error. */
  signal?: AbortSignal;
}

export interface PaginatedMeta {
  page: number;
  limit: number;
  totalItems: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface PaginatedApiResponse<T> {
  data: T[];
  meta: PaginatedMeta;
  status: number;
  message: string;
  success: boolean;
  timestamp: string;
}

export interface SimulatorConfig {
  latencyMs: number;
  forceErrorState: boolean;
  forceNetworkOffline: boolean;
  forceUnauthorized: boolean;
  forceValidationError: boolean;
}
