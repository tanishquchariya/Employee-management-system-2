import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, ThumbsUp, Trash2 } from 'lucide-react';

import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Card, CardContent } from '../../../components/ui/Card';
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog';
import { Pagination } from '../../../components/ui/Pagination';
import { StateView } from '../../../components/common/StateView';
import { useToast } from '../../../context/ToastContext';
import { formatDate } from '../../../lib/utils';
import { queryKeys } from '../../../lib/queryKeys';
import { performanceService } from '../../../services/performance.service';
import { ContinuousFeedback } from '../../../types/performance';
import { usePerformanceFeedback } from '../usePerformanceData';
import { PerformanceSearchBar } from './PerformanceSearchBar';

const PAGE_SIZE = 15;

interface FeedbackTabProps {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  /** Opens the page-level feedback dialog, shared with the header button. */
  onSubmitFeedback: () => void;
  /** The signed-in account's user id: authors may remove their own feedback. */
  currentUserId?: string | null;
  isSuperAdmin: boolean;
}

export const FeedbackTab: React.FC<FeedbackTabProps> = ({
  searchQuery, onSearchChange, onSubmitFeedback, currentUserId, isSuperAdmin,
}) => {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [typeFilter, setTypeFilter] = useState('All');
  const [page, setPage] = useState(1);
  const [deleteTarget, setDeleteTarget] = useState<ContinuousFeedback | null>(null);
  const { data: feedbackList = [], isLoading, isError, error, refetch } = usePerformanceFeedback();

  const deleteMutation = useMutation({
    mutationFn: (id: string) => performanceService.deleteContinuousFeedback(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.performance.all });
      toast.success('Feedback removed', `Your feedback about ${deleteTarget?.employeeName} was removed.`);
      setDeleteTarget(null);
    },
  });

  const needle = searchQuery.trim().toLowerCase();
  const filtered = feedbackList.filter((fb) => {
    const matchesSearch = !needle
      || [fb.employeeName, fb.authorName, fb.message, ...(fb.tags ?? [])].some((v) => (v ?? '').toLowerCase().includes(needle));
    return matchesSearch && (typeFilter === 'All' || fb.type === typeFilter);
  });
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageRows = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const canRemove = (fb: ContinuousFeedback & { author?: string }) =>
    isSuperAdmin || (Boolean(currentUserId) && String(fb.author ?? fb.authorId ?? '') === currentUserId);

  return (
    <>
      <PerformanceSearchBar value={searchQuery} onChange={(v) => { onSearchChange(v); setPage(1); }}>
        <select
          aria-label="Filter feedback by type"
          value={typeFilter}
          onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }}
          className="h-9 px-3 rounded-lg border border-input bg-background text-xs font-semibold"
        >
          <option value="All">All types</option>
          <option value="Praise">Praise</option>
          <option value="Peer Review">Peer review</option>
          <option value="Constructive">Constructive</option>
        </select>
        <Button size="sm" onClick={onSubmitFeedback} className="gap-1 shrink-0 text-xs">
          <Plus className="h-3.5 w-3.5" /> Give feedback
        </Button>
      </PerformanceSearchBar>

      <StateView
        isLoading={isLoading}
        isError={isError}
        errorMessage={error instanceof Error ? error.message : undefined}
        isEmpty={filtered.length === 0}
        emptyTitle={feedbackList.length ? 'No feedback matches these filters' : 'No feedback yet'}
        emptyMessage={feedbackList.length ? 'Clear the search or choose another type.' : 'Recognise a colleague or share a constructive suggestion.'}
        emptyAction={!feedbackList.length ? <Button size="sm" onClick={onSubmitFeedback}>Give feedback</Button> : undefined}
        onRetry={() => refetch()}
        skeletonType="cards"
      >
        <div className="space-y-4">
          {pageRows.map((fb) => (
            <Card key={fb.id} className="border hover:shadow-xs transition-all" data-testid="performance-feedback-card">
              <CardContent className="p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b pb-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge variant={fb.type === 'Praise' ? 'success' : fb.type === 'Peer Review' ? 'info' : 'warning'} className="gap-1">
                      {fb.type === 'Praise' && <ThumbsUp className="h-3 w-3" aria-hidden="true" />}
                      {fb.type}
                    </Badge>
                    <span className="text-xs font-extrabold text-foreground">For {fb.employeeName || 'Not recorded'}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-muted-foreground">
                      From <strong>{fb.authorName || 'Not recorded'}</strong>{fb.authorRole ? ` (${fb.authorRole})` : ''} · {formatDate(fb.date)}
                    </span>
                    {canRemove(fb) && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setDeleteTarget(fb)}
                        className="h-7 w-7 p-0 text-destructive hover:bg-destructive/10"
                        aria-label={`Remove feedback about ${fb.employeeName}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>

                <p className="text-sm text-foreground whitespace-pre-line break-words">{fb.message}</p>

                {fb.tags?.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {fb.tags.map((tag, i) => (
                      <span key={i} className="px-2 py-0.5 rounded-md bg-muted text-muted-foreground text-[10px] font-semibold">#{tag}</span>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
          {filtered.length > PAGE_SIZE && (
            <Pagination currentPage={currentPage} totalPages={totalPages} totalItems={filtered.length} pageSize={PAGE_SIZE} onPageChange={setPage} />
          )}
        </div>
      </StateView>

      <ConfirmDialog
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => { if (deleteTarget) deleteMutation.mutate(deleteTarget.id); }}
        title="Remove this feedback?"
        description={deleteTarget ? `Your ${deleteTarget.type.toLowerCase()} feedback about ${deleteTarget.employeeName} will be removed. The removal is recorded in the audit trail.` : ''}
        confirmText="Remove"
        variant="danger"
        isLoading={deleteMutation.isPending}
      />
    </>
  );
};
