import React, { useState, useEffect } from 'react';
import { envConfig } from '../../config/env.config';
import { Briefcase, CheckCircle2, Loader2, Sparkles } from 'lucide-react';
import { Skeleton } from '../../components/ui/Skeleton';
import { Button } from '../../components/ui/Button';

export const LoadingPage: React.FC<{ onComplete?: () => void }> = ({ onComplete }) => {
  const [currentStepIndex, setCurrentStepIndex] = useState(0);

  const steps = [
    `Connecting to ${envConfig.appTitle}…`,
    'Authenticating session credentials & role matrix...',
    'Fetching employee records & department schemas...',
    'Initializing analytics dashboard & performance modules...',
    'Finalizing workspace render...',
  ];

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentStepIndex((prev) => {
        if (prev < steps.length - 1) {
          return prev + 1;
        } else {
          clearInterval(timer);
          if (onComplete) onComplete();
          return prev;
        }
      });
    }, 900);

    return () => clearInterval(timer);
  }, [onComplete, steps.length]);

  return (
    <div className="min-h-[85vh] flex flex-col items-center justify-center p-6 bg-background text-foreground transition-colors">
      <div className="max-w-md w-full space-y-8 text-center">
        {/* Logo & Spinner Header */}
        <div className="relative inline-block">
          <div className="h-20 w-20 rounded-2xl bg-gradient-to-br from-indigo-600 via-indigo-700 to-violet-800 text-white flex items-center justify-center mx-auto shadow-2xl ring-4 ring-primary/20">
            <Briefcase className="h-10 w-10 text-white animate-bounce" />
          </div>
          <div className="absolute -bottom-2 -right-2 p-1.5 rounded-full bg-card border border-border shadow-md">
            <Loader2 className="h-5 w-5 text-primary animate-spin" />
          </div>
        </div>

        {/* Title */}
        <div className="space-y-1">
          <h2 className="text-2xl font-bold tracking-tight text-foreground">
            {`Initializing ${envConfig.appTitle}`}
          </h2>
          <p className="text-xs text-muted-foreground">
            Enterprise Workforce Management System
          </p>
        </div>

        {/* Progress Bar */}
        <div className="space-y-2 text-left">
          <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
            <span>System Progress</span>
            <span>{Math.round(((currentStepIndex + 1) / steps.length) * 100)}%</span>
          </div>
          <div className="h-2 w-full bg-muted rounded-full overflow-hidden p-0.5 border border-border">
            <div
              className="h-full bg-gradient-to-r from-indigo-500 to-violet-600 rounded-full transition-all duration-500"
              style={{ width: `${((currentStepIndex + 1) / steps.length) * 100}%` }}
            />
          </div>
        </div>

        {/* Dynamic Step Logs */}
        <div className="p-4 rounded-xl border border-border bg-card/70 text-left space-y-2 shadow-2xs font-mono text-xs">
          {steps.map((step, idx) => {
            const isDone = idx < currentStepIndex;
            const isCurrent = idx === currentStepIndex;

            return (
              <div
                key={step}
                className={`flex items-start gap-2.5 transition-all duration-300 ${
                  isDone
                    ? 'text-muted-foreground'
                    : isCurrent
                    ? 'text-primary font-bold scale-[1.01]'
                    : 'text-muted-foreground/30'
                }`}
              >
                {isDone ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
                ) : isCurrent ? (
                  <Loader2 className="h-4 w-4 text-primary animate-spin shrink-0 mt-0.5" />
                ) : (
                  <div className="h-4 w-4 rounded-full border border-border shrink-0 mt-0.5" />
                )}
                <span className="truncate">{step}</span>
              </div>
            );
          })}
        </div>

        {/* Mock Skeleton Preview below */}
        <div className="pt-4 border-t border-border/80 space-y-3 opacity-60">
          <div className="flex items-center gap-3">
            <Skeleton className="h-10 w-10 rounded-xl" />
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-3.5 w-1/2 rounded-md" />
              <Skeleton className="h-2.5 w-3/4 rounded-md" />
            </div>
          </div>
          <Skeleton className="h-16 w-full rounded-xl" />
        </div>

        {onComplete && currentStepIndex === steps.length - 1 && (
          <Button onClick={onComplete} className="w-full gap-2 shadow-lg">
            <Sparkles className="h-4 w-4" />
            Launch Dashboard Now
          </Button>
        )}
      </div>
    </div>
  );
};
