import React from 'react';
import { useFormContext, Controller } from 'react-hook-form';
import { cn } from '../../../lib/utils';
import { SelectOption } from '../Select';

export interface FormSelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  name: string;
  label?: string;
  options: SelectOption[];
  placeholder?: string;
  helperText?: string;
  required?: boolean;
}

export const FormSelect: React.FC<FormSelectProps> = ({
  name,
  label,
  options,
  placeholder = 'Select an option...',
  helperText,
  required,
  className,
  disabled = false,
  ...props
}) => {
  const { control } = useFormContext();

  return (
    <Controller
      name={name}
      control={control}
      render={({ field, fieldState: { error } }) => (
        <div className="w-full space-y-1">
          {label && (
            <label
              htmlFor={name}
              className="block text-xs font-semibold text-foreground/90 uppercase tracking-wider"
            >
              {label} {required && <span className="text-destructive font-bold ml-0.5">*</span>}
            </label>
          )}
          <select
            id={name}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${name}-error` : undefined}
            aria-required={required || undefined}
            disabled={disabled}
            {...field}
            value={field.value ?? ''}
            className={cn(
              'flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer',
              error && 'border-destructive focus-visible:ring-destructive',
              className
            )}
            {...props}
          >
            {placeholder && (
              <option value="" disabled hidden>
                {placeholder}
              </option>
            )}
            {options.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          {error && <p id={`${name}-error`} className="text-xs text-destructive mt-1">{error.message}</p>}
          {!error && helperText && <p className="text-xs text-muted-foreground mt-1">{helperText}</p>}
        </div>
      )}
    />
  );
};
