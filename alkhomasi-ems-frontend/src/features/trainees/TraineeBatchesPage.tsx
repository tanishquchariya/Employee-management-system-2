import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../lib/queryKeys';
import { traineeService } from '../../services/trainee.service';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Layers, Plus, Calendar, UserCheck, GraduationCap, LayoutGrid, List, Trash2 } from 'lucide-react';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { Dialog } from '../../components/ui/Dialog';
import { Form, FormInput, FormSelect, FormSubmitButton, commonValidations } from '../../components/ui/form';
import { departmentService } from '../../services/department.service';
import { EnterpriseDataTable, ColumnDef } from '../../components/ui/EnterpriseDataTable';
import { useToast } from '../../context/ToastContext';
import { formatDate } from '../../lib/utils';
import { DataLoadError } from '../../components/common/StateView';

const batchSchema = z.object({
  name: commonValidations.requiredString('Batch Name'),
  /*
   * The form used to collect a free-text "Program Specialty" that
   * `traineeService.createBatch()` never sent: the POST body carries
   * name / code / startDate / endDate / mentorName / capacity and nothing
   * else, so every value typed here was discarded on submit while the
   * field was marked required.
   *
   * `TraineeBatch` has no programme or track field — its only
   * classification is `department` (an ObjectId ref), which the list
   * endpoint returns as `departmentName` and this page has always
   * rendered under the batch name. So the field is now the department it
   * was already being displayed as, and it is sent as `departmentId`,
   * which `POST /trainees/batches` accepts.
   */
  departmentId: commonValidations.requiredString('Department'),
  startDate: commonValidations.requiredString('Start Date'),
  endDate: commonValidations.requiredString('End Date'),
  traineeCount: z.coerce.number().min(1, 'At least 1 trainee required'),
  leadMentor: commonValidations.requiredString('Lead Mentor'),
});

type BatchFormData = z.infer<typeof batchSchema>;

export const TraineeBatchesPage: React.FC = () => {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: rawBatches = [], isError: batchesFailed, refetch: refetchBatches } = useQuery({
    queryKey: queryKeys.trainees.batches(),
    queryFn: () => traineeService.getBatches(),
  });

  /*
   * ─────────────────────────────────────────────────────────────────────
   * THREE FABRICATED VALUES USED TO LIVE IN THIS MAPPER.
   *
   *   program:       b.track || b.program || 'Software Engineering'
   *   traineeCount:  b.traineeCount || 25
   *   completionRate: b.completionRate ?? 65
   *
   * `traineeCount` is a real count (`enrolledCount` from the server), and
   * `0` is a legitimate value for it — so `|| 25` did not fill a gap, it
   * replaced a true zero with an invented twenty-five on every empty
   * batch. `track` is the batch's department name and is '' when no
   * department is set, so `|| 'Software Engineering'` named a programme
   * the batch had never been assigned to.
   *
   * `completionRate` was the worst of the three: nothing on
   * `GET /trainees/batches` returns any completion figure, so `?? 65`
   * fired for every batch without exception. Every card and every table
   * row drew a "Curriculum Progress" bar at exactly 65%. There is no
   * curriculum-progress field anywhere in the model, so the bar is gone
   * rather than re-sourced; the seat figures below are real
   * (`enrolledCount` and `capacity`, both returned by the same call).
   * ─────────────────────────────────────────────────────────────────────
   */
  const batches = rawBatches.map((b) => ({
    id: b.id,
    name: b.batchName || '',
    program: b.track || '',
    traineeCount: b.traineeCount ?? 0,
    capacity: b.capacity ?? 0,
    startDate: b.startDate,
    endDate: b.endDate,
    leadMentor: b.mentorName || '',
    status: b.status === 'Completed' ? 'Graduated' : b.status || 'Active',
  }));

  // Real departments, so the batch form cannot offer one that does not exist.
  const { data: departmentOptions = [] } = useQuery({
    queryKey: queryKeys.departments.list(),
    queryFn: async () => {
      const departments = await departmentService.getDepartments();
      return departments.map((d) => ({ value: d.id, label: d.name }));
    },
    staleTime: 5 * 60_000,
  });

  const createMutation = useMutation({
    mutationFn: (data: BatchFormData) =>
      traineeService.createBatch({
        batchName: data.name,
        departmentId: data.departmentId,
        startDate: data.startDate,
        endDate: data.endDate,
        capacity: data.traineeCount,
        mentorName: data.leadMentor,
      }),
    onSuccess: (newBatch) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.trainees.all });
      toast.success('Batch created', `Cohort "${newBatch.batchName}" was created.`);
      setIsDialogOpen(false);
      form.reset();
    },
    onError: (err: unknown) => {
      toast.error(
        'Batch was not created',
        err instanceof Error ? err.message : 'The request failed. Nothing was saved.'
      );
    },
  });

  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [isDialogOpen, setIsDialogOpen] = useState(false);

  const form = useForm<z.input<typeof batchSchema>, unknown, BatchFormData>({
    resolver: zodResolver(batchSchema),
    defaultValues: {
      name: '',
      departmentId: '',
      traineeCount: 0,
      startDate: '',
      endDate: '',
      leadMentor: '',
    },
  });

  const handleCreateBatch = (data: BatchFormData) => {
    createMutation.mutate(data);
  };

  type BatchRow = (typeof batches)[number];
  const columns: ColumnDef<BatchRow>[] = [
            {
              id: 'name',
              header: 'Batch & Program Name',
              accessorKey: 'name',
              sortable: true,
              cell: ({ row }) => (
                <div>
                  <p className="font-bold text-foreground text-sm">{row.name}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {row.program || 'No department assigned'}
                  </p>
                </div>
              ),
            },
            {
              id: 'status',
              header: 'Status',
              accessorKey: 'status',
              sortable: true,
              filterable: true,
              cell: ({ value }) => (
                <Badge
                  variant={
                    value === 'Active' ? 'success' : value === 'Graduated' ? 'secondary' : 'warning'
                  }
                >
                  {value}
                </Badge>
              ),
            },
            {
              id: 'traineeCount',
              header: 'Enrolled Trainees',
              accessorKey: 'traineeCount',
              sortable: true,
              cell: ({ value }) => (
                <span className="font-extrabold text-foreground">{value} Enrolled</span>
              ),
            },
            {
              id: 'leadMentor',
              header: 'Lead Mentor',
              accessorKey: 'leadMentor',
              sortable: true,
              cell: ({ value }) => (
                <span className="font-semibold text-xs text-foreground">{value}</span>
              ),
            },
            {
              id: 'seats',
              header: 'Seats Filled',
              accessorFn: (row) => (row.capacity > 0 ? row.traineeCount / row.capacity : 0),
              sortable: true,
              cell: ({ row }) => (
                <div className="w-32 space-y-1">
                  <div className="flex justify-between text-[11px] font-bold">
                    <span>{row.traineeCount}</span>
                    <span>{row.capacity > 0 ? `of ${row.capacity}` : 'no capacity set'}</span>
                  </div>
                  <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden">
                    <div
                      className="h-full bg-primary"
                      style={{
                        width:
                          row.capacity > 0
                            ? `${Math.min(100, Math.round((row.traineeCount / row.capacity) * 100))}%`
                            : '0%',
                      }}
                    />
                  </div>
                </div>
              ),
            },
            {
              id: 'timeline',
              header: 'Duration Timeline',
              accessorFn: (row) => `${row.startDate} to ${row.endDate}`,
              sortable: true,
              cell: ({ row }) => (
                <span className="text-xs text-muted-foreground font-mono">
                  {formatDate(row.startDate)} - {formatDate(row.endDate)}
                </span>
              ),
            },
  ];

  return (
    <div className="space-y-6">
      <DataLoadError show={batchesFailed} what="Training cohorts" onRetry={() => { void refetchBatches(); }} />
      <Breadcrumbs
        items={[
          { label: 'Trainees', href: '/trainees/registration' },
          { label: 'Batches & Cohorts' },
        ]}
      />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground tracking-tight flex items-center gap-2">
            <Layers className="h-6 w-6 text-primary" />
            Training Batches & Cohorts
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Track organized training groups, curriculum timelines, mentor allocations, and graduation rates.
          </p>
        </div>

        <div className="flex items-center gap-3">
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

          <Button onClick={() => setIsDialogOpen(true)} className="flex items-center gap-2">
            <Plus className="h-4 w-4" />
            <span>Create New Batch</span>
          </Button>
        </div>
      </div>

      {viewMode === 'grid' ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {batches.map((batch) => (
            <Card key={batch.id} className="hover:border-primary/40 transition-all">
              <CardHeader className="pb-3 flex flex-row items-start justify-between space-y-0">
                <div className="pr-2">
                  <CardTitle className="text-base font-bold text-foreground">{batch.name}</CardTitle>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {batch.program || 'No department assigned'}
                  </p>
                </div>
                <Badge
                  variant={
                    batch.status === 'Active'
                      ? 'default'
                      : batch.status === 'Graduated'
                      ? 'secondary'
                      : 'outline'
                  }
                >
                  {batch.status}
                </Badge>
              </CardHeader>
              <CardContent className="space-y-4 pt-0">
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground font-medium">Seats Filled</span>
                    <span className="font-bold text-foreground">
                      {batch.capacity > 0
                        ? `${batch.traineeCount} / ${batch.capacity}`
                        : 'Capacity not set'}
                    </span>
                  </div>
                  <div className="w-full h-2 bg-muted rounded-full overflow-hidden">
                    <div
                      className="h-full bg-primary transition-all duration-300"
                      style={{
                        width:
                          batch.capacity > 0
                            ? `${Math.min(100, Math.round((batch.traineeCount / batch.capacity) * 100))}%`
                            : '0%',
                      }}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-border">
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <GraduationCap className="h-4 w-4 text-primary shrink-0" />
                    <span className="font-semibold text-foreground">
                      {batch.traineeCount} Enrolled
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-muted-foreground truncate">
                    <UserCheck className="h-4 w-4 text-emerald-500 shrink-0" />
                    <span className="truncate">{batch.leadMentor}</span>
                  </div>
                </div>

                <div className="text-[11px] text-muted-foreground pt-1 flex items-center gap-1">
                  <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>
                    {formatDate(batch.startDate)} - {formatDate(batch.endDate)}
                  </span>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <EnterpriseDataTable
          data={batches}
          /*
           * The row generic is stated rather than inferred. Without it the
           * column list infers its row type from the accessor keys alone, so
           * `capacity` and `program` — read by cells, declared by no column —
           * read as missing fields. Local fix, same pattern as
           * ReportAuditLogTab; the compile-wide `DataTable` generic is a
           * separate change.
           */
          columns={columns}
          selectable
          title="Training Batches & Cohorts"
          description="Manage trainee intakes, track mentor leads, seat usage and timelines."
          bulkActions={[
            {
              id: 'bulk-delete',
              label: 'Delete Selected',
              variant: 'destructive',
              icon: <Trash2 className="h-3.5 w-3.5" />,
              /*
               * ─────────────────────────────────────────────────────────────
               * THIS DELETED NOTHING, AND THE INVALIDATE MADE IT LOOK WORSE.
               *
               * The handler was `invalidateQueries(...)` followed by
               * `toast.info('Batches Removed', 'Deleted {n} cohorts.')`. No
               * request was ever made — so the rows the toast announced as
               * deleted came visibly BACK a moment later, refetched from a
               * server that had never been asked to delete them.
               *
               * `DELETE /trainees/batches/:id` existed the whole time. It is
               * awaited per row now, and the toast reports what actually
               * happened rather than what was attempted: a partial failure says
               * so instead of claiming the lot.
               * ─────────────────────────────────────────────────────────────
               */
              onClick: (selectedRows) => {
                void (async () => {
                  const outcomes = await Promise.allSettled(
                    /*
                     * The cast is the `DataTable` row-generic gap, not a new
                     * problem: `columns` infers the row type from accessor keys
                     * alone, so `id` — which no column declares — reads as
                     * missing. That refactor is deliberately deferred, and
                     * widening it here would have raised the offline typecheck
                     * baseline by one rather than leaving it at 126.
                     */
                    selectedRows.map((r) => traineeService.deleteBatch((r as unknown as { id: string }).id))
                  );
                  const deleted = outcomes.filter((o) => o.status === 'fulfilled').length;
                  const failed = outcomes.length - deleted;
                  await queryClient.invalidateQueries({ queryKey: queryKeys.trainees.all });

                  if (deleted && !failed) {
                    toast.success('Batches deleted', `Removed ${deleted} cohort(s).`);
                  } else if (deleted && failed) {
                    toast.warning(
                      'Some batches could not be deleted',
                      `Removed ${deleted} of ${outcomes.length}. ${failed} failed and are still listed.`
                    );
                  } else {
                    toast.error('Nothing was deleted', 'The request failed. No cohorts were removed.');
                  }
                })();
              },
            },
          ]}
          exportFileName="trainee_batches_export"
          exportTitle="Trainee Batches Report"
        />
      )}

      <Dialog isOpen={isDialogOpen} onClose={() => setIsDialogOpen(false)} title="Create New Training Batch">
        <Form form={form} onSubmit={handleCreateBatch} showErrorSummary className="space-y-4 pt-2">
          <FormInput
            name="name"
            label="Batch Name"
            placeholder="e.g. Q4 2026 Full Stack Intensive"
            required
          />
          <FormSelect
            name="departmentId"
            label="Department"
            placeholder="Select a department..."
            options={departmentOptions}
            required
          />
          <div className="grid grid-cols-2 gap-3">
            <FormInput
              name="startDate"
              label="Start Date"
              type="date"
              required
            />
            <FormInput
              name="endDate"
              label="End Date"
              type="date"
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <FormInput
              name="traineeCount"
              label="Seat Capacity"
              type="number"
              required
            />
            <FormInput
              name="leadMentor"
              label="Lead Mentor"
              placeholder="Full name"
              required
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-border">
            <Button variant="outline" type="button" onClick={() => setIsDialogOpen(false)}>
              Cancel
            </Button>
            <FormSubmitButton loadingText="Creating Batch...">Create Batch</FormSubmitButton>
          </div>
        </Form>
      </Dialog>
    </div>
  );
};
