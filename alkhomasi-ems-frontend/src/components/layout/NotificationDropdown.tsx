import React, { useState } from 'react';
import { envConfig } from '../../config/env.config';
import { useNavigate } from 'react-router-dom';
import {
  Bell,
  CheckCheck,
  Megaphone,
  IndianRupee,
  Calendar,
  Clock,
  Award,
  ExternalLink,
  Trash2,
  X,
  ChevronRight,
  Inbox,
  Circle,
  Check,
} from 'lucide-react';
import { useNotifications } from '../../context/NotificationContext';
import { NotificationCategory, NotificationItem } from '../../types/notification';
import { formatTimeAgo } from '../../utils/timeAgo';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';

interface NotificationDropdownProps {
  isOpen: boolean;
  onClose: () => void;
}

export const categoryIcons: Record<NotificationCategory, React.ComponentType<{ className?: string }>> = {
  announcement: Megaphone,
  payroll: IndianRupee,
  leave: Calendar,
  attendance: Clock,
  performance: Award,
};

export const categoryColors: Record<
  NotificationCategory,
  { bg: string; text: string; border: string; badgeBg: string; badgeText: string }
> = {
  announcement: {
    bg: 'bg-purple-500/10',
    text: 'text-purple-600 dark:text-purple-400',
    border: 'border-purple-500/20',
    badgeBg: 'bg-purple-500/15',
    badgeText: 'text-purple-700 dark:text-purple-300',
  },
  payroll: {
    bg: 'bg-emerald-500/10',
    text: 'text-emerald-600 dark:text-emerald-400',
    border: 'border-emerald-500/20',
    badgeBg: 'bg-emerald-500/15',
    badgeText: 'text-emerald-700 dark:text-emerald-300',
  },
  leave: {
    bg: 'bg-amber-500/10',
    text: 'text-amber-600 dark:text-amber-400',
    border: 'border-amber-500/20',
    badgeBg: 'bg-amber-500/15',
    badgeText: 'text-amber-700 dark:text-amber-300',
  },
  attendance: {
    bg: 'bg-sky-500/10',
    text: 'text-sky-600 dark:text-sky-400',
    border: 'border-sky-500/20',
    badgeBg: 'bg-sky-500/15',
    badgeText: 'text-sky-700 dark:text-sky-300',
  },
  performance: {
    bg: 'bg-rose-500/10',
    text: 'text-rose-600 dark:text-rose-400',
    border: 'border-rose-500/20',
    badgeBg: 'bg-rose-500/15',
    badgeText: 'text-rose-700 dark:text-rose-300',
  },
};

export const NotificationDropdown: React.FC<NotificationDropdownProps> = ({ isOpen, onClose }) => {
  const navigate = useNavigate();
  const {
    notifications,
    unreadCount,
    markAsRead,
    markAsUnread,
    markAllAsRead,
    deleteNotification,
  } = useNotifications();

  const [tab, setTab] = useState<'all' | 'unread'>('all');

  if (!isOpen) return null;

  const displayList = tab === 'unread' ? notifications.filter((n) => !n.read) : notifications;

  const handleNotificationClick = (item: NotificationItem) => {
    if (!item.read) {
      markAsRead(item.id);
    }
    if (item.actionUrl) {
      onClose();
      navigate(item.actionUrl);
    }
  };

  return (
    <>
      {/* Backdrop overlay */}
      <div className="fixed inset-0 z-40" onClick={onClose} />

      {/* Popover container */}
      {/* On phones the panel spans the viewport; anchored to the bell it ran off the left edge. */}
      <div
        role="dialog"
        aria-label="Notifications"
        className="fixed left-2 right-2 top-16 sm:absolute sm:left-auto sm:top-auto sm:right-0 mt-2 sm:w-96 md:w-[420px] rounded-2xl border border-border bg-card p-0 shadow-2xl z-50 animate-in fade-in zoom-in-95 overflow-hidden"
      >
        {/* Header */}
        <div className="p-4 border-b border-border bg-muted/30 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-xl bg-primary/10 text-primary">
              <Bell className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-extrabold text-sm text-foreground">Notifications</h3>
                {unreadCount > 0 && (
                  <Badge variant="destructive" className="text-[10px] px-2 py-0.5 font-extrabold">
                    {unreadCount} Unread
                  </Badge>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground">{envConfig.appTitle} Realtime Feed</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {unreadCount > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={markAllAsRead}
                className="text-xs h-8 px-2 text-primary hover:bg-primary/10 font-bold"
                title="Mark all notifications as read"
              >
                <CheckCheck className="h-3.5 w-3.5 mr-1" />
                <span className="hidden sm:inline">Mark All Read</span>
              </Button>
            )}
            <button aria-label="Close notifications"
              onClick={onClose}
              className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Tab Filters */}
        <div className="flex items-center justify-between px-4 py-2 border-b border-border/60 bg-card/50 text-xs">
          <div className="flex items-center gap-1 bg-muted/60 p-1 rounded-xl">
            <button
              onClick={() => setTab('all')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                tab === 'all'
                  ? 'bg-background text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              All ({notifications.length})
            </button>
            <button
              onClick={() => setTab('unread')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                tab === 'unread'
                  ? 'bg-background text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <span>Unread</span>
              {unreadCount > 0 && (
                <span className="h-1.5 w-1.5 rounded-full bg-rose-500 animate-pulse" />
              )}
            </button>
          </div>

          <button
            onClick={() => {
              onClose();
              navigate('/notifications');
            }}
            className="text-[11px] font-bold text-primary hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            Full Page <ChevronRight className="h-3 w-3" />
          </button>
        </div>

        {/* List */}
        <div className="divide-y divide-border/50 max-h-[380px] overflow-y-auto scrollbar-thin">
          {displayList.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-3">
              <div className="h-12 w-12 rounded-full bg-muted flex items-center justify-center mx-auto text-muted-foreground">
                <Inbox className="h-6 w-6" />
              </div>
              <p className="text-xs font-bold text-foreground">No notifications found</p>
              <p className="text-[11px] text-muted-foreground max-w-xs mx-auto">
                {tab === 'unread'
                  ? "You're all caught up! No unread notifications right now."
                  : 'Your notification list is empty.'}
              </p>
            </div>
          ) : (
            displayList.slice(0, 6).map((item) => {
              const IconComp = categoryIcons[item.category] || Bell;
              const colors = categoryColors[item.category] || categoryColors.announcement;

              return (
                <div
                  key={item.id}
                  className={`p-3.5 transition-all group relative border-l-4 ${
                    !item.read
                      ? 'bg-primary/5 border-l-primary hover:bg-primary/10'
                      : 'bg-card border-l-transparent hover:bg-muted/40'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    {/* Category Icon */}
                    <div
                      className={`p-2 rounded-xl shrink-0 ${colors.bg} ${colors.text} ${colors.border} border shadow-2xs mt-0.5`}
                    >
                      <IconComp className="h-4 w-4" />
                    </div>

                    {/* Content */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {!item.read && (
                            <span className="h-2 w-2 rounded-full bg-primary shrink-0 motion-safe:animate-pulse" aria-hidden="true" />
                          )}
                          <button
                            type="button"
                            onClick={() => handleNotificationClick(item)}
                            className={`text-xs font-bold truncate cursor-pointer text-left hover:text-primary transition-colors rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                              !item.read ? 'text-foreground font-black' : 'text-foreground/80'
                            }`}
                          >
                            {item.title}
                          </button>
                        </div>
                        <span className="text-[10px] text-muted-foreground font-medium shrink-0">
                          {formatTimeAgo(item.createdAt)}
                        </span>
                      </div>

                      <p
                        onClick={() => handleNotificationClick(item)}
                        className="text-[11px] text-muted-foreground line-clamp-2 leading-snug cursor-pointer hover:text-foreground transition-colors"
                      >
                        {item.message}
                      </p>

                      {/* Category Badge & Actions */}
                      <div className="flex items-center justify-between mt-2 pt-1 border-t border-border/30">
                        <span
                          className={`text-[9px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full ${colors.badgeBg} ${colors.badgeText}`}
                        >
                          {item.category}
                        </span>

                        <div className="flex items-center gap-1">
                          {item.actionUrl && (
                            <button
                              onClick={() => handleNotificationClick(item)}
                              className="text-[10px] font-bold text-primary hover:underline inline-flex items-center gap-1 cursor-pointer px-1.5 py-0.5 rounded hover:bg-primary/10"
                            >
                              <span>{item.actionLabel || 'View'}</span>
                              <ExternalLink className="h-2.5 w-2.5" />
                            </button>
                          )}

                          <button
                            onClick={() => (item.read ? markAsUnread(item.id) : markAsRead(item.id))}
                            className="p-1 text-muted-foreground hover:text-foreground rounded hover:bg-muted cursor-pointer"
                            title={item.read ? 'Mark as unread' : 'Mark as read'}
                            aria-label={item.read ? 'Mark as unread' : 'Mark as read'}
                          >
                            {item.read ? <Circle className="h-3 w-3" /> : <Check className="h-3 w-3 text-primary" />}
                          </button>

                          <button aria-label="Delete notification"
                            onClick={() => deleteNotification(item.id)}
                            className="p-1 text-muted-foreground hover:text-rose-600 dark:hover:text-rose-400 rounded hover:bg-rose-500/10 cursor-pointer"
                            title="Delete notification"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="p-3 border-t border-border bg-muted/20 text-center">
          <button
            onClick={() => {
              onClose();
              navigate('/notifications');
            }}
            className="w-full py-2 text-xs font-bold text-primary bg-primary/10 hover:bg-primary/20 rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
          >
            <span>Open Notification Center</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </>
  );
};
