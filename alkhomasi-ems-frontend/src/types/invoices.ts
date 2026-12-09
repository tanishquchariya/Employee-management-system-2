/* Invoicing: the API's shapes (modules/invoices on the server). Money is in the invoice currency unless named Inr. */

export type InvoiceStatus = 'Draft' | 'PendingApproval' | 'Approved' | 'Issued' | 'PartiallyPaid' | 'Paid' | 'Cancelled';
export type InvoiceKind = 'TaxInvoice' | 'ExportInvoice';
export type SupplyType = 'B2B' | 'B2C' | 'Export';
export type TaxRegime = 'IntraState' | 'InterState' | 'Export';
export type LineKind = 'Hours' | 'Milestone' | 'Retainer' | 'Manual';
export type PaymentMode = 'NEFT' | 'RTGS' | 'IMPS' | 'Cheque' | 'UPI' | 'SWIFT' | 'Other';
export type DraftSource = 'Hours' | 'Milestones' | 'Retainer' | 'Manual';
export type CreditNoteStatus = 'PendingApproval' | 'Approved' | 'Issued' | 'Cancelled';
export type CreditNoteType = 'Full' | 'Partial';

export interface Problem { field: string; message: string }

export interface Party {
  name: string;
  legalName: string;
  gstin: string | null;
  pan: string | null;
  address: { line1: string; line2: string; city: string; state: string | null; stateCode: string | null; postalCode: string; country: string };
  contactName: string;
  contactEmail: string;
  type: string | null;
}

export interface InvoiceLine {
  id: string;
  kind: LineKind;
  description: string;
  sacCode: string | null;
  quantity: number;
  unit: string;
  rate: number;
  rateSource: string | null;
  amount: number;
  basis: string;
  employeeName: string | null;
  milestoneId: string | null;
  retainerPeriod: string | null;
  manualReason: string | null;
  taxRate: number | null;
  cgst: number | null;
  sgst: number | null;
  igst: number | null;
  taxBlocked: string | null;
  credited?: { taxable: number; cgst: number; sgst: number; igst: number };
}

export interface InvoiceTotals {
  taxable: number;
  cgst: number | null;
  sgst: number | null;
  igst: number | null;
  totalTax: number | null;
  roundOff: number | null;
  total: number | null;
  totalInr: number | null;
}

export interface Payment {
  id: string;
  date: string;
  amount: number;
  mode: PaymentMode;
  reference: string;
  bankCharges: number | null;
  inrRealised: number | null;
  note: string;
  recordedBy: string;
  recordedAt: string;
}

export interface TdsEntry {
  id: string;
  section: string;
  ratePercent: number;
  amount: number;
  deductedOn: string;
  certificateStatus: 'Pending' | 'Received';
  quarter: string | null;
  certificateReceivedOn: string | null;
  note: string;
  recordedBy: string;
}

export interface Actor { by: string | null; byId: string | null; at: string | null }

export interface TrailEntry { action: string; fromStatus: string | null; toStatus: string | null; note: string; by: string; at: string }

export interface InvoiceCreditNoteRef {
  id: string; number: string | null; status: CreditNoteStatus; type: CreditNoteType; reason: string; total: number; creditNoteDate: string | null;
}

export interface Invoice {
  id: string;
  number: string | null;
  financialYear: string | null;
  status: InvoiceStatus;
  kind: InvoiceKind;
  supplyType: SupplyType;
  projectId: string;
  clientId: string;
  projectCode: string;
  projectName: string;
  billingModel: string;
  currency: string;
  periodFrom: string | null;
  periodTo: string | null;
  retainerPeriod: string | null;
  supplier: Party;
  recipient: Party;
  placeOfSupply: { stateCode: string | null; stateName: string | null; country: string | null };
  taxRegime: TaxRegime | null;
  lines: InvoiceLine[];
  lineCount?: number;
  totals: InvoiceTotals;
  taxComplete: boolean;
  exchangeRate: { rate: number | null; source: string | null; asOf: string | null; enteredBy: string | null; enteredAt: string | null };
  lut: { arn: string | null; validFrom: string | null; validTo: string | null };
  bank: { accountName: string | null; bankName: string | null; accountNumber: string | null; ifsc: string | null; branch: string | null; swift: string | null };
  invoiceDate: string | null;
  dueDate: string | null;
  paymentTermsDays: number | null;
  notes: string;
  payments: Payment[];
  tds: TdsEntry[];
  amountPaid: number;
  tdsTotal: number;
  creditedTotal: number;
  balanceDue: number | null;
  eInvoice: { status: 'NotApplicable' | 'Pending' | 'Generated' | 'Cancelled'; irn: string | null; ackNo: string | null; ackDate: string | null };
  emails?: { to: string; at: string; by: string }[];
  drafted: Actor;
  submitted: Actor;
  approved: Actor;
  issued: Actor;
  cancelled: Actor;
  cancelReason: string | null;
  trail: TrailEntry[];
  overdue: boolean;
  daysOverdue: number;
  amountInWords: string | null;
  balanceInWords: string | null;
  issueBlockers?: Problem[];
  creditNotes?: InvoiceCreditNoteRef[];
  can: {
    edit: boolean; submit: boolean; returnToDraft: boolean; approve: boolean; issue: boolean; cancel: boolean; setExchangeRate: boolean;
    recordPayment: boolean; recordTds: boolean; creditNote: boolean; email: boolean; manageReminders?: boolean;
  };
  reminderPause?: ReminderPause;
  reminderFlags?: ReminderFlags;
  createdAt: string;
}

/* ── Payment reminders ── */
export interface ReminderFlags { paused: boolean; noContactEmail: boolean; clientOptedOut: boolean; clientPreferenceUnset: boolean }
export interface ReminderPause {
  paused: boolean; reason: string | null; by: string | null; at: string | null;
  resumedBy?: string | null; resumedAt?: string | null; resumeReason?: string | null;
}
export type ReminderStatus = 'Claimed' | 'Sent' | 'Failed' | 'Skipped';
export interface ReminderRow {
  id: string; step: string; kind: 'before' | 'overdue' | 'repeat' | 'manual'; offsetDays: number | null; scheduledFor: string;
  status: ReminderStatus; code: string | null; reason: string; retryable: boolean; triggeredBy: 'schedule' | 'user'; requestedBy: string | null;
  recipients: { to: string[]; cc: string[]; notes: string[] }; subject: string; messageId: string | null;
  sentAt: string | null; sentOn: string | null; attemptCount: number; createdAt: string; finishedAt: string | null;
}
export interface ReminderOverview {
  invoiceId: string; number: string; dueDate: string; today: string; sendTimeIST: string;
  schedule: { step: string; kind: string; offsetDays: number; date: string; status: ReminderStatus | null }[];
  next: { step: string; date: string; catchUp: boolean } | null;
  stop: { code: string; reason: string } | null;
  pause: ReminderPause;
  client: { id: string; name: string; remindersEnabled: boolean | null; remindersReason: string; contactEmail: string } | null;
  recipients: { to: string[]; cc: string[]; notes: string[]; problem: { code: string; reason: string } | null };
  history: ReminderRow[];
  delivery: { mail: { configured: boolean; reasons: string[] } };
  can: { manage: boolean; pause: boolean; resume: boolean; sendNow: boolean; sendNowBlockedReason: string | null };
}
export interface ReminderDeliveryStatus {
  available: boolean; reasons: string[]; warnings: string[]; workerOnline: boolean; lastHeartbeatAt: string | null;
  mail: { configured: boolean; reasons: string[] };
}

export interface InvoiceListTotals {
  count: number;
  byCurrency: { currency: string; count: number; invoiced: number; outstanding: number }[];
  outstandingInr: number;
  outstandingInrComplete: boolean;
  overdueCount: number;
}

export interface InvoiceFilters {
  status?: InvoiceStatus | '';
  clientId?: string;
  projectId?: string;
  overdue?: boolean;
  fy?: string;
  search?: string;
}

export interface ManualLineInput { description: string; sacCode: string; quantity: number; unit: string; rate: number; reason: string }

export interface DraftInput {
  projectId: string;
  source: DraftSource;
  periodFrom?: string | null;
  periodTo?: string | null;
  milestoneIds?: string[];
  retainerPeriod?: string | null;
  manualLines?: ManualLineInput[];
  notes?: string;
}

export interface UnbilledPerson {
  employeeId: string; employeeName: string; employeeCode: string; designation: string; rate: number; rateSource: string | null;
  hours: number; amount: number; firstDate: string; lastDate: string; weeks: number;
}

export interface Unbilled {
  projectId: string;
  billingModel: 'TimeAndMaterials' | 'FixedPrice' | 'Retainer';
  currency: string;
  sacCode: string | null;
  hours?: {
    people: UnbilledPerson[];
    missingRates: { employeeId: string; employeeName: string; employeeCode: string; hours: number }[];
    nonBillableHours: number;
    pendingApprovalHours: number;
    totalHours: number;
    totalValue: number | null;
    firstDate: string | null;
    lastDate: string | null;
  };
  milestones?: { id: string; name: string; completedOn: string | null; amount: number | null; percentage: number | null }[];
  milestonesValue?: number | null;
  retainerPeriods?: { period: string; billingDate: string; amount: number; invoiced: boolean; invoiceNumber: string | null; invoiceStatus: string | null }[];
}

export interface PaymentInput { date: string; amount: number; mode: PaymentMode; reference: string; bankCharges: number | null; inrRealised: number | null; note: string }
export interface TdsInput {
  section: string; ratePercent: number; amount: number; deductedOn: string; certificateStatus: 'Pending' | 'Received'; quarter: string | null; note: string;
}

export interface CreditNote {
  id: string;
  number: string | null;
  financialYear: string | null;
  status: CreditNoteStatus;
  type: CreditNoteType;
  invoiceId: string;
  invoiceNumber: string;
  invoiceDate: string;
  projectId: string;
  clientId: string;
  clientName: string;
  projectCode: string;
  currency: string;
  taxRegime: TaxRegime;
  reason: string;
  lines: { invoiceLineId: string; description: string; sacCode: string | null; amount: number; cgst: number; sgst: number; igst: number }[];
  totals: { taxable: number; cgst: number; sgst: number; igst: number; totalTax: number; roundOff: number; total: number; totalInr: number | null };
  creditNoteDate: string | null;
  created: Actor;
  approved: Actor;
  issued: Actor;
  amountInWords: string;
  trail: TrailEntry[];
  can: { approve: boolean; issue: boolean; cancel: boolean };
}

export interface Receivables {
  asOf: string;
  totalInr: number;
  overdueInr: number;
  overdueCount: number;
  buckets: { key: string; label: string; count: number; amountInr: number }[];
  invoices: {
    id: string; number: string; clientId: string; clientName: string; projectCode: string; invoiceDate: string; dueDate: string; currency: string;
    total: number; balanceDue: number; balanceInr: number | null; ageDays: number; bucket: string; overdue: boolean; daysOverdue: number; status: InvoiceStatus;
    reminderFlags?: ReminderFlags;
  }[];
  clients: { clientId: string; clientName: string; totalInr: number; buckets: Record<string, number> }[];
  unconverted: string[];
}

export interface InvoicingSummary {
  finance: {
    outstandingInr: number; openCount: number; overdueCount: number; pendingApprovalCount: number; awaitingIssueCount: number; draftCount: number; unconvertedCount: number;
  } | null;
  projectManager: {
    projects: number; unbilledHours: number; missingRateHours: number; completedMilestones: number; retainerMonths: number;
    unbilledValue: { currency: string; value: number }[]; draftCount: number;
  } | null;
}

export interface InvoicingConfig {
  gst: {
    confirmed: boolean; source: string; origin: string; signedOffBy: string | null; signedOffAt: string | null;
    rates: { sacCode: string; description: string; ratePercent: number | null }[];
    problems: Problem[];
  };
  supplier: Party & { stateName: string | null; problems: Problem[] };
  prefixes: { invoicePrefix: string; creditNotePrefix: string; problems: Problem[] };
  lut: { arn: string | null; validFrom: string | null; validTo: string | null; problems: Problem[] };
  bank: { problems: Problem[]; exportProblems: Problem[] };
  eInvoicing: { configured: boolean };
  reminders?: { financeEmail: string | null; problems: Problem[]; delivery: ReminderDeliveryStatus };
}

export interface RenderedDocument { html: string; fileName: string }
/** A file the server rendered (an invoice or credit note PDF), with the name it gave it. */
export interface DownloadedFile { blob: Blob; fileName: string }
