import React, { useState } from 'react';
import { Dialog } from '../../../components/ui/Dialog';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import type { FnfLineInput } from '../../../repositories/fnf.repository';
import { todayKey } from '../../../config/locale';

const textareaClass = 'w-full min-h-[80px] rounded-xl border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40';

interface ReasonDialogProps {
  isOpen: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  /** False for an optional note (submit, approve). */
  required?: boolean;
  destructive?: boolean;
  onClose: () => void;
  onConfirm: (text: string) => Promise<unknown>;
}

/** A confirm step that records a reason (who and when are recorded by the server). */
export const ReasonDialog: React.FC<ReasonDialogProps> = ({
  isOpen, title, description, confirmLabel, required = true, destructive = false, onClose, onConfirm,
}) => {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const tooShort = required && text.trim().length < 3;
  const submit = async () => {
    setBusy(true);
    try { await onConfirm(text.trim()); setText(''); onClose(); } catch { /* the caller reports the error */ } finally { setBusy(false); }
  };
  return (
    <Dialog isOpen={isOpen} onClose={onClose} title={title} description={description} maxWidth="md">
      <div className="space-y-3">
        <label className="block text-xs font-semibold uppercase tracking-wider" htmlFor="fnf-reason">
          {required ? 'Reason (required)' : 'Note (optional)'}
        </label>
        <textarea id="fnf-reason" className={textareaClass} value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} />
        {required && tooShort && <p className="text-[11px] text-muted-foreground">Give a reason of at least 3 characters.</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>Back</Button>
          <Button size="sm" variant={destructive ? 'destructive' : 'default'} disabled={tooShort} isLoading={busy} onClick={submit}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Dialog>
  );
};

const EARNING_TYPES = [
  { value: 'reimbursement', label: 'Reimbursement (not taxed)' },
  { value: 'bonus', label: 'Bonus' },
  { value: 'incentive', label: 'Incentive' },
  { value: 'other', label: 'Other earning' },
];
const RECOVERY_TYPES = [
  { value: 'advance', label: 'Salary advance' },
  { value: 'loan', label: 'Loan' },
  { value: 'asset', label: 'Unreturned asset' },
  { value: 'other', label: 'Other recovery' },
];

interface AddLineDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (line: FnfLineInput) => Promise<unknown>;
}

/** HR-entered earning or recovery. Nothing is pre-filled: every value is typed. */
export const AddLineDialog: React.FC<AddLineDialogProps> = ({ isOpen, onClose, onConfirm }) => {
  const [kind, setKind] = useState<'earning' | 'recovery'>('earning');
  const [type, setType] = useState('');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const value = Number(amount);
  const valid = type !== '' && amount !== '' && Number.isFinite(value) && value > 0 && description.trim().length >= 3;
  const reset = () => { setType(''); setAmount(''); setDescription(''); setReference(''); };
  const submit = async () => {
    setBusy(true);
    try {
      await onConfirm({ kind, type, amount: value, description: description.trim(), reference: reference.trim() } as FnfLineInput);
      reset();
      onClose();
    } catch { /* reported by the caller */ } finally { setBusy(false); }
  };
  return (
    <Dialog isOpen={isOpen} onClose={onClose} title="Add a settlement line" description="Recorded with your name; the statement is recomputed." maxWidth="md">
      <div className="space-y-3">
        <Select label="Kind" value={kind} onChange={(e) => { setKind(e.target.value as 'earning' | 'recovery'); setType(''); }}
          options={[{ value: 'earning', label: 'Earning (paid to the employee)' }, { value: 'recovery', label: 'Recovery (deducted)' }]} />
        <Select label="Type" value={type} placeholder="Choose a type" onChange={(e) => setType(e.target.value)}
          options={kind === 'earning' ? EARNING_TYPES : RECOVERY_TYPES} />
        <Input label="Amount (₹)" type="number" min={0.01} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <Input label="Description" value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} />
        <Input label="Reference (optional)" value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)}
          helperText="Claim, loan or asset tag number." />
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>Back</Button>
          <Button size="sm" disabled={!valid} isLoading={busy} onClick={submit}>Add line</Button>
        </div>
      </div>
    </Dialog>
  );
};

interface MarkPaidDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (paymentDate: string, paymentReference: string) => Promise<unknown>;
}

/** Payment date and reference are both required; the date starts empty rather than assumed. */
export const MarkPaidDialog: React.FC<MarkPaidDialogProps> = ({ isOpen, onClose, onConfirm }) => {
  const [date, setDate] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= todayKey() && reference.trim().length >= 2;
  const submit = async () => {
    setBusy(true);
    try { await onConfirm(date, reference.trim()); setDate(''); setReference(''); onClose(); } catch { /* reported by the caller */ } finally { setBusy(false); }
  };
  return (
    <Dialog isOpen={isOpen} onClose={onClose} title="Mark settlement paid" description="Record when and how the net amount was paid or recovered." maxWidth="md">
      <div className="space-y-3">
        <Input label="Payment date" type="date" max={todayKey()} value={date} onChange={(e) => setDate(e.target.value)}
          error={date > todayKey() ? 'The payment date cannot be in the future.' : undefined} />
        <Input label="Payment reference" value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)}
          helperText="UTR, cheque or voucher number." />
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>Back</Button>
          <Button size="sm" disabled={!valid} isLoading={busy} onClick={submit}>Mark paid</Button>
        </div>
      </div>
    </Dialog>
  );
};
