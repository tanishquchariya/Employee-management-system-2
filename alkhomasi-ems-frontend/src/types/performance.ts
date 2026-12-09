export type ReviewStatus = 'Completed' | 'In Progress' | 'Pending Review' | 'Scheduled' | 'Self Review Pending';

export interface KPI {
  id?: string;
  title: string;
  category?: string;
  weightage: number;
  score: number; // 1 to 5
  comment: string;
  targetMetric?: string;
  achievedMetric?: string;
}

export interface PerformanceGoal {
  id: string;
  employeeId: string;
  employeeName: string;
  title: string;
  description: string;
  category: 'Individual' | 'Departmental' | 'Company';
  targetDate: string;
  progress: number; // 0 - 100
  status: 'Not Started' | 'In Progress' | 'Completed' | 'At Risk';
  alignment: string;
}

export interface ContinuousFeedback {
  id: string;
  employeeId: string;
  employeeName: string;
  /*
   * Assigned by the server from the authenticated user
   * (`performance.service.createFeedback`). Optional on the client because the
   * client has no honest value to put here — it used to send 'emp-003'.
   */
  authorId?: string;
  authorName: string;
  authorRole: string;
  type: 'Praise' | 'Constructive' | 'Peer Review';
  message: string;
  date: string;
  tags: string[];
}

export interface EmployeeSelfReview {
  id: string;
  reviewId: string;
  employeeId: string;
  accomplishments: string;
  challengesFaced: string;
  selfRating: number;
  careerAspirations: string;
  submittedAt: string;
  status: 'Draft' | 'Submitted';
}

export interface PromotionRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  hasPhoto?: boolean;
  departmentName: string;
  previousDesignation: string;
  newDesignation: string;
  previousGrade: string;
  newGrade: string;
  effectiveDate: string;
  justification: string;
  /*
   * Assigned by the server from the authenticated user
   * (`performance.controller.js:229` passes `req.user.name`). Optional on the
   * client for the same reason as `authorId`: it used to send a hardcoded
   * 'Sophia Chen (VP Eng) & HR Board'.
   */
  approvedBy?: string;
  /** Present only for callers holding employees.view_salary. */
  salaryImpact?: number | null;
}

export interface PerformanceReview {
  id: string;
  employeeId: string;
  employeeName: string;
  hasPhoto?: boolean;
  departmentName: string;
  designation: string;
  reviewerName: string;
  reviewerRole: string;
  cycleName: string; // e.g. "Q2 2026"
  rating: number; // e.g., 4.5 out of 5
  kpis: KPI[];
  strengths: string[];
  areasOfImprovement: string[];
  status: ReviewStatus;
  reviewDate: string;
  nextReviewDate: string;
  selfReview?: EmployeeSelfReview;
  managerComments?: string;
  promotionRecommended?: boolean;
}

/** What a reviewer enters; reviewer identity, date and KPI-derived rating are the server's. */
export interface ReviewInput {
  employeeId: string;
  cycleName: string;
  rating?: number;
  status?: ReviewStatus;
  strengths?: string[];
  areasOfImprovement?: string[];
  managerComments?: string;
  nextReviewDate?: string;
  promotionRecommended?: boolean;
}

export type ReviewUpdate = Partial<Omit<ReviewInput, 'employeeId'>>;

export interface SelfReviewInput {
  accomplishments: string;
  challengesFaced: string;
  selfRating: number;
  careerAspirations: string;
}

export type AppraisalCycleStatus = 'Draft' | 'Active' | 'Closed' | 'Archived';
export type AppraisalCycleType = 'Annual Review' | 'Mid-Year Review' | 'Quarterly OKR';

export interface AppraisalCycle {
  id: string;
  name: string;
  type?: AppraisalCycleType | null;
  startDate: string;
  endDate: string;
  status: AppraisalCycleStatus;
  description?: string;
  participantCount: number;
  completedCount: number;
  createdBy?: string;
}

export interface AppraisalCycleInput {
  name: string;
  type?: AppraisalCycleType;
  startDate: string;
  endDate: string;
  status?: AppraisalCycleStatus;
  description?: string;
}

export interface PerformanceAnalytics {
  ratingTrends: { cycle: string; avgRating: number; completionRate: number }[];
  departmentRatings: { department: string; avgRating: number; count: number }[];
  ratingDistribution: { ratingGroup: string; count: number; percentage: number }[];
}

