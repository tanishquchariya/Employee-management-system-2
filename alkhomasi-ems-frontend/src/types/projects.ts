/** Clients, projects, assignments and timesheets, as served by /api/v1/clients, /projects and /timesheets. */

export type ClientType = 'Domestic' | 'Export';
export type ClientStatus = 'Active' | 'Inactive';
export type GstStatus = 'Registered' | 'Unregistered' | 'NotApplicable';

export interface BillingAddress {
  line1: string;
  line2: string;
  city: string;
  state: string | null;
  stateCode: string | null;
  postalCode: string;
}

export interface Client {
  id: string;
  name: string;
  legalName: string;
  type: ClientType;
  gstin: string | null;
  pan: string | null;
  gstStatus: GstStatus;
  billingAddress: BillingAddress;
  country: string;
  currency: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  paymentTermsDays: number;
  /* Payment reminders: null when never decided (an existing client before migration 018). */
  remindersEnabled: boolean | null;
  remindersReason: string;
  remindersChangedBy: string | null;
  remindersChangedAt: string | null;
  status: ClientStatus;
  projectCount: number;
  openProjectCount: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ClientInput {
  name: string;
  legalName: string;
  type: ClientType;
  gstin: string | null;
  pan: string | null;
  billingAddress: { line1: string; line2: string; city: string; state: string | null; postalCode: string };
  country: string;
  currency: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  paymentTermsDays: number | null;
  remindersEnabled: boolean;
  remindersReason: string;
}

export interface ClientOption {
  id: string;
  name: string;
  type: ClientType;
  currency: string;
  country: string;
  gstStatus: GstStatus;
}

export type BillingModel = 'TimeAndMaterials' | 'FixedPrice' | 'Retainer';
export type ProjectStatus = 'Draft' | 'Active' | 'OnHold' | 'Completed' | 'Cancelled';
export type MilestoneStatus = 'Pending' | 'InProgress' | 'Completed' | 'Invoiced';

export interface Milestone {
  id: string;
  name: string;
  description: string;
  dueDate: string;
  amount?: number | null;
  percentage?: number | null;
  /** Stated amount, or its percentage of the contract value; absent without money visibility. */
  resolvedAmount?: number | null;
  status: MilestoneStatus;
  completedOn: string | null;
  completedBy?: string | null;
  invoiceRef?: string | null;
}

export interface DefaultRate {
  designation: string;
  hourlyRate: number;
}

export interface Project {
  id: string;
  code: string;
  name: string;
  description: string;
  clientId: string;
  clientName: string;
  clientType: ClientType | null;
  clientStatus: ClientStatus | null;
  clientGstStatus: GstStatus | null;
  billingModel: BillingModel;
  currency: string;
  startDate: string;
  endDate: string | null;
  status: ProjectStatus;
  allowedTransitions: ProjectStatus[];
  projectManagerId: string;
  projectManagerName: string;
  projectManagerCode: string;
  departmentId: string | null;
  departmentName: string | null;
  sacCode: string | null;
  plannedHours: number | null;
  notes: string;
  canManage: boolean;
  canApprove: boolean;
  /** False when the caller may not see contract values and rates; the money fields are then absent. */
  showsFinancials: boolean;
  contractValue?: number | null;
  retainer?: { monthlyAmount: number; billingDay: number } | null;
  defaultRates?: DefaultRate[];
  milestones: Milestone[];
  activationProblems: string[];
  invoicingProblems: string[];
  teamSize: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectInput {
  name: string;
  clientId: string;
  description: string;
  billingModel: BillingModel;
  currency: string | null;
  startDate: string;
  endDate: string | null;
  projectManagerId: string;
  departmentId: string | null;
  sacCode: string | null;
  contractValue: number | null;
  retainer: { monthlyAmount: number; billingDay: number } | null;
  defaultRates: DefaultRate[];
  plannedHours: number | null;
  notes: string;
}

export interface ProjectFilters {
  status?: ProjectStatus;
  billingModel?: BillingModel;
  clientId?: string;
  managerId?: string;
  search?: string;
}

export interface ManagerOption {
  id: string;
  name: string;
  employeeCode: string;
  designation: string;
  role: string;
}

export type AssignmentState = 'Upcoming' | 'Active' | 'Ended';

export interface Assignment {
  id: string;
  projectId: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  designation: string;
  employeeStatus: string | null;
  role: string;
  allocationPercent: number;
  startDate: string;
  endDate: string | null;
  effectiveEndDate: string | null;
  billable: boolean;
  state: AssignmentState;
  loggedHours: number;
  approvedHours: number;
  billingRate?: number | null;
  effectiveRate?: number | null;
  rateSource?: 'assignment' | 'designation' | null;
  rateMissing?: boolean;
}

export interface AssignmentInput {
  employeeId?: string;
  role: string;
  allocationPercent: number;
  startDate: string;
  endDate: string | null;
  billable: boolean;
  billingRate: number | null;
}

export interface EmployeeAssignment {
  id: string;
  projectId: string;
  projectCode: string;
  projectName: string;
  projectStatus: ProjectStatus | null;
  clientName: string;
  role: string;
  allocationPercent: number;
  startDate: string;
  endDate: string | null;
  effectiveEndDate: string | null;
  billable: boolean;
  state: AssignmentState;
}

export interface MilestoneInput {
  name: string;
  description: string;
  dueDate: string;
  amount: number | null;
  percentage: number | null;
}

export interface ProjectHours {
  projectId: string;
  plannedHours: number | null;
  totals: { logged: number; submitted: number; approved: number; invoiced: number; draft: number; rejected: number };
  burnPercent: number | null;
  people: {
    employeeId: string; employeeName: string; employeeCode: string; designation: string;
    logged: number; submitted: number; approved: number; invoiced: number;
    weeks: { weekStart: string; status: TimesheetLineStatus; hours: number }[];
  }[];
  weeks: { weekStart: string; weekEnd: string; logged: number; approved: number }[];
  issues: string[];
}

export interface ProjectActivity {
  id: string;
  action: string;
  description: string;
  actorName: string;
  actorRole: string;
  severity: string;
  createdAt: string;
}

export interface ProjectSummary {
  managedActive: number | null;
  pendingApprovals: number | null;
  activeAssignments: number | null;
}

export type TimesheetLineStatus = 'Draft' | 'Submitted' | 'Approved' | 'Rejected';

export interface TimesheetEntry {
  date: string;
  hours: number;
  note: string;
}

export interface TimesheetLine {
  id: string;
  projectId: string;
  projectCode: string;
  projectName: string;
  status: TimesheetLineStatus;
  entries: TimesheetEntry[];
  totalHours: number;
  note: string;
  submittedAt: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionComment: string;
  invoicedHours: number;
  invoiceRef: string | null;
}

export interface DayWarning {
  date: string;
  kind: 'absent' | 'leave';
  detail: string;
}

export interface AssignableProject {
  projectId: string;
  code: string;
  name: string;
  status: ProjectStatus;
  clientName: string;
  billingModel: BillingModel;
  assignments: { id: string; role: string; allocationPercent: number; startDate: string; endDate: string | null }[];
  openDays: string[];
}

export interface TimesheetWeek {
  weekStart: string;
  weekEnd: string;
  today: string;
  days: string[];
  timesheet: { id: string; weekStart: string; weekEnd: string; totalHours: number; lines: TimesheetLine[] } | null;
  projects: AssignableProject[];
  warnings: DayWarning[];
}

export interface TimesheetWeekStatus {
  weekStart: string;
  weekEnd: string;
  assignedProjects: number;
  totalHours: number;
  lines: { projectCode: string; status: TimesheetLineStatus; hours: number }[];
  counts: Record<TimesheetLineStatus, number>;
}

export interface ApprovalRow {
  timesheetId: string;
  lineId: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  projectId: string;
  projectCode: string;
  projectName: string;
  weekStart: string;
  weekEnd: string;
  status: TimesheetLineStatus;
  entries: TimesheetEntry[];
  totalHours: number;
  note: string;
  submittedAt: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionComment: string;
  invoicedHours: number;
  /** Hours held by a draft invoice (they cannot be reopened until released). */
  reservedHours?: number;
  warnings: DayWarning[];
}

export interface SaveTimesheetLine {
  projectId: string;
  note: string;
  entries: { date: string; hours: number; note: string }[];
}
