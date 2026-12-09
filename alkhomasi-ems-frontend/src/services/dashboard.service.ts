import { apiClient } from './api/client';
import type { FnfSummary } from '../types/fnf';

/**
 * Dashboard data.
 *
 * The server assembles only the blocks the caller is entitled to see, so a
 * field being absent means "not permitted or not applicable", not "failed".
 * Components should render their empty state rather than assume presence.
 */
export interface GrowthPoint { month: string; monthKey: string; headcount: number; hires: number; departures: number }
export interface AttendancePoint { day: string; date: string; present: number; remote: number; leave: number; absent: number }
export interface LeaveStat { name: string; value: number; color: string }
export interface DepartmentAnalytic {
  id: string; name: string; count: number; budget: string; spent: string; utilization: string; status: string;
}
export interface ActivityEntry { id: string; user: string; role: string; action: string; time: string; type: string; severity: string }
export interface HolidayEntry { id: string; name: string; date: string; label: string; weekday: string; daysAway: number; duration: string }
export interface Celebration { id: string; name: string; hasPhoto?: boolean; designation: string; department: string; type: string; date: string; years?: number; daysAway: number }
export interface PendingLeave {
  id: string; employeeId: string | null; employee: string; name: string; hasPhoto?: boolean;
  department: string; designation: string; type: string; startDate: string; endDate: string;
  days: number; dates: string; details: string; reason: string; status: string;
  /** Started before it was applied for; `noticeRule` is the rule it skipped (null when none applies). */
  backDated?: boolean; noticeRule?: string | null;
}
export interface UpcomingReview { id: string; name: string; hasPhoto?: boolean; designation: string; cycleName: string; reviewType: string; date: string; status: string }
export interface TeamMemberSummary {
  id: string; name: string; employeeCode: string; email: string; hasPhoto?: boolean;
  designation: string; role: string; departmentName: string;
  presence: 'In Office' | 'Remote' | 'On Leave' | 'Out of Office';
  status: string; workLocation: string; checkIn: string; clockIn: string; clockInTime: string;
  workHours: number; goalCount: number; okrProgress: number; pendingLeaveRequests: number;
}

export interface NewJoiner { id: string; name: string; hasPhoto?: boolean; role: string; department: string; status: string; isProbation?: boolean; startDate: string }
export interface Announcement { id: string; title: string; category: string; date: string; author: string; message: string }
export interface OkrSlice { name: string; value: number; color: string }

export interface DashboardData {
  role: string;
  generatedAt: string;
  personal?: Record<string, unknown> | null;
  organisation?: {
    headcount: number;
    newJoinersThisMonth: number;
    departmentCount: number;
    /** Distinct non-empty locations of active departments. */
    locationCount: number;
    statusBreakdown: Record<string, number>;
    headcountByDepartment: { department: string; count: number }[];
  };
  growthTrend?: GrowthPoint[];
  attendanceTrend?: AttendancePoint[];
  attendanceToday?: Record<string, unknown>;
  leaveStats?: LeaveStat[];
  leaveQueue?: { pendingApprovals: number; upcomingApprovedLeave: number };
  pendingLeaveRequests?: PendingLeave[];
  departmentAnalytics?: DepartmentAnalytic[];
  recentActivity?: ActivityEntry[];
  upcomingHolidays?: HolidayEntry[];
  celebrations?: Celebration[];
  upcomingReviews?: UpcomingReview[];
  team?: TeamMemberSummary[];
  teamOkr?: OkrSlice[];
  newJoiners?: NewJoiner[];
  announcements?: Announcement[];
  payroll?: { cycle: string; payslipCount: number; paidCount: number; totalNet: number; totalGross: number };
  /** Present only for fnf.view holders. */
  fnf?: FnfSummary;
  performance?: { averageRating: number; reviewCount: number; pendingReviews: number };
}

export const dashboardService = {
  async getDashboard(): Promise<DashboardData> {
    const res = await apiClient.get<DashboardData>('/dashboard');
    return res.data;
  },

  async getTeam(): Promise<TeamMemberSummary[]> {
    const res = await apiClient.get<TeamMemberSummary[]>('/dashboard/team');
    return (res.data as TeamMemberSummary[]) || [];
  },

  async search(q: string) {
    const res = await apiClient.get<{ employees: unknown[]; departments: unknown[] }>('/dashboard/search', { params: { q } });
    return res.data;
  },
};
