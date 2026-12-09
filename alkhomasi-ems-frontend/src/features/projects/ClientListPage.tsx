import React, { useMemo, useState } from 'react';
import { Building, Edit, Globe2, Plus, Power, Search } from 'lucide-react';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { StateView } from '../../components/common/StateView';
import { EnterpriseDataTable, type ColumnDef } from '../../components/ui/EnterpriseDataTable';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { countryName } from '../../config/billingReference';
import { projectsService } from '../../services/projects.service';
import type { Client } from '../../types/projects';
import { useClients, useProjectMutation } from './useProjectsData';
import { ClientFormDrawer } from './ClientFormDrawer';
import { CurrencyCode, GST_STATUS_LABEL, gstStatusVariant } from './projectFormat';

/** Clients billed by the company: domestic (GST) and export. */
export const ClientListPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canManage = hasPermission(PERMISSIONS.CLIENTS_MANAGE);
  const [type, setType] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Client | null>(null);
  const [creating, setCreating] = useState(false);
  const clients = useClients({});
  const toggle = useProjectMutation((c: Client) => projectsService.setClientStatus(c.id, c.status === 'Active' ? 'Inactive' : 'Active'),
    { success: (c) => `${c.name} is now ${c.status}`, failure: 'Could not change the client status' });

  const rows = useMemo(() => (clients.data ?? []).filter((c) => (!type || c.type === type) && (!status || c.status === status)
    && (!search.trim() || `${c.name} ${c.legalName} ${c.gstin ?? ''} ${c.contactName}`.toLowerCase().includes(search.trim().toLowerCase()))),
  [clients.data, type, status, search]);

  const columns: ColumnDef<Client>[] = [
    { id: 'name', header: 'Client', accessorKey: 'name', sortable: true, cell: ({ row }) => (
      <div><p className="font-bold text-foreground">{row.name}</p><p className="text-[10px] text-muted-foreground">{row.legalName}</p></div>) },
    { id: 'type', header: 'Type', accessorKey: 'type', sortable: true, cell: ({ row }) => (
      <span className="flex items-center gap-1">{row.type === 'Domestic' ? <Building className="h-3.5 w-3.5" /> : <Globe2 className="h-3.5 w-3.5" />}{row.type}</span>) },
    { id: 'gst', header: 'GST', accessorKey: 'gstStatus', cell: ({ row }) => (
      <div><Badge variant={gstStatusVariant(row.gstStatus)} className="text-[10px] whitespace-nowrap">{GST_STATUS_LABEL[row.gstStatus]}</Badge>
        {row.gstin && <div className="font-mono text-[10px] text-muted-foreground mt-0.5">{row.gstin}</div>}</div>) },
    { id: 'location', header: 'Billing location', accessorKey: 'country', cell: ({ row }) => (
      <span>{row.billingAddress.city}{row.billingAddress.state ? `, ${row.billingAddress.state}` : ''}{row.type === 'Domestic' && row.billingAddress.stateCode ? ` (${row.billingAddress.stateCode})` : ''} · {countryName(row.country)}</span>) },
    { id: 'currency', header: 'Currency', accessorKey: 'currency', cell: ({ row }) => <CurrencyCode currency={row.currency} /> },
    { id: 'paymentTermsDays', header: 'Terms', accessorKey: 'paymentTermsDays', align: 'center', sortable: true, cell: ({ value }) => `${value} days` },
    { id: 'contact', header: 'Contact', accessorKey: 'contactName', cell: ({ row }) => (
      <div><p>{row.contactName}</p><p className="text-[10px] text-muted-foreground">{row.contactEmail}{row.contactPhone ? ` · ${row.contactPhone}` : ''}</p></div>) },
    { id: 'reminders', header: 'Reminders', accessorKey: 'remindersEnabled', cell: ({ row }) => (row.remindersEnabled === true
      ? <Badge variant="success" className="text-[10px]">On</Badge>
      : row.remindersEnabled === false
        ? <div><Badge variant="secondary" className="text-[10px]">Opted out</Badge>{row.remindersReason && <p className="text-[10px] text-muted-foreground mt-0.5">{row.remindersReason}</p>}</div>
        : <Badge variant="warning" className="text-[10px]">Not chosen</Badge>) },
    { id: 'projects', header: 'Projects', accessorKey: 'projectCount', align: 'center', cell: ({ row }) => `${row.openProjectCount} open / ${row.projectCount}` },
    { id: 'status', header: 'Status', accessorKey: 'status', sortable: true, cell: ({ value }) => <Badge variant={value === 'Active' ? 'success' : 'secondary'}>{value}</Badge> },
    ...(canManage ? [{
      id: 'actions', header: 'Actions', align: 'right' as const, cell: ({ row }: { row: Client }) => (
        <div className="flex justify-end gap-1">
          <Button aria-label={`Edit ${row.name}`} variant="ghost" size="sm" onClick={() => setEditing(row)}><Edit className="h-3.5 w-3.5" /></Button>
          <Button aria-label={`${row.status === 'Active' ? 'Deactivate' : 'Reactivate'} ${row.name}`} variant="ghost" size="sm" onClick={() => toggle.mutate(row)}>
            <Power className={`h-3.5 w-3.5 ${row.status === 'Active' ? 'text-destructive' : 'text-emerald-600'}`} />
          </Button>
        </div>
      ),
    }] : []),
  ];

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: 'Projects', href: '/projects' }, { label: 'Clients' }]} />
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-foreground">Clients</h1>
          <p className="text-xs text-muted-foreground mt-1">Billing entities: GST registration and state for domestic clients, country and currency for export clients.</p>
        </div>
        {canManage && <Button className="gap-1.5" onClick={() => setCreating(true)}><Plus className="h-4 w-4" /> New Client</Button>}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 border rounded-xl bg-card shadow-2xs">
        <Input aria-label="Search clients" placeholder="Search name, GSTIN or contact..." value={search} onChange={(e) => setSearch(e.target.value)} icon={<Search className="h-4 w-4" />} />
        <Select aria-label="Client type" value={type} options={[{ value: '', label: 'All types' }, { value: 'Domestic', label: 'Domestic' }, { value: 'Export', label: 'Export' }]} onChange={(e) => setType(e.target.value)} />
        <Select aria-label="Client status" value={status} options={[{ value: '', label: 'All statuses' }, { value: 'Active', label: 'Active' }, { value: 'Inactive', label: 'Inactive' }]} onChange={(e) => setStatus(e.target.value)} />
      </div>
      <StateView isLoading={clients.isLoading} isError={clients.isError} errorMessage={clients.error instanceof Error ? clients.error.message : undefined}
        isEmpty={rows.length === 0} emptyTitle="No Clients Found" emptyMessage={(clients.data ?? []).length ? 'No client matches these filters.' : 'No clients have been added yet.'}
        onRetry={() => { void clients.refetch(); }}>
        <EnterpriseDataTable data={rows} columns={columns} getRowId={(r) => r.id} />
      </StateView>
      {(creating || editing) && <ClientFormDrawer isOpen client={editing} onClose={() => { setCreating(false); setEditing(null); }} />}
    </div>
  );
};

export default ClientListPage;
