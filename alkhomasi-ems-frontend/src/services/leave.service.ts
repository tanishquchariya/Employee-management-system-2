import { leaveRepository, LeaveRepository } from '../repositories/leave.repository';
import { assertRequired } from './validation/assertRequired';
import { LeaveRequest, LeaveBalance, LeaveNotification, LeaveCalendarEvent, LeaveOpeningBalances, LeaveOpeningBalance } from '../domain/leave.domain';
import { assertAnyServicePermission, assertServicePermission, PERMISSIONS } from '../config/permissions';

/** The fields an applicant supplies; everything else is the server's. */
export interface LeaveRequestInput {
  leaveType: string;
  startDate: string;
  endDate: string;
  halfDay?: LeaveRequest['halfDay'];
  reason: string;
  employeeId?: string;
  documentName?: string;
  emergencyContact?: string;
  delegateEmployeeId?: string;
}

export interface OpeningBalanceInput {
  employeeId: string;
  year: number;
  leaveType: string;
  days: number;
  note?: string;
}

/** One bulk row, as pasted or uploaded: the employee by code, days as typed. */
export interface OpeningBalanceRow {
  employeeCode: string;
  leaveType: string;
  days: string;
  note?: string;
}

/**
 * Leave, through the API only.
 *
 * The server validates every application (notice, eligibility, overlap,
 * balance, working days) and every decision (scope, stage order, two-person
 * rule); the browser sends what the user entered and shows what comes back.
 * A browser copy of those rules disagreed with the server — on half-days at
 * weekends, notice for back-dated sick leave, carry-forward and medical
 * certificates — and refused applications the server would have accepted.
 */
export class LeaveService {
  constructor(private leaveRepo: LeaveRepository = leaveRepository) {}

  async getLeaveRequests(employeeId?: string): Promise<LeaveRequest[]> {
    if (!employeeId) {
      // GET /leave admits leave.view or leave.apply; the server scopes the latter to the caller's own.
      assertAnyServicePermission([PERMISSIONS.LEAVE_VIEW, PERMISSIONS.LEAVE_APPLY], 'view leave requests');
      return this.leaveRepo.findAll();
    }
    return this.leaveRepo.findByEmployeeId(employeeId);
  }

  async getLeaveRequest(id: string): Promise<LeaveRequest | null> {
    return this.leaveRepo.findById(id);
  }

  /** Balances, calculated by the server (scoped: another person's needs approver access). */
  async getLeaveBalances(employeeId?: string, year?: number): Promise<LeaveBalance[]> {
    const balances = await this.leaveRepo.getBalances(employeeId, year);
    return (balances as LeaveBalance[]) ?? [];
  }

  /** An employee's opening carry-forward balances for the configured start year. */
  async getOpeningBalances(employeeId: string): Promise<LeaveOpeningBalances> {
    return (await this.leaveRepo.getOpeningBalances(employeeId)) as LeaveOpeningBalances;
  }

  /** Records one opening balance (HR; the server checks the limit, the start year and scope). */
  async setOpeningBalance(input: OpeningBalanceInput): Promise<LeaveOpeningBalance> {
    assertServicePermission(PERMISSIONS.LEAVE_APPROVE, 'record opening carry-forward balances');
    return (await this.leaveRepo.setOpeningBalance({ ...input, note: input.note?.trim() ?? '' })) as LeaveOpeningBalance;
  }

  /** Records many at once; the server saves all of them or none and lists each bad row. */
  async bulkSetOpeningBalances(year: number, rows: OpeningBalanceRow[]): Promise<LeaveOpeningBalance[]> {
    assertServicePermission(PERMISSIONS.LEAVE_APPROVE, 'record opening carry-forward balances');
    return ((await this.leaveRepo.bulkSetOpeningBalances({ year, rows })) as LeaveOpeningBalance[]) ?? [];
  }

  async clearOpeningBalance(id: string): Promise<void> {
    assertServicePermission(PERMISSIONS.LEAVE_APPROVE, 'clear opening carry-forward balances');
    await this.leaveRepo.clearOpeningBalance(id);
  }

  async createLeaveRequest(input: LeaveRequestInput): Promise<LeaveRequest> {
    assertRequired(input, ['leaveType', 'startDate', 'endDate', 'reason'], 'leave request');
    const payload: LeaveRequestInput = {
      leaveType: input.leaveType,
      startDate: input.startDate,
      endDate: input.halfDay && input.halfDay !== 'None' ? input.startDate : input.endDate,
      halfDay: input.halfDay || 'None',
      reason: input.reason.trim(),
      ...(input.employeeId ? { employeeId: input.employeeId } : {}),
      ...(input.documentName?.trim() ? { documentName: input.documentName.trim() } : {}),
      ...(input.emergencyContact?.trim() ? { emergencyContact: input.emergencyContact.trim() } : {}),
      ...(input.delegateEmployeeId ? { delegateEmployeeId: input.delegateEmployeeId } : {}),
    };
    return this.leaveRepo.create(payload);
  }

  /**
   * The stage a decision acts on, from where the request is: a request the
   * manager has approved under a two-level policy is at the HR stage;
   * anything still Pending is at the manager stage.
   */
  static stageFor(request: Pick<LeaveRequest, 'status'>): 'Manager' | 'HR' {
    return request.status === 'Manager Approved' ? 'HR' : 'Manager';
  }

  async decide(request: LeaveRequest, action: 'Approve' | 'Reject', note?: string): Promise<LeaveRequest> {
    const trimmed = note?.trim() || undefined;
    return this.leaveRepo.decide(request.id, {
      stage: LeaveService.stageFor(request),
      action,
      comments: action === 'Approve' ? trimmed : undefined,
      rejectionReason: action === 'Reject' ? trimmed : undefined,
    });
  }

  /** Decision by id (dashboards); the stage is read from the current request. */
  private async decideById(id: string, action: 'Approve' | 'Reject', note?: string): Promise<LeaveRequest> {
    const request = await this.leaveRepo.findById(id);
    if (!request) throw new Error('That leave request could not be found.');
    return this.decide(request, action, note);
  }

  async managerApproveLeave(id: string, _approverName?: string, _approverId?: string, comments?: string): Promise<LeaveRequest> {
    return this.decideById(id, 'Approve', comments);
  }

  async managerRejectLeave(id: string, _approverName?: string, _approverId?: string, reason?: string): Promise<LeaveRequest> {
    return this.decideById(id, 'Reject', reason);
  }

  async cancelLeaveRequest(id: string): Promise<LeaveRequest> {
    return this.leaveRepo.cancel(id);
  }

  async addLeaveComment(leaveRequestId: string, comment: string): Promise<LeaveRequest> {
    assertRequired({ comment: comment.trim() }, ['comment'], 'comment');
    return this.leaveRepo.addComment(leaveRequestId, comment.trim());
  }

  async getLeaveNotifications(): Promise<LeaveNotification[]> {
    return this.leaveRepo.getNotifications();
  }

  async markLeaveNotificationRead(id: string): Promise<void> {
    await this.leaveRepo.markNotificationRead(id);
  }

  /**
   * Calendar events, as returned by the server, which withholds type, reason,
   * status and colour for colleagues' events.
   */
  async getLeaveCalendarEvents(yearMonth: string, departmentFilter?: string): Promise<LeaveCalendarEvent[]> {
    // The server requires the month (YYYY-MM); it no longer serves every leave ever filed.
    const params: Record<string, string> = { month: yearMonth };

    const events = ((await this.leaveRepo.getCalendar(params)) as LeaveCalendarEvent[]) ?? [];

    // A view filter over what the server already permitted; it never widens it.
    if (!departmentFilter || departmentFilter === 'All') return events;
    return events.filter((e) => e.isPublicHoliday || e.departmentName === departmentFilter);
  }
}

export const leaveService = new LeaveService();
