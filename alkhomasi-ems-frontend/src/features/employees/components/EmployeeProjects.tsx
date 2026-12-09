import React from 'react';
import { Link } from 'react-router-dom';
import { FolderKanban } from 'lucide-react';
import { Badge } from '../../../components/ui/Badge';
import { useAuth } from '../../../context/AuthContext';
import { PERMISSIONS } from '../../../config/permissions';
import { formatDate } from '../../../lib/utils';
import { useEmployeeProjects } from '../../projects/useProjectsData';
import type { Employee } from '../../../types/employee';
import { AllocationBadge } from './EmploymentBadges';

const CAN_SEE = [
  PERMISSIONS.PROJECTS_VIEW, PERMISSIONS.PROJECTS_VIEW_OWN, PERMISSIONS.PROJECTS_VIEW_DEPT,
  PERMISSIONS.PROJECTS_MANAGE, PERMISSIONS.PROJECTS_MANAGE_ALL, PERMISSIONS.EMPLOYEES_VIEW_FULL,
];

/**
 * Current and upcoming project assignments, and the allocation they derive.
 * Allocation is never edited here: it follows the assignments.
 */
export const EmployeeProjects: React.FC<{ employee: Pick<Employee, 'id' | 'status' | 'allocationStatus'> }> = ({ employee }) => {
  const { hasAnyPermission } = useAuth();
  const allowed = hasAnyPermission(CAN_SEE);
  const rows = useEmployeeProjects(employee.id, allowed);
  return (
    <div className="p-3 rounded-xl border bg-card space-y-2" data-testid="employee-projects">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] uppercase font-bold text-muted-foreground flex items-center gap-1"><FolderKanban className="h-3 w-3" /> Projects</span>
        {employee.status === 'Separated'
          ? <span className="text-[10px] text-muted-foreground">Allocation not applicable</span>
          : employee.allocationStatus !== undefined && <AllocationBadge allocation={employee.allocationStatus} />}
      </div>
      <p className="text-[11px] text-muted-foreground">Allocation is derived from project assignments: Allocated while an assignment on an active project covers today, otherwise Bench.</p>
      {!allowed && <p className="text-xs text-muted-foreground">You cannot see this employee&apos;s project assignments.</p>}
      {allowed && rows.isError && <p className="text-xs text-muted-foreground">Project assignments are not available to you for this employee.</p>}
      {allowed && rows.data && rows.data.length === 0 && <p className="text-xs text-muted-foreground">No current or upcoming project assignments.</p>}
      {rows.data?.map((a) => (
        <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 text-xs border-t pt-2">
          <div>
            <Link to={`/projects/${a.projectId}`} className="font-bold text-primary hover:underline">{a.projectCode} {a.projectName}</Link>
            <div className="text-[10px] text-muted-foreground">{a.clientName} · {a.role} · {formatDate(a.startDate)} – {a.effectiveEndDate ? formatDate(a.effectiveEndDate) : 'open-ended'}</div>
          </div>
          <div className="flex items-center gap-1.5">
            <Badge variant="outline" className="text-[10px]">{a.allocationPercent}%</Badge>
            <Badge variant={a.state === 'Active' ? 'success' : 'outline'} className="text-[10px]">{a.state}</Badge>
          </div>
        </div>
      ))}
    </div>
  );
};

export default EmployeeProjects;
