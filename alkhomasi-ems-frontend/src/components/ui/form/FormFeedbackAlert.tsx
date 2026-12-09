import React from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle, CornerDownRight } from 'lucide-react';
import { cn } from '../../../lib/utils';

export interface FormFeedbackAlertProps {
  variant?: 'error' | 'success' | 'warning' | 'info';
  title?: string;
  description?: string;
  errors?: string[];
  fieldErrors?: Record<string, string>;
  className?: string;
  onClose?: () => void;
}

export const FormFeedbackAlert: React.FC<FormFeedbackAlertProps> = ({
  variant = 'error',
  title,
  description,
  errors = [],
  fieldErrors = {},
  className,
  onClose,
}) => {
  const icons = {
    error: <XCircle className="h-5 w-5 text-destructive shrink-0 mt-0.5" />,
    success: <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />,
    warning: <AlertTriangle className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" />,
    info: <Info className="h-5 w-5 text-blue-500 shrink-0 mt-0.5" />,
  };

  const borderStyles = {
    error: 'border-destructive/30 bg-destructive/5 dark:bg-destructive/10 text-foreground',
    success: 'border-emerald-500/30 bg-emerald-500/5 dark:bg-emerald-950/20 text-foreground',
    warning: 'border-amber-500/30 bg-amber-500/5 dark:bg-amber-950/20 text-foreground',
    info: 'border-blue-500/30 bg-blue-500/5 dark:bg-blue-950/20 text-foreground',
  };

  const fieldEntries = Object.entries(fieldErrors);

  const focusField = (fieldName: string) => {
    const el = document.querySelector(`[name="${fieldName}"], #${fieldName}`) as HTMLElement;
    if (el) {
      el.focus();
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  return (
    <div
      className={cn(
        'p-4 rounded-xl border text-xs leading-relaxed transition-all shadow-2xs relative flex gap-3 items-start',
        borderStyles[variant],
        className
      )}
      role="alert"
    >
      {icons[variant]}
      <div className="flex-1 space-y-1.5 min-w-0">
        {title && <h5 className="font-bold text-sm tracking-tight">{title}</h5>}
        {description && <p className="text-muted-foreground">{description}</p>}

        {errors.length > 0 && (
          <ul className="list-disc list-inside space-y-1 text-destructive font-medium mt-1.5">
            {errors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
        )}

        {fieldEntries.length > 0 && (
          <div className="mt-2 pt-2 border-t border-destructive/20 space-y-1">
            <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider block">
              Validation Issues ({fieldEntries.length}):
            </span>
            <div className="space-y-1">
              {fieldEntries.map(([field, msg]) => (
                <button
                  key={field}
                  type="button"
                  onClick={() => focusField(field)}
                  className="flex items-center gap-1.5 text-xs text-destructive hover:underline text-left cursor-pointer font-medium group"
                >
                  <CornerDownRight className="h-3 w-3 shrink-0 text-destructive/70 group-hover:text-destructive" />
                  <span className="capitalize font-bold">{field}:</span>
                  <span>{msg}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {onClose && (
        <button
          type="button"
          onClick={onClose}
          className="text-muted-foreground hover:text-foreground transition-colors p-1 rounded-md cursor-pointer shrink-0 -mr-1 -mt-1"
          aria-label="Close alert"
        >
          &times;
        </button>
      )}
    </div>
  );
};
