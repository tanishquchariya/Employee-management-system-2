/** The team board's headline figures, derived from the roster GET /dashboard/team returns. */
export interface TeamSummaryInput {
  status: 'In Office' | 'Remote' | 'On Leave' | 'Out of Office';
  okrProgress: number;
  goalCount: number;
  pendingLeaveRequests: number;
}

export interface TeamSummary {
  total: number;
  /** In office or remote today. */
  present: number;
  pendingLeave: number;
  /** Mean progress of the reports that have goals; null when nobody has one. */
  avgGoalProgress: number | null;
  /** Remote share of those present today; null when nobody is present. */
  remoteShare: number | null;
}

export function summariseTeam(team: TeamSummaryInput[]): TeamSummary {
  const present = team.filter((m) => m.status === 'In Office' || m.status === 'Remote');
  const remote = present.filter((m) => m.status === 'Remote').length;
  const withGoals = team.filter((m) => m.goalCount > 0);
  return {
    total: team.length,
    present: present.length,
    pendingLeave: team.reduce((sum, m) => sum + (m.pendingLeaveRequests || 0), 0),
    avgGoalProgress: withGoals.length
      ? Math.round(withGoals.reduce((sum, m) => sum + m.okrProgress, 0) / withGoals.length)
      : null,
    remoteShare: present.length ? Math.round((remote / present.length) * 100) : null,
  };
}
