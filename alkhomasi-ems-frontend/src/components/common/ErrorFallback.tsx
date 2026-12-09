import React, { useState } from 'react';
import { AlertTriangle, RefreshCw, Home, ChevronDown, ChevronUp, Copy, Check, ShieldAlert } from 'lucide-react';
import { Button } from '../ui/Button';
import { toast } from '../../context/ToastContext';
import { cn } from '../../lib/utils';

export interface ErrorFallbackProps {
  title?: string;
  description?: string;
  error?: Error | null;
  errorInfo?: { componentStack?: string | null } | null;
  resetError?: () => void;
  onGoHome?: () => void;
  variant?: 'page' | 'card' | 'inline';
  className?: string;
}

export const ErrorFallback: React.FC<ErrorFallbackProps> = ({
  title = 'Something went wrong',
  description = 'An unexpected error occurred while rendering this section. Our system has logged this incident.',
  error,
  errorInfo,
  resetError,
  onGoHome = () => {
    window.location.href = '/';
  },
  variant = 'page',
  className,
}) => {
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleCopyDiagnostics = () => {
    const diagnosticText = `[Error Diagnostic Log]
Timestamp: ${new Date().toISOString()}
URL: ${typeof window !== 'undefined' ? window.location.href : 'N/A'}
Error Name: ${error?.name || 'Error'}
Error Message: ${error?.message || 'No message'}
Stack Trace:
${error?.stack || 'No stack trace'}
Component Stack:
${errorInfo?.componentStack || 'N/A'}
`;

    navigator.clipboard.writeText(diagnosticText).then(() => {
      setCopied(true);
      toast.success('Diagnostics copied to clipboard', {
        description: 'You can attach this info when reporting an issue.',
      });
      setTimeout(() => setCopied(false), 2000);
    }).catch(() => {
      toast.error('Failed to copy diagnostics');
    });
  };

  const isCard = variant === 'card';
  const isInline = variant === 'inline';

  if (isInline) {
    return (
      <div className={cn("p-4 rounded-xl border border-destructive/30 bg-destructive/5 text-destructive flex items-center justify-between gap-3 text-sm my-2", className)}>
        <div className="flex items-center gap-2.5 min-w-0">
          <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
          <span className="truncate font-medium">{error?.message || title}</span>
        </div>
        {resetError && (
          <Button size="sm" variant="outline" onClick={resetError} className="shrink-0 gap-1.5 h-8">
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </Button>
        )}
      </div>
    );
  }

  if (isCard) {
    return (
      <div className={cn("p-6 rounded-2xl border border-destructive/20 bg-card shadow-xs text-center space-y-4 my-2", className)}>
        <div className="w-12 h-12 bg-destructive/10 text-destructive rounded-2xl flex items-center justify-center mx-auto">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h3 className="text-base font-bold text-foreground">{title}</h3>
          <p className="text-xs text-muted-foreground max-w-md mx-auto">{description}</p>
        </div>

        {error && (
          <div className="text-left text-xs bg-muted/60 border rounded-xl p-3 font-mono text-destructive max-h-24 overflow-y-auto">
            {error.message}
          </div>
        )}

        <div className="flex items-center justify-center gap-2.5 pt-1">
          {resetError && (
            <Button size="sm" variant="primary" onClick={resetError} leftIcon={<RefreshCw className="w-3.5 h-3.5" />}>
              Try Again
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={handleCopyDiagnostics} leftIcon={copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}>
            {copied ? 'Copied' : 'Copy Error'}
          </Button>
        </div>
      </div>
    );
  }

  // Default 'page' variant
  return (
    <div className={cn("min-h-[60vh] flex items-center justify-center p-4 sm:p-6", className)}>
      <div className="max-w-xl w-full bg-card rounded-3xl shadow-xl border border-border/80 p-6 sm:p-8 text-center space-y-6">
        <div className="w-16 h-16 bg-destructive/10 text-destructive rounded-2xl flex items-center justify-center mx-auto shadow-xs">
          <ShieldAlert className="w-8 h-8" />
        </div>

        <div className="space-y-2">
          <h1 className="text-xl sm:text-2xl font-bold text-foreground tracking-tight">{title}</h1>
          <p className="text-xs sm:text-sm text-muted-foreground max-w-lg mx-auto leading-relaxed">
            {description}
          </p>
        </div>

        {/* Diagnostics Collapsible */}
        <div className="border border-border/80 rounded-2xl overflow-hidden bg-muted/30 text-left">
          <button
            onClick={() => setShowDiagnostics(!showDiagnostics)}
            className="w-full px-4 py-3 text-xs font-semibold text-muted-foreground hover:text-foreground flex items-center justify-between transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
              Technical Diagnostic Details
            </span>
            {showDiagnostics ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>

          {showDiagnostics && (
            <div className="p-4 border-t border-border/60 bg-muted/60 space-y-3 font-mono text-xs">
              <div>
                <span className="text-muted-foreground block text-[10px] uppercase font-sans tracking-wider mb-0.5">Error Message:</span>
                <p className="text-destructive font-semibold break-words">{error?.message || 'Unknown Exception'}</p>
              </div>

              {error?.stack && (
                <div>
                  <span className="text-muted-foreground block text-[10px] uppercase font-sans tracking-wider mb-0.5">Stack Trace:</span>
                  <pre className="text-[11px] text-muted-foreground bg-background p-2.5 rounded-lg border overflow-x-auto max-h-36 leading-tight">
                    {error.stack}
                  </pre>
                </div>
              )}

              {errorInfo?.componentStack && (
                <div>
                  <span className="text-muted-foreground block text-[10px] uppercase font-sans tracking-wider mb-0.5">Component Stack:</span>
                  <pre className="text-[11px] text-muted-foreground bg-background p-2.5 rounded-lg border overflow-x-auto max-h-28 leading-tight">
                    {errorInfo.componentStack}
                  </pre>
                </div>
              )}

              <div className="pt-1 flex justify-end">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={handleCopyDiagnostics}
                  className="h-7 text-[11px] gap-1.5"
                >
                  {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                  {copied ? 'Copied' : 'Copy Diagnostic Log'}
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* Action Controls */}
        <div className="flex flex-col sm:flex-row gap-3 justify-center pt-2">
          {resetError && (
            <Button
              variant="primary"
              onClick={resetError}
              leftIcon={<RefreshCw className="w-4 h-4" />}
            >
              Try Again
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() => window.location.reload()}
            leftIcon={<RefreshCw className="w-4 h-4" />}
          >
            Reload Page
          </Button>
          <Button
            variant="secondary"
            onClick={onGoHome}
            leftIcon={<Home className="w-4 h-4" />}
          >
            Dashboard
          </Button>
        </div>
      </div>
    </div>
  );
};
