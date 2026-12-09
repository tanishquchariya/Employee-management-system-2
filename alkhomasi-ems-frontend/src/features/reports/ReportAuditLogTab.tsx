import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ShieldCheck, Search, CheckCircle2, AlertCircle } from 'lucide-react';
import { Card, CardContent } from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Badge } from '../../components/ui/Badge';
import { EnterpriseDataTable, ColumnDef } from '../../components/ui/EnterpriseDataTable';
import { reportsService } from '../../services/reports.service';
import { queryKeys } from '../../lib/queryKeys';
import { ReportAuditLogEntry } from '../../types/reports';
import { REPORT_AUDIT_ACTION_LABELS } from '../../utils/reportEngine';

const ACTION_FILTER_OPTIONS = [
  { value: 'All', label: 'All Action Types' },
  ...(Object.keys(REPORT_AUDIT_ACTION_LABELS) as (keyof typeof REPORT_AUDIT_ACTION_LABELS)[]).map(
    (action) => ({ value: action, label: REPORT_AUDIT_ACTION_LABELS[action] })
  ),
];
import { DataLoadError } from '../../components/common/StateView';

export const ReportAuditLogTab: React.FC = () => {
  const [searchQuery, setSearchQuery] = useState('');
  const [actionFilter, setActionFilter] = useState('All');

  /*
   * ─────────────────────────────────────────────────────────────────────────
   * AN AUDIT SURFACE MUST NOT SAY "NO EVENTS" WHEN IT FAILED TO ASK.
   *
   * This defaulted to `[]` and never read `isError`, so a failed fetch rendered
   * the table's empty state — "No Audit Records / No report audit events
   * recorded." That is an assertion about what people did, produced by a
   * request that never completed, on the one screen whose entire purpose is to
   * be believed about what happened.
   * ─────────────────────────────────────────────────────────────────────────
   */
  const { data: auditLogs = [], isError: auditFailed, refetch: refetchAudit } = useQuery({
    queryKey: queryKeys.reports.auditLogs(),
    queryFn: () => reportsService.getReportAuditLogs(),
  });


  const filteredLogs = auditLogs.filter((log) => {
    const matchSearch =
      log.userName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      log.userRole.toLowerCase().includes(searchQuery.toLowerCase()) ||
      log.filterSummary.toLowerCase().includes(searchQuery.toLowerCase());

    const matchAction = actionFilter === 'All' || log.action === actionFilter;
    return matchSearch && matchAction;
  });

  const columns: ColumnDef<ReportAuditLogEntry>[] = [
    {
      id: 'action',
      header: 'Action Event',
      cell: ({ row }) => {
        let badgeVariant: 'default' | 'success' | 'warning' | 'outline' = 'outline';
        if (row.action.startsWith('SCHEDULE')) badgeVariant = 'success';
        if (row.action === 'SAVE_TEMPLATE') badgeVariant = 'warning';
        if (row.action === 'DELETE_TEMPLATE') badgeVariant = 'default';
        if (row.action === 'EXPORT_REQUESTED') badgeVariant = 'default';

        return (
          <div className="flex items-center gap-2">
            <Badge variant={badgeVariant} className="text-[10px] font-black uppercase tracking-wider">
              {REPORT_AUDIT_ACTION_LABELS[row.action]}
            </Badge>
            {row.action === 'OTHER' && row.rawAction && (
              <span className="text-[10px] font-mono text-muted-foreground">{row.rawAction}</span>
            )}
          </div>
        );
      },
    },
    /*
     * The "Report Domain" column is gone. Every row it drew said the same
     * thing: the mapper set `reportType: 'all'` unconditionally, because an
     * audit row carries a module and a description and no report type. A
     * column with one constant value in it is not a column.
     */
    {
      id: 'user',
      header: 'User / Identity',
      cell: ({ row }) => (
        <div>
          <div className="font-bold text-xs text-foreground">{row.userName}</div>
          <div className="text-[10px] text-muted-foreground">{row.userRole}</div>
        </div>
      ),
    },
    {
      id: 'filterSummary',
      header: 'Filter Context & Details',
      cell: ({ row }) => (
        <span className="text-xs font-mono text-muted-foreground truncate max-w-xs block">
          {row.filterSummary}
        </span>
      ),
    },
    {
      id: 'timestamp',
      header: 'Timestamp',
      cell: ({ row }) => (
        <span className="text-xs text-muted-foreground whitespace-nowrap">
          {new Date(row.timestamp).toLocaleString('en-IN')}
        </span>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      cell: ({ row }) => (
        <Badge
          variant={row.status === 'Success' ? 'success' : 'destructive'}
          className="text-[10px] gap-1"
        >
          {row.status === 'Success' ? <CheckCircle2 className="h-3 w-3" /> : <AlertCircle className="h-3 w-3" />}
          {row.status}
        </Badge>
      ),
    },
  ];


  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4 border-b pb-4">
        <div>
          <h2 className="text-xl font-black text-foreground flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-primary" />
            Report Security & Export Audit History
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Server-recorded report activity: export requests, saved-report templates created and deleted, and schedules created, toggled, deleted and run. An export is recorded when it is requested — the file itself is produced in the browser.
          </p>
        </div>
      </div>

      {/* Filter toolbar */}
      <div className="flex flex-col sm:flex-row gap-3 items-center justify-between bg-card p-3 border rounded-xl shadow-2xs">
        <div className="flex items-center gap-3 w-full sm:w-auto">
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search audit trail..."
              className="pl-9 h-9 text-xs"
            />
          </div>

          <div className="w-full sm:w-48">
            <Select
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              /*
               * Derived from the display vocabulary, not written out again.
               * The list used to offer View Report, Export PDF, Export Excel
               * and Export CSV — four options that could not match a row,
               * because nothing records those events.
               */
              options={ACTION_FILTER_OPTIONS}
            />
          </div>
        </div>
      </div>

      <DataLoadError
        show={auditFailed}
        what="Report audit events"
        onRetry={() => { void refetchAudit(); }}
      />

      {/* Table */}
      <Card className="shadow-2xs border overflow-hidden">
        <CardContent className="p-0">
          <EnterpriseDataTable
            data={filteredLogs}
            columns={columns}
            defaultPageSize={10}
            emptyState={
              auditFailed
                ? { title: 'Audit events unavailable', description: 'The request failed. This is not a record of nothing happening.' }
                : { title: 'No Audit Records', description: 'No report audit events recorded.' }
            }
          />


        </CardContent>
      </Card>
    </div>
  );
};
