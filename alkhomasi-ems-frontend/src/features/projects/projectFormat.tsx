import React from 'react';
import { formatCurrency, formatDate } from '../../lib/utils';
import { shiftDateKey } from '../../config/locale';
import type { BillingModel, ProjectStatus, MilestoneStatus, TimesheetLineStatus, GstStatus, AssignmentState } from '../../types/projects';

type Variant = 'default' | 'secondary' | 'destructive' | 'success' | 'warning' | 'info' | 'outline';

export const BILLING_MODEL_LABEL: Record<BillingModel, string> = {
  TimeAndMaterials: 'Time & Materials',
  FixedPrice: 'Fixed Price',
  Retainer: 'Retainer',
};

export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  Draft: 'Draft',
  Active: 'Active',
  OnHold: 'On Hold',
  Completed: 'Completed',
  Cancelled: 'Cancelled',
};

export const projectStatusVariant = (s: ProjectStatus): Variant =>
  ({ Draft: 'outline', Active: 'success', OnHold: 'warning', Completed: 'info', Cancelled: 'secondary' } as const)[s];

export const MILESTONE_STATUS_LABEL: Record<MilestoneStatus, string> = {
  Pending: 'Pending', InProgress: 'In Progress', Completed: 'Completed', Invoiced: 'Invoiced',
};
export const milestoneStatusVariant = (s: MilestoneStatus): Variant =>
  ({ Pending: 'outline', InProgress: 'warning', Completed: 'success', Invoiced: 'info' } as const)[s];

export const lineStatusVariant = (s: TimesheetLineStatus): Variant =>
  ({ Draft: 'outline', Submitted: 'warning', Approved: 'success', Rejected: 'destructive' } as const)[s];

export const assignmentStateVariant = (s: AssignmentState): Variant =>
  ({ Upcoming: 'outline', Active: 'success', Ended: 'secondary' } as const)[s];

export const GST_STATUS_LABEL: Record<GstStatus, string> = {
  Registered: 'GST Registered',
  Unregistered: 'Unregistered',
  NotApplicable: 'Export (no GST)',
};
export const gstStatusVariant = (s: GstStatus): Variant =>
  ({ Registered: 'success', Unregistered: 'warning', NotApplicable: 'info' } as const)[s];

/**
 * An amount in a project's own currency. INR prints as ₹ with Indian grouping;
 * an export currency prints its ISO code and is marked as a foreign-currency
 * figure so it is never read as rupees. A missing amount is "—".
 */
export const Money: React.FC<{ amount: number | null | undefined; currency: string; className?: string }> = ({ amount, currency, className }) => {
  if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) return <span className={className}>—</span>;
  const text = formatCurrency(Number(amount), currency);
  if (currency === 'INR') return <span className={className}>{text}</span>;
  return <span className={className} data-foreign-currency={currency} title={`Billed in ${currency}`}>{text}</span>;
};

/** A currency code shown as a label (e.g. on a client), tagged like a foreign amount when it is not INR. */
export const CurrencyCode: React.FC<{ currency: string; className?: string }> = ({ currency, className }) => (
  currency === 'INR'
    ? <span className={className}>INR (₹)</span>
    : <span className={className} data-foreign-currency={currency}>{currency}</span>
);

export const dateOrDash = (d: string | null | undefined, missing = '—') => (d ? formatDate(d) : missing);

export const hoursText = (h: number | null | undefined) => (h === null || h === undefined ? '—' : `${Number(h.toFixed(2))} h`);

/** Weekday and DD/MM for a timesheet column header. */
export function dayHeader(dateKey: string): { weekday: string; date: string } {
  const [y, m, d] = dateKey.split('-').map(Number);
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return { weekday, date: `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}` };
}

/** Monday of the week a date key falls in (calendar arithmetic, no time zone involved). */
export function mondayOf(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const back = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  return shiftDateKey(dateKey, -back);
}
