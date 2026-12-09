import { HttpMethod, RequestOptions, ApiError } from '../types/api';
import { API_CONFIG, simulatorConfig } from '../api/config';
import { tokenStorage, csrfHeader } from '../storage/tokenStorage';

export interface InternalRequest {
  method: HttpMethod;
  path: string;
  options?: RequestOptions;
  headers: Record<string, string>;
  fullUrl: string;
}

export async function processRequestInterceptor(
  method: HttpMethod,
  path: string,
  options: RequestOptions = {}
): Promise<InternalRequest> {
  // Check for simulated offline mode
  if (simulatorConfig.forceNetworkOffline) {
    throw new ApiError({
      status: 0,
      code: 'ERR_NETWORK_OFFLINE',
      message: 'Network Error: Cannot reach server. Please check your internet connection.',
    });
  }

  // Inject standard headers; state-changing requests also carry the CSRF token.
  const token = tokenStorage.getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(method !== 'GET' ? csrfHeader() : {}),
    ...(options.headers || {}),
  };

  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const fullUrl = `${API_CONFIG.baseURL}${cleanPath}`;

  // Apply simulated latency delay
  const delayMs = options.simulatedLatencyMs ?? simulatorConfig.latencyMs;
  if (delayMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }

  return {
    method,
    path: cleanPath,
    options,
    headers,
    fullUrl,
  };
}
