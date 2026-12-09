import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../lib/queryKeys';
import { employeeService } from '../../services/employee.service';
import { departmentService } from '../../services/department.service';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { Briefcase, Plus, Search, Users, IndianRupee, Edit, Trash2, Layers, LayoutGrid, List } from 'lucide-react';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { Dialog } from '../../components/ui/Dialog';
import { EnterpriseDataTable, ColumnDef } from '../../components/ui/EnterpriseDataTable';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { formatCurrency } from '../../lib/utils';
import { DataLoadError } from '../../components/common/StateView';
import { errorMessage } from '../../lib/errorHandler';
import type { DesignationInput, DesignationLevel } from '../../types/employee';

/** A band of 0–0 was never set; one bound alone reads "from"/"up to". */
function bandLabel(min: number, max: number): string {
  if (!min && !max) return 'Band not set';
  if (!max) return `From ${formatCurrency(min)}`;
  if (!min) return `Up to ${formatCurrency(max)}`;
  return `${formatCurrency(min)} – ${formatCurrency(max)}`;
}

export const DesignationsPage: React.FC = () => {
  const { toast } = useToast();
  const { hasPermission } = useAuth();
  // The API leaves salary bands out for callers without salary access.
  const canSeeSalary = hasPermission(PERMISSIONS.EMPLOYEES_VIEW_SALARY);
  // Mirrors the API: PATCH needs employees.edit, DELETE needs employees.delete.
  const canEdit = hasPermission(PERMISSIONS.EMPLOYEES_EDIT);
  const canDelete = hasPermission(PERMISSIONS.EMPLOYEES_DELETE);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; title: string }[] | null>(null);
  const queryClient = useQueryClient();

  const { data: rawDesignations = [], isError: designationsFailed, refetch: refetchDesignations } = useQuery({
    queryKey: queryKeys.designations.list(),
    queryFn: () => employeeService.getDesignations(),
  });

  const { data: departmentList = [] } = useQuery({
    queryKey: queryKeys.departments.list(),
    queryFn: () => departmentService.getDepartments(),
    // Permissions are editable at runtime, so a role that can manage
    // designations but not view departments must not fire this.
    enabled: hasPermission(PERMISSIONS.DEPARTMENTS_VIEW),
  });

  /*
   * The API returns `departmentId` / `departmentName` (see the designation
   * presenter), never a `department` field, and `level` is the backend enum
   * Entry|Junior|Mid|Senior|Lead|Executive. The previous mapper read
   * `d.department` and invented fallbacks (5 members, 80,000-130,000, "Level 3")
   * for every row, so an empty catalogue displayed as a populated one.
   */
  const designations = rawDesignations.map((d) => ({
    id: d.id,
    title: d.title,
    departmentId: d.departmentId ?? '',
    department: d.departmentName ?? '',
    level: d.level || ('' as const),
    employeeCount: d.employeeCount ?? 0,
    minSalary: d.minSalary ?? 0,
    maxSalary: d.maxSalary ?? 0,
    status: d.status || ('Active' as const),
    description: d.description || '',
  }));
  type DesignationRow = (typeof designations)[number];

  const createMutation = useMutation({
    mutationFn: (data: DesignationInput) => employeeService.createDesignation(data),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.designations.all });
      toast.success('Designation Created', `Added ${variables.title}`);
      setIsDialogOpen(false);
    },
    onError: (error: unknown) => {
      toast.error('Could not create designation', errorMessage(error, 'The server rejected the request.'));
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, updates }: { id: string; updates: Partial<DesignationInput> }) => employeeService.updateDesignation(id, updates),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.designations.all });
      toast.success('Designation Updated', `Updated ${variables.updates.title}`);
      setIsDialogOpen(false);
    },
    onError: (error: unknown) => {
      toast.error('Could not update designation', errorMessage(error, 'The server rejected the request.'));
    },
  });

  // One or many, each confirmed first; the toast reports what the server actually did.
  const deleteMutation = useMutation({
    mutationFn: async (targets: { id: string; title: string }[]) => {
      const results = await Promise.allSettled(targets.map((t) => employeeService.deleteDesignation(t.id)));
      return results.map((r, i) => ({ ...targets[i], error: r.status === 'rejected' ? (r.reason as Error)?.message : null }));
    },
    onSuccess: (outcomes) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.designations.all });
      const failed = outcomes.filter((o) => o.error);
      const done = outcomes.length - failed.length;
      if (done) toast.success('Designation deleted', done === 1 && outcomes.length === 1 ? `"${outcomes[0].title}" was deleted.` : `${done} of ${outcomes.length} designations deleted.`);
      for (const f of failed) toast.error(`Could not delete "${f.title}"`, f.error || 'The server rejected the request.');
    },
    onSettled: () => setPendingDelete(null),
  });

  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [selectedDesig, setSelectedDesig] = useState<DesignationRow | null>(null);

  const [formData, setFormData] = useState<{
    title: string;
    departmentId: string;
    level: DesignationLevel | '';
    minSalary: string;
    maxSalary: string;
    description: string;
  }>({
    title: '',
    departmentId: '',
    level: '',
    minSalary: '',
    maxSalary: '',
    description: '',
  });

  const filteredDesignations = designations.filter(
    (d) =>
      d.title.toLowerCase().includes(search.toLowerCase()) ||
      d.department.toLowerCase().includes(search.toLowerCase()) ||
      d.level.toLowerCase().includes(search.toLowerCase())
  );

  const handleOpenAdd = () => {
    setSelectedDesig(null);
    setFormData({
      title: '',
      departmentId: '',
      level: '',
      minSalary: '',
      maxSalary: '',
      description: '',
    });
    setIsDialogOpen(true);
  };

  const handleOpenEdit = (desig: DesignationRow) => {
    setSelectedDesig(desig);
    setFormData({
      title: desig.title,
      departmentId: desig.departmentId ?? '',
      level: desig.level,
      minSalary: desig.minSalary ? String(desig.minSalary) : '',
      maxSalary: desig.maxSalary ? String(desig.maxSalary) : '',
      description: desig.description,
    });
    setIsDialogOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title.trim()) {
      toast.error('Validation Error', 'Designation title is required');
      return;
    }
    if (!formData.level) {
      toast.error('Validation Error', 'Choose a grade level for this designation.');
      return;
    }

    const minSalary = formData.minSalary === '' ? 0 : Number(formData.minSalary);
    const maxSalary = formData.maxSalary === '' ? 0 : Number(formData.maxSalary);

    if (Number.isNaN(minSalary) || Number.isNaN(maxSalary)) {
      toast.error('Validation Error', 'Salary band values must be numbers.');
      return;
    }
    if (maxSalary !== 0 && maxSalary < minSalary) {
      toast.error('Validation Error', 'The maximum salary cannot be lower than the minimum.');
      return;
    }

    // The API field is `departmentId` (an ObjectId), not a department name.
    const payload: DesignationInput = {
      title: formData.title,
      departmentId: formData.departmentId || null,
      level: formData.level,
      // Without salary access the bands were never shown, so they are not sent.
      ...(canSeeSalary ? { minSalary, maxSalary } : {}),
      description: formData.description,
      status: 'Active',
    };

    if (selectedDesig) {
      updateMutation.mutate({ id: selectedDesig.id, updates: payload });
    } else {
      createMutation.mutate(payload);
    }
  };

  const handleDelete = (id: string, title: string) => {
    setPendingDelete([{ id, title }]);
  };

  /*
   * The row type is STATED, not inferred.
   *
   * `EnterpriseDataTableProps<T>` declares `accessorKey?: keyof T | string`, so
   * when `columns` is an inline literal TypeScript infers T from the accessor
   * keys as an intersection of `{ <key>: any }` — and every field a `cell`
   * renderer reads but no column declares then reads as missing. Thirty-one of
   * the offline typecheck's errors were that, across six files.
   *
   * `(typeof filteredDesignations)[number]` pins T to the row the table is actually given, which
   * is the whole point: the compiler now checks that each cell renderer reads a
   * field the row has. Same annotation as ReportAuditLogTab and
   * TraineeBatchesPage; no change to the component.
   */
  type TableRow = (typeof filteredDesignations)[number];
  const tableColumns: ColumnDef<TableRow>[] = [
            {
              id: 'title',
              header: 'Designation Title',
              accessorKey: 'title',
              sortable: true,
              cell: ({ row }) => (
                <div>
                  <p className="font-bold text-foreground text-sm">{row.title}</p>
                  <p className="text-[11px] text-muted-foreground line-clamp-1">{row.description}</p>
                </div>
              ),
            },
            {
              id: 'department',
              header: 'Department',
              accessorKey: 'department',
              sortable: true,
              filterable: true,
              cell: ({ value }) => <Badge variant="outline">{value}</Badge>,
            },
            {
              id: 'level',
              header: 'Grade Level',
              accessorKey: 'level',
              sortable: true,
              cell: ({ value }) => <Badge variant="secondary">{value}</Badge>,
            },
            {
              id: 'employeeCount',
              header: 'Assigned Staff',
              accessorKey: 'employeeCount',
              sortable: true,
              cell: ({ value }) => (
                <span className="font-bold text-foreground">{value} {value === 1 ? 'member' : 'members'}</span>
              ),
            },
            ...(canSeeSalary ? [
            {
              id: 'salaryBand',
              header: 'Salary Band',
              accessorFn: (row) => `${row.minSalary}-${row.maxSalary}`,
              sortable: true,
              cell: ({ row }) => (
                <span className="font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  {bandLabel(row.minSalary, row.maxSalary)}
                </span>
              ),
            },
            ] as ColumnDef<TableRow>[] : []),
            {
              id: 'actions',
              header: 'Actions',
              align: 'right',
              sortable: false,
              cell: ({ row }) => (
                <div className="flex items-center justify-end gap-1">
                  {canEdit && (
                  <Button aria-label={`Edit ${row.title}`}
                    variant="ghost"
                    size="sm"
                    onClick={() => handleOpenEdit(row)}
                    className="h-8 w-8 p-0"
                    title="Edit Designation"
                  >
                    <Edit className="h-4 w-4 text-muted-foreground hover:text-primary" />
                  </Button>
                  )}
                  {canDelete && (
                  <Button aria-label={`Delete ${row.title}`}
                    variant="ghost"
                    size="sm"
                    onClick={() => handleDelete(row.id, row.title)}
                    className="h-8 w-8 p-0 text-destructive hover:text-destructive"
                    title="Delete Designation"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                  )}
                  {!canEdit && !canDelete && <span className="text-[11px] text-muted-foreground">View only</span>}
                </div>
              ),
            },
          ];

  return (
    <div className="space-y-6">
      <DataLoadError show={designationsFailed} what="Designations" onRetry={() => { void refetchDesignations(); }} />
      <Breadcrumbs
        items={[
          { label: 'Employees', href: '/employees' },
          { label: 'Designations' },
        ]}
      />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground tracking-tight flex items-center gap-2">
            <Briefcase className="h-6 w-6 text-primary" />
            Job Designations & Titles
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Manage official organization roles, grade levels, and compensation bands.
          </p>
        </div>
        {(hasPermission(PERMISSIONS.EMPLOYEES_CREATE) || hasPermission(PERMISSIONS.EMPLOYEES_EDIT)) && (
          <Button onClick={handleOpenAdd} className="flex items-center gap-2">
            <Plus className="h-4 w-4" />
            <span>Add Designation</span>
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="bg-card">
          <CardContent className="p-4 flex items-center gap-4">
            <div className="p-3 rounded-xl bg-primary/10 text-primary">
              <Briefcase className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground font-medium uppercase">Active Titles</p>
              <p className="text-2xl font-bold text-foreground">{designations.length}</p>
            </div>
          </CardContent>
        </Card>
        <Card className="bg-card">
          <CardContent className="p-4 flex items-center gap-4">
            <div className="p-3 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <Users className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground font-medium uppercase">Assigned Employees</p>
              <p className="text-2xl font-bold text-foreground">
                {designations.reduce((acc, curr) => acc + curr.employeeCount, 0)}
              </p>
            </div>
          </CardContent>
        </Card>
        <Card className="bg-card">
          <CardContent className="p-4 flex items-center gap-4">
            <div className="p-3 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
              <Layers className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground font-medium uppercase">Levels in use</p>
              <p className="text-2xl font-bold text-foreground">{new Set(designations.map((d) => d.level).filter(Boolean)).size}</p>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="flex items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search aria-hidden="true" className="absolute z-10 pointer-events-none left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search designations or departments..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>

        <div className="flex items-center p-1 bg-muted rounded-xl border shrink-0">
          <button
            onClick={() => setViewMode('grid')}
            className={`p-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1 cursor-pointer ${
              viewMode === 'grid'
                ? 'bg-card text-foreground shadow-2xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <LayoutGrid className="h-4 w-4" />
            <span className="hidden sm:inline">Grid</span>
          </button>
          <button
            onClick={() => setViewMode('table')}
            className={`p-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1 cursor-pointer ${
              viewMode === 'table'
                ? 'bg-card text-foreground shadow-2xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <List className="h-4 w-4" />
            <span className="hidden sm:inline">Table</span>
          </button>
        </div>
      </div>

      {viewMode === 'grid' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredDesignations.map((desig) => (
            <Card key={desig.id} className="hover:border-primary/40 transition-all group">
              <CardHeader className="pb-3 flex flex-row items-start justify-between space-y-0">
                <div className="space-y-1 pr-2">
                  <CardTitle className="text-base font-bold text-foreground leading-snug">
                    {desig.title}
                  </CardTitle>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="text-[10px]">
                      {desig.department}
                    </Badge>
                    <Badge variant="secondary" className="text-[10px]">
                      {desig.level}
                    </Badge>
                  </div>
                </div>
                <div className="flex items-center gap-1 opacity-80 group-hover:opacity-100 transition-opacity">
                  {canEdit && (
                  <button aria-label={`Edit ${desig.title}`}
                    onClick={() => handleOpenEdit(desig)}
                    className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
                    title="Edit Designation"
                  >
                    <Edit className="h-4 w-4" />
                  </button>
                  )}
                  {canDelete && (
                  <button aria-label={`Delete ${desig.title}`}
                    onClick={() => handleDelete(desig.id, desig.title)}
                    className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                    title="Delete Designation"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-4 pt-0">
                <p className="text-xs text-muted-foreground line-clamp-2">{desig.description}</p>
                <div className="pt-3 border-t border-border flex items-center justify-between text-xs">
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <Users className="h-3.5 w-3.5" />
                    <span>{desig.employeeCount} {desig.employeeCount === 1 ? 'member' : 'members'}</span>
                  </div>
                  {canSeeSalary && (
                    <div className="flex items-center gap-1 font-semibold text-foreground">
                      <IndianRupee className="h-3.5 w-3.5 text-emerald-500" />
                      <span>
                        {bandLabel(desig.minSalary, desig.maxSalary)}
                      </span>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <EnterpriseDataTable
          data={filteredDesignations}
          selectable={canDelete}
          title="Job Designations Directory"
          description="Detailed view of organization titles, grade levels, and compensation bands."
          columns={tableColumns}
          bulkActions={canDelete ? [
            {
              id: 'bulk-delete',
              label: 'Delete Selected',
              variant: 'destructive',
              icon: <Trash2 className="h-3.5 w-3.5" />,
              onClick: (selectedRows) => setPendingDelete(selectedRows.map((r) => ({ id: r.id, title: r.title }))),
            },
          ] : []}
          exportFileName="job_designations_export"
          exportTitle="Job Designations Report"
        />
      )}

      <Dialog
        isOpen={isDialogOpen}
        onClose={() => setIsDialogOpen(false)}
        title={selectedDesig ? 'Edit Designation' : 'Add New Designation'}
      >
        <form onSubmit={handleSave} className="space-y-4 pt-2">
          <div>
            <label htmlFor="desig-title" className="text-xs font-semibold text-foreground block mb-1">
              Designation Title *
            </label>
            <Input
              id="desig-title"
              value={formData.title}
              onChange={(e) => setFormData({ ...formData, title: e.target.value })}
              placeholder="e.g. Senior Frontend Engineer"
              required
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="desig-department" className="text-xs font-semibold text-foreground block mb-1">Department</label>
              <select
                id="desig-department"
                value={formData.departmentId}
                onChange={(e) => setFormData({ ...formData, departmentId: e.target.value })}
                className="w-full bg-background border border-input rounded-xl px-3 py-2 text-xs focus:ring-1 focus:ring-primary focus:outline-none"
              >
                <option value="">Unassigned</option>
                {departmentList.map((dept) => (
                  <option key={dept.id} value={dept.id}>
                    {dept.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="desig-level" className="text-xs font-semibold text-foreground block mb-1">Grade Level *</label>
              <select
                id="desig-level"
                required
                value={formData.level}
                onChange={(e) => setFormData({ ...formData, level: e.target.value as DesignationLevel | '' })}
                className="w-full bg-background border border-input rounded-xl px-3 py-2 text-xs focus:ring-1 focus:ring-primary focus:outline-none"
              >
                <option value="" disabled>Select a level…</option>
                <option value="Entry">Entry</option>
                <option value="Junior">Junior</option>
                <option value="Mid">Mid</option>
                <option value="Senior">Senior</option>
                <option value="Lead">Lead</option>
                <option value="Executive">Executive</option>
              </select>
            </div>
          </div>
          {canSeeSalary && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="desig-min" className="text-xs font-semibold text-foreground block mb-1">
                Min Salary (₹ / year)
              </label>
              <Input
                id="desig-min"
                min={0}
                type="number"
                value={formData.minSalary}
                onChange={(e) => setFormData({ ...formData, minSalary: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="desig-max" className="text-xs font-semibold text-foreground block mb-1">
                Max Salary (₹ / year)
              </label>
              <Input
                id="desig-max"
                min={0}
                type="number"
                value={formData.maxSalary}
                onChange={(e) => setFormData({ ...formData, maxSalary: e.target.value })}
              />
            </div>
          </div>
          )}
          <div>
            <label htmlFor="desig-description" className="text-xs font-semibold text-foreground block mb-1">
              Role Description
            </label>
            <textarea
              id="desig-description"
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              rows={3}
              placeholder="Brief description of responsibilities..."
              className="w-full bg-background border border-input rounded-xl p-3 text-xs focus:ring-1 focus:ring-primary focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-border">
            <Button variant="outline" type="button" onClick={() => setIsDialogOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={createMutation.isPending || updateMutation.isPending}>
              {createMutation.isPending || updateMutation.isPending ? 'Saving…' : selectedDesig ? 'Save Changes' : 'Create Designation'}
            </Button>
          </div>
        </form>
      </Dialog>
      <ConfirmDialog
        isOpen={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => { if (pendingDelete) deleteMutation.mutate(pendingDelete); }}
        isLoading={deleteMutation.isPending}
        variant="danger"
        title={pendingDelete && pendingDelete.length > 1 ? `Delete ${pendingDelete.length} designations?` : 'Delete designation?'}
        description={pendingDelete && pendingDelete.length === 1
          ? `"${pendingDelete[0].title}" will be removed from the catalogue. A designation still held by an employee is refused.`
          : 'Each selected designation will be removed. Any still held by an employee is refused and listed.'}
        confirmText="Delete"
      />
    </div>
  );
};
