import React, { Component, ErrorInfo, ReactNode } from 'react';
import { ErrorFallback } from './ErrorFallback';
import { logger } from '../../lib/logger';

export interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode | ((props: { error: Error | null; resetError: () => void }) => ReactNode);
  variant?: 'page' | 'card' | 'inline';
  title?: string;
  description?: string;
  onReset?: () => void;
  onError?: (error: Error, errorInfo: ErrorInfo) => void;
}

export interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public override state: ErrorBoundaryState = {
    hasError: false,
    error: null,
    errorInfo: null,
  };

  public static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, error, errorInfo: null };
  }

  public override componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    logger.error('Uncaught Error Boundary Exception', error, { componentStack: errorInfo.componentStack });
    this.setState({ errorInfo });
    this.props.onError?.(error, errorInfo);
  }

  private handleReset = () => {
    this.props.onReset?.();
    this.setState({ hasError: false, error: null, errorInfo: null });
  };

  public override render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        if (typeof this.props.fallback === 'function') {
          return this.props.fallback({
            error: this.state.error,
            resetError: this.handleReset,
          });
        }
        return this.props.fallback;
      }

      return (
        <ErrorFallback
          title={this.props.title}
          description={this.props.description}
          error={this.state.error}
          errorInfo={this.state.errorInfo}
          resetError={this.handleReset}
          variant={this.props.variant || 'page'}
        />
      );
    }

    return this.props.children;
  }
}

/**
 * Feature-level or Widget-level Error Boundary wrapper for granular isolation.
 */
export const FeatureErrorBoundary: React.FC<{
  children: ReactNode;
  title?: string;
  description?: string;
  variant?: 'card' | 'inline';
}> = ({ children, title, description, variant = 'card' }) => {
  return (
    <ErrorBoundary title={title} description={description} variant={variant}>
      {children}
    </ErrorBoundary>
  );
};
