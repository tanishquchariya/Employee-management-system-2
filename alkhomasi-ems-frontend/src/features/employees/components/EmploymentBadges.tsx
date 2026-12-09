import React from 'react';
import { Badge } from '../../../components/ui/Badge';
import type { Employee, EmploymentStatus } from '../../../types/employee';

const STATUS_VARIANT: Record<EmploymentStatus, 'success' | 'info' | 'warning' | 'destructive'> = {
  Active: 'success',
  'On Leave': 'info',
  'Notice Period': 'warning',
  Separated: 'destructive',
};

export const EmploymentStatusBadge: React.FC<{ status?: EmploymentStatus | string | null; className?: string }> = ({ status, className }) => (
  <Badge variant={STATUS_VARIANT[status as EmploymentStatus] ?? 'outline'} className={className ?? 'text-[10px]'}>
    {status || 'Not set'}
  </Badge>
);

/** Allocation is derived from project assignments; a missing value reads "Not set", never a guess. */
export const AllocationBadge: React.FC<{ allocation?: Employee['allocationStatus']; className?: string }> = ({ allocation, className }) => (
  <Badge variant={allocation === 'Allocated' ? 'default' : allocation === 'Bench' ? 'secondary' : 'outline'} className={className ?? 'text-[10px]'}>
    {allocation ?? 'Allocation: Not set'}
  </Badge>
);

export const ProbationBadge: React.FC<{ employee: Pick<Employee, 'isProbation' | 'probationEndDate'>; className?: string }> = ({ employee, className }) =>
  employee.isProbation ? (
    <Badge variant="warning" className={className ?? 'text-[10px]'} title={`Probation ends: ${employee.probationEndDate || 'Not set'}`}>
      Probation
    </Badge>
  ) : null;

/** Status, probation and allocation side by side, as the list and profile show them. */
export const EmploymentBadges: React.FC<{ employee: Employee }> = ({ employee }) => (
  <div className="flex flex-wrap items-center gap-1">
    <EmploymentStatusBadge status={employee.status} />
    <ProbationBadge employee={employee} />
    {employee.status !== 'Separated' && <AllocationBadge allocation={employee.allocationStatus} />}
  </div>
);
