import React, { createContext, useContext, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { NotificationItem, NotificationFilters, NotificationStats } from '../types/notification';
import { toast } from './ToastContext';
import { notificationService } from '../services/notification.service';
import { queryKeys } from '../lib/queryKeys';
import { useAppDispatch, useAppSelector } from '../store/hooks';
import { selectIsAuthenticated } from '../store/selectors';
import { selectMustChangePassword } from '../store/slices/authSlice';
import {
  selectNotificationFilters,
  setNotificationFilters,
} from '../store/slices/notificationsSlice';

interface NotificationContextType {
  notifications: NotificationItem[];
  allNotifications: NotificationItem[];
  unreadCount: number;
  stats: NotificationStats;
  filters: NotificationFilters;
  isLoading: boolean;
  setFilters: React.Dispatch<React.SetStateAction<NotificationFilters>>;
  markAsRead: (id: string) => Promise<void>;
  markAsUnread: (id: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
  deleteNotification: (id: string) => Promise<void>;
  clearAll: () => Promise<void>;
  createNotification: (data: Omit<NotificationItem, 'id' | 'createdAt' | 'read'>) => Promise<NotificationItem | null>;
  refresh: () => Promise<void>;
  resetNotifications: () => Promise<void>;
}

const defaultStats: NotificationStats = {
  total: 0,
  unread: 0,
  read: 0,
  byCategory: {
    announcement: 0,
    payroll: 0,
    leave: 0,
    attendance: 0,
    performance: 0,
  },
};

const defaultFilters: NotificationFilters = {
  search: '',
  category: 'all',
  status: 'all',
  priority: 'all',
};

const defaultContext: NotificationContextType = {
  notifications: [],
  allNotifications: [],
  unreadCount: 0,
  stats: defaultStats,
  filters: defaultFilters,
  isLoading: false,
  setFilters: () => {},
  markAsRead: async () => {},
  markAsUnread: async () => {},
  markAllAsRead: async () => {},
  deleteNotification: async () => {},
  clearAll: async () => {},
  createNotification: async () => null,
  refresh: async () => {},
  resetNotifications: async () => {},
};

const NotificationContext = createContext<NotificationContextType | undefined>(undefined);

export const NotificationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const queryClient = useQueryClient();
  const dispatch = useAppDispatch();
  const filters = useAppSelector(selectNotificationFilters);
  // Wait for the session to be restored; fetching earlier only earns 401s.
  // Nor while a password change is pending: the server refuses everything else until then.
  const signedIn = useAppSelector(selectIsAuthenticated);
  const mustChangePassword = useAppSelector(selectMustChangePassword);
  const isAuthenticated = signedIn && !mustChangePassword;

  // React Query for filtered notifications & stats
  const { data: filteredData, isLoading: isFilteredLoading, refetch } = useQuery({
    queryKey: queryKeys.notifications.list(filters),
    queryFn: () => notificationService.getNotificationsWithStats(filters),
    enabled: isAuthenticated,
  });

  // React Query for all notifications (unfiltered)
  const { data: allData } = useQuery({
    queryKey: queryKeys.notifications.list(),
    queryFn: () => notificationService.getNotificationsWithStats(),
    enabled: isAuthenticated,
  });

  const notifications = filteredData?.items || [];
  const allNotifications = allData?.items || [];
  const stats = filteredData?.stats || allData?.stats || defaultStats;
  const unreadCount = stats.unread;
  const isLoading = isFilteredLoading;

  const invalidateNotifications = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.notifications.all });
  };

  const markAsReadMutation = useMutation({
    mutationFn: (id: string) => notificationService.markAsRead(id),
    onSuccess: invalidateNotifications,
  });

  const markAsUnreadMutation = useMutation({
    mutationFn: (id: string) => notificationService.markAsUnread(id),
    onSuccess: invalidateNotifications,
  });

  const markAllAsReadMutation = useMutation({
    mutationFn: () => notificationService.markAllAsRead(),
    onSuccess: invalidateNotifications,
  });

  const deleteNotificationMutation = useMutation({
    mutationFn: (id: string) => notificationService.deleteNotification(id),
    onSuccess: invalidateNotifications,
  });

  const clearAllMutation = useMutation({
    mutationFn: () => notificationService.clearAll(),
    onSuccess: invalidateNotifications,
  });

  const createNotificationMutation = useMutation({
    mutationFn: (data: Omit<NotificationItem, 'id' | 'createdAt' | 'read'>) =>
      notificationService.createNotification(data),
    onSuccess: invalidateNotifications,
  });

  const resetNotificationsMutation = useMutation({
    // Seed data lives on the server; resetting only re-reads the list.
    mutationFn: async () => undefined,
    onSuccess: invalidateNotifications,
  });

  const setFiltersHandler: React.Dispatch<React.SetStateAction<NotificationFilters>> = useCallback(
    (action) => {
      const nextFilters = typeof action === 'function' ? action(filters) : action;
      dispatch(setNotificationFilters(nextFilters));
    },
    [dispatch, filters]
  );

  const markAsRead = async (id: string) => {
    try {
      await markAsReadMutation.mutateAsync(id);
      toast.info('Notification marked as read');
    } catch {
      toast.error('Failed to update notification status');
    }
  };

  const markAsUnread = async (id: string) => {
    try {
      await markAsUnreadMutation.mutateAsync(id);
      toast.info('Notification marked as unread');
    } catch {
      toast.error('Failed to update notification status');
    }
  };

  const markAllAsRead = async () => {
    try {
      await markAllAsReadMutation.mutateAsync();
      toast.success('All notifications marked as read');
    } catch {
      toast.error('Failed to mark notifications as read');
    }
  };

  const deleteNotification = async (id: string) => {
    try {
      await deleteNotificationMutation.mutateAsync(id);
      toast.info('Notification removed');
    } catch {
      toast.error('Failed to delete notification');
    }
  };

  const clearAll = async () => {
    try {
      await clearAllMutation.mutateAsync();
      toast.info('Notification history cleared');
    } catch {
      toast.error('Failed to clear notifications');
    }
  };

  const createNotification = async (data: Omit<NotificationItem, 'id' | 'createdAt' | 'read'>) => {
    try {
      const res = await createNotificationMutation.mutateAsync(data);
      toast.success('Notification broadcasted successfully');
      return res;
    } catch {
      toast.error('Failed to create notification');
      return null;
    }
  };

  const refresh = async () => {
    await refetch();
  };

  const resetNotifications = async () => {
    try {
      await resetNotificationsMutation.mutateAsync();
      toast.success('Notifications refreshed from the server');
    } catch {
      toast.error('Failed to reset notifications');
    }
  };

  return (
    <NotificationContext.Provider
      value={{
        notifications,
        allNotifications,
        unreadCount,
        stats,
        filters,
        isLoading,
        setFilters: setFiltersHandler,
        markAsRead,
        markAsUnread,
        markAllAsRead,
        deleteNotification,
        clearAll,
        createNotification,
        refresh,
        resetNotifications,
      }}
    >
      {children}
    </NotificationContext.Provider>
  );
};

export const useNotifications = (): NotificationContextType => {
  const context = useContext(NotificationContext);
  if (!context) {
    return defaultContext;
  }
  return context;
};
