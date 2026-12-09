import React, { useState } from 'react';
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
  Legend,
  LineChart,
  Line,
  AreaChart,
  Area,
} from 'recharts';
import { BarChart3, LineChart as LineChartIcon, PieChart as PieChartIcon, Activity } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { chartTooltipStyle } from '../../components/ui/ChartTooltip';
import { ReportType, ReportsDataBundle } from '../../types/reports';
import { formatCurrency } from '../../lib/utils';

const COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4', '#64748b'];

interface ReportChartsProps {
  reportType: ReportType;
  bundle: ReportsDataBundle;
}

export const ReportCharts: React.FC<ReportChartsProps> = ({ reportType, bundle }) => {
  const [chartMode, setChartMode] = useState<'bar' | 'line' | 'area' | 'pie'>('bar');

  if (reportType === 'attendance') {
    const data = bundle.attendance.dailyTrends;
    const deptData = bundle.attendance.departmentBreakdown;

    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="shadow-2xs border">
          <CardHeader className="p-4 border-b flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle className="text-sm font-extrabold flex items-center gap-2">
                <Activity className="h-4 w-4 text-emerald-500" />
                Daily Attendance & Late Trend
              </CardTitle>
              <CardDescription className="text-xs">Present vs Late vs Absent distribution across days</CardDescription>
            </div>
            <div className="flex items-center gap-1 bg-muted/60 p-1 rounded-lg">
              <Button aria-label="Bar chart view"
                variant={chartMode === 'bar' ? 'secondary' : 'ghost'}
                size="sm"
                className="h-7 w-7 p-0"
                onClick={() => setChartMode('bar')}
              >
                <BarChart3 className="h-3.5 w-3.5" />
              </Button>
              <Button aria-label="Area chart view"
                variant={chartMode === 'area' ? 'secondary' : 'ghost'}
                size="sm"
                className="h-7 w-7 p-0"
                onClick={() => setChartMode('area')}
              >
                <LineChartIcon className="h-3.5 w-3.5" />
              </Button>
            </div>
          </CardHeader>
          <CardContent className="p-4 pt-6 h-72">
            <ResponsiveContainer width="100%" height="100%">
              {chartMode === 'area' ? (
                <AreaChart data={data}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} opacity={0.15} />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(d: string) => (/^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : d)} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip contentStyle={chartTooltipStyle} />
                  <Area type="monotone" dataKey="present" name="Present %" stroke="#10b981" fill="#10b981" fillOpacity={0.2} />
                  <Area type="monotone" dataKey="late" name="Late Arrivals" stroke="#f59e0b" fill="#f59e0b" fillOpacity={0.2} />
                </AreaChart>
              ) : (
                <BarChart data={data}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} opacity={0.15} />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(d: string) => (/^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : d)} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip contentStyle={chartTooltipStyle} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="present" name="Present" fill="#10b981" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="late" name="Late" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="absent" name="Absent" fill="#ef4444" radius={[4, 4, 0, 0]} />
                </BarChart>
              )}
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card className="shadow-2xs border">
          <CardHeader className="p-4 border-b">
            <CardTitle className="text-sm font-extrabold flex items-center gap-2">
              <PieChartIcon className="h-4 w-4 text-emerald-500" />
              Department Attendance Compliance
            </CardTitle>
            <CardDescription className="text-xs">Average attendance percentage by department</CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-6 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={deptData} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" horizontal={false} opacity={0.15} />
                <XAxis type="number" domain={[80, 100]} tick={{ fontSize: 11 }} />
                <YAxis dataKey="department" type="category" width={110} tick={{ fontSize: 11 }} />
                <Tooltip contentStyle={chartTooltipStyle} formatter={(val) => [`${val}%`, 'Attendance Rate']} />
                <Bar dataKey="rate" fill="#3b82f6" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (reportType === 'payroll') {
    const trend = bundle.payroll.monthlyExpensesTrend;
    const deptPayroll = bundle.payroll.departmentPayroll;

    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="shadow-2xs border">
          <CardHeader className="p-4 border-b flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-sm font-extrabold">Monthly Payroll Expenditure Trend</CardTitle>
              <CardDescription className="text-xs">Gross pay, net pay and income tax (TDS) per payroll cycle</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="p-4 pt-6 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trend}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} opacity={0.15} />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => formatCompactINR(v)} />
                <Tooltip contentStyle={chartTooltipStyle} formatter={(v, name) => [formatCurrency(Number(v)), name]} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Area type="monotone" dataKey="gross" name="Gross Salary" stroke="#3b82f6" fill="#3b82f6" fillOpacity={0.15} />
                <Area type="monotone" dataKey="net" name="Net Pay" stroke="#10b981" fill="#10b981" fillOpacity={0.2} />
                <Area type="monotone" dataKey="tax" name="Income Tax (TDS)" stroke="#ef4444" fill="#ef4444" fillOpacity={0.15} />
              </AreaChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card className="shadow-2xs border">
          <CardHeader className="p-4 border-b">
            <CardTitle className="text-sm font-extrabold">Department Payroll Spend Allocation</CardTitle>
            <CardDescription className="text-xs">Gross pay by department for the selected period</CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-6 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={deptPayroll}
                  dataKey="totalSalary"
                  nameKey="department"
                  cx="50%"
                  cy="50%"
                  outerRadius={85}
                  innerRadius={45}
                  paddingAngle={3}
                  label={({ name, percent }: { name?: string; percent?: number }) => `${name || ''}: ${((percent || 0) * 100).toFixed(0)}%`}
                >

                  {deptPayroll.map((_, idx) => (
                    <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip contentStyle={chartTooltipStyle} formatter={(v) => [formatCurrency(Number(v)), 'Total Spend']} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
              </PieChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (reportType === 'leave') {
    const lveTypes = bundle.leave.leaveTypeBreakdown;
    const lveDepts = bundle.leave.departmentLeaveBreakdown;

    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="shadow-2xs border">
          <CardHeader className="p-4 border-b">
            <CardTitle className="text-sm font-extrabold">Leave Category Distribution</CardTitle>
            <CardDescription className="text-xs">Breakdown of days taken by leave classification</CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-6 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={lveTypes}
                  dataKey="days"
                  nameKey="type"
                  cx="50%"
                  cy="50%"
                  outerRadius={85}
                  label={({ name, value }) => `${name} (${value} days)`}
                >
                  {lveTypes.map((entry, idx) => (
                    <Cell key={idx} fill={entry.color || COLORS[idx % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip contentStyle={chartTooltipStyle} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
              </PieChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card className="shadow-2xs border">
          <CardHeader className="p-4 border-b">
            <CardTitle className="text-sm font-extrabold">Department Leave Days Taken</CardTitle>
            <CardDescription className="text-xs">Total cumulative leave days by department</CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-6 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={lveDepts}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} opacity={0.15} />
                <XAxis dataKey="department" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip contentStyle={chartTooltipStyle} />
                <Bar dataKey="totalDays" name="Total Leave Days" fill="#f59e0b" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (reportType === 'employee') {
    const joining = bundle.employee.joiningTrend;
    const tenure = bundle.employee.tenureBreakdown;

    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="shadow-2xs border">
          <CardHeader className="p-4 border-b">
            <CardTitle className="text-sm font-extrabold">Workforce Hiring vs Attrition Trend</CardTitle>
            <CardDescription className="text-xs">Quarterly headcount additions and exits</CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-6 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={joining}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} opacity={0.15} />
                <XAxis dataKey="quarter" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip contentStyle={chartTooltipStyle} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Line type="monotone" dataKey="joined" name="Joined Staff" stroke="#10b981" strokeWidth={2.5} />
                <Line type="monotone" dataKey="departed" name="Departed Staff" stroke="#ef4444" strokeWidth={2.5} />
              </LineChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card className="shadow-2xs border">
          <CardHeader className="p-4 border-b">
            <CardTitle className="text-sm font-extrabold">Employee Tenure Distribution</CardTitle>
            <CardDescription className="text-xs">Years of service breakdown across headcount</CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-6 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={tenure}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} opacity={0.15} />
                <XAxis dataKey="range" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip contentStyle={chartTooltipStyle} />
                <Bar dataKey="count" name="Employees" fill="#8b5cf6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (reportType === 'department') {
    const depts = bundle.department.departmentsList;
    const showBudget = bundle.department.budgetsVisible;

    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="shadow-2xs border">
          <CardHeader className="p-4 border-b">
            <CardTitle className="text-sm font-extrabold">
              {showBudget ? 'Department Budget vs Average Salary' : 'Average Salary by Department'}
            </CardTitle>
            <CardDescription className="text-xs">
              {showBudget ? 'Monthly budget vs employee compensation average' : 'Employee compensation average'}
            </CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-6 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={depts}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} opacity={0.15} />
                <XAxis dataKey="code" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => formatCompactINR(v)} />
                <Tooltip contentStyle={chartTooltipStyle} formatter={(v, name) => [formatCurrency(Number(v)), name]} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                {showBudget && <Bar dataKey="monthlyBudget" name="Monthly Budget" fill="#06b6d4" radius={[4, 4, 0, 0]} />}
                <Bar dataKey="avgSalary" name="Avg Salary" fill="#3b82f6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card className="shadow-2xs border">
          <CardHeader className="p-4 border-b">
            <CardTitle className="text-sm font-extrabold">Headcount Distribution by Department</CardTitle>
            <CardDescription className="text-xs">Active staff proportion in each division</CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-6 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={depts}
                  dataKey="headCount"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  outerRadius={85}
                  label={({ name, value }) => `${name}: ${value}`}
                >
                  {depts.map((_, idx) => (
                    <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip contentStyle={chartTooltipStyle} />
              </PieChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (reportType === 'performance') {
    const ratings = bundle.performance.ratingDistribution;
    const deptPerf = bundle.performance.departmentPerformance;

    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="shadow-2xs border">
          <CardHeader className="p-4 border-b">
            <CardTitle className="text-sm font-extrabold">Performance Rating Distribution</CardTitle>
            <CardDescription className="text-xs">Rating scale spectrum across appraisal cycles</CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-6 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={ratings}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} opacity={0.15} />
                <XAxis dataKey="range" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip contentStyle={chartTooltipStyle} />
                <Bar dataKey="count" name="Reviews" fill="#ec4899" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card className="shadow-2xs border">
          <CardHeader className="p-4 border-b">
            <CardTitle className="text-sm font-extrabold">Department Average Rating & Goal Completion</CardTitle>
            <CardDescription className="text-xs">Average performance score by department</CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-6 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={deptPerf}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} opacity={0.15} />
                <XAxis dataKey="department" tick={{ fontSize: 11 }} />
                <YAxis domain={[0, 5]} tick={{ fontSize: 11 }} />
                <Tooltip contentStyle={chartTooltipStyle} />
                <Bar dataKey="avgRating" name="Avg Score (/5.0)" fill="#3b82f6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>
    );
  }

  return null;
};
