export type NotificationCategory = 'announcement' | 'payroll' | 'leave' | 'attendance' | 'performance';

export type NotificationPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface NotificationSender {
  name: string;
  role?: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  category: NotificationCategory;
  priority: NotificationPriority;
  read: boolean;
  createdAt: string; // ISO string or relative string
  actionUrl?: string;
  actionLabel?: string;
  sender?: NotificationSender;
  metadata?: Record<string, unknown>;
}

export interface NotificationFilters {
  search?: string;
  category?: NotificationCategory | 'all';
  status?: 'all' | 'unread' | 'read';
  priority?: NotificationPriority | 'all';
}

export interface NotificationStats {
  total: number;
  unread: number;
  read: number;
  byCategory: Record<NotificationCategory, number>;
}
