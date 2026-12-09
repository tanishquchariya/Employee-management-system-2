import React from 'react';
import type { Employee } from '../../../types/employee';
import { formatDate } from '../../../lib/utils';
import { EmploymentStatusBadge, ProbationBadge, AllocationBadge } from './EmploymentBadges';

const date = (value?: string | null) => (value ? formatDate(value) : 'Not set');

const Field: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div className="p-3 rounded-xl border bg-card space-y-1">
    <span className="text-[10px] uppercase font-bold text-muted-foreground block">{label}</span>
    <span className="text-xs font-extrabold text-foreground">{value}</span>
  </div>
);

/** Employment status, probation, allocation and notice/separation details. Missing values read "Not set". */
export const EmploymentDetails: React.FC<{ employee: Employee }> = ({ employee }) => {
  const leaving = employee.status === 'Notice Period' || employee.status === 'Separated';
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <EmploymentStatusBadge status={employee.status} />
        <ProbationBadge employee={employee} />
        {employee.status !== 'Separated' && <AllocationBadge allocation={employee.allocationStatus} />}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Field label="Probation" value={employee.isProbation ? 'On probation' : 'No'} />
        <Field label="Probation End Date" value={date(employee.probationEndDate)} />
        <Field label="Confirmation Date" value={date(employee.confirmationDate)} />
        <Field
          label="Project Allocation (from assignments)"
          value={employee.status === 'Separated' ? 'Not applicable' : employee.allocationStatus ?? 'Not set'}
        />
        <Field
          label="Notice Period"
          value={employee.noticePeriodDays == null ? 'Organisation default' : `${employee.noticePeriodDays} days`}
        />
        {leaving && <Field label="Resignation Date" value={date(employee.resignationDate)} />}
        {leaving && (
          <Field
            label={employee.status === 'Notice Period' ? 'Expected Last Working Day' : 'Last Working Day'}
            value={date(employee.exitDate)}
          />
        )}
        {employee.status === 'Separated' && <Field label="Separation Reason" value={employee.separationReason ?? 'Not set'} />}
      </div>
    </div>
  );
};
