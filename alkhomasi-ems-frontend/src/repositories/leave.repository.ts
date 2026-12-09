import { LeaveRequest, LeaveNotification } from '../domain/leave.domain';
import { apiClient } from '../services/api/client';
import { fetchAllPages } from './paging';

export interface LeaveDecisionPayload {
  stage: 'Manager' | 'HR';
  action: 'Approve' | 'Reject';
  comments?: string;
  rejectionReason?: string;
}

export class LeaveRepository {
  async findAll(params: Record<string, string | number | undefined> = {}): Promise<LeaveRequest[]> {
    return fetchAllPages<LeaveRequest>('/leave', params);
  }

  async findById(id: string): Promise<LeaveRequest | null> {
    const res = await apiClient.get<LeaveRequest>(`/leave/${id}`);
    return res.data ?? null;
  }

  async findByEmployeeId(employeeId: string): Promise<LeaveRequest[]> {
    return fetchAllPages<LeaveRequest>('/leave', { employeeId });
  }

  async create(request: object): Promise<LeaveRequest> {
    const res = await apiClient.post<LeaveRequest>('/leave', request);
    return res.data;
  }

  /** The decision endpoint enforces stage order and per-record authorisation. */
  async decide(id: string, payload: LeaveDecisionPayload): Promise<LeaveRequest> {
    const res = await apiClient.patch<LeaveRequest>(`/leave/${id}/decision`, payload);
    return res.data;
  }

  async cancel(id: string): Promise<LeaveRequest> {
    const res = await apiClient.patch<LeaveRequest>(`/leave/${id}/cancel`, {});
    return res.data;
  }

  /*
   * Comments have their own endpoint. They used to go through a generic
   * `update` that sent anything without an approval status to /cancel —
   * so posting a comment withdrew the leave request.
   */
  async addComment(leaveId: string, comment: string): Promise<LeaveRequest> {
    const res = await apiClient.post<LeaveRequest>(`/leave/${leaveId}/comments`, { comment });
    return res.data;
  }

  async getNotifications(): Promise<LeaveNotification[]> {
    const res = await apiClient.get<LeaveNotification[]>('/leave/notifications');
    return (res.data as LeaveNotification[]) || [];
  }

  async markNotificationRead(id: string): Promise<void> {
    await apiClient.patch(`/leave/notifications/${id}/read`, {});
  }

  async getBalances(employeeId?: string, year?: number): Promise<unknown> {
    const params: Record<string, string | number> = {};
    if (employeeId) params.employeeId = employeeId;
    if (year) params.year = year;
    const res = await apiClient.get<unknown>('/leave/balances', { params });
    return res.data;
  }

  async getOpeningBalances(employeeId: string): Promise<unknown> {
    const res = await apiClient.get<unknown>('/leave/opening-balances', { params: { employeeId } });
    return res.data;
  }

  async setOpeningBalance(payload: object): Promise<unknown> {
    const res = await apiClient.put<unknown>('/leave/opening-balances', payload);
    return res.data;
  }

  async bulkSetOpeningBalances(payload: object): Promise<unknown> {
    const res = await apiClient.post<unknown>('/leave/opening-balances/bulk', payload);
    return res.data;
  }

  async clearOpeningBalance(id: string): Promise<void> {
    await apiClient.delete(`/leave/opening-balances/${id}`);
  }

  async getCalendar(params: Record<string, string> = {}): Promise<unknown[]> {
    const res = await apiClient.get<unknown[]>('/leave/calendar', { params });
    return (res.data as unknown[]) || [];
  }
}

export const leaveRepository = new LeaveRepository();
