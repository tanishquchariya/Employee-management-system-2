import { useQuery } from '@tanstack/react-query';
import { useErrorModeVersion } from '../../components/hooks/useErrorModeVersion';
import { performanceService } from '../../services/performance.service';
import { queryKeys } from '../../lib/queryKeys';

/*
 * The lists behind the page's summary cards and tab counts. The page and the
 * tabs call the same hook with the same key, so the cache serves both from one
 * request.
 */
export const usePerformanceReviews = () => {
  const listenErrorToggle = useErrorModeVersion();
  return useQuery({
    queryKey: [...queryKeys.performance.reviews(), listenErrorToggle],
    queryFn: () => performanceService.getPerformanceReviews(),
  });
};

export const usePerformanceGoals = () => {
  const listenErrorToggle = useErrorModeVersion();
  return useQuery({
    queryKey: [...queryKeys.performance.goals(), listenErrorToggle],
    queryFn: () => performanceService.getPerformanceGoals(),
  });
};

export const usePerformanceFeedback = () => {
  const listenErrorToggle = useErrorModeVersion();
  return useQuery({
    queryKey: [...queryKeys.performance.feedback(), listenErrorToggle],
    queryFn: () => performanceService.getContinuousFeedback(),
  });
};

export const usePerformancePromotions = (enabled = true) => {
  const listenErrorToggle = useErrorModeVersion();
  return useQuery({
    queryKey: [...queryKeys.performance.promotions(), listenErrorToggle],
    queryFn: () => performanceService.getPromotionRecords(),
    enabled,
  });
};
