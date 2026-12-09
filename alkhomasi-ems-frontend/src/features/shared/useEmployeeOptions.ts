import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../services/api/client';
import { queryKeys } from '../../lib/queryKeys';

/**
 * One lightweight row per employee for pickers and dropdowns.
 *
 * Served by `GET /employees/options`, which is scoped to the caller and
 * defaults to 1000 rows — unlike the paginated list (default 10), so pickers
 * are no longer silently capped.
 */
export interface EmployeeOption {
  id: string;
  name: string;
  employeeCode?: string;
  department?: { id: string; name: string } | null;
  designation?: string;
  /** Whether a stored photograph exists; `<Avatar>` resolves its URL, as in the employee list. */
  hasPhoto: boolean;
}

export interface EmployeeOptionsParams {
  search?: string;
  department?: string;
  status?: string;
  limit?: number;
}

/** Shared key prefix; under `employees.all`, so employee mutations invalidate it too. */
export const employeeOptionsKeys = {
  all: [...queryKeys.employees.all, 'options'] as const,
  list: (params: EmployeeOptionsParams = {}) => [...employeeOptionsKeys.all, params] as const,
};

export async function fetchEmployeeOptions(params: EmployeeOptionsParams = {}): Promise<EmployeeOption[]> {
  const res = await apiClient.get<EmployeeOption[]>('/employees/options', {
    params: {
      search: params.search,
      department: params.department,
      status: params.status,
      limit: params.limit,
    },
  });
  return Array.isArray(res.data) ? res.data.map((o) => ({ ...o, hasPhoto: Boolean(o.hasPhoto) })) : [];
}

export function useEmployeeOptions(
  params: EmployeeOptionsParams = {},
  options: { enabled?: boolean } = {}
) {
  return useQuery({
    queryKey: employeeOptionsKeys.list(params),
    queryFn: () => fetchEmployeeOptions(params),
    staleTime: 5 * 60 * 1000,
    enabled: options.enabled ?? true,
  });
}
