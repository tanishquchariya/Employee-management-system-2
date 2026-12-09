import React, { useEffect } from 'react';
import { isValidationError } from '../../services/validation/assertRequired';
import { handleApiError } from '../../lib/errorHandler';
import { logger } from '../../lib/logger';

/**
 * Component that attaches global listeners for uncaught runtime errors
 * and unhandled promise rejections across the application.
 */
export const GlobalErrorListener: React.FC = () => {
  useEffect(() => {
    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      // Prevent browser default error banner if needed
      logger.error('Unhandled Promise Rejection Detected', event.reason);
      
      /*
       * A validation failure is never an "Unhandled Async Error".
       *
       * The component that raised it has already told the user what to fix, so
       * reporting it again here produced a second and third toast — one of them
       * claiming an unhandled fault for what was ordinary input validation.
       */
      if (isValidationError(event.reason)) {
        logger.info('Validation error surfaced by its own component; not re-reporting globally.');
        return;
      }

      handleApiError(event.reason, {
        contextName: 'Async Task',
        title: 'Unhandled Async Error',
      });
    };

    const handleGlobalError = (event: ErrorEvent) => {
      // Ignore routine browser extension script errors or cross-origin iframe noise
      if (event.filename && (event.filename.includes('chrome-extension') || event.filename.includes('moz-extension'))) {
        return;
      }

      logger.error(`Global Script Error: ${event.message}`, event.error, {
        filename: event.filename,
        lineno: event.lineno,
        colno: event.colno,
      });
    };

    window.addEventListener('unhandledrejection', handleUnhandledRejection);
    window.addEventListener('error', handleGlobalError);

    return () => {
      window.removeEventListener('unhandledrejection', handleUnhandledRejection);
      window.removeEventListener('error', handleGlobalError);
    };
  }, []);

  return null;
};
