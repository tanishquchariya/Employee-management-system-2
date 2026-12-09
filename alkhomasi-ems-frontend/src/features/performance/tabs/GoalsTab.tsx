import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2, Calendar } from 'lucide-react';

import { useEmployeeOptions } from '../../shared/useEmployeeOptions';
import { performanceService } from '../../../services/performance.service';
import { queryKeys } from '../../../lib/queryKeys';
import { PerformanceGoal } from '../../../types/performance';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog';
import { Pagination } from '../../../components/ui/Pagination';
import { StateView } from '../../../components/common/StateView';
import { useToast } from '../../../context/ToastContext';
import { formatDate } from '../../../lib/utils';
import { todayKey } from '../../../config/locale';
import { GoalModal } from '../GoalModal';
import { usePerformanceGoals } from '../usePerformanceData';
import { PerformanceSearchBar } from './PerformanceSearchBar';

const PAGE_SIZE = 12;
const STEP = 10;

interface GoalsTabProps {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  /** performance.manage or manage_dept: assigns goals to others and deletes them. */
  canManage: boolean;
  currentEmployeeId?: string | null;
}

export const GoalsTab: React.FC<GoalsTabProps> = ({ searchQuery, onSearchChange, canManage, currentEmployeeId }) => {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [goalCategoryFilter, setGoalCategoryFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [page, setPage] = useState(1);
  const [isGoalModalOpen, setIsGoalModalOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<PerformanceGoal | null>(null);

  const { data: goals = [], isLoading, isError, error, refetch } = usePerformanceGoals();
  // Uncapped, caller-scoped list for the goal picker; only managers assign goals.
  const { data: employees = [] } = useEmployeeOptions({}, { enabled: canManage });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: queryKeys.performance.all });

  const createGoalMutation = useMutation({
    mutationFn: (goal: Partial<PerformanceGoal>) => performanceService.addPerformanceGoal(goal),
    onSuccess: (goal) => {
      invalidate();
      setIsGoalModalOpen(false);
      toast.success('Goal created', `"${goal.title}" was added for ${goal.employeeName}.`);
    },
  });

  // Sends progress only; the server keeps status in step (100% is Completed).
  const updateGoalProgressMutation = useMutation({
    mutationFn: ({ id, progress }: { id: string; progress: number }) =>
      performanceService.updatePerformanceGoal(id, { progress }),
    // Returned so the buttons stay disabled until fresh progress is loaded.
    onSuccess: () => invalidate(),
  });

  const deleteGoalMutation = useMutation({
    mutationFn: (id: string) => performanceService.deletePerformanceGoal(id),
    onSuccess: () => {
      invalidate();
      toast.success('Goal deleted', `"${deleteTarget?.title}" was removed.`);
      setDeleteTarget(null);
    },
  });

  const needle = searchQuery.trim().toLowerCase();
  const filteredGoals = goals.filter((g) => {
    const matchesSearch = !needle
      || [g.employeeName, g.title, g.alignment].some((v) => (v ?? '').toLowerCase().includes(needle));
    const matchesCategory = goalCategoryFilter === 'All' || g.category === goalCategoryFilter;
    const matchesStatus = statusFilter === 'All' || g.status === statusFilter;
    return matchesSearch && matchesCategory && matchesStatus;
  });
  const totalPages = Math.max(1, Math.ceil(filteredGoals.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageRows = filteredGoals.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const today = todayKey();
  const canUpdate = (g: PerformanceGoal) => canManage || (Boolean(currentEmployeeId) && g.employeeId === currentEmployeeId);
  const reset = (fn: (v: string) => void) => (v: string) => { fn(v); setPage(1); };

  return (
    <>
      <PerformanceSearchBar value={searchQuery} onChange={reset(onSearchChange)}>
        <select
          aria-label="Filter goals by scope"
          value={goalCategoryFilter}
          onChange={(e) => reset(setGoalCategoryFilter)(e.target.value)}
          className="h-9 px-3 rounded-lg border border-input bg-background text-xs font-semibold"
        >
          <option value="All">All scopes</option>
          <option value="Individual">Individual</option>
          <option value="Departmental">Departmental</option>
          <option value="Company">Company strategic</option>
        </select>
        <select
          aria-label="Filter goals by status"
          value={statusFilter}
          onChange={(e) => reset(setStatusFilter)(e.target.value)}
          className="h-9 px-3 rounded-lg border border-input bg-background text-xs font-semibold"
        >
          <option value="All">All statuses</option>
          <option value="Not Started">Not started</option>
          <option value="In Progress">In progress</option>
          <option value="At Risk">At risk</option>
          <option value="Completed">Completed</option>
        </select>
        <Button size="sm" onClick={() => setIsGoalModalOpen(true)} className="gap-1 shrink-0 text-xs">
          <Plus className="h-3.5 w-3.5" /> {canManage ? 'Add goal' : 'Add my goal'}
        </Button>
      </PerformanceSearchBar>

      <StateView
        isLoading={isLoading}
        isError={isError}
        errorMessage={error instanceof Error ? error.message : undefined}
        isEmpty={filteredGoals.length === 0}
        emptyTitle={goals.length ? 'No goals match these filters' : 'No goals yet'}
        emptyMessage={goals.length ? 'Clear the search or change the filters.' : 'Set a measurable goal with a target date to start tracking progress.'}
        emptyAction={!goals.length ? <Button size="sm" onClick={() => setIsGoalModalOpen(true)}>Add a goal</Button> : undefined}
        onRetry={() => refetch()}
        skeletonType="cards"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {pageRows.map((goal) => {
            const overdue = goal.status !== 'Completed' && Boolean(goal.targetDate) && goal.targetDate < today;
            return (
              <Card key={goal.id} className="border hover:shadow-sm transition-all" data-testid="performance-goal-card">
                <CardHeader className="p-4 pb-2 border-b bg-muted/20 flex flex-row items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <Badge variant={goal.category === 'Company' ? 'destructive' : goal.category === 'Departmental' ? 'warning' : 'info'}>
                        {goal.category}
                      </Badge>
                      <Badge variant={goal.status === 'Completed' ? 'success' : goal.status === 'At Risk' ? 'destructive' : 'secondary'}>
                        {goal.status}
                      </Badge>
                      {overdue && <Badge variant="destructive">Past target date</Badge>}
                    </div>
                    <CardTitle className="text-sm font-extrabold text-foreground break-words">{goal.title}</CardTitle>
                    <CardDescription className="text-xs mt-0.5">
                      Owner: <strong className="text-foreground">{goal.employeeName || 'Not recorded'}</strong>
                      {goal.alignment ? ` · Aligned to ${goal.alignment}` : ''}
                    </CardDescription>
                  </div>
                  {canManage && (
                    <Button
                      aria-label={`Delete goal ${goal.title}`}
                      size="sm"
                      variant="outline"
                      onClick={() => setDeleteTarget(goal)}
                      className="h-8 w-8 p-0 shrink-0 text-destructive hover:bg-destructive/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </CardHeader>

                <CardContent className="p-4 space-y-4">
                  {goal.description && <p className="text-xs text-muted-foreground break-words">{goal.description}</p>}

                  <div className="space-y-1.5">
                    <div className="flex justify-between items-center text-xs font-bold">
                      <span className="text-foreground">Progress</span>
                      <span className="text-primary">{goal.progress}%</span>
                    </div>
                    <div
                      className="w-full h-2 rounded-full bg-muted overflow-hidden"
                      role="progressbar"
                      aria-label={`${goal.title} progress`}
                      aria-valuenow={goal.progress}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <div
                        className={`h-full transition-all duration-300 ${goal.progress >= 100 ? 'bg-emerald-500' : goal.progress < 50 ? 'bg-amber-500' : 'bg-primary'}`}
                        style={{ width: `${Math.min(100, Math.max(0, goal.progress))}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-xs pt-2 border-t">
                    <span className="text-muted-foreground flex items-center gap-1">
                      <Calendar className="h-3.5 w-3.5" aria-hidden="true" /> Target: {goal.targetDate ? formatDate(goal.targetDate) : 'Not set'}
                    </span>
                    {canUpdate(goal) && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={updateGoalProgressMutation.isPending || goal.progress <= 0}
                          aria-label={`Decrease progress of ${goal.title} by ${STEP}%`}
                          onClick={() => updateGoalProgressMutation.mutate({ id: goal.id, progress: Math.max(0, goal.progress - STEP) })}
                          className="px-2 py-1 rounded border text-[11px] font-bold bg-muted/40 hover:bg-muted disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          −{STEP}%
                        </button>
                        <button
                          type="button"
                          disabled={updateGoalProgressMutation.isPending || goal.progress >= 100}
                          aria-label={`Increase progress of ${goal.title} by ${STEP}%`}
                          onClick={() => updateGoalProgressMutation.mutate({ id: goal.id, progress: Math.min(100, goal.progress + STEP) })}
                          className="px-2 py-1 rounded border text-[11px] font-bold bg-primary/10 text-primary hover:bg-primary/20 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          +{STEP}%
                        </button>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
        {filteredGoals.length > PAGE_SIZE && (
          <Pagination currentPage={currentPage} totalPages={totalPages} totalItems={filteredGoals.length} pageSize={PAGE_SIZE} onPageChange={setPage} />
        )}
      </StateView>

      <GoalModal
        isOpen={isGoalModalOpen}
        onClose={() => setIsGoalModalOpen(false)}
        employees={employees}
        canAssign={canManage}
        onAdd={(goal) => createGoalMutation.mutate(goal)}
        isSubmitting={createGoalMutation.isPending}
      />

      <ConfirmDialog
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => { if (deleteTarget) deleteGoalMutation.mutate(deleteTarget.id); }}
        title="Delete this goal?"
        description={deleteTarget ? `"${deleteTarget.title}" (${deleteTarget.employeeName}, ${deleteTarget.progress}% complete) will be removed and their OKR progress recalculated.` : ''}
        confirmText="Delete goal"
        variant="danger"
        isLoading={deleteGoalMutation.isPending}
      />
    </>
  );
};
