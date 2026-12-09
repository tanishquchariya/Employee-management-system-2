import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { MessageSquare, Check, ThumbsUp, HeartHandshake } from 'lucide-react';
import { ContinuousFeedback } from '../../types/performance';
import { EmployeeOption } from '../shared/useEmployeeOptions';
import { Dialog } from '../../components/ui/Dialog';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';

interface FeedbackModalProps {
  isOpen: boolean;
  onClose: () => void;
  employees: EmployeeOption[];
  onAdd: (feedback: Pick<ContinuousFeedback, 'employeeId' | 'type' | 'message' | 'tags'>) => void;
  isSubmitting?: boolean;
}

export const FeedbackModal: React.FC<FeedbackModalProps> = ({
  isOpen,
  onClose,
  employees,
  onAdd,
  isSubmitting = false,
}) => {
  // The real author, not a hardcoded name. This submitted 'Sophia Chen'
  // as the reviewer on every review created through this dialog.
  const { currentUser } = useAuth();
  /*
   * This defaulted to `employees[0]?.id` — whoever the list happened to
   * return first. Submitting without touching the select filed the record
   * against that person, and nothing on screen said a choice had been made
   * for you. Empty, with an explicit prompt in the option list.
   */
  const [employeeId, setEmployeeId] = useState<string>('');
  const [type, setType] = useState<'Praise' | 'Constructive' | 'Peer Review'>('Praise');
  const [message, setMessage] = useState('');
  /*
   * These two tags were pre-written into the field, so any feedback
   * submitted without editing it was stored tagged "Technical Excellence,
   * Ownership" — an assessment the author never made.
   */
  const [tagInput, setTagInput] = useState('');
  const [error, setError] = useState('');

  // Fresh form on each open.
  const [wasOpen, setWasOpen] = useState(false);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) { setEmployeeId(''); setType('Praise'); setMessage(''); setTagInput(''); setError(''); }
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const recipient = employees.find((e) => e.id === employeeId);
    const tags = tagInput
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    const problem = !recipient ? 'Choose who the feedback is for.'
      : message.trim().length < 3 ? 'Write at least 3 characters of feedback.'
        : tags.length > 10 || tags.some((t) => t.length > 40) ? 'Use up to 10 tags of at most 40 characters each.' : '';
    setError(problem);
    if (problem || !recipient) return;

    // Author, role and date are the server's, from the session.
    onAdd({ employeeId: recipient.id, type, message: message.trim(), tags });
  };

  // Feedback about yourself belongs in the self-review; the server refuses it.
  const recipients = employees.filter((e) => e.id !== currentUser?.employeeId);

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title="Give feedback"
      description="Share real-time recognition or constructive suggestions directly with colleagues."
      maxWidth="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4 py-2" noValidate>
        {error && (
          <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-xs font-semibold text-destructive">{error}</p>
        )}
        <div>
          <Select
            label="Recipient"
            value={employeeId}
            onChange={(e) => setEmployeeId(e.target.value)}
            required
            options={[
              { value: '', label: 'Select a colleague…' },
              ...recipients.map((e) => ({
                value: e.id,
                label: [e.designation, e.department?.name].filter(Boolean).length
                  ? `${e.name} (${[e.designation, e.department?.name].filter(Boolean).join(' - ')})`
                  : e.name,
              })),
            ]}
          />
        </div>

        <div>
          <span className="block text-xs font-semibold text-foreground/90 uppercase tracking-wider mb-1" id="feedback-type-label">Type</span>
          <div className="grid grid-cols-3 gap-2" role="group" aria-labelledby="feedback-type-label">
            <button
              type="button"
              className={`p-2.5 rounded-lg border text-xs font-bold transition-all flex flex-col items-center gap-1 ${
                type === 'Praise'
                  ? 'bg-emerald-500/10 border-emerald-500 text-emerald-600 dark:text-emerald-400'
                  : 'bg-muted/30 hover:bg-muted text-muted-foreground'
              }`}
              aria-pressed={type === 'Praise'}
              onClick={() => setType('Praise')}
            >
              <ThumbsUp className="h-4 w-4" /> Praise & Kudos
            </button>
            <button
              type="button"
              className={`p-2.5 rounded-lg border text-xs font-bold transition-all flex flex-col items-center gap-1 ${
                type === 'Peer Review'
                  ? 'bg-primary/10 border-primary text-primary'
                  : 'bg-muted/30 hover:bg-muted text-muted-foreground'
              }`}
              aria-pressed={type === 'Peer Review'}
              onClick={() => setType('Peer Review')}
            >
              <HeartHandshake className="h-4 w-4" /> Peer Review
            </button>
            <button
              type="button"
              className={`p-2.5 rounded-lg border text-xs font-bold transition-all flex flex-col items-center gap-1 ${
                type === 'Constructive'
                  ? 'bg-amber-500/10 border-amber-500 text-amber-600 dark:text-amber-400'
                  : 'bg-muted/30 hover:bg-muted text-muted-foreground'
              }`}
              aria-pressed={type === 'Constructive'}
              onClick={() => setType('Constructive')}
            >
              <MessageSquare className="h-4 w-4" /> Constructive
            </button>
          </div>
        </div>

        <div>
          <label htmlFor="feedback-message" className="block text-xs font-semibold text-foreground/90 uppercase tracking-wider mb-1">Feedback</label>
          <textarea
            id="feedback-message"
            maxLength={2000}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={4}
            className="w-full rounded-lg border border-input bg-background p-2.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
            placeholder="Describe the specific situation, behavior, and impact observed..."
            required
          />
        </div>

        <div>

          <Input
            label="Tags (optional, comma separated)"
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            placeholder="e.g. Leadership, Collaboration, Problem Solving"
          />
        </div>

        <div className="flex justify-end gap-3 pt-3 border-t">
          <Button variant="outline" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" isLoading={isSubmitting} className="gap-1">
            <Check className="h-4 w-4" /> Send feedback
          </Button>
        </div>
      </form>
    </Dialog>
  );
};
