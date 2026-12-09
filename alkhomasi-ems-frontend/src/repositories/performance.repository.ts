import {
  PerformanceReview,
  PerformanceGoal,
  ContinuousFeedback,
  PromotionRecord,
  AppraisalCycle,
  AppraisalCycleInput,
} from '../domain/performance.domain';
import { apiClient } from '../services/api/client';
import { fetchAllPages } from './paging';

export class PerformanceRepository {
  async getReviews(params: Record<string, string | number | undefined> = {}): Promise<PerformanceReview[]> {
    return fetchAllPages<PerformanceReview>('/performance/reviews', params);
  }

  async getReviewById(id: string): Promise<PerformanceReview | null> {
    try {
      const res = await apiClient.get<PerformanceReview>(`/performance/reviews/${id}`);
      return res.data ?? null;
    } catch {
      return null;
    }
  }

  async createReview(review: object): Promise<PerformanceReview> {
    const res = await apiClient.post<PerformanceReview>('/performance/reviews', review);
    return res.data;
  }

  async updateReview(id: string, data: object): Promise<PerformanceReview> {
    const res = await apiClient.patch<PerformanceReview>(`/performance/reviews/${id}`, data);
    return res.data;
  }

  async deleteReview(id: string): Promise<boolean> {
    await apiClient.delete(`/performance/reviews/${id}`);
    return true;
  }

  async submitSelfReview(id: string, payload: object): Promise<PerformanceReview> {
    const res = await apiClient.post<PerformanceReview>(`/performance/reviews/${id}/self-review`, payload);
    return res.data;
  }

  /** Every goal in the caller's reach, page by page (a single page silently capped the list). */
  async getGoals(params: Record<string, string | number | undefined> = {}): Promise<PerformanceGoal[]> {
    return fetchAllPages<PerformanceGoal>('/performance/goals', params);
  }

  async createGoal(goal: object): Promise<PerformanceGoal> {
    const res = await apiClient.post<PerformanceGoal>('/performance/goals', goal);
    return res.data;
  }

  /** Progress and status are reconciled server-side: 100% always means Completed. */
  async updateGoal(id: string, data: Partial<PerformanceGoal>): Promise<PerformanceGoal> {
    const res = await apiClient.patch<PerformanceGoal>(`/performance/goals/${id}`, data);
    return res.data;
  }

  async deleteGoal(id: string): Promise<boolean> {
    await apiClient.delete(`/performance/goals/${id}`);
    return true;
  }

  async getFeedback(params: Record<string, string | number | undefined> = {}): Promise<ContinuousFeedback[]> {
    const res = await apiClient.get<ContinuousFeedback[]>('/performance/feedback', { params });
    return (res.data as ContinuousFeedback[]) || [];
  }

  async addFeedback(item: object): Promise<ContinuousFeedback> {
    const res = await apiClient.post<ContinuousFeedback>('/performance/feedback', item);
    return res.data;
  }

  async deleteFeedback(id: string): Promise<boolean> {
    await apiClient.delete(`/performance/feedback/${id}`);
    return true;
  }

  async getPromotionRecords(): Promise<PromotionRecord[]> {
    return fetchAllPages<PromotionRecord>('/performance/promotions');
  }

  async createPromotionRecord(record: object): Promise<PromotionRecord> {
    const res = await apiClient.post<PromotionRecord>('/performance/promotions', record);
    return res.data;
  }

  async getCycles(): Promise<AppraisalCycle[]> {
    const res = await apiClient.get<AppraisalCycle[]>('/performance/cycles');
    return (res.data as AppraisalCycle[]) || [];
  }

  async createCycle(data: AppraisalCycleInput): Promise<AppraisalCycle> {
    const res = await apiClient.post<AppraisalCycle>('/performance/cycles', data);
    return res.data;
  }

  async updateCycle(id: string, data: Partial<AppraisalCycleInput>): Promise<AppraisalCycle> {
    const res = await apiClient.patch<AppraisalCycle>(`/performance/cycles/${id}`, data);
    return res.data;
  }

  async deleteCycle(id: string): Promise<boolean> {
    await apiClient.delete(`/performance/cycles/${id}`);
    return true;
  }

  async getAnalytics(): Promise<unknown> {
    const res = await apiClient.get<unknown>('/performance/analytics');
    return res.data;
  }
}

export const performanceRepository = new PerformanceRepository();
