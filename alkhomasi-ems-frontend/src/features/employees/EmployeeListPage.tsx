import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useErrorModeVersion } from '../../components/hooks/useErrorModeVersion';
import { useDebouncedValue } from '../../components/hooks/useDebouncedValue';
import { exportToCSV } from '../../utils/exportUtils';
import { Avatar } from '../../components/ui/Avatar';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import {
  Plus,
  Search,
  LayoutGrid,
  List,
  Mail,
  UserX,
  Edit,
  Eye,
  Download,
  Upload,
  Building2,
  IndianRupee,
} from 'lucide-react';

import { departmentService } from '../../services/department.service';
import { queryKeys } from '../../lib/queryKeys';
import { employeeService } from '../../services/employee.service';
import { Employee, EmploymentStatus, EmploymentType, AllocationStatus, EMPLOYMENT_STATUSES } from '../../types/employee';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { StateView } from '../../components/common/StateView';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Pagination } from '../../components/ui/Pagination';
import { EnterpriseDataTable, type ColumnDef } from '../../components/ui/EnterpriseDataTable';
import { errorMessage } from '../../lib/errorHandler';
import { EmptyState } from '../../components/ui/EmptyState';

import { EmployeeProfileDrawer } from './components/EmployeeProfileDrawer';
import { EmployeeEditDrawer } from './components/EmployeeEditDrawer';
import { CSVImportModal } from './components/CSVImportModal';
import { SeparateEmployeeDialog } from './components/SeparateEmployeeDialog';
import { BulkStatusDialog, BulkDepartmentDialog } from './components/BulkEmployeeDialogs';
import { EmploymentStatusBadge, ProbationBadge, AllocationBadge } from './components/EmploymentBadges';
import type { SeparationDetails } from '../../repositories/employee.repository';
import { formatDate, formatCurrency } from '../../lib/utils';
import { useToast } from '../../context/ToastContext';

// Shared exporter: escapes quotes and guards against CSV formula injection.
function exportEmployeesToCSV(employeesList: Employee[]) {
  if (!employeesList.length) return;
  exportToCSV(
    'Employees',
    employeesList.map((e) => ({
      'Employee Code': e.employeeCode ?? '',
      'First Name': e.firstName ?? '',
      'Last Name': e.lastName ?? '',
      'Full Name': e.fullName ?? '',
      Email: e.email ?? '',
      Phone: e.phone ?? '',
      Department: e.departmentName ?? '',
      'Designation / Role': e.designation ?? '',
      'Employment Type': e.employmentType ?? '',
      Status: e.status ?? '',
      // Missing values export blank, never a guessed value.
      'Separation Reason': e.separationReason ?? '',
      'Resignation Date': e.resignationDate ?? '',
      'Exit Date': e.exitDate ?? '',
      'Notice Period Days': e.noticePeriodDays ?? '',
      Probation: e.isProbation ? 'Yes' : 'No',
      'Probation End Date': e.probationEndDate ?? '',
      'Confirmation Date': e.confirmationDate ?? '',
      Allocation: e.allocationStatus ?? '',
      'Join Date': e.joinDate ?? '',
      'Base Salary (INR)': e.baseSalary ?? '',
      Location: e.location ?? '',
    })),
    'employees_export'
  );
}

export const EmployeeListPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { hasPermission } = useAuth();
  const { addToast } = useToast();

  // Filters & Search State. `?search=` (from global search or the 404 page) seeds the box.
  const [searchParams] = useSearchParams();
  const urlSearch = searchParams.get('search') ?? '';
  const [search, setSearch] = useState(urlSearch);
  const [appliedUrlSearch, setAppliedUrlSearch] = useState(urlSearch);
  if (urlSearch !== appliedUrlSearch) {
    setAppliedUrlSearch(urlSearch);
    setSearch(urlSearch);
  }
  const [departmentId, setDepartmentId] = useState('All');
  const [role, _setRole] = useState('All');
  const [status, setStatus] = useState<EmploymentStatus | 'All'>('All');
  const [employmentType, setEmploymentType] = useState<EmploymentType | 'All'>('All');
  const [allocationStatus, setAllocationStatus] = useState<AllocationStatus | 'NotSet' | 'All'>('All');
  const [probationOnly, setProbationOnly] = useState(false);
  /*
   * ─────────────────────────────────────────────────────────────────────────
   * THESE SETTERS WERE NEVER CALLED, AND SEVEN COLUMNS CLAIMED TO SORT.
   *
   * They were written `_setSortBy` / `_setSortOrder` and referenced nowhere, so
   * the query always asked the server for `fullName asc`. Meanwhile seven
   * columns were declared `sortable: true` and the table was handed ONE server
   * page with `paginated={false}` — so a click reordered the ten visible rows
   * and looked like it had sorted the directory.
   *
   * The table now reports header clicks upward (`onSortChange`) and this drives
   * the query, so sorting means what it says.
   * ─────────────────────────────────────────────────────────────────────────
   */
  const [sortBy, setSortBy] = useState<string>('fullName');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [pageSize, _setPageSize] = useState(10);
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('table');
  const listenErrorToggle = useErrorModeVersion();

  // Drawer & Modal Controls
  const [isEditDrawerOpen, setIsEditDrawerOpen] = useState(false);
  const [selectedEditEmployee, setSelectedEditEmployee] = useState<Employee | null>(null);

  const [isProfileDrawerOpen, setIsProfileDrawerOpen] = useState(false);
  const [selectedProfileEmployee, setSelectedProfileEmployee] = useState<Employee | null>(null);

  const [isCSVImportOpen, setIsCSVImportOpen] = useState(false);
  const [deletingEmployee, setDeletingEmployee] = useState<Employee | null>(null);

  // Bulk actions work on the rows selected on the current page.
  const canBulkEdit = hasPermission(PERMISSIONS.EMPLOYEES_EDIT);
  const [selectedIds, setSelectedIds] = useState<(string | number)[]>([]);
  const [bulkStatusFor, setBulkStatusFor] = useState<Employee[] | null>(null);
  const [bulkDepartmentFor, setBulkDepartmentFor] = useState<Employee[] | null>(null);
  const finishBulk = () => {
    setBulkStatusFor(null);
    setBulkDepartmentFor(null);
    setSelectedIds([]);
  };


  // Fetch Departments for Filter
  const { data: departments = [] } = useQuery({
    queryKey: queryKeys.departments.list({ listenErrorToggle }),
    queryFn: () => departmentService.getDepartments(),
  });

  // The query follows the search box only once typing pauses.
  const debouncedSearch = useDebouncedValue(search, 300);

  const filters = useMemo(
    () => ({
      search: debouncedSearch, departmentId, role, status, employmentType, allocationStatus,
      isProbation: probationOnly ? ('true' as const) : undefined, sortBy, sortOrder,
    }),
    [debouncedSearch, departmentId, role, status, employmentType, allocationStatus, probationOnly, sortBy, sortOrder]
  );
  const listKeyFor = (p: number) =>
    queryKeys.employees.list({ ...filters, page: p, pageSize, listenErrorToggle });
  const fetchPage = (p: number) => employeeService.getEmployees({ ...filters, page: p, limit: pageSize });

  // Fetch Employees with TanStack Query; the previous page stays on screen
  // while the next filter/page loads instead of flashing a skeleton.
  const {
    data: paginatedEmployees,
    isLoading,
    isError,
    error,
    refetch,
    isPlaceholderData,
  } = useQuery({
    queryKey: listKeyFor(page),
    queryFn: () => fetchPage(page),
    placeholderData: keepPreviousData,
  });

  const hasFullRows = (paginatedEmployees?.data ?? []).some((e) => e.accessLevel !== 'directory');

  // Prefetch next page for smooth pagination
  const totalPages = paginatedEmployees?.totalPages ?? 0;
  useEffect(() => {
    if (page < totalPages) {
      queryClient.prefetchQuery({
        queryKey: queryKeys.employees.list({ ...filters, page: page + 1, pageSize, listenErrorToggle }),
        queryFn: () => employeeService.getEmployees({ ...filters, page: page + 1, limit: pageSize }),
      });
    }
  }, [totalPages, page, filters, pageSize, listenErrorToggle, queryClient]);

  // Mutations
  const createOrUpdateMutation = useMutation({
    mutationFn: async (data: Partial<Employee>) => {
      if (selectedEditEmployee) {
        return employeeService.updateEmployee(selectedEditEmployee.id, data);
      }
      return employeeService.createEmployee(data);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.employees.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.metrics() });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: ({ id, details }: { id: string; details: SeparationDetails }) => employeeService.deleteEmployee(id, details),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: queryKeys.employees.all });
      const previousData = queryClient.getQueryData(listKeyFor(page));
      return { previousData };
    },
    onError: (err, _id, context) => {
      if (context?.previousData) {
        queryClient.setQueryData(listKeyFor(page), context.previousData);
      }
      addToast({
        title: 'Employee Not Separated',
        message: errorMessage(err, 'The separation could not be recorded.'),
        type: 'error',
      });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.employees.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.metrics() });
      setDeletingEmployee(null);
    },
    onSuccess: () => {
      addToast({
        title: 'Employee Separated',
        message: 'The employee is marked Separated, their login is deactivated, and their history is kept.',
        type: 'success',
      });
    },
  });

  const importMutation = useMutation({
    mutationFn: (data: Partial<Employee>[]) => employeeService.bulkImportEmployees(data),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.employees.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.metrics() });
    },
  });

  const handleOpenAddDrawer = () => {
    setSelectedEditEmployee(null);
    setIsEditDrawerOpen(true);
  };

  const handleOpenEditDrawer = (emp: Employee) => {
    setSelectedEditEmployee(emp);
    setIsEditDrawerOpen(true);
  };

  const handleOpenProfileDrawer = (emp: Employee) => {
    setSelectedProfileEmployee(emp);
    setIsProfileDrawerOpen(true);
  };

  /*
   * ─────────────────────────────────────────────────────────────────────────
   * EXPORT USED TO MEAN "THE TEN ROWS ON SCREEN".
   *
   * It passed `paginatedEmployees.data` — one server page — so a user looking
   * at a 45-person directory pressed Export CSV and received 10 rows, under a
   * message that named the right number and read as complete.
   *
   * It now re-queries with the SAME filters and a high limit, so the file
   * matches what the screen is filtered to. If the result is larger than the
   * cap, the export is REFUSED rather than silently truncated: a CSV that is
   * quietly missing rows is worse than one that was never written, because
   * nothing about the file says so.
   * ─────────────────────────────────────────────────────────────────────────
   */
  const EXPORT_LIMIT = 5000;

  const handleExportCSV = async () => {
    try {
      // Same filters as the screen, including what is typed in the search box.
      const full = await employeeService.getEmployees({
        search,
        departmentId,
        role,
        status,
        employmentType,
        allocationStatus,
        isProbation: probationOnly ? 'true' : undefined,
        sortBy,
        sortOrder,
        page: 1,
        limit: EXPORT_LIMIT,
      });
      const rows = full?.data ?? [];
      /* `total` is the count the SERVER matched, not the rows it returned —
       * the difference is exactly the truncation being refused below. */
      const total = full?.total ?? rows.length;

      if (total > EXPORT_LIMIT) {
        addToast({
          title: 'Too many records to export',
          message: `${total.toLocaleString('en-IN')} records match these filters; this export handles up to ${EXPORT_LIMIT.toLocaleString('en-IN')}. Narrow the filters and try again — no file was written.`,
          type: 'error',
        });
        return;
      }
      if (!rows.length) {
        addToast({ title: 'Nothing to export', message: 'No employees match the current filters.', type: 'info' });
        return;
      }

      exportEmployeesToCSV(rows);
      addToast({
        title: 'CSV exported',
        message: `Exported ${rows.length.toLocaleString('en-IN')} employee record(s) matching the current filters.`,
        type: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Export failed',
        message: err instanceof Error ? err.message : 'The directory could not be read. No file was written.',
        type: 'error',
      });
    }
  };

  return (
      <div className="space-y-6">
        {/* Top Header & Breadcrumbs */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <Breadcrumbs items={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Employees' }]} />
            <h1 className="text-2xl font-black text-foreground tracking-tight mt-1">Employee Management</h1>
            <p className="text-xs text-muted-foreground">
              Manage workforce records, profiles, compensation, documents, and department assignments.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {(hasPermission(PERMISSIONS.EMPLOYEES_CREATE) || hasPermission(PERMISSIONS.EMPLOYEES_EDIT)) && (
              <Button variant="outline" size="sm" onClick={() => setIsCSVImportOpen(true)} className="gap-1.5 text-xs">
                <Upload className="h-3.5 w-3.5 text-primary" /> Import CSV
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={handleExportCSV} className="gap-1.5 text-xs">
              <Download className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" /> Export CSV
            </Button>
            {hasPermission(PERMISSIONS.EMPLOYEES_CREATE) && (
              <Button size="sm" onClick={handleOpenAddDrawer} className="gap-1.5 text-xs bg-primary shadow-xs">
                <Plus className="h-4 w-4" /> Add Employee
              </Button>
            )}
          </div>
        </div>

        {/* Toolbar & Filters Bar */}
        <div className="p-4 rounded-2xl border bg-card space-y-3 shadow-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            {/* Search Input */}
            <div className="sm:col-span-2 lg:col-span-2 relative">
              <Search aria-hidden="true" className="absolute z-10 pointer-events-none left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                aria-label="Search employees"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search by name, code, email, designation..."
                className="pl-9 text-xs"
              />
            </div>

            {/* Department Filter */}
            <div>
              <Select
                aria-label="Department"
                value={departmentId}
                onChange={(e) => {
                  setDepartmentId(e.target.value);
                  setPage(1);
                }}
                options={[
                  { value: 'All', label: 'All Departments' },
                  ...departments.map((d) => ({ value: d.id, label: d.name })),
                ]}
              />
            </div>

            {/* Status Filter */}
            <div>
              <Select
                aria-label="Employment status"
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value as typeof status);
                  setPage(1);
                }}
                options={[
                  { value: 'All', label: 'All Statuses' },
                  ...EMPLOYMENT_STATUSES.map((s) => ({ value: s, label: s })),
                ]}
              />
            </div>

            {/* Allocation Filter */}
            <div>
              <Select
                value={allocationStatus}
                aria-label="Allocation"
                onChange={(e) => {
                  setAllocationStatus(e.target.value as AllocationStatus | 'NotSet' | 'All');
                  setPage(1);
                }}
                options={[
                  { value: 'All', label: 'All Allocations' },
                  { value: 'Allocated', label: 'Allocated' },
                  { value: 'Bench', label: 'Bench' },
                  { value: 'NotSet', label: 'Allocation not set' },
                ]}
              />
            </div>

            {/* Employment Type Filter */}
            <div>
              <Select
                aria-label="Employment type"
                value={employmentType}
                onChange={(e) => {
                  setEmploymentType(e.target.value as typeof employmentType);
                  setPage(1);
                }}
                options={[
                  { value: 'All', label: 'All Employment Types' },
                  { value: 'Full-Time', label: 'Full-Time' },
                  { value: 'Part-Time', label: 'Part-Time' },
                  { value: 'Contract', label: 'Contract' },
                  { value: 'Intern', label: 'Intern' },
                ]}
              />
            </div>
          </div>

          {/* Secondary Filter Row & Layout Toggle */}
          <div className="flex items-center justify-between pt-2 border-t border-border/60 text-xs">
            <label className="flex items-center gap-1.5 text-muted-foreground font-semibold mr-3">
              <input
                type="checkbox"
                checked={probationOnly}
                onChange={(e) => {
                  setProbationOnly(e.target.checked);
                  setPage(1);
                }}
              />
              On probation only
            </label>
            <span className="text-muted-foreground font-semibold mr-auto">
              Showing <span className="text-foreground font-bold">{paginatedEmployees?.data.length || 0}</span> of{' '}
              <span className="text-foreground font-bold">{paginatedEmployees?.total || 0}</span> employees
            </span>

            <div className="flex items-center gap-2">
              <span className="text-muted-foreground text-[11px] font-bold uppercase mr-1 hidden sm:inline">View:</span>
              <div className="flex items-center rounded-lg border bg-muted p-0.5">
                <button
                  onClick={() => setViewMode('table')}
                  className={`p-1.5 rounded-md transition-colors ${
                    viewMode === 'table' ? 'bg-card text-primary shadow-xs' : 'text-muted-foreground hover:text-foreground'
                  }`}
                  title="Table View"
                  aria-label="Table view"
                  aria-pressed={viewMode === 'table'}
                >
                  <List className="h-4 w-4" />
                </button>
                <button
                  onClick={() => setViewMode('grid')}
                  className={`p-1.5 rounded-md transition-colors ${
                    viewMode === 'grid' ? 'bg-card text-primary shadow-xs' : 'text-muted-foreground hover:text-foreground'
                  }`}
                  title="Grid Cards View"
                  aria-label="Grid view"
                  aria-pressed={viewMode === 'grid'}
                >
                  <LayoutGrid className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* DATA PRESENTATION: TABLE OR GRID — only this area swaps to loading/error,
            so the toolbar (and the search box focus) stays mounted. */}
        <StateView isLoading={isLoading} isError={isError} error={error} onRetry={refetch}>
        {/*
          While new filters load, the previous rows stay on screen (keepPreviousData) but no
          longer match the filters: dimmed, busy and inert, so nobody acts on a row from the old list.
        */}
        <div
          data-testid="employee-results"
          aria-busy={isPlaceholderData}
          inert={isPlaceholderData}
          className={isPlaceholderData ? 'opacity-60 transition-opacity' : 'transition-opacity'}
        >
        {viewMode === 'table' ? (
          <EnterpriseDataTable
            /*
             * The server already paginated this. The table's own pager would
             * paginate the PAGE it was handed — reporting "1–10 of 10, Page 1
             * of 1" beside an outer pager reporting the real total, two
             * controls disagreeing about the same list.
             */
            paginated={false}
            /*
             * Sorting and searching are the SERVER'S, for the same reason
             * pagination is: this table holds one page. Handing them to the
             * table would sort and search ten rows while looking like it had
             * done the directory. `searchable={false}` because the page's own
             * search box above drives the query — two search boxes where one
             * only filters what is visible is the same lie in miniature.
             */
            sortState={{ columnId: sortBy === 'department' ? 'departmentName' : sortBy, direction: sortOrder }}
            onSortChange={(next) => {
              // The API sorts the Department column by name under the key `department`.
              setSortBy(next?.columnId === 'departmentName' ? 'department' : next?.columnId ?? 'fullName');
              setSortOrder(next?.direction ?? 'asc');
              setPage(1);
            }}
            searchable={false}
            selectable={canBulkEdit}
            selectedRowIds={selectedIds}
            onSelectionChange={(ids) => setSelectedIds(ids)}
            bulkActions={canBulkEdit ? [
              { id: 'bulk-status', label: 'Change status', variant: 'outline', onClick: (rows) => setBulkStatusFor(rows) },
              { id: 'bulk-department', label: 'Change department', icon: <Building2 className="h-3.5 w-3.5" />, variant: 'outline', onClick: (rows) => setBulkDepartmentFor(rows) },
            ] : []}
            data={paginatedEmployees?.data || []}
            columns={[
              {
                id: 'fullName',
                header: 'Employee',
                accessorKey: 'fullName',
                sortable: true,
                cell: ({ row }) => (
                  <div className="flex items-center gap-3">
                    <Avatar employeeId={row.id} hasPhoto={row.hasPhoto} name={row.fullName} size="md" className="h-9 w-9 rounded-xl border shrink-0" />
                    <div>
                      <button
                        onClick={() => handleOpenProfileDrawer(row)}
                        className="font-extrabold text-foreground hover:text-primary text-left block hover:underline"
                      >
                        {row.fullName}
                      </button>
                      <span className="text-[11px] text-muted-foreground font-normal">{row.email}</span>
                    </div>
                  </div>
                ),
              },
              {
                id: 'employeeCode',
                header: 'Code',
                accessorKey: 'employeeCode',
                sortable: true,
                cell: ({ value }) => <span className="font-mono font-bold text-primary">{value}</span>,
              },
              {
                id: 'departmentName',
                header: 'Department',
                accessorKey: 'departmentName',
                sortable: true,
                cell: ({ value }) => <span className="font-semibold text-foreground">{value}</span>,
              },
              {
                id: 'designation',
                header: 'Role / Designation',
                accessorKey: 'designation',
                sortable: true,
                cell: ({ value }) => <span className="font-medium text-foreground">{value}</span>,
              },
              {
                id: 'status',
                header: 'Status',
                accessorKey: 'status',
                sortable: true,
                cell: ({ row }) => (
                  <div className="flex flex-wrap items-center gap-1">
                    <EmploymentStatusBadge status={row.status} />
                    <ProbationBadge employee={row} />
                  </div>
                ),
              },
              // A directory entry carries neither field; the columns are shown when some row has them.
              ...(hasFullRows ? [
              {
                id: 'allocationStatus',
                header: 'Allocation',
                accessorKey: 'allocationStatus',
                sortable: false,
                cell: ({ row }) => (row.accessLevel === 'directory' ? <span className="text-muted-foreground">—</span> : <AllocationBadge allocation={row.allocationStatus} />),
              },
              {
                id: 'joinDate',
                header: 'Join Date',
                accessorKey: 'joinDate',
                sortable: true,
                cell: ({ value }) => <span className="text-muted-foreground font-mono">{formatDate(value)}</span>,
              },
              ] satisfies ColumnDef<Employee>[] : []),
              ...(hasPermission(PERMISSIONS.EMPLOYEES_VIEW_SALARY)
                ? [
                    {
                      id: 'baseSalary',
                      header: 'Salary',
                      accessorKey: 'baseSalary',
                      sortable: true,
                      cell: ({ value }) => (
                        <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                          {value == null ? '—' : formatCurrency(value)}
                        </span>
                      ),
                    },
                  ] satisfies ColumnDef<Employee>[]
                : []),
              {
                id: 'actions',
                header: 'Actions',
                align: 'right',
                sortable: false,
                cell: ({ row }) => (
                  <div className="flex items-center justify-end gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleOpenProfileDrawer(row)}
                      className="h-8 w-8 p-0"
                      title="View Full Profile"
                      aria-label={`View profile of ${row.fullName}`}
                    >
                      <Eye className="h-4 w-4 text-muted-foreground hover:text-primary" />
                    </Button>
                    {hasPermission(PERMISSIONS.EMPLOYEES_EDIT) && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleOpenEditDrawer(row)}
                        className="h-8 w-8 p-0"
                        title="Edit Employee"
                        aria-label={`Edit ${row.fullName}`}
                      >
                        <Edit className="h-4 w-4 text-muted-foreground hover:text-primary" />
                      </Button>
                    )}
                    {hasPermission(PERMISSIONS.EMPLOYEES_DELETE) && row.status !== 'Separated' && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setDeletingEmployee(row)}
                        className="h-8 w-8 p-0 text-destructive hover:text-destructive"
                        title="Separate Employee"
                        aria-label={`Separate ${row.fullName}`}
                      >
                        <UserX className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                ),
              },
            ]}
            loading={isLoading}
            exportable={false}
          />
        ) : (
          /* GRID CARDS VIEW */
          (paginatedEmployees?.data.length ?? 0) === 0 ? (
            <EmptyState
              icon={Search}
              title="No employees match these filters"
              description="Change the search or filters to see more of the directory."
            />
          ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {paginatedEmployees?.data.map((emp) => (
              <div
                key={emp.id}
                className="p-4 rounded-2xl border bg-card hover:border-primary/40 transition-all shadow-xs flex flex-col justify-between space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <Avatar employeeId={emp.id} hasPhoto={emp.hasPhoto} name={emp.fullName} size="lg" className="h-12 w-12 rounded-2xl border shrink-0" />
                    <div>
                      <button
                        onClick={() => handleOpenProfileDrawer(emp)}
                        className="font-black text-sm text-foreground hover:text-primary text-left block"
                      >
                        {emp.fullName}
                      </button>
                      <span className="text-xs font-semibold text-primary block">{emp.designation}</span>
                      <span className="text-[10px] text-muted-foreground font-mono">{emp.employeeCode}</span>
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1">
                    <EmploymentStatusBadge status={emp.status} />
                    <ProbationBadge employee={emp} />
                    <AllocationBadge allocation={emp.allocationStatus} />
                  </div>
                </div>

                <div className="space-y-1.5 text-xs border-y border-border/60 py-2.5">
                  <div className="flex items-center justify-between text-muted-foreground">
                    <span className="flex items-center gap-1.5">
                      <Building2 className="h-3.5 w-3.5" /> Department
                    </span>
                    <span className="font-bold text-foreground">{emp.departmentName}</span>
                  </div>
                  <div className="flex items-center justify-between text-muted-foreground">
                    <span className="flex items-center gap-1.5">
                      <Mail className="h-3.5 w-3.5" /> Email
                    </span>
                    <span className="font-mono text-foreground truncate max-w-[150px]">{emp.email}</span>
                  </div>
                  {hasPermission(PERMISSIONS.EMPLOYEES_VIEW_SALARY) && (
                    <div className="flex items-center justify-between text-muted-foreground">
                      <span className="flex items-center gap-1.5">
                        <IndianRupee className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" /> Salary
                      </span>
                      <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">{emp.baseSalary == null ? '—' : formatCurrency(emp.baseSalary)}</span>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between pt-1">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleOpenProfileDrawer(emp)}
                    className="text-xs gap-1.5"
                  >
                    <Eye className="h-3.5 w-3.5" /> View Profile
                  </Button>

                  <div className="flex items-center gap-1">
                    {hasPermission(PERMISSIONS.EMPLOYEES_EDIT) && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleOpenEditDrawer(emp)}
                        className="h-8 w-8 p-0"
                        title="Edit Employee"
                        aria-label={`Edit ${emp.fullName}`}
                      >
                        <Edit className="h-4 w-4 text-muted-foreground hover:text-primary" />
                      </Button>
                    )}
                    {hasPermission(PERMISSIONS.EMPLOYEES_DELETE) && emp.status !== 'Separated' && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setDeletingEmployee(emp)}
                        className="h-8 w-8 p-0 text-destructive"
                        title="Separate Employee"
                        aria-label={`Separate ${emp.fullName}`}
                      >
                        <UserX className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
          )
        )}

        {/* PAGINATION CONTROL */}
        {paginatedEmployees && paginatedEmployees.totalPages > 1 && (
          <div className="flex justify-center pt-2">
            <Pagination
              currentPage={page}
              totalPages={paginatedEmployees.totalPages}
              // The server's total, the same figure as "Showing N of M" above.
              totalItems={paginatedEmployees.total}
              pageSize={pageSize}
              onPageChange={(p) => setPage(p)}
            />
          </div>
        )}
        </div>
        </StateView>

        {/* PROFILE DRAWER (8 TABS) */}
        <EmployeeProfileDrawer
          isOpen={isProfileDrawerOpen}
          onClose={() => setIsProfileDrawerOpen(false)}
          employee={selectedProfileEmployee}
          onEdit={(emp) => handleOpenEditDrawer(emp)}
        />

        {/* EDIT / ADD DRAWER */}
        <EmployeeEditDrawer
          isOpen={isEditDrawerOpen}
          onClose={() => setIsEditDrawerOpen(false)}
          employee={selectedEditEmployee}
          departments={departments}
          onSave={async (data) => {
            await createOrUpdateMutation.mutateAsync(data);
          }}
        />

        {/* CSV IMPORT MODAL */}
        <CSVImportModal
          isOpen={isCSVImportOpen}
          onClose={() => setIsCSVImportOpen(false)}
          onImport={async (rows) => {
            await importMutation.mutateAsync(rows);
          }}
        />

        <BulkStatusDialog employees={bulkStatusFor} onClose={() => setBulkStatusFor(null)} onDone={finishBulk} />
        <BulkDepartmentDialog employees={bulkDepartmentFor} departments={departments} onClose={() => setBulkDepartmentFor(null)} onDone={finishBulk} />

        {/* SEPARATION (soft delete) — reason and last working day are required */}
        <SeparateEmployeeDialog
          employee={deletingEmployee}
          onClose={() => setDeletingEmployee(null)}
          isPending={deleteMutation.isPending}
          onConfirm={(details) => deletingEmployee && deleteMutation.mutate({ id: deletingEmployee.id, details })}
        />
      </div>
  );
};
