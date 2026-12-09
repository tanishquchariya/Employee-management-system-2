import React from 'react';
import { useNavigate } from 'react-router-dom';
import { UserMinus } from 'lucide-react';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import type { FnfSummary } from '../../../types/fnf';

/** Open and overdue Full & Final settlements; rendered only when the dashboard carries the block. */
export const FnfDashboardCard: React.FC<{ fnf?: FnfSummary }> = ({ fnf }) => {
  const navigate = useNavigate();
  if (!fnf) return null;
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl border ${fnf.overdue ? 'border-destructive/40 bg-destructive/5' : 'bg-card'}`}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <UserMinus className="h-4 w-4 text-primary" />
        <strong>Full &amp; Final settlements</strong>
        <Badge variant="outline">{fnf.open} open</Badge>
        <Badge variant="default">{fnf.awaitingApproval} awaiting approval</Badge>
        <Badge variant={fnf.overdue ? 'destructive' : 'success'}>{fnf.overdue} overdue</Badge>
      </div>
      <Button size="sm" variant="outline" onClick={() => navigate('/payroll/fnf')}>Open Full &amp; Final</Button>
    </div>
  );
};
