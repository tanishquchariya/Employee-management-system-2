import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { AlertTriangle, ShieldAlert, UserMinus } from 'lucide-react';
import { payrollService } from '../../services/payroll.service';
import { fnfService } from '../../services/fnf.service';
import { FNF_STATUS_LABEL } from '../../utils/fnfFormat';
import type { FnfStatus } from '../../types/fnf';
import { queryKeys } from '../../lib/queryKeys';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { Badge } from '../../components/ui/Badge';
import { formatAppDateTime } from '../shared/formatters';
import type { PayrollExclusion, PayrollExclusionCode } from '../../types/payroll';

const CODE_LABEL: Record<PayrollExclusionCode, string> = {
  SEPARATED: 'Separated — Full & Final',
  EXIT_IN_CYCLE: 'Exit in this cycle — Full & Final',
  EXIT_BEFORE_CYCLE: 'Exit date passed, status not updated',
  NOT_YET_JOINED: 'Not yet joined',
  MISSING_SALARY_STRUCTURE: 'No salary structure',
  STATUTORY_REFUSAL: 'Payroll engine refused',
  LOCKED_OR_PAID: 'Already paid / locked',
  ALREADY_GENERATED: 'Payslip already generated',
  INPUTS_NOT_COLLECTED: 'Inputs not collected',
  NOT_FOUND: 'Employee not found',
  STATUS_NOT_MOVABLE: 'Payslip status cannot move',
  ON_LEAVE_WITHOUT_LEAVE_RECORD: 'On Leave without a leave record',
};

/** The shape of a refused request as the API client throws it. */
interface RunError { code?: string; message?: string; errors?: { field?: string; message?: string }[] }

interface PayrollExclusionsPanelProps {
  /** Cycle key, e.g. '2026-10'. */
  cycle: string;
  /** The error of the latest generate/process attempt, if it was refused. */
  error?: unknown;
}

/** Leavers' rows link to their Full & Final settlement. */
interface FnfLinks {
  /** Active (non-cancelled) settlement status by employee id. */
  byEmployee: Map<string, FnfStatus>;
  canPrepare: boolean;
}

const FnfLink: React.FC<{ row: PayrollExclusion; fnf: FnfLinks | null }> = ({ row, fnf }) => {
  if (!fnf || !row.employee || (row.reasonCode !== 'SEPARATED' && row.reasonCode !== 'EXIT_IN_CYCLE')) return null;
  const status = fnf.byEmployee.get(row.employee);
  if (!status && !fnf.canPrepare) return null;
  return (
    <Link to={`/payroll/fnf?employee=${row.employee}`} className="ml-2 text-primary font-bold hover:underline whitespace-nowrap">
      {status ? `Open F&F (${FNF_STATUS_LABEL[status]})` : 'Create F&F'}
    </Link>
  );
};

const ExclusionTable: React.FC<{ rows: PayrollExclusion[]; fnf?: FnfLinks | null }> = ({ rows, fnf = null }) => (
  <div className="overflow-x-auto">
    <table className="w-full text-xs">
      <thead>
        <tr className="text-left text-muted-foreground border-b">
          <th className="py-1.5 pr-3 font-bold">Employee</th>
          <th className="py-1.5 pr-3 font-bold">Reason</th>
          <th className="py-1.5 font-bold">Detail</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={`${row.employee ?? row.employeeCode}-${row.reasonCode}-${i}`} className="border-b border-border/50 align-top">
            <td className="py-1.5 pr-3 whitespace-nowrap">
              <span className="font-bold text-foreground">{row.name || 'Unknown employee'}</span>{' '}
              <span className="font-mono text-muted-foreground">{row.employeeCode || row.employee}</span>
            </td>
            <td className="py-1.5 pr-3 whitespace-nowrap">
              <Badge variant={row.reasonCode === 'SEPARATED' || row.reasonCode === 'EXIT_IN_CYCLE' ? 'info' : 'warning'} className="text-[10px]">
                {CODE_LABEL[row.reasonCode] ?? row.reasonCode}
              </Badge>
            </td>
            <td className="py-1.5 text-muted-foreground">{row.reason}<FnfLink row={row} fnf={fnf} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

/* Rows that are informational (the payslip exists or is locked) are folded away, so the worklist is what needs a decision. */
const HANDLED: PayrollExclusionCode[] = ['ALREADY_GENERATED', 'LOCKED_OR_PAID'];
const alreadyHandled = (rows: PayrollExclusion[]) => rows.filter((r) => HANDLED.includes(r.reasonCode));
const needsAction = (rows: PayrollExclusion[]) => rows.filter((r) => !HANDLED.includes(r.reasonCode));

/**
 * Everyone the cycle's payroll runs did not pay, each with the reason, and a
 * blocking notice when the run was refused because statutory rules are not
 * signed off. Nothing is skipped silently.
 */
export const PayrollExclusionsPanel: React.FC<PayrollExclusionsPanelProps> = ({ cycle, error }) => {
  const { hasPermission } = useAuth();
  const canView = hasPermission(PERMISSIONS.PAYROLL_VIEW) && /^\d{4}-\d{2}$/.test(cycle);
  const { data, isError } = useQuery({
    queryKey: queryKeys.payroll.exclusions(cycle),
    queryFn: () => payrollService.getCycleExclusions(cycle),
    enabled: canView,
  });

  const canViewFnf = hasPermission(PERMISSIONS.FNF_VIEW);
  const settlements = useQuery({
    queryKey: queryKeys.fnf.list({}),
    queryFn: () => fnfService.list(),
    enabled: canView && canViewFnf,
  });
  const fnf: FnfLinks | null = canViewFnf && settlements.data
    ? {
        byEmployee: new Map(settlements.data.filter((x) => x.status !== 'Cancelled').map((x) => [x.employeeId, x.status])),
        canPrepare: hasPermission(PERMISSIONS.FNF_PREPARE),
      }
    : null;

  const runError = error as RunError | null | undefined;
  if (runError?.code === 'PAYROLL_STATUTORY_UNCONFIRMED') {
    return (
      <div role="alert" className="p-4 rounded-2xl border border-destructive/40 bg-destructive/10 space-y-2">
        <div className="flex items-center gap-2 text-destructive font-black text-sm">
          <ShieldAlert className="h-4 w-4" /> Payroll is blocked: statutory rules are not signed off
        </div>
        <p className="text-xs text-foreground">{runError.message}</p>
        <ul className="list-disc pl-5 text-xs text-foreground">
          {(runError.errors ?? []).map((e) => (
            <li key={e.field}>{e.message ?? e.field}</li>
          ))}
        </ul>
        <p className="text-[11px] text-muted-foreground">No payslip was computed and nothing was written.</p>
      </div>
    );
  }

  if (!canView) return null;
  if (isError) {
    return (
      <div className="p-3 rounded-xl border bg-card text-xs text-muted-foreground flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 text-amber-500" /> The exclusion list for this cycle could not be loaded.
      </div>
    );
  }

  const generated = data?.generate?.excluded ?? [];
  const warnings = data?.generate?.warnings ?? [];
  const processed = data?.process?.excluded ?? [];
  const outstanding = data?.outstanding ?? [];
  if (!data?.generate && !data?.process) return null;

  return (
    <div className="p-4 rounded-2xl border bg-card space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <UserMinus className="h-4 w-4 text-primary" />
        <h3 className="text-sm font-black text-foreground">Not paid in {data.cycleLabel}</h3>
        <span className="text-xs text-muted-foreground">
          {outstanding.length} employee(s) without a payslip this cycle
        </span>
      </div>
      {data.generate && (
        <section className="space-y-1">
          <h4 className="text-xs font-bold text-muted-foreground uppercase">
            Last generation ({data.generate.actorName}, {formatAppDateTime(data.generate.finishedAt)} IST) — {generated.length} excluded
          </h4>
          {generated.length === 0 && <p className="text-xs text-muted-foreground">Nobody was excluded.</p>}
          {needsAction(generated).length > 0 && <ExclusionTable rows={needsAction(generated)} fnf={fnf} />}
          {alreadyHandled(generated).length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer text-muted-foreground">
                {alreadyHandled(generated).length} already had a payslip or were locked — nothing to do
              </summary>
              <ExclusionTable rows={alreadyHandled(generated)} fnf={fnf} />
            </details>
          )}
        </section>
      )}
      {warnings.length > 0 && (
        <section className="space-y-1">
          <h4 className="text-xs font-bold text-amber-600 dark:text-amber-400 uppercase">Paid, but check</h4>
          <ExclusionTable rows={warnings} />
        </section>
      )}
      {data.process && (
        <section className="space-y-1">
          <h4 className="text-xs font-bold text-muted-foreground uppercase">
            Last disbursement ({data.process.actorName}, {formatAppDateTime(data.process.finishedAt)} IST) — {processed.length} not paid
          </h4>
          {processed.length === 0 && <p className="text-xs text-muted-foreground">Every payslip was processed.</p>}
          {needsAction(processed).length > 0 && <ExclusionTable rows={needsAction(processed)} fnf={fnf} />}
          {alreadyHandled(processed).length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer text-muted-foreground">
                {alreadyHandled(processed).length} were already paid and locked
              </summary>
              <ExclusionTable rows={alreadyHandled(processed)} fnf={fnf} />
            </details>
          )}
        </section>
      )}
    </div>
  );
};
