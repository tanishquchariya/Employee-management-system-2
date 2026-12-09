import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { attendanceService } from '../../services/attendance.service';
import { queryKeys } from '../../lib/queryKeys';
import { Dialog } from '../../components/ui/Dialog';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Avatar } from '../../components/ui/Avatar';
import { useToast } from '../../context/ToastContext';
import { formatDate } from '../../lib/utils';
import { todayKey } from '../../config/locale';
import { formatClock, toTimeInputValue } from '../../utils/attendanceFormat';

/** The day a correction is asked for: an existing record, or just a date. */
export interface CorrectionTarget {
  date: string;
  employeeId?: string;
  employeeName?: string;
  hasPhoto?: boolean;
  checkIn?: string | null;
  checkOut?: string | null;
  /** True when the requester files for someone else (attendance managers only). */
  onBehalf?: boolean;
}

interface CorrectionRequestDialogProps {
  target: CorrectionTarget | null;
  onClose: () => void;
}

/**
 * Asks for corrected clock times for one day. The times start from what was
 * recorded (or empty) — never from an assumed office day — and the server
 * decides whose record it is: only an attendance manager can file for someone
 * else.
 */
export const CorrectionRequestDialog: React.FC<CorrectionRequestDialogProps> = ({ target, onClose }) => {
  if (!target) return null;
  // Keyed, so each opening starts from that day's recorded times.
  return <CorrectionForm key={`${target.employeeId ?? 'me'}|${target.date}`} target={target} onClose={onClose} />;
};

const CorrectionForm: React.FC<{ target: CorrectionTarget; onClose: () => void }> = ({ target, onClose }) => {
  const queryClient = useQueryClient();
  const { addToast } = useToast();
  const [date, setDate] = useState(target.date);
  const [checkIn, setCheckIn] = useState(() => toTimeInputValue(target.checkIn));
  const [checkOut, setCheckOut] = useState(() => toTimeInputValue(target.checkOut));
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const mutation = useMutation({
    meta: { suppressToast: true },
    mutationFn: () =>
      attendanceService.submitAttendanceCorrection({
        date,
        requestedCheckIn: checkIn,
        requestedCheckOut: checkOut,
        reason: reason.trim(),
        ...(target?.onBehalf && target.employeeId ? { employeeId: target.employeeId } : {}),
      }),
    onSuccess: () => {
      addToast(`Correction for ${formatDate(date)} sent for approval`, 'success');
      queryClient.invalidateQueries({ queryKey: queryKeys.attendance.all });
      onClose();
    },
    onError: (err: Error & { fieldErrors?: Record<string, string> }) => {
      if (err.fieldErrors) setErrors(err.fieldErrors);
      addToast(err.message || 'The correction request could not be sent', 'error');
    },
  });

  const submit = () => {
    const next: Record<string, string> = {};
    if (!date) next.date = 'Choose the day to correct.';
    else if (date > todayKey()) next.date = 'Corrections are for days that have already happened.';
    if (!checkIn) next.requestedCheckIn = 'Enter the actual check-in time.';
    if (!checkOut) next.requestedCheckOut = 'Enter the actual check-out time.';
    if (checkIn && checkOut && checkIn === checkOut) next.requestedCheckOut = 'Check-out must differ from check-in.';
    if (reason.trim().length < 5) next.reason = 'Explain the correction in at least 5 characters.';
    setErrors(next);
    if (Object.keys(next).length === 0) mutation.mutate();
  };


  return (
    <Dialog
      isOpen
      onClose={onClose}
      title="Request Attendance Correction"
      description="Corrected times go to an attendance manager for approval; the record changes only once approved."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} isLoading={mutation.isPending} disabled={mutation.isPending}>
            Submit Request
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {target.employeeName && (
          <div className="p-3 bg-muted/30 border rounded-lg flex items-center gap-3">
            <Avatar employeeId={target.employeeId} hasPhoto={target.hasPhoto} name={target.employeeName} size="md" />
            <div className="min-w-0">
              <p className="font-bold text-sm text-foreground truncate">{target.employeeName}</p>
              <p className="text-xs text-muted-foreground">
                Recorded: {target.checkIn ? formatClock(target.checkIn) : 'no check-in'} – {target.checkOut ? formatClock(target.checkOut) : 'no check-out'}
              </p>
            </div>
          </div>
        )}

        <Input
          label="Day to correct"
          type="date"
          max={todayKey()}
          value={date}
          onChange={(e) => setDate(e.target.value)}
          error={errors.date}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input
            label="Actual check-in"
            type="time"
            value={checkIn}
            onChange={(e) => setCheckIn(e.target.value)}
            error={errors.requestedCheckIn}
          />
          <Input
            label="Actual check-out"
            type="time"
            value={checkOut}
            onChange={(e) => setCheckOut(e.target.value)}
            error={errors.requestedCheckOut}
            helperText="Earlier than check-in means the shift ended after midnight."
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="correction-reason" className="block text-xs font-semibold text-foreground/90 uppercase tracking-wider">
            Reason
          </label>
          <textarea
            id="correction-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
            aria-invalid={Boolean(errors.reason)}
            aria-describedby={errors.reason ? 'correction-reason-error' : undefined}
            placeholder="For example: badge reader at the entrance was not working"
            rows={3}
            className="w-full p-2.5 rounded-md border border-input bg-background text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          {errors.reason && <p id="correction-reason-error" className="text-xs text-destructive font-medium">{errors.reason}</p>}
        </div>
      </div>
    </Dialog>
  );
};
