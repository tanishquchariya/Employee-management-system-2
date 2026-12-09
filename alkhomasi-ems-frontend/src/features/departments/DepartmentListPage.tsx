import React, { useState } from 'react';
import { useErrorModeVersion } from '../../components/hooks/useErrorModeVersion';
import { useEmployeeOptions } from '../shared/useEmployeeOptions';
import { todayKey } from '../../config/locale';
import { Avatar } from '../../components/ui/Avatar';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Building2,
  Plus,
  Users,
  IndianRupee,
  MapPin,
  Mail,
  Edit,
  Search,
  Trash2,
  Eye,
  LayoutGrid,
  List,
  BarChart3,
  Download,
  AlertTriangle,
} from 'lucide-react';

import { departmentService } from '../../services/department.service';
import { queryKeys } from '../../lib/queryKeys';
import { Department } from '../../types/department';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { useToast } from '../../context/ToastContext';
import { StateView } from '../../components/common/StateView';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { EnterpriseDataTable, ColumnDef } from '../../components/ui/EnterpriseDataTable';
import { Select } from '../../components/ui/Select';
import { Dialog } from '../../components/ui/Dialog';
import { AddEditDepartmentDialog, DepartmentFormData } from './AddEditDepartmentDialog';
import { DepartmentDetailModal } from './DepartmentDetailModal';
import { DepartmentAnalyticsView } from './DepartmentAnalyticsView';
import { formatCurrency } from '../../lib/utils';
import { isBudgetVisible, formatBudgetAmount, budgetUtilisation, sumRecorded } from '../../utils/departmentBudget';

export const DepartmentListPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { hasPermission } = useAuth();
  const { toast } = useToast();

  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'table' | 'analytics'>('grid');
  const [selectedDept, setSelectedDept] = useState<Department | null>(null);
  const [selectedDeptForViewId, setSelectedDeptForViewId] = useState<string | null>(null);
  const [deptToDelete, setDeptToDelete] = useState<Department | null>(null);
  const [reassignDeptId, setReassignDeptId] = useState<string>('');
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const listenErrorToggle = useErrorModeVersion();


  const {
    data: departments = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: queryKeys.departments.list({ listenErrorToggle }),
    queryFn: () => departmentService.getDepartments(),
  });

  // Uncapped, caller-scoped list for the department-head picker
  // Only the create/edit dialog needs it; a viewer without employees.view (Guest) was refused with a toast.
  const { data: employees = [] } = useEmployeeOptions({}, { enabled: hasPermission(PERMISSIONS.DEPARTMENTS_MANAGE) });

  const createMutation = useMutation({
    mutationFn: (data: DepartmentFormData) => departmentService.createDepartment(data),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.departments.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.metrics() });
    },
    onSuccess: () => {
      toast.success('Department Created', 'New organizational unit added successfully.');
    },
    onError: (err: Error) => {
      toast.error('Failed to create department', err.message);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<Department> }) =>
      departmentService.updateDepartment(id, data),
    onMutate: async ({ id, data }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.departments.all });
      const previous = queryClient.getQueryData<Department[]>(queryKeys.departments.list({ listenErrorToggle }));
      if (previous) {
        queryClient.setQueryData<Department[]>(
          queryKeys.departments.list({ listenErrorToggle }),
          previous.map((d) => (d.id === id ? { ...d, ...data } : d))
        );
      }
      return { previous };
    },
    onError: (err: Error, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(queryKeys.departments.list({ listenErrorToggle }), context.previous);
      }
      toast.error('Failed to update department', err.message);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.departments.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.metrics() });
    },
    onSuccess: () => {
      toast.success('Department Updated', 'Organizational unit settings saved.');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: ({ id, transferId }: { id: string; transferId?: string }) =>
      departmentService.deleteDepartment(id, transferId),
    onMutate: async ({ id }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.departments.all });
      const previous = queryClient.getQueryData<Department[]>(queryKeys.departments.list({ listenErrorToggle }));
      if (previous) {
        queryClient.setQueryData<Department[]>(
          queryKeys.departments.list({ listenErrorToggle }),
          previous.filter((d) => d.id !== id)
        );
      }
      return { previous };
    },
    onError: (err: Error, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(queryKeys.departments.list({ listenErrorToggle }), context.previous);
      }
      toast.error('Failed to delete department', err.message);
    },
    onSettled: (res) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.departments.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.metrics() });
      if (res?.reassignedCount !== undefined) {
        toast.success(
          'Department Deleted',
          res.reassignedCount > 0
            ? `${res.reassignedCount} employees reassigned safely.`
            : 'Department removed successfully.'
        );
      }
      setDeptToDelete(null);
    },
  });

  const handleSave = async (formData: DepartmentFormData) => {
    if (selectedDept) {
      await updateMutation.mutateAsync({ id: selectedDept.id, data: formData });
    } else {
      await createMutation.mutateAsync(formData);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deptToDelete) return;
    await deleteMutation.mutateAsync({
      id: deptToDelete.id,
      transferId: reassignDeptId || undefined,
    });
  };

  // Budget figures only exist in the response for callers entitled to them.
  const budgetDepts = departments.filter(isBudgetVisible);
  const showBudgets = budgetDepts.length > 0;
  const csvAmount = (d: Department, amount: number | null | undefined) =>
    !isBudgetVisible(d) ? '' : amount ?? 'Not set';

  const exportAllDepartmentsCSV = () => {
    const headers = [
      'Department ID',
      'Name',
      'Code',
      'Department Head',
      'Head Email',
      'Location',
      'Status',
      'Active Staff',
      ...(showBudgets ? ['Annual Budget', 'Spent Budget'] : []),
      'KPI Score (%)',
    ];

    const rows = departments.map((d) => [
      d.id,
      `"${d.name}"`,
      d.code,
      `"${d.headName}"`,
      d.headEmail,
      `"${d.location}"`,
      d.status,
      d.employeeCount,
      ...(showBudgets ? [csvAmount(d, d.annualBudget), csvAmount(d, d.spentBudget)] : []),
      d.kpiProgress,
    ]);

    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Departments_Summary_${todayKey()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.info('Export Completed', 'Downloaded department summary CSV.');
  };

  const filteredDepts = departments.filter(
    (d) =>
      d.name.toLowerCase().includes(search.toLowerCase()) ||
      d.code.toLowerCase().includes(search.toLowerCase()) ||
      d.headName.toLowerCase().includes(search.toLowerCase()) ||
      d.location.toLowerCase().includes(search.toLowerCase())
  );

  const canManage = hasPermission(PERMISSIONS.DEPARTMENTS_MANAGE);

  // Org totals only when every department's figure is visible and recorded.
  const allBudgetsVisible = showBudgets && budgetDepts.length === departments.length;
  const totalOrgBudget = allBudgetsVisible ? sumRecorded(departments.map((d) => d.annualBudget)) : null;
  const totalOrgSpent = allBudgetsVisible ? sumRecorded(departments.map((d) => d.spentBudget)) : null;
  const totalOrgPct = budgetUtilisation(totalOrgBudget, totalOrgSpent);
  const totalOrgStaff = departments.reduce((acc, d) => acc + d.employeeCount, 0);

  /*
   * The row type is STATED, not inferred.
   *
   * `EnterpriseDataTableProps<T>` declares `accessorKey?: keyof T | string`, so
   * when `columns` is an inline literal TypeScript infers T from the accessor
   * keys as an intersection of `{ <key>: any }` — and every field a `cell`
   * renderer reads but no column declares then reads as missing. Thirty-one of
   * the offline typecheck's errors were that, across six files.
   *
   * `(typeof filteredDepts)[number]` pins T to the row the table is actually given, which
   * is the whole point: the compiler now checks that each cell renderer reads a
   * field the row has. Same annotation as ReportAuditLogTab and
   * TraineeBatchesPage; no change to the component.
   */
  type TableRow = (typeof filteredDepts)[number];
  const tableColumns: ColumnDef<TableRow>[] = [
                {
                  id: 'name',
                  header: 'Department',
                  accessorKey: 'name',
                  sortable: true,
                  cell: ({ row }) => (
                    <div className="font-bold text-foreground flex items-center gap-2">
                      <Building2 className="h-4 w-4 text-primary shrink-0" />
                      {row.name}
                    </div>
                  ),
                },
                {
                  id: 'code',
                  header: 'Code',
                  accessorKey: 'code',
                  sortable: true,
                  cell: ({ value }) => (
                    <Badge variant="outline" className="text-[10px]">
                      {value}
                    </Badge>
                  ),
                },
                {
                  id: 'headName',
                  header: 'Department Head',
                  accessorKey: 'headName',
                  sortable: true,
                  cell: ({ row }) => (
                    <div>
                      <p className="font-bold text-foreground">{row.headName}</p>
                      <p className="text-[10px] text-muted-foreground">{row.headEmail}</p>
                    </div>
                  ),
                },
                {
                  id: 'location',
                  header: 'Location',
                  accessorKey: 'location',
                  sortable: true,
                  cell: ({ value }) => <span className="text-muted-foreground">{value}</span>,
                },
                {
                  id: 'employeeCount',
                  header: 'Active Staff',
                  accessorKey: 'employeeCount',
                  align: 'center',
                  sortable: true,
                  cell: ({ value }) => <span className="font-extrabold text-foreground">{value}</span>,
                },
                ...(showBudgets ? [
                {
                  id: 'annualBudget',
                  header: 'Annual Budget',
                  accessorKey: 'annualBudget',
                  sortable: true,
                  cell: ({ row }) => (
                    <span className="font-extrabold text-emerald-600 dark:text-emerald-400">
                      {isBudgetVisible(row) ? formatBudgetAmount(row.annualBudget) : '—'}
                    </span>
                  ),
                },
                {
                  id: 'spentBudget',
                  header: 'Budget Spent',
                  accessorKey: 'spentBudget',
                  sortable: true,
                  cell: ({ row }) => {
                    if (!isBudgetVisible(row)) return <span className="text-muted-foreground">—</span>;
                    const spentPct = budgetUtilisation(row.annualBudget, row.spentBudget);
                    return (
                      <div>
                        <span className="font-bold">{formatBudgetAmount(row.spentBudget)}</span>
                        {spentPct !== null && (
                          <span className="text-[10px] text-muted-foreground block">{spentPct}% used</span>
                        )}
                      </div>
                    );
                  },
                },
                ] as ColumnDef<TableRow>[] : []),
                {
                  id: 'kpiProgress',
                  header: 'KPI Score',
                  accessorKey: 'kpiProgress',
                  align: 'center',
                  sortable: true,
                  cell: ({ value }) => (
                    <Badge variant="secondary" className="text-[10px] font-bold">
                      {value}%
                    </Badge>
                  ),
                },
                {
                  id: 'status',
                  header: 'Status',
                  accessorKey: 'status',
                  sortable: true,
                  cell: ({ value }) => (
                    <Badge variant={value === 'Active' ? 'success' : 'secondary'}>
                      {value}
                    </Badge>
                  ),
                },
                {
                  id: 'actions',
                  header: 'Actions',
                  align: 'right',
                  sortable: false,
                  cell: ({ row }) => (
                    <div className="flex items-center justify-end gap-1">
                      <Button aria-label="View Details"
                        variant="ghost"
                        size="sm"
                        onClick={() => setSelectedDeptForViewId(row.id)}
                        title="View Details"
                      >
                        <Eye className="h-3.5 w-3.5 text-primary" />
                      </Button>
                      {canManage && (
                        <>
                          <Button aria-label="Edit"
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setSelectedDept(row);
                              setIsDialogOpen(true);
                            }}
                            title="Edit"
                          >
                            <Edit className="h-3.5 w-3.5 text-muted-foreground" />
                          </Button>
                          <Button aria-label="Delete"
                            variant="ghost"
                            size="sm"
                            onClick={() => setDeptToDelete(row)}
                            title="Delete"
                          >
                            <Trash2 className="h-3.5 w-3.5 text-red-500" />
                          </Button>
                        </>
                      )}
                    </div>
                  ),
                },
              ];

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: 'Departments' }]} />

      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-foreground">
            Department & Organizational Management
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Manage unit leadership, employee headcount, annual budget execution, and performance goals.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button variant="outline" size="sm" onClick={exportAllDepartmentsCSV} className="gap-1.5 text-xs">
            <Download className="h-4 w-4" /> Export CSV
          </Button>

          {canManage && (
            <Button
              onClick={() => {
                setSelectedDept(null);
                setIsDialogOpen(true);
              }}
              className="gap-1.5"
            >
              <Plus className="h-4 w-4" /> Create Department
            </Button>
          )}
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="p-3.5 border rounded-xl bg-card shadow-2xs">
          <span className="text-[10px] uppercase font-bold text-muted-foreground">Active Units</span>
          <p className="text-xl font-black text-foreground mt-1 flex items-center gap-1.5">
            <Building2 className="h-4 w-4 text-primary" /> {departments.length}
          </p>
          <span className="text-[10px] text-muted-foreground">Total Departments</span>
        </div>

        <div className="p-3.5 border rounded-xl bg-card shadow-2xs">
          <span className="text-[10px] uppercase font-bold text-muted-foreground">Total Headcount</span>
          <p className="text-xl font-black text-foreground mt-1 flex items-center gap-1.5">
            <Users className="h-4 w-4 text-blue-600 dark:text-blue-400" /> {totalOrgStaff}
          </p>
          <span className="text-[10px] text-muted-foreground">Assigned Staff</span>
        </div>

        {allBudgetsVisible && (
          <>
            <div className="p-3.5 border rounded-xl bg-card shadow-2xs" data-testid="org-budget-total">
              <span className="text-[10px] uppercase font-bold text-muted-foreground">Org Budget Allocation</span>
              <p className="text-xl font-black text-emerald-600 dark:text-emerald-400 mt-1">
                {totalOrgBudget === null ? '—' : formatCurrency(totalOrgBudget)}
              </p>
              <span className="text-[10px] text-muted-foreground">
                {totalOrgBudget === null ? 'Not every department has a budget set' : 'Annual Capital'}
              </span>
            </div>

            <div className="p-3.5 border rounded-xl bg-card shadow-2xs">
              <span className="text-[10px] uppercase font-bold text-muted-foreground">Spent Budget YTD</span>
              <p className="text-xl font-black text-amber-600 dark:text-amber-400 mt-1">
                {totalOrgSpent === null ? '—' : formatCurrency(totalOrgSpent)}
              </p>
              <span className="text-[10px] text-muted-foreground">
                {totalOrgPct === null ? 'Not every department has spend recorded' : `${totalOrgPct}% Executed`}
              </span>
            </div>
          </>
        )}
      </div>

      {/* Toolbar & View Switcher */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4 p-4 border rounded-xl bg-card shadow-2xs">
        <div className="w-full sm:w-80">
          <Input
            placeholder="Search department, code, head, or location..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            icon={<Search className="h-4 w-4" />}
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-muted/60 rounded-lg text-xs font-medium self-end sm:self-auto">
          <button
            onClick={() => setViewMode('grid')}
            className={`px-3 py-1.5 rounded-md transition-colors flex items-center gap-1.5 ${
              viewMode === 'grid'
                ? 'bg-background text-foreground font-bold shadow-2xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5" /> Cards
          </button>
          <button
            onClick={() => setViewMode('table')}
            className={`px-3 py-1.5 rounded-md transition-colors flex items-center gap-1.5 ${
              viewMode === 'table'
                ? 'bg-background text-foreground font-bold shadow-2xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <List className="h-3.5 w-3.5" /> Table
          </button>
          <button
            onClick={() => setViewMode('analytics')}
            className={`px-3 py-1.5 rounded-md transition-colors flex items-center gap-1.5 ${
              viewMode === 'analytics'
                ? 'bg-background text-foreground font-bold shadow-2xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <BarChart3 className="h-3.5 w-3.5" /> Analytics
          </button>
        </div>
      </div>

      {/* VIEW MODE 3: ANALYTICS & CHARTS */}
      {viewMode === 'analytics' ? (
        <DepartmentAnalyticsView
          departments={filteredDepts}
          onSelectDepartment={(id) => setSelectedDeptForViewId(id)}
        />
      ) : (
        /* VIEW MODES 1 & 2: GRID & TABLE */
        <StateView
          isLoading={isLoading}
          isError={isError}
          errorMessage={error instanceof Error ? error.message : undefined}
          isEmpty={filteredDepts.length === 0}
          emptyTitle="No Departments Found"
          emptyMessage="There are no departments matching your filter criteria."
          onRetry={() => refetch()}
          skeletonType="cards"
        >
          {viewMode === 'grid' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {filteredDepts.map((dept) => {
                const budgetVisible = isBudgetVisible(dept);
                const spentPct = budgetUtilisation(dept.annualBudget, dept.spentBudget);

                return (
                  <Card
                    key={dept.id}
                    data-testid="dept-card"
                    className="hover:shadow-md transition-all flex flex-col justify-between border relative overflow-hidden group"
                  >
                    <div className="p-5 space-y-4">
                      {/* Header */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-3">
                          <div className="p-3 bg-primary/10 rounded-2xl text-primary font-bold shrink-0">
                            <Building2 className="h-6 w-6" />
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <h3 className="font-extrabold text-base text-foreground">{dept.name}</h3>
                              <Badge variant="outline" className="text-[10px]">
                                {dept.code}
                              </Badge>
                            </div>
                            <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                              <MapPin className="h-3 w-3" /> {dept.location}
                            </p>
                          </div>
                        </div>

                        <Badge variant={dept.status === 'Active' ? 'success' : 'secondary'}>
                          {dept.status}
                        </Badge>
                      </div>

                      <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                        {dept.description}
                      </p>

                      {/* Head of Dept Card */}
                      <div className="p-3 rounded-lg bg-muted/40 border space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                            Department Head
                          </span>
                          {dept.headTitle && (
                            <span className="text-[10px] font-medium text-primary">
                              {dept.headTitle}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2.5">
                          {dept.headAvatar ? (
                            <Avatar src={dept.headAvatar} name={dept.headName} size="sm" className="h-8 w-8 rounded-full border shrink-0" />
                          ) : (
                            <div className="h-8 w-8 rounded-full bg-primary/10 text-primary flex items-center justify-center font-bold text-xs shrink-0">
                              {dept.headName.charAt(0)}
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-foreground truncate">{dept.headName}</p>
                            <p className="text-[10px] text-muted-foreground truncate flex items-center gap-1">
                              <Mail className="h-3 w-3" /> {dept.headEmail}
                            </p>
                          </div>
                        </div>
                      </div>

                      {/* Metrics pill */}
                      <div className="grid grid-cols-2 gap-3 pt-2 text-xs border-t">
                        <div className="space-y-0.5">
                          <span className="text-[10px] text-muted-foreground uppercase font-bold flex items-center gap-1">
                            <Users className="h-3 w-3 text-primary" /> Active Staff
                          </span>
                          <p className="text-base font-extrabold text-foreground">
                            {dept.employeeCount} Members
                          </p>
                        </div>

                        {budgetVisible && (
                          <div className="space-y-0.5" data-testid="dept-card-budget">
                            <span className="text-[10px] text-muted-foreground uppercase font-bold flex items-center gap-1">
                              <IndianRupee className="h-3 w-3 text-emerald-600 dark:text-emerald-400" /> Annual Budget
                            </span>
                            <p className="text-base font-extrabold text-emerald-600 dark:text-emerald-400">
                              {formatBudgetAmount(dept.annualBudget)}
                            </p>
                          </div>
                        )}
                      </div>

                      {/* Budget Execution Bar — only with both figures recorded */}
                      {budgetVisible && spentPct !== null && (
                        <div className="space-y-1 pt-1">
                          <div className="flex justify-between text-[10px] font-bold">
                            <span className="text-muted-foreground">Budget Executed</span>
                            <span className={spentPct > 90 ? 'text-red-500' : 'text-foreground'}>
                              {spentPct}% ({formatBudgetAmount(dept.spentBudget)})
                            </span>
                          </div>
                          <div className="w-full bg-muted rounded-full h-1.5 overflow-hidden">
                            <div
                              className={`h-full ${
                                spentPct > 90 ? 'bg-red-500' : spentPct > 75 ? 'bg-amber-500' : 'bg-emerald-500'
                              }`}
                              style={{ width: `${Math.min(spentPct, 100)}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Card Footer Actions */}
                    <div className="px-5 py-3 border-t bg-muted/20 flex items-center justify-between text-xs">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="gap-1 text-xs text-primary font-bold"
                        onClick={() => setSelectedDeptForViewId(dept.id)}
                      >
                        <Eye className="h-3.5 w-3.5" /> Details & Roster
                      </Button>

                      {canManage && (
                        <div className="flex items-center gap-1">
                          <Button aria-label="Edit Department"
                            variant="ghost"
                            size="sm"
                            className="h-8 w-8 p-0"
                            onClick={() => {
                              setSelectedDept(dept);
                              setIsDialogOpen(true);
                            }}
                            title="Edit Department"
                          >
                            <Edit className="h-3.5 w-3.5 text-muted-foreground" />
                          </Button>
                          <Button aria-label="Delete Department"
                            variant="ghost"
                            size="sm"
                            className="h-8 w-8 p-0 hover:text-red-600 dark:hover:text-red-400"
                            onClick={() => setDeptToDelete(dept)}
                            title="Delete Department"
                          >
                            <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-red-600 dark:hover:text-red-400" />
                          </Button>
                        </div>
                      )}
                    </div>
                  </Card>
                );
              })}
            </div>
          ) : (
            /* Table View */
            <EnterpriseDataTable
              data={filteredDepts}
              columns={tableColumns}
              loading={isLoading}
              selectable
              exportFileName="departments_list"
              exportTitle="Enterprise Department Registry"
              searchPlaceholder="Search departments..."
            />
          )}
        </StateView>
      )}

      {/* Add / Edit Department Dialog */}
      <AddEditDepartmentDialog
        isOpen={isDialogOpen}
        onClose={() => setIsDialogOpen(false)}
        onSubmit={handleSave}
        initialData={selectedDept}
        isLoading={createMutation.isPending || updateMutation.isPending}
        employeesList={employees}
      />

      {/* View Department Details Modal */}
      <DepartmentDetailModal
        departmentId={selectedDeptForViewId}
        isOpen={!!selectedDeptForViewId}
        onClose={() => setSelectedDeptForViewId(null)}
        onEdit={(dept) => {
          setSelectedDeptForViewId(null);
          setSelectedDept(dept);
          setIsDialogOpen(true);
        }}
      />

      {/* Delete Confirmation Dialog */}
      <Dialog
        isOpen={!!deptToDelete}
        onClose={() => setDeptToDelete(null)}
        title="Delete Department"
        description="Are you sure you want to remove this department? Staff assigned to this unit can be reassigned."
        maxWidth="md"
      >
        {deptToDelete && (
          <div className="space-y-4 py-2">
            <div className="p-3 border border-amber-500/30 bg-amber-500/10 rounded-xl flex items-start gap-3">
              <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs space-y-1">
                <p className="font-bold text-foreground">
                  Deleting {deptToDelete.name} ({deptToDelete.code})
                </p>
                <p className="text-muted-foreground">
                  This unit currently has <span className="font-bold text-foreground">{deptToDelete.employeeCount} active staff members</span>.
                </p>
              </div>
            </div>

            {deptToDelete.employeeCount > 0 && (
              <div className="space-y-2">
                <label className="text-xs font-bold text-foreground">
                  Reassign Staff to Department:
                </label>
                <Select
                  label=""
                  options={[
                    { value: '', label: '-- Auto-Reassign to First Available --' },
                    ...departments
                      .filter((d) => d.id !== deptToDelete.id)
                      .map((d) => ({
                        value: d.id,
                        label: `${d.name} (${d.code})`,
                      })),
                  ]}
                  value={reassignDeptId}
                  onChange={(e) => setReassignDeptId(e.target.value)}
                />
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-3 border-t">
              <Button variant="outline" onClick={() => setDeptToDelete(null)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={handleDeleteConfirm}
                isLoading={deleteMutation.isPending}
              >
                Confirm Delete
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
};

