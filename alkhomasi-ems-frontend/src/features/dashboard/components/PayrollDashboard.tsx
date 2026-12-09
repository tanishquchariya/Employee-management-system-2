import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Wallet, Users, TrendingUp, ChevronRight, FileSpreadsheet } from 'lucide-react';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { useAuth } from '../../../context/AuthContext';
import { PERMISSIONS } from '../../../config/permissions';
import { dashboardService } from '../../../services/dashboard.service';
import { FnfDashboardCard } from './FnfDashboardCard';
import { FinanceInvoicingCard } from './InvoicingDashboardCards';
import { payrollService } from '../../../services/payroll.service';
import { formatCurrency } from '../../../lib/utils';
import { DataLoadError } from '../../../components/common/StateView';
import { KpiSkeleton } from './KpiSkeleton';

/**
 * The Payroll Manager dashboard.
 *
 * Payroll Manager had no dashboard of its own, and nothing rendered for it — the
 * route fell through to the Super Admin dashboard, so the role saw an executive
 * control centre, enterprise KPIs it cannot read, and quick-actions to Roles &
 * RBAC and Add Employee that return 403 on click.
 *
 * Every figure here comes from the API. Blocks with no data render an empty
 * state rather than a plausible number.
 */
export const PayrollDashboard: React.FC = () => {
  const navigate = useNavigate();
  const { currentUser, hasPermission } = useAuth();

  const { data: dashboard , isError: loadFailed, isLoading: dashboardLoading, refetch: retryLoad } = useQuery({
    queryKey: ['dashboard', 'PayrollDashboard'],
    queryFn: () => dashboardService.getDashboard(),
    staleTime: 60_000,
  });

  const { data: analytics } = useQuery({
    queryKey: ['payroll', 'analytics', 'PayrollDashboard'],
    queryFn: () => payrollService.getPayrollAnalytics(),
    staleTime: 60_000,
    // Requires payroll.view, like every other caller of this endpoint.
    enabled: hasPermission(PERMISSIONS.PAYROLL_VIEW),
  });

  const monthly = analytics?.monthlyExpenses ?? [];
  const latest = monthly.length ? monthly[monthly.length - 1] : null;
  const byDepartment = analytics?.departmentBreakdown ?? [];
  const headcount = dashboard?.organisation?.headcount ?? null;

  /*
   * Money goes through the shared formatter, which uses the configured symbol
   * and Indian (lakh/crore) grouping.
   *
   * This was `toLocaleString('en-US', { currency: 'USD' })`, so an India-only
   * deployment rendered its payroll figures in US dollars.
   */
  const currency = (value?: number | null) => (value == null ? '—' : formatCurrency(value));

  return (
    <div className="space-y-6">
    <DataLoadError show={loadFailed} what="Your dashboard" onRetry={() => { void retryLoad(); }} className="mb-4" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Badge variant="default" className="bg-amber-600 text-white">{currentUser?.role ?? '—'}</Badge>
          </div>
          <h2 className="text-xl font-black text-foreground mt-1">Compensation &amp; Payroll</h2>
          <p className="text-sm text-muted-foreground">
            {latest ? `Latest processed cycle: ${latest.cycle}` : 'No payroll cycle has been processed yet.'}
          </p>
        </div>
        <Button onClick={() => navigate('/payroll')} className="gap-1.5">
          <FileSpreadsheet className="h-4 w-4" /> Open Payroll
        </Button>
      </div>

      <FnfDashboardCard fnf={dashboard?.fnf} />
      <FinanceInvoicingCard />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2 text-muted-foreground text-xs font-bold">
              <Wallet className="h-4 w-4" /> Gross this cycle
            </div>
            <p className="text-2xl font-black text-foreground mt-1">{dashboardLoading ? <KpiSkeleton /> : <>{currency(latest?.gross)}</>}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2 text-muted-foreground text-xs font-bold">
              <TrendingUp className="h-4 w-4" /> Net this cycle
            </div>
            <p className="text-2xl font-black text-foreground mt-1">{dashboardLoading ? <KpiSkeleton /> : <>{currency(latest?.net)}</>}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2 text-muted-foreground text-xs font-bold">
              <Users className="h-4 w-4" /> Headcount (not separated)
            </div>
            <p className="text-2xl font-black text-foreground mt-1">{dashboardLoading ? <KpiSkeleton /> : <>{headcount ?? '—'}</>}</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base font-extrabold">Cost by department</CardTitle>
          <CardDescription>Aggregated from processed payslips</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {byDepartment.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No processed payroll data yet. Figures appear once a cycle has been run.
            </p>
          ) : (
            byDepartment.map((row) => (
              <div key={row.department} className="flex items-center justify-between p-3 border rounded-xl bg-card">
                <span className="text-xs font-extrabold text-foreground">{row.department}</span>
                <span className="text-sm font-black font-mono text-primary">{currency(row.totalPayroll)}</span>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="text-base font-extrabold">Recent cycles</CardTitle>
            <CardDescription>Most recent processed payroll runs</CardDescription>
          </div>
          <Button onClick={() => navigate('/payroll')} variant="ghost" size="sm" className="text-xs gap-1">
            View all <ChevronRight className="h-3 w-3" />
          </Button>
        </CardHeader>
        <CardContent className="space-y-2">
          {monthly.length === 0 ? (
            <p className="text-xs text-muted-foreground">No cycles have been processed.</p>
          ) : (
            [...monthly].reverse().slice(0, 6).map((row) => (
              <div key={row.cycle} className="flex items-center justify-between p-3 border rounded-xl bg-card">
                <span className="text-xs font-extrabold text-foreground">{row.cycle}</span>
                <span className="text-xs text-muted-foreground">
                  gross {currency(row.gross)} &bull; net {currency(row.net)}
                </span>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default PayrollDashboard;
