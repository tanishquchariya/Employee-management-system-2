import React from 'react';
import { ServerCrash, RefreshCw, Home } from 'lucide-react';
import { Button } from '../../components/ui/Button';

export interface ServerErrorPageProps {
  onRetry?: () => void;
  onGoHome?: () => void;
  errorDetails?: string;
}

export const ServerErrorPage: React.FC<ServerErrorPageProps> = ({
  onRetry = () => window.location.reload(),
  onGoHome = () => (window.location.href = '/'),
  errorDetails,
}) => {
  return (
    <div className="min-h-[70vh] flex items-center justify-center p-6">
      <div className="max-w-md w-full text-center space-y-6 bg-card border border-border p-8 rounded-2xl shadow-xl">
        <div className="w-16 h-16 bg-destructive/10 text-destructive rounded-2xl flex items-center justify-center mx-auto ring-8 ring-destructive/5">
          <ServerCrash className="w-8 h-8" />
        </div>
        
        <div className="space-y-2">
          <span className="text-xs font-bold uppercase tracking-widest text-destructive">Error 500</span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Internal Server Error</h1>
          <p className="text-sm text-muted-foreground">
            Something unexpected went wrong on our end. Our engineering team has been notified.
          </p>
        </div>

        {errorDetails && (
          <div className="p-3 bg-muted rounded-lg text-left text-xs font-mono text-muted-foreground overflow-x-auto">
            {errorDetails}
          </div>
        )}

        <div className="flex items-center justify-center gap-3 pt-2">
          <Button variant="outline" onClick={onGoHome} leftIcon={<Home className="w-4 h-4" />}>
            Back to Dashboard
          </Button>
          <Button variant="primary" onClick={onRetry} leftIcon={<RefreshCw className="w-4 h-4" />}>
            Try Again
          </Button>
        </div>
      </div>
    </div>
  );
};
