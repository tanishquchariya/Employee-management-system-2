import React from 'react';
import { pickedDateToKey, dateKeyToLocalDate } from '../../../config/locale';
import { useFormContext, Controller } from 'react-hook-form';
import { DatePicker } from '../DatePicker';
import { cn } from '../../../lib/utils';

export interface FormDatePickerProps {
  name: string;
  label?: string;
  placeholder?: string;
  helperText?: string;
  required?: boolean;
  disabled?: boolean;
  className?: string;
}

export const FormDatePicker: React.FC<FormDatePickerProps> = ({
  name,
  label,
  placeholder = 'Select date...',
  helperText,
  required,
  disabled = false,
  className,
}) => {
  const { control } = useFormContext();

  return (
    <Controller
      name={name}
      control={control}
      render={({ field, fieldState: { error } }) => {
        // Parse string to Date or pass Date directly
        /*
         * `new Date('2026-09-13')` is parsed as UTC MIDNIGHT, which the picker
         * then renders in the browser's zone — the 12th for any browser west of
         * UTC. A date key is a calendar date, so it is reconstructed as local
         * midnight, the exact inverse of `pickedDateToKey`.
         */
        const dateValue = field.value
          ? typeof field.value === 'string'
            ? dateKeyToLocalDate(field.value)
            : field.value
          : undefined;

        return (
          <div className="w-full space-y-1">
            {label && (
              <label className="block text-xs font-semibold text-foreground/90 uppercase tracking-wider">
                {label} {required && <span className="text-destructive font-bold ml-0.5">*</span>}
              </label>
            )}

            <DatePicker
              value={dateValue && !isNaN(dateValue.getTime()) ? dateValue : undefined}
              onChange={(d) => {
                /*
                 * `pickedDateToKey`, not `toISOString()`. The picker hands back
                 * LOCAL midnight of the chosen day; `toISOString()` on that is
                 * the previous day for any browser east of UTC, so in IST every
                 * date a user picked was stored one day early.
                 */
                field.onChange(d ? pickedDateToKey(d) : '');
              }}
              placeholder={placeholder}
              disabled={disabled}
              className={cn(error && '[&>div]:border-destructive', className)}
            />

            {error && <p className="text-xs text-destructive mt-1">{error.message}</p>}
            {!error && helperText && <p className="text-xs text-muted-foreground mt-1">{helperText}</p>}
          </div>
        );
      }}
    />
  );
};
