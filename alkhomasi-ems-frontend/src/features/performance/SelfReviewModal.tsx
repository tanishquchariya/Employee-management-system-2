import React, { useState } from 'react';
import { Check } from 'lucide-react';
import { PerformanceReview, SelfReviewInput } from '../../types/performance';
import { Dialog } from '../../components/ui/Dialog';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';

interface SelfReviewModalProps {
  review: PerformanceReview | null;
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (reviewId: string, data: SelfReviewInput) => void;
  isSubmitting?: boolean;
}

const textareaClass =
  'w-full rounded-lg border border-input bg-background p-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary';
const labelClass = 'block text-xs font-semibold text-foreground/90 uppercase tracking-wider mb-1';

export const SelfReviewModal: React.FC<SelfReviewModalProps> = ({
  review,
  isOpen,
  onClose,
  onSubmit,
  isSubmitting = false,
}) => {
  const [accomplishments, setAccomplishments] = useState('');
  const [challengesFaced, setChallengesFaced] = useState('');
  /*
   * No pre-filled rating: an employee who never touched the field would file a
   * self-assessment they did not choose. Submit refuses until one is entered.
   */
  const [selfRating, setSelfRating] = useState<number | ''>('');
  const [careerAspirations, setCareerAspirations] = useState('');
  const [error, setError] = useState('');
  const [prevReviewId, setPrevReviewId] = useState<string | null>(null);

  if (review && review.id !== prevReviewId) {
    setPrevReviewId(review.id);
    setError('');
    setAccomplishments(review.selfReview?.accomplishments ?? '');
    setChallengesFaced(review.selfReview?.challengesFaced ?? '');
    setSelfRating(review.selfReview?.selfRating ? review.selfReview.selfRating : '');
    setCareerAspirations(review.selfReview?.careerAspirations ?? '');
  }

  if (!review) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (accomplishments.trim().length < 10) {
      setError('Describe your accomplishments in at least 10 characters.');
      return;
    }
    if (selfRating === '' || selfRating < 1 || selfRating > 5) {
      setError('Give yourself a rating between 1.0 and 5.0.');
      return;
    }
    setError('');
    onSubmit(review.id, {
      accomplishments,
      challengesFaced,
      selfRating,
      careerAspirations,
    });
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title="Self-review"
      description={`${review.cycleName}. Once submitted it goes to your reviewer and can no longer be changed.`}
      maxWidth="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4 py-2" noValidate>
        {error && (
          <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-xs font-semibold text-destructive">{error}</p>
        )}
        <div className="p-3 border rounded-xl bg-muted/30 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2 text-xs">
          <div>
            <p className="font-extrabold text-foreground text-sm">{review.employeeName}</p>
            <p className="text-muted-foreground">{[review.designation, review.departmentName].filter(Boolean).join(' • ')}</p>
          </div>
          <div className="sm:text-right">
            <span className="text-[10px] uppercase font-bold text-muted-foreground">Reviewer</span>
            <p className="font-bold text-foreground">{review.reviewerName || 'Not recorded'}</p>
          </div>
        </div>

        <div>
          <label htmlFor="self-accomplishments" className={labelClass}>Key accomplishments</label>
          <textarea
            id="self-accomplishments"
            value={accomplishments}
            onChange={(e) => setAccomplishments(e.target.value)}
            rows={3}
            maxLength={4000}
            className={textareaClass}
            placeholder="Deliverables, milestones and their impact…"
            required
          />
        </div>

        <div>
          <label htmlFor="self-challenges" className={labelClass}>Challenges and learnings (optional)</label>
          <textarea
            id="self-challenges"
            value={challengesFaced}
            onChange={(e) => setChallengesFaced(e.target.value)}
            rows={3}
            maxLength={4000}
            className={textareaClass}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input
            label="Self rating (1.0 – 5.0)"
            type="number"
            inputMode="decimal"
            step="0.1"
            min={1}
            max={5}
            value={selfRating}
            onChange={(e) => setSelfRating(e.target.value === '' ? '' : Number(e.target.value))}
            required
          />
          <Input
            label="Career aspirations (optional)"
            value={careerAspirations}
            maxLength={4000}
            onChange={(e) => setCareerAspirations(e.target.value)}
          />
        </div>

        <div className="flex justify-end gap-3 pt-3 border-t">
          <Button variant="outline" type="button" onClick={onClose}>Cancel</Button>
          <Button type="submit" isLoading={isSubmitting} className="gap-1">
            <Check className="h-4 w-4" /> Submit self-review
          </Button>
        </div>
      </form>
    </Dialog>
  );
};
