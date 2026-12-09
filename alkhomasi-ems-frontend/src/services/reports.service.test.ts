import { describe, expect, it } from 'vitest';
import { ReportsService } from './reports.service';
import type { EmployeeRepository } from '../repositories/employee.repository';
import type { AttendanceRepository } from '../repositories/attendance.repository';
import type { PayrollRepository } from '../repositories/payroll.repository';
import type { LeaveRepository } from '../repositories/leave.repository';
import type { DepartmentRepository } from '../repositories/department.repository';
import type { PerformanceRepository } from '../repositories/performance.repository';

const emp = (id: string, status = 'Active') => ({
  id, fullName: `Person ${id}`, designation: 'Analyst', departmentId: 'd1', departmentName: 'Finance', status, joinDate: '2024-01-01',
});
const att = (employeeId: string, date: string, status: string, checkIn = '09:00') => ({ employeeId, date, status, checkIn, overtimeHours: 0 });
const slip = (employeeId: string, cycleKey: string, gross: number) => ({
  employeeId, cycleKey, payrollCycle: cycleKey, employeeName: employeeId, departmentName: 'Finance', grossSalary: gross, netSalary: gross - 100,
  deductions: { tax: 10, totalDeductions: 100, otherDeductions: 0 }, allowances: { bonus: 0, totalAllowances: 0 },
});

function service(extraAttendance: ReturnType<typeof att>[] = []) {
  const repo = <T,>(value: T) => value as unknown;
  return new ReportsService(
    repo({ getAllRaw: async () => [emp('e1'), emp('e2'), emp('e3', 'Separated')] }) as EmployeeRepository,
    repo({
      findAllRecords: async () => [
        // A Present day with a check-in after 09:15 was counted as Present AND late.
        att('e1', '2026-10-01', 'Present', '09:40'),
        att('e1', '2026-10-02', 'Half Day'),
        att('e1', '2026-10-03', 'Remote'),
        att('e2', '2026-10-01', 'Late', '09:50'),
        att('e2', '2026-10-02', 'Absent', ''),
        ...extraAttendance,
      ],
    }) as AttendanceRepository,
    repo({ findAllRecords: async () => [slip('e1', '2026-09', 1000), slip('e2', '2026-09', 2000), slip('e1', '2026-10', 1500)] }) as PayrollRepository,
    repo({
      findAll: async () => [
        { employeeId: 'e1', startDate: '2026-10-05', endDate: '2026-10-06', totalDays: 2, status: 'Fully Approved', leaveType: 'CL' },
        { employeeId: 'e1', startDate: '2026-10-08', endDate: '2026-10-10', totalDays: 3, status: 'Rejected', leaveType: 'CL' },
        { employeeId: 'e2', startDate: '2026-10-12', endDate: '2026-10-12', totalDays: 1, status: 'Pending', leaveType: 'CL' },
      ],
    }) as LeaveRepository,
    repo({ findAll: async () => [{ id: 'd1', name: 'Finance', code: 'FIN' }] }) as DepartmentRepository,
    repo({ getReviews: async () => [], getPromotionRecords: async () => [] }) as PerformanceRepository,
  );
}

describe('ReportsService figures', () => {
  it('attendance rate counts Late, Half Day and Remote as at work, each day once', async () => {
    const { attendance } = await service().getReportsData({});
    expect(attendance.avgAttendanceRate).toBe(80); // 4 of 5 days at work
    expect(attendance.totalLateArrivals).toBe(1); // the server's Late status only
    const e1 = attendance.detailedRows.find((r) => r.employeeId === 'e1')!;
    expect(e1.presentDays).toBe(3);
    expect(e1.attendanceRate).toBe(100);
    expect(e1.lateCount).toBe(0);
  });

  it('payroll trend is grouped by cycle, oldest first', async () => {
    const { payroll } = await service().getReportsData({});
    expect(payroll.monthlyExpensesTrend.map((m) => [m.month, m.gross])).toEqual([['Sep 26', 3000], ['Oct 26', 1500]]);
    expect(payroll.totalGrossSalary).toBe(4500);
  });

  it('days taken counts approved leave only', async () => {
    const { leave } = await service().getReportsData({});
    expect(leave.totalDaysTaken).toBe(2);
    expect(leave.totalLeaveRequests).toBe(3);
  });

  it('summed overtime hours are rounded, never a raw float', async () => {
    const ot = (date: string) => ({ ...att('e2', date, 'Present'), overtimeHours: 3.1 });
    const { attendance } = await service([ot('2026-10-05'), ot('2026-10-06'), ot('2026-10-07')]).getReportsData({});
    expect(attendance.detailedRows.find((r) => r.employeeId === 'e2')!.overtimeHours).toBe(9.3); // 3.1 + 3.1 + 3.1 = 9.299999999999999 unrounded
  });

  it('department headcount excludes separated employees', async () => {
    const { department } = await service().getReportsData({});
    expect(department.departmentsList[0].headCount).toBe(2);
  });
});
