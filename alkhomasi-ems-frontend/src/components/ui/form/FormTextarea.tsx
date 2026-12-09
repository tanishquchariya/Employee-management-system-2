import React from 'react';
import { useFormContext, Controller } from 'react-hook-form';
import { cn } from '../../../lib/utils';

export interface FormTextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  name: string;
  label?: string;
  helperText?: string;
  required?: boolean;
  maxLength?: number;
  showCharCount?: boolean;
}

export const FormTextarea: React.FC<FormTextareaProps> = ({
  name,
  label,
  helperText,
  required,
  maxLength,
  showCharCount = false,
  className,
  rows = 3,
  disabled = false,
  ...props
}) => {
  const { control } = useFormContext();

  return (
    <Controller
      name={name}
      control={control}
      render={({ field, fieldState: { error } }) => {
        const charCount = (field.value || '').length;

        return (
          <div className="w-full space-y-1">
            <div className="flex justify-between items-center">
              {label && (
                <label
                  htmlFor={name}
                  className="block text-xs font-semibold text-foreground/90 uppercase tracking-wider"
                >
                  {label} {required && <span className="text-destructive font-bold ml-0.5">*</span>}
                </label>
              )}
              {showCharCount && maxLength && (
                <span className={cn('text-[10px] text-muted-foreground font-mono', charCount >= maxLength && 'text-destructive font-bold')}>
                  {charCount}/{maxLength}
                </span>
              )}
            </div>
            <textarea
              id={name}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${name}-error` : undefined}
              aria-required={required || undefined}
              rows={rows}
              maxLength={maxLength}
              disabled={disabled}
              {...field}
              value={field.value ?? ''}
              className={cn(
                'flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 resize-y min-h-[70px]',
                error && 'border-destructive focus-visible:ring-destructive',
                className
              )}
              {...props}
            />
            {error && <p id={`${name}-error`} className="text-xs text-destructive mt-1">{error.message}</p>}
            {!error && helperText && <p className="text-xs text-muted-foreground mt-1">{helperText}</p>}
          </div>
        );
      }}
    />
  );
};
