import React from 'react';
import { todayKey, shiftDateKey } from '../../config/locale';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useDebouncedValue } from '../../components/hooks/useDebouncedValue';
import {
  History, CheckCircle2, AlertTriangle, XCircle, Info, Download, Users, Activity,
} from 'lucide-react';
import { auditService, type AuditFilters, type AuditStats } from '../../services/audit.service';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardContent } from '../../components/ui/Card';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { EnterpriseDataTable, ColumnDef } from '../../components/ui/EnterpriseDataTable';
import { useToast } from '../../context/ToastContext';
import { queryKeys } from '../../lib/queryKeys';
import { usePermission } from '../../hooks/usePermission';
import {
  type AuditRow,
  OUTCOME_FILTER_OPTIONS,
  SEVERITY_FILTER_OPTIONS,
} from '../../utils/auditPresenter';
import { AuditCharts } from './AuditCharts';
import { AuditDetailDrawer } from './AuditDetailDrawer';
import { DataLoadError } from '../../components/common/StateView';

/** Quick date filters. Values are YYYY-MM-DD, which the API accepts directly. */
const DATE_RANGES = [
  { id: 'today', label: 'Today', days: 0 },
  { id: '7d', label: '7 days', days: 6 },
  { id: '30d', label: '30 days', days: 29 },
  { id: '90d', label: '90 days', days: 89 },
  { id: 'all', label: 'All time', days: null },
] as const;

type RangeId = (typeof DATE_RANGES)[number]['id'];

function rangeToFilter(id: RangeId): Pick<AuditFilters, 'from' | 'to'> {
  const range = DATE_RANGES.find((r) => r.id === id);
  if (!range || range.days === null) return {};
  /*
   * Date keys in the APP ZONE, shifted on the key.
   *
   * This was `toISOString().slice(0, 10)` — UTC — while the server buckets audit
   * rows in Asia/Kolkata. Between 00:00 and 05:30 IST the "Today" button sent
   * yesterday's date and returned yesterday's rows under a button labelled
   * Today. My own defect, introduced in Phase 3.
   *
   * Date-only on both ends. The server reads a bare `to` as the END of that day,
   * so "1st to the 12th" includes everything that happened on the 12th.
   */
  const to = todayKey();
  const from = shiftDateKey(to, -range.days);
  return { from, to };
}

const StatCard: React.FC<{
  label: string;
  value: number | string;
  icon: React.ReactNode;
  tone?: 'neutral' | 'warning' | 'critical';
  hint?: string;
}> = ({ label, value, icon, tone = 'neutral', hint }) => (
  <Card>
    <CardContent className="flex items-start justify-between gap-3 p-4">
      <div>
        <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
        <p className={`mt-1 text-2xl font-black tabular-nums ${
          tone === 'critical' ? 'text-destructive' : tone === 'warning' ? 'text-amber-600 dark:text-amber-400' : 'text-foreground'
        }`}>{value}</p>
        {hint && <p className="mt-0.5 text-[10px] text-muted-foreground">{hint}</p>}
      </div>
      <span className="text-muted-foreground">{icon}</span>
    </CardContent>
  </Card>
);

export const AuditLogsPage: React.FC = () => {
  const { canExportAudit } = usePermission();
  const { addToast } = useToast();

  const [range, setRange] = React.useState<RangeId>('30d');
  const [filters, setFilters] = React.useState<AuditFilters>({});
  const [selected, setSelected] = React.useState<AuditRow | null>(null);
  const [exporting, setExporting] = React.useState(false);

  /*
   * One filter object drives the table, the cards and the charts.
   *
   * That is the point: cards reading "1,284 events" beside a table showing 30
   * filtered rows describe different populations, and a reader has no way to
   * tell which number answers their question.
   */
  // Search goes to the server (the list endpoint supports `search`), so it
  // covers the whole trail rather than only the latest rows loaded.
  const [search, setSearch] = React.useState('');
  const debouncedSearch = useDebouncedValue(search.trim(), 300);

  const activeFilters = React.useMemo<AuditFilters>(
    () => ({ ...filters, ...rangeToFilter(range), search: debouncedSearch || undefined }),
    [filters, range, debouncedSearch]
  );

  const { data: logs = [], isLoading, isError: logsFailed, refetch: refetchLogs } = useQuery({
    queryKey: [...queryKeys.reports.auditLogs(), activeFilters],
    queryFn: () => auditService.getAuditLogs(activeFilters),
    placeholderData: keepPreviousData,
  });

  const { data: stats } = useQuery<AuditStats>({
    queryKey: [...queryKeys.reports.auditLogs(), 'stats', activeFilters],
    queryFn: () => auditService.getStats(activeFilters),
  });

  /*
   * Module and action options come from `distinct()` on the collection, never
   * from a list derived from source. `leave.decide` builds its action as
   * `leave.${action.toLowerCase()}`, so `leave.approve` and `leave.reject`
   * exist in the data and appear in NO static scan of the codebase. Any
   * source-derived list would silently omit them.
   */
  const { data: filterOptions } = useQuery({
    queryKey: [...queryKeys.reports.auditLogs(), 'filters'],
    queryFn: () => auditService.getFilters(),
  });

  const moduleOptions = React.useMemo(
    () => (filterOptions?.modules ?? []).map((value) => ({ label: value, value })),
    [filterOptions]
  );
  const actionOptions = React.useMemo(
    () => (filterOptions?.actions ?? []).map((value) => ({ label: value, value })),
    [filterOptions]
  );

  const handleExport = async () => {
    setExporting(true);
    try {
      const result = await auditService.exportCsv(activeFilters);
      addToast({
        title: 'Audit trail exported',
        message: result.capped
          ? `Exported ${result.returned.toLocaleString('en-IN')} of ${result.matching.toLocaleString('en-IN')} matching rows. `
            + 'Narrow the filter to export the rest.'
          : `Exported ${result.returned.toLocaleString('en-IN')} row(s) matching the current filter.`,
        type: result.capped ? 'warning' : 'success',
      });
    } catch {
      addToast({
        title: 'Export failed',
        message: 'The audit trail could not be exported. Nothing was downloaded.',
        type: 'error',
      });
    } finally {
      setExporting(false);
    }
  };

  const columns: ColumnDef<AuditRow>[] = [
    {
      id: 'timestamp',
      header: 'Timestamp',
      accessorKey: 'timestampLabel',
      sortable: true,
      sortFn: (a, b, dir) => (dir === 'asc'
        ? (a.timestamp || '').localeCompare(b.timestamp || '')
        : (b.timestamp || '').localeCompare(a.timestamp || '')),
      cell: ({ value }) => <span className="font-mono text-muted-foreground whitespace-nowrap">{value}</span>,
    },
    {
      id: 'actor',
      header: 'Actor & Role',
      accessorKey: 'actor',
      sortable: true,
      cell: ({ row }) => (
        <div>
          <p className="font-bold text-foreground">{row.actor}</p>
          <p className="text-[10px] text-muted-foreground">{row.actorRole || '—'}</p>
        </div>
      ),
    },
    {
      id: 'action',
      header: 'Action Code',
      accessorKey: 'action',
      sortable: true,
      filterable: true,
      filterType: 'select',
      filterOptions: actionOptions,
      cell: ({ value }) => <span className="font-mono font-bold text-primary">{value}</span>,
    },
    {
      id: 'module',
      header: 'Module',
      accessorKey: 'module',
      sortable: true,
      filterable: true,
      filterType: 'select',
      filterOptions: moduleOptions,
      cell: ({ value }) => <Badge variant="outline" className="text-[10px]">{value}</Badge>,
    },
    {
      id: 'outcome',
      header: 'Outcome',
      accessorKey: 'outcome',
      sortable: true,
      filterable: true,
      filterType: 'select',
      filterOptions: OUTCOME_FILTER_OPTIONS,
      cell: ({ row, value }) => (
        <div className="space-y-0.5">
          {value === 'Success' ? (
            <Badge variant="success" className="gap-1 text-[10px]">
              <CheckCircle2 className="h-3 w-3" /> Success
            </Badge>
          ) : (
            <Badge variant="destructive" className="gap-1 text-[10px]">
              <XCircle className="h-3 w-3" /> Failure
            </Badge>
          )}
          {row.failureReason && (
            <p className="font-mono text-[10px] text-muted-foreground">{row.failureReason}</p>
          )}
        </div>
      ),
    },
    {
      id: 'severity',
      header: 'Severity',
      accessorKey: 'severity',
      sortable: true,
      filterable: true,
      filterType: 'select',
      filterOptions: SEVERITY_FILTER_OPTIONS,
      cell: ({ value }) => (
        <>
          {value === 'Critical' && (
            <Badge variant="destructive" className="gap-1 text-[10px]">
              <AlertTriangle className="h-3 w-3" /> Critical
            </Badge>
          )}
          {value === 'Warning' && (
            <Badge variant="warning" className="gap-1 text-[10px]">
              <AlertTriangle className="h-3 w-3" /> Warning
            </Badge>
          )}
          {value === 'Info' && (
            <Badge variant="outline" className="gap-1 text-[10px]">
              <Info className="h-3 w-3" /> Info
            </Badge>
          )}
        </>
      ),
    },
    {
      id: 'ipAddress',
      header: 'IP Address',
      accessorKey: 'ipAddress',
      sortable: true,
      defaultVisible: false,
      cell: ({ value }) => <span className="font-mono text-muted-foreground">{value || '—'}</span>,
    },
    {
      id: 'device',
      header: 'Device',
      accessorKey: 'device',
      sortable: true,
      defaultVisible: false,
      cell: ({ value }) => <span className="text-muted-foreground">{value || '—'}</span>,
    },
    {
      id: 'details',
      header: 'Details',
      accessorKey: 'details',
      sortable: false,
      cell: ({ value }) => <span className="text-muted-foreground max-w-xs truncate block">{value}</span>,
    },
  ];

  return (
    <div className="space-y-6">
      <DataLoadError show={logsFailed} what="Audit records" onRetry={() => { void refetchLogs(); }} />
      <Breadcrumbs items={[{ label: 'Audit Logs & Governance' }]} />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-foreground flex items-center gap-2">
            <History className="h-6 w-6 text-primary" />
            Security Audit Trail
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Append-only record of user actions, sign-in attempts, permission denials and data changes.
            Entries cannot be edited or deleted through the application.
          </p>
        </div>

        {/*
          Export is gated on `audit.export`, separately from `audit.view`: a
          downloaded file stops being subject to the application's access
          control the moment it lands on disk. It also writes its own audit row.
        */}
        {canExportAudit && (
          <Button onClick={handleExport} isLoading={exporting} variant="outline" size="sm" leftIcon={<Download className="h-3.5 w-3.5" />}>
            Export filtered set
          </Button>
        )}
      </div>

      {/* Quick date filters, one row above everything they filter. */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] uppercase tracking-wide text-muted-foreground mr-1">Period</span>
        {DATE_RANGES.map((option) => (
          <Button
            key={option.id}
            size="sm"
            variant={range === option.id ? 'default' : 'outline'}
            onClick={() => setRange(option.id)}
          >
            {option.label}
          </Button>
        ))}
        {Object.keys(filters).length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setFilters({})}>Clear filters</Button>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Events" value={(stats?.cards.total ?? 0).toLocaleString('en-IN')} icon={<Activity className="h-4 w-4" />} hint="Matching the current filter" />
        <StatCard label="Failures" value={(stats?.cards.failures ?? 0).toLocaleString('en-IN')} icon={<XCircle className="h-4 w-4" />} tone="warning" hint="Denied or unsuccessful" />
        <StatCard label="Critical" value={(stats?.cards.critical ?? 0).toLocaleString('en-IN')} icon={<AlertTriangle className="h-4 w-4" />} tone="critical" hint="Permissions, payroll, lockouts" />
        <StatCard label="Distinct actors" value={(stats?.cards.distinctActors ?? 0).toLocaleString('en-IN')} icon={<Users className="h-4 w-4" />} hint="System-authored rows excluded" />
      </div>

      <AuditCharts stats={stats} />

      {/*
        The table's own export is OFF. Two export buttons with different
        meanings — one serialising the loaded page, one the filtered set — is
        the defect this phase fixes, not a feature to keep alongside the fix.
      */}
      <EnterpriseDataTable
        data={logs}
        columns={columns}
        loading={isLoading}
        title="System Event History"
        description="Click a row for the full entry and a readable change summary"
        exportable={false}
        onRowClick={(row) => setSelected(row)}
        searchPlaceholder="Search audit events by actor, action code, details..."
        searchValue={search}
        onSearchChange={setSearch}
      />
      {(stats?.cards.total ?? 0) > logs.length && (
        <p className="text-[11px] text-muted-foreground -mt-2 px-1">
          Showing the latest {logs.length.toLocaleString('en-IN')} of {(stats?.cards.total ?? 0).toLocaleString('en-IN')} matching events. Narrow the filters or use the export for the full set.
        </p>
      )}

      <AuditDetailDrawer row={selected} onClose={() => setSelected(null)} />
    </div>
  );
};
