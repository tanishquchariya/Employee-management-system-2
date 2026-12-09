import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../lib/queryKeys';
import { todayKey } from '../../config/locale';
import { performanceService } from '../../services/performance.service';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { RefreshCw, Plus, Trash2 } from 'lucide-react';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { Dialog } from '../../components/ui/Dialog';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { Form, FormInput, FormSelect, FormSubmitButton, commonValidations } from '../../components/ui/form';
import { StateView } from '../../components/common/StateView';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { formatDate } from '../../lib/utils';
import type { AppraisalCycle, AppraisalCycleStatus, AppraisalCycleType } from '../../types/performance';

const cycleSchema = z.object({
  title: commonValidations.requiredString('Cycle title').pipe(z.string().max(80, 'Keep the title under 80 characters.')),
  type: z.enum(['Annual Review', 'Mid-Year Review', 'Quarterly OKR']),
  startDate: commonValidations.requiredString('Start date'),
  endDate: commonValidations.requiredString('End date'),
}).refine((d) => !d.startDate || !d.endDate || d.endDate >= d.startDate, {
  message: 'The end date cannot fall before the start date.',
  path: ['endDate'],
});

type CycleFormData = z.infer<typeof cycleSchema>;

/** Today through the end of the third calendar month (app timezone). */
function defaultCycleWindow(): { startDate: string; endDate: string } {
  const startDate = todayKey();
  const [y, m] = startDate.split('-').map(Number);
  // Day 0 of month m+3 is the last day of month m+2.
  const end = new Date(Date.UTC(y, m + 2, 0));
  const endDate = `${end.getUTCFullYear()}-${String(end.getUTCMonth() + 1).padStart(2, '0')}-${String(end.getUTCDate()).padStart(2, '0')}`;
  return { startDate, endDate };
}

/** The forward moves a cycle can make; Closed and Archived cycles take no reviews. */
const NEXT_STATUS: Partial<Record<AppraisalCycleStatus, { to: AppraisalCycleStatus; label: string }[]>> = {
  Draft: [{ to: 'Active', label: 'Activate' }],
  Active: [{ to: 'Closed', label: 'Close cycle' }],
  Closed: [{ to: 'Active', label: 'Reopen' }, { to: 'Archived', label: 'Archive' }],
};

const statusVariant = (s: AppraisalCycleStatus) =>
  s === 'Active' ? 'success' : s === 'Draft' ? 'warning' : 'secondary';

export const AppraisalCyclesPage: React.FC = () => {
  const { toast } = useToast();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canManage = hasPermission(PERMISSIONS.PERFORMANCE_MANAGE);

  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [statusChange, setStatusChange] = useState<{ cycle: AppraisalCycle; to: AppraisalCycleStatus; label: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AppraisalCycle | null>(null);

  const { data: cycles = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: queryKeys.appraisals.cycles(),
    queryFn: () => performanceService.getAppraisalCycles(),
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.appraisals.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.performance.all });
  };

  const form = useForm<CycleFormData>({
    resolver: zodResolver(cycleSchema),
    defaultValues: { title: '', type: 'Quarterly OKR', ...defaultCycleWindow() },
  });

  const createMutation = useMutation({
    mutationFn: (data: CycleFormData) =>
      performanceService.createAppraisalCycle({
        name: data.title.trim(),
        type: data.type as AppraisalCycleType,
        startDate: data.startDate,
        endDate: data.endDate,
      }),
    onSuccess: (cycle) => {
      invalidate();
      toast.success('Cycle created', `"${cycle.name}" was created as a draft. Activate it to start writing reviews.`);
      setIsDialogOpen(false);
      form.reset({ title: '', type: 'Quarterly OKR', ...defaultCycleWindow() });
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, to }: { id: string; to: AppraisalCycleStatus }) => performanceService.updateAppraisalCycle(id, { status: to }),
    onSuccess: (cycle) => {
      invalidate();
      toast.success('Cycle updated', `"${cycle.name}" is now ${cycle.status.toLowerCase()}.`);
      setStatusChange(null);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => performanceService.deleteAppraisalCycle(id),
    onSuccess: () => {
      invalidate();
      toast.success('Cycle deleted', `"${deleteTarget?.name}" was removed.`);
      setDeleteTarget(null);
    },
  });

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: 'Appraisals', href: '/appraisals/cycles' }, { label: 'Appraisal cycles' }]} />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground tracking-tight flex items-center gap-2">
            <RefreshCw className="h-6 w-6 text-primary" aria-hidden="true" />
            Appraisal cycles
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Review windows, how many appraisals each holds and how many are complete.{' '}
            <Link to="/appraisals/reviews" className="text-primary font-semibold hover:underline">Open the reviews</Link>
          </p>
        </div>
        {canManage && (
          <Button onClick={() => setIsDialogOpen(true)} className="flex items-center gap-2">
            <Plus className="h-4 w-4" />
            <span>Launch new cycle</span>
          </Button>
        )}
      </div>

      <StateView
        isLoading={isLoading}
        isError={isError}
        errorMessage={error instanceof Error ? error.message : undefined}
        isEmpty={cycles.length === 0}
        emptyTitle="No appraisal cycles yet"
        emptyMessage={canManage ? 'Launch a cycle to set the window reviews are written in.' : 'HR has not launched an appraisal cycle yet.'}
        emptyAction={canManage ? <Button size="sm" onClick={() => setIsDialogOpen(true)}>Launch new cycle</Button> : undefined}
        onRetry={() => { void refetch(); }}
        skeletonType="cards"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {cycles.map((c) => {
            const completion = c.participantCount ? Math.round((c.completedCount / c.participantCount) * 100) : null;
            return (
              <Card key={c.id} className="hover:border-primary/40 transition-all" data-testid="appraisal-cycle-card">
                <CardHeader className="pb-3 flex flex-row items-start justify-between gap-2 space-y-0">
                  <div className="min-w-0">
                    <CardTitle className="text-base font-bold text-foreground break-words">{c.name}</CardTitle>
                    <p className="text-xs text-muted-foreground mt-0.5">{c.type || 'Type not set'}</p>
                  </div>
                  <Badge variant={statusVariant(c.status)}>{c.status}</Badge>
                </CardHeader>
                <CardContent className="space-y-4 pt-0">
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground font-medium">Reviews completed</span>
                      <span className="font-bold text-foreground">
                        {completion === null ? 'No reviews yet' : `${c.completedCount} of ${c.participantCount} (${completion}%)`}
                      </span>
                    </div>
                    <div
                      className="w-full h-2 bg-muted rounded-full overflow-hidden"
                      role="progressbar"
                      aria-label={`${c.name} completion`}
                      aria-valuenow={completion ?? 0}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <div className="h-full bg-primary transition-all duration-300" style={{ width: `${completion ?? 0}%` }} />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-border">
                    <div>
                      <span className="text-muted-foreground block text-[10px] uppercase">Reviews</span>
                      <span className="font-semibold text-foreground">{c.participantCount}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block text-[10px] uppercase">Window</span>
                      <span className="font-semibold text-foreground block">
                        {formatDate(c.startDate)} – {formatDate(c.endDate)}
                      </span>
                    </div>
                  </div>

                  {canManage && (
                    <div className="pt-2 flex flex-wrap items-center justify-end gap-2">
                      {(NEXT_STATUS[c.status] ?? []).map((move) => (
                        <Button key={move.to} variant="outline" size="sm" onClick={() => setStatusChange({ cycle: c, ...move })}>
                          {move.label}
                        </Button>
                      ))}
                      {c.participantCount === 0 && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setDeleteTarget(c)}
                          className="h-8 w-8 p-0 text-destructive hover:bg-destructive/10"
                          aria-label={`Delete cycle ${c.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      </StateView>

      <Dialog isOpen={isDialogOpen} onClose={() => setIsDialogOpen(false)} title="Launch appraisal cycle">
        <Form form={form} onSubmit={(data) => createMutation.mutate(data)} showErrorSummary className="space-y-4 pt-2">
          <FormInput name="title" label="Cycle title" placeholder="e.g. 2026–27 Annual Review" required />
          <FormSelect
            name="type"
            label="Assessment type"
            options={[
              { value: 'Quarterly OKR', label: 'Quarterly OKR' },
              { value: 'Annual Review', label: 'Annual review' },
              { value: 'Mid-Year Review', label: 'Mid-year review' },
            ]}
            required
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormInput name="startDate" label="Start date" type="date" required />
            <FormInput name="endDate" label="End date" type="date" required />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-border">
            <Button variant="outline" type="button" onClick={() => setIsDialogOpen(false)}>Cancel</Button>
            <FormSubmitButton loadingText="Creating…">Create cycle</FormSubmitButton>
          </div>
        </Form>
      </Dialog>

      <ConfirmDialog
        isOpen={!!statusChange}
        onClose={() => setStatusChange(null)}
        onConfirm={() => { if (statusChange) statusMutation.mutate({ id: statusChange.cycle.id, to: statusChange.to }); }}
        title={`${statusChange?.label ?? ''}?`}
        description={statusChange?.to === 'Closed' || statusChange?.to === 'Archived'
          ? `"${statusChange?.cycle.name}" will take no new reviews and its open reviews can no longer be changed.`
          : `"${statusChange?.cycle.name}" will accept reviews again.`}
        confirmText={statusChange?.label ?? 'Confirm'}
        variant={statusChange?.to === 'Closed' || statusChange?.to === 'Archived' ? 'warning' : 'primary'}
        isLoading={statusMutation.isPending}
      />

      <ConfirmDialog
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => { if (deleteTarget) deleteMutation.mutate(deleteTarget.id); }}
        title="Delete this cycle?"
        description={`"${deleteTarget?.name}" has no reviews and will be removed.`}
        confirmText="Delete cycle"
        variant="danger"
        isLoading={deleteMutation.isPending}
      />
    </div>
  );
};
