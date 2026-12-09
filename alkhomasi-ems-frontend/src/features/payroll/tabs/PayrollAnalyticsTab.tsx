import React from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { BarChart3 } from 'lucide-react';

import { payrollService } from '../../../services/payroll.service';
import { queryKeys } from '../../../lib/queryKeys';
import { Card, CardContent } from '../../../components/ui/Card';
import { Skeleton } from '../../../components/ui/Skeleton';
import { EmptyState } from '../../../components/ui/EmptyState';
import { chartTooltipStyle } from '../../../components/ui/ChartTooltip';
import { formatCurrency } from '../../../lib/utils';
import { formatPayrollCycleLabel } from '../../../config/locale';
import { formatCompactINR } from '../../shared/formatters';
import { DataLoadError } from '../../../components/common/StateView';

interface PayrollAnalyticsTabProps {
  canViewGlobalPayroll: boolean;
}

const shortCycle = (key: string) => {
  const label = formatPayrollCycleLabel(key);
  const [month, year] = label.split(' ');
  return month && year ? `${month.slice(0, 3)} ${year}` : label;
};

export const PayrollAnalyticsTab: React.FC<PayrollAnalyticsTabProps> = ({ canViewGlobalPayroll }) => {
  const { data: analytics, isError, isLoading, refetch } = useQuery({
    queryKey: queryKeys.payroll.analytics(),
    queryFn: () => payrollService.getPayrollAnalytics(),
    // Requires payroll.view.
    enabled: canViewGlobalPayroll,
  });

  const trend = (analytics?.monthlyExpenses ?? []).map((m) => ({ ...m, label: shortCycle(m.cycle) }));
  const components = (analytics?.componentDistribution ?? []).filter((c) => c.value > 0);
  const departments = analytics?.departmentBreakdown ?? [];

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6" aria-busy="true">
        <Skeleton className="h-80 rounded-xl" />
        <Skeleton className="h-80 rounded-xl" />
      </div>
    );
  }

  if (!isError && trend.length === 0) {
    return (
      <EmptyState
        icon={BarChart3}
        title="No payroll has been run yet"
        description="Charts appear once payslips exist. Run the payroll cycle from the Monthly Payroll tab."
      />
    );
  }

  return (
    <div className="space-y-6">
      <DataLoadError show={isError} what="Payroll analytics" onRetry={() => { void refetch(); }} />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card className="shadow-2xs">
          <CardContent className="p-5 space-y-4">
            <div>
              <h4 className="font-bold text-sm text-foreground">Monthly Payroll Trend</h4>
              <p className="text-[11px] text-muted-foreground">Gross pay, net pay and income tax (TDS) for the last {trend.length} cycle(s), paid or not</p>
            </div>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={trend}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => formatCompactINR(v)} width={56} />
                  <Tooltip contentStyle={chartTooltipStyle} formatter={(value) => formatCurrency(Number(value))} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="gross" name="Gross pay" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="net" name="Net pay" fill="#10b981" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="taxes" name="Income tax (TDS)" fill="#ef4444" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        <Card className="shadow-2xs">
          <CardContent className="p-5 space-y-4">
            <div>
              <h4 className="font-bold text-sm text-foreground">Payroll Component Distribution</h4>
              <p className="text-[11px] text-muted-foreground">Totals of each salary component over the same cycles</p>
            </div>
            <div className="h-64 w-full">
              {components.length === 0 ? (
                <p className="text-xs text-muted-foreground pt-20 text-center">No component totals to show.</p>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={components} cx="50%" cy="50%" innerRadius={55} outerRadius={85} paddingAngle={2} dataKey="value" nameKey="name">
                      {components.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip contentStyle={chartTooltipStyle} formatter={(value) => formatCurrency(Number(value))} />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {departments.length > 0 && (
        <Card className="shadow-2xs">
          <CardContent className="p-5 space-y-3">
            <div>
              <h4 className="font-bold text-sm text-foreground">Net Pay by Department</h4>
              <p className="text-[11px] text-muted-foreground">Over the same cycles; average is per payslip</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-muted-foreground uppercase text-[10px] tracking-wider border-b">
                  <tr>
                    <th className="text-left py-2 pr-3">Department</th>
                    <th className="text-right py-2 px-3">Employees</th>
                    <th className="text-right py-2 px-3">Total net pay</th>
                    <th className="text-right py-2 pl-3">Average per payslip</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {departments.map((d) => (
                    <tr key={d.department}>
                      <td className="py-2 pr-3 font-semibold text-foreground">{d.department}</td>
                      <td className="py-2 px-3 text-right tabular-nums">{d.employeeCount}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{formatCurrency(d.totalPayroll)}</td>
                      <td className="py-2 pl-3 text-right font-mono tabular-nums">{formatCurrency(d.avgSalary)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
};
