import React from 'react';
import { attendanceService } from '../../../services/attendance.service';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Clock,
  CalendarDays,
  IndianRupee,
  Award,
  Calendar,
  Download,
  Plus,
  MapPin,
  Play,
  Square,
  User,
  ChevronRight,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import { useToast } from '../../../context/ToastContext';
import { useQuery } from '@tanstack/react-query';
import { dashboardService } from '../../../services/dashboard.service';
import { formatCurrency, formatDate, formatTime } from '../../../lib/utils';
import { DataLoadError } from '../../../components/common/StateView';
import { TimesheetWeekCard } from './ProjectDashboardCards';


// Sourced from GET /dashboard; absent blocks render empty rather than fake.
const EMPTY: never[] = [];

export const EmployeeDashboard: React.FC = () => {
  const { data: dashboard , isError: loadFailed, refetch: retryLoad } = useQuery({
    queryKey: ['dashboard', 'EmployeeDashboard'],
    queryFn: () => dashboardService.getDashboard(),
    staleTime: 60_000,
  });

  const upcomingHolidays = dashboard?.upcomingHolidays ?? EMPTY;

  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const { addToast } = useToast();

  /*
   * Today's attendance and leave balances, from the server.
   *
   * These were `useState(true)` and `useState('08:52 AM')` with sibling
   * literals for hours, overtime and break time — so every employee saw an
   * identical shift that belonged to nobody, contradicting the real API. Two
   * different people comparing dashboards saw the same numbers.
   */
  /*
   * `GET /dashboard` already returns a `personal` block for the signed-in
   * employee — today's attendance and their real leave balances. The widgets
   * below simply never read it, showing literals instead.
   */
  const personal = (dashboard?.personal ?? null) as {
    /*
     * `GET /dashboard`'s `personal.today` is the attendance service's
     * today-status envelope — `{ date, hasClockedIn, hasClockedOut, isOnBreak,
     * record }` — NOT a flat record. Every widget below read `today.checkIn`,
     * `today.workHours` and so on directly, which are all undefined at that
     * level, so the clock-in time, hours, overtime and break minutes showed
     * "--:--" and "—" no matter what had been logged.
     */
    today?: {
      date?: string;
      hasClockedIn?: boolean;
      hasClockedOut?: boolean;
      isOnBreak?: boolean;
      record?: {
        checkIn?: string;
        checkOut?: string;
        workHours?: number;
        overtimeHours?: number;
        totalBreakMinutes?: number;
        location?: string;
      } | null;
    } | null;
    leaveBalances?: { leaveType: string; leaveTypeName: string; totalDays: number; usedDays: number; remainingDays: number }[];
    latestPayslip?: {
      id: string;
      payrollCycle: string;
      cycleKey: string;
      status: string;
      paymentDate: string;
      baseSalary: number;
      grossSalary: number;
      netSalary: number;
      totalDeductions: number;
    } | null;
    latestReview?: { id: string; cycleName: string; rating: number; status: string } | null;
  } | null;

  const todayStatus = personal?.today ?? null;
  const todayRecord = todayStatus?.record ?? null;
  const leaveBalances = personal?.leaveBalances ?? [];
  const latestPayslip = personal?.latestPayslip ?? null;
  const latestReview = personal?.latestReview ?? null;
  const isClockedIn = Boolean(todayStatus?.hasClockedIn) && !todayStatus?.hasClockedOut;
  const clockInTime = todayRecord?.checkIn ?? '';

  /*
   * Clocking in or out goes to the server.
   *
   * This flipped local state and showed a toast claiming "Shift time logged:
   * 8 hrs 15 mins", a figure it invented — nothing was recorded anywhere, and
   * the dashboard disagreed with the attendance page immediately afterwards.
   */
  const clockMutation = useMutation({
    mutationFn: () => attendanceService.clockInOut(currentUser!.id, isClockedIn ? 'checkOut' : 'checkIn'),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      addToast({
        title: isClockedIn ? 'Clocked out' : 'Clocked in',
        message: 'Your attendance record has been updated.',
        type: 'success',
      });
    },
    onError: (error: Error) => addToast({ title: 'Could not update attendance', message: error.message, type: 'error' }),
  });

  const handleToggleClock = () => clockMutation.mutate();

  /*
   * This claimed "August 2026 payslip generated and downloaded" and produced no
   * file at all. Payslips are rendered and printed from the payroll page, so
   * this now takes the employee there instead of reporting a download that
   * never happened.
   */
  const handleViewPayslip = () => navigate('/payroll');

  return (
    <div className="space-y-6">
    <DataLoadError show={loadFailed} what="Your dashboard" onRetry={() => { void retryLoad(); }} className="mb-4" />
      <TimesheetWeekCard />
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-gradient-to-r from-primary/10 via-primary/5 to-transparent p-5 rounded-2xl border shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            {/* bg-primary over the badge's own text-primary made the label invisible. */}
            <Badge variant="default" className="bg-primary text-primary-foreground">Employee Self-Service</Badge>
            {currentUser?.department && (
              <span className="text-xs text-muted-foreground">&bull; {currentUser.department}</span>
            )}
          </div>
          <h2 className="text-xl font-black text-foreground mt-1">
            {currentUser?.name ? `Welcome, ${currentUser.name}` : 'Welcome'}
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Log shift attendance, request leave, review pay slips, and track quarterly performance goals.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => navigate('/leave')} size="sm" className="gap-1.5 text-xs">
            <Plus className="h-4 w-4" /> Apply for Leave
          </Button>

          <Button onClick={() => navigate('/profile')} size="sm" variant="outline" className="gap-1.5 text-xs">
            <User className="h-4 w-4" /> My Profile
          </Button>
        </div>
      </div>

      {/* Grid: Attendance Interactive Widget & Leave Balances */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Today's Attendance Widget */}
        <Card className="border-2 border-primary/20 bg-gradient-to-br from-card to-primary/5">
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="text-base font-extrabold flex items-center gap-2">
                <Clock className="h-5 w-5 text-primary" />
                Today's Shift Attendance
              </CardTitle>
              {/*
                `shrink-0` and `whitespace-nowrap` so the pill keeps its shape.
                Without them the label wrapped inside the badge and overlapped
                its own border when the header ran out of width.
              */}
              <Badge
                variant={isClockedIn ? 'default' : 'secondary'}
                className={`shrink-0 whitespace-nowrap ${isClockedIn ? 'bg-emerald-600' : ''}`}
              >
                {isClockedIn ? 'On shift' : 'Not clocked in'}
              </Badge>
            </div>
            <CardDescription>Record daily arrival and departure time logs</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="p-4 bg-card rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <span className="text-xs text-muted-foreground block font-semibold">Clocked In Time</span>
                <span className="text-2xl font-black text-foreground font-mono">{isClockedIn && clockInTime ? formatTime(clockInTime) : '--:--'}</span>
                {/* Was the literal "San Francisco HQ Office • Wi-Fi
                    Verification" — a place and a verification method the record
                    says nothing about. */}
                {todayRecord?.location ? (
                  <p className="text-[11px] text-muted-foreground flex items-center gap-1 mt-1">
                    <MapPin className="h-3 w-3 text-primary" /> {todayRecord.location}
                  </p>
                ) : null}
              </div>

              <Button
                onClick={handleToggleClock}
                disabled={clockMutation.isPending}
                size="lg"
                className={`font-black gap-2 shadow-md ${
                  isClockedIn
                    ? 'bg-amber-600 hover:bg-amber-700 text-white'
                    : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                }`}
              >
                {isClockedIn ? (
                  <>
                    <Square className="h-4 w-4 fill-white" /> Clock Out Shift
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4 fill-white" /> Clock In Shift
                  </>
                )}
              </Button>
            </div>

            <div className="grid grid-cols-3 gap-3 text-center text-xs">
              <div className="p-2.5 rounded-lg border bg-card">
                <span className="text-muted-foreground block text-[10px]">Hours Worked</span>
                <span className="font-extrabold text-foreground text-sm">
                  {todayRecord?.workHours != null ? `${todayRecord.workHours}h` : '—'}
                </span>
              </div>
              <div className="p-2.5 rounded-lg border bg-card">
                <span className="text-muted-foreground block text-[10px]">Overtime</span>
                <span className="font-extrabold text-emerald-700 dark:text-emerald-400 text-sm">
                  {todayRecord?.overtimeHours != null ? `${todayRecord.overtimeHours}h` : '—'}
                </span>
              </div>
              <div className="p-2.5 rounded-lg border bg-card">
                <span className="text-muted-foreground block text-[10px]">Break Time</span>
                <span className="font-extrabold text-foreground text-sm">
                  {todayRecord?.totalBreakMinutes != null ? `${todayRecord.totalBreakMinutes} mins` : '—'}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Leave Balance Overview */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-base font-extrabold flex items-center gap-2">
                <CalendarDays className="h-5 w-5 text-amber-500" />
                Annual Leave Balances
              </CardTitle>
              <CardDescription>Available leave quotas for {(todayStatus?.date ?? '').slice(0, 4) || 'this year'}</CardDescription>
            </div>
            <Button onClick={() => navigate('/leave')} variant="ghost" size="sm" className="text-xs gap-1">
              Apply Leave <ChevronRight className="h-3 w-3" />
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            {/*
              Rendered from the caller's real balances.

              Three cards were hardcoded — "Annual 12 / Casual 6 / Sick 8",
              identical for every user. One of them, "Casual Leave", is not even
              a configured type in this system (Annual, Sick, Parental, Unpaid,
              Compensatory), so the dashboard was showing an entitlement that
              does not exist.
            */}
            {(leaveBalances ?? []).length === 0 ? (
              <p className="text-xs text-muted-foreground">No leave entitlement is configured for you yet.</p>
            ) : (
              (leaveBalances ?? []).map((balance) => (
                <div
                  key={balance.leaveType}
                  className="p-3 border rounded-xl bg-card flex items-center justify-between"
                >
                  <div>
                    <p className="text-xs font-extrabold text-foreground">{balance.leaveTypeName}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {balance.usedDays} Days Used &bull; {balance.totalDays} Total Quota
                    </p>
                  </div>
                  <span className="shrink-0 whitespace-nowrap text-base sm:text-lg font-black text-primary font-mono">
                    {balance.remainingDays} Days Rem.
                  </span>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      {/* Grid: Payslip & Performance */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Latest Payslip */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-base font-extrabold flex items-center gap-2">
                <IndianRupee className="h-5 w-5 text-emerald-500" />
                Latest Monthly Payslip
              </CardTitle>
              <CardDescription>
                {latestPayslip
                  ? `${latestPayslip.payrollCycle} compensation statement`
                  : 'No payslip has been issued to you yet'}
              </CardDescription>
            </div>
            {latestPayslip && (
              <Badge
                variant={latestPayslip.status === 'Paid' ? 'default' : 'secondary'}
                className={latestPayslip.status === 'Paid' ? 'bg-emerald-600 text-xs' : 'text-xs'}
              >
                {latestPayslip.status}
                {latestPayslip.paymentDate ? ` · ${formatDate(latestPayslip.paymentDate)}` : ''}
              </Badge>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            {latestPayslip ? (
              <>
                <div className="p-4 border rounded-xl bg-emerald-500/5 border-emerald-500/20 flex items-center justify-between">
                  <div>
                    <span className="text-xs text-muted-foreground block font-semibold">Net Take-Home Pay</span>
                    <span className="text-2xl font-black text-foreground font-mono">
                      {formatCurrency(latestPayslip.netSalary)}
                    </span>
                    {/* Only a paid payslip has been credited; a pending one has not. */}
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      {latestPayslip.status === 'Paid' ? 'Credited to your registered bank account' : `Status: ${latestPayslip.status}`}
                    </p>
                  </div>

                  <Button onClick={handleViewPayslip} size="sm" variant="outline" className="gap-1 text-xs">
                    <Download className="h-3.5 w-3.5" /> View
                  </Button>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="p-2.5 border rounded-lg bg-card">
                    <span className="text-muted-foreground block text-[10px]">Basic Salary</span>
                    <span className="font-bold text-foreground font-mono">
                      {formatCurrency(latestPayslip.baseSalary)}
                    </span>
                  </div>
                  <div className="p-2.5 border rounded-lg bg-card">
                    <span className="text-muted-foreground block text-[10px]">Taxes &amp; Deductions</span>
                    <span className="font-bold text-destructive font-mono">
                      -{formatCurrency(latestPayslip.totalDeductions)}
                    </span>
                  </div>
                </div>
              </>
            ) : (
              <p className="text-xs text-muted-foreground py-6 text-center">
                Once payroll has been run for a cycle you are included in, your
                payslip summary appears here.
              </p>
            )}
          </CardContent>
        </Card>

        {/* Performance & OKR Score */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-base font-extrabold flex items-center gap-2">
                <Award className="h-5 w-5 text-indigo-500" />
                Quarterly OKR & Performance
              </CardTitle>
              <CardDescription>
                {latestReview
                  ? `${latestReview.cycleName} appraisal status`
                  : 'No appraisal recorded for you yet'}
              </CardDescription>
            </div>
            <Button onClick={() => navigate('/performance')} variant="ghost" size="sm" className="text-xs gap-1">
              Details <ChevronRight className="h-3 w-3" />
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            {/*
              This was a fixed "88% Completed" bar and an invented manager quote,
              shown identically to every employee. The rating below is the one on
              the employee's own latest review; when there is none, the card says
              so rather than showing someone else's praise.
            */}
            {latestReview ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="text-foreground">Overall Rating</span>
                  <span className="text-emerald-700 dark:text-emerald-400 font-mono">
                    {latestReview.rating.toFixed(1)} / 5
                  </span>
                </div>
                <div className="h-2.5 w-full bg-muted rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 rounded-full"
                    style={{ width: `${Math.max(0, Math.min(100, (latestReview.rating / 5) * 100))}%` }}
                  />
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Review status: <strong className="text-foreground">{latestReview.status}</strong>
                </p>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground py-6 text-center">
                Your appraisal summary appears here once a review cycle has been
                recorded for you.
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Upcoming Holidays Calendar List */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base font-extrabold flex items-center gap-2">
            <Calendar className="h-5 w-5 text-purple-500" />
            Upcoming Official Company Holidays
          </CardTitle>
          <CardDescription>The next configured non-working days</CardDescription>
        </CardHeader>
        <CardContent>
          {upcomingHolidays.length === 0 && (
            <p className="text-xs text-muted-foreground py-4 text-center">No upcoming holidays are configured.</p>
          )}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {upcomingHolidays.map((h) => (
              <div key={h.id} className="p-3 border rounded-xl bg-muted/20 flex items-center justify-between">
                <div>
                  <h4 className="font-extrabold text-foreground text-xs">{h.name}</h4>
                  <p className="text-[11px] text-muted-foreground font-mono mt-0.5">
                    {formatDate(h.date)}{h.weekday ? ` · ${h.weekday}` : ''}
                  </p>
                </div>
                <Badge variant="outline" className="text-[10px]">{h.duration}</Badge>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
