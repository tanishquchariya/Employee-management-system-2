/**
 * Figures the dashboard cards show, derived from GET /dashboard only.
 *
 * Every function returns null when the block it needs is absent (not permitted,
 * or no data yet), so a card shows "—" instead of a number nobody computed.
 */
import type { Celebration, GrowthPoint, TeamMemberSummary } from '../../services/dashboard.service';

export interface AttendanceToday {
  date: string;
  totalEmployees: number;
  present: number;
  late: number;
  remote: number;
  onLeave: number;
  halfDay: number;
  absent: number;
  attendancePercentage: number;
}

/** People who have clocked in today (present, late, remote, half day) out of the headcount in scope. */
export function presentToday(block: Partial<AttendanceToday> | null | undefined) {
  if (!block || typeof block.totalEmployees !== 'number') return null;
  const logged = (block.present ?? 0) + (block.late ?? 0) + (block.remote ?? 0) + (block.halfDay ?? 0);
  return {
    present: logged,
    total: block.totalEmployees,
    onLeave: block.onLeave ?? 0,
    rate: block.totalEmployees > 0 ? Math.round((logged / block.totalEmployees) * 1000) / 10 : null,
  };
}

/** Birthdays and anniversaries within the next `days` days (0 = today). */
export function celebrationsWithin(celebrations: Celebration[] | null | undefined, days: number) {
  if (!celebrations) return null;
  return celebrations.filter((c) => typeof c.daysAway === 'number' && c.daysAway >= 0 && c.daysAway <= days).length;
}

/** Headcount change across the trend window, departures in it, and retention over it. */
export function growthSummary(trend: GrowthPoint[] | null | undefined) {
  if (!trend || trend.length < 2) return null;
  const first = trend[0];
  const last = trend[trend.length - 1];
  const departures = trend.reduce((sum, p) => sum + (p.departures ?? 0), 0);
  const hires = trend.reduce((sum, p) => sum + (p.hires ?? 0), 0);
  const averageHeadcount = trend.reduce((sum, p) => sum + p.headcount, 0) / trend.length;
  return {
    months: trend.length,
    sinceMonth: first.month,
    changePct: first.headcount > 0 ? Math.round(((last.headcount - first.headcount) / first.headcount) * 1000) / 10 : null,
    hires,
    departures,
    retentionPct: averageHeadcount > 0 ? Math.round((1 - departures / averageHeadcount) * 1000) / 10 : null,
  };
}

/** A manager's direct reports: size, who is working today, and mean goal progress of those with goals. */
export function teamSummary(team: TeamMemberSummary[] | null | undefined) {
  if (!team) return null;
  const working = team.filter((m) => m.presence === 'In Office' || m.presence === 'Remote').length;
  const withGoals = team.filter((m) => (m.goalCount ?? 0) > 0);
  return {
    size: team.length,
    workingToday: working,
    onLeave: team.filter((m) => m.presence === 'On Leave').length,
    averageGoalProgress: withGoals.length
      ? Math.round(withGoals.reduce((sum, m) => sum + (m.okrProgress ?? 0), 0) / withGoals.length)
      : null,
    membersWithGoals: withGoals.length,
  };
}

/** Plural-aware count label: 1 request, 2 requests. */
export function countLabel(n: number, singular: string, plural = `${singular}s`) {
  return `${n} ${n === 1 ? singular : plural}`;
}
