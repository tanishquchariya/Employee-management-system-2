import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Clock, Plus, Trash2, Play, Pause, Mail } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Dialog } from '../../components/ui/Dialog';
import { StateView } from '../../components/common/StateView';
import { Alert } from '../../components/ui/Alert';

import { useToast } from '../../context/ToastContext';
import { useConfirm } from '../../context/ConfirmContext';
import { queryKeys } from '../../lib/queryKeys';
import { ReportType } from '../../types/reports';
import {
  scheduledReportsService,
  WEEKDAYS,
  type CreateScheduledReportInput,
  type ScheduledReport,
  type ScheduleFormat,
  type ScheduleRunStatus,
} from './scheduledReports.service';
import { formatAppDateTime } from '../shared/formatters';

/** The server-provided next run; "—" when the server sent none. */
const formatNextRun = (value: string | undefined | null): string => {
  if (!value) return '—';
  const formatted = formatAppDateTime(value);
  return formatted === '—' ? value : formatted;
};

const RUN_STATUS_LABEL: Record<ScheduleRunStatus, string> = {
  Queued: 'Queued',
  Retrying: 'Retrying',
  Succeeded: 'Sent',
  Failed: 'Failed',
};

const RUN_STATUS_VARIANT: Record<ScheduleRunStatus, 'success' | 'secondary' | 'warning' | 'destructive'> = {
  Queued: 'secondary',
  Retrying: 'warning',
  Succeeded: 'success',
  Failed: 'destructive',
};

interface ScheduledReportsTabProps {
  userRole?: string;
  userName?: string;
}

export const ScheduledReportsTab: React.FC<ScheduledReportsTabProps> = ({
  userRole: _userRole,
  userName: _userName,
}) => {

  const { addToast } = useToast();
  const queryClient = useQueryClient();
  const confirm = useConfirm();

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [scheduleName, setScheduleName] = useState('');
  const [reportType, setReportType] = useState<ReportType>('attendance');
  const [frequency, setFrequency] = useState<'Daily' | 'Weekly' | 'Monthly' | 'Quarterly'>('Weekly');
  const [format, setFormat] = useState<ScheduleFormat>('XLSX');
  // '' = let the server pick today's weekday.
  const [dayOfWeek, setDayOfWeek] = useState<string>('');
  const [recipientInput, setRecipientInput] = useState('');
  /*
   * The recipient list opened holding hr@company.com — a real-looking
   * address nobody entered, on a form whose whole output is "send this
   * report to these people on a schedule". A schedule saved without
   * editing the list would have mailed reports there indefinitely.
   * `handleCreate` already refuses an empty list, so empty is safe.
   */
  const [recipients, setRecipients] = useState<string[]>([]);

  const { data: schedules = [], isLoading } = useQuery({
    queryKey: queryKeys.reports.scheduled(),
    queryFn: () => scheduledReportsService.list(),
  });

  // Creating or sending is offered only when the server says it can deliver.
  const statusQuery = useQuery({
    queryKey: queryKeys.reports.schedulerStatus(),
    queryFn: () => scheduledReportsService.status(),
  });
  const schedulerStatus = statusQuery.data;
  const canSchedule = schedulerStatus?.available === true;

  const createMutation = useMutation({
    mutationFn: (data: CreateScheduledReportInput) => scheduledReportsService.create(data),
    onSuccess: (created) => {
      addToast({
        title: 'Schedule Created',
        message: `"${created.name}" will be emailed ${created.frequency.toLowerCase()} as ${created.format}.`,
        type: 'success',
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.reports.all });
      setIsModalOpen(false);
      resetForm();
    },
    onError: (err: Error) => {
      addToast({ title: 'Schedule not created', message: err.message, type: 'error' });
    },
  });

  const toggleMutation = useMutation({
    mutationFn: (id: string) => scheduledReportsService.toggle(id),
    onMutate: async (id: string) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.reports.all });
      const previous = queryClient.getQueryData<ScheduledReport[]>(queryKeys.reports.scheduled());
      if (previous) {
        queryClient.setQueryData<ScheduledReport[]>(
          queryKeys.reports.scheduled(),
          previous.map((s) => (s.id === id ? { ...s, isActive: !s.isActive } : s))
        );
      }
      return { previous };
    },
    onError: (err: Error, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(queryKeys.reports.scheduled(), context.previous);
      }
      addToast({ title: 'Schedule not changed', message: err.message, type: 'error' });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.reports.all });
    },
    onSuccess: (updated) => {
      addToast({
        title: 'Schedule Status Updated',
        message: `Schedule ${updated.isActive ? 'resumed' : 'paused'}.`,
        type: 'info',
      });
    },
  });

  const triggerMutation = useMutation({
    mutationFn: (id: string) => scheduledReportsService.runNow(id),
    onSuccess: (updated) => {
      // Queued, not sent: the worker emails it and records the outcome.
      addToast({
        title: 'Send queued',
        message: updated
          ? `"${updated.name}" is queued for emailing. Its status below updates once it has been sent.`
          : 'The report is queued for emailing.',
        type: 'info',
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.reports.all });
    },
    onError: (err: Error) => {
      addToast({ title: 'Report not queued', message: err.message, type: 'error' });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => scheduledReportsService.remove(id),
    onSuccess: () => {
      addToast({ title: 'Schedule Removed', message: 'Automated report schedule deleted.', type: 'info' });
      queryClient.invalidateQueries({ queryKey: queryKeys.reports.all });
    },
    onError: (err: Error) => addToast({ title: 'Schedule not deleted', message: err.message, type: 'error' }),
  });

  const resetForm = () => {
    setScheduleName('');
    setReportType('attendance');
    setFrequency('Weekly');
    setFormat('XLSX');
    setDayOfWeek('');
    setRecipients([]);
    setRecipientInput('');
  };

  const handleAddRecipient = () => {
    if (recipientInput && recipientInput.includes('@') && !recipients.includes(recipientInput)) {
      setRecipients([...recipients, recipientInput.trim()]);
      setRecipientInput('');
    }
  };

  const handleRemoveRecipient = (email: string) => {
    setRecipients(recipients.filter((e) => e !== email));
  };

  const handleCreateSchedule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!scheduleName.trim()) {
      addToast({ title: 'Validation Error', message: 'Schedule title is required.', type: 'error' });
      return;
    }
    if (recipients.length === 0) {
      addToast({ title: 'Validation Error', message: 'At least one recipient email is required.', type: 'error' });
      return;
    }

    // No client-side nextRun: the server computes nextRunAt from the frequency.
    createMutation.mutate({
      name: scheduleName.trim(),
      reportType,
      frequency,
      format,
      recipients,
      dayOfWeek: frequency === 'Weekly' ? dayOfWeek : undefined,
    });
  };

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4 border-b pb-4">
        <div>
          <h2 className="text-xl font-black text-foreground flex items-center gap-2">
            <Clock className="h-5 w-5 text-primary" />
            Automated Scheduled Reports
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Recurring reports emailed as Excel (XLSX) or CSV attachments, generated with the schedule owner&apos;s access.
          </p>
        </div>

        {canSchedule && (
          <Button onClick={() => setIsModalOpen(true)} className="gap-2 text-xs shrink-0">
            <Plus className="h-4 w-4" /> Create Automated Schedule
          </Button>
        )}
      </div>

      {statusQuery.isError && (
        <Alert
          type="error"
          title="Scheduling status unavailable"
          message={`Whether this server can send scheduled reports could not be checked: ${(statusQuery.error as Error).message}`}
        />
      )}
      {schedulerStatus && !schedulerStatus.available && (
        <Alert
          type="warning"
          title="Scheduled reports cannot be sent on this server"
          message={`New schedules cannot be created until this is resolved by an administrator. ${schedulerStatus.reasons.join(' ')}`}
        />
      )}
      {schedulerStatus?.available && schedulerStatus.warnings.length > 0 && (
        <Alert type="warning" title="Report worker not running" message={schedulerStatus.warnings.join(' ')} />
      )}

      {/* Schedules List wrapped in StateView */}
      <StateView
        isLoading={isLoading}
        isEmpty={schedules.length === 0}
        skeletonType="cards"
        emptyTitle="No Report Schedules Found"
        emptyMessage={canSchedule
          ? 'Set up weekly or monthly automated report distribution to email recipients.'
          : 'No schedules exist, and new ones cannot be created on this server yet.'}
        emptyIcon={<Clock className="h-10 w-10 text-muted-foreground opacity-40" />}
        emptyAction={canSchedule ? (
          <Button onClick={() => setIsModalOpen(true)} variant="outline" size="sm" className="mt-4 gap-2 text-xs">
            <Plus className="h-4 w-4" /> Configure Schedule Now
          </Button>
        ) : undefined}
      >
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {schedules.map((sched) => (
            <Card key={sched.id} className="border shadow-2xs hover:border-primary/40 transition-all flex flex-col justify-between">
              <CardHeader className="p-4 pb-2">
                <div className="flex items-start justify-between gap-2">
                  <Badge
                    variant={sched.isActive ? 'success' : 'secondary'}
                    className="uppercase text-[10px] font-black"
                  >
                    {sched.isActive ? 'Active' : 'Paused'}
                  </Badge>

                  <div className="flex items-center gap-1.5">
                    <Badge variant="outline" className="text-[10px] font-bold">
                      {sched.frequency}
                    </Badge>
                    <Badge variant="outline" className="text-[10px] font-mono uppercase bg-muted">
                      {sched.format}
                    </Badge>
                  </div>
                </div>

                <CardTitle className="text-sm font-extrabold text-foreground mt-2">{sched.name}</CardTitle>
                <CardDescription className="text-xs font-semibold text-primary uppercase">
                  Module: {sched.reportType}
                </CardDescription>
              </CardHeader>

              <CardContent className="p-4 pt-2 space-y-3">
                <div className="bg-muted/50 p-2.5 rounded-lg text-[11px] space-y-1.5 border">
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Mail className="h-3.5 w-3.5 text-primary shrink-0" />
                    <span className="truncate">
                      Recipients: <strong className="text-foreground">{sched.recipients.join(', ') || '—'}</strong>
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-muted-foreground pt-1 border-t">
                    <span>Last Run: <strong className="text-foreground">{sched.lastRunAt ? formatNextRun(sched.lastRunAt) : 'Never'}</strong></span>
                    <span>Next: <strong className="text-emerald-600 dark:text-emerald-400">{sched.isActive ? formatNextRun(sched.nextRunAt) : '—'}</strong></span>
                  </div>
                  {sched.lastRunStatus && (
                    <div className="flex items-center gap-2 pt-1 border-t">
                      <span className="text-muted-foreground">Last delivery:</span>
                      <Badge variant={RUN_STATUS_VARIANT[sched.lastRunStatus] ?? 'secondary'} className="text-[10px] font-bold">
                        {RUN_STATUS_LABEL[sched.lastRunStatus] ?? sched.lastRunStatus}
                      </Badge>
                    </div>
                  )}
                  {sched.lastError && (sched.lastRunStatus === 'Failed' || sched.lastRunStatus === 'Retrying') && (
                    <p className="text-rose-700 dark:text-rose-300 leading-snug" role="status">
                      {sched.lastError}
                    </p>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 pt-1 border-t">
                  <div className="flex items-center gap-1">
                    <Button
                      onClick={() => toggleMutation.mutate(sched.id)}
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs gap-1"
                    >
                      {sched.isActive ? (
                        <>
                          <Pause className="h-3.5 w-3.5 text-amber-500" /> Pause
                        </>
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5 text-emerald-500" /> Resume
                        </>
                      )}
                    </Button>

                    <Button aria-label="Delete schedule"
                      onClick={async () => {
                        const ok = await confirm({
                          title: 'Delete this schedule?',
                          message: `"${sched.name}" will stop being sent to its ${sched.recipients?.length ?? 0} recipient(s).`,
                          confirmText: 'Delete schedule',
                          variant: 'danger',
                        });
                        if (ok) deleteMutation.mutate(sched.id);
                      }}
                      variant="ghost"
                      size="sm"
                      className="h-8 text-rose-600 dark:text-rose-400 hover:text-rose-700 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 p-2"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>

                  {canSchedule && (
                    <Button
                      onClick={() => triggerMutation.mutate(sched.id)}
                      isLoading={triggerMutation.isPending && triggerMutation.variables === sched.id}
                      size="sm"
                      className="gap-1.5 text-xs h-8 bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      <Mail className="h-3.5 w-3.5" /> Send Now
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </StateView>

      {/* Schedule Creation Modal */}
      <Dialog
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title="Configure Automated Report Schedule"
        maxWidth="md"
      >
        <form onSubmit={handleCreateSchedule} className="space-y-4 pt-2">
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-foreground">Schedule Title *</label>
            <Input
              value={scheduleName}
              onChange={(e) => setScheduleName(e.target.value)}
              placeholder="e.g. Weekly Executive Attendance Brief"
              className="text-xs"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-foreground">Report Domain</label>
              <Select
                value={reportType}
                onChange={(e) => setReportType(e.target.value as ReportType)}
                options={[
                  { value: 'attendance', label: 'Attendance' },
                  { value: 'payroll', label: 'Payroll' },
                  { value: 'leave', label: 'Leave' },
                  { value: 'employee', label: 'Workforce' },
                  { value: 'department', label: 'Departments' },
                  { value: 'performance', label: 'Performance' },
                ]}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-foreground">Frequency</label>
              <Select
                value={frequency}
                onChange={(e) => setFrequency(e.target.value as typeof frequency)}
                options={[
                  { value: 'Daily', label: 'Daily' },
                  { value: 'Weekly', label: 'Weekly' },
                  { value: 'Monthly', label: 'Monthly' },
                  { value: 'Quarterly', label: 'Quarterly' },
                ]}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-foreground">Output Format</label>
            <Select
              value={format}
              onChange={(e) => setFormat(e.target.value as ScheduleFormat)}
              options={[
                { value: 'XLSX', label: 'Excel Spreadsheet (.xlsx)' },
                { value: 'CSV', label: 'Raw CSV Data Export' },
              ]}
            />
          </div>

          {frequency === 'Weekly' && (
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-foreground">Day of Week</label>
              <Select
                value={dayOfWeek}
                onChange={(e) => setDayOfWeek(e.target.value)}
                options={[
                  { value: '', label: "Same weekday as today" },
                  ...WEEKDAYS.map((d) => ({ value: d, label: d })),
                ]}
              />
            </div>
          )}

          <div className="space-y-2">
            <label className="text-xs font-bold text-foreground">Recipient Email Addresses</label>
            <div className="flex gap-2">
              <Input
                type="email"
                value={recipientInput}
                onChange={(e) => setRecipientInput(e.target.value)}
                placeholder="manager@company.com"
                className="text-xs h-8"
              />
              <Button type="button" onClick={handleAddRecipient} variant="secondary" size="sm" className="h-8 text-xs shrink-0">
                Add
              </Button>
            </div>

            <div className="flex flex-wrap gap-1.5 pt-1">
              {recipients.map((email) => (
                <Badge key={email} variant="outline" className="gap-1 text-[11px] py-0.5">
                  {email}
                  <button aria-label={`Remove ${email}`}
                    type="button"
                    onClick={() => handleRemoveRecipient(email)}
                    className="ml-1 text-muted-foreground hover:text-foreground"
                  >
                    ×
                  </button>
                </Badge>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t mt-4">
            <Button type="button" variant="outline" onClick={() => setIsModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={createMutation.isPending} className="gap-2">
              Create Schedule
            </Button>
          </div>
        </form>
      </Dialog>

    </div>
  );
};
