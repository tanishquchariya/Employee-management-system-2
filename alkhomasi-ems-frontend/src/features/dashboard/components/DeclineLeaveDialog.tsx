import React, { useState } from 'react';
import { Dialog } from '../../../components/ui/Dialog';
import { Button } from '../../../components/ui/Button';

interface DeclineLeaveDialogProps {
  /** The request being declined; the dialog is open while this is set. */
  request: { id: string; employee: string; dates?: string } | null;
  isSubmitting: boolean;
  onClose: () => void;
  onDecline: (id: string, reason: string) => void;
}

/**
 * Declining needs a reason: the server refuses a rejection without one, and
 * the employee is told why. The dashboard's Decline used to send none.
 */
export const DeclineLeaveDialog: React.FC<DeclineLeaveDialogProps> = ({ request, isSubmitting, onClose, onDecline }) => {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const fieldId = 'decline-leave-reason';

  const close = () => {
    setReason('');
    setError(null);
    onClose();
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!request || isSubmitting) return;
    const trimmed = reason.trim();
    if (trimmed.length < 5) {
      setError('Give a reason of at least 5 characters. The employee will see it.');
      return;
    }
    onDecline(request.id, trimmed);
    setReason('');
    setError(null);
  };

  return (
    <Dialog
      isOpen={request !== null}
      onClose={close}
      title="Decline leave request"
      description={request ? `${request.employee}${request.dates ? ` · ${request.dates}` : ''}` : undefined}
      maxWidth="md"
    >
      <form onSubmit={submit} className="space-y-3" noValidate>
        <label htmlFor={fieldId} className="text-xs font-bold text-foreground">
          Reason <span className="text-destructive" aria-hidden="true">*</span>
        </label>
        <textarea
          id={fieldId}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          maxLength={1000}
          required
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${fieldId}-error` : undefined}
          className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          placeholder="For example: the team is short-staffed that week"
        />
        {error && (
          <p id={`${fieldId}-error`} className="text-xs text-destructive" role="alert">{error}</p>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={close} disabled={isSubmitting}>Cancel</Button>
          <Button type="submit" variant="destructive" disabled={isSubmitting}>
            {isSubmitting ? 'Declining…' : 'Decline request'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
};
