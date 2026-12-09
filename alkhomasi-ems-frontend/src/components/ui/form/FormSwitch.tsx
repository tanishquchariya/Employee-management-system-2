import React from 'react';
import { useFormContext, Controller } from 'react-hook-form';
import { cn } from '../../../lib/utils';

export interface FormSwitchProps {
  name: string;
  label: React.ReactNode;
  description?: React.ReactNode;
  helperText?: string;
  disabled?: boolean;
  className?: string;
}

export const FormSwitch: React.FC<FormSwitchProps> = ({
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
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-0.5 min-w-0">
                <label
                  htmlFor={name}
                  className={cn(
                    'text-xs font-semibold text-foreground cursor-pointer block',
                    disabled && 'cursor-not-allowed opacity-50'
                  )}
                >
                  {label}
                </label>
                {description && (
                  <p className="text-[11px] text-muted-foreground leading-normal">{description}</p>
                )}
              </div>

              <button
                type="button"
                id={name}
                role="switch"
                aria-checked={isChecked}
                disabled={disabled}
                onClick={() => !disabled && field.onChange(!isChecked)}
                className={cn(
                  'relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
                  isChecked ? 'bg-primary' : 'bg-input'
                )}
              >
                <span
                  className={cn(
                    'pointer-events-none inline-block h-4 w-4 transform rounded-full bg-background shadow-lg ring-0 transition duration-200 ease-in-out',
                    isChecked ? 'translate-x-4' : 'translate-x-0'
                  )}
                />
              </button>
            </div>

            {error && <p className="text-xs text-destructive mt-1">{error.message}</p>}
            {!error && helperText && <p className="text-xs text-muted-foreground mt-1">{helperText}</p>}
          </div>
        );
      }}
    />
  );
};
