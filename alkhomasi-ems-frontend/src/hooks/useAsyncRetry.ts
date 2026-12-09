import { useState, useCallback, useRef, useEffect } from 'react';
import { ApiError } from '../services/types/api';

export interface UseAsyncRetryOptions<T> {
  autoExecute?: boolean;
  maxRetries?: number;
  initialDelayMs?: number;
  backoffFactor?: number;
  onSuccess?: (data: T) => void;
  onError?: (error: Error) => void;
}

export interface UseAsyncRetryResult<T, Args extends unknown[] = unknown[]> {
  data: T | null;
  error: Error | null;
  isLoading: boolean;
  isRetrying: boolean;
  retryCount: number;
  execute: (...args: Args) => Promise<T | null>;
  retry: () => Promise<T | null>;
  reset: () => void;
}

export function useAsyncRetry<T, Args extends unknown[] = unknown[]>(
  asyncFn: (...args: Args) => Promise<T>,
  options: UseAsyncRetryOptions<T> = {}
): UseAsyncRetryResult<T, Args> {
  const {
    autoExecute = false,
    maxRetries = 3,
    initialDelayMs = 800,
    backoffFactor = 2,
    onSuccess,
    onError,
  } = options;

  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(autoExecute);
  const [isRetrying, setIsRetrying] = useState<boolean>(false);
  const [retryCount, setRetryCount] = useState<number>(0);

  const lastArgsRef = useRef<Args | null>(null);
  const isMountedRef = useRef<boolean>(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const execute = useCallback(
    async (...args: Args): Promise<T | null> => {
      lastArgsRef.current = args;
      if (isMountedRef.current) {
        setIsLoading(true);
        setError(null);
      }

      let attempt = 0;

      while (attempt <= maxRetries) {
        try {
          if (attempt > 0 && isMountedRef.current) {
            setIsRetrying(true);
            setRetryCount(attempt);
            // Exponential backoff delay
            const delay = initialDelayMs * Math.pow(backoffFactor, attempt - 1);
            await new Promise((resolve) => setTimeout(resolve, delay));
          }

          const result = await asyncFn(...args);

          if (isMountedRef.current) {
            setData(result);
            setError(null);
            setIsLoading(false);
            setIsRetrying(false);
            setRetryCount(0);
            onSuccess?.(result);
          }
          return result;
        } catch (err: unknown) {
          const isApiError = err instanceof ApiError;
          const isRetryable = isApiError ? err.isRetryable : true;

          attempt++;

          if (!isRetryable || attempt > maxRetries) {
            if (isMountedRef.current) {
              const finalError = err instanceof Error ? err : new Error(String(err));
              setError(finalError);
              setIsLoading(false);
              setIsRetrying(false);
              onError?.(finalError);
            }
            return null;
          }
        }
      }

      return null;
    },
    [asyncFn, maxRetries, initialDelayMs, backoffFactor, onSuccess, onError]
  );

  const retry = useCallback(async (): Promise<T | null> => {
    if (lastArgsRef.current) {
      return execute(...lastArgsRef.current);
    }
    return execute(...([] as unknown as Args));
  }, [execute]);

  const reset = useCallback(() => {
    setData(null);
    setError(null);
    setIsLoading(false);
    setIsRetrying(false);
    setRetryCount(0);
  }, []);

  useEffect(() => {
    if (autoExecute) {
      const timer = setTimeout(() => {
        execute(...([] as unknown as Args));
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [autoExecute, execute]);

  return {
    data,
    error,
    isLoading,
    isRetrying,
    retryCount,
    execute,
    retry,
    reset,
  };
}
