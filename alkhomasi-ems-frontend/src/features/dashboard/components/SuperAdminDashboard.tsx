import React from 'react';
import { PERMISSIONS } from '../../../config/permissions';
import { payrollService } from '../../../services/payroll.service';
import { useAuth } from '../../../context/AuthContext';
import {
  Users,
  IndianRupee,
  TrendingUp,
  Building2,
  CalendarDays,
  Activity,
  UserCheck,
  ShieldCheck,
  Download,
  Plus,
  FileSpreadsheet,
  ArrowUpRight,
  ArrowDownRight,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ComposedChart,
  Area,
  PieChart,
  Pie,
  Cell,
  Legend,
} from 'recharts';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { chartTooltipStyle } from '../../../components/ui/ChartTooltip';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { dashboardService } from '../../../services/dashboard.service';
import { formatCurrency } from '../../../lib/utils';
import { DataLoadError } from '../../../components/common/StateView';
import { KpiSkeleton } from './KpiSkeleton';
import { FnfDashboardCard } from './FnfDashboardCard';
import { FinanceInvoicingCard } from './InvoicingDashboardCards';
import { growthSummary } from '../dashboardFigures';

// Data comes from GET /dashboard. Blocks the caller is not entitled to see are
// simply absent from the payload, so each falls back to an empty list rather
// than rendering invented figures.
const EMPTY: never[] = [];


export const SuperAdminDashboard: React.FC = () => {
  /*
   * Every KPI below is derived from the API.
   *
   * They were static: "148 Staff / 5 Divisions / $247,000 / 96.4% / +12.4% YoY"
   * against a real 36 employees, 6 departments and $229,157.63 net payroll.
   * Where there is not enough history to compute a figure, the card says so
   * rather than showing a plausible one.
   */
  const { currentUser, hasPermission } = useAuth();
  const { data: dashboard , isError: loadFailed, isLoading: dashboardLoading, refetch: retryLoad } = useQuery({
    queryKey: ['dashboard', 'super-admin'],
    queryFn: () => dashboardService.getDashboard(),
    staleTime: 60_000,
  });

  const growthData = dashboard?.growthTrend ?? EMPTY;
  const attendanceTrendData = dashboard?.attendanceTrend ?? EMPTY;
  const leaveStatsData = dashboard?.leaveStats ?? EMPTY;
  const departmentAnalytics = dashboard?.departmentAnalytics ?? EMPTY;
  const recentActivities = dashboard?.recentActivity ?? EMPTY;

  const organisation = dashboard?.organisation ?? null;
  const growthTrend = growthData;

  /*
   * Money goes through the shared formatter, which uses the configured symbol
   * and Indian (lakh/crore) grouping.
   *
   * This was `toLocaleString('en-US', { currency: 'USD' })`, so an India-only
   * deployment rendered its payroll figures in US dollars.
   */
  const currency = (value?: number | null) => (value == null ? '—' : formatCurrency(value));

  /*
   * Growth is stated against the earliest month held, not as "YoY".
   *
   * The trend covers six months, so a year-on-year claim is not something this
   * data can support — the previous "+12.4% YoY Growth" asserted a comparison
   * that had never been computed from anything.
   */
  /*
   * Over the trend window (the last six months), and labelled so: the cards
   * said "this year" and the chart "H1 2026" / "2026 YTD" for a rolling window.
   */
  const growth = growthSummary(growthTrend);
  const yoyGrowth = growth?.changePct ?? null;
  const departuresInWindow = growth?.departures ?? 0;
  const retentionPct = growth?.retentionPct ?? null;
  const windowLabel = growth ? `last ${growth.months} months` : 'the period shown';

  /*
   * Payroll comes from the payroll analytics endpoint, which is where the
   * figure actually lives. The dashboard payload carries no payroll trend, so
   * reading one from it would have left this card permanently blank — a
   * different kind of wrong from the hardcoded $247,000, but still not the
   * real number.
   */
  const { data: payrollAnalytics } = useQuery({
    queryKey: ['payroll', 'analytics', 'super-admin'],
    queryFn: () => payrollService.getPayrollAnalytics(),
    staleTime: 60_000,
    // Requires payroll.view. Without this the request fires for any role
    // reaching this dashboard and can only 403 — the same ungated-query defect
    // that was fixed on the payroll page.
    enabled: hasPermission(PERMISSIONS.PAYROLL_VIEW),
  });

  const monthlyPayroll = payrollAnalytics?.monthlyExpenses ?? EMPTY;
  const latestPayroll = monthlyPayroll.length ? monthlyPayroll[monthlyPayroll.length - 1] : null;

  const navigate = useNavigate();



  return (
    <div className="space-y-6">
    <DataLoadError show={loadFailed} what="Your dashboard" onRetry={() => { void retryLoad(); }} className="mb-4" />
      {hasPermission(PERMISSIONS.FNF_VIEW) && <FnfDashboardCard fnf={dashboard?.fnf} />}
      <FinanceInvoicingCard />
      {/* Executive Header & Quick Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-card p-5 rounded-2xl border shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <Badge variant="default" className="bg-indigo-600 text-white">{currentUser?.role ?? '—'}</Badge>
            <span className="text-xs text-muted-foreground">&bull; Live</span>
          </div>
          {/* "Global Enterprise Headquarters" / "Live Enterprise Node" described a
              multinational this deployment is not. */}
          <h2 className="text-xl font-black text-foreground mt-1">
            Organisation Overview
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Real-time executive metrics, organizational growth, financial burn rate, and security audits.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => navigate('/employees')} size="sm" className="gap-1.5 text-xs">
            <Plus className="h-4 w-4" /> Add Employee
          </Button>
          <Button onClick={() => navigate('/payroll')} size="sm" variant="outline" className="gap-1.5 text-xs">
            <FileSpreadsheet className="h-4 w-4 text-emerald-600 dark:text-emerald-400" /> Run Payroll
          </Button>
          <Button onClick={() => navigate('/roles')} size="sm" variant="secondary" className="gap-1.5 text-xs">
            <ShieldCheck className="h-4 w-4 text-indigo-600 dark:text-indigo-400" /> Roles & RBAC
          </Button>
          {/*
            * "Export Report" announced "Company Analytics Exported — Executive
            * summary report generated in PDF & Excel format." No file was
            * produced, in either format; the handler's entire body was the
            * toast. The Reports page has real, server-side exports — this
            * button now goes there rather than claiming to be one.
            */}
          <Button onClick={() => navigate('/reports')} size="sm" variant="ghost" className="gap-1.5 text-xs border">
            <Download className="h-4 w-4" /> Reports
          </Button>
        </div>
      </div>

      {/* 1. Company KPIs Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="hover:border-primary/50 transition-colors">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                Total Workforce
              </p>
              {/*
                Real headcount from GET /dashboard. This read "148 Staff" against
                an actual workforce of 36 — a number nobody could act on, shown
                on the executive dashboard as though it were the company's.
              */}
              <h3 className="text-2xl font-black text-foreground mt-1">{dashboardLoading ? <KpiSkeleton /> : <>{organisation?.headcount != null ? `${organisation.headcount} Staff` : '—'}</>}</h3>
              {/* Headcount is everyone not Separated; the split is by employment status. */}
              {organisation?.statusBreakdown && (
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  {(['Active', 'On Leave', 'Notice Period'] as const)
                    .map((s) => `${s} ${organisation.statusBreakdown[s] ?? 0}`)
                    .join(' · ')}
                </p>
              )}
              {/* Arrow and colour follow the sign; a fall was shown as a green up-arrow. */}
              <div className={`flex items-center gap-1 text-xs font-semibold mt-1 ${
                yoyGrowth == null ? 'text-muted-foreground' : yoyGrowth < 0 ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-400'
              }`}>
                {yoyGrowth != null && (yoyGrowth < 0
                  ? <ArrowDownRight className="h-4 w-4" aria-hidden="true" />
                  : <ArrowUpRight className="h-4 w-4" aria-hidden="true" />)}
                <span>
                  {yoyGrowth == null
                    ? 'Not enough history to compute growth'
                    : `${yoyGrowth > 0 ? '+' : ''}${yoyGrowth}% since ${growth?.sinceMonth}`}
                </span>
              </div>
            </div>
            <div className="p-3 bg-primary/10 rounded-2xl text-primary">
              <Users className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>

        <Card className="hover:border-primary/50 transition-colors">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                Monthly Payroll
              </p>
              <h3 className="text-2xl font-black text-foreground mt-1">{dashboardLoading ? <KpiSkeleton /> : <>{latestPayroll ? currency(latestPayroll.net) : '—'}</>}</h3>
              <div className={`flex items-center gap-1 text-xs font-semibold mt-1 ${latestPayroll ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground'}`}>
                {latestPayroll && <CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
                <span>
                  {latestPayroll ? `Net for ${latestPayroll.cycle}` : 'No payroll cycle processed'}
                </span>
              </div>
            </div>
            <div className="p-3 bg-emerald-500/10 rounded-2xl text-emerald-600 dark:text-emerald-400">
              <IndianRupee className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>

        <Card className="hover:border-primary/50 transition-colors">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                Active Retention Rate
              </p>
              <h3 className="text-2xl font-black text-foreground mt-1">{dashboardLoading ? <KpiSkeleton /> : <>{retentionPct == null ? '—' : `${retentionPct}%`}</>}</h3>
              <div className="flex items-center gap-1 text-xs text-muted-foreground font-semibold mt-1">
                <span>
                  {retentionPct == null
                    ? 'Not enough history to compute retention'
                    : `${departuresInWindow} ${departuresInWindow === 1 ? 'departure' : 'departures'}, ${windowLabel}`}
                </span>
              </div>
            </div>
            <div className="p-3 bg-sky-500/10 rounded-2xl text-sky-600 dark:text-sky-400">
              <TrendingUp className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>

        <Card className="hover:border-primary/50 transition-colors">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                Active Departments
              </p>
              <h3 className="text-2xl font-black text-foreground mt-1">{dashboardLoading ? <KpiSkeleton /> : <>{organisation?.departmentCount != null ? `${organisation.departmentCount} Divisions` : '—'}</>}</h3>
              <div className="flex items-center gap-1 text-xs text-muted-foreground font-semibold mt-1">
                <Building2 className="h-4 w-4 text-indigo-500" />
                {/* Was the hardcoded literal "8 Global Regional Hubs". */}
                <span>
                  {organisation?.locationCount != null
                    ? `${organisation.locationCount} ${organisation.locationCount === 1 ? 'location' : 'locations'}`
                    : '—'}
                </span>
              </div>
            </div>
            <div className="p-3 bg-indigo-500/10 rounded-2xl text-indigo-600 dark:text-indigo-400">
              <Building2 className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 2. Employee Growth & Attendance Trends Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <div>
              <CardTitle className="text-base font-extrabold flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-primary" />
                Employee Growth & Headcount Expansion
              </CardTitle>
              <CardDescription>Month-end headcount and new hires</CardDescription>
            </div>
            <Badge variant="outline" className="text-xs font-bold">{growth ? `Last ${growth.months} months` : '—'}</Badge>
          </CardHeader>
          <CardContent>
            <div className="h-[280px]">
              {growthData.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center pt-24">No headcount history to chart.</p>
              ) : (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={growthData}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                  <XAxis dataKey="month" stroke="#888888" fontSize={12} />
                  <YAxis stroke="#888888" fontSize={12} />
                  <Tooltip contentStyle={chartTooltipStyle} />
                  <Area type="monotone" dataKey="headcount" stroke="#3b82f6" fill="#3b82f6" fillOpacity={0.15} name="Total Headcount" />
                  <Bar dataKey="hires" fill="#10b981" name="New Hires" radius={[4, 4, 0, 0]} barSize={18} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                </ComposedChart>
              </ResponsiveContainer>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <div>
              <CardTitle className="text-base font-extrabold flex items-center gap-2">
                <Clock className="h-4 w-4 text-emerald-500" />
                Weekly Attendance & Workplace Trends
              </CardTitle>
              <CardDescription>In office, remote and on leave, per day</CardDescription>
            </div>
            <Badge variant="outline" className="text-xs font-bold">Last 7 days</Badge>
          </CardHeader>
          <CardContent>
            <div className="h-[280px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={attendanceTrendData}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                  <XAxis dataKey="day" stroke="#888888" fontSize={12} />
                  <YAxis stroke="#888888" fontSize={12} />
                  <Tooltip contentStyle={chartTooltipStyle} />
                  <Bar dataKey="present" fill="#10b981" name="In Office" stackId="a" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="remote" fill="#3b82f6" name="Remote" stackId="a" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="leave" fill="#f59e0b" name="On Leave" stackId="a" radius={[4, 4, 0, 0]} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 3. Leave Statistics & Payroll Summary Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base font-extrabold flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-amber-500" />
              Leave Statistics Distribution
            </CardTitle>
            <CardDescription>Breakdown by leave type usage</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-[240px]">
              {leaveStatsData.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center pt-20">No approved leave to chart yet.</p>
              ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={leaveStatsData}
                    cx="50%"
                    cy="50%"
                    innerRadius={50}
                    outerRadius={75}
                    paddingAngle={4}
                    dataKey="value"
                  >
                    {leaveStatsData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={chartTooltipStyle} formatter={(value) => [`${value} Days Taken`, 'Volume']} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                </PieChart>
              </ResponsiveContainer>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-base font-extrabold flex items-center gap-2">
                <Building2 className="h-4 w-4 text-indigo-500" />
                Department Analytics & Budget Utilization
              </CardTitle>
              {/* Was the hardcoded literal "across 5 divisions". */}
              <CardDescription>
                {organisation?.departmentCount != null
                  ? `Headcount and budget efficiency across ${organisation.departmentCount} ${organisation.departmentCount === 1 ? 'department' : 'departments'}`
                  : 'Headcount and budget efficiency by department'}
              </CardDescription>
            </div>
            <Button onClick={() => navigate('/departments')} variant="ghost" size="sm" className="text-xs">
              View All Depts
            </Button>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b bg-muted/50 font-bold text-muted-foreground uppercase tracking-wider">
                    <th scope="col" className="p-3">Department</th>
                    <th scope="col" className="p-3">Headcount</th>
                    <th scope="col" className="p-3">Annual Budget</th>
                    {/* Spend as a share of budget; "Efficiency" claimed something it is not. */}
                    <th scope="col" className="p-3">Budget Used</th>
                    <th scope="col" className="p-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {departmentAnalytics.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-muted-foreground">No departments to show.</td>
                    </tr>
                  )}
                  {departmentAnalytics.map((dept) => (
                    <tr key={dept.id} className="hover:bg-muted/30 transition-colors">
                      <td className="p-3 font-extrabold text-foreground">{dept.name}</td>
                      <td className="p-3 text-muted-foreground font-semibold">{dept.count} Staff</td>
                      <td className="p-3 font-mono font-bold text-foreground">{dept.budget}</td>
                      <td className={`p-3 font-bold ${
                        dept.status === 'Critical' ? 'text-destructive' : dept.status === 'Warning' ? 'text-amber-700 dark:text-amber-400' : dept.status === 'Optimal' ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground'
                      }`}>{dept.utilization}</td>
                      <td className="p-3">
                        <Badge
                          variant={dept.status === 'Optimal' ? 'success' : dept.status === 'Warning' ? 'warning' : dept.status === 'Critical' ? 'destructive' : 'outline'}
                          className="text-[10px]"
                        >
                          {dept.status}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 4. Recent Activities Audit Feed */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="text-base font-extrabold flex items-center gap-2">
              <Activity className="h-4 w-4 text-primary" />
              Live Organizational Activity Feed
            </CardTitle>
            <CardDescription>Real-time system actions, payroll updates, and permission changes</CardDescription>
          </div>
          <Button onClick={() => navigate('/audit-logs')} variant="outline" size="sm" className="text-xs gap-1">
            <ShieldCheck className="h-3.5 w-3.5" /> Full Audit Trail
          </Button>
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            {recentActivities.length === 0 && (
              <p className="text-xs text-muted-foreground py-6 text-center">No recorded activity yet.</p>
            )}
            {recentActivities.map((act) => (
              <div key={act.id} className="flex items-center justify-between p-3 rounded-lg border bg-muted/20 hover:bg-muted/40 transition-colors">
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-full bg-primary/10 text-primary">
                    <UserCheck className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-xs font-extrabold text-foreground">
                      {act.user}{' '}
                      {/* System entries have no role; they printed "System ()". */}
                      {act.role && <span className="font-normal text-muted-foreground">({act.role})</span>}
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">{act.action}</p>
                  </div>
                </div>
                <span className="text-[11px] font-mono text-muted-foreground shrink-0">{act.time}</span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
