import React from 'react';
import { useFormContext, Controller } from 'react-hook-form';
import { cn } from '../../../lib/utils';

export interface RadioOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
}

export interface FormRadioGroupProps {
  name: string;
  label?: string;
  options: RadioOption[];
  helperText?: string;
  required?: boolean;
  orientation?: 'horizontal' | 'vertical';
  variant?: 'default' | 'cards';
  disabled?: boolean;
  className?: string;
}

export const FormRadioGroup: React.FC<FormRadioGroupProps> = ({
  name,
  label,
  options,
  helperText,
  required,
  orientation = 'vertical',
  variant = 'default',
  disabled = false,
  className,
}) => {
  const { control } = useFormContext();

  return (
    <Controller
      name={name}
      control={control}
      render={({ field, fieldState: { error } }) => (
        <div className="w-full space-y-1.5">
          {label && (
            <label className="block text-xs font-semibold text-foreground/90 uppercase tracking-wider">
              {label} {required && <span className="text-destructive font-bold ml-0.5">*</span>}
            </label>
          )}

          <div
            className={cn(
              'gap-2',
              orientation === 'horizontal' ? 'flex flex-wrap items-center' : 'flex flex-col',
              className
            )}
            role="radiogroup"
          >
            {options.map((opt) => {
              const isSelected = field.value === opt.value;
              const isOptDisabled = disabled || opt.disabled;

              if (variant === 'cards') {
                return (
                  <div
                    key={opt.value}
                    onClick={() => !isOptDisabled && field.onChange(opt.value)}
                    className={cn(
                      'flex items-start gap-3 p-3 rounded-lg border bg-card cursor-pointer transition-all shadow-2xs',
                      isSelected
                        ? 'border-primary ring-1 ring-primary/30 bg-primary/5'
                        : 'border-border hover:border-muted-foreground/40',
                      isOptDisabled && 'opacity-50 cursor-not-allowed bg-muted/40'
                    )}
                  >
                    <div
                      className={cn(
                        'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-input shadow-2xs transition-colors',
                        isSelected && 'border-primary bg-primary text-primary-foreground'
                      )}
                    >
                      {isSelected && <div className="h-1.5 w-1.5 rounded-full bg-primary-foreground" />}
                    </div>
                    <div className="space-y-0.5">
                      <span className="text-xs font-bold text-foreground block">{opt.label}</span>
                      {opt.description && (
                        <p className="text-[11px] text-muted-foreground leading-normal">{opt.description}</p>
                      )}
                    </div>
                  </div>
                );
              }

              return (
                <label
                  key={opt.value}
                  className={cn(
                    'flex items-center gap-2 cursor-pointer select-none text-xs font-medium text-foreground',
                    isOptDisabled && 'opacity-50 cursor-not-allowed'
                  )}
                >
                  <div
                    className={cn(
                      'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-input bg-background shadow-2xs transition-colors',
                      isSelected && 'border-primary bg-primary text-primary-foreground'
                    )}
                  >
                    {isSelected && <div className="h-1.5 w-1.5 rounded-full bg-primary-foreground" />}
                  </div>
                  <input
                    type="radio"
                    name={name}
                    value={opt.value}
                    checked={isSelected}
                    onChange={() => field.onChange(opt.value)}
                    disabled={isOptDisabled}
                    className="sr-only"
                  />
                  <span>{opt.label}</span>
                </label>
              );
            })}
          </div>

          {error && <p className="text-xs text-destructive mt-1">{error.message}</p>}
          {!error && helperText && <p className="text-xs text-muted-foreground mt-1">{helperText}</p>}
        </div>
      )}
    />
  );
};
