import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, FilePlus2, FileText, Hourglass, ReceiptIndianRupee, Search } from 'lucide-react';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { StateView } from '../../components/common/StateView';
import { EnterpriseDataTable, type ColumnDef } from '../../components/ui/EnterpriseDataTable';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { formatDate } from '../../lib/utils';
import { formatInvoiceAmount } from '../../utils/invoiceCurrency';
import { useDebouncedValue } from '../../components/hooks/useDebouncedValue';
import type { Invoice, InvoiceStatus } from '../../types/invoices';
import { useInvoices } from './useInvoicesData';
import { INVOICE_STATUS_LABEL, InvoiceAmount, InvoiceStatusBadge, invoiceRef } from './invoiceFormat';

const STATUS_OPTIONS = [{ value: '', label: 'All statuses' },
  ...(Object.keys(INVOICE_STATUS_LABEL) as InvoiceStatus[]).map((s) => ({ value: s, label: INVOICE_STATUS_LABEL[s] }))];

/** Invoices: status and overdue badges, filters, and the server's totals for the filtered set. */
export const InvoiceListPage: React.FC = () => {
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const canDraft = hasPermission(PERMISSIONS.INVOICES_DRAFT);
  const [status, setStatus] = useState<InvoiceStatus | ''>('');
  const [overdue, setOverdue] = useState(false);
  const [fy, setFy] = useState('');
  const [clientId, setClientId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [search, setSearch] = useState('');

  // Typing waits for a pause before the server is asked again.
  const debouncedSearch = useDebouncedValue(search, 300);
  const filters = { status, overdue, fy: fy || undefined, clientId: clientId || undefined, projectId: projectId || undefined, search: debouncedSearch.trim() || undefined };
  const list = useInvoices(filters);
  const everything = useInvoices({});
  const rows = list.data?.rows ?? [];
  const totals = list.data?.totals ?? null;
  const all = useMemo(() => everything.data?.rows ?? [], [everything.data]);

  const clientOptions = useMemo(() => [{ value: '', label: 'All clients' },
    ...[...new Map(all.map((i) => [i.clientId, i.recipient?.name ?? ''])).entries()].sort((a, b) => a[1].localeCompare(b[1]))
      .map(([value, label]) => ({ value, label }))], [all]);
  const projectOptions = useMemo(() => [{ value: '', label: 'All projects' },
    ...[...new Map(all.map((i) => [i.projectId, `${i.projectCode} ${i.projectName}`])).entries()].sort((a, b) => a[1].localeCompare(b[1]))
      .map(([value, label]) => ({ value, label }))], [all]);
  const fyOptions = useMemo(() => [{ value: '', label: 'All financial years' },
    ...[...new Set(all.map((i) => i.financialYear).filter((y): y is string => Boolean(y)))].sort().reverse().map((y) => ({ value: y, label: `FY ${y}` }))], [all]);

  const count = (s: InvoiceStatus) => all.filter((i) => i.status === s).length;

  const columns: ColumnDef<Invoice>[] = [
    { id: 'number', header: 'Invoice', accessorKey: 'number', sortable: true, cell: ({ row }) => (
      <div><p className={`font-bold ${row.number ? 'font-mono text-foreground' : 'text-muted-foreground'}`}>{invoiceRef(row)}</p>
        <p className="text-[10px] text-muted-foreground">{row.kind === 'ExportInvoice' ? 'Export' : row.supplyType === 'B2C' ? 'Tax invoice (B2C)' : 'Tax invoice'}</p></div>) },
    { id: 'client', header: 'Client / project', accessorKey: 'projectCode', sortable: true, cell: ({ row }) => (
      <div><p className="font-bold text-foreground">{row.recipient?.name}</p><p className="text-[10px] text-muted-foreground font-mono">{row.projectCode} · {row.projectName}</p></div>) },
    { id: 'invoiceDate', header: 'Date', accessorKey: 'invoiceDate', sortable: true, cell: ({ row }) => (row.invoiceDate ? formatDate(row.invoiceDate) : <span className="text-muted-foreground">Not issued</span>) },
    { id: 'dueDate', header: 'Due', accessorKey: 'dueDate', sortable: true, cell: ({ row }) => (row.dueDate ? formatDate(row.dueDate) : '—') },
    { id: 'total', header: 'Total', accessorKey: 'currency', align: 'right', cell: ({ row }) => (
      row.totals.total === null
        ? <span className="text-amber-700 dark:text-amber-400 text-[11px]">Tax not confirmed · taxable <InvoiceAmount amount={row.totals.taxable} currency={row.currency} /></span>
        : <InvoiceAmount amount={row.totals.total} currency={row.currency} className="font-bold" />) },
    { id: 'balance', header: 'Balance due', accessorKey: 'balanceDue', align: 'right', cell: ({ row }) => (
      row.balanceDue === null ? '—' : <InvoiceAmount amount={row.balanceDue} currency={row.currency} />) },
    { id: 'status', header: 'Status', accessorKey: 'status', sortable: true, cell: ({ row }) => <InvoiceStatusBadge invoice={row} /> },
  ];

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: 'Billing' }, { label: 'Invoices' }]} />
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-foreground">Invoices</h1>
          <p className="text-xs text-muted-foreground mt-1">GST tax invoices and export invoices under LUT, from approved hours, milestones and retainers.</p>
        </div>
        {canDraft && <Button className="gap-1.5" onClick={() => navigate('/billing/invoices/new')}><FilePlus2 className="h-4 w-4" /> New invoice</Button>}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: 'Outstanding', value: totals ? formatInvoiceAmount(totals.outstandingInr, 'INR') : '—', sub: totals && !totals.outstandingInrComplete ? 'Some export balances have no rate' : 'Issued, not yet paid (₹)', icon: <ReceiptIndianRupee className="h-4 w-4 text-primary" /> },
          { label: 'Overdue', value: totals ? totals.overdueCount : '—', sub: 'Past the due date', icon: <AlertTriangle className="h-4 w-4 text-destructive" /> },
          { label: 'Awaiting approval', value: everything.data ? count('PendingApproval') + count('Approved') : '—', sub: 'To approve or issue', icon: <Hourglass className="h-4 w-4 text-amber-600 dark:text-amber-400" /> },
          { label: 'Drafts', value: everything.data ? count('Draft') : '—', sub: 'Not yet submitted', icon: <FileText className="h-4 w-4 text-sky-600 dark:text-sky-400" /> },
        ].map((k) => (
          <div key={k.label} className="p-3.5 border rounded-xl bg-card shadow-2xs" data-testid={`invoice-kpi-${k.label.toLowerCase().replace(/\s+/g, '-')}`}>
            <span className="text-[10px] uppercase font-bold text-muted-foreground">{k.label}</span>
            <p className="text-xl font-black text-foreground mt-1 flex items-center gap-1.5">{k.icon} {k.value}</p>
            <span className="text-[10px] text-muted-foreground">{k.sub}</span>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-3 p-4 border rounded-xl bg-card shadow-2xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <Input aria-label="Search invoices" placeholder="Number, client, project…" value={search} onChange={(e) => setSearch(e.target.value)} icon={<Search className="h-4 w-4" />} />
          <Select aria-label="Status" value={status} options={STATUS_OPTIONS} onChange={(e) => setStatus(e.target.value as InvoiceStatus | '')} />
          <Select aria-label="Client" value={clientId} options={clientOptions} onChange={(e) => setClientId(e.target.value)} />
          <Select aria-label="Project" value={projectId} options={projectOptions} onChange={(e) => setProjectId(e.target.value)} />
          <Select aria-label="Financial year" value={fy} options={fyOptions} onChange={(e) => setFy(e.target.value)} />
        </div>
        <label className="flex items-center gap-2 text-xs font-medium">
          <input type="checkbox" checked={overdue} onChange={(e) => setOverdue(e.target.checked)} /> Overdue only
        </label>
        {totals && totals.byCurrency.length > 0 && (
          <div className="flex flex-wrap gap-2 text-[11px]" data-testid="invoice-totals">
            {totals.byCurrency.map((c) => (
              <Badge key={c.currency} variant="outline" className="gap-1">
                {c.count} in {c.currency === 'INR' ? 'INR' : <span data-foreign-currency={c.currency}>{c.currency}</span>} · invoiced <InvoiceAmount amount={c.invoiced} currency={c.currency} /> · outstanding <InvoiceAmount amount={c.outstanding} currency={c.currency} />
              </Badge>
            ))}
          </div>
        )}
      </div>

      <StateView
        isLoading={list.isLoading}
        isError={list.isError}
        errorMessage={list.error instanceof Error ? list.error.message : undefined}
        isEmpty={rows.length === 0}
        emptyTitle="No invoices"
        emptyMessage={all.length ? 'No invoice matches these filters.' : 'No invoice has been drafted yet.'}
        onRetry={() => { void list.refetch(); }}
        skeletonType="table"
      >
        <EnterpriseDataTable data={rows} columns={columns} getRowId={(r) => r.id} onRowClick={(r: Invoice) => navigate(`/billing/invoices/${r.id}`)} />
      </StateView>
    </div>
  );
};

export default InvoiceListPage;
