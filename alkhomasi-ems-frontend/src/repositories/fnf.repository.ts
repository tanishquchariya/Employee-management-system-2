import { apiClient } from '../services/api/client';
import { fetchAllPages } from './paging';
import type {
  FnfSettlement, FnfSummary, FnfEligibleEmployee, FnfConfigStatus, FnfListFilters,
  FnfEarningLineType, FnfRecoveryLineType,
} from '../types/fnf';

export type FnfLineInput =
  | { kind: 'earning'; type: FnfEarningLineType; amount: number; description: string; reference?: string }
  | { kind: 'recovery'; type: FnfRecoveryLineType; amount: number; description: string; reference?: string };

export class FnfRepository {
  async list(filters: FnfListFilters = {}): Promise<FnfSettlement[]> {
    const params: Record<string, string> = {};
    if (filters.status) params.status = filters.status;
    if (filters.reason) params.reason = filters.reason;
    if (filters.overdue) params.overdue = 'true';
    // Every page: a single limit=200 request dropped older settlements without saying so.
    return fetchAllPages<FnfSettlement>('/fnf', params);
  }

  async get(id: string): Promise<FnfSettlement> {
    return (await apiClient.get<FnfSettlement>(`/fnf/${id}`)).data;
  }

  async summary(): Promise<FnfSummary> {
    return (await apiClient.get<FnfSummary>('/fnf/summary')).data;
  }

  async eligible(): Promise<FnfEligibleEmployee[]> {
    return (await apiClient.get<FnfEligibleEmployee[]>('/fnf/eligible')).data || [];
  }

  async configStatus(): Promise<FnfConfigStatus> {
    return (await apiClient.get<FnfConfigStatus>('/fnf/config-status')).data;
  }

  async create(employeeId: string): Promise<FnfSettlement> {
    return (await apiClient.post<FnfSettlement>('/fnf', { employeeId })).data;
  }

  async action(id: string, action: string, body: Record<string, unknown> = {}): Promise<FnfSettlement> {
    return (await apiClient.post<FnfSettlement>(`/fnf/${id}/${action}`, body)).data;
  }

  async addLine(id: string, line: FnfLineInput): Promise<FnfSettlement> {
    return (await apiClient.post<FnfSettlement>(`/fnf/${id}/lines`, line)).data;
  }

  async removeLine(id: string, lineId: string): Promise<FnfSettlement> {
    return (await apiClient.delete<FnfSettlement>(`/fnf/${id}/lines/${lineId}`)).data;
  }
}

export const fnfRepository = new FnfRepository();
