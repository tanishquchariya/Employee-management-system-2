import { describe, expect, it } from 'vitest';
import { summariseTeam, type TeamSummaryInput } from './teamSummary';

const member = (over: Partial<TeamSummaryInput> = {}): TeamSummaryInput => ({
  status: 'In Office', okrProgress: 0, goalCount: 0, pendingLeaveRequests: 0, ...over,
});

describe('summariseTeam', () => {
  it('derives every figure from the roster (was a fixed 3/4, 2 requests, 87.5%, 25%)', () => {
    const s = summariseTeam([
      member({ status: 'In Office', okrProgress: 60, goalCount: 2, pendingLeaveRequests: 2 }),
      member({ status: 'Remote', okrProgress: 80, goalCount: 1 }),
      member({ status: 'On Leave', pendingLeaveRequests: 1 }),
    ]);
    expect(s).toEqual({ total: 3, present: 2, pendingLeave: 3, avgGoalProgress: 70, remoteShare: 50 });
  });

  it('reports nothing rather than zero when there is nothing to average', () => {
    expect(summariseTeam([])).toEqual({ total: 0, present: 0, pendingLeave: 0, avgGoalProgress: null, remoteShare: null });
    expect(summariseTeam([member({ status: 'Out of Office' })]).avgGoalProgress).toBeNull();
  });
});
