import { QueryClient, QueryCache, MutationCache } from '@tanstack/react-query';
import { handleApiError } from './errorHandler';

// Default Query Client configuration for Al Khomasi EMS
export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      // Only show global toast if query meta doesn't explicitly disable it
      if (query.meta?.suppressToast !== true) {
        handleApiError(error, {
          contextName: (query.meta?.title as string) || 'Data Fetching',
        });
      }
    },
  }),
  mutationCache: new MutationCache({
    onError: (error, _variables, _context, mutation) => {
      if (mutation.meta?.suppressToast !== true) {
        handleApiError(error, {
          contextName: (mutation.meta?.title as string) || 'Action Execution',
        });
      }
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000, // 5 minutes fresh data
      gcTime: 15 * 60 * 1000, // 15 minutes cache retention
      refetchOnWindowFocus: false,
      refetchOnReconnect: true,
      refetchOnMount: true,
      retry: (failureCount, error: unknown) => {
        const err = error as { status?: number; message?: string } | null;
        // Do not retry authorization or non-retriable 40x errors
        // A cancelled request is not retried; it was cancelled on purpose.
        if ((err as { code?: string } | null)?.code === 'ERR_ABORTED') {
          return false;
        }
        // A 4xx answer is the server's decision about this request; asking
        // again gets the same answer after a visible delay. Only a timeout
        // (408) or rate limit (429) can change on retry.
        const status = err?.status;
        if (typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 429) {
          return false;
        }
        if (err?.message?.toLowerCase().includes('permission') || err?.message?.toLowerCase().includes('forbidden')) {
          return false;
        }
        return failureCount < 2;
      },
    },
    mutations: {
      retry: 0,
    },
  },
});

