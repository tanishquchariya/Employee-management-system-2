import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '../ui/Button';
import { Skeleton } from '../ui/Skeleton';
import { EmptyState } from '../ui/EmptyState';
import { cn } from '../../lib/utils';

export interface StateViewProps {
  isLoading?: boolean;
  isError?: boolean;
  isEmpty?: boolean;
  error?: Error | null;
  errorMessage?: string;
  emptyTitle?: string;
  emptyMessage?: string;
  emptyAction?: React.ReactNode;
  emptyIcon?: React.ReactNode;
  onRetry?: () => void;
  children: React.ReactNode;
  skeletonType?: 'table' | 'cards' | 'dashboard' | 'form' | 'profile' | 'detail';
}

export const StateView: React.FC<StateViewProps> = React.memo(({
  isLoading,
  isError,
  isEmpty,
  errorMessage,
  emptyTitle = 'No records found',
  emptyMessage = 'There are no items matching your request or filter criteria.',
  emptyAction,
  emptyIcon,
  onRetry,
  children,
  error,
  skeletonType = 'table',
}) => {
  const displayErrorMessage = error?.message || errorMessage || 'An unexpected error occurred while loading data. Please try again.';

  if (isLoading) {

    if (skeletonType === 'cards') {
      return (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 py-4">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="border rounded-2xl p-5 space-y-4 bg-card/60">
              <div className="flex items-center gap-3">
                <Skeleton className="h-12 w-12 rounded-full" />
                <div className="space-y-2 flex-1">
                  <Skeleton className="h-4 w-3/4" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
              </div>
              <Skeleton className="h-16 w-full rounded-xl" />
              <div className="flex justify-between pt-2">
                <Skeleton className="h-8 w-20 rounded-lg" />
                <Skeleton className="h-8 w-20 rounded-lg" />
              </div>
            </div>
          ))}
        </div>
      );
    }

    if (skeletonType === 'dashboard') {
      return (
        <div className="space-y-6 py-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((n) => (
              <Skeleton key={n} className="h-28 rounded-2xl" />
            ))}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <Skeleton className="h-80 rounded-2xl lg:col-span-2" />
            <Skeleton className="h-80 rounded-2xl" />
          </div>
        </div>
      );
    }

    if (skeletonType === 'form') {
      return (
        <div className="p-6 rounded-2xl border bg-card/60 space-y-6 my-2">
          <div className="space-y-2 pb-3 border-b">
            <Skeleton className="h-6 w-48" />
            <Skeleton className="h-4 w-72" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="space-y-2">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-10 w-full rounded-xl" />
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-3 pt-3 border-t">
            <Skeleton className="h-10 w-28 rounded-xl" />
          </div>
        </div>
      );
    }

    if (skeletonType === 'profile' || skeletonType === 'detail') {
      return (
        <div className="space-y-6 my-2">
          <div className="p-6 rounded-2xl border bg-card/60 flex items-center gap-6">
            <Skeleton className="h-20 w-20 rounded-full shrink-0" />
            <div className="space-y-2 flex-1">
              <Skeleton className="h-6 w-48" />
              <Skeleton className="h-4 w-36" />
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Skeleton className="h-48 rounded-2xl" />
            <Skeleton className="h-48 rounded-2xl" />
          </div>
        </div>
      );
    }

    // Default table skeleton
    return (
      <div className="border rounded-2xl p-4 space-y-4 my-2 bg-card/60">
        <div className="flex justify-between items-center pb-2 border-b border-border/60">
          <Skeleton className="h-8 w-48 rounded-lg" />
          <Skeleton className="h-8 w-32 rounded-lg" />
        </div>
        {[1, 2, 3, 4, 5].map((n) => (
          <Skeleton key={n} className="h-12 w-full rounded-xl" />
        ))}
      </div>
    );
  }

  if (isError) {
    return (
      <div className="flex flex-col items-center justify-center p-10 border border-destructive/20 bg-destructive/5 rounded-2xl text-center my-4 space-y-3">
        <div className="p-3 bg-destructive/10 rounded-full text-destructive">
          <AlertTriangle className="h-8 w-8" />
        </div>
        <h3 className="text-lg font-bold text-foreground">Failed to load data</h3>
        <p className="text-sm text-muted-foreground max-w-md">{displayErrorMessage}</p>

        {onRetry && (
          <Button onClick={onRetry} variant="outline" className="mt-2 gap-2">
            <RefreshCw className="h-4 w-4" />
            Retry Request
          </Button>
        )}
      </div>
    );
  }

  if (isEmpty) {
    return (
      <EmptyState
        icon={emptyIcon}
        title={emptyTitle}
        description={emptyMessage}
        actionLabel={typeof emptyAction === 'string' ? emptyAction : undefined}
        onAction={onRetry}
        className="my-4"
      />
    );
  }

  return <>{children}</>;
});

StateView.displayName = 'StateView';

/**
 * A compact "this did not load" notice, for pages that cannot wrap.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY BOTH SHAPES EXIST.
 *
 * `StateView` replaces its children with a failure panel, which is right when
 * one query feeds one block. It is the wrong shape for a page built from
 * several independent queries — a dashboard, a multi-tab screen — where
 * replacing everything because one card failed hides the parts that worked.
 *
 * Thirteen of nineteen feature pages reported no failure at all: every query
 * defaulted to `[]`, so a failed fetch rendered as an empty list. "No payroll
 * records", "No audit records", "No departments are visible to this account" —
 * each a claim about the data, made when the truth was that the request failed.
 *
 * One concept, two presentations, one file. Anything that needs to say "this
 * did not load" uses one of them rather than inventing a third.
 * ─────────────────────────────────────────────────────────────────────────
 */
export const DataLoadError: React.FC<{
  /** Renders nothing when false, so callers can pass `isError` straight in. */
  show?: boolean;
  /** What failed to load, in the user's words: "Payroll records", "Your team". */
  what: string;
  onRetry?: () => void;
  className?: string;
}> = ({ show = true, what, onRetry, className }) => {
  if (!show) return null;
  return (
    <div
      role="alert"
      className={cn(
        'flex items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-2.5',
        className
      )}
    >
      <span className="text-xs font-semibold text-destructive">
        {what} could not be loaded. What you see below is incomplete — this is not an empty result.
      </span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="shrink-0 rounded-lg border border-destructive/40 px-2.5 py-1 text-xs font-bold text-destructive"
        >
          Retry
        </button>
      )}
    </div>
  );
};

DataLoadError.displayName = 'DataLoadError';
