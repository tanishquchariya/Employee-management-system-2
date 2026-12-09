import React, { useState } from 'react';
import { Award } from 'lucide-react';
import { PromotionRecord } from '../../types/performance';
import { EmployeeOption } from '../shared/useEmployeeOptions';
import { Dialog } from '../../components/ui/Dialog';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';

interface PromotionModalProps {
  isOpen: boolean;
  onClose: () => void;
  employees: EmployeeOption[];
  onAdd: (record: Omit<PromotionRecord, 'id'>) => void;
  isSubmitting?: boolean;
}

export const PromotionModal: React.FC<PromotionModalProps> = ({
  isOpen,
  onClose,
  employees,
  onAdd,
  isSubmitting = false,
}) => {
  /*
   * ─────────────────────────────────────────────────────────────────────────
   * EVERY FIELD IN THIS FORM USED TO ARRIVE PRE-FILLED WITH A FABRICATED
   * PROMOTION, AND MOST OF IT REACHED THE DATABASE.
   *
   * The defaults were `newDesignation: 'Staff Engineer'`,
   * `previousGrade: 'L5 - Senior Level'`, `newGrade: 'L6 - Staff Level'`,
   * `effectiveDate: '2026-10-01'` and a justification paragraph reading
   * "Exceeded all quarterly KPIs, demonstrated tech leadership, and received
   * top rating in performance review."
   *
   * All five are declared paths on `promotionSchema`, and
   * `performance.service.createPromotion` spreads the payload straight through
   * them. So a user who opened this dialog, chose an employee and clicked
   * Approve filed that sentence as the justification OF RECORD, together with a
   * grade change and an effective date nobody had chosen.
   *
   * `approvedBy: 'Sophia Chen (VP Eng) & HR Board'` was the line that looked
   * worst and was in fact the least harmful: `performance.controller.js:229`
   * passes `req.user.name` and the service assigns `approvedBy` AFTER the
   * spread, so the client's value has always been discarded. It is removed
   * anyway — sending a claim the server happens to overwrite is one edit away
   * from sending a claim the server keeps.
   *
   * Nothing is defaulted now. An empty field is refused with a message rather
   * than filled in with something plausible.
   * ─────────────────────────────────────────────────────────────────────────
   */
  const [employeeId, setEmployeeId] = useState<string>('');
  const [newDesignation, setNewDesignation] = useState('');
  const [previousGrade, setPreviousGrade] = useState('');
  const [newGrade, setNewGrade] = useState('');
  const [effectiveDate, setEffectiveDate] = useState('');
  const [justification, setJustification] = useState('');
  const [error, setError] = useState('');

  // Fresh form on each open.
  const [wasOpen, setWasOpen] = useState(false);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setEmployeeId(''); setNewDesignation(''); setPreviousGrade(''); setNewGrade('');
      setEffectiveDate(''); setJustification(''); setError('');
    }
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const emp = employees.find((candidate) => candidate.id === employeeId);
    /*
     * `if (!emp) return;` was the whole of the previous validation, and it
     * failed in silence: the dialog stayed open with no explanation.
     */
    if (!emp) {
      setError('Select the employee being promoted.');
      return;
    }
    const missing = [
      !newDesignation.trim() && 'the new designation',
      !effectiveDate && 'an effective date',
      !justification.trim() && 'a justification',
    ].filter(Boolean);
    if (missing.length) {
      setError(`A promotion record needs ${missing.join(', ')}.`);
      return;
    }
    if (emp.designation === newDesignation.trim()) {
      /* The server refuses this too; saying so here costs a round trip less. */
      setError(`${emp.name} already holds the designation "${newDesignation.trim()}".`);
      return;
    }

    onAdd({
      employeeId: emp.id,
      employeeName: emp.name,
      hasPhoto: emp.hasPhoto,
      departmentName: emp.department?.name ?? '',
      previousDesignation: emp.designation ?? '',
      newDesignation: newDesignation.trim(),
      previousGrade: previousGrade.trim(),
      newGrade: newGrade.trim(),
      effectiveDate,
      justification: justification.trim(),
      /*
       * `approvedBy` is deliberately absent. The server records the
       * authenticated actor (`performance.controller.js:229`), which is the only
       * party who can honestly be said to have approved anything.
       */
    });
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title="Record promotion"
      description="Updates the employee’s designation from the effective date and adds it to their timeline. You are recorded as the approver."
      maxWidth="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4 py-2" noValidate>
        {error && (
          <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-xs font-semibold text-destructive">
            {error}
          </p>
        )}
        <div>
          <Select
              label="Employee"
            value={employeeId}
            onChange={(e) => setEmployeeId(e.target.value)}
            options={[
              { value: '', label: 'Select an employee…' },
              ...employees.map((e) => ({
                value: e.id,
                label: [e.designation, e.department?.name].filter(Boolean).length
                  ? `${e.name} (${[e.designation, e.department?.name].filter(Boolean).join(' - ')})`
                  : e.name,
              })),
            ]}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <Input
              label="New designation"
              value={newDesignation}
              onChange={(e) => setNewDesignation(e.target.value)}
              required
            />
          </div>

          <div>
            <Input
              label="Effective date"
              type="date"
              value={effectiveDate}
              onChange={(e) => setEffectiveDate(e.target.value)}
              required
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <Input
              label="Previous grade (optional)"
              value={previousGrade}
              onChange={(e) => setPreviousGrade(e.target.value)}
              placeholder="e.g. L4 - Mid Level"
            />
          </div>

          <div>
            <Input
              label="New grade (optional)"
              value={newGrade}
              onChange={(e) => setNewGrade(e.target.value)}
              placeholder="e.g. L5 - Senior Level"
            />
          </div>
        </div>

        <div>
          <label htmlFor="promotion-text-1" className="block text-xs font-semibold text-foreground/90 uppercase tracking-wider mb-1">Justification</label>
          <textarea
            id="promotion-text-1"
            value={justification}
            onChange={(e) => setJustification(e.target.value)}
            rows={3}
            className="w-full rounded-lg border border-input bg-background p-2.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
            placeholder="Document key performance review ratings, leadership impact, and board sign-off..."
            required
          />
        </div>

        <div className="flex justify-end gap-3 pt-3 border-t">
          <Button variant="outline" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" isLoading={isSubmitting} className="gap-1">
            <Award className="h-4 w-4" /> Approve Promotion
          </Button>
        </div>
      </form>
    </Dialog>
  );
};
