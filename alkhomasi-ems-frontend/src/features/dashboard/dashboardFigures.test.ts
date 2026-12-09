import { describe, expect, it } from 'vitest';
import { celebrationsWithin, countLabel, growthSummary, presentToday, teamSummary } from './dashboardFigures';
import type { Celebration, GrowthPoint, TeamMemberSummary } from '../../services/dashboard.service';

describe('presentToday', () => {
  it('counts present, late, remote and half-day against the headcount in scope', () => {
    expect(presentToday({ totalEmployees: 46, present: 40, late: 2, remote: 1, halfDay: 1, onLeave: 2 }))
      .toEqual({ present: 44, total: 46, onLeave: 2, rate: 95.7 });
  });
  it('is missing, not zero, without the block', () => {
    expect(presentToday(undefined)).toBeNull();
    expect(presentToday({})).toBeNull();
  });
  it('has no rate for an empty headcount', () => {
    expect(presentToday({ totalEmployees: 0 })?.rate).toBeNull();
  });
});

describe('celebrationsWithin', () => {
  const c = (daysAway: number) => ({ id: String(daysAway), daysAway } as Celebration);
  it('counts only those inside the window, today included', () => {
    expect(celebrationsWithin([c(0), c(6), c(7), c(20)], 6)).toBe(2);
  });
  it('is missing without the block', () => {
    expect(celebrationsWithin(undefined, 6)).toBeNull();
  });
});

describe('growthSummary', () => {
  const p = (month: string, headcount: number, hires = 0, departures = 0) => ({ month, monthKey: month, headcount, hires, departures } as GrowthPoint);
  it('states change, hires and departures over the window', () => {
    const g = growthSummary([p('May', 40), p('Jun', 41, 1), p('Jul', 38, 0, 3)]);
    expect(g).toMatchObject({ months: 3, sinceMonth: 'May', changePct: -5, hires: 1, departures: 3 });
    expect(g?.retentionPct).toBeCloseTo(92.4, 1);
  });
  it('needs two months', () => {
    expect(growthSummary([p('May', 40)])).toBeNull();
    expect(growthSummary(undefined)).toBeNull();
  });
});

describe('teamSummary', () => {
  const m = (presence: TeamMemberSummary['presence'], goalCount: number, okrProgress: number) =>
    ({ presence, goalCount, okrProgress } as TeamMemberSummary);
  it('counts people working today and averages progress only over people with goals', () => {
    expect(teamSummary([m('In Office', 2, 80), m('Remote', 0, 0), m('On Leave', 1, 40), m('Out of Office', 0, 0)]))
      .toEqual({ size: 4, workingToday: 2, onLeave: 1, averageGoalProgress: 60, membersWithGoals: 2 });
  });
  it('has no progress figure when nobody has goals', () => {
    expect(teamSummary([m('In Office', 0, 0)])?.averageGoalProgress).toBeNull();
    expect(teamSummary(undefined)).toBeNull();
  });
});

it('countLabel pluralises', () => {
  expect(countLabel(1, 'Request')).toBe('1 Request');
  expect(countLabel(0, 'Request')).toBe('0 Requests');
  expect(countLabel(2, 'person', 'people')).toBe('2 people');
});
