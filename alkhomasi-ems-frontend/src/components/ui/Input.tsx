import React from 'react';
import { cn } from '../../lib/utils';
import { DateField } from './DateField';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  error?: string;
  icon?: React.ReactNode;
  label?: string;
  helperText?: string;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, error, icon, label, helperText, id, ...props }, ref) => {
    const defaultId = React.useId();
    const inputId = id || defaultId;
    const errorId = error ? `${inputId}-error` : undefined;
    const helperId = !error && helperText ? `${inputId}-helper` : undefined;
    const describedBy = [errorId, helperId].filter(Boolean).join(' ') || undefined;

    return (
      <div className="w-full space-y-1.5">
        {label && (
          <label htmlFor={inputId} className="block text-xs font-semibold text-foreground/90 uppercase tracking-wider">
            {label}
          </label>
        )}
        {type === 'date' ? (
          /* DD/MM/YYYY whatever the browser locale; the value stays YYYY-MM-DD. */
          <DateField id={inputId} error={error} describedBy={describedBy} className={className} ref={ref} {...props} />
        ) : (
        <div className="relative flex items-center">
          {icon && (
            <div className="absolute left-3 text-muted-foreground pointer-events-none flex items-center justify-center">
              {icon}
            </div>
          )}
          <input
            id={inputId}
            type={type}
            aria-invalid={!!error}
            aria-describedby={describedBy}
            className={cn(
              'flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50',
              icon && 'pl-9',
              error && 'border-destructive focus-visible:ring-destructive',
              className
            )}
            ref={ref}
            {...props}
          />
        </div>
        )}
        {error && <p id={errorId} className="text-xs text-destructive mt-1 font-medium">{error}</p>}
        {!error && helperText && <p id={helperId} className="text-xs text-muted-foreground mt-1">{helperText}</p>}
      </div>
    );
  }
);
Input.displayName = 'Input';
