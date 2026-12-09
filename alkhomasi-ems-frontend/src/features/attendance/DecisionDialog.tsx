import React, { useState } from 'react';
import { Dialog } from '../../components/ui/Dialog';
import { Button } from '../../components/ui/Button';

interface DecisionDialogProps {
  /** What is being decided, e.g. "David Kim's overtime claim for 21/10/2026 (2 h)". */
  subject: string | null;
  decision: 'Approved' | 'Rejected';
  /** Rejections need a reason; approvals take an optional note. */
  onConfirm: (comment: string) => void;
  onClose: () => void;
  isLoading?: boolean;
  /** One line on what approval changes, shown above the note. */
  effect?: string;
}

/** Confirms an approve/reject on an attendance request, with the reviewer's note. */
export const DecisionDialog: React.FC<DecisionDialogProps> = (props) => {
  if (!props.subject) return null;
  // Keyed, so each request starts with an empty note.
  return <DecisionForm key={`${props.subject}|${props.decision}`} {...props} subject={props.subject} />;
};

const DecisionForm: React.FC<DecisionDialogProps & { subject: string }> = ({ subject, decision, onConfirm, onClose, isLoading, effect }) => {
  const [comment, setComment] = useState('');
  const [error, setError] = useState('');
  const rejecting = decision === 'Rejected';

  const confirm = () => {
    if (rejecting && comment.trim().length < 3) {
      setError('Give the reason for rejecting, so the employee knows what to fix.');
      return;
    }
    onConfirm(comment.trim());
  };

  return (
    <Dialog
      isOpen={Boolean(subject)}
      onClose={onClose}
      title={rejecting ? 'Reject request' : 'Approve request'}
      description={subject}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant={rejecting ? 'destructive' : 'primary'}
            className={rejecting ? undefined : 'bg-emerald-600 hover:bg-emerald-700 text-white'}
            onClick={confirm}
            isLoading={isLoading}
            disabled={isLoading}
          >
            {rejecting ? 'Reject' : 'Approve'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {effect && <p className="text-xs text-muted-foreground">{effect}</p>}
        <label htmlFor="decision-comment" className="block text-xs font-semibold text-foreground/90 uppercase tracking-wider">
          {rejecting ? 'Reason for rejecting' : 'Note (optional)'}
        </label>
        <textarea
          id="decision-comment"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          maxLength={500}
          rows={3}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? 'decision-comment-error' : undefined}
          className="w-full p-2.5 rounded-md border border-input bg-background text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        {error && <p id="decision-comment-error" className="text-xs text-destructive font-medium">{error}</p>}
      </div>
    </Dialog>
  );
};
