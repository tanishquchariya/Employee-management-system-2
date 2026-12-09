import React, { useState } from 'react';
import { Avatar } from '../../components/ui/Avatar';
import { useQuery } from '@tanstack/react-query';
import {
  Building2,
  Users,
  IndianRupee,
  MapPin,
  Mail,
  Phone,
  TrendingUp,
  Target,
  FileText,
  BarChart3,
  Download,
  UserCheck,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  LineChart,
  Line,
} from 'recharts';

import { Department } from '../../types/department';
import { departmentService } from '../../services/department.service';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '../../components/ui/Table';
import { Dialog } from '../../components/ui/Dialog';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardContent } from '../../components/ui/Card';
import { StateView } from '../../components/common/StateView';
import { formatCurrency, formatDate } from '../../lib/utils';
import { isBudgetVisible, isRecorded, formatBudgetAmount, budgetUtilisation } from '../../utils/departmentBudget';

interface DepartmentDetailModalProps {
  departmentId: string | null;
  isOpen: boolean;
  onClose: () => void;
  onEdit?: (dept: Department) => void;
}

export const DepartmentDetailModal: React.FC<DepartmentDetailModalProps> = ({
  departmentId,
  isOpen,
  onClose,
  onEdit,
}) => {
  const [activeTab, setActiveTab] = useState<'overview' | 'budget' | 'employees' | 'performance' | 'charts' | 'reports'>('overview');

  const {
    data: dept,
    isLoading: isDeptLoading,
    isError: isDeptError,
    error: deptError,
    refetch: refetchDept,
  } = useQuery({
    queryKey: ['department-detail', departmentId],
    queryFn: () => (departmentId ? departmentService.getDepartmentById(departmentId) : null),
    enabled: !!departmentId && isOpen,
  });

  const {
    data: roster = [],
    isLoading: isRosterLoading,
  } = useQuery({
    queryKey: ['department-employees', departmentId],
    queryFn: () => (departmentId ? departmentService.getDepartmentEmployees(departmentId) : []),
    enabled: !!departmentId && isOpen,
  });

  const {
    data: analytics,
    isLoading: isAnalyticsLoading,
  } = useQuery({
    queryKey: ['department-analytics', departmentId],
    queryFn: () => (departmentId ? departmentService.getDepartmentAnalytics(departmentId) : null),
    enabled: !!departmentId && isOpen,
  });

  if (!departmentId) return null;

  // Budget fields are absent when the caller may not see this department's budget.
  const budgetVisible = isBudgetVisible(dept);
  const spentPct = dept ? budgetUtilisation(dept.annualBudget, dept.spentBudget) : null;
  const remainingBudget = dept && isRecorded(dept.annualBudget) && isRecorded(dept.spentBudget)
    ? dept.annualBudget - dept.spentBudget
    : null;
  const tab = activeTab === 'budget' && !budgetVisible ? 'overview' : activeTab;

  const exportDepartmentReportCSV = () => {
    if (!dept) return;
    /*
     * Compensation is not in this export. The roster endpoint deliberately
     * omits `baseSalary` — departments.view is a broader permission than
     * employees.view_salary — so the "Base Salary" column exported an empty
     * value for every row and implied a figure the caller was not entitled to.
     */
    const headers = ['Employee ID', 'Name', 'Email', 'Designation', 'Status', 'Location'];
    const rows = roster.map((emp) => [
      emp.employeeCode,
      `"${emp.fullName}"`,
      emp.email,
      `"${emp.designation}"`,
      emp.status,
      `"${emp.location ?? ''}"`,
    ]);

    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `${dept.code}_Department_Report.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={dept ? `${dept.name} (${dept.code})` : 'Department Details'}
      description="In-depth analytics, budget management, employee roster, and performance indicators."
      maxWidth="2xl"
    >
      <StateView
        isLoading={isDeptLoading}
        isError={isDeptError}
        errorMessage={deptError instanceof Error ? deptError.message : undefined}
        onRetry={() => refetchDept()}
      >
        {dept && (
          <div className="space-y-6">
            {/* Header Summary Banner */}
            <div className="p-4 rounded-xl border bg-card shadow-2xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="p-3 bg-primary/10 rounded-2xl text-primary font-bold">
                    <Building2 className="h-6 w-6" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-xl font-black text-foreground">{dept.name}</h2>
                      <Badge variant="outline">{dept.code}</Badge>
                      <Badge variant={dept.status === 'Active' ? 'success' : 'secondary'}>
                        {dept.status}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground flex items-center gap-2 mt-0.5">
                      <MapPin className="h-3.5 w-3.5" /> {dept.location} • Created {formatDate(dept.createdDate)}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {onEdit && (
                    <Button variant="outline" size="sm" onClick={() => onEdit(dept)}>
                      Edit Unit
                    </Button>
                  )}
                  <Button variant="outline" size="sm" onClick={exportDepartmentReportCSV} className="gap-1.5">
                    <Download className="h-3.5 w-3.5" /> CSV Report
                  </Button>
                </div>
              </div>

              {dept.missionStatement && (
                <div className="p-2.5 rounded-lg bg-muted/40 border text-xs text-muted-foreground italic">
                  "{dept.missionStatement}"
                </div>
              )}

              {/* Tags */}
              {dept.tags && dept.tags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {dept.tags.map((tag, i) => (
                    <Badge key={i} variant="secondary" className="text-[10px]">
                      #{tag}
                    </Badge>
                  ))}
                </div>
              )}
            </div>

            {/* Navigation Tabs */}
            <div className="flex items-center gap-1 border-b overflow-x-auto pb-1 text-xs font-medium">
              <button
                onClick={() => setActiveTab('overview')}
                className={`px-3 py-2 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                  tab === 'overview'
                    ? 'bg-primary text-primary-foreground font-bold'
                    : 'text-muted-foreground hover:bg-muted'
                }`}
              >
                <Building2 className="h-3.5 w-3.5" /> Overview & Head
              </button>
              {budgetVisible && (
              <button
                onClick={() => setActiveTab('budget')}
                className={`px-3 py-2 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                  tab === 'budget'
                    ? 'bg-primary text-primary-foreground font-bold'
                    : 'text-muted-foreground hover:bg-muted'
                }`}
              >
                <IndianRupee className="h-3.5 w-3.5" /> Budget & Finances
              </button>
              )}
              <button
                onClick={() => setActiveTab('employees')}
                className={`px-3 py-2 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                  tab === 'employees'
                    ? 'bg-primary text-primary-foreground font-bold'
                    : 'text-muted-foreground hover:bg-muted'
                }`}
              >
                <Users className="h-3.5 w-3.5" /> Staff Roster ({roster.length})
              </button>
              <button
                onClick={() => setActiveTab('performance')}
                className={`px-3 py-2 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                  tab === 'performance'
                    ? 'bg-primary text-primary-foreground font-bold'
                    : 'text-muted-foreground hover:bg-muted'
                }`}
              >
                <Target className="h-3.5 w-3.5" /> KPIs & OKRs
              </button>
              <button
                onClick={() => setActiveTab('charts')}
                className={`px-3 py-2 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                  tab === 'charts'
                    ? 'bg-primary text-primary-foreground font-bold'
                    : 'text-muted-foreground hover:bg-muted'
                }`}
              >
                <BarChart3 className="h-3.5 w-3.5" /> Analytics & Charts
              </button>
              <button
                onClick={() => setActiveTab('reports')}
                className={`px-3 py-2 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                  tab === 'reports'
                    ? 'bg-primary text-primary-foreground font-bold'
                    : 'text-muted-foreground hover:bg-muted'
                }`}
              >
                <FileText className="h-3.5 w-3.5" /> Reports & Audit
              </button>
            </div>

            {/* TAB 1: OVERVIEW & HEAD */}
            {tab === 'overview' && (
              <div className="space-y-5">
                {/* Metrics Cards Grid */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <div className="p-3 border rounded-xl bg-card">
                    <span className="text-[10px] uppercase font-bold text-muted-foreground">Total Staff</span>
                    <p className="text-xl font-black text-foreground mt-1 flex items-center gap-1">
                      <Users className="h-4 w-4 text-primary" /> {dept.employeeCount}
                    </p>
                    <span className="text-[10px] text-muted-foreground">Active Members</span>
                  </div>

                  {budgetVisible && (
                    <div className="p-3 border rounded-xl bg-card" data-testid="dept-detail-budget">
                      <span className="text-[10px] uppercase font-bold text-muted-foreground">Annual Budget</span>
                      <p className="text-xl font-black text-emerald-600 dark:text-emerald-400 mt-1">
                        {formatBudgetAmount(dept.annualBudget)}
                      </p>
                      <span className="text-[10px] text-muted-foreground">
                        {spentPct === null ? 'Utilisation not available' : `${spentPct}% utilized`}
                      </span>
                    </div>
                  )}

                  <div className="p-3 border rounded-xl bg-card">
                    <span className="text-[10px] uppercase font-bold text-muted-foreground">KPI Progress</span>
                    <p className="text-xl font-black text-blue-600 dark:text-blue-400 mt-1 flex items-center gap-1">
                      <TrendingUp className="h-4 w-4" /> {dept.kpiProgress}%
                    </p>
                    <span className="text-[10px] text-muted-foreground">Quarterly Score</span>
                  </div>

                  <div className="p-3 border rounded-xl bg-card">
                    <span className="text-[10px] uppercase font-bold text-muted-foreground">Active Projects</span>
                    <p className="text-xl font-black text-amber-600 dark:text-amber-400 mt-1">
                      {dept.activeProjectsCount ?? '—'}
                    </p>
                    <span className="text-[10px] text-muted-foreground">Milestones in Flight</span>
                  </div>
                </div>

                {/* Department Head Section */}
                <Card>
                  <CardContent className="p-5 space-y-4">
                    <div className="flex items-center justify-between border-b pb-3">
                      <h3 className="font-bold text-foreground text-sm uppercase tracking-wider flex items-center gap-2">
                        <UserCheck className="h-4 w-4 text-primary" /> Department Leadership
                      </h3>
                      <Badge variant="outline" className="text-[10px]">Head of Department</Badge>
                    </div>

                    <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4">
                      {dept.headAvatar ? (
                        <Avatar src={dept.headAvatar} name={dept.headName} size="xl" className="h-16 w-16 rounded-full border-2 border-primary/20 shrink-0" />
                      ) : (
                        <div className="h-16 w-16 rounded-full bg-primary/10 text-primary flex items-center justify-center font-black text-xl shrink-0">
                          {/* Guarded: a department with no assigned head has no headName. */}
                          {dept.headName?.charAt(0) ?? '—'}
                        </div>
                      )}

                      <div className="space-y-2 text-center sm:text-left flex-1">
                        <div>
                          <h4 className="font-extrabold text-base text-foreground">{dept.headName}</h4>
                          <p className="text-xs font-medium text-primary">{dept.headTitle || (dept.headName ? 'Title not recorded' : 'No head assigned')}</p>
                        </div>

                        <div className="flex flex-wrap items-center justify-center sm:justify-start gap-4 text-xs text-muted-foreground">
                          <span className="flex items-center gap-1">
                            <Mail className="h-3.5 w-3.5 text-muted-foreground" /> {dept.headEmail}
                          </span>
                          {dept.headPhone && (
                            <span className="flex items-center gap-1">
                              <Phone className="h-3.5 w-3.5 text-muted-foreground" /> {dept.headPhone}
                            </span>
                          )}
                          <span className="flex items-center gap-1">
                            <Building2 className="h-3.5 w-3.5 text-muted-foreground" /> {dept.name}
                          </span>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                {/* Scope & Description */}
                <Card>
                  <CardContent className="p-5 space-y-2">
                    <h3 className="font-bold text-foreground text-sm uppercase tracking-wider">Functional Mandate</h3>
                    <p className="text-xs text-muted-foreground leading-relaxed">{dept.description}</p>
                  </CardContent>
                </Card>
              </div>
            )}

            {/* TAB 2: BUDGET & FINANCES */}
            {tab === 'budget' && (
              <div className="space-y-5">
                {/* Gauge & Metrics */}
                <div className="p-4 border rounded-xl bg-card space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-foreground">Annual Budget Allocation & Usage</span>
                    <span className="font-extrabold text-foreground">
                      {spentPct === null ? 'Utilisation not available' : `${spentPct}% Utilized`}
                    </span>
                  </div>

                  {/* Progress Bar — only with both figures recorded */}
                  {spentPct !== null && (
                    <div className="w-full bg-muted rounded-full h-3 overflow-hidden flex">
                      <div
                        className={`h-full transition-all ${
                          spentPct > 90 ? 'bg-red-500' : spentPct > 75 ? 'bg-amber-500' : 'bg-emerald-500'
                        }`}
                        style={{ width: `${Math.min(spentPct, 100)}%` }}
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2 text-center pt-2 text-xs">
                    <div className="p-2 border rounded-lg bg-muted/30">
                      <span className="text-[10px] text-muted-foreground uppercase font-bold">Allocated</span>
                      <p className="font-black text-foreground">{formatBudgetAmount(dept.annualBudget)}</p>
                    </div>
                    <div className="p-2 border rounded-lg bg-muted/30">
                      <span className="text-[10px] text-muted-foreground uppercase font-bold">Spent to Date</span>
                      <p className="font-black text-amber-600 dark:text-amber-400">{formatBudgetAmount(dept.spentBudget)}</p>
                    </div>
                    <div className="p-2 border rounded-lg bg-muted/30">
                      <span className="text-[10px] text-muted-foreground uppercase font-bold">Remaining</span>
                      <p className="font-black text-emerald-600 dark:text-emerald-400">{formatBudgetAmount(remainingBudget)}</p>
                    </div>
                  </div>
                </div>

                {/* Budget Categories Table */}
                <Card>
                  <CardContent className="p-5 space-y-3">
                    <h3 className="font-bold text-foreground text-sm uppercase tracking-wider flex items-center justify-between">
                      <span>Expense Categories Breakdown</span>
                      <span className="text-xs font-normal text-muted-foreground">YTD Execution</span>
                    </h3>

                    {dept.budgetBreakdown && dept.budgetBreakdown.length > 0 ? (
                      <Table className="text-xs">
                        <TableHeader>
                          <TableRow>
                            <TableHead className="py-2.5">Category</TableHead>
                            <TableHead className="py-2.5">Allocated</TableHead>
                            <TableHead className="py-2.5">Spent</TableHead>
                            <TableHead className="py-2.5">Utilization</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {dept.budgetBreakdown.map((item, index) => {
                            const util = budgetUtilisation(item.allocated, item.spent);
                            return (
                              <TableRow key={index}>
                                <TableCell className="py-2.5 font-bold text-foreground">{item.category}</TableCell>
                                <TableCell className="py-2.5 text-muted-foreground">{formatCurrency(item.allocated)}</TableCell>
                                <TableCell className="py-2.5 font-bold text-amber-600 dark:text-amber-400">
                                  {formatCurrency(item.spent)}
                                </TableCell>
                                <TableCell className="py-2.5">
                                  <div className="flex items-center gap-2">
                                    {util !== null && (
                                      <div className="w-16 bg-muted rounded-full h-1.5 overflow-hidden">
                                        <div
                                          className={`h-full ${util > 90 ? 'bg-red-500' : 'bg-emerald-500'}`}
                                          style={{ width: `${Math.min(util, 100)}%` }}
                                        />
                                      </div>
                                    )}
                                    <span className="text-[10px] font-bold">{util === null ? '—' : `${util}%`}</span>
                                  </div>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    ) : (
                      <p className="text-xs text-muted-foreground italic">No category breakdown available.</p>
                    )}
                  </CardContent>
                </Card>
              </div>
            )}

            {/* TAB 3: EMPLOYEES ROSTER */}
            {tab === 'employees' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-foreground">
                    Staff Roster ({roster.length} {roster.length === 1 ? 'member' : 'members'})
                  </span>
                  <span className="text-muted-foreground">Department: {dept.name}</span>
                </div>

                <StateView
                  isLoading={isRosterLoading}
                  isEmpty={roster.length === 0}
                  emptyTitle="No Employees Assigned"
                  emptyMessage="There are currently no active staff assigned to this department."
                >
                  <div className="border rounded-xl overflow-hidden text-xs divide-y max-h-80 overflow-y-auto">
                    {roster.map((emp) => (
                      <div key={emp.id} className="p-3 flex items-center justify-between hover:bg-muted/30 transition-colors">
                        <div className="flex items-center gap-3">
                          {/*
                            Reads fullName, which is what this endpoint returns.

                            This rendered `emp.firstName.charAt(0)`, and the
                            roster row shape from GET /departments/:id/employees
                            has no firstName at all — it returns fullName. So
                            this was `undefined.charAt` on EVERY row, crashing
                            the tab deterministically on any non-empty roster.
                            An optional chain would stop the crash and show
                            blank initials for everyone; Avatar derives them
                            from the name the endpoint actually sends.
                          */}
                          <Avatar employeeId={emp.id} hasPhoto={emp.hasPhoto} name={emp.fullName} size="md" />
                          <div>
                            <p className="font-bold text-foreground">{emp.fullName}</p>
                            <p className="text-[10px] text-muted-foreground">{emp.designation} • {emp.email}</p>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 text-right">
                          <div>
                            <Badge variant={emp.status === 'Active' ? 'success' : 'secondary'} className="text-[10px]">
                              {emp.status}
                            </Badge>
                            <p className="text-[10px] text-muted-foreground mt-0.5">{emp.location || '—'}</p>
                          </div>
                          {/*
                            The salary line here read `emp.baseSalary`, which
                            this endpoint does not return, so every row showed
                            ₹0/yr. It is not added to the projection on purpose:
                            departments.view does not imply
                            employees.view_salary.
                          */}
                        </div>
                      </div>
                    ))}
                  </div>
                </StateView>
              </div>
            )}

            {/* TAB 4: PERFORMANCE & KPIS */}
            {tab === 'performance' && (
              <div className="space-y-5">
                {/* KPIs List */}
                <Card>
                  <CardContent className="p-5 space-y-4">
                    <div className="flex items-center justify-between border-b pb-2">
                      <h3 className="font-bold text-foreground text-sm uppercase tracking-wider flex items-center gap-2">
                        <Target className="h-4 w-4 text-primary" /> Key Performance Indicators (KPIs)
                      </h3>
                      <Badge variant="outline" className="text-[10px]">Average Score: {dept.kpiProgress}%</Badge>
                    </div>

                    {dept.kpis && dept.kpis.length > 0 ? (
                      <div className="space-y-3">
                        {dept.kpis.map((kpi) => (
                          <div key={kpi.id} className="p-3 border rounded-xl bg-card space-y-2">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-extrabold text-foreground">{kpi.title}</span>
                              <Badge
                                variant={
                                  kpi.status === 'Completed'
                                    ? 'success'
                                    : kpi.status === 'On Track'
                                    ? 'default'
                                    : 'destructive'
                                }
                                className="text-[10px]"
                              >
                                {kpi.status}
                              </Badge>
                            </div>

                            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                              <span>Target: {kpi.target}</span>
                              {kpi.ownerName && <span>Owner: {kpi.ownerName}</span>}
                            </div>

                            {/* Progress bar */}
                            <div className="w-full bg-muted rounded-full h-2 overflow-hidden">
                              <div
                                className={`h-full ${
                                  kpi.progress >= 90 ? 'bg-emerald-500' : kpi.progress >= 70 ? 'bg-primary' : 'bg-amber-500'
                                }`}
                                style={{ width: `${kpi.progress}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground italic">No active KPIs defined.</p>
                    )}
                  </CardContent>
                </Card>

                {/* OKRs */}
                {dept.okrs && dept.okrs.length > 0 && (
                  <Card>
                    <CardContent className="p-5 space-y-4">
                      <h3 className="font-bold text-foreground text-sm uppercase tracking-wider">Objectives & Key Results (OKRs)</h3>
                      <div className="space-y-3">
                        {dept.okrs.map((okr) => (
                          <div key={okr.id} className="p-3 border rounded-xl bg-muted/20 space-y-2">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-bold text-foreground">{okr.objective}</span>
                              <Badge variant="secondary" className="text-[10px]">{okr.quarter}</Badge>
                            </div>

                            {okr.keyResults.map((kr) => (
                              <div key={kr.id} className="text-xs space-y-1 pt-1 border-t">
                                <div className="flex justify-between text-[11px]">
                                  <span className="text-muted-foreground">{kr.title}</span>
                                  <span className="font-bold">{kr.current} / {kr.target} {kr.unit}</span>
                                </div>
                              </div>
                            ))}
                          </div>
                        ))}
                      </div>
                    </CardContent>
                  </Card>
                )}
              </div>
            )}

            {/* TAB 5: CHARTS & ANALYTICS */}
            {tab === 'charts' && (
              <div className="space-y-6">
                <StateView isLoading={isAnalyticsLoading}>
                  {analytics ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                      {/* Budget vs Actual Category Chart — absent for callers without budget access */}
                      {analytics.budgetByCategory && (
                      <Card>
                        <CardContent className="p-4 space-y-2">
                          <h4 className="font-bold text-xs text-foreground flex items-center gap-1.5">
                            <BarChart3 className="h-4 w-4 text-primary" /> Expense Allocation by Category
                          </h4>
                          <div className="h-56 w-full">
                            <ResponsiveContainer width="100%" height="100%">
                              <BarChart data={analytics.budgetByCategory}>
                                <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                                <XAxis dataKey="category" tick={{ fontSize: 10 }} />
                                <YAxis tick={{ fontSize: 10 }} />
                                <Tooltip formatter={(val) => formatCurrency(Number(val))} />
                                <Bar dataKey="allocated" fill="#93c5fd" name="Allocated" radius={[4, 4, 0, 0]} />
                                <Bar dataKey="spent" fill="#3b82f6" name="Spent" radius={[4, 4, 0, 0]} />
                              </BarChart>
                            </ResponsiveContainer>
                          </div>
                        </CardContent>
                      </Card>
                      )}

                      {/* Headcount History */}
                      <Card>
                        <CardContent className="p-4 space-y-2">
                          <h4 className="font-bold text-xs text-foreground flex items-center gap-1.5">
                            <TrendingUp className="h-4 w-4 text-emerald-600 dark:text-emerald-400" /> Headcount Growth Trend
                          </h4>
                          <div className="h-56 w-full">
                            <ResponsiveContainer width="100%" height="100%">
                              <LineChart data={analytics.monthlyHeadcountHistory}>
                                <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                                <XAxis dataKey="month" tick={{ fontSize: 10 }} />
                                <YAxis tick={{ fontSize: 10 }} />
                                <Tooltip />
                                <Line type="monotone" dataKey="count" stroke="#10b981" strokeWidth={2.5} name="Staff Count" />
                              </LineChart>
                            </ResponsiveContainer>
                          </div>
                        </CardContent>
                      </Card>
                    </div>
                  ) : null}
                </StateView>
              </div>
            )}

            {/* TAB 6: REPORTS & AUDIT */}
            {tab === 'reports' && (
              <div className="space-y-4">
                <Card>
                  <CardContent className="p-5 space-y-4">
                    <h3 className="font-bold text-foreground text-sm uppercase tracking-wider flex items-center gap-2">
                      <FileText className="h-4 w-4 text-primary" /> Generated Department Audit Summary
                    </h3>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      Instant report generation for organizational governance, financial compliance, and leadership review.
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                      <Button variant="outline" onClick={exportDepartmentReportCSV} className="justify-start gap-2 text-xs">
                        <Download className="h-4 w-4 text-primary" /> Export Full Staff Roster (CSV)
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => {
                          window.print();
                        }}
                        className="justify-start gap-2 text-xs"
                      >
                        <FileText className="h-4 w-4 text-emerald-600 dark:text-emerald-400" /> Print / Save Department Brief (PDF)
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </div>
            )}

            <div className="flex justify-end pt-4 border-t">
              <Button onClick={onClose}>Close</Button>
            </div>
          </div>
        )}
      </StateView>
    </Dialog>
  );
};
