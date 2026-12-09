import React from 'react';
import { formatCompactINR } from '../shared/formatters';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { Building2, IndianRupee, Users, TrendingUp, Award } from 'lucide-react';

import { Department } from '../../types/department';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../components/ui/Card';
import { chartTooltipStyle } from '../../components/ui/ChartTooltip';
import { StateView } from '../../components/common/StateView';
import { formatCurrency } from '../../lib/utils';
import { isBudgetVisible, budgetUtilisation, sumRecorded } from '../../utils/departmentBudget';

const COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4'];

interface DepartmentAnalyticsViewProps {
  departments: Department[];
  onSelectDepartment: (id: string) => void;
}

export const DepartmentAnalyticsView: React.FC<DepartmentAnalyticsViewProps> = ({
  departments,
  onSelectDepartment: _onSelectDepartment,
}) => {
  /*
   * This view aggregates the `departments` prop it is already given; every
   * figure below is derived from it. It previously also issued a query whose
   * result was never read, and which only worked because the service defaulted
   * to a hardcoded department id ('dept-eng'). Removing it drops a request that
   * fetched one arbitrary department's analytics and discarded them.
   */
  const isLoading = false;
  const isError = false;
  const refetch = () => {};

  // Budget fields are absent for callers not entitled to them.
  const budgetDepts = departments.filter(isBudgetVisible);
  const allBudgetsVisible = budgetDepts.length > 0 && budgetDepts.length === departments.length;
  const totalBudget = allBudgetsVisible ? sumRecorded(departments.map((d) => d.annualBudget)) : null;
  const totalSpent = allBudgetsVisible ? sumRecorded(departments.map((d) => d.spentBudget)) : null;
  const totalPct = budgetUtilisation(totalBudget, totalSpent);
  const totalHeadcount = departments.reduce((acc, d) => acc + d.employeeCount, 0);
  const avgKpiScore = departments.length > 0
    ? Math.round(departments.reduce((acc, d) => acc + d.kpiProgress, 0) / departments.length)
    : 0;

  // Unset figures stay null, so the chart shows a gap rather than a ₹0 bar.
  const budgetChartData = budgetDepts.map((d) => ({
    name: d.name,
    code: d.code,
    allocated: d.annualBudget ?? null,
    spent: d.spentBudget ?? null,
  }));

  const headcountData = departments.map((d) => ({
    name: d.name,
    value: d.employeeCount,
  }));

  const kpiData = departments.map((d) => ({
    name: d.name,
    kpiProgress: d.kpiProgress,
  }));

  return (
    <StateView isLoading={isLoading} isError={isError} onRetry={() => refetch()}>
      <div className="space-y-6">
        {/* KPI High Level Banner */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <Card className="border shadow-2xs">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="p-3 bg-primary/10 text-primary rounded-xl">
                <Building2 className="h-6 w-6" />
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-muted-foreground">Total Units</span>
                <p className="text-xl font-black text-foreground">{departments.length} Departments</p>
                <span className="text-[10px] text-muted-foreground">Active Organizations</span>
              </div>
            </CardContent>
          </Card>

          {allBudgetsVisible && (
            <Card className="border shadow-2xs">
              <CardContent className="p-4 flex items-center gap-3">
                <div className="p-3 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 rounded-xl">
                  <IndianRupee className="h-6 w-6" />
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-muted-foreground">Total Budget</span>
                  <p className="text-xl font-black text-emerald-600 dark:text-emerald-400">
                    {totalBudget === null ? '—' : formatCurrency(totalBudget)}
                  </p>
                  <span className="text-[10px] text-muted-foreground">
                    {totalPct === null ? 'Not every department has a budget and spend set' : `${totalPct}% Executed YTD`}
                  </span>
                </div>
              </CardContent>
            </Card>
          )}

          <Card className="border shadow-2xs">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="p-3 bg-blue-500/10 text-blue-600 dark:text-blue-400 rounded-xl">
                <Users className="h-6 w-6" />
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-muted-foreground">Total Workforce</span>
                <p className="text-xl font-black text-foreground">{totalHeadcount} Staff Members</p>
                <span className="text-[10px] text-muted-foreground">Across all units</span>
              </div>
            </CardContent>
          </Card>

          <Card className="border shadow-2xs">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="p-3 bg-amber-500/10 text-amber-600 dark:text-amber-400 rounded-xl">
                <Award className="h-6 w-6" />
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-muted-foreground">Avg KPI Score</span>
                <p className="text-xl font-black text-amber-600 dark:text-amber-400">{avgKpiScore}%</p>
                <span className="text-[10px] text-muted-foreground">Org Performance</span>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Charts Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Budget vs Spent Bar Chart — only departments whose budget the caller may see */}
          {budgetDepts.length > 0 && (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-extrabold flex items-center gap-2">
                <IndianRupee className="h-4 w-4 text-emerald-600 dark:text-emerald-400" /> Department Budget Allocation vs Actual Spent
              </CardTitle>
              <CardDescription className="text-xs">
                Comparison of annual budget vs execution by department
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={budgetChartData} margin={{ top: 10, right: 10, left: 0, bottom: 20 }}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                    <XAxis dataKey="code" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} tickFormatter={(val) => formatCompactINR(val)} />
                    <Tooltip contentStyle={chartTooltipStyle} formatter={(val) => formatCurrency(Number(val))} />
                    <Bar dataKey="allocated" fill="#93c5fd" name="Allocated Budget" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="spent" fill="#2563eb" name="Spent to Date" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>
          )}

          {/* Workforce Distribution Pie Chart */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-extrabold flex items-center gap-2">
                <Users className="h-4 w-4 text-primary" /> Headcount Distribution
              </CardTitle>
              <CardDescription className="text-xs">
                Proportion of active employees across organizational units
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="h-72 w-full flex items-center justify-center">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={headcountData}
                      cx="50%"
                      cy="50%"
                      innerRadius={60}
                      outerRadius={95}
                      paddingAngle={4}
                      dataKey="value"
                      label={({ name, value }) => `${name}: ${value}`}
                    >
                      {headcountData.map((_, index) => (
                        <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip contentStyle={chartTooltipStyle} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          {/* Department KPI Completion */}
          <Card className="lg:col-span-2">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-extrabold flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-blue-600 dark:text-blue-400" /> Department KPI & OKR Completion Rates (%)
              </CardTitle>
              <CardDescription className="text-xs">
                Performance evaluation and goal completion score by department
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={kpiData} layout="vertical" margin={{ top: 5, right: 30, left: 40, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                    <XAxis type="number" domain={[0, 100]} tickFormatter={(v) => `${v}%`} />
                    <YAxis dataKey="name" type="category" tick={{ fontSize: 11 }} width={120} />
                    <Tooltip contentStyle={chartTooltipStyle} formatter={(val) => `${val}%`} />
                    <Bar dataKey="kpiProgress" fill="#10b981" radius={[0, 4, 4, 0]} name="KPI Completion Rate" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </StateView>
  );
};
