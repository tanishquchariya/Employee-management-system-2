import React from 'react';
import { AlertCircle, XCircle } from 'lucide-react';
import { cn } from '../../lib/utils';
import { FieldValidationError } from '../../lib/errorHandler';

export interface ValidationErrorCalloutProps {
  title?: string;
  errors?: string[] | FieldValidationError[] | Record<string, string[]> | null;
  className?: string;
  onDismiss?: () => void;
}

export const ValidationErrorCallout: React.FC<ValidationErrorCalloutProps> = ({
  title = 'Please correct the following errors',
  errors,
  className,
  onDismiss,
}) => {
  if (!errors) return null;

  let errorList: { field?: string; message: string }[] = [];

  if (Array.isArray(errors)) {
    errorList = errors.map((err) => {
      if (typeof err === 'string') return { message: err };
      return { field: err.field, message: err.message };
    });
  } else if (typeof errors === 'object') {
    Object.entries(errors).forEach(([field, msgs]) => {
      const messages = Array.isArray(msgs) ? msgs : [String(msgs)];
      messages.forEach((msg) => {
        errorList.push({ field, message: msg });
      });
    });
  }

  if (errorList.length === 0) return null;

  return (
    <div
      className={cn(
        'p-3.5 rounded-xl bg-destructive/10 border border-destructive/20 text-destructive text-xs space-y-2 animate-in fade-in slide-in-from-top-1 duration-200',
        className
      )}
      role="alert"
    >
      <div className="flex items-center justify-between font-semibold">
        <div className="flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 text-destructive" />
          <span>{title}</span>
        </div>
        {onDismiss && (
          <button
            onClick={onDismiss}
            className="text-destructive/70 hover:text-destructive p-0.5 rounded-md hover:bg-destructive/10 transition-colors"
            type="button"
            aria-label="Dismiss error summary"
          >
            <XCircle className="h-4 w-4" />
          </button>
        )}
      </div>

      <ul className="list-disc list-inside space-y-1 pl-1 text-muted-foreground font-medium">
        {errorList.map((err, idx) => (
          <li key={idx} className="text-foreground/90">
            {err.field && <strong className="capitalize text-destructive mr-1">{err.field}:</strong>}
            {err.message}
          </li>
        ))}
      </ul>
    </div>
  );
};
