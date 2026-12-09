export type EmploymentType = 'Full-Time' | 'Part-Time' | 'Contract' | 'Intern';
/*
 * `On Leave` is long leave only (maternity, sabbatical); `Notice Period` is
 * resigned but still working; `Separated` is terminal. Probation is a flag and
 * project allocation is a separate field.
 */
export type EmploymentStatus = 'Active' | 'On Leave' | 'Notice Period' | 'Separated';
export type SeparationReason = 'Resigned' | 'Terminated' | 'Absconded' | 'Retired';
export type AllocationStatus = 'Allocated' | 'Bench';

export const EMPLOYMENT_STATUSES: readonly EmploymentStatus[] = ['Active', 'On Leave', 'Notice Period', 'Separated'];
export const SEPARATION_REASONS: readonly SeparationReason[] = ['Resigned', 'Terminated', 'Absconded', 'Retired'];
export const ALLOCATION_STATUSES: readonly AllocationStatus[] = ['Allocated', 'Bench'];

/** The backend's designation grade enum. */
export type DesignationLevel = 'Entry' | 'Junior' | 'Mid' | 'Senior' | 'Lead' | 'Executive';
export type DesignationStatus = 'Active' | 'Inactive';

/**
 * A designation as /designations returns it (the backend's presenter).
 * `minSalary`/`maxSalary` are left out for callers without salary access.
 */
export interface DesignationRecord {
  id: string;
  title: string;
  code?: string;
  departmentId: string | null;
  departmentName: string;
  level?: DesignationLevel;
  description?: string;
  minSalary?: number;
  maxSalary?: number;
  status?: DesignationStatus;
  employeeCount?: number;
}

/** The body of POST /designations; PATCH takes any subset of it. */
export interface DesignationInput {
  title: string;
  departmentId: string | null;
  level: DesignationLevel;
  minSalary?: number;
  maxSalary?: number;
  description: string;
  status: DesignationStatus;
}

export interface EmergencyContact {
  name: string;
  relationship: string;
  phone: string;
  alternatePhone?: string;
  address?: string;
}

export const DOCUMENT_CATEGORIES = [
  'Identity', 'Contract', 'Tax & Financial', 'Certification', 'Medical', 'Other',
] as const;
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];

/**
 * A personnel document as the server presents it. Values the record does not
 * hold are null; a legacy reference-only record has `hasFile: false`.
 */
export interface EmployeeDocument {
  id: string;
  name: string;
  category: string | null;
  hasFile: boolean;
  originalName: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  /** ISO timestamp, or a legacy YYYY-MM-DD date, or null. */
  uploadedAt: string | null;
  uploadedByName: string | null;
  /** A legacy record's own web link, when it had one. */
  link: string | null;
}

export interface EmployeeTimelineEvent {
  id: string;
  title: string;
  date: string;
  category: 'onboarding' | 'promotion' | 'payroll' | 'document' | 'appraisal' | 'general';
  description: string;
  author: string;
}

export interface AttendanceLogItem {
  id: string;
  date: string;
  clockIn: string;
  clockOut: string;
  status: 'Present' | 'Late' | 'On Leave' | 'Half Day';
  totalHours: string;
}

export interface Employee {
  id: string;
  /** 'directory' when the API returned only the basic directory fields for this person. */
  accessLevel?: 'directory';
  employeeCode: string;
  firstName: string;
  lastName: string;
  fullName: string;
  email: string;
  phone: string;
  hasPhoto?: boolean;
  departmentId: string;
  departmentName: string;
  designation: string;
  role?: string;
  employmentType: EmploymentType;
  status: EmploymentStatus;
  joinDate: string;
  /** Last working day: actual once Separated, expected during Notice Period. */
  exitDate?: string | null;
  separationReason?: SeparationReason | null;
  /** When notice was given. */
  resignationDate?: string | null;
  /** Null: the organisation default applies. */
  noticePeriodDays?: number | null;
  isProbation?: boolean;
  probationEndDate?: string | null;
  confirmationDate?: string | null;
  /** Null means not recorded — shown as "Not set". */
  allocationStatus?: AllocationStatus | null;
  dateOfBirth: string;
  gender: 'Male' | 'Female' | 'Other';
  location: string;
  managerId?: string;
  managerName?: string;
  baseSalary: number;
  skills: string[];
  emergencyContact: EmergencyContact;
  documents: EmployeeDocument[];
  address: string;
  notes?: string;

  // Extended Profile Tabs Data
  maritalStatus?: string;
  bloodGroup?: string;
  nationality?: string;
  workShift?: string;
  
  // Payroll details
  payFrequency?: 'Monthly' | 'Bi-Weekly' | 'Weekly';
  bankName?: string;
  accountNumber?: string;
  ifsc?: string;

  /*
   * Indian statutory identifiers. Optional: employees already on file predate
   * these fields, and the API requires them only for a new hire.
   */
  pan?: string;
  uan?: string;
  esicNumber?: string;

  /**
   * Whether the ENHANCED ESI gross-wage eligibility limit applies (₹25,000
   * rather than ₹21,000). Three-valued: `null` means not determined.
   *
   * Between the two limits it decides whether the employee is in ESI at all,
   * so the payroll engine REFUSES to compute a payslip for anyone in that band
   * while it is `null` rather than assuming the answer that removes coverage.
   *
   * Part of the contract, and deliberately NOT on a form yet: no statutory
   * identifier is editable in this UI today (PAN, UAN and the ESIC number are
   * all read-only here), and a disability-adjacent control is not something to
   * add on the way past. See the report of 2026-09-25.
   */
  esiEnhancedWageLimit?: boolean | null;
  /** Last four digits only — the full Aadhaar is never stored or transmitted. */
  aadhaarLast4?: string;
  city?: string;
  state?: string;
  pinCode?: string;
  allowances?: number;
  deductions?: number;

  // Attendance summary & logs
  attendanceSummary?: {
    presentDays: number;
    totalDays: number;
    lateDays: number;
    leaveDays: number;
    overtimeHours: number;
  };
  recentAttendanceLogs?: AttendanceLogItem[];

  // Performance details
  performanceScore?: number; // 1 to 5
  okrProgress?: number; // 0 to 100%
  managerFeedback?: string;
  keyStrengths?: string[];
  upcomingGoals?: string[];

  // Timeline events
  timeline?: EmployeeTimelineEvent[];
}

export interface EmployeeFilterParams {
  search?: string;
  departmentId?: string;
  role?: string;
  status?: EmploymentStatus | 'All';
  employmentType?: EmploymentType | 'All';
  allocationStatus?: AllocationStatus | 'NotSet' | 'All';
  isProbation?: 'true' | 'false';
  page: number;
  limit: number;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

