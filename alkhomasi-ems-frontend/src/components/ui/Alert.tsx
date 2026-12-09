import React from 'react';
import { AlertCircle, CheckCircle2, Info, XCircle } from 'lucide-react';
import { cn } from '../../lib/utils';

export interface AlertProps {
  type?: 'info' | 'success' | 'warning' | 'error';
  title?: string;
  message: string;
  className?: string;
  action?: React.ReactNode;
}

export const Alert: React.FC<AlertProps> = ({
  type = 'info',
  title,
  message,
  className,
  action,
}) => {
  const styles = {
    info: 'bg-sky-50 dark:bg-sky-950/40 border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-200',
    success: 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200',
    warning: 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200',
    error: 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200',
  }[type];

  const icons = {
    info: <Info className="h-5 w-5 text-sky-600 dark:text-sky-400 shrink-0" />,
    success: <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0" />,
    warning: <AlertCircle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0" />,
    error: <XCircle className="h-5 w-5 text-rose-600 dark:text-rose-400 shrink-0" />,
  }[type];

  return (
    <div className={cn('flex items-start gap-3 rounded-lg border p-4 text-sm shadow-2xs', styles, className)}>
      {icons}
      <div className="flex-1">
        {title && <h4 className="font-semibold leading-tight mb-1">{title}</h4>}
        <p className="leading-relaxed">{message}</p>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
};
