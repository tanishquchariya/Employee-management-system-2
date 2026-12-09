import React from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';

import { Dialog } from '../../components/ui/Dialog';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Button } from '../../components/ui/Button';
import type { EmployeeOption } from '../shared/useEmployeeOptions';
import type { AppraisalCycle, PerformanceReview, ReviewInput, ReviewStatus } from '../../types/performance';

/** The stages a reviewer can put a review in; Completed is final. */
export const REVIEW_STAGES: { value: ReviewStatus; label: string }[] = [
  { value: 'Self Review Pending', label: 'Awaiting the employee’s self-review' },
  { value: 'In Progress', label: 'In progress (draft assessment)' },
  { value: 'Pending Review', label: 'Pending manager review' },
  { value: 'Completed', label: 'Completed — final, cannot be edited afterwards' },
];

const reviewSchema = z.object({
  employeeId: z.string().min(1, 'Select the employee being reviewed.'),
  cycleName: z.string().min(1, 'Select the appraisal cycle.'),
  status: z.enum(['Self Review Pending', 'In Progress', 'Pending Review', 'Completed']),
  rating: z.string().refine((v) => v === '' || (Number(v) >= 1 && Number(v) <= 5), 'Rating must be between 1.0 and 5.0.'),
  strength: z.string().max(300, 'Keep this under 300 characters.'),
  improvement: z.string().max(300, 'Keep this under 300 characters.'),
  managerComments: z.string().max(4000, 'Keep comments under 4,000 characters.'),
  nextReviewDate: z.string(),
  promotionRecommended: z.boolean(),
}).refine((d) => d.status !== 'Completed' || d.rating !== '', {
  message: 'A completed review needs an overall rating.',
  path: ['rating'],
});

type ReviewForm = z.infer<typeof reviewSchema>;

interface ReviewDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /** Absent to create; the review being edited otherwise. */
  review?: PerformanceReview | null;
  onSubmit: (data: ReviewInput) => Promise<void>;
  isLoading?: boolean;
  employees: EmployeeOption[];
  cycles: AppraisalCycle[];
}

const blank = (): ReviewForm => ({
  employeeId: '', cycleName: '', status: 'Self Review Pending', rating: '', strength: '', improvement: '',
  managerComments: '', nextReviewDate: '', promotionRecommended: false,
});

const fromReview = (r: PerformanceReview): ReviewForm => ({
  employeeId: r.employeeId,
  cycleName: r.cycleName,
  status: (r.status === 'Scheduled' ? 'Self Review Pending' : r.status) as ReviewForm['status'],
  rating: r.rating > 0 ? String(r.rating) : '',
  strength: r.strengths?.[0] ?? '',
  improvement: r.areasOfImprovement?.[0] ?? '',
  managerComments: r.managerComments ?? '',
  nextReviewDate: r.nextReviewDate ?? '',
  promotionRecommended: Boolean(r.promotionRecommended),
});

/** Creates a review, or edits one that is not yet completed. The reviewer is the signed-in user. */
export const AddReviewDialog: React.FC<ReviewDialogProps> = ({
  isOpen, onClose, review, onSubmit, isLoading, employees, cycles,
}) => {
  const editing = Boolean(review);
  const { register, handleSubmit, formState: { errors }, reset, control } = useForm<ReviewForm>({
    resolver: zodResolver(reviewSchema),
    defaultValues: blank(),
  });

  // Reset only on the closed -> open transition, so typing is never wiped.
  const wasOpenRef = React.useRef(false);
  React.useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (justOpened) reset(review ? fromReview(review) : blank());
  }, [isOpen, reset, review]);

  // Closed and archived cycles take no reviews (the server refuses them too).
  const openCycles = cycles.filter((c) => c.status === 'Active' || c.status === 'Draft');
  /* useWatch, not watch(): the React Compiler cannot memoise a component that
   * calls watch(), and skips it entirely. useWatch is the hook form of the same
   * subscription. */
  const status = useWatch({ control, name: 'status' });

  const submit = async (data: ReviewForm) => {
    const payload: ReviewInput = {
      employeeId: data.employeeId,
      cycleName: data.cycleName,
      status: data.status,
      strengths: data.strength.trim() ? [data.strength.trim()] : [],
      areasOfImprovement: data.improvement.trim() ? [data.improvement.trim()] : [],
      managerComments: data.managerComments.trim(),
      promotionRecommended: data.promotionRecommended,
      ...(data.rating !== '' ? { rating: Number(data.rating) } : {}),
      ...(data.nextReviewDate ? { nextReviewDate: data.nextReviewDate } : {}),
    };
    try {
      await onSubmit(payload);
    } catch {
      // The refusal is already shown as a toast; the form stays open with the input intact.
    }
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={editing ? `Edit review — ${review?.employeeName}` : 'Conduct performance appraisal'}
      description={editing
        ? `${review?.cycleName}. You are recorded as the reviewer of every change.`
        : 'You are recorded as the reviewer. Choose whether the employee self-reviews first or the review is final now.'}
      maxWidth="lg"
    >
      <form onSubmit={handleSubmit(submit)} className="space-y-4 py-2" noValidate>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Select
            label="Employee"
            placeholder="Select employee…"
            disabled={editing}
            options={editing && review
              ? [{ value: review.employeeId, label: review.employeeName }]
              : employees.map((e) => ({ value: e.id, label: e.designation ? `${e.name} (${e.designation})` : e.name }))}
            {...register('employeeId')}
            error={errors.employeeId?.message}
          />
          <Select
            label="Appraisal cycle"
            placeholder={openCycles.length ? 'Select cycle…' : 'No open cycle — launch one first'}
            disabled={editing}
            options={editing && review
              ? [{ value: review.cycleName, label: review.cycleName }]
              : openCycles.map((c) => ({ value: c.name, label: c.status === 'Draft' ? `${c.name} (draft)` : c.name }))}
            {...register('cycleName')}
            error={errors.cycleName?.message}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Select label="Stage" options={REVIEW_STAGES} {...register('status')} error={errors.status?.message} />
          <Input
            label={status === 'Completed' ? 'Overall rating (1.0 – 5.0)' : 'Overall rating (optional, 1.0 – 5.0)'}
            type="number"
            inputMode="decimal"
            step="0.1"
            min="1"
            max="5"
            {...register('rating')}
            error={errors.rating?.message}
            helperText="Derived from weighted KPIs instead when the review carries a KPI scorecard."
          />
        </div>

        <Input label="Key strength (optional)" {...register('strength')} error={errors.strength?.message} />
        <Input label="Area to develop (optional)" {...register('improvement')} error={errors.improvement?.message} />

        <div>
          <label htmlFor="review-manager-comments" className="block text-xs font-semibold text-foreground/90 uppercase tracking-wider mb-1">
            Manager comments (optional)
          </label>
          <textarea
            id="review-manager-comments"
            rows={3}
            {...register('managerComments')}
            className="w-full rounded-lg border border-input bg-background p-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
          />
          {errors.managerComments && <p role="alert" className="text-xs text-destructive mt-1">{errors.managerComments.message}</p>}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
          <Input label="Next review date (optional)" type="date" {...register('nextReviewDate')} />
          <label className="flex items-center gap-2 text-sm text-foreground pb-2">
            <input type="checkbox" className="h-4 w-4 accent-primary" {...register('promotionRecommended')} />
            Recommend for promotion
          </label>
        </div>

        {status === 'Completed' && (
          <p className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
            A completed review is part of the permanent record: it cannot be edited, deleted or self-reviewed afterwards.
          </p>
        )}

        <div className="flex items-center justify-end gap-3 pt-4 border-t">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" isLoading={isLoading} disabled={!editing && openCycles.length === 0}>
            {editing ? 'Save review' : 'Create review'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
};
