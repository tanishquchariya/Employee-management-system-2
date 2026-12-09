import { performanceRepository, PerformanceRepository } from '../repositories/performance.repository';
import { assertRequired } from './validation/assertRequired';
import {
  PerformanceReview,
  PerformanceGoal,
  ContinuousFeedback,
  PromotionRecord,
  PerformanceAnalytics,
  AppraisalCycle,
  AppraisalCycleInput,
  ReviewInput,
  ReviewUpdate,
  SelfReviewInput,
} from '../domain/performance.domain';

/*
 * Sends only what the user entered. Identity, authorship, dates and the
 * derived rating are the server's: this layer used to add a fixed KPI
 * scorecard, a next-review date, default strengths and tags, grades "L4"/"L5"
 * and a named approver to every write.
 */
export class PerformanceService {
  constructor(private perfRepo: PerformanceRepository = performanceRepository) {}

  getPerformanceReviews(): Promise<PerformanceReview[]> {
    return this.perfRepo.getReviews();
  }

  createPerformanceReview(data: ReviewInput): Promise<PerformanceReview> {
    assertRequired(data, ['employeeId', 'cycleName'], 'performance review');
    return this.perfRepo.createReview(data);
  }

  updatePerformanceReview(id: string, data: ReviewUpdate): Promise<PerformanceReview> {
    return this.perfRepo.updateReview(id, data);
  }

  deletePerformanceReview(id: string): Promise<boolean> {
    return this.perfRepo.deleteReview(id);
  }

  submitSelfReview(reviewId: string, data: SelfReviewInput): Promise<PerformanceReview> {
    return this.perfRepo.submitSelfReview(reviewId, data);
  }

  getPerformanceGoals(): Promise<PerformanceGoal[]> {
    return this.perfRepo.getGoals();
  }

  addPerformanceGoal(data: Partial<PerformanceGoal>): Promise<PerformanceGoal> {
    assertRequired(data, ['title', 'targetDate'], 'goal');
    return this.perfRepo.createGoal({
      ...(data.employeeId ? { employeeId: data.employeeId } : {}),
      title: data.title,
      description: data.description ?? '',
      category: data.category,
      targetDate: data.targetDate,
      ...(data.progress !== undefined ? { progress: data.progress } : {}),
      ...(data.status ? { status: data.status } : {}),
      alignment: data.alignment ?? '',
    });
  }

  /** Progress and status are reconciled server-side: 100% always means Completed. */
  updatePerformanceGoal(id: string, updated: Partial<PerformanceGoal>): Promise<PerformanceGoal> {
    return this.perfRepo.updateGoal(id, updated);
  }

  async deletePerformanceGoal(id: string): Promise<{ success: boolean }> {
    return { success: await this.perfRepo.deleteGoal(id) };
  }

  getContinuousFeedback(): Promise<ContinuousFeedback[]> {
    return this.perfRepo.getFeedback();
  }

  /** Author, role and date are assigned by the server from the session. */
  addContinuousFeedback(data: Pick<ContinuousFeedback, 'employeeId' | 'type' | 'message' | 'tags'>): Promise<ContinuousFeedback> {
    assertRequired(data, ['employeeId', 'message'], 'feedback entry');
    return this.perfRepo.addFeedback({ employeeId: data.employeeId, type: data.type, message: data.message, tags: data.tags ?? [] });
  }

  deleteContinuousFeedback(id: string): Promise<boolean> {
    return this.perfRepo.deleteFeedback(id);
  }

  getPromotionRecords(): Promise<PromotionRecord[]> {
    return this.perfRepo.getPromotionRecords();
  }

  /** The previous designation and the approver are recorded by the server. */
  createPromotionRecord(data: Pick<PromotionRecord, 'employeeId' | 'newDesignation' | 'effectiveDate'> & Partial<PromotionRecord>): Promise<PromotionRecord> {
    assertRequired(data, ['employeeId', 'newDesignation', 'effectiveDate'], 'promotion record');
    return this.perfRepo.createPromotionRecord({
      employeeId: data.employeeId,
      newDesignation: data.newDesignation,
      effectiveDate: data.effectiveDate,
      previousGrade: data.previousGrade ?? '',
      newGrade: data.newGrade ?? '',
      justification: data.justification ?? '',
    });
  }

  /**
   * Rating trends, department averages and the distribution are all computed by
   * the server from stored reviews. There is no fallback average: with no
   * reviews the answer is an empty set, not 4.2.
   */
  async getPerformanceAnalytics(): Promise<PerformanceAnalytics> {
    const analytics = (await this.perfRepo.getAnalytics()) as Partial<PerformanceAnalytics> | null;
    return {
      ratingTrends: analytics?.ratingTrends ?? [],
      departmentRatings: analytics?.departmentRatings ?? [],
      ratingDistribution: analytics?.ratingDistribution ?? [],
    };
  }

  getAppraisalCycles(): Promise<AppraisalCycle[]> {
    return this.perfRepo.getCycles();
  }

  createAppraisalCycle(data: AppraisalCycleInput): Promise<AppraisalCycle> {
    return this.perfRepo.createCycle(data);
  }

  updateAppraisalCycle(id: string, data: Partial<AppraisalCycleInput>): Promise<AppraisalCycle> {
    return this.perfRepo.updateCycle(id, data);
  }

  /**
   * A cycle with reviews attached cannot be deleted; the server returns a
   * conflict so the appraisal record stays intact.
   */
  deleteAppraisalCycle(id: string): Promise<boolean> {
    return this.perfRepo.deleteCycle(id);
  }
}

export const performanceService = new PerformanceService();
