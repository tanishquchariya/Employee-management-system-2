import { assertRequired } from './validation/assertRequired';
import { notificationRepository, NotificationRepository } from '../repositories/notification.repository';
import {
  NotificationItem,
  NotificationFilters,
  NotificationStats,
} from '../domain/notification.domain';

export type NotificationInput = Pick<NotificationItem, 'title' | 'message'> &
  Partial<Pick<NotificationItem, 'category' | 'priority' | 'actionUrl' | 'actionLabel'>>;

export class NotificationService {
  constructor(private notifRepo: NotificationRepository = notificationRepository) {}

  async getNotifications(filters: Partial<NotificationFilters> = {}): Promise<NotificationItem[]> {
    return this.notifRepo.findAll(filters);
  }

  /** The list and the unread counts in one call, as the notification context reads them. */
  async getNotificationsWithStats(
    filters: Partial<NotificationFilters> = {}
  ): Promise<{ items: NotificationItem[]; stats: NotificationStats }> {
    const [items, stats] = await Promise.all([this.notifRepo.findAll(filters), this.notifRepo.getStats()]);
    return { items, stats };
  }

  async getStats(): Promise<NotificationStats> {
    return this.notifRepo.getStats();
  }

  async markAsRead(id: string): Promise<NotificationItem | null> {
    return this.notifRepo.markAsRead(id);
  }

  /**
   * The server tracks read state additively (a per-user readBy set), so there
   * is no unread operation; callers re-read the list.
   */
  async markAsUnread(_id?: string): Promise<void> {
    return undefined;
  }

  async markAllAsRead(): Promise<void> {
    return this.notifRepo.markAllAsRead();
  }

  async deleteNotification(id: string): Promise<boolean> {
    return this.notifRepo.remove(id);
  }

  /**
   * Sends only what the author wrote. Id, timestamps, read state and sender
   * are assigned by the server.
   */
  async createNotification(item: Partial<NotificationInput>): Promise<NotificationItem> {
    assertRequired(item, ['title', 'message'], 'notification');
    const input: NotificationInput = {
      title: item.title as string,
      message: item.message as string,
      ...(item.category ? { category: item.category } : {}),
      ...(item.priority ? { priority: item.priority } : {}),
      ...(item.actionUrl ? { actionUrl: item.actionUrl } : {}),
      ...(item.actionLabel ? { actionLabel: item.actionLabel } : {}),
    };
    return this.notifRepo.create(input);
  }

  async clearAll(): Promise<void> {
    return this.notifRepo.clearAll();
  }
}

export const notificationService = new NotificationService();
