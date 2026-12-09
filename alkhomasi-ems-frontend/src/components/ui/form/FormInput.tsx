import React from 'react';
import { useFormContext, Controller } from 'react-hook-form';
import { cn } from '../../../lib/utils';
import { Input, InputProps } from '../Input';

export interface FormInputProps extends Omit<InputProps, 'name' | 'value' | 'onChange' | 'onBlur'> {
  name: string;
  label?: string;
  helperText?: string;
  required?: boolean;
}

export const FormInput: React.FC<FormInputProps> = ({
  name,
  label,
  helperText,
  required,
  className,
  type = 'text',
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
          <Input
            id={name}
            type={type}
            {...field}
            value={field.value ?? ''}
            onChange={(e) => field.onChange(type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value)}
            error={error?.message}
            helperText={!error?.message ? helperText : undefined}
            className={cn(className)}
            {...props}
          />
        </div>
      )}
    />
  );
};
