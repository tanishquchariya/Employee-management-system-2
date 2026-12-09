import React, { Suspense, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useEmployeeOptions } from '../shared/useEmployeeOptions';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Award,
  Plus,
  Star,
  CheckCircle2,
  TrendingUp,
  Target,
  FileCheck2,
  MessageSquare,
  BarChart3,
  ThumbsUp,
  Layers,
} from 'lucide-react';

import { performanceService } from '../../services/performance.service';
import { queryKeys } from '../../lib/queryKeys';
import { ContinuousFeedback, PerformanceReview, PromotionRecord, ReviewInput } from '../../types/performance';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { PERMISSIONS } from '../../config/permissions';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { Card, CardContent } from '../../components/ui/Card';
import { Tabs } from '../../components/ui/Tabs';
import { PageSkeleton } from '../../components/common/PageSkeleton';
import { DataLoadError } from '../../components/common/StateView';
import { AddReviewDialog } from './AddReviewDialog';
import { FeedbackModal } from './FeedbackModal';
import { PromotionModal } from './PromotionModal';
import {
  usePerformanceReviews,
  usePerformanceGoals,
  usePerformanceFeedback,
  usePerformancePromotions,
} from './usePerformanceData';
import { ReviewsTab, formatScore } from './tabs/ReviewsTab';
import { GoalsTab } from './tabs/GoalsTab';
import { KpisTab } from './tabs/KpisTab';
import { FeedbackTab } from './tabs/FeedbackTab';
import { PromotionsTab } from './tabs/PromotionsTab';

// Charts load only when the analytics tab is opened.
const PerformanceAnalyticsTab = React.lazy(() =>
  import('./tabs/PerformanceAnalyticsTab').then((m) => ({ default: m.PerformanceAnalyticsTab }))
);

type TabId = 'reviews' | 'goals' | 'kpis' | 'feedback' | 'promotions' | 'analytics';
const TAB_IDS: TabId[] = ['reviews', 'goals', 'kpis', 'feedback', 'promotions', 'analytics'];

/*
 * Layout, summary cards, tab switching and the header dialogs. Each tab owns
 * its own queries and dialogs; the lists behind the cards and tab counts are
 * shared through usePerformanceData, so they are fetched once. What a role may
 * do mirrors the server: manage_dept reaches its own department, view_own the
 * caller's own records, and only performance.manage records promotions.
 */
export const PerformancePage: React.FC = () => {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { hasPermission, currentUser } = useAuth();

  const canManageAll = hasPermission(PERMISSIONS.PERFORMANCE_MANAGE);
  const canManage = canManageAll || hasPermission(PERMISSIONS.PERFORMANCE_MANAGE_DEPT);
  const canSeeAnalytics = hasPermission(PERMISSIONS.PERFORMANCE_VIEW) || hasPermission(PERMISSIONS.PERFORMANCE_MANAGE_DEPT);
  // GET /performance/promotions: org-wide with view/manage, own department with manage_dept.
  const canSeePromotions = hasPermission(PERMISSIONS.PERFORMANCE_VIEW) || canManage;
  // A department-scoped reviewer sees their own department only; say so rather than imply org-wide figures.
  const departmentOnly = !hasPermission(PERMISSIONS.PERFORMANCE_VIEW) && !canManageAll && canManage;

  // The tab is in the URL, so reload, back/forward and deep links keep it.
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get('tab') as TabId | null;
  const available = TAB_IDS.filter((t) => (t !== 'promotions' || canSeePromotions) && (t !== 'analytics' || canSeeAnalytics));
  const activeTab: TabId = requested && available.includes(requested) ? requested : 'reviews';
  const setActiveTab = (tab: string) => {
    const next = new URLSearchParams(searchParams);
    if (tab === 'reviews') next.delete('tab'); else next.set('tab', tab);
    setSearchParams(next);
  };

  // Shared by the list tabs, so a search survives switching between them.
  const [searchQuery, setSearchQuery] = useState('');

  const [reviewDialog, setReviewDialog] = useState<{ open: boolean; review: PerformanceReview | null }>({ open: false, review: null });
  const [isFeedbackModalOpen, setIsFeedbackModalOpen] = useState(false);
  const [isPromotionModalOpen, setIsPromotionModalOpen] = useState(false);

  const { data: reviews = [] } = usePerformanceReviews();
  const { data: goals = [] } = usePerformanceGoals();
  const { data: feedbackList = [] } = usePerformanceFeedback();
  const { data: promotionList = [] } = usePerformancePromotions(canSeePromotions);
  const { data: cycles = [], isError: cyclesFailed, refetch: refetchCycles } = useQuery({
    queryKey: queryKeys.appraisals.cycles(),
    queryFn: () => performanceService.getAppraisalCycles(),
    enabled: canManage,
  });

  // Caller-scoped list for the review, feedback and promotion pickers.
  const { data: employees = [] } = useEmployeeOptions();
  const reviewableEmployees = employees.filter((e) => e.id !== currentUser?.employeeId);

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.performance.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.appraisals.all });
  };

  const saveReviewMutation = useMutation({
    mutationFn: ({ id, data }: { id?: string; data: ReviewInput }) =>
      id ? performanceService.updatePerformanceReview(id, data) : performanceService.createPerformanceReview(data),
    onSuccess: (saved, { id }) => {
      invalidateAll();
      setReviewDialog({ open: false, review: null });
      toast.success(id ? 'Review updated' : 'Review created', `${saved.employeeName} · ${saved.cycleName} is now "${saved.status}".`);
    },
  });

  const addFeedbackMutation = useMutation({
    mutationFn: (fb: Pick<ContinuousFeedback, 'employeeId' | 'type' | 'message' | 'tags'>) => performanceService.addContinuousFeedback(fb),
    onSuccess: (fb) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.performance.all });
      setIsFeedbackModalOpen(false);
      toast.success('Feedback sent', `Your ${fb.type.toLowerCase()} feedback for ${fb.employeeName} was recorded.`);
    },
  });

  const createPromotionMutation = useMutation({
    mutationFn: (rec: Omit<PromotionRecord, 'id'>) => performanceService.createPromotionRecord(rec),
    onSuccess: (rec) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.performance.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.employees.all });
      setIsPromotionModalOpen(false);
      toast.success('Promotion recorded', `${rec.employeeName} is now ${rec.newDesignation}.`);
    },
  });

  // Unrated reviews (rating 0) are not averaged in as zeros; with none rated there is no average.
  const rated = reviews.filter((r) => r.rating > 0);
  const avgRating = rated.length ? rated.reduce((sum, r) => sum + r.rating, 0) / rated.length : null;
  const completedReviewsCount = reviews.filter((r) => r.status === 'Completed').length;
  const completedGoalsCount = goals.filter((g) => g.status === 'Completed').length;
  const goalCompletionPercent = goals.length ? Math.round((completedGoalsCount / goals.length) * 100) : null;

  const tabs = [
    { id: 'reviews', label: 'Appraisals', icon: <FileCheck2 className="h-4 w-4" />, badge: reviews.length },
    { id: 'goals', label: 'Goals & OKRs', icon: <Target className="h-4 w-4" />, badge: goals.length },
    { id: 'kpis', label: 'Weighted KPIs', icon: <Layers className="h-4 w-4" /> },
    { id: 'feedback', label: 'Feedback', icon: <MessageSquare className="h-4 w-4" />, badge: feedbackList.length },
    ...(canSeePromotions ? [{ id: 'promotions', label: 'Promotions', icon: <Award className="h-4 w-4" />, badge: promotionList.length }] : []),
    ...(canSeeAnalytics ? [{ id: 'analytics', label: 'Analytics', icon: <BarChart3 className="h-4 w-4" /> }] : []),
  ];

  const cards = [
    {
      label: 'Average rating',
      value: avgRating === null ? '—' : `${formatScore(avgRating)} / 5`,
      hint: avgRating === null ? 'No appraisal rated yet' : `Across ${rated.length} rated appraisal(s)`,
      icon: <Star className="h-6 w-6 fill-amber-500" />,
      tone: 'bg-amber-500/10 border-amber-500/20 text-amber-600 dark:text-amber-400',
    },
    {
      label: 'Appraisals completed',
      value: `${completedReviewsCount} / ${reviews.length}`,
      hint: `${reviews.length - completedReviewsCount} still open`,
      icon: <CheckCircle2 className="h-6 w-6" />,
      tone: 'bg-emerald-500/10 border-emerald-500/20 text-emerald-600 dark:text-emerald-400',
    },
    {
      label: 'Goals completed',
      value: goalCompletionPercent === null ? '—' : `${goalCompletionPercent}%`,
      hint: goals.length ? `${completedGoalsCount} of ${goals.length} goals` : 'No goals set yet',
      icon: <Target className="h-6 w-6" />,
      tone: 'bg-primary/10 border-primary/20 text-primary',
    },
    {
      label: 'Promotions',
      value: canSeePromotions ? String(promotionList.length) : '—',
      hint: canSeePromotions ? 'Recorded to date' : 'Not available to your role',
      icon: <Award className="h-6 w-6" />,
      tone: 'bg-purple-500/10 border-purple-500/20 text-purple-600 dark:text-purple-400',
    },
  ];

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: 'Performance & OKRs' }]} />
      <DataLoadError show={cyclesFailed} what="Appraisal cycles" onRetry={() => { void refetchCycles(); }} />

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-foreground flex items-center gap-2">
            <Award className="h-6 w-6 text-primary" aria-hidden="true" /> Performance, KPIs & Growth
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            {departmentOnly
              ? 'Appraisals, goals, feedback and promotions for your own department only.'
              : canManage
              ? 'Appraisals, weighted KPIs, self-reviews, 360° feedback and promotions for the people in your reach.'
              : 'Your appraisals, goals and the feedback colleagues have shared with you.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canManage && (
            <Button onClick={() => setReviewDialog({ open: true, review: null })} className="gap-1.5 text-xs">
              <Plus className="h-4 w-4" /> Conduct appraisal
            </Button>
          )}
          {canManageAll && (
            <Button variant="outline" onClick={() => setIsPromotionModalOpen(true)} className="gap-1.5 text-xs">
              <Award className="h-4 w-4 text-amber-500" /> Record promotion
            </Button>
          )}
          <Button variant="secondary" onClick={() => setIsFeedbackModalOpen(true)} className="gap-1.5 text-xs">
            <ThumbsUp className="h-4 w-4 text-emerald-500" /> Give feedback
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {cards.map((c) => (
          <Card key={c.label} className="border bg-card shadow-xs">
            <CardContent className="p-4 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">{c.label}</p>
                <p className="text-2xl font-black text-foreground mt-1">{c.value}</p>
                <p className="text-[11px] text-muted-foreground mt-1 flex items-center gap-1">
                  <TrendingUp className="h-3 w-3" aria-hidden="true" /> {c.hint}
                </p>
              </div>
              <div className={`p-3 rounded-2xl border shrink-0 ${c.tone}`} aria-hidden="true">{c.icon}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Tabs tabs={tabs} activeTab={activeTab} onChange={setActiveTab} />

      <div role="tabpanel" id={`panel-${activeTab}`} aria-labelledby={`tab-${activeTab}`} className="space-y-4">
        {activeTab === 'reviews' && (
          <ReviewsTab
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            currentEmployeeId={currentUser?.employeeId}
            canWriteReviews={canManage}
            canDeleteReviews={canManageAll}
            onCreate={() => setReviewDialog({ open: true, review: null })}
            onEdit={(review) => setReviewDialog({ open: true, review })}
          />
        )}
        {activeTab === 'goals' && (
          <GoalsTab searchQuery={searchQuery} onSearchChange={setSearchQuery} canManage={canManage} currentEmployeeId={currentUser?.employeeId} />
        )}
        {activeTab === 'kpis' && <KpisTab />}
        {activeTab === 'feedback' && (
          <FeedbackTab
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            onSubmitFeedback={() => setIsFeedbackModalOpen(true)}
            currentUserId={(currentUser as { userId?: string } | null)?.userId ?? null}
            isSuperAdmin={currentUser?.role === 'Super Admin'}
          />
        )}
        {activeTab === 'promotions' && canSeePromotions && (
          <PromotionsTab
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            canRecord={canManageAll}
            onRecordPromotion={() => setIsPromotionModalOpen(true)}
          />
        )}
        {activeTab === 'analytics' && canSeeAnalytics && (
          <Suspense fallback={<PageSkeleton type="dashboard" />}>
            <PerformanceAnalyticsTab />
          </Suspense>
        )}
      </div>

      {canManage && (
        <AddReviewDialog
          isOpen={reviewDialog.open}
          review={reviewDialog.review}
          onClose={() => setReviewDialog({ open: false, review: null })}
          employees={reviewableEmployees}
          cycles={cycles}
          onSubmit={async (data) => {
            await saveReviewMutation.mutateAsync({ id: reviewDialog.review?.id, data });
          }}
          isLoading={saveReviewMutation.isPending}
        />
      )}

      <FeedbackModal
        isOpen={isFeedbackModalOpen}
        onClose={() => setIsFeedbackModalOpen(false)}
        employees={employees}
        onAdd={(fb) => addFeedbackMutation.mutate(fb)}
        isSubmitting={addFeedbackMutation.isPending}
      />

      {canManageAll && (
        <PromotionModal
          isOpen={isPromotionModalOpen}
          onClose={() => setIsPromotionModalOpen(false)}
          employees={employees}
          onAdd={(rec) => createPromotionMutation.mutate(rec)}
          isSubmitting={createPromotionMutation.isPending}
        />
      )}
    </div>
  );
};
