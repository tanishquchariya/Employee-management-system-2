import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Eye, Building2, Info } from 'lucide-react';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/Card';
import { Badge } from '../../../components/ui/Badge';
import { useAuth } from '../../../context/AuthContext';
import { departmentService } from '../../../services/department.service';
import { DataLoadError } from '../../../components/common/StateView';

/**
 * The Guest dashboard.
 *
 * Guest previously fell through to the employee self-service dashboard, so an
 * external read-only account was shown "Clock Out Shift" and "Apply Leave"
 * controls for a shift it does not have — and clicking through reached
 * endpoints that return 403. The role also had directory access it does not
 * need; that has been removed with the permission.
 *
 * What remains is what an external auditor legitimately sees: organisational
 * structure, with no personal data and no action controls.
 */
export const GuestDashboard: React.FC = () => {
  const { currentUser } = useAuth();

  const { data: departments = [] , isError: loadFailed, refetch: retryLoad } = useQuery({
    queryKey: ['departments', 'GuestDashboard'],
    queryFn: () => departmentService.getDepartments(),
    staleTime: 60_000,
  });

  return (
    <div className="space-y-6">
    <DataLoadError show={loadFailed} what="Departments" onRetry={() => { void retryLoad(); }} className="mb-4" />
      <div>
        <Badge variant="default" className="bg-slate-600 text-white">{currentUser?.role ?? '—'}</Badge>
        <h2 className="text-xl font-black text-foreground mt-1">Read-only overview</h2>
        <p className="text-sm text-muted-foreground">
          This account has view-only access to organisational structure. Employee records,
          attendance and payroll are not available.
        </p>
      </div>

      <Card>
        <CardContent className="p-4 flex items-start gap-3">
          <Info className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
          <p className="text-xs text-muted-foreground">
            Self-service actions such as clocking in or applying for leave are not part of this
            role. They are not shown here because they would not succeed.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base font-extrabold flex items-center gap-2">
            <Building2 className="h-5 w-5 text-primary" /> Departments
          </CardTitle>
          <CardDescription>Structure only — no personal or financial data</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {departments.length === 0 ? (
            <p className="text-xs text-muted-foreground">No departments are visible to this account.</p>
          ) : (
            departments.map((dept) => (
              <div key={dept.id} className="flex items-center justify-between p-3 border rounded-xl bg-card">
                <span className="text-xs font-extrabold text-foreground">{dept.name}</span>
                <span className="text-xs text-muted-foreground font-mono">{dept.code}</span>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-4 flex items-center gap-2 text-xs text-muted-foreground">
          <Eye className="h-4 w-4" />
          Read-only preview access for external auditors.
        </CardContent>
      </Card>
    </div>
  );
};

export default GuestDashboard;
