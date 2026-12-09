import React, { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Star, Target, UserCheck, Award, Pencil, Trash2, Plus, Lock } from 'lucide-react';

import { performanceService } from '../../../services/performance.service';
import { queryKeys } from '../../../lib/queryKeys';
import { PerformanceReview, SelfReviewInput } from '../../../types/performance';
import { StateView } from '../../../components/common/StateView';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Card, CardContent, CardHeader } from '../../../components/ui/Card';
import { Avatar } from '../../../components/ui/Avatar';
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog';
import { Pagination } from '../../../components/ui/Pagination';
import { useToast } from '../../../context/ToastContext';
import { formatDate } from '../../../lib/utils';
import { SelfReviewModal } from '../SelfReviewModal';
import { usePerformanceReviews } from '../usePerformanceData';
import { PerformanceSearchBar } from './PerformanceSearchBar';

/** Scores to one decimal: stored floats such as 4.3999999999999995 are not shown raw. */
export const formatScore = (value: number | null | undefined) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? String(Math.round(value * 10) / 10) : '—';

const PAGE_SIZE = 10;

const statusVariant = (status: string) =>
  status === 'Completed' ? 'success' : status === 'In Progress' || status === 'Pending Review' ? 'warning' : 'secondary';

interface ReviewsTabProps {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  currentEmployeeId?: string | null;
  canWriteReviews: boolean;
  canDeleteReviews: boolean;
  onCreate: () => void;
  onEdit: (review: PerformanceReview) => void;
}

export const ReviewsTab: React.FC<ReviewsTabProps> = ({
  searchQuery, onSearchChange, currentEmployeeId, canWriteReviews, canDeleteReviews, onCreate, onEdit,
}) => {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [selectedCycle, setSelectedCycle] = useState('All');
  const [page, setPage] = useState(1);
  const [selfReviewTarget, setSelfReviewTarget] = useState<PerformanceReview | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PerformanceReview | null>(null);

  const { data: reviews = [], isLoading, isError, error, refetch } = usePerformanceReviews();

  // Cycles offered are the ones reviews actually carry, not a fixed list.
  const cycleNames = useMemo(
    () => Array.from(new Set(reviews.map((r) => r.cycleName).filter(Boolean))).sort(),
    [reviews]
  );

  const submitSelfReviewMutation = useMutation({
    mutationFn: ({ reviewId, data }: { reviewId: string; data: SelfReviewInput }) =>
      performanceService.submitSelfReview(reviewId, data),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.performance.all });
      setSelfReviewTarget(null);
      toast.success('Self-review submitted', `Your self-assessment for ${updated?.cycleName ?? 'the cycle'} is with your reviewer.`);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => performanceService.deletePerformanceReview(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.performance.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.appraisals.all });
      toast.success('Review deleted', `${deleteTarget?.employeeName}'s ${deleteTarget?.cycleName} review was removed.`);
      setDeleteTarget(null);
    },
  });

  const needle = searchQuery.trim().toLowerCase();
  const filteredReviews = reviews.filter((r) => {
    const matchesSearch = !needle
      || [r.employeeName, r.departmentName, r.reviewerName, r.designation, r.cycleName]
        .some((v) => (v ?? '').toLowerCase().includes(needle));
    const matchesCycle = selectedCycle === 'All' || r.cycleName === selectedCycle;
    return matchesSearch && matchesCycle;
  });
  const totalPages = Math.max(1, Math.ceil(filteredReviews.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageRows = filteredReviews.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const isOwn = (r: PerformanceReview) => Boolean(currentEmployeeId) && r.employeeId === currentEmployeeId;
  const canSelfReview = (r: PerformanceReview) =>
    isOwn(r) && r.status !== 'Completed' && r.selfReview?.status !== 'Submitted';

  return (
    <>
      <PerformanceSearchBar value={searchQuery} onChange={(v) => { onSearchChange(v); setPage(1); }}>
        <select
          aria-label="Filter by review cycle"
          value={selectedCycle}
          onChange={(e) => { setSelectedCycle(e.target.value); setPage(1); }}
          className="h-9 px-3 rounded-lg border border-input bg-background text-xs font-semibold"
        >
          <option value="All">All review cycles</option>
          {cycleNames.map((name) => (
            <option key={name} value={name}>{name}</option>
          ))}
        </select>
        {canWriteReviews && (
          <Button size="sm" onClick={onCreate} className="gap-1 shrink-0 text-xs">
            <Plus className="h-3.5 w-3.5" /> New review
          </Button>
        )}
      </PerformanceSearchBar>

      <StateView
        isLoading={isLoading}
        isError={isError}
        errorMessage={error instanceof Error ? error.message : undefined}
        isEmpty={filteredReviews.length === 0}
        emptyTitle={reviews.length ? 'No reviews match these filters' : 'No performance reviews yet'}
        emptyMessage={reviews.length
          ? 'Clear the search or choose another cycle.'
          : canWriteReviews
            ? 'Start an appraisal for someone on your team.'
            : 'Your reviews will appear here once your reviewer starts one.'}
        emptyAction={!reviews.length && canWriteReviews ? <Button size="sm" onClick={onCreate}>New review</Button> : undefined}
        onRetry={() => refetch()}
        skeletonType="cards"
      >
        <div className="space-y-6">
          {pageRows.map((rev) => (
            <Card key={rev.id} className="border hover:shadow-md transition-all overflow-hidden" data-testid="performance-review-card">
              <CardHeader className="bg-muted/30 border-b pb-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar employeeId={rev.employeeId} hasPhoto={rev.hasPhoto} name={rev.employeeName} size="lg" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-extrabold text-base text-foreground break-words">{rev.employeeName}</h3>
                        {rev.promotionRecommended && (
                          <Badge variant="warning" className="text-[10px]">Promotion recommended</Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {[rev.designation, rev.departmentName].filter(Boolean).join(' • ') || 'Designation not set'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <div
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-500/10 border border-amber-500/20 text-amber-700 dark:text-amber-400 rounded-xl font-extrabold text-sm"
                      aria-label={rev.rating > 0 ? `Overall rating ${formatScore(rev.rating)} out of 5` : 'Not rated yet'}
                    >
                      <Star className="h-4 w-4 fill-amber-500 text-amber-500" aria-hidden="true" />
                      <span>{rev.rating > 0 ? `${formatScore(rev.rating)} / 5.0` : 'Not rated'}</span>
                    </div>
                    <Badge variant={statusVariant(rev.status)} className="gap-1">
                      {rev.status === 'Completed' && <Lock className="h-3 w-3" aria-hidden="true" />}
                      {rev.status}
                    </Badge>
                    {canSelfReview(rev) && (
                      <Button size="sm" variant="outline" onClick={() => setSelfReviewTarget(rev)} className="gap-1 text-xs">
                        <UserCheck className="h-3.5 w-3.5 text-primary" /> {rev.selfReview ? 'Continue self-review' : 'Write self-review'}
                      </Button>
                    )}
                    {canWriteReviews && !isOwn(rev) && rev.status !== 'Completed' && (
                      <Button size="sm" variant="outline" onClick={() => onEdit(rev)} className="gap-1 text-xs" aria-label={`Edit ${rev.employeeName}'s review`}>
                        <Pencil className="h-3.5 w-3.5" /> Edit
                      </Button>
                    )}
                    {canDeleteReviews && rev.status !== 'Completed' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setDeleteTarget(rev)}
                        className="h-8 w-8 p-0 text-destructive hover:bg-destructive/10"
                        aria-label={`Delete ${rev.employeeName}'s review`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              </CardHeader>

              <CardContent className="p-4 sm:p-6 space-y-6">
                {rev.kpis.length > 0 && (
                  <div className="space-y-3">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <Target className="h-4 w-4 text-primary" aria-hidden="true" /> Weighted KPI scorecard ({rev.cycleName})
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      {rev.kpis.map((kpi, idx) => (
                        <div key={kpi.id ?? idx} className="p-3 border rounded-xl bg-card space-y-1.5">
                          <div className="flex justify-between items-center gap-2 text-xs font-bold">
                            <span className="text-foreground">{kpi.title}</span>
                            <span className="text-amber-700 dark:text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded-md whitespace-nowrap">
                              {formatScore(kpi.score)}/5{kpi.weightage ? ` · ${kpi.weightage}%` : ''}
                            </span>
                          </div>
                          {kpi.comment && <p className="text-[11px] text-muted-foreground">{kpi.comment}</p>}
                          {kpi.targetMetric && (
                            <div className="flex justify-between gap-2 text-[10px] text-muted-foreground pt-1 border-t">
                              <span>Target: {kpi.targetMetric}</span>
                              {/* An unrecorded achievement is shown as such, never as the target. */}
                              <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                Achieved: {kpi.achievedMetric || 'Not recorded'}
                              </span>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="p-4 border rounded-xl bg-primary/5 border-primary/20 space-y-2">
                    <div className="flex justify-between items-center gap-2">
                      <span className="font-bold text-primary uppercase tracking-wider flex items-center gap-1.5">
                        <UserCheck className="h-4 w-4" aria-hidden="true" /> Employee self-assessment
                      </span>
                      {rev.selfReview && (
                        <span className="text-[10px] font-bold text-amber-700 dark:text-amber-400">
                          Self rating: {formatScore(rev.selfReview.selfRating)}/5.0
                        </span>
                      )}
                    </div>
                    {rev.selfReview ? (
                      <div className="space-y-1.5 text-muted-foreground text-xs">
                        <p><strong className="text-foreground">Accomplishments:</strong> {rev.selfReview.accomplishments || '—'}</p>
                        <p><strong className="text-foreground">Challenges:</strong> {rev.selfReview.challengesFaced || '—'}</p>
                        <p><strong className="text-foreground">Career goals:</strong> {rev.selfReview.careerAspirations || '—'}</p>
                        {rev.selfReview.status === 'Draft' && <Badge variant="secondary">Draft — not yet submitted</Badge>}
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground italic">
                        {rev.status === 'Completed' ? 'No self-review was submitted for this cycle.' : 'Self-review not yet submitted.'}
                      </p>
                    )}
                  </div>

                  <div className="p-4 border rounded-xl bg-purple-500/5 border-purple-500/20 space-y-2">
                    <span className="font-bold text-purple-700 dark:text-purple-400 uppercase tracking-wider flex items-center gap-1.5">
                      <Award className="h-4 w-4" aria-hidden="true" /> Manager assessment
                    </span>
                    <p className="text-xs text-muted-foreground whitespace-pre-line break-words">{rev.managerComments || 'No comments recorded.'}</p>
                    {(rev.strengths.length > 0 || rev.areasOfImprovement.length > 0) && (
                      <div className="pt-2 flex flex-wrap gap-2">
                        {rev.strengths.map((s, i) => (
                          <span key={`s${i}`} className="px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-800 dark:text-emerald-400 text-[10px] font-semibold">
                            + {s}
                          </span>
                        ))}
                        {rev.areasOfImprovement.map((s, i) => (
                          <span key={`a${i}`} className="px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-800 dark:text-amber-400 text-[10px] font-semibold">
                            ↗ {s}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="text-[11px] text-muted-foreground pt-2 border-t flex flex-col sm:flex-row justify-between gap-2">
                  <span>
                    {rev.cycleName} · reviewed by <strong>{rev.reviewerName || 'Reviewer not recorded'}</strong>
                    {rev.reviewerRole ? ` (${rev.reviewerRole})` : ''} on {formatDate(rev.reviewDate)}
                  </span>
                  <span>Next review: {rev.nextReviewDate ? formatDate(rev.nextReviewDate) : 'Not set'}</span>
                </div>
              </CardContent>
            </Card>
          ))}
          {filteredReviews.length > PAGE_SIZE && (
            <Pagination
              currentPage={currentPage}
              totalPages={totalPages}
              totalItems={filteredReviews.length}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
            />
          )}
        </div>
      </StateView>

      <SelfReviewModal
        review={selfReviewTarget}
        isOpen={!!selfReviewTarget}
        onClose={() => setSelfReviewTarget(null)}
        onSubmit={(reviewId, data) => submitSelfReviewMutation.mutate({ reviewId, data })}
        isSubmitting={submitSelfReviewMutation.isPending}
      />

      <ConfirmDialog
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => { if (deleteTarget) deleteMutation.mutate(deleteTarget.id); }}
        title="Delete this review?"
        description={deleteTarget ? `${deleteTarget.employeeName}'s ${deleteTarget.cycleName} review will be removed. The deletion is recorded in the audit trail.` : ''}
        confirmText="Delete review"
        variant="danger"
        isLoading={deleteMutation.isPending}
      />
    </>
  );
};
