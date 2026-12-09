import React from 'react';
import { useFormContext, Controller } from 'react-hook-form';
import { Check } from 'lucide-react';
import { cn } from '../../../lib/utils';

export interface FormCheckboxProps {
  name: string;
  label: React.ReactNode;
  description?: React.ReactNode;
  helperText?: string;
  disabled?: boolean;
  className?: string;
}

export const FormCheckbox: React.FC<FormCheckboxProps> = ({
  name,
  label,
  description,
  helperText,
  disabled = false,
  className,
}) => {
  const { control } = useFormContext();

  return (
    <Controller
      name={name}
      control={control}
      render={({ field, fieldState: { error } }) => {
        const isChecked = Boolean(field.value);

        return (
          <div className={cn('space-y-1', className)}>
            <label
              className={cn(
                'flex items-start gap-2.5 cursor-pointer select-none group',
                disabled && 'cursor-not-allowed opacity-50'
              )}
            >
              <div
                tabIndex={disabled ? -1 : 0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (!disabled) field.onChange(!isChecked);
                  }
                }}
                className={cn(
                  'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border border-input bg-background shadow-2xs transition-all duration-200 group-hover:border-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  isChecked && 'border-primary bg-primary text-primary-foreground',
                  error && 'border-destructive focus-visible:ring-destructive'
                )}
              >
                {isChecked && <Check className="h-3 w-3 stroke-[3]" />}
              </div>
              <input
                type="checkbox"
                id={name}
                checked={isChecked}
                onChange={(e) => field.onChange(e.target.checked)}
                disabled={disabled}
                className="sr-only"
              />
              <div className="space-y-0.5">
                <span className="text-xs font-semibold text-foreground leading-tight block">
                  {label}
                </span>
                {description && (
                  <p className="text-[11px] text-muted-foreground leading-normal">
                    {description}
                  </p>
                )}
              </div>
            </label>

            {error && <p className="text-xs text-destructive mt-1">{error.message}</p>}
            {!error && helperText && <p className="text-xs text-muted-foreground mt-1">{helperText}</p>}
          </div>
        );
      }}
    />
  );
};
