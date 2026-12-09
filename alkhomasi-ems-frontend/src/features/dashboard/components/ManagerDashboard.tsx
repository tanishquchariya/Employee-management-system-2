import React, { useState } from 'react';
import {
  Users,
  CheckCircle2,
  Clock,
  Award,
  Check,
  X,
  MessageSquare,
  TrendingUp,
  FileCheck2,
  ChevronRight,
} from 'lucide-react';
import {
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Avatar } from '../../../components/ui/Avatar';
import { chartTooltipStyle } from '../../../components/ui/ChartTooltip';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { leaveService } from '../../../services/leave.service';
import { useToast } from '../../../context/ToastContext';
import { useQuery } from '@tanstack/react-query';
import { dashboardService } from '../../../services/dashboard.service';
import { DataLoadError } from '../../../components/common/StateView';
import { KpiSkeleton } from './KpiSkeleton';
import { formatDate, formatTime } from '../../../lib/utils';
import { teamSummary, countLabel } from '../dashboardFigures';
import { DeclineLeaveDialog } from './DeclineLeaveDialog';





// Sourced from GET /dashboard; absent blocks render empty rather than fake.
const EMPTY: never[] = [];

export const ManagerDashboard: React.FC = () => {
  const { data: dashboard , isError: loadFailed, isLoading: dashboardLoading, refetch: retryLoad } = useQuery({
    queryKey: ['dashboard', 'ManagerDashboard'],
    queryFn: () => dashboardService.getDashboard(),
    staleTime: 60_000,
  });

  const teamAttendanceList = dashboard?.team ?? EMPTY;
  const teamOkrData = dashboard?.teamOkr ?? EMPTY;
  const upcomingReviews = dashboard?.upcomingReviews ?? EMPTY;

  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const queryClient = useQueryClient();
  const { addToast } = useToast();
  /*
   * The queue comes from the query; decided rows are hidden at once. It was
   * copied into state on the first render, before the data had arrived, so it
   * stayed empty.
   */
  const [decidedIds, setDecidedIds] = useState<string[]>([]);
  const [declining, setDeclining] = useState<{ id: string; employee: string; dates?: string } | null>(null);
  const approvals = (dashboard?.pendingLeaveRequests ?? EMPTY).filter((a) => !decidedIds.includes(a.id));
  const pendingCount = dashboard?.leaveQueue
    ? Math.max(0, dashboard.leaveQueue.pendingApprovals - (dashboard.pendingLeaveRequests ?? EMPTY).filter((l) => decidedIds.includes(l.id)).length)
    : approvals.length;
  const team = teamSummary(dashboard?.team);

  /*
   * Same defect as the HR dashboard, on the same data: the row was dropped from
   * local state, "Approved!" was announced, and the leave request stayed
   * pending on the server until somebody reloaded and saw it again. Wired to
   * the decision endpoint, and the row is removed only after the server accepts.
   */
  const decide = useMutation({
    mutationFn: ({ id, action, reason }: { id: string; action: 'Approve' | 'Reject'; reason?: string; employee: string }) => {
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
    onSuccess: (_r, { id, action, employee }) => {
      setDecidedIds((prev) => [...prev, id]);
      setDeclining(null);
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['leave'] });
      addToast({
        title: action === 'Approve' ? 'Leave approved' : 'Leave declined',
        message: `${employee}'s request is no longer pending; the decision has been recorded.`,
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

  const handleApprove = (id: string, employee: string) => {
    if (!decide.isPending) decide.mutate({ id, action: 'Approve', employee });
  };

  /*
   * Decline removed the row and announced "Request for … was declined" without
   * calling the server: the request stayed pending. It now records the
   * decision, with the reason the server requires.
   */
  const handleReject = (id: string, employee: string, dates: string) => setDeclining({ id, employee, dates });

  return (
    <div className="space-y-6">
    <DataLoadError show={loadFailed} what="Your dashboard" onRetry={() => { void retryLoad(); }} className="mb-4" />
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-card p-5 rounded-2xl border shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <Badge variant="default" className="bg-indigo-600 text-white">
              {currentUser?.role ?? '—'}{currentUser?.department ? ` · ${currentUser.department}` : ''}
            </Badge>
            <span className="text-xs text-muted-foreground">&bull; Team Leadership Hub</span>
          </div>
          <h2 className="text-xl font-black text-foreground mt-1">
            Department Team Supervision
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Monitor direct report attendance, decide leave requests and track goal progress.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => navigate('/team')} size="sm" className="gap-1.5 text-xs">
            <Users className="h-4 w-4" /> Team Roster
          </Button>
          <Button onClick={() => navigate('/performance')} size="sm" variant="outline" className="gap-1.5 text-xs">
            <Award className="h-4 w-4 text-primary" /> Review OKRs
          </Button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              {/* These four cards were literals ("4 Direct Reports", "87.5%", "2 Scheduled"). */}
              <p className="text-xs font-semibold text-muted-foreground">Team Size</p>
              <p className="text-2xl font-black text-foreground mt-0.5" data-testid="mgr-team-size">{dashboardLoading ? <KpiSkeleton /> : <>
                {team ? countLabel(team.size, 'Direct Report') : '—'}</>}
              </p>
              <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-bold mt-1">
                {team ? `${team.workingToday} working today${team.onLeave ? ` · ${team.onLeave} on leave` : ''}` : 'No team linked to your account'}
              </p>
            </div>
            <div className="p-3 bg-primary/10 rounded-2xl text-primary">
              <Users className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-muted-foreground">Pending Approvals</p>
              <p className="text-2xl font-black text-amber-700 dark:text-amber-400 mt-0.5" data-testid="mgr-pending">{dashboardLoading ? <KpiSkeleton /> : <>
                {countLabel(pendingCount, 'Request')}</>}
              </p>
              <p className="text-[11px] text-muted-foreground mt-1">Leave requests</p>
            </div>
            <div className="p-3 bg-amber-500/10 rounded-2xl text-amber-600 dark:text-amber-400">
              <FileCheck2 className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-muted-foreground">Team Goal Progress</p>
              <p className="text-2xl font-black text-foreground mt-0.5" data-testid="mgr-goal-progress">{dashboardLoading ? <KpiSkeleton /> : <>
                {team?.averageGoalProgress == null ? '—' : `${team.averageGoalProgress}%`}</>}
              </p>
              <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-bold mt-1">
                {team?.membersWithGoals ? `Average across ${countLabel(team.membersWithGoals, 'person', 'people')} with goals` : 'No goals set for your team'}
              </p>
            </div>
            <div className="p-3 bg-emerald-500/10 rounded-2xl text-emerald-600 dark:text-emerald-400">
              <TrendingUp className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-muted-foreground">Upcoming Reviews</p>
              <p className="text-2xl font-black text-foreground mt-0.5" data-testid="mgr-reviews">{dashboardLoading ? <KpiSkeleton /> : <>
                {dashboard?.upcomingReviews ? `${upcomingReviews.length} Scheduled` : '—'}</>}
              </p>
              <p className="text-[11px] text-indigo-700 dark:text-indigo-400 font-bold mt-1">Appraisal reviews</p>
            </div>
            <div className="p-3 bg-indigo-500/10 rounded-2xl text-indigo-600 dark:text-indigo-400">
              <Award className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Grid: Team Attendance & Pending Approvals */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Team Attendance Roster */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle className="text-base font-extrabold flex items-center gap-2">
                <Clock className="h-4 w-4 text-emerald-500" />
                Team Attendance Today
              </CardTitle>
              <CardDescription>Live clock-in times and status for direct reports</CardDescription>
            </div>
            <Button onClick={() => navigate('/attendance')} variant="ghost" size="sm" className="text-xs gap-1">
              Time Logs <ChevronRight className="h-3 w-3" />
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            {teamAttendanceList.length === 0 && (
              <p className="text-xs text-muted-foreground py-6 text-center">No direct reports are assigned to you.</p>
            )}
            {teamAttendanceList.map((member) => (
              <div key={member.id} className="flex items-center justify-between p-3 border rounded-xl bg-card hover:bg-muted/30 transition-colors">
                <div className="flex items-center gap-3">
                  <Avatar employeeId={member.id} hasPhoto={member.hasPhoto} name={member.name} size="md" className="h-10 w-10 rounded-full border" />
                  <div>
                    <h4 className="font-extrabold text-foreground text-xs">{member.name}</h4>
                    <p className="text-[11px] text-muted-foreground">{member.role}</p>
                  </div>
                </div>

                <div className="text-right">
                  {/* `presence` is the four-way label; `status` is the raw attendance status. */}
                  <Badge
                    variant={
                      member.presence === 'In Office'
                        ? 'default'
                        : member.presence === 'Remote'
                        ? 'secondary'
                        : 'outline'
                    }
                    className="text-[10px]"
                  >
                    {member.presence}
                  </Badge>
                  <p className="text-[10px] text-muted-foreground font-mono mt-1">
                    Clock In: {member.clockInTime ? formatTime(member.clockInTime) : '—'}
                  </p>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        {/* Pending Approvals */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle className="text-base font-extrabold flex items-center gap-2">
                <FileCheck2 className="h-4 w-4 text-amber-500" />
                Pending Team Approvals ({pendingCount})
              </CardTitle>
              <CardDescription>Endorse or decline requests from direct reports</CardDescription>
            </div>
            <Button onClick={() => navigate('/leave?status=Pending')} variant="ghost" size="sm" className="text-xs gap-1">
              Leave Portal <ChevronRight className="h-3 w-3" />
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            {approvals.length === 0 ? (
              <div className="p-8 text-center border border-dashed rounded-xl">
                <CheckCircle2 className="h-8 w-8 text-emerald-500 mx-auto mb-2" />
                <p className="text-sm font-bold text-foreground">No Pending Approvals</p>
                <p className="text-xs text-muted-foreground mt-1">All team leave requests have been decided.</p>
              </div>
            ) : (
              approvals.map((app) => (
                <div key={app.id} className="p-3 border rounded-xl bg-card space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="font-extrabold text-foreground text-xs">{app.name}</h4>
                    <Badge variant="outline" className="text-[10px]">{app.type}</Badge>
                  </div>
                  <p className="text-xs font-mono font-bold text-amber-700 dark:text-amber-400">
                    {formatDate(app.startDate)} → {formatDate(app.endDate)} ({countLabel(app.days, 'day')})
                  </p>
                  {app.reason && <p className="text-[11px] text-muted-foreground italic">"{app.reason}"</p>}
                  <div className="flex items-center justify-end gap-2 pt-2 border-t">
                    <Button
                      onClick={() => handleReject(app.id, app.name, `${formatDate(app.startDate)} → ${formatDate(app.endDate)}`)}
                      disabled={decide.isPending}
                      variant="outline"
                      size="sm"
                      className="h-7 text-xs text-destructive"
                    >
                      <X className="h-3 w-3 mr-1" /> Decline
                    </Button>
                    <Button onClick={() => handleApprove(app.id, app.name)} disabled={decide.isPending} size="sm" className="h-7 text-xs bg-emerald-600 hover:bg-emerald-700 text-white">
                      <Check className="h-3 w-3 mr-1" /> Approve
                    </Button>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      {/* Grid: Performance & Upcoming Reviews */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Performance OKR Distribution */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base font-extrabold flex items-center gap-2">
              <Award className="h-4 w-4 text-primary" />
              Team OKRs & Rating Breakdown
            </CardTitle>
            <CardDescription>Share of direct reports by average goal progress</CardDescription>
          </CardHeader>
          <CardContent>
            {teamOkrData.length === 0 ? (
              <p className="text-xs text-muted-foreground py-6 text-center">No goal progress to chart yet.</p>
            ) : (
            <>
            <div className="h-[220px]">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={teamOkrData}
                    cx="50%"
                    cy="50%"
                    innerRadius={45}
                    outerRadius={70}
                    paddingAngle={4}
                    dataKey="value"
                  >
                    {teamOkrData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={chartTooltipStyle} formatter={(val) => [`${val}%`, 'Team Allocation']} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="flex justify-center gap-4 text-xs font-semibold mt-2">
              {teamOkrData.map((item, i) => (
                <div key={i} className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color }} />
                  <span>{item.name} ({item.value}%)</span>
                </div>
              ))}
            </div>
            </>
            )}
          </CardContent>
        </Card>

        {/* Upcoming Reviews & 1-on-1s */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base font-extrabold flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-indigo-500" />
              Upcoming Performance Reviews
            </CardTitle>
            <CardDescription>Scheduled and pending appraisal reviews</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {upcomingReviews.length === 0 && (
              <p className="text-xs text-muted-foreground py-6 text-center">No reviews are scheduled.</p>
            )}
            {upcomingReviews.map((rev) => (
              <div key={rev.id} className="flex items-center justify-between p-3 border rounded-xl bg-muted/20">
                <div>
                  <h4 className="font-extrabold text-foreground text-xs">{rev.name}</h4>
                  <p className="text-[11px] text-muted-foreground">{rev.reviewType}</p>
                  <p className="text-[10px] text-muted-foreground font-mono mt-0.5">{rev.date ? formatDate(rev.date) : 'Date not set'}</p>
                </div>
                {/*
                  * DISABLED. "1-on-1 Session Opened — Notes editor launched for
                  * {name}." No editor exists and nothing was launched. There is
                  * no 1-on-1 notes endpoint on the API either, so this is a
                  * feature to build, not a wire to connect.
                  */}
                <Button
                  disabled
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs gap-1"
                  title="1-on-1 notes are not available yet"
                >
                  Start Meeting
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
      <DeclineLeaveDialog
        request={declining}
        isSubmitting={decide.isPending}
        onClose={() => setDeclining(null)}
        onDecline={(id, reason) => decide.mutate({ id, action: 'Reject', reason, employee: declining?.employee ?? '' })}
      />
    </div>
  );
};
