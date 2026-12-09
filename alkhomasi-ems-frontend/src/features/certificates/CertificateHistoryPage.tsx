import React, { useState } from 'react';
import { ModalLayer } from '../../components/ui/ModalLayer';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { History, ShieldCheck, ShieldX, ShieldAlert, Clock, Search, Printer, FileText } from 'lucide-react';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { useToast } from '../../context/ToastContext';
import { formatDate } from '../../lib/utils';
import { EnterpriseDataTable } from '../../components/ui/EnterpriseDataTable';
import { queryKeys } from '../../lib/queryKeys';
import {
  certificateService,
  CertificateLog,
  CertificateStatus,
  EffectiveStatus,
} from '../../services/certificate.service';
import { DataLoadError } from '../../components/common/StateView';

/**
 * Verification management — search by certificate ID, see the real status, and
 * mark a credential valid, invalid or revoked.
 *
 * This replaces a read-only "issuance history" table whose Verification column
 * rendered every certificate as "Verified" except a revoked one: the service
 * mapped the backend's four states onto two with
 * `status === 'Revoked' ? 'Revoked' : 'Verified'`, so an **Invalid**
 * certificate, and an offer letter that had **expired**, both displayed as
 * verified. The four states are the backend's, unmapped.
 */

const STATUS_STYLE: Record<EffectiveStatus, { icon: React.ReactNode; variant: 'default' | 'secondary' | 'destructive' | 'outline'; label: string }> = {
  Valid: { icon: <ShieldCheck className="h-3 w-3" />, variant: 'default', label: 'Valid' },
  Invalid: { icon: <ShieldAlert className="h-3 w-3" />, variant: 'destructive', label: 'Invalid' },
  Revoked: { icon: <ShieldX className="h-3 w-3" />, variant: 'destructive', label: 'Revoked' },
  Expired: { icon: <Clock className="h-3 w-3" />, variant: 'secondary', label: 'Expired' },
};

export const CertificateHistoryPage: React.FC = () => {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [pending, setPending] = useState<{ log: CertificateLog; status: CertificateStatus } | null>(null);
  const [reason, setReason] = useState('');

  const { data: logs = [], isError: logsFailed, refetch: refetchLogs } = useQuery({
    queryKey: [...queryKeys.certificates.history(), search],
    queryFn: () => certificateService.getLogs(search.trim() ? { search: search.trim() } : {}),
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status, why }: { id: string; status: CertificateStatus; why: string }) =>
      certificateService.setStatus(id, status, why),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.certificates.history() });
      toast.success('Status updated', `${updated.certificateNumber} is now ${updated.status.toLowerCase()}.`);
      setPending(null);
      setReason('');
    },
    onError: (err: unknown) => {
      toast.error('Not updated', err instanceof Error ? err.message : 'The change was refused.');
    },
  });

  /**
   * Opens the certificate in a print-styled window.
   *
   * The control this replaces raised a success toast reading "Downloaded
   * {cert}.pdf" and downloaded nothing — the fifth control found in this
   * codebase reporting an action it did not perform. This one fetches the
   * record, writes the frozen `renderedBody` into a window, and calls print;
   * the browser's own "Save as PDF" is the download.
   *
   * The PDF is a convenience rendering and not the artefact: the authority is
   * the frozen body on the record and the verification page that serves it,
   * which is why the printed sheet carries the verification code rather than
   * claiming anything on its own.
   */
  const printCertificate = async (log: CertificateLog) => {
    try {
      const full = await certificateService.getById(log.id);
      const win = window.open('', '_blank', 'width=900,height=1200');
      if (!win) {
        toast.error('Blocked', 'Your browser blocked the print window. Allow pop-ups for this site and try again.');
        return;
      }
      const escape = (text: string) =>
        text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
      win.document.write(`<!doctype html><html><head><title>${escape(full.certificateNumber)}</title>
        <style>
          @page { margin: 20mm; }
          body { font-family: Georgia, 'Times New Roman', serif; line-height: 1.7; color: #111; }
          .body { white-space: pre-wrap; font-size: 13pt; }
          .meta { margin-top: 28mm; padding-top: 6mm; border-top: 1px solid #bbb; font-size: 9pt; color: #555; font-family: system-ui, sans-serif; }
        </style></head><body>
        <div class="body">${escape(full.renderedBody)}</div>
        <div class="meta">
          Certificate ${escape(full.certificateNumber)} &middot; issued ${escape(full.issuedDate)} &middot;
          status ${escape(full.effectiveStatus)}.<br/>
          This sheet is a printed copy. The authoritative record is held by ${escape(full.issuedByName || 'the issuing organisation')} and can be checked online.
        </div></body></html>`);
      win.document.close();
      win.focus();
      win.print();
    } catch (err) {
      toast.error('Could not open', err instanceof Error ? err.message : 'The certificate could not be loaded.');
    }
  };

  return (
    <div className="space-y-6">
      <DataLoadError show={logsFailed} what="Issued certificates" onRetry={() => { void refetchLogs(); }} />
      <Breadcrumbs
        items={[
          { label: 'Certificates', href: '/certificates/templates' },
          { label: 'Verification Management' },
        ]}
      />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground tracking-tight flex items-center gap-2">
            <History className="h-6 w-6 text-primary" />
            Verification Management
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Every issued credential, its current status, and the record of who changed it.
          </p>
        </div>
        <div className="relative w-full sm:w-80">
          <Search aria-hidden="true" className="absolute z-10 pointer-events-none left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by certificate ID or recipient…"
            className="w-full bg-background border border-input rounded-2xl pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
          />
        </div>
      </div>

      <EnterpriseDataTable
        data={logs}
        columns={[
          {
            id: 'certificateNumber',
            header: 'Certificate ID',
            accessorKey: 'certificateNumber',
            sortable: true,
            cell: ({ value }: { value: string }) => <span className="font-mono font-bold text-primary">{value}</span>,
          },
          {
            id: 'subjectName',
            header: 'Recipient',
            accessorKey: 'subjectName',
            sortable: true,
            cell: ({ row }: { row: CertificateLog }) => (
              <div>
                <p className="font-semibold text-foreground">{row.subjectName}</p>
                <p className="text-[10px] text-muted-foreground">
                  {row.subjectType}
                  {row.employeeCode ? ` · ${row.employeeCode}` : ''}
                </p>
              </div>
            ),
          },
          {
            id: 'type',
            header: 'Document',
            accessorKey: 'type',
            sortable: true,
            cell: ({ row }: { row: CertificateLog }) => (
              <div>
                <p className="text-foreground">{row.type}</p>
                <p className="text-[10px] text-muted-foreground">{row.templateName}</p>
              </div>
            ),
          },
          {
            id: 'issuedDate',
            header: 'Issued',
            accessorKey: 'issuedDate',
            sortable: true,
            cell: ({ row }: { row: CertificateLog }) => (
              <div>
                <p className="text-muted-foreground">{formatDate(row.issuedDate)}</p>
                {row.validUntil && (
                  <p className="text-[10px] text-muted-foreground">valid until {formatDate(row.validUntil)}</p>
                )}
              </div>
            ),
          },
          {
            id: 'issuedByName',
            header: 'Issuer',
            accessorKey: 'issuedByName',
            sortable: true,
            cell: ({ value }: { value: string }) => <span className="text-muted-foreground">{value}</span>,
          },
          {
            id: 'effectiveStatus',
            header: 'Status',
            accessorKey: 'effectiveStatus',
            sortable: true,
            cell: ({ row }: { row: CertificateLog }) => {
              const style = STATUS_STYLE[row.effectiveStatus] ?? STATUS_STYLE.Valid;
              return (
                <div>
                  <Badge variant={style.variant} className="flex items-center gap-1 w-fit text-[10px]">
                    {style.icon}
                    <span>{style.label}</span>
                  </Badge>
                  {row.revokedReason && (
                    <p className="text-[10px] text-muted-foreground mt-1 max-w-[18rem]">{row.revokedReason}</p>
                  )}
                </div>
              );
            },
          },
          {
            id: 'actions',
            header: 'Actions',
            sortable: false,
            cell: ({ row }: { row: CertificateLog }) => (
              <div className="flex items-center justify-end gap-1">
                <Button aria-label="Print or save as PDF" variant="ghost" size="sm" onClick={() => printCertificate(row)} title="Print or save as PDF">
                  <Printer className="h-3.5 w-3.5" />
                </Button>
                {row.hasDocument && (
                  <Button aria-label="Open the signed copy"
                    variant="ghost"
                    size="sm"
                    title="Open the signed copy"
                    onClick={async () => {
                      try {
                        const url = await certificateService.getDocumentUrl(row.id);
                        window.open(url, '_blank', 'noopener,noreferrer');
                      } catch (err) {
                        toast.error('Not available', err instanceof Error ? err.message : 'The signed copy could not be opened.');
                      }
                    }}
                  >
                    <FileText className="h-3.5 w-3.5" />
                  </Button>
                )}
                {row.status !== 'Valid' ? (
                  <Button variant="outline" size="sm" className="text-xs" onClick={() => setPending({ log: row, status: 'Valid' })}>
                    Reinstate
                  </Button>
                ) : (
                  <>
                    <Button variant="outline" size="sm" className="text-xs" onClick={() => setPending({ log: row, status: 'Invalid' })}>
                      Invalid
                    </Button>
                    <Button variant="outline" size="sm" className="text-xs" onClick={() => setPending({ log: row, status: 'Revoked' })}>
                      Revoke
                    </Button>
                  </>
                )}
              </div>
            ),
          },
        ]}
        exportFileName="certificate_verification_register"
        exportTitle="Certificate Verification Register"
        searchPlaceholder="Filter loaded rows…"
      />

      {pending && (
        <ModalLayer onClose={() => setPending(null)} label={`Mark ${pending.log.certificateNumber} ${pending.status.toLowerCase()}`} className="w-full max-w-md rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-4">
            <div>
              <h2 className="text-lg font-black text-foreground">
                Mark {pending.log.certificateNumber} {pending.status.toLowerCase()}
              </h2>
              <p className="text-xs text-muted-foreground mt-1">
                {pending.status === 'Valid'
                  ? 'This credential will verify as valid again to anyone who scans it. The reason is recorded.'
                  : 'Anyone scanning this credential will be told it is ' + pending.status.toLowerCase() + ', with the reason below.'}
              </p>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-foreground block">Reason</label>
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={3}
                className="w-full bg-background border border-input rounded-2xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                placeholder="At least 5 characters. This is recorded against the certificate."
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
              <Button variant="outline" size="sm" className="rounded-xl" onClick={() => { setPending(null); setReason(''); }}>
                Cancel
              </Button>
              <Button
                size="sm"
                className="rounded-xl font-bold"
                disabled={reason.trim().length < 5 || statusMutation.isPending}
                onClick={() => statusMutation.mutate({ id: pending.log.id, status: pending.status, why: reason.trim() })}
              >
                {statusMutation.isPending ? 'Saving…' : 'Confirm'}
              </Button>
            </div>
        </ModalLayer>
      )}
    </div>
  );
};
