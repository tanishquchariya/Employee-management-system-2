import React from 'react';
import { ModalLayer } from '../../components/ui/ModalLayer';
import { Avatar } from '../../components/ui/Avatar';
import { useNavigate } from 'react-router-dom';
import {
  X,
  Bell,
  Clock,
  ExternalLink,
  Trash2,
  CheckCircle2,
  Circle,
} from 'lucide-react';
import { NotificationItem } from '../../types/notification';
import { categoryIcons, categoryColors } from '../../components/layout/NotificationDropdown';
import { formatTimeAgo } from '../../utils/timeAgo';
import { useNotifications } from '../../context/NotificationContext';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';

interface NotificationDetailModalProps {
  notification: NotificationItem | null;
  onClose: () => void;
}

export const NotificationDetailModal: React.FC<NotificationDetailModalProps> = ({
  notification,
  onClose,
}) => {
  const navigate = useNavigate();
  const { markAsRead, markAsUnread, deleteNotification } = useNotifications();

  if (!notification) return null;

  const IconComp = categoryIcons[notification.category] || Bell;
  const colors = categoryColors[notification.category] || categoryColors.announcement;

  const handleAction = () => {
    if (!notification.read) {
      markAsRead(notification.id);
    }
    if (notification.actionUrl) {
      onClose();
      navigate(notification.actionUrl);
    }
  };

  const handleToggleRead = () => {
    if (notification.read) {
      markAsUnread(notification.id);
    } else {
      markAsRead(notification.id);
    }
  };

  const handleDelete = () => {
    deleteNotification(notification.id);
    onClose();
  };

  return (
    <ModalLayer onClose={onClose} label="Notification details" className="w-full max-w-lg rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-5 relative">
        {/* Close Button */}
        <button aria-label="Close"
          onClick={onClose}
          className="absolute top-5 right-5 text-muted-foreground hover:text-foreground p-1.5 rounded-xl hover:bg-muted transition-colors cursor-pointer"
        >
          <X className="h-5 w-5" />
        </button>

        {/* Category Header Banner */}
        <div className="flex items-start gap-3">
          <div
            className={`p-3 rounded-2xl ${colors.bg} ${colors.text} ${colors.border} border shadow-2xs shrink-0`}
          >
            <IconComp className="h-6 w-6" />
          </div>
          <div className="min-w-0 flex-1 pr-6">
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <span
                className={`text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full ${colors.badgeBg} ${colors.badgeText}`}
              >
                {notification.category}
              </span>

              <Badge
                variant={
                  notification.priority === 'urgent'
                    ? 'destructive'
                    : notification.priority === 'high'
                    ? 'warning'
                    : 'outline'
                }
                className="text-[10px] uppercase font-bold"
              >
                {notification.priority} Priority
              </Badge>

              {!notification.read && (
                <Badge variant="default" className="text-[10px] font-bold bg-primary text-white">
                  Unread
                </Badge>
              )}
            </div>

            <h2 className="text-base sm:text-lg font-black text-foreground leading-snug">
              {notification.title}
            </h2>
            <div className="flex items-center gap-2 text-xs text-muted-foreground mt-1">
              <Clock className="h-3.5 w-3.5" />
              <span>{formatTimeAgo(notification.createdAt)}</span>
              <span>•</span>
              <span>{new Date(notification.createdAt).toLocaleString('en-IN')}</span>
            </div>
          </div>
        </div>

        {/* Main Message Body */}
        <div className="p-4 rounded-2xl bg-muted/40 border border-border/80 text-xs text-foreground/90 leading-relaxed space-y-2">
          <p>{notification.message}</p>
        </div>

        {/* Sender Profile Metadata */}
        {notification.sender && (
          <div className="p-3.5 rounded-2xl bg-card border border-border flex items-center justify-between text-xs">
            <div className="flex items-center gap-3">
              <Avatar name={notification.sender.name} size="lg" className="h-10 w-10 rounded-full border border-border" />
              <div>
                <p className="font-bold text-foreground">{notification.sender.name}</p>
                <p className="text-[11px] text-muted-foreground">{notification.sender.role}</p>
              </div>
            </div>

            <Badge variant="outline" className="text-[10px] font-bold">
              Verified Sender
            </Badge>
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex items-center justify-between pt-2 border-t border-border gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleToggleRead}
              className="rounded-xl text-xs font-semibold"
            >
              {notification.read ? (
                <>
                  <Circle className="h-3.5 w-3.5 mr-1 text-muted-foreground" />
                  <span>Mark as Unread</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 mr-1 text-primary" />
                  <span>Mark as Read</span>
                </>
              )}
            </Button>

            <Button
              variant="ghost"
              size="sm"
              onClick={handleDelete}
              className="rounded-xl text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
            >
              <Trash2 className="h-3.5 w-3.5 mr-1" />
              <span>Delete</span>
            </Button>
          </div>

          {notification.actionUrl && (
            <Button
              size="sm"
              onClick={handleAction}
              className="rounded-xl font-bold flex items-center gap-1.5"
            >
              <span>{notification.actionLabel || 'Go to Related Module'}</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
    </ModalLayer>
  );
};
