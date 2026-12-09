import React from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  Check,
  Clock,
  XCircle,
  MessageSquare,
} from 'lucide-react';

import { leaveService } from '../../services/leave.service';
import type { LeaveNotification } from '../../types/leave';
import { queryKeys } from '../../lib/queryKeys';
import { useAuth } from '../../context/AuthContext';
import { Dialog } from '../../components/ui/Dialog';
import { Button } from '../../components/ui/Button';
import { DataLoadError } from '../../components/common/StateView';
import { APP_LOCALE, APP_TIME_ZONE } from '../../config/locale';

interface LeaveNotificationsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  /** Opens the request a notification is about. */
  onOpenRequest?: (leaveRequestId: string) => void;
}

/** An ISO timestamp as an IST date and time. */
function when(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(APP_LOCALE, {
    timeZone: APP_TIME_ZONE, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(d);
}

export const LeaveNotificationsDrawer: React.FC<LeaveNotificationsDrawerProps> = ({
  isOpen,
  onClose,
  onOpenRequest,
}) => {
  const queryClient = useQueryClient();
  const { currentUser } = useAuth();

  const queryKey = queryKeys.leave.notifications();

  const { data: notifications = [] , isError: loadFailed, refetch: retryLoad } = useQuery({
    queryKey,
    queryFn: () => leaveService.getLeaveNotifications(),
    enabled: isOpen && !!currentUser?.id,
  });

  const markReadMutation = useMutation({
    meta: { suppressToast: true },
    mutationFn: (id: string) => leaveService.markLeaveNotificationRead(id),
    onMutate: async (id: string) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<LeaveNotification[]>(queryKey);
      if (previous) {
        queryClient.setQueryData(
          queryKey,
          previous.map((n) => (n.id === id ? { ...n, read: true } : n))
        );
      }
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(queryKey, context.previous);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey });
    },
  });

  const getNotifIcon = (type: string) => {
    switch (type) {
      case 'approved':
        return <Check className="h-4 w-4 text-emerald-500" />;
      case 'rejected':
        return <XCircle className="h-4 w-4 text-rose-500" />;
      case 'comment':
        return <MessageSquare className="h-4 w-4 text-sky-500" />;
      case 'applied':
        return <Clock className="h-4 w-4 text-amber-500" />;
      default:
        return <Bell className="h-4 w-4 text-primary" />;
    }
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title="Leave Activity & System Notifications"
      description="Live updates on your leave applications, approval progress, and manager comments."
      maxWidth="md"
    >
    <DataLoadError show={loadFailed} what="Leave notifications" onRetry={() => { void retryLoad(); }} className="mb-4" />
      <div className="space-y-3 py-2 text-xs">
        {notifications.length === 0 ? (
          <div className="py-8 text-center text-muted-foreground space-y-2">
            <Bell className="h-8 w-8 mx-auto stroke-1 text-muted-foreground/50" />
            <p className="font-medium">No leave notifications available.</p>
          </div>
        ) : (
          <div className="space-y-2 max-h-96 overflow-y-auto pr-1 divide-y">
            {notifications.map((n) => (
              <button
                type="button"
                key={n.id}
                onClick={() => {
                  if (!n.read) markReadMutation.mutate(n.id);
                  onOpenRequest?.(n.leaveRequestId);
                }}
                aria-label={`${n.read ? '' : 'Unread: '}${n.title}. ${n.message}`}
                className={`w-full text-left p-3 rounded-lg flex items-start gap-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  n.read ? 'bg-card/40 hover:bg-muted/30' : 'bg-primary/5 border border-primary/20 font-medium'
                }`}
              >
                <div className="p-2 rounded-lg bg-background border shrink-0 mt-0.5" aria-hidden="true">
                  {getNotifIcon(n.type)}
                </div>
                <div className="flex-1 min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-foreground text-xs">{n.title}</span>
                    <span className="text-[10px] text-muted-foreground">{when(n.createdAt)}</span>
                  </div>
                  <p className="text-xs text-muted-foreground leading-snug break-words">{n.message}</p>
                </div>
                {!n.read && (
                  <span className="w-2 h-2 rounded-full bg-primary shrink-0 self-center" aria-hidden="true" />
                )}
              </button>
            ))}
          </div>
        )}

        <div className="flex justify-end pt-3 border-t">
          <Button variant="outline" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Dialog>
  );
};
