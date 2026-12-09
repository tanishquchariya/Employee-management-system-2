export type LeaveType = 'Annual' | 'Sick' | 'Casual' | 'Maternity' | 'Paternity' | 'Unpaid' | 'Compensatory';

/**
 * Mirrors LEAVE_STATUSES on the server. 'Approved' and 'HR Approved' were
 * removed: 'Approved' was written both by a single-tier finalisation and as the
 * terminal state of a two-tier flow, so nothing reading it could tell whether
 * HR had signed off.
 */
export type LeaveStatus = 'Pending' | 'Manager Approved' | 'Fully Approved' | 'Rejected' | 'Cancelled';

export type HalfDayType = 'None' | 'First Half' | 'Second Half';

export interface LeaveApprovalStep {
  role: 'Manager' | 'HR';
  approverId?: string | null;
  approverName?: string;
  /** 'Not Required' is the HR step under single-level approval. */
  status: 'Pending' | 'Approved' | 'Rejected' | 'Not Required';
  updatedAt?: string;
  decidedAt?: string;
  comments?: string;
}

export interface LeaveComment {
  id: string;
  leaveRequestId: string;
  userId: string;
  userName: string;
  userRole: string;
  hasPhoto?: boolean;
  comment: string;
  createdAt: string;
}

export interface LeaveBalance {
  /** The configured type's code (e.g. "CL"); `leaveTypeName` is what people read. */
  leaveType: string;
  leaveTypeName?: string;
  color?: string;
  isPaid?: boolean;
  /** quotaDays + carriedInDays (quota only while the carry-in is not known). */
  totalDays: number;
  usedDays: number;
  pendingDays: number;
  remainingDays: number;
  /** The calendar leave year (January–December) this balance is for. */
  leaveYear?: number;
  quotaDays?: number;
  /** Days carried in from the year before; null when not known (see carryStatus). */
  carriedInDays?: number | null;
  carryStatus?: CarryStatus;
  /** The most days this type may carry into the next year (0 = does not carry forward). */
  carryForwardLimitDays?: number;
  carryForwardFromYear?: number | null;
}

/** Why a balance's carried-in days are what they are (server leave engine CARRY_STATUS). */
export type CarryStatus = 'none' | 'not-configured' | 'before-start' | 'joined' | 'recorded' | 'not-recorded' | 'carried';

/** An employee's start-year opening balances, per carry-forward type. */
export interface LeaveOpeningBalance {
  id: string;
  employeeId: string;
  year: number;
  leaveType: string;
  days: number;
  note: string;
  recordedByName: string;
  recordedAt: string | null;
}

export interface LeaveOpeningBalances {
  carryForwardFromYear: number | null;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  joinDate: string | null;
  needsOpeningBalance: boolean;
  types: { leaveType: string; leaveTypeName: string; carryForwardLimitDays: number; record: LeaveOpeningBalance | null }[];
}

export interface LeaveYearSplit {
  year: number;
  days: number;
}

export interface LeaveRequest {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  hasPhoto?: boolean;
  departmentName: string;
  /** The configured type's code; `leaveTypeName` is the display name. */
  leaveType: string;
  leaveTypeName?: string;
  leaveTypeColor?: string;
  startDate: string;
  endDate: string;
  halfDay?: HalfDayType;
  totalDays: number;
  /** Working days charged to each calendar leave year; absent on requests filed before the split (charged to the start year). */
  yearSplit?: LeaveYearSplit[];
  /** Started before the day it was submitted; flagged to the approver. */
  backDated?: boolean;
  /** The notice rule a back-dated request did not meet, e.g. "Earned Leave needs 7 days' notice"; null when none applies. */
  noticeRule?: string | null;
  reason: string;
  status: LeaveStatus;
  appliedDate: string;
  approvedBy?: string;
  rejectionReason?: string;
  cancelledBy?: string;
  cancelledAt?: string;
  documentUrl?: string;
  documentName?: string;
  emergencyContact?: string;
  delegateEmployeeId?: string;
  delegateEmployeeName?: string;
  /** The employee's assigned manager, who decides at the manager stage (null: department approvers). */
  employeeManagerId?: string | null;
  managerApproval: LeaveApprovalStep;
  hrApproval: LeaveApprovalStep;
  comments: LeaveComment[];
}

export interface LeaveNotification {
  id: string;
  employeeId: string;
  leaveRequestId: string;
  title: string;
  message: string;
  type: 'applied' | 'approved' | 'rejected' | 'cancelled' | 'comment';
  read: boolean;
  createdAt: string;
}

export interface LeaveCalendarEvent {
  id: string;
  title: string;
  employeeId?: string;
  employeeName?: string;
  hasPhoto?: boolean;
  departmentName?: string;
  startDate: string;
  endDate: string;
  leaveType?: string;
  leaveTypeName?: string;
  color?: string;
  status?: LeaveStatus;
  /** True for the viewer's own leave, which carries full detail. */
  isOwn?: boolean;
  /**
   * True for a colleague's leave. The server withholds leaveType, reason,
   * status and the type-derived colour on these; only the person and the dates
   * are supplied. Absence of `leaveType` is therefore expected, not an error.
   */
  isRedacted?: boolean;
  isPublicHoliday?: boolean;
  holidayName?: string;
}
