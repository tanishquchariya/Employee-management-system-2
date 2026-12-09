import React from 'react';
import { formatCompactINR } from '../shared/formatters';
import {
  Users,
  Calendar,
  IndianRupee,
  Clock,
  Building2,
  Award,
  TrendingUp,
  ArrowUpRight,
  ShieldCheck,
  FileCheck2,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
} from 'recharts';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { ReportsDataBundle, ReportType } from '../../types/reports';
import { formatCurrency } from '../../lib/utils';
import { chartTooltipStyle } from '../../components/ui/ChartTooltip';

const COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4'];

interface ExecutiveOverviewDashboardProps {
  bundle: ReportsDataBundle;
  onSelectReportType: (type: ReportType) => void;
}

export const ExecutiveOverviewDashboard: React.FC<ExecutiveOverviewDashboardProps> = ({
  bundle,
  onSelectReportType,
}) => {
  const { attendance, payroll, leave, employee, department, performance } = bundle;

  return (
    <div className="space-y-6">
      {/* Executive Key Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        <Card
          onClick={() => onSelectReportType('attendance')}
          className="cursor-pointer border hover:border-emerald-500/50 hover:shadow-xs transition-all bg-card"
        >
          <CardContent className="p-3.5 space-y-1">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-[10px] font-extrabold uppercase tracking-wider">Attendance</span>
              <Calendar className="h-4 w-4 text-emerald-500" />
            </div>
            <div className="text-xl font-black text-foreground">{attendance.avgAttendanceRate}%</div>
            <div className="flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400 font-bold">
              <TrendingUp className="h-3 w-3" /> {attendance.totalPresent} present days
            </div>
          </CardContent>
        </Card>

        <Card
          onClick={() => onSelectReportType('payroll')}
          className="cursor-pointer border hover:border-primary/50 hover:shadow-xs transition-all bg-card"
        >
          <CardContent className="p-3.5 space-y-1">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-[10px] font-extrabold uppercase tracking-wider">Monthly Spend</span>
              <IndianRupee className="h-4 w-4 text-primary" />
            </div>
            <div className="text-xl font-black text-foreground">{formatCurrency(payroll.totalGrossSalary)}</div>
            <div className="flex items-center gap-1 text-[11px] text-primary font-bold">
              <ArrowUpRight className="h-3 w-3" /> {payroll.processedCount} payslips
            </div>
          </CardContent>
        </Card>

        <Card
          onClick={() => onSelectReportType('leave')}
          className="cursor-pointer border hover:border-amber-500/50 hover:shadow-xs transition-all bg-card"
        >
          <CardContent className="p-3.5 space-y-1">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-[10px] font-extrabold uppercase tracking-wider">Leave Off</span>
              <Clock className="h-4 w-4 text-amber-500" />
            </div>
            <div className="text-xl font-black text-foreground">{leave.totalDaysTaken} Days</div>
            <div className="flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400 font-bold">
              <FileCheck2 className="h-3 w-3" /> {leave.approvedCount} Approved Requests
            </div>
          </CardContent>
        </Card>

        <Card
          onClick={() => onSelectReportType('employee')}
          className="cursor-pointer border hover:border-purple-500/50 hover:shadow-xs transition-all bg-card"
        >
          <CardContent className="p-3.5 space-y-1">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-[10px] font-extrabold uppercase tracking-wider">Headcount</span>
              <Users className="h-4 w-4 text-purple-500" />
            </div>
            <div className="text-xl font-black text-foreground">{employee.totalHeadcount} Staff</div>
            <div className="flex items-center gap-1 text-[11px] text-purple-600 dark:text-purple-400 font-bold">
              <ShieldCheck className="h-3 w-3" /> {employee.activeCount} Active
            </div>
          </CardContent>
        </Card>

        <Card
          onClick={() => onSelectReportType('department')}
          className="cursor-pointer border hover:border-cyan-500/50 hover:shadow-xs transition-all bg-card"
        >
          <CardContent className="p-3.5 space-y-1">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-[10px] font-extrabold uppercase tracking-wider">Divisions</span>
              <Building2 className="h-4 w-4 text-cyan-500" />
            </div>
            <div className="text-xl font-black text-foreground">{department.totalDepartments} Depts</div>
            {department.budgetsVisible && (
              <div className="flex items-center gap-1 text-[11px] text-cyan-600 dark:text-cyan-400 font-bold">
                Budget: {department.totalMonthlyBudget === null ? '—' : formatCurrency(department.totalMonthlyBudget)}
              </div>
            )}
          </CardContent>
        </Card>

        <Card
          onClick={() => onSelectReportType('performance')}
          className="cursor-pointer border hover:border-pink-500/50 hover:shadow-xs transition-all bg-card"
        >
          <CardContent className="p-3.5 space-y-1">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-[10px] font-extrabold uppercase tracking-wider">Avg Score</span>
              <Award className="h-4 w-4 text-pink-500" />
            </div>
            <div className="text-xl font-black text-foreground">{performance.avgCompanyRating} / 5.0</div>
            <div className="flex items-center gap-1 text-[11px] text-pink-600 dark:text-pink-400 font-bold">
              {performance.completionRate}% Reviews Done
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Grid of Visual Analytics Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Payroll vs Tax Budget */}
        <Card className="lg:col-span-2 shadow-2xs border">
          <CardHeader className="p-4 border-b flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-sm font-extrabold">Executive Payroll Expenditure & Tax Breakdown</CardTitle>
              <CardDescription className="text-xs">Monthly company spend overview across budget cycles</CardDescription>
            </div>
            <Badge variant="default">Payroll Analytics</Badge>
          </CardHeader>
          <CardContent className="p-4 pt-6 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={payroll.monthlyExpensesTrend}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} opacity={0.15} />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => formatCompactINR(v)} />
                <Tooltip contentStyle={chartTooltipStyle} formatter={(v) => [formatCurrency(Number(v)), 'Amount']} />
                <Bar dataKey="gross" name="Gross Pay" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                <Bar dataKey="net" name="Net Pay" fill="#10b981" radius={[4, 4, 0, 0]} />
                <Bar dataKey="tax" name="Tax Deductions" fill="#ec4899" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        {/* Headcount by Department */}
        <Card className="shadow-2xs border">
          <CardHeader className="p-4 border-b">
            <CardTitle className="text-sm font-extrabold">Workforce Allocation</CardTitle>
            <CardDescription className="text-xs">Headcount proportion per division</CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-6 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  // Headcount by department from the staff records (payslip counts were shown, and nothing without payroll access).
                  data={department.departmentsList.filter((d) => d.headCount > 0)}
                  dataKey="headCount"
                  nameKey="name"
                  cx="50%"
                  cy="45%"
                  outerRadius={75}
                  innerRadius={40}
                  paddingAngle={3}
                >
                  {department.departmentsList.filter((d) => d.headCount > 0).map((_, idx) => (
                    <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip contentStyle={chartTooltipStyle} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
              </PieChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

      </div>

      {/* Second Row of Analytics */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Attendance Trends */}
        <Card className="shadow-2xs border">
          <CardHeader className="p-4 border-b flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-sm font-extrabold">Attendance & Punctuality</CardTitle>
              <CardDescription className="text-xs">Present and late arrivals per day in the selected period</CardDescription>
            </div>
            {/* Was a literal "96% Compliance", whatever the data said. */}
            <Badge variant={attendance.totalRecords ? 'success' : 'outline'}>
              {attendance.totalRecords ? `${attendance.avgAttendanceRate}% at work` : 'No records'}
            </Badge>
          </CardHeader>
          <CardContent className="p-4 pt-6 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={attendance.dailyTrends}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} opacity={0.15} />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(d: string) => (/^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : d)} />
                <YAxis domain={[80, 100]} tick={{ fontSize: 11 }} />
                <Tooltip contentStyle={chartTooltipStyle} />
                <Line type="monotone" dataKey="present" name="Present %" stroke="#10b981" strokeWidth={3} />
                <Line type="monotone" dataKey="late" name="Late Arrivals" stroke="#f59e0b" strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        {/* Department Budgets — only for callers who may see budgets */}
        {department.budgetsVisible && (
        <Card className="shadow-2xs border">
          <CardHeader className="p-4 border-b flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-sm font-extrabold">Department Monthly Budgeting</CardTitle>
              <CardDescription className="text-xs">Division budget vs headcount ratio</CardDescription>
            </div>
            <Badge variant="outline">Enterprise Division</Badge>
          </CardHeader>
          <CardContent className="p-4 pt-6 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={department.departmentsList}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} opacity={0.15} />
                <XAxis dataKey="code" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => formatCompactINR(v)} />
                <Tooltip contentStyle={chartTooltipStyle} formatter={(v) => [formatCurrency(Number(v)), 'Budget']} />
                <Bar dataKey="monthlyBudget" fill="#06b6d4" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
        )}
      </div>
    </div>
  );
};
