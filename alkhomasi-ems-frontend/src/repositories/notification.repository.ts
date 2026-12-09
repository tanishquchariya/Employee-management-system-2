import {
  NotificationItem,
  NotificationFilters,
  NotificationStats,
  NotificationCategory,
} from '../domain/notification.domain';
import { apiClient } from '../services/api/client';

/**
 * Notifications are server-side and per-user. Read state is tracked against the
 * caller's own account, so marking a broadcast as read does not mark it read for
 * everyone else.
 */
export class NotificationRepository {
  async findAll(filters: Partial<NotificationFilters> = {}): Promise<NotificationItem[]> {
    const res = await apiClient.get<NotificationItem[]>('/notifications', {
      params: {
        limit: 200,
        search: filters.search || undefined,
        category: filters.category && filters.category !== 'all' ? filters.category : undefined,
        priority: filters.priority && filters.priority !== 'all' ? filters.priority : undefined,
        status: filters.status && filters.status !== 'all' ? filters.status : undefined,
      },
    });
    return (res.data as NotificationItem[]) || [];
  }

  async getStats(): Promise<NotificationStats> {
    const res = await apiClient.get<{
      total: number;
      unread: number;
      read: number;
      byCategory: Partial<Record<NotificationCategory, number>>;
    }>('/notifications/stats');

    const payload = res.data;
    const byCategory: Record<NotificationCategory, number> = {
      announcement: 0,
      payroll: 0,
      leave: 0,
      attendance: 0,
      performance: 0,
    };
    Object.entries(payload?.byCategory ?? {}).forEach(([key, count]) => {
      if (key in byCategory) byCategory[key as NotificationCategory] = count as number;
    });

    return {
      total: payload?.total ?? 0,
      unread: payload?.unread ?? 0,
      read: payload?.read ?? 0,
      byCategory,
    };
  }

  async markAsRead(id: string): Promise<NotificationItem | null> {
    try {
      const res = await apiClient.patch<NotificationItem>(`/notifications/${id}/read`, {});
      return res.data ?? null;
    } catch {
      return null;
    }
  }

  async markAllAsRead(): Promise<void> {
    await apiClient.patch('/notifications/read-all', {});
  }

  async create(item: Partial<NotificationItem>): Promise<NotificationItem> {
    const res = await apiClient.post<NotificationItem>('/notifications', item);
    return res.data;
  }

  async clearAll(): Promise<void> {
    await apiClient.delete('/notifications/clear');
  }

  async remove(id: string): Promise<boolean> {
    await apiClient.delete(`/notifications/${id}`);
    return true;
  }
}

export const notificationRepository = new NotificationRepository();
