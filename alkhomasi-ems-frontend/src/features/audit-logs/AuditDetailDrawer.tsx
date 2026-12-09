import React from 'react';
import { Drawer } from '../../components/ui/Drawer';
import { Badge } from '../../components/ui/Badge';
import { presentChanges, type AuditRow } from '../../utils/auditPresenter';

/**
 * One audit row, in full, with a readable change summary.
 *
 * The change summary is the reason this exists. A row's `changes` field is a
 * nested object, and showing it as raw JSON puts the burden of parsing it on
 * whoever is reading the trail at the moment they least want to — which for an
 * audit log is usually during an incident.
 *
 * It renders over exactly TWO shapes, settled in the backend's
 * `auditRedaction.WITHHELD`, and the two must read differently:
 *
 *   { from, to }                             →  Analyst → Senior Analyst
 *   { changed: true, withheld: 'sensitive' } →  value not recorded (Sensitive)
 *   { changed: true, withheld: 'binary' }    →  value not recorded (Image data)
 *
 * "Not stored because it is an image" and "not stored because of who reads
 * this collection" are different facts. Rendering them identically would teach
 * a reader to assume the stricter one everywhere, and then to wonder why an
 * avatar is treated as sensitive data.
 *
 * A third shape renders as an explicit "unrecognised", not as `[object
 * Object]`. A viewer that silently coerces anything it is handed is how this
 * field came to have four shapes in the first place.
 */

const FieldRow: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="grid grid-cols-3 gap-3 py-2 border-b border-border/50 last:border-0">
    <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</dt>
    <dd className="col-span-2 text-xs text-foreground break-words">{children || <span className="text-muted-foreground">—</span>}</dd>
  </div>
);

export interface AuditDetailDrawerProps {
  row: AuditRow | null;
  onClose: () => void;
}

export const AuditDetailDrawer: React.FC<AuditDetailDrawerProps> = ({ row, onClose }) => {
  const changes = React.useMemo(() => presentChanges(row?.changes), [row]);

  return (
    <Drawer
      isOpen={Boolean(row)}
      onClose={onClose}
      title={row?.action || 'Audit entry'}
      description={row?.timestampLabel}
      width="lg"
    >
      {row && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            {row.outcome === 'Success'
              ? <Badge variant="success" className="text-[10px]">Success</Badge>
              : <Badge variant="destructive" className="text-[10px]">Failure</Badge>}
            <Badge variant="outline" className="text-[10px]">{row.severity}</Badge>
            <Badge variant="outline" className="text-[10px]">{row.module}</Badge>
            {row.failureReason && (
              <span className="font-mono text-[10px] text-muted-foreground">{row.failureReason}</span>
            )}
          </div>

          <p className="text-sm text-foreground">{row.details}</p>

          <section>
            <h3 className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground mb-2">Who</h3>
            <dl>
              <FieldRow label="Actor">{row.actor}</FieldRow>
              <FieldRow label="Role">{row.actorRole}</FieldRow>
              <FieldRow label="Employee ID">{row.actorEmployeeId}</FieldRow>
              <FieldRow label="IP address"><span className="font-mono">{row.ipAddress}</span></FieldRow>
              <FieldRow label="Device">{row.device}</FieldRow>
            </dl>
          </section>

          <section>
            <h3 className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground mb-2">What</h3>
            <dl>
              <FieldRow label="Action"><span className="font-mono">{row.action}</span></FieldRow>
              <FieldRow label="Page"><span className="font-mono">{row.page}</span></FieldRow>
              <FieldRow label="Entity">{row.entityType}</FieldRow>
              <FieldRow label="Entity ID"><span className="font-mono">{row.entityId}</span></FieldRow>
              {/*
                The full ObjectId, displayed and searchable. The decision on
                record was to use it rather than add a sequential activity id,
                because backfilling one onto existing rows means writing to
                audit history — which is what append-only forbids.
              */}
              <FieldRow label="Row ID"><span className="font-mono text-[11px]">{row.id}</span></FieldRow>
              <FieldRow label="Recorded"><span className="font-mono">{row.timestampLabel}</span></FieldRow>
            </dl>
          </section>

          <section>
            <h3 className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground mb-2">
              What changed
            </h3>

            {changes.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No field-level changes were recorded for this entry.
              </p>
            ) : (
              <ul className="space-y-2">
                {changes.map((change) => (
                  <li key={change.field} className="rounded-lg border border-border/60 p-2.5">
                    <p className="font-mono text-[11px] font-bold text-foreground">{change.field}</p>

                    {change.kind === 'diff' && (
                      <p className="mt-1 text-xs text-foreground">
                        <span className="text-muted-foreground line-through">{change.from}</span>
                        <span className="mx-2 text-muted-foreground">→</span>
                        <span className="font-semibold">{change.to}</span>
                      </p>
                    )}

                    {change.kind === 'withheld' && (
                      <p className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                        <Badge variant="outline" className="text-[10px]">{change.badge}</Badge>
                        <span>{change.summary}</span>
                      </p>
                    )}

                    {change.kind === 'unknown' && (
                      <p className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                        <Badge variant="destructive" className="text-[10px]">{change.badge}</Badge>
                        <span>{change.summary}</span>
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </Drawer>
  );
};

export default AuditDetailDrawer;
