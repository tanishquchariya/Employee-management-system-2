import React, { useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { leaveService } from '../../../services/leave.service';
import { Avatar } from '../../../components/ui/Avatar';
import {
  UserPlus,
  CalendarDays,
  Megaphone,
  Cake,
  CheckCircle2,
  XCircle,
  Plus,
  UserCheck,
  ChevronRight,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { useNavigate } from 'react-router-dom';
import { useToast } from '../../../context/ToastContext';
import { useQuery } from '@tanstack/react-query';
import { dashboardService } from '../../../services/dashboard.service';
import { FnfDashboardCard } from './FnfDashboardCard';
import { DataLoadError } from '../../../components/common/StateView';
import { KpiSkeleton } from './KpiSkeleton';
import { EmploymentStatusBadge, ProbationBadge } from '../../employees/components/EmploymentBadges';
import { formatDate } from '../../../lib/utils';
import { presentToday, celebrationsWithin, countLabel, type AttendanceToday } from '../dashboardFigures';
import { DeclineLeaveDialog } from './DeclineLeaveDialog';
import { backDatedBadge } from '../../leave/leaveStatus';





// Sourced from GET /dashboard; absent blocks render empty rather than fake.
const EMPTY: never[] = [];

export const HRAdminDashboard: React.FC = () => {
  const { currentUser } = useAuth();
  const queryClient = useQueryClient();
  const { data: dashboard , isError: loadFailed, isLoading: dashboardLoading, refetch: retryLoad } = useQuery({
    queryKey: ['dashboard', 'HRAdminDashboard'],
    queryFn: () => dashboardService.getDashboard(),
    staleTime: 60_000,
  });

  const initialNewEmployees = dashboard?.newJoiners ?? EMPTY;
  const birthdaysAndAnniversaries = dashboard?.celebrations ?? EMPTY;
  const announcements = dashboard?.announcements ?? EMPTY;

  const navigate = useNavigate();
  const { addToast } = useToast();
  /*
   * Requests decided here are hidden at once; the list itself comes from the
   * query. It was copied into state on the first render — before the data had
   * arrived — so the card said "0 Requests" for as long as the page was open.
   */
  const [decidedIds, setDecidedIds] = useState<string[]>([]);
  const [declining, setDeclining] = useState<{ id: string; employee: string; dates?: string } | null>(null);
  const pendingLeaves = (dashboard?.pendingLeaveRequests ?? EMPTY).filter((l) => !decidedIds.includes(l.id));
  // The queue lists the latest ten; the count is the whole queue.
  const pendingCount = dashboard?.leaveQueue
    ? Math.max(0, dashboard.leaveQueue.pendingApprovals - (dashboard.pendingLeaveRequests ?? EMPTY).filter((l) => decidedIds.includes(l.id)).length)
    : null;
  const attendance = presentToday(dashboard?.attendanceToday as Partial<AttendanceToday> | undefined);
  const newHiresThisMonth = dashboard?.organisation?.newJoinersThisMonth ?? null;
  const celebrationsThisWeek = celebrationsWithin(dashboard?.celebrations, 6);

  /*
   * ─────────────────────────────────────────────────────────────────────
   * THESE BUTTONS APPROVED AND REJECTED NOTHING.
   *
   * Both handlers removed the row from LOCAL STATE and raised a toast. No
   * request was made. The rows are real — `dashboard.pendingLeaveRequests`
   * comes from the API — so an HR administrator clicked Approve on a real
   * leave request, watched it disappear, read "approved successfully.
   * Notification email sent", and left an employee's leave pending. The row
   * came back on the next page load, by which time the decision had been made
   * in somebody's head and not in the system.
   *
   * The worst of the eight controls of this kind found so far, because the two
   * halves disagree silently and for as long as nobody reloads.
   *
   * `leaveService.managerApproveLeave` already existed and posts a decision
   * with a real approver id — the engine's self-approval guard depends on that
   * id being real, so it is taken from the signed-in user rather than defaulted.
   * ─────────────────────────────────────────────────────────────────────
   */
  const decide = useMutation({
    mutationFn: ({ id, action, reason }: { id: string; action: 'Approve' | 'Reject'; reason?: string; employee?: string }) => {
      const approverId = currentUser?.employeeId ?? '';
      if (!approverId) {
        return Promise.reject(new Error(
          'Your account is not linked to an employee record, so a decision cannot be attributed to you.'
        ));
      }
      return action === 'Approve'
        ? leaveService.managerApproveLeave(id, currentUser?.name ?? '', approverId)
        : leaveService.managerRejectLeave(id, currentUser?.name ?? '', approverId, reason);
    },
    onSuccess: (_result, { id, action, employee }) => {
      /* Removed from the list only once the server has accepted. The previous
       * order removed it first, which is what made the failure invisible. */
      setDecidedIds((prev) => [...prev, id]);
      setDeclining(null);
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['leave'] });
      addToast({
        title: action === 'Approve' ? 'Leave approved' : 'Leave declined',
        message: `${employee ? `${employee}'s request` : 'The request'} is no longer pending; the decision has been recorded.`,
        type: action === 'Approve' ? 'success' : 'info',
      });
    },
    onError: (err: unknown) =>
      addToast({
        title: 'Decision not recorded',
        message: err instanceof Error ? err.message : 'The server refused the decision. The request is still pending.',
        type: 'error',
      }),
  });

  const handleApproveLeave = (id: string, employee: string) => {
    if (!decide.isPending) decide.mutate({ id, action: 'Approve', employee });
  };

  return (
    <div className="space-y-6">
    <DataLoadError show={loadFailed} what="Your dashboard" onRetry={() => { void retryLoad(); }} className="mb-4" />
      <FnfDashboardCard fnf={dashboard?.fnf} />
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-card p-5 rounded-2xl border shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            {/* The signed-in role, not the dashboard variant. An HR Executive viewing
              this saw "HR Admin & Talent Operations" and reasonably concluded they
              had been given the wrong account. */}
            {currentUser?.role && <Badge variant="default" className="bg-emerald-600 text-white">{currentUser.role}</Badge>}
            <span className="text-xs text-muted-foreground">&bull; Active Hiring & Onboarding Portal</span>
          </div>
          <h2 className="text-xl font-black text-foreground mt-1">
            Workforce Command & People Ops
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Monitor new employee onboarding, process pending leave requests, check attendance, and post announcements.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => navigate('/employees')} size="sm" className="gap-1.5 text-xs">
            <UserPlus className="h-4 w-4" /> Onboard Employee
          </Button>
          <Button onClick={() => navigate('/leave')} size="sm" variant="outline" className="gap-1.5 text-xs">
            <CalendarDays className="h-4 w-4 text-amber-500" /> Manage Leaves
          </Button>
        </div>
      </div>

      {/* Attendance Summary Widgets */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Every figure below is from GET /dashboard; these four were literals ("142 / 148", "5 Onboarded"…). */}
        <Card className="border-l-4 border-l-emerald-500">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-muted-foreground">Present Today</p>
              <p className="text-2xl font-black text-foreground mt-0.5" data-testid="hr-present-today">{dashboardLoading ? <KpiSkeleton /> : <>
                {attendance ? `${attendance.present} / ${attendance.total}` : '—'}</>}
              </p>
              <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-bold mt-1">
                {attendance
                  ? `${attendance.rate == null ? '—' : `${attendance.rate}%`} clocked in${attendance.onLeave ? ` · ${attendance.onLeave} on leave` : ''}`
                  : 'Attendance not available'}
              </p>
            </div>
            <div className="p-3 bg-emerald-500/10 rounded-2xl text-emerald-600 dark:text-emerald-400">
              <UserCheck className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-l-4 border-l-amber-500">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-muted-foreground">Pending Leaves</p>
              <p className="text-2xl font-black text-amber-700 dark:text-amber-400 mt-0.5" data-testid="hr-pending-leaves">{dashboardLoading ? <KpiSkeleton /> : <>
                {pendingCount == null ? '—' : countLabel(pendingCount, 'Request')}</>}
              </p>
              <p className="text-[11px] text-muted-foreground mt-1">
                {pendingCount == null ? 'Not available' : pendingCount ? 'Awaiting a decision' : 'Nothing waiting'}
              </p>
            </div>
            <div className="p-3 bg-amber-500/10 rounded-2xl text-amber-600 dark:text-amber-400">
              <CalendarDays className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-l-4 border-l-blue-500">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-muted-foreground">New Hires (This Month)</p>
              <p className="text-2xl font-black text-foreground mt-0.5" data-testid="hr-new-hires">{dashboardLoading ? <KpiSkeleton /> : <>
                {newHiresThisMonth == null ? '—' : `${newHiresThisMonth} Joined`}</>}
              </p>
              <p className="text-[11px] text-blue-700 dark:text-blue-400 font-bold mt-1">By joining date</p>
            </div>
            <div className="p-3 bg-blue-500/10 rounded-2xl text-blue-600 dark:text-blue-400">
              <UserPlus className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-l-4 border-l-purple-500">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-muted-foreground">Upcoming Celebrations</p>
              <p className="text-2xl font-black text-foreground mt-0.5" data-testid="hr-celebrations">{dashboardLoading ? <KpiSkeleton /> : <>
                {celebrationsThisWeek == null ? '—' : `${celebrationsThisWeek} This Week`}</>}
              </p>
              <p className="text-[11px] text-purple-700 dark:text-purple-400 font-bold mt-1">Birthdays & anniversaries, next 7 days</p>
            </div>
            <div className="p-3 bg-purple-500/10 rounded-2xl text-purple-600 dark:text-purple-400">
              <Cake className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Main Grid: Pending Leaves & New Employees */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Pending Leaves Card */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle className="text-base font-extrabold flex items-center gap-2">
                <CalendarDays className="h-4 w-4 text-amber-500" />
                Pending Leave Approvals ({pendingCount ?? pendingLeaves.length})
              </CardTitle>
              <CardDescription>Review and endorse employee leave requests</CardDescription>
            </div>
            <Button onClick={() => navigate('/leave?status=Pending')} variant="ghost" size="sm" className="text-xs gap-1">
              View All <ChevronRight className="h-3 w-3" />
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            {pendingLeaves.length === 0 ? (
              <div className="p-8 text-center border border-dashed rounded-xl">
                <CheckCircle2 className="h-8 w-8 text-emerald-500 mx-auto mb-2" />
                <p className="text-sm font-bold text-foreground">All Leave Requests Cleared</p>
                <p className="text-xs text-muted-foreground mt-1">No pending leave approvals waiting in queue.</p>
              </div>
            ) : (
              pendingLeaves.map((leave) => (
                <div key={leave.id} className="p-4 border rounded-xl bg-card space-y-3 hover:border-primary/40 transition-colors">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <Avatar employeeId={leave.employeeId} hasPhoto={leave.hasPhoto} name={leave.employee} size="md" className="h-10 w-10 rounded-full border" />
                      <div>
                        <h4 className="font-extrabold text-foreground text-xs">{leave.employee}</h4>
                        <div className="text-[11px] text-muted-foreground flex items-center gap-1 mt-0.5">
                          <span>{leave.department}</span>
                          <span>&bull;</span>
                          <Badge variant="outline" className="text-[10px]">{leave.type}</Badge>
                          {backDatedBadge(leave)}
                        </div>
                      </div>
                    </div>
                    <span className="text-xs font-mono font-bold text-amber-700 dark:text-amber-400 bg-amber-500/10 px-2 py-1 rounded">
                      {formatDate(leave.startDate)} → {formatDate(leave.endDate)}
                    </span>
                  </div>

                  <p className="text-xs text-muted-foreground bg-muted/30 p-2.5 rounded-lg border italic">
                    "{leave.reason}"
                  </p>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <Button
                      onClick={() => setDeclining({ id: leave.id, employee: leave.employee, dates: `${formatDate(leave.startDate)} → ${formatDate(leave.endDate)}` })}
                      variant="outline"
                      size="sm"
                      disabled={decide.isPending}
                      className="h-8 text-xs text-destructive hover:bg-destructive/10"
                    >
                      <XCircle className="h-3.5 w-3.5 mr-1" /> Decline
                    </Button>
                    <Button
                      onClick={() => handleApproveLeave(leave.id, leave.employee)}
                      disabled={decide.isPending}
                      size="sm"
                      className="h-8 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Approve Request
                    </Button>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        {/* New Employees Card */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle className="text-base font-extrabold flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-blue-500" />
                Recent & Onboarding New Hires
              </CardTitle>
              <CardDescription>Recently onboarded staff members</CardDescription>
            </div>
            <Button onClick={() => navigate('/employees')} variant="ghost" size="sm" className="text-xs gap-1">
              Directory <ChevronRight className="h-3 w-3" />
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            {initialNewEmployees.length === 0 && (
              <p className="text-xs text-muted-foreground py-6 text-center">No recent joiners to show.</p>
            )}
            {initialNewEmployees.map((emp) => (
              <div key={emp.id} className="flex items-center justify-between p-3 border rounded-xl bg-muted/20 hover:bg-muted/40 transition-colors">
                <div className="flex items-center gap-3">
                  <Avatar employeeId={emp.id} hasPhoto={emp.hasPhoto} name={emp.name} size="md" className="h-10 w-10 rounded-full border" />
                  <div>
                    <h4 className="font-extrabold text-foreground text-xs">{emp.name}</h4>
                    <p className="text-[11px] text-muted-foreground">{emp.role} &bull; {emp.department}</p>
                  </div>
                </div>
                <div className="text-right">
                  <div className="flex items-center justify-end gap-1">
                    <EmploymentStatusBadge status={emp.status} />
                    <ProbationBadge employee={{ isProbation: emp.isProbation, probationEndDate: null }} />
                  </div>
                  <p className="text-[10px] text-muted-foreground font-mono mt-1">Joined: {formatDate(emp.startDate)}</p>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* Birthdays, Anniversaries & Company Announcements */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Birthdays & Anniversaries */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base font-extrabold flex items-center gap-2">
              <Cake className="h-4 w-4 text-purple-500" />
              Birthdays & Work Anniversaries
            </CardTitle>
            <CardDescription>Send celebratory greetings to team members</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {birthdaysAndAnniversaries.length === 0 && (
              <p className="text-xs text-muted-foreground py-6 text-center">No birthdays or work anniversaries in the next 30 days.</p>
            )}
            {birthdaysAndAnniversaries.map((b) => (
              <div key={b.id} className="flex flex-col sm:flex-row sm:items-center justify-between p-3 border rounded-xl bg-card gap-2">
                <div>
                  <p className="text-xs font-extrabold text-foreground">{b.name}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {b.department ? <>{b.department} &bull; </> : null}
                    <span className="font-bold text-purple-700 dark:text-purple-400">
                      {b.type}{b.type === 'Work Anniversary' && b.years ? ` · ${b.years} ${b.years === 1 ? 'year' : 'years'}` : ''}
                    </span>
                  </p>
                  {/* When it falls, not the date of birth: the day and month are what matter here. */}
                  <p className="text-[10px] text-muted-foreground font-mono">
                    {b.daysAway === 0 ? 'Today' : b.daysAway === 1 ? 'Tomorrow' : `In ${b.daysAway} days`}
                  </p>
                </div>
                {/*
                  * The "Wish 🎉" button raised "Greeting Sent! — Celebration
                  * message delivered to <name>'s inbox & Slack channel." There
                  * is no mail transport in this application and no Slack
                  * integration; nothing was delivered anywhere. Removed rather
                  * than implemented: sending mail on someone's behalf is a
                  * feature with its own decisions, and an absent button is
                  * better than one that lies.
                  */}
              </div>
            ))}
          </CardContent>
        </Card>

        {/* Company Announcements */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-base font-extrabold flex items-center gap-2">
                <Megaphone className="h-4 w-4 text-primary" />
                HR Bulletin & Company Announcements
              </CardTitle>
              <CardDescription>Broadcast notice board for all staff</CardDescription>
            </div>
            {/*
              * DISABLED. This claimed "Announcement editor opened. Broadcast
              * notice to all company feeds." — no editor opened and nothing was
              * broadcast. `POST /notifications` exists and would carry a notice,
              * but there is no composer and inventing one in passing is how a
              * control that writes to every user's feed gets shipped quietly.
              */}
            <Button
              disabled
              size="sm"
              variant="outline"
              className="text-xs gap-1"
              title="Announcements cannot be posted from this screen yet"
            >
              <Plus className="h-3.5 w-3.5" /> Post Notice
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            {announcements.length === 0 && (
              <p className="text-xs text-muted-foreground py-6 text-center">No announcements have been published.</p>
            )}
            {announcements.map((a) => (
              <div key={a.id} className="p-3 border rounded-xl bg-primary/5 border-primary/20 space-y-1">
                <div className="flex items-center justify-between">
                  <Badge variant="outline" className="text-[10px] border-primary/40 text-primary">{a.category}</Badge>
                  <span className="text-[10px] font-mono text-muted-foreground">{formatDate(a.date)}</span>
                </div>
                <h4 className="font-extrabold text-foreground text-xs">{a.title}</h4>
                <p className="text-[10px] text-muted-foreground">Published by: {a.author}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
      <DeclineLeaveDialog
        request={declining}
        isSubmitting={decide.isPending}
        onClose={() => setDeclining(null)}
        onDecline={(id, reason) => decide.mutate({ id, action: 'Reject', reason, employee: declining?.employee })}
      />
    </div>
  );
};
