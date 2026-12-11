import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../../services/api/client";
import { queryKeys } from "../../lib/queryKeys";
import { toast } from "../../context/ToastContext";
import { Avatar } from "../../components/ui/Avatar";
import { useNavigate } from "react-router-dom";
import {
  Bell,
  CheckCheck,
  Search,
  Megaphone,
  IndianRupee,
  Calendar,
  Clock,
  Award,
  Trash2,
  RefreshCw,
  Plus,
  ExternalLink,
  CheckCircle2,
  Circle,
  Inbox,
  ArrowUpDown,
  Layers,
  X,
} from "lucide-react";
import { useNotifications } from "../../context/NotificationContext";
import {
  NotificationCategory,
  NotificationItem,
  NotificationPriority,
} from "../../types/notification";
import {
  categoryIcons,
  categoryColors,
} from "../../components/layout/NotificationDropdown";
import { formatTimeAgo } from "../../utils/timeAgo";
import { CreateAnnouncementModal } from "./CreateAnnouncementModal";
import { NotificationDetailModal } from "./NotificationDetailModal";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Skeleton } from "../../components/ui/Skeleton";

export const NotificationPage: React.FC = () => {
  const navigate = useNavigate();
  const {
    notifications,
    unreadCount,
    stats,
    filters,
    setFilters,
    markAsRead,
    markAsUnread,
    markAllAsRead,
    deleteNotification,
    resetNotifications,
    isLoading,
  } = useNotifications();

  // Selected notifications for bulk actions
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Modal states
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [activeDetailNotif, setActiveDetailNotif] =
    useState<NotificationItem | null>(null);

  // Sorting order
  const [sortOrder, setSortOrder] = useState<"newest" | "oldest">("newest");

  // Multi-select helpers
  const toggleSelectAll = () => {
    if (selectedIds.length === notifications.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(notifications.map((n) => n.id));
    }
  };

  const toggleSelect = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id],
    );
  };

  /*
   * Bulk actions run in parallel with allSettled: one failure no longer stops
   * the rest, failures are reported once, and failed items stay selected so
   * the user can retry them.
   */
  const queryClient = useQueryClient();
  const [isBulkRunning, setIsBulkRunning] = useState(false);
  const runBulk = async (
    action: (id: string) => Promise<unknown>,
    verb: { done: string; failed: string },
  ) => {
    const ids = [...selectedIds];
    if (!ids.length) return;
    setIsBulkRunning(true);
    try {
      const results = await Promise.allSettled(ids.map((id) => action(id)));
      const failedIds = ids.filter((_, i) => results[i].status === "rejected");
      const okCount = ids.length - failedIds.length;
      setSelectedIds(failedIds);
      if (failedIds.length === 0) {
        toast.success(`${okCount} notification(s) ${verb.done}`);
      } else {
        toast.error(
          `${failedIds.length} of ${ids.length} notification(s) could not be ${verb.failed}`,
          "They are still selected so you can try again.",
        );
      }
    } finally {
      setIsBulkRunning(false);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.notifications.all,
      });
    }
  };

  const handleBulkMarkRead = () =>
    runBulk((id) => apiClient.patch(`/notifications/${id}/read`, {}), {
      done: "marked as read",
      failed: "marked as read",
    });

  const handleBulkDelete = () =>
    runBulk((id) => apiClient.delete(`/notifications/${id}`), {
      done: "deleted",
      failed: "deleted",
    });

  // Sort notification list
  const sortedNotifications = [...notifications].sort((a, b) => {
    const timeA = new Date(a.createdAt).getTime();
    const timeB = new Date(b.createdAt).getTime();
    return sortOrder === "newest" ? timeB - timeA : timeA - timeB;
  });

  return (
    <div className="space-y-6 pb-12 animate-in fade-in">
      {/* Top Banner / Title Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-border/80 pb-5">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2.5 rounded-2xl bg-primary/10 text-primary border border-primary/20 shadow-2xs">
              <Bell className="h-6 w-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-2xl font-black text-foreground tracking-tight">
                  Notification Center
                </h1>
                {unreadCount > 0 && (
                  <Badge
                    variant="destructive"
                    className="font-extrabold text-xs px-2.5 py-0.5"
                  >
                    {unreadCount} Unread
                  </Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Centralized real-time hub for Announcements, Payroll, Leave,
                Attendance & Performance
              </p>
            </div>
          </div>
        </div>

        {/* Global Action Controls */}
        <div className="flex items-center gap-2 flex-wrap">
          {unreadCount > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={markAllAsRead}
              className="rounded-xl text-xs font-bold border-primary/30 text-primary hover:bg-primary/10"
            >
              <CheckCheck className="h-3.5 w-3.5 mr-1.5" />
              <span>Mark All Read</span>
            </Button>
          )}

          <Button
            size="sm"
            onClick={() => setIsCreateModalOpen(true)}
            className="rounded-xl font-bold text-xs flex items-center gap-1.5 shadow-2xs"
          >
            <Plus className="h-4 w-4" />
            <span>Broadcast Announcement</span>
          </Button>

          <Button
            aria-label="Refresh notifications"
            variant="ghost"
            size="sm"
            onClick={resetNotifications}
            className="rounded-xl text-xs text-muted-foreground hover:text-foreground"
            title="Refresh notifications"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Analytics KPI Metric Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3">
        {/* Total Card */}
        <div
          onClick={() =>
            setFilters({ ...filters, category: "all", status: "all" })
          }
          className={`p-3.5 rounded-2xl border transition-all cursor-pointer ${
            filters.category === "all" && filters.status === "all"
              ? "bg-card border-primary ring-2 ring-primary/20 shadow-sm"
              : "bg-card/60 border-border hover:bg-card"
          }`}
        >
          <p className="text-[10px] font-bold uppercase text-muted-foreground">
            Total Feed
          </p>
          <div className="flex items-baseline justify-between mt-1">
            <h2 className="text-xl font-black text-foreground">
              {stats.total}
            </h2>
            <Layers className="h-4 w-4 text-muted-foreground" />
          </div>
        </div>

        {/* Unread Card */}
        <div
          onClick={() => setFilters({ ...filters, status: "unread" })}
          className={`p-3.5 rounded-2xl border transition-all cursor-pointer ${
            filters.status === "unread"
              ? "bg-rose-500/10 border-rose-500/30 ring-2 ring-rose-500/20 shadow-sm"
              : "bg-card/60 border-border hover:bg-card"
          }`}
        >
          <p className="text-[10px] font-bold uppercase text-rose-600 dark:text-rose-400">
            Unread Alert
          </p>
          <div className="flex items-baseline justify-between mt-1">
            <h2 className="text-xl font-black text-rose-600 dark:text-rose-400">
              {stats.unread}
            </h2>
            <span className="h-2 w-2 rounded-full bg-rose-500 animate-ping" />
          </div>
        </div>

        {/* Announcement Category Card */}
        <div
          onClick={() =>
            setFilters({
              ...filters,
              category:
                filters.category === "announcement" ? "all" : "announcement",
            })
          }
          className={`p-3.5 rounded-2xl border transition-all cursor-pointer ${
            filters.category === "announcement"
              ? "bg-purple-500/10 border-purple-500/30 ring-2 ring-purple-500/20"
              : "bg-card/60 border-border hover:bg-card"
          }`}
        >
          <p className="text-[10px] font-bold uppercase text-purple-600 dark:text-purple-400">
            Announcement
          </p>
          <div className="flex items-baseline justify-between mt-1">
            <h2 className="text-xl font-black text-purple-600 dark:text-purple-400">
              {stats.byCategory.announcement}
            </h2>
            <Megaphone className="h-4 w-4 text-purple-500" />
          </div>
        </div>

        {/* Payroll Category Card */}
        <div
          onClick={() =>
            setFilters({
              ...filters,
              category: filters.category === "payroll" ? "all" : "payroll",
            })
          }
          className={`p-3.5 rounded-2xl border transition-all cursor-pointer ${
            filters.category === "payroll"
              ? "bg-emerald-500/10 border-emerald-500/30 ring-2 ring-emerald-500/20"
              : "bg-card/60 border-border hover:bg-card"
          }`}
        >
          <p className="text-[10px] font-bold uppercase text-emerald-600 dark:text-emerald-400">
            Payroll
          </p>
          <div className="flex items-baseline justify-between mt-1">
            <h2 className="text-xl font-black text-emerald-600 dark:text-emerald-400">
              {stats.byCategory.payroll}
            </h2>
            <IndianRupee className="h-4 w-4 text-emerald-500" />
          </div>
        </div>

        {/* Leave Category Card */}
        <div
          onClick={() =>
            setFilters({
              ...filters,
              category: filters.category === "leave" ? "all" : "leave",
            })
          }
          className={`p-3.5 rounded-2xl border transition-all cursor-pointer ${
            filters.category === "leave"
              ? "bg-amber-500/10 border-amber-500/30 ring-2 ring-amber-500/20"
              : "bg-card/60 border-border hover:bg-card"
          }`}
        >
          <p className="text-[10px] font-bold uppercase text-amber-600 dark:text-amber-400">
            Leave
          </p>
          <div className="flex items-baseline justify-between mt-1">
            <h2 className="text-xl font-black text-amber-600 dark:text-amber-400">
              {stats.byCategory.leave}
            </h2>
            <Calendar className="h-4 w-4 text-amber-500" />
          </div>
        </div>

        {/* Attendance */}
        <div
          onClick={() =>
            setFilters({
              ...filters,
              category:
                filters.category === "attendance" ? "all" : "attendance",
            })
          }
          className={`p-3.5 rounded-2xl border transition-all cursor-pointer ${
            filters.category === "attendance"
              ? "bg-sky-500/10 border-sky-500/30 ring-2 ring-sky-500/20"
              : "bg-card/60 border-border hover:bg-card"
          }`}
        >
          <p className="text-[10px] font-bold uppercase text-sky-600 dark:text-sky-400">
            Attendance
          </p>
          <div className="flex items-baseline justify-between mt-1">
            <h2 className="text-xl font-black text-sky-600 dark:text-sky-400">
              {stats.byCategory.attendance}
            </h2>
            <Clock className="h-4 w-4 text-sky-500" />
          </div>
        </div>

        {/* Persormace */}
        <div
          onClick={() =>
            setFilters({
              ...filters,
              category: filters.category === "performance" ? "all" : "performance",
            })
          }
          className={`p-3.5 rounded-2xl border transition-all cursor-pointer ${
            filters.category === "performance"
              ? "bg-amber-500/10 border-amber-500/30 ring-2 ring-amber-500/20"
              : "bg-card/60 border-border hover:bg-card"
          }`}
        >
          <p className="text-[10px] font-bold uppercase text-amber-600 dark:text-amber-400">
            Performance
          </p>
          <div className="flex items-baseline justify-between mt-1">
            <h2 className="text-xl font-black text-amber-600 dark:text-amber-400">
              {stats.byCategory.performance}
            </h2>
            <Calendar className="h-4 w-4 text-amber-500" />
          </div>
        </div>
      </div>

      {/* Filter Toolbar & Search Bar */}
      <div className="p-4 rounded-3xl border border-border bg-card space-y-3 shadow-2xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          {/* Search Box */}
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-2.5 h-4 w-4 text-muted-foreground pointer-events-none" />
            <input
              type="text"
              placeholder="Search notifications by title, message, or sender..."
              value={filters.search || ""}
              onChange={(e) =>
                setFilters({ ...filters, search: e.target.value })
              }
              className="w-full bg-background border border-input rounded-2xl pl-10 pr-9 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary transition-all"
            />
            {filters.search && (
              <button
                aria-label="Clear search"
                onClick={() => setFilters({ ...filters, search: "" })}
                className="absolute right-3 top-2.5 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* Status Tabs */}
          <div className="flex items-center gap-1 bg-muted/50 p-1 rounded-2xl border border-border/60 text-xs shrink-0">
            <button
              onClick={() => setFilters({ ...filters, status: "all" })}
              className={`px-3 py-1.5 rounded-xl font-bold transition-all cursor-pointer ${
                filters.status === "all"
                  ? "bg-background text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              All Status ({stats.total})
            </button>
            <button
              onClick={() => setFilters({ ...filters, status: "unread" })}
              className={`px-3 py-1.5 rounded-xl font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                filters.status === "unread"
                  ? "bg-background text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <span>Unread</span>
              {stats.unread > 0 && (
                <Badge
                  variant="destructive"
                  className="text-[9px] px-1.5 py-0 font-extrabold"
                >
                  {stats.unread}
                </Badge>
              )}
            </button>
            <button
              onClick={() => setFilters({ ...filters, status: "read" })}
              className={`px-3 py-1.5 rounded-xl font-bold transition-all cursor-pointer ${
                filters.status === "read"
                  ? "bg-background text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Read ({stats.read})
            </button>
          </div>
        </div>

        {/* Category Pills & Priority Filters */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-border/50 text-xs">
          {/* Categories */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 scrollbar-none">
            <span className="text-[11px] font-bold text-muted-foreground uppercase mr-1 shrink-0">
              Category:
            </span>
            {[
              { id: "all", label: "All" },
              { id: "announcement", label: "Announcement", icon: Megaphone },
              { id: "payroll", label: "Payroll", icon: IndianRupee },
              { id: "leave", label: "Leave", icon: Calendar },
              { id: "attendance", label: "Attendance", icon: Clock },
              { id: "performance", label: "Performance", icon: Award },
            ].map((cat) => {
              const Icon = cat.icon;
              const isSelected = (filters.category || "all") === cat.id;
              return (
                <button
                  key={cat.id}
                  onClick={() =>
                    setFilters({
                      ...filters,
                      category: cat.id as NotificationCategory | "all",
                    })
                  }
                  className={`px-3 py-1 rounded-xl font-semibold transition-all cursor-pointer shrink-0 flex items-center gap-1.5 border ${
                    isSelected
                      ? "bg-primary text-primary-foreground border-primary shadow-2xs font-bold"
                      : "bg-card border-border text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                  }`}
                >
                  {Icon && <Icon className="h-3.5 w-3.5" />}
                  <span>{cat.label}</span>
                </button>
              );
            })}
          </div>

          {/* Priority & Order Selectors */}
          <div className="flex items-center gap-2 shrink-0">
            <select
              value={filters.priority || "all"}
              onChange={(e) =>
                setFilters({
                  ...filters,
                  priority: e.target.value as NotificationPriority | "all",
                })
              }
              className="bg-background border border-input rounded-xl px-2.5 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <option value="all">All Priorities</option>
              <option value="urgent">Urgent</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>

            <button
              onClick={() =>
                setSortOrder(sortOrder === "newest" ? "oldest" : "newest")
              }
              className="flex items-center gap-1 px-2.5 py-1 rounded-xl border border-input bg-background hover:bg-accent text-xs font-semibold cursor-pointer"
            >
              <ArrowUpDown className="h-3.5 w-3.5 text-muted-foreground" />
              <span>
                {sortOrder === "newest" ? "Newest First" : "Oldest First"}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Bulk Action Bar (when selected) */}
      {selectedIds.length > 0 && (
        <div className="p-3 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-between text-xs animate-in fade-in">
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={selectedIds.length === sortedNotifications.length}
              onChange={toggleSelectAll}
              aria-label="Select all notifications"
              className="rounded text-primary focus:ring-primary h-4 w-4"
            />
            <span className="font-bold text-foreground">
              {selectedIds.length} item(s) selected
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={handleBulkMarkRead}
              disabled={isBulkRunning}
              className="h-8 text-xs font-bold rounded-xl"
            >
              <CheckCheck className="h-3.5 w-3.5 mr-1" />
              <span>Mark Read</span>
            </Button>
            <Button
              size="sm"
              variant="destructive"
              onClick={handleBulkDelete}
              disabled={isBulkRunning}
              className="h-8 text-xs font-bold rounded-xl"
            >
              <Trash2 className="h-3.5 w-3.5 mr-1" />
              <span>Delete Selected</span>
            </Button>
          </div>
        </div>
      )}

      {/* Main Notification Grid / List */}
      <div className="space-y-3">
        {isLoading ? (
          <div className="space-y-3">
            {[1, 2, 3, 4, 5].map((n) => (
              <div
                key={n}
                className="p-4 rounded-2xl border bg-card/60 flex items-start gap-4"
              >
                <Skeleton className="h-10 w-10 rounded-full shrink-0" />
                <div className="space-y-2 flex-1">
                  <Skeleton className="h-4 w-1/3" />
                  <Skeleton className="h-3 w-3/4" />
                </div>
                <Skeleton className="h-6 w-16 rounded-full shrink-0" />
              </div>
            ))}
          </div>
        ) : sortedNotifications.length === 0 ? (
          <div className="p-12 rounded-3xl border border-border bg-card text-center space-y-3">
            <div className="h-14 w-14 rounded-full bg-muted/60 flex items-center justify-center mx-auto text-muted-foreground">
              <Inbox className="h-7 w-7" />
            </div>
            <h3 className="text-sm font-bold text-foreground">
              No Notifications Found
            </h3>
            <p className="text-xs text-muted-foreground max-w-sm mx-auto">
              There are no notifications matching your active search query or
              status/category filters.
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                setFilters({
                  search: "",
                  category: "all",
                  status: "all",
                  priority: "all",
                })
              }
              className="rounded-xl text-xs font-bold"
            >
              Reset Filters
            </Button>
          </div>
        ) : (
          sortedNotifications.map((item) => {
            const IconComp = categoryIcons[item.category] || Bell;
            const colors =
              categoryColors[item.category] || categoryColors.announcement;
            const isSelected = selectedIds.includes(item.id);

            return (
              <div
                key={item.id}
                onClick={() => setActiveDetailNotif(item)}
                className={`p-4 rounded-3xl border transition-all cursor-pointer group relative hover:shadow-md ${
                  !item.read
                    ? "bg-primary/5 border-primary/30 ring-1 ring-primary/20"
                    : "bg-card border-border/80 hover:bg-card/90"
                } ${isSelected ? "ring-2 ring-primary bg-primary/10" : ""}`}
              >
                <div className="flex items-start gap-3.5">
                  {/* Select Checkbox */}
                  <div
                    className="pt-1"
                    onClick={(e) => toggleSelect(item.id, e)}
                  >
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => {}}
                      aria-label={`Select notification: ${item.title}`}
                      className="rounded text-primary focus:ring-primary h-4 w-4 cursor-pointer"
                    />
                  </div>

                  {/* Category Icon */}
                  <div
                    className={`p-3 rounded-2xl ${colors.bg} ${colors.text} ${colors.border} border shadow-2xs shrink-0 mt-0.5`}
                  >
                    <IconComp className="h-5 w-5" />
                  </div>

                  {/* Body Content */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-3 mb-1">
                      <div className="flex items-center gap-2 flex-wrap min-w-0">
                        {!item.read && (
                          <span className="h-2.5 w-2.5 rounded-full bg-primary shrink-0 animate-pulse" />
                        )}
                        <h3
                          className={`text-sm leading-snug truncate ${
                            !item.read
                              ? "font-black text-foreground"
                              : "font-bold text-foreground/80"
                          }`}
                        >
                          {item.title}
                        </h3>

                        <span
                          className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full ${colors.badgeBg} ${colors.badgeText}`}
                        >
                          {item.category}
                        </span>

                        <Badge
                          variant={
                            item.priority === "urgent"
                              ? "destructive"
                              : item.priority === "high"
                                ? "warning"
                                : "outline"
                          }
                          className="text-[9px] font-extrabold uppercase px-1.5 py-0"
                        >
                          {item.priority}
                        </Badge>
                      </div>

                      <span className="text-[11px] text-muted-foreground font-medium shrink-0">
                        {formatTimeAgo(item.createdAt)}
                      </span>
                    </div>

                    <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed mb-2">
                      {item.message}
                    </p>

                    {/* Sender & Quick Action Toolbar */}
                    <div className="flex items-center justify-between pt-2 border-t border-border/40 text-xs">
                      {item.sender ? (
                        <div className="flex items-center gap-2">
                          <Avatar
                            name={item.sender.name}
                            size="md"
                            className="h-5 w-5 rounded-full border border-border"
                          />
                          <span className="text-[11px] font-bold text-foreground">
                            {item.sender.name}
                          </span>
                          <span className="text-[10px] text-muted-foreground hidden sm:inline">
                            • {item.sender.role}
                          </span>
                        </div>
                      ) : (
                        <div />
                      )}

                      <div
                        className="flex items-center gap-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {item.actionUrl && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              if (!item.read) markAsRead(item.id);
                              navigate(item.actionUrl!);
                            }}
                            className="h-7 px-2 text-xs font-bold text-primary hover:bg-primary/10 rounded-xl"
                          >
                            <span>{item.actionLabel || "View"}</span>
                            <ExternalLink className="h-3 w-3 ml-1" />
                          </Button>
                        )}

                        <button
                          onClick={() =>
                            item.read
                              ? markAsUnread(item.id)
                              : markAsRead(item.id)
                          }
                          className="p-1.5 text-muted-foreground hover:text-foreground rounded-lg hover:bg-muted transition-colors cursor-pointer"
                          title={item.read ? "Mark as unread" : "Mark as read"}
                        >
                          {item.read ? (
                            <Circle className="h-4 w-4" />
                          ) : (
                            <CheckCircle2 className="h-4 w-4 text-primary" />
                          )}
                        </button>

                        <button
                          aria-label="Delete notification"
                          onClick={() => deleteNotification(item.id)}
                          className="p-1.5 text-muted-foreground hover:text-rose-600 dark:hover:text-rose-400 rounded-lg hover:bg-rose-500/10 transition-colors cursor-pointer"
                          title="Delete notification"
                        >
                          <Trash2 className="h-4 w-4" />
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

      {/* Broadcast Announcement Modal */}
      <CreateAnnouncementModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
      />

      {/* Detail Inspector Modal */}
      <NotificationDetailModal
        notification={activeDetailNotif}
        onClose={() => setActiveDetailNotif(null)}
      />
    </div>
  );
};
