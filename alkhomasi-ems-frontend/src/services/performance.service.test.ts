import { describe, expect, it } from 'vitest';
import { PerformanceService } from './performance.service';
import type { PerformanceRepository } from '../repositories/performance.repository';

/** A repository that records what the service would send to the API. */
function recordingRepo() {
  const sent: Record<string, unknown[]> = {};
  const record = (name: string) => async (...args: unknown[]) => {
    (sent[name] ??= []).push(args);
    return { id: 'x', employeeName: 'A', cycleName: 'C', status: 'Completed', title: 't', type: 'Praise' };
  };
  const repo = new Proxy({}, { get: (_t, name: string) => record(name) }) as unknown as PerformanceRepository;
  return { repo, sent };
}

describe('performance service sends only what the user entered', () => {
  it('a new review carries no invented KPIs, dates, strengths or reviewer', async () => {
    const { repo, sent } = recordingRepo();
    await new PerformanceService(repo).createPerformanceReview({ employeeId: 'e1', cycleName: 'H1', rating: 3.5, status: 'In Progress' });
    const [[payload]] = sent.createReview as [[Record<string, unknown>]];
    expect(payload).toEqual({ employeeId: 'e1', cycleName: 'H1', rating: 3.5, status: 'In Progress' });
  });

  it('a self-review goes to the self-review endpoint, not a review edit', async () => {
    const { repo, sent } = recordingRepo();
    const data = { accomplishments: 'Shipped billing', challengesFaced: '', selfRating: 4, careerAspirations: '' };
    await new PerformanceService(repo).submitSelfReview('r1', data);
    expect(sent.submitSelfReview).toEqual([['r1', data]]);
    expect(sent.updateReview).toBeUndefined();
  });

  it('a promotion carries no default grades or named approver', async () => {
    const { repo, sent } = recordingRepo();
    await new PerformanceService(repo).createPromotionRecord({ employeeId: 'e1', newDesignation: 'Lead', effectiveDate: '2026-11-01' });
    const [[payload]] = sent.createPromotionRecord as [[Record<string, unknown>]];
    expect(payload).toEqual({ employeeId: 'e1', newDesignation: 'Lead', effectiveDate: '2026-11-01', previousGrade: '', newGrade: '', justification: '' });
  });

  it('feedback carries no default tags or author', async () => {
    const { repo, sent } = recordingRepo();
    await new PerformanceService(repo).addContinuousFeedback({ employeeId: 'e2', type: 'Praise', message: 'Great demo', tags: [] });
    const [[payload]] = sent.addFeedback as [[Record<string, unknown>]];
    expect(payload).toEqual({ employeeId: 'e2', type: 'Praise', message: 'Great demo', tags: [] });
  });

  it('a goal keeps the entered progress and leaves the owner to the server when none is chosen', async () => {
    const { repo, sent } = recordingRepo();
    await new PerformanceService(repo).addPerformanceGoal({ title: 'Cut p95', targetDate: '2026-12-31', progress: 30, category: 'Individual' });
    const [[payload]] = sent.createGoal as [[Record<string, unknown>]];
    expect(payload).not.toHaveProperty('employeeId');
    expect(payload).toMatchObject({ title: 'Cut p95', progress: 30 });
  });
});
